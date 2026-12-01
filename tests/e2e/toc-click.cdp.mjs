/**
 * A click on a row of the document's own contents takes the page to the heading and puts the caret
 * in it, at any zoom.
 *
 * The contents block's click handler built its selection with `new TextSelection.create(...)`, which
 * throws - `create` is a static method, not a constructor - so the page scrolled but the caret stayed
 * where it was and the editor never took the focus. The scroll itself was read from `offsetTop`,
 * which is measured before the zoom's `transform: scale`, so at any zoom but 100% the page went past
 * the heading or stopped short of it.
 *
 * The test builds its own document by typing and by clicking the heading cards, inserts the contents
 * with the Insert tab's button, and clicks its rows with the mouse at 100%, 70% and 130%. Every check
 * reads what is on screen: where the heading's first line lands in the page area, where the caret is,
 * which element has the focus, and whether the page threw.
 *
 * Nothing is saved anywhere. Autosave fires five minutes after a change, far longer than this test
 * runs, and the Server API URL is pointed at an address nobody listens on while it runs in case it
 * does not, with the second Server API URL cleared. The localStorage keys the test touches are frozen
 * and put back at the end.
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
// Nothing listens on the discard port; a save that fires anyway fails instead of landing somewhere.
const NOWHERE = 'http://127.0.0.1:9/api/documents/save'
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
const ws = new WebSocket(webSocketDebuggerUrl, { maxPayload: 128 * 1024 * 1024 })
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

const { targetId } = await call('Target.createTarget', { url: EDITOR_URL, background: true })
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
await call('Runtime.enable', {}, sessionId)
await call('Page.enable', {}, sessionId)
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
const WIDTH = 1600
const HEIGHT = 1000
const setViewport = (width, height) =>
  call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId)
await setViewport(WIDTH, HEIGHT)
// Whatever the page throws, or reports as an error, while the rows are clicked.
const pageErrors = []
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.sessionId !== sessionId) return
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    pageErrors.push(d.exception?.description || d.text || 'exception')
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    pageErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
  }
})
// A reload asks whether to leave a page with changes; the answer is yes.
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.method === 'Page.javascriptDialogOpening') {
    call('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
  }
})

const VISIBLE_KEY = 'practicaldocs:floating-contents-visible'
const PERSISTED_KEYS = [
  'practicaldocs:default:document',
  'practicaldocs:profiles',
  'practicaldocs:server-url',
  // Cleared for the run: an autosave would write to the second Server API URL as well, and in the
  // writer's browser that is a real server of theirs.
  'practicaldocs:server-url-2',
  VISIBLE_KEY,
]
let persistedBefore = null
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
let finishing = false
const finish = async (code) => {
  if (finishing) return
  finishing = true
  if (persistedBefore) {
    // Frozen before they are put back: the page keeps running and would write them again over the
    // restore.
    await evaluate(`(() => {
      const frozen = ${JSON.stringify(PERSISTED_KEYS)}
      const si = localStorage.setItem.bind(localStorage), ri = localStorage.removeItem.bind(localStorage)
      localStorage.setItem = (k, v) => { if (!frozen.includes(k)) si(k, v) }
      localStorage.removeItem = (k) => { if (!frozen.includes(k)) ri(k) }
      const saved = ${JSON.stringify(persistedBefore)}
      for (const [k, v] of Object.entries(saved)) { if (v === null) ri(k); else si(k, v) }
      return true
    })()`).catch(() => {})
  }
  await call('Target.closeTarget', { targetId }).catch(() => {})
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
  await shoot('toc-click-failure.png').catch(() => {})
  await finish(1)
}
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)
process.on('SIGINT', () => finish(130))

const waitForEditor = async () => {
  for (let i = 0; i < 300; i += 1) {
    if (await evaluate(`!!document.querySelector('.ProseMirror')`).catch(() => false)) break
    await sleep(200)
  }
  await sleep(2500)
}
await waitForEditor()
persistedBefore = await evaluate(`(() => {
  const o = {}; for (const k of ${JSON.stringify(PERSISTED_KEYS)}) o[k] = localStorage.getItem(k); return o
})()`)
// A fresh start: the panel at its default, and no server a stray autosave could reach.
await evaluate(`(() => {
  localStorage.removeItem(${JSON.stringify(VISIBLE_KEY)})
  localStorage.removeItem('practicaldocs:default:document')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
  localStorage.removeItem('practicaldocs:server-url-2')
  return true
})()`)
await call('Page.reload', {}, sessionId)
await waitForEditor()

// The editor, for one thing only: reading the engine's own record of whether it has settled.
await evaluate(`(() => {
  let el = document.querySelector('.ProseMirror')
  while (el && !el.__vueParentComponent) el = el.parentElement
  let inst = el?.__vueParentComponent
  while (inst) {
    const p = inst.provides || {}
    if (p.editor?.value?.state) { window.__ed = p.editor.value; break }
    inst = inst.parent
  }
  return !!window.__ed
})()`)
const settle = async () => {
  // The debounce is 2 s and a confirming solve follows; wait until the breaks stand still.
  let last = ''
  let still = 0
  for (let i = 0; i < 60 && still < 3; i += 1) {
    await sleep(1000)
    const now = await evaluate(`JSON.stringify((window.__ed?.extensionStorage?.pagination || window.__ed?.storage?.pagination)?.solve?.at ?? null)`)
    still = now === last ? still + 1 : 0
    last = now
  }
}

// ---------------------------------------------------------------------------------------------
// Input. Real events only.
// ---------------------------------------------------------------------------------------------
const mouse = (type, x, y, button = 'none', clickCount = 0, extra = {}) =>
  call('Input.dispatchMouseEvent', {
    type, x, y, button, clickCount,
    buttons: button === 'left' && type === 'mousePressed' ? 1 : 0,
    ...extra,
  }, sessionId)
const clickAt = async (x, y) => {
  await mouse('mouseMoved', x, y)
  await sleep(120)
  await mouse('mousePressed', x, y, 'left', 1)
  await mouse('mouseReleased', x, y, 'left', 1)
  await sleep(300)
}
const key = async (name, keyCode) => {
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
}
const typeChar = async (char) => {
  await call('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char }, sessionId)
}

// Where to click an element, read without moving anything: the ribbon and the zoom bar are
// always on screen, and scrolling the page to reach them would change what the test measures.
const spotOf = (expression) =>
  evaluate(`(() => {
    const el = ${expression}
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return { hidden: true }
    const x = Math.round(r.left + Math.min(r.width / 2, 40)), y = Math.round(r.top + r.height / 2)
    const at = document.elementFromPoint(x, y)
    return { x, y, covered: !(at === el || el.contains(at)) }
  })()`)
// For blocks in the page: brought on screen first, as a writer scrolls to what they click.
const pageSpotOf = async (expression) => {
  await evaluate(`(() => { const el = ${expression}; if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' }); return true })()`)
  await sleep(300)
  return spotOf(expression)
}
const click = async (label, expression, { inPage = false } = {}) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const spot = inPage ? await pageSpotOf(expression) : await spotOf(expression)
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

// A heading by its own words: its text without the number the numbering draws in front of it.
const headingFor = (text) =>
  `[...document.querySelectorAll('.ProseMirror [data-toc-id]')]` +
  `.find((el) => (el.textContent || '').slice((el.querySelector('.pdoc-heading-number')?.textContent || '').length).trim() === ${JSON.stringify(text)})`

// ---------------------------------------------------------------------------------------------
// The document: twelve headings on two levels, each followed by enough lines to spread them over
// several sheets.
// ---------------------------------------------------------------------------------------------
const SECTIONS = [
  ['Bab Satu', 1], ['Latar Belakang', 2], ['Rumusan Masalah', 2],
  ['Bab Dua', 1], ['Tinjauan Pustaka', 2], ['Kerangka Teori', 2],
  ['Bab Tiga', 1], ['Metode', 2], ['Data', 2],
  ['Bab Empat', 1], ['Hasil', 2], ['Pembahasan', 2],
]
const FILLER = 9

console.log('\nThe fixture is typed and its headings are made with the heading cards')
const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
await click('the page', `document.querySelector('.ProseMirror')`, { inPage: true })
const lines = SECTIONS.flatMap(([title]) => [
  title,
  ...Array.from({ length: FILLER }, (_, i) => `${title}, baris ${i + 1} dari bagian ini.`),
])
for (let i = 0; i < lines.length; i += 1) {
  await call('Input.insertText', { text: lines[i] }, sessionId)
  if (i < lines.length - 1) await key('Enter', 13)
  await sleep(20)
}
await settle()
// The engine may move the lines between the measurement of a spot and the click on it, so the caret
// is checked before a card is pressed: a card applies to the block the caret is in.
const caretIn = (title) => evaluate(`(() => {
  const node = document.getSelection()?.anchorNode
  const block = (node?.nodeType === 1 ? node : node?.parentElement)?.closest('p, h1, h2, h3, h4, h5, h6')
  return (block?.textContent || '').trim() === ${JSON.stringify(title)}
})()`)
for (const [title, level] of SECTIONS) {
  let placed = false
  for (let attempt = 0; attempt < 5 && !placed; attempt += 1) {
    await click(`the line "${title}"`,
      `[...document.querySelectorAll('.ProseMirror p')].find((el) => (el.textContent || '').trim() === ${JSON.stringify(title)})`,
      { inPage: true })
    placed = await caretIn(title)
    if (!placed) await sleep(800)
  }
  if (!placed) throw new Error(`the caret would not go into the line "${title}"`)
  await click(`the Title ${level} card`,
    `[...document.querySelectorAll('.pdoc-heading-container .card')]` +
    `.find((el) => el.offsetParent && (el.textContent || '').trim().startsWith('Title ${level} (H${level})'))`)
  await sleep(250)
}
await settle()
const made = await evaluate(`[...document.querySelectorAll('.ProseMirror [data-toc-id]')].map((el) => el.tagName + ' ' + el.textContent.trim())`)
check('the twelve headings were made', made.length === SECTIONS.length, JSON.stringify(made))

// ---------------------------------------------------------------------------------------------
// The contents goes in front of the first heading, with the button the writer uses.
// ---------------------------------------------------------------------------------------------
const ribbonTab = (name) =>
  `[...document.querySelectorAll('.pdoc-ribbon-tabs-item')]` +
  `.find((el) => (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(name)})`
const buttonByText = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const tocRowFor = (text) =>
  `[...document.querySelectorAll('.pdoc-node-toc .pdoc-toc-item-row')]` +
  `.find((el) => (el.querySelector('.pdoc-toc-item-text')?.textContent || '').trim() === ${JSON.stringify(text)})`

await click('the first heading', headingFor('Bab Satu'), { inPage: true })
await key('Home', 36)
await click('the Insert tab of the ribbon', ribbonTab('insert'))
await sleep(700)
await click('the Document Map button', buttonByText('Document Map'))
await settle()
const listed = await evaluate(`[...document.querySelectorAll('.pdoc-node-toc .pdoc-toc-item-text')].map((el) => el.textContent.trim())`)
check('the contents lists the twelve headings', listed.length === SECTIONS.length, JSON.stringify(listed))
const order = await evaluate(`(() => {
  const toc = document.querySelector('.pdoc-node-toc')
  const first = ${headingFor('Bab Satu')}
  return !!toc && !!first && !!(toc.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)
})()`)
check('the contents stands in front of the first heading', order, String(order))

// ---------------------------------------------------------------------------------------------
// One click on a row, read once the page area has stopped moving.
// ---------------------------------------------------------------------------------------------
const scroller = `document.querySelector('.pdoc-zoomable-container')`
const scrollTop = () => evaluate(`Math.round(${scroller}.scrollTop)`)
const landing = (text) => evaluate(`(() => {
  const el = ${headingFor(text)}
  const box = ${scroller}.getBoundingClientRect()
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null)
  const range = document.createRange()
  let node, top = null
  while ((node = walk.nextNode())) {
    if (!node.textContent.trim()) continue
    range.selectNodeContents(node)
    const rect = [...range.getClientRects()].find((r) => r.width > 0 && r.height > 0)
    if (rect) { top = rect.top; break }
  }
  const sel = document.getSelection()
  return {
    offset: Math.round(top - box.top),
    scrollTop: Math.round(${scroller}.scrollTop),
    // Scrolled as far as it goes: a heading this close to the end cannot reach the top.
    atEnd: Math.ceil(${scroller}.scrollTop + ${scroller}.clientHeight) >= ${scroller}.scrollHeight - 1,
    caretInside: !!sel?.anchorNode && el.contains(sel.anchorNode),
    focused: document.activeElement?.classList?.contains('ProseMirror') ?? false,
  }
})()`)
// The page area scrolls smoothly, and in a tab that draws few frames the animation can start late:
// wait for it to leave where it was, then for it to stand still.
const scrollFrom = async (from) => {
  let moved = false
  for (let i = 0; i < 50 && !moved; i += 1) {
    await sleep(200)
    moved = (await scrollTop()) !== from
  }
  let last = null
  let still = 0
  for (let i = 0; i < 60 && still < 4; i += 1) {
    await sleep(200)
    const now = await scrollTop()
    still = now === last ? still + 1 : 0
    last = now
  }
  return moved
}
const clickRow = async (title) => {
  // The row is brought on screen first, as the writer scrolls to the contents to click it.
  const spot = await pageSpotOf(tocRowFor(title))
  if (!spot || spot.hidden || spot.covered) throw new Error(`the contents row "${title}" is not clickable: ${JSON.stringify(spot)}`)
  const from = await scrollTop()
  const errorsBefore = pageErrors.length
  await clickAt(spot.x, spot.y)
  const moved = await scrollFrom(from)
  const spotAfter = await landing(title)
  return { ...spotAfter, moved, errors: pageErrors.slice(errorsBefore) }
}

const offsets = []
const visit = async (zoomLabel, title) => {
  const spot = await clickRow(title)
  offsets.push({ zoom: zoomLabel, title, offset: spot.offset })
  check(`${zoomLabel}: the page moved to "${title}"`, spot.moved, JSON.stringify(spot))
  check(`${zoomLabel}: the first line of "${title}" lands near the top of the page area`,
    spot.offset >= 0 && spot.offset <= 100 && !spot.atEnd,
    `${spot.offset}px below the top${spot.atEnd ? ', the page area at its end' : ''}`)
  check(`${zoomLabel}: the caret is in "${title}"`, spot.caretInside, JSON.stringify(spot))
  check(`${zoomLabel}: the editor has the focus`, spot.focused, JSON.stringify(spot))
  check(`${zoomLabel}: the click threw nothing`, spot.errors.length === 0, JSON.stringify(spot.errors).slice(0, 300))
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: at 100%, a row takes the page to its heading and the caret into it')
for (const title of ['Bab Tiga', 'Pembahasan', 'Latar Belakang']) await visit('100%', title)

await typeChar('X')
await sleep(800)
const typed = await evaluate(`!!(${headingFor('XLatar Belakang')})`)
check('what is typed next lands at the start of the heading', typed, String(typed))
await key('Backspace', 8)
await sleep(800)
const undone = await evaluate(`!!(${headingFor('Latar Belakang')}) && !(${headingFor('XLatar Belakang')})`)
check('Backspace takes it out again', undone, String(undone))
await shoot('toc-click.png')

// ---------------------------------------------------------------------------------------------
const zoomBy = async (icon, times, expected) => {
  for (let i = 0; i < times; i += 1) {
    await click(`the zoom ${icon} button`,
      `document.querySelector('.pdoc-zoom-level-bar use[*|href="#pdoc-icon-${icon}"]')?.closest('button')`)
  }
  await settle()
  const zoom = await evaluate(`(document.querySelector('.pdoc-zoom-level-bar .auto-width')?.textContent || '').trim()`)
  check(`the zoom is now ${expected}`, zoom === expected, zoom)
}
const zoomReset = async () => {
  await click('the zoom reset button', `document.querySelector('.pdoc-zoom-level-bar .auto-width')`)
  await settle()
}

console.log('\nCase B: at 70%, the same')
await zoomBy('minus', 3, '70%')
// Not the last heading: at 70% the document is short enough that the page area ends before it can
// bring that one to the top.
for (const title of ['Bab Dua', 'Bab Tiga', 'Latar Belakang']) await visit('70%', title)
// The last one goes as far as the page area goes, and is on screen there.
const last = await clickRow('Pembahasan')
const view = await evaluate(`${scroller}.clientHeight`)
check('70%: for the last heading the page goes to its end', last.atEnd, JSON.stringify(last))
check('70%: and the last heading is on screen there', last.offset >= 0 && last.offset < view - 20,
  `${last.offset}px below the top of a ${view}px page area`)
check('70%: the caret is in "Pembahasan"', last.caretInside && last.focused, JSON.stringify(last))
check('70%: that click threw nothing', last.errors.length === 0, JSON.stringify(last.errors).slice(0, 300))
await zoomReset()

console.log('\nCase C: at 130%, the same')
await zoomBy('plus', 3, '130%')
for (const title of ['Bab Empat', 'Rumusan Masalah']) await visit('130%', title)
await zoomReset()

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: the zoom does not move where a heading lands')
for (const o of offsets) console.log(`          ${o.zoom.padEnd(5)} ${o.title.padEnd(16)} ${o.offset}px`)
const values = offsets.map((o) => o.offset)
const spread = Math.max(...values) - Math.min(...values)
check('every heading lands at the same height, whatever the zoom', spread <= 4,
  `from ${Math.min(...values)}px to ${Math.max(...values)}px`)
check('nothing was thrown during the whole test', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 300))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- a row of the contents takes the page to its heading and the caret into it, at every zoom.')
await finish(0)
