/**
 * The Page Numbers panel's sentences break between words, at the width the panel really has.
 *
 * TDesign gives every popup's content word-break: break-all, and the panel inherited it, so its help
 * text was cut inside words: "pag" at the end of a line and "es" at the head of the next, "th" and
 * "eir", "ot" and "her". The panel now breaks between words.
 *
 * What is checked is what is drawn, not the words: every character's box is read, the lines are rebuilt
 * from where the boxes move down, and at every place a line ends the two characters either side are
 * looked at. A letter or digit on both sides is a word cut in two. Every character must also stay
 * inside the panel, so breaking between words cannot have pushed a long token out of it. Both states of
 * the panel are read: with no page break selected, and with one selected and its section controls open.
 *
 * The test types its own two short pages and changes nothing in the panel; the panel is opened from the
 * Page tab with the mouse. Nothing is saved anywhere: the Server API URLs are pointed at an address
 * under `.invalid` while it runs, and the whole of localStorage is read first and put back at the end,
 * frozen so the closing page cannot write over the restore.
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
const NOWHERE = 'http://page-number-panel-wrap.invalid/api/documents/save'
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
  await within(shoot('page-number-panel-wrap-failure.png'), 5000).catch(() => {})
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
const panel = `document.querySelector('.pdoc-page-number-panel')`
const panelLabel = (text) =>
  `[...document.querySelectorAll('.pdoc-page-number-panel label, .pdoc-page-number-panel span')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})`

// Every line the panel draws, rebuilt from its characters' boxes, and every place one of them ends
// between two letters or digits. Characters are grouped by the block they sit in, so a line of a label
// and a line of the hint under it are never read as one line.
const readPanel = () => evaluate(`(() => {
  const host = document.querySelector('.pdoc-page-number-panel')
  if (!host || !host.offsetParent) return null
  const box = host.getBoundingClientRect()
  const blockOf = (node) => {
    let el = node.parentElement
    while (el && el !== host && getComputedStyle(el).display.startsWith('inline')) el = el.parentElement
    return el
  }
  const groups = new Map()
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  const outside = []
  let node
  while ((node = walker.nextNode())) {
    if (!node.parentElement?.offsetParent) continue
    // Text inside a form field's own box is a value, not a sentence.
    if (node.parentElement.closest('input, textarea, [class*="select__wrap"], [class*="input__wrap"]')) continue
    const block = blockOf(node)
    if (!groups.has(block)) groups.set(block, [])
    for (let i = 0; i < node.length; i += 1) {
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const r = [...range.getClientRects()].find((c) => c.height > 0)
      if (!r) continue
      groups.get(block).push({ ch: node.data[i], top: r.top, left: r.left, right: r.right })
      if (node.data[i].trim() && (r.left < box.left - 1 || r.right > box.right + 1)) outside.push(node.data[i])
    }
  }
  const blocks = []
  const cuts = []
  let breaks = 0
  for (const chars of groups.values()) {
    const lines = []
    let line = []
    for (const c of chars) {
      if (line.length && c.top > line[line.length - 1].top + 4) { lines.push(line); line = [] }
      line.push(c)
    }
    if (line.length) lines.push(line)
    const text = lines.map((l) => l.map((c) => c.ch).join(''))
    if (!text.join('').trim()) continue
    blocks.push(text)
    for (let i = 1; i < lines.length; i += 1) {
      breaks += 1
      const before = lines[i - 1][lines[i - 1].length - 1].ch
      const after = lines[i][0].ch
      if (/[\\p{L}\\p{N}]/u.test(before) && /[\\p{L}\\p{N}]/u.test(after)) {
        const tail = text[i - 1].split(/\\s/).pop()
        const head = text[i].split(/\\s/)[0]
        cuts.push(tail + '|' + head)
      }
    }
  }
  return { width: Math.round(box.width), blocks, breaks, cuts, outside: outside.slice(0, 20) }
})()`)

const checkPanel = (where, got, { minBreaks }) => {
  check(`${where}: the panel is open`, !!got)
  if (!got) return
  console.log(`          panel ${got.width}px wide, ${got.blocks.length} blocks of text, ${got.breaks} line breaks drawn`)
  // The width the panel is given in its own stylesheet; at any other width this test is about some
  // other panel.
  check(`${where}: the panel is drawn at its own width`, got.width >= 260 && got.width <= 300, `${got.width}px`)
  check(`${where}: its sentences do wrap, so there are line breaks to look at`, got.breaks >= minBreaks,
    `${got.breaks} line breaks`)
  check(`${where}: no line ends inside a word`, got.cuts.length === 0, got.cuts.length ? got.cuts.join(', ') : 'every break is between words')
  check(`${where}: no character is drawn outside the panel`, got.outside.length === 0, got.outside.join(''))
}

// ---------------------------------------------------------------------------------------------
console.log('\nThe fixture is typed: two short pages divided by a page break')
const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
const PAGES = ['Bab pertama', 'Bab kedua']
await click('the page', `document.querySelector('.ProseMirror')`, { inPage: true })
await call('Input.insertText', { text: PAGES[0] }, sessionId)
await sleep(300)
await click('the Page tab of the ribbon', ribbonTab('page'))
await sleep(600)
await click('the Page Break button', buttonByText('Page Break'))
await sleep(1200)
await call('Input.insertText', { text: PAGES[1] }, sessionId)
await sleep(400)
const breaks = await evaluate(`document.querySelectorAll('.ProseMirror .pdoc-page-break').length`)
check('a page break divides the document', breaks === 1, `${breaks} breaks`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: the panel with no page break selected')
await click('the first line, so no page break is selected', paragraphByText(PAGES[0]), { inPage: true })
await click('the Page Numbers button', buttonByText('Page Numbers'))
await sleep(1200)
const plain = await readPanel()
// Four help sentences and the no-break note: each of them wraps at least once at this width.
checkPanel('no break selected', plain, { minBreaks: 5 })
await shoot('page-number-panel-wrap.png')
await click('the Page Numbers button, to close the panel', buttonByText('Page Numbers'))
await sleep(700)

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the panel with the page break selected and its restart open')
// The break is a one pixel line with its label drawn across the middle; the label is what a writer
// clicks.
const breakLabel = await evaluate(`(() => {
  const el = document.querySelector('.ProseMirror .pdoc-page-break')
  if (!el) return null
  const r = el.getBoundingClientRect()
  const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2)
  const at = document.elementFromPoint(x, y)
  return { x, y, on: at === el || el.contains(at) }
})()`)
check('the page break can be clicked on its label', !!breakLabel?.on, JSON.stringify(breakLabel))
if (breakLabel) await clickAt(breakLabel.x, breakLabel.y)
await sleep(400)
await click('the Page Numbers button', buttonByText('Page Numbers'))
await sleep(1200)
await click('the Restart the count at choice', panelLabel('Restart the count at'))
await sleep(900)
const section = await readPanel()
checkPanel('a break selected', section, { minBreaks: 4 })
await shoot('page-number-panel-wrap-section.png')
await click('the Page Numbers button, to close the panel', buttonByText('Page Numbers'))
await sleep(700)

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: nothing was thrown')
check('nothing was thrown during the whole test', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- the Page Numbers panel breaks its sentences between words.')
await finish(0)
