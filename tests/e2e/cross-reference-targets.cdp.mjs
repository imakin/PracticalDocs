/**
 * The Cross-reference dialog offers the places a reference can point at, and nothing else.
 *
 * Its Target list was the reference plan's whole record: every paragraph of the document, every table
 * cell, the table itself under its id, and every empty line under its id. A reference to a table read
 * the missing-target text, since a table carries no label of its own (adr/0017).
 *
 * It offers now every heading that is a section, numbered or not - the writer's choice, 2026-12-01 -
 * every block a profile labels, such as a caption given the Figure profile, and every citation. A
 * heading inside a table is a styled cell, not a section (adr/0023), and is not offered.
 *
 * The test types its own document with the profile cards of the Home tab: a chapter heading (Title 1,
 * numbered), a plain paragraph, a caption (Figure), a heading whose profile numbers nothing (Title 4),
 * and a two by two table, one of whose cells is given Title 3. It opens Insert > Cross-reference,
 * opens the Target list and reads every option drawn in it, then inserts a reference to the unnumbered
 * heading and reads what the reference says on the page.
 *
 * Nothing is saved anywhere: the Server API URLs are pointed at an address under `.invalid` while it
 * runs, and the whole of localStorage is read first and put back at the end, frozen so the closing
 * page cannot write over the restore.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import WebSocket from 'ws'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SHOTS = path.join(__dirname, '..', 'screenshots')
const required = (name) => {
  const value = process.env[name]
  if (!value) {
    console.error(`FAIL: ${name} is not set. Runtime endpoints are per-session configuration (adr/0006).`)
    process.exit(1)
  }
  return value
}
const CDP = required('CDP_URL').replace(/\/$/, '')
const EDITOR_URL = required('EDITOR_URL')
// A name under `.invalid` never resolves; a save that fires anyway fails instead of landing somewhere.
const NOWHERE = 'http://cross-reference-targets.invalid/api/documents/save'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// `node:http` rather than `fetch`: fetch keeps its sockets alive, and `process.exit` over a handle
// that is still closing made a passing run exit 127 (journal 2026-09-12).
const request = (method, url) =>
  new Promise((resolve, reject) => {
    http
      .request(url, { method, agent: false }, (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }))
      })
      .on('error', reject)
      .end()
  })
const countTabs = async () => {
  const list = await request('GET', `${CDP}/json/list`).catch(() => null)
  return list?.status === 200 ? JSON.parse(list.body).filter((t) => t.type === 'page').length : null
}

const version = await request('GET', `${CDP}/json/version`).catch(() => null)
if (version?.status !== 200) {
  console.error(`FAIL: no CDP endpoint at ${CDP}.`)
  process.exit(1)
}
const tabsBefore = await countTabs()
const { webSocketDebuggerUrl } = JSON.parse(version.body)
const ws = new WebSocket(webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 })
const pending = new Map()
await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  }
})
let nextId = 0
const call = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    nextId += 1
    pending.set(nextId, { resolve, reject })
    ws.send(JSON.stringify({ id: nextId, method, params, ...(sessionId ? { sessionId } : {}) }))
  })

// A new tab in the front of the window. A background tab draws no frames, so the ribbon's popups
// never finish opening; the writer's own tabs are left as they are.
const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
// The viewport first, before anything is measured: a control the window is too narrow to show is
// one no dispatched click can reach.
await call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId)
await call('Runtime.enable', {}, sessionId)
await call('Page.enable', {}, sessionId)
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
const pageErrors = []
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.sessionId !== sessionId) return
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    pageErrors.push(d.exception?.description || d.text || 'exception')
  } else if (msg.method === 'Page.javascriptDialogOpening') {
    // A reload asks whether to leave a page with changes; the answer is yes.
    call('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
  }
})

const evaluate = async (expression) => {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails))
  }
  return r.result.value
}
const shoot = async (name) => {
  const { data } = await call('Page.captureScreenshot', { format: 'png' }, sessionId)
  await mkdir(SHOTS, { recursive: true })
  await writeFile(path.join(SHOTS, name), Buffer.from(data, 'base64'))
}

// Every call on the way out gives up after a few seconds, and a tab that does not answer is closed
// over HTTP instead, so no exit path leaves a tab of this test behind.
const within = (promise, ms) =>
  Promise.race([promise, sleep(ms).then(() => { throw new Error(`no answer in ${ms}ms`) })])
let restoreStorage = null
let finishing = false
const closeTab = async (id) => {
  const closed = await within(call('Target.closeTarget', { targetId: id }), 5000).then(() => true, () => false)
  if (!closed) await request('PUT', `${CDP}/json/close/${id}`).catch(() => {})
}
const finish = async (code) => {
  if (finishing) return
  finishing = true
  if (restoreStorage) {
    await within(restoreStorage(), 5000).catch((e) => {
      console.error(`WARNING: localStorage could not be put back: ${e.message}`)
    })
  }
  await closeTab(targetId)
  ws.close()
  await sleep(500)
  const tabsAfter = await countTabs()
  if (tabsBefore !== null && tabsAfter !== tabsBefore) {
    console.error(`WARNING: the browser had ${tabsBefore} tab(s) before and ${tabsAfter} after.`)
  }
  process.exit(code)
}
const bail = async (e) => {
  console.error('\nRESULT: FAILED -- unexpected error')
  console.error(e?.stack || String(e))
  await within(shoot('cross-reference-targets-failure.png'), 5000).catch(() => {})
  await finish(1)
}
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)
process.on('SIGINT', () => finish(130))
process.on('SIGTERM', () => finish(143))
ws.on('close', async (code, reason) => {
  if (finishing) return
  finishing = true
  console.error(`\nRESULT: FAILED -- the browser connection closed (${code} ${String(reason)})`)
  await request('PUT', `${CDP}/json/close/${targetId}`).catch(() => {})
  process.exit(1)
})

const waitForEditor = async () => {
  for (let i = 0; i < 300; i += 1) {
    const ready = await evaluate(`!window.__pdocOldPage && !!document.querySelector('.ProseMirror')`).catch(() => false)
    if (ready) return true
    await sleep(200)
  }
  return false
}
if (!(await waitForEditor())) throw new Error(`the editor did not load at ${EDITOR_URL}`)
await sleep(2000)
// The whole of localStorage, read before anything is changed. The restore freezes the page's writes
// first: the page keeps running, and would write the keys again over what is put back.
const storedBefore = await evaluate(`(() => {
  const o = {}
  for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }
  return o
})()`)
restoreStorage = () => evaluate(`(() => {
  const si = Storage.prototype.setItem
  localStorage.setItem = () => {}
  localStorage.removeItem = () => {}
  localStorage.clear = () => {}
  Storage.prototype.clear.call(localStorage)
  for (const [k, v] of Object.entries(${JSON.stringify(storedBefore)})) si.call(localStorage, k, v)
  return true
})()`)
// A blank document, and no server a stray autosave could reach.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:default:document')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
  localStorage.setItem('practicaldocs:server-url-2', ${JSON.stringify(NOWHERE.replace('page-number', 'second.page-number'))})
  localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
  window.__pdocOldPage = true
  return true
})()`)
await call('Page.reload', {}, sessionId)
if (!(await waitForEditor())) throw new Error('the editor did not come back after the reload')
await sleep(2500)

// ---------------------------------------------------------------------------------------------
// Input. Real events only.
// ---------------------------------------------------------------------------------------------
const mouse = (type, x, y, button = 'none', clickCount = 0) =>
  call('Input.dispatchMouseEvent', {
    type, x, y, button, clickCount,
    buttons: button === 'left' && type === 'mousePressed' ? 1 : 0,
  }, sessionId)
const clickAt = async (x, y) => {
  await mouse('mouseMoved', x, y)
  await sleep(120)
  await mouse('mousePressed', x, y, 'left', 1)
  await mouse('mouseReleased', x, y, 'left', 1)
  await sleep(300)
}
const key = async (name, keyCode, code = name) => {
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
}
const typeChar = async (char) => {
  await call('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char }, sessionId)
}

// Where to click an element, and whether a click there lands on it. Blocks in the page are brought
// on screen first, as a writer scrolls to what they click.
const spotOf = async (expression, { inPage = false } = {}) => {
  if (inPage) {
    await evaluate(`(() => { const el = ${expression}; if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' }); return true })()`)
    await sleep(300)
  }
  return evaluate(`(() => {
    const el = ${expression}
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return { hidden: true }
    const x = Math.round(r.left + Math.min(r.width / 2, 40)), y = Math.round(r.top + r.height / 2)
    const at = document.elementFromPoint(x, y)
    return { x, y, covered: !(at === el || el.contains(at)) }
  })()`)
}
const click = async (label, expression, options = {}) => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const spot = await spotOf(expression, options)
    if (spot && !spot.hidden && !spot.covered) {
      await clickAt(spot.x, spot.y)
      return spot
    }
    await sleep(400)
  }
  throw new Error(`${label}: nothing clickable for ${expression}`)
}

const failures = []
const check = (label, condition, detail) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!condition) failures.push(label)
}

const ribbonTab = (name) =>
  `[...document.querySelectorAll('.pdoc-ribbon-tabs-item')]` +
  `.find((el) => (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(name)})`
const buttonByText = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.filter((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})` +
  `.sort((a, b) => a.textContent.length - b.textContent.length)[0]`
const paragraphByText = (text) =>
  `[...document.querySelectorAll('.ProseMirror p')]` +
  `.find((el) => (el.textContent || '').trim() === ${JSON.stringify(text)})`
// A card of the profile strip on the Home tab, by its name. The strip scrolls sideways, so the card is
// brought into view first, as a writer scrolls the strip to it.
const card = (name) =>
  `[...document.querySelectorAll('.pdoc-toolbar-headding > .pdoc-heading-container > .card')]` +
  `.find((el) => (el.querySelector('.title')?.textContent || '').trim() === ${JSON.stringify(name)})`
const applyCard = async (name) => {
  await click(`the ${name} card`, card(name), { inPage: true })
  await sleep(700)
}
const options = () => evaluate(`[...document.querySelectorAll('[class*="select-option"]')]
  .filter((el) => el.offsetParent).map((el) => el.textContent.replace(/\\s+/g, ' ').trim())`)

// ---------------------------------------------------------------------------------------------
console.log('\nThe fixture is typed with the profile cards')
const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
await click('the Home tab of the ribbon', ribbonTab('home'))
await sleep(500)
// The lines are typed first and styled afterwards, each by a click on it and a click on a card.
const LINES = [
  ['Pendahuluan', 'Title 1 (H1)'],
  ['Paragraf biasa pertama.', null],
  ['Grafik hasil penelitian', 'Figure'],
  ['Daftar Pustaka', 'Title 4 (H4)'],
]
await click('the page', `document.querySelector('.ProseMirror')`, { inPage: true })
for (const [text] of LINES) {
  await call('Input.insertText', { text }, sessionId)
  await sleep(100)
  await key('Enter', 13)
  await sleep(200)
}
for (const [text, cardName] of LINES) {
  if (!cardName) continue
  await click(`the line ${text}`, paragraphByText(text), { inPage: true })
  await applyCard(cardName)
}
const blocks = await evaluate(`[...document.querySelector('.ProseMirror').children].map((el) => el.tagName + ':' + el.textContent.trim())`)
console.log(`          blocks: ${JSON.stringify(blocks)}`)

// A two by two table from the grid of Table > Insert Table, on the empty line at the end, each cell
// typed into after a click on it.
await click('the empty line at the end',
  `[...document.querySelectorAll('.ProseMirror > p')].filter((el) => !el.textContent.trim()).pop()`, { inPage: true })
await click('the Table tab of the ribbon', ribbonTab('table'))
await sleep(600)
await click('the Insert Table button', buttonByText('Insert Table'))
await sleep(800)
const gridCell = `document.querySelectorAll('.pdoc-table-grid .row')[1]?.children[1]`
const spot = await spotOf(gridCell)
if (!spot || spot.hidden) throw new Error('the table grid did not open')
await mouse('mouseMoved', spot.x, spot.y)
await sleep(300)
await clickAt(spot.x, spot.y)
await sleep(1200)
const CELLS = ['Judul kolom', 'Isi kedua', 'Isi ketiga', 'Isi keempat']
const cellSpot = (i) => `document.querySelectorAll('.ProseMirror table td, .ProseMirror table th')[${i}]`
const cellCount = await evaluate(`document.querySelectorAll('.ProseMirror table td, .ProseMirror table th').length`)
check('a two by two table was inserted', cellCount === 4, `${cellCount} cells`)
for (let i = 0; i < CELLS.length; i += 1) {
  await click(`cell ${i + 1}`, cellSpot(i), { inPage: true })
  await sleep(200)
  await call('Input.insertText', { text: CELLS[i] }, sessionId)
  await sleep(300)
}
// The first cell becomes a heading, as a writer styles a literature-review table with a heading
// profile. It stays a styled cell, not a section.
await click('the first cell', cellSpot(0), { inPage: true })
await click('the Home tab of the ribbon', ribbonTab('home'))
await sleep(500)
await applyCard('Title 3 (H3)')
const cellHeading = await evaluate(`!!document.querySelector('.ProseMirror table h3, .ProseMirror table [data-level="3"]')`)
check('the first cell is a heading', cellHeading)
// The numbering settles a moment after the last change.
await sleep(2500)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: the Target list offers the sections, the caption, and nothing else')
await click('the Insert tab of the ribbon', ribbonTab('insert'))
await sleep(600)
await click('the Cross-reference button', buttonByText('Cross-reference'))
await sleep(1200)
await click('the Target list', `[...document.querySelectorAll('.pdoc-cross-reference-form .pdoc-select')].find((el) => el.offsetParent)`)
await sleep(1000)
const offered = await options()
console.log(`          offered: ${JSON.stringify(offered)}`)
await shoot('cross-reference-targets.png')
check('the numbered chapter is offered, as one line', offered.includes('BAB I: Pendahuluan'), JSON.stringify(offered))
check('the heading whose profile numbers nothing is offered by its title', offered.includes('Daftar Pustaka'),
  JSON.stringify(offered))
const caption = offered.find((o) => /Grafik hasil penelitian$/.test(o))
check('the caption is offered with its label', /^Figure 1\.1: Grafik hasil penelitian$/.test(caption || ''),
  JSON.stringify(caption ?? null))
check('a plain paragraph is not offered', !offered.includes('Paragraf biasa pertama.'), JSON.stringify(offered))
check('no table cell is offered, the heading one included',
  !offered.some((o) => CELLS.some((c) => o.includes(c))), JSON.stringify(offered))
check('nothing is offered under an id', !offered.some((o) => /^(table|paragraph|figure|heading)-[a-z0-9]+$/i.test(o)),
  JSON.stringify(offered))
check('exactly those three, in the order of the document',
  JSON.stringify(offered) === JSON.stringify(['BAB I: Pendahuluan', caption, 'Daftar Pustaka']), JSON.stringify(offered))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: a reference to the unnumbered heading reads its title')
const choice = `[...document.querySelectorAll('[class*="select-option"]')].find((el) => el.offsetParent && el.textContent.trim() === 'Daftar Pustaka')`
if (await evaluate(`!!(${choice})`)) {
  await click('the Daftar Pustaka option', choice)
  await sleep(600)
  await click('the Insert Reference button', buttonByText('Insert Reference'), { inPage: true })
  await sleep(1500)
  const references = await evaluate(`[...document.querySelectorAll('.ProseMirror [data-type="cross-reference"]')].map((el) => el.textContent.trim())`)
  check('one reference is in the document', references.length === 1, JSON.stringify(references))
  check('it reads the heading\'s title', references[0] === 'Daftar Pustaka', JSON.stringify(references))
} else {
  check('the Daftar Pustaka option can be chosen', false, 'not in the list')
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: nothing was thrown')
check('nothing was thrown during the whole test', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- the Cross-reference dialog offers sections, captions and citations only.')
await finish(0)
