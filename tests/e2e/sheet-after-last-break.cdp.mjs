/**
 * A page break at the end of the document opens a sheet that is drawn at once, before anything with
 * text is written after it.
 *
 * Seen 2026-12-01 by the README session: a page break at the end, then a new Markdown Block, and the
 * block hung below the last sheet on the grey until it was rendered with text for the first time. The
 * engine counted the sheets to draw from the last line of text it measured, so a sheet holding only an
 * empty line or an empty block was never counted - although the break had been placed and the caret
 * stood at the top of that sheet's column, and print starts that page all the same.
 *
 * The test types its own document and makes the break with Ctrl+Enter and the block with the Home
 * tab's Markdown Block button. Every check measures what is drawn: the sheets, and where the empty
 * line and the block lie against them.
 *
 * Nothing is saved anywhere: the Server API URL points at an address nobody listens on while it runs,
 * and the localStorage keys the test touches are frozen and put back at the end.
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
// Every call has a time limit: a tab that stops answering must not keep the test, and its tab, alive.
const call = (method, params = {}, sessionId, ms = 30000) =>
  new Promise((resolve, reject) => {
    nextId += 1
    const id = nextId
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    setTimeout(() => {
      if (!pending.has(id)) return
      pending.delete(id)
      reject(new Error(`no answer to ${method} within ${ms} ms`))
    }, ms)
  })

// In front: a background tab draws almost no frames, and in a headless browser it was seen to stop
// answering altogether. This browser belongs to the test run, so a front tab takes nobody's place.
const { targetId } = await call('Target.createTarget', { url: EDITOR_URL, background: false })
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
await call('Runtime.enable', {}, sessionId)
await call('Page.enable', {}, sessionId)
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
const setViewport = (width, height) =>
  call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId)
await setViewport(1600, 900)
// A reload asks whether to leave a page with changes; the answer is yes.
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.method === 'Page.javascriptDialogOpening') {
    call('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
  }
})

const PERSISTED_KEYS = [
  'practicaldocs:default:document',
  'practicaldocs:default:layout',
  'practicaldocs:profiles',
  'practicaldocs:server-url',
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
  await call('Target.closeTarget', { targetId }, undefined, 5000).catch(() => {})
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
  await shoot('sheet-after-last-break-failure.png').catch(() => {})
  await finish(1)
}
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)
process.on('SIGINT', () => finish(130))
process.on('SIGTERM', () => finish(143))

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
// A fresh start: an empty document, and no server a stray autosave could reach.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:default:document')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
  return true
})()`)
await call('Page.reload', {}, sessionId)
await waitForEditor()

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
const key = async (name, keyCode, modifiers = 0) => {
  const base = { key: name, code: name, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers }
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sessionId)
}

// Where to click an element, read without moving anything.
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

// The engine's own record of when it last solved, read and nothing else: the debounce is 2 s and a
// confirming solve follows, so the breaks are settled once the record stands still.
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
  let last = ''
  let still = 0
  for (let i = 0; i < 60 && still < 3; i += 1) {
    await sleep(1000)
    const now = await evaluate(`JSON.stringify((window.__ed?.extensionStorage?.pagination || window.__ed?.storage?.pagination)?.solve ?? null)`)
    still = now === last ? still + 1 : 0
    last = now
  }
}

// The sheets as drawn, and a block's box against them, in canvas coordinates.
const readSheets = (blockExpression) => evaluate(`(() => {
  const area = document.querySelector('.pdoc-zoomable-container')
  const y = (r) => ({ top: Math.round(r.top + area.scrollTop), bottom: Math.round(r.bottom + area.scrollTop) })
  const sheets = [...document.querySelectorAll('.pdoc-page-sheet')].map((s) => y(s.getBoundingClientRect()))
  const canvas = y(document.querySelector('.pdoc-page-content').getBoundingClientRect())
  const el = ${blockExpression || 'null'}
  const block = el ? y(el.getBoundingClientRect()) : null
  const on = block ? sheets.findIndex((s) => block.top >= s.top && block.bottom <= s.bottom) + 1 : 0
  return { sheets, canvas, block, on }
})()`)
const span = (r) => (r ? `${r.top}..${r.bottom}` : 'none')

const AFTER_BREAK = `document.querySelector('.ProseMirror .pdoc-page-break')?.nextElementSibling?.matches('.pdoc-page-spacer') ? document.querySelector('.ProseMirror .pdoc-page-break').nextElementSibling.nextElementSibling : document.querySelector('.ProseMirror .pdoc-page-break')?.nextElementSibling`
const MD_BLOCK = `document.querySelector('.ProseMirror .pdoc-node-markdown-block')`
const MD_BUTTON = `[...document.querySelectorAll('.pdoc-toolbar button, .pdoc-toolbar .pdoc-button, .pdoc-menu-button')].find((b) => b.offsetParent && b.textContent.trim() === 'Markdown Block')`

console.log('\nThe fixture: one line of text, typed')
const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
await click('the page', `document.querySelector('.ProseMirror')`, { inPage: true })
await call('Input.insertText', { text: 'Halaman satu, satu-satunya baris.' }, sessionId)
await settle()
let m = await readSheets()
check('one line of text is one sheet', m.sheets.length === 1, `${m.sheets.length} sheet(s)`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: Ctrl+Enter at the end of the document')
await key('End', 35, 2)
await sleep(300)
await key('Enter', 13, 2)
await settle()
const breaks = await evaluate(`document.querySelectorAll('.ProseMirror .pdoc-page-break').length`)
check('Ctrl+Enter made a page break', breaks === 1, `${breaks} break(s)`)
m = await readSheets(AFTER_BREAK)
check('the line after the break exists', !!m.block, span(m.block))
check('the page the break opens is drawn: two sheets', m.sheets.length === 2,
  `${m.sheets.length} sheet(s): ${m.sheets.map(span).join(', ')}`)
check('the line after the break lies on the second sheet', m.on === 2,
  `line ${span(m.block)}, sheets ${m.sheets.map(span).join(', ')}`)
check('the canvas reaches the foot of that sheet', m.sheets.length === 2 && m.canvas.bottom >= m.sheets[1].bottom - 1,
  `canvas ${span(m.canvas)}`)
await evaluate(`(() => { const el = ${AFTER_BREAK}; el?.scrollIntoView({ block: 'center', behavior: 'instant' }); return true })()`)
await sleep(400)
await shoot('sheet-after-last-break-empty-line.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: a new Markdown Block on that page, before it holds any text')
await click('the Markdown Block button', MD_BUTTON)
await settle()
const blocks = await evaluate(`document.querySelectorAll('.ProseMirror .pdoc-node-markdown-block').length`)
check('the button made a Markdown Block', blocks === 1, `${blocks} block(s)`)
const blockText = await evaluate(`(${MD_BLOCK}?.querySelector('.pdoc-markdown-rendered')?.textContent || '').trim()`)
check('the block holds no text yet', blockText === '', JSON.stringify(blockText))
m = await readSheets(MD_BLOCK)
check('two sheets are drawn', m.sheets.length === 2, `${m.sheets.length} sheet(s): ${m.sheets.map(span).join(', ')}`)
check('the block lies on the second sheet', m.on === 2, `block ${span(m.block)}, sheets ${m.sheets.map(span).join(', ')}`)
await evaluate(`(() => { const el = ${MD_BLOCK}; el?.scrollIntoView({ block: 'center', behavior: 'instant' }); return true })()`)
await sleep(400)
await shoot('sheet-after-last-break-markdown-block.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: the block is written and rendered, and stays where it was')
await click('the Markdown Block', `${MD_BLOCK}?.querySelector('.pdoc-markdown-rendered')`, { inPage: true })
await sleep(500)
const open = await evaluate(`(() => { const ta = ${MD_BLOCK}?.querySelector('textarea'); return !!ta && getComputedStyle(ta).display !== 'none' })()`)
check('a click on the block opens its source', open)
await click('the source', `${MD_BLOCK}?.querySelector('textarea')`)
await call('Input.insertText', { text: 'Isi **blok** markdown.' }, sessionId)
await sleep(300)
await key('Escape', 27)
await settle()
const rendered = await evaluate(`(${MD_BLOCK}?.querySelector('.pdoc-markdown-rendered')?.textContent || '').trim()`)
check('the block is rendered from its source', rendered === 'Isi blok markdown.', JSON.stringify(rendered))
m = await readSheets(MD_BLOCK)
check('still two sheets', m.sheets.length === 2, `${m.sheets.length} sheet(s)`)
check('the rendered block lies on the second sheet', m.on === 2, `block ${span(m.block)}, sheets ${m.sheets.map(span).join(', ')}`)

// ---------------------------------------------------------------------------------------------
console.log(`\nRESULT: ${failures.length === 0 ? 'PASSED' : `FAILED -- ${failures.length} check(s)`}`)
for (const label of failures) console.log(`  - ${label}`)
await finish(failures.length === 0 ? 0 : 1)
