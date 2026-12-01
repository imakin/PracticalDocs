/**
 * The floating contents, its toggle and the back-to-top button never lie over the page.
 *
 * Seen 2026-12-01: in an 800px wide window the floating contents covered part of a table on the page.
 * The panel and the two buttons were placed in the right-hand corner of the page area without regard
 * to where the page was, so they were clear of it only while the grey beside the page was wider than
 * the panel: below about 1400px at 100% zoom, and at any width once the page was zoomed in far enough.
 * That breaks the first principle, no chrome that eats the page.
 *
 * The writer chose the behaviour on 2026-12-01: where there is room the panel floats beside the page as
 * before; where there is not, the page area makes room on its right, moving the page left as far as it
 * must, and when the page then does not fit, the page area scrolls sideways under its own edge rather
 * than under the panel.
 *
 * The test builds its own document by typing and by clicking the heading cards, and changes the window
 * width, the zoom, the panel, the outline sidebar and the layout with the controls a writer uses. Every
 * check is a measurement of what is drawn: the rectangles of the sheets (or, in web layout, of the
 * page), cut to the part of the page area that is on screen, against the rectangles of the panel and
 * the buttons.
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

const VISIBLE_KEY = 'practicaldocs:floating-contents-visible'
const PERSISTED_KEYS = [
  'practicaldocs:default:document',
  'practicaldocs:default:layout',
  'practicaldocs:profiles',
  'practicaldocs:server-url',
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
  await shoot('floating-contents-room-failure.png').catch(() => {})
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
// A fresh start: the panel at its default, and no server a stray autosave could reach.
await evaluate(`(() => {
  localStorage.removeItem(${JSON.stringify(VISIBLE_KEY)})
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

const TOGGLE = `document.querySelector('.pdoc-floating-contents-toggle')`
const ZOOM_IN = `document.querySelectorAll('.pdoc-zoom-level-bar button')[1]`
const ZOOM_RESET = `document.querySelector('.pdoc-zoom-level-bar button.auto-width')`
const AUTO_WIDTH = `document.querySelector('.pdoc-auto-width-button')`
const OUTLINE = `document.querySelector('.pdoc-status-bar-left button')`
const LAYOUT_MENU = `[...document.querySelectorAll('.pdoc-status-bar-left button')].find((b) => /^(Page|Web) View/.test(b.textContent.trim()))`
const layoutItem = (name) =>
  `[...document.querySelectorAll('.pdoc-layout-dropdown-item')].find((el) => el.textContent.trim() === ${JSON.stringify(name)})`

// ---------------------------------------------------------------------------------------------
// Measuring. What is on screen, nothing else.
// ---------------------------------------------------------------------------------------------
const readLayout = `(() => {
  const rect = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null
  }
  // Drawn and not hidden: the back-to-top button keeps its box while it waits to be needed.
  const shown = (el) => {
    if (!el) return null
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return null
    return rect(el)
  }
  const area = document.querySelector('.pdoc-zoomable-container')
  const box = area.getBoundingClientRect()
  // The part of the page area a page can be seen in: inside its border, without its scrollbars.
  const view = {
    l: box.left + area.clientLeft, t: box.top + area.clientTop,
    r: box.left + area.clientLeft + area.clientWidth, b: box.top + area.clientTop + area.clientHeight,
  }
  const clip = (r) => {
    const c = { l: Math.max(r.l, view.l), r: Math.min(r.r, view.r), t: Math.max(r.t, view.t), b: Math.min(r.b, view.b) }
    return c.r > c.l && c.b > c.t ? c : null
  }
  const web = area.classList.contains('pdoc-web-container')
  // In page layout the paper is the sheets; in web layout it is the page itself.
  const papers = (web ? [document.querySelector('.pdoc-page-content')] : [...document.querySelectorAll('.pdoc-page-sheet')])
    .map(rect).filter(Boolean)
  const sheet = papers.find((p) => p.b > view.t && p.t < view.b) || null
  return {
    web,
    view, papers: papers.map(clip).filter(Boolean), sheet,
    // The window's width without the page area's own scrollbar.
    windowRight: window.innerWidth - (area.offsetWidth - area.clientWidth - 2 * area.clientLeft),
    scrollsSideways: area.scrollWidth > area.clientWidth + 1,
    zoom: (document.querySelector('.pdoc-zoom-level-bar button.auto-width')?.textContent || '').trim(),
    panel: shown(document.querySelector('.pdoc-floating-contents-panel')),
    toggle: shown(document.querySelector('.pdoc-floating-contents-toggle')),
    back: shown(document.querySelector('.pdoc-back-top')),
  }
})()`
const round = (r) => (r ? `${Math.round(r.l)}..${Math.round(r.r)} x ${Math.round(r.t)}..${Math.round(r.b)}` : 'none')
const meets = (a, b) => a.l < b.r - 0.5 && a.r > b.l + 0.5 && a.t < b.b - 0.5 && a.b > b.t + 0.5

// The one rule, for every floating thing that is drawn: it shares no point with the visible paper.
const checkClear = async (label, shotName) => {
  const m = await evaluate(readLayout)
  const floating = [['the panel', m.panel], ['the toggle', m.toggle], ['the back-to-top button', m.back]]
    .filter(([, r]) => r)
  check(`${label}: some paper is on screen`, m.papers.length > 0, `${m.papers.length} piece(s)`)
  for (const [name, r] of floating) {
    const hit = m.papers.find((p) => meets(r, p))
    check(`${label}: ${name} lies off the page`, !hit,
      `${name} ${round(r)}${hit ? `, paper ${round(hit)}` : ''}`)
  }
  // Sideways scrolling brings any part of the page to any place in the page area, so then nothing
  // may float over the page area at all.
  if (m.scrollsSideways) {
    const over = floating.filter(([, r]) => r.l < m.view.r - 0.5)
    check(`${label}: the page area scrolls sideways, and nothing floats over it`, over.length === 0,
      `page area to ${Math.round(m.view.r)}; ${floating.map(([n, r]) => `${n} from ${Math.round(r.l)}`).join(', ')}`)
  }
  if (shotName) await shoot(shotName)
  return m
}
// Where room is plenty, the page stays where it always was: in the middle of the window, beside the
// page area's scrollbar, with nothing taken from the page area.
const checkCentred = async (label) => {
  const m = await evaluate(readLayout)
  const left = m.sheet.l - m.view.l
  const right = m.windowRight - m.sheet.r
  check(`${label}: the page stays in the middle of the window, as before`,
    m.view.l === 0 && Math.abs(left - right) <= 2,
    `page area from ${Math.round(m.view.l)}; ${Math.round(left)} px left of the page, ${Math.round(right)} px right of it`)
}

const resize = async (width, height) => {
  await setViewport(width, height)
  await sleep(1200)
}

// ---------------------------------------------------------------------------------------------
// The document: four headings and enough lines between them to fill more than one sheet, so the
// back-to-top button has somewhere to come from.
// ---------------------------------------------------------------------------------------------
const SECTIONS = [['Bab Satu', 1], ['Latar Belakang', 2], ['Bab Dua', 1], ['Metode', 2]]
const FILLER = 12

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
await sleep(3000)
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
await sleep(3000)
const made = await evaluate(`document.querySelectorAll('.ProseMirror [data-toc-id]').length`)
check('the four headings were made', made === SECTIONS.length, String(made))
const sheets = await evaluate(`document.querySelectorAll('.pdoc-page-sheet').length`)
check('the document spans more than one sheet', sheets >= 2, `${sheets} sheets`)
const rows = await evaluate(`document.querySelectorAll('.pdoc-floating-contents-row').length`)
check('the panel is shown and lists the headings', rows === SECTIONS.length, `${rows} rows`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: the panel is shown, the zoom is 100%, the window grows from 800 to 1920 px')
for (const [width, height] of [[800, 600], [1024, 768], [1280, 800], [1366, 768], [1440, 900], [1600, 900], [1920, 1080]]) {
  await resize(width, height)
  const m = await checkClear(`${width} px`, width === 800 || width === 1366 ? `floating-contents-room-${width}px.png` : null)
  check(`${width} px: the zoom is 100%`, m.zoom === '100%', m.zoom)
}
for (const width of [1600, 1920]) {
  await resize(width, 900)
  await checkCentred(`${width} px`)
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the panel is hidden; only the toggle and the back-to-top button float')
await resize(1600, 900)
await click('the toggle', TOGGLE)
await sleep(400)
const hidden = await evaluate(`!document.querySelector('.pdoc-floating-contents-panel')`)
check('the toggle hid the panel', hidden)
// To the end of the document with the keyboard, so the back-to-top button is called for.
await click('the first heading', `document.querySelector('.ProseMirror [data-toc-id]')`, { inPage: true })
await key('End', 35, 2)
await sleep(1500)
for (const [width, height] of [[800, 600], [1024, 768]]) {
  await resize(width, height)
  await sleep(800)
  const m = await checkClear(`${width} px, panel hidden`, width === 800 ? 'floating-contents-room-800px-hidden.png' : null)
  check(`${width} px, panel hidden: the back-to-top button is drawn`, !!m.back, round(m.back))
}
await resize(1600, 900)
await checkCentred('1600 px, panel hidden')
await click('the toggle', TOGGLE)
await sleep(400)
check('the toggle showed the panel again', await evaluate(`!!document.querySelector('.pdoc-floating-contents-panel')`))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: zoomed in with the status bar, at 1600 px')
await resize(1600, 900)
for (let i = 0; i < 3; i += 1) await click('zoom in', ZOOM_IN)
await sleep(1500)
let m = await checkClear('130%', 'floating-contents-room-1600px-130.png')
check('the zoom is 130%', m.zoom === '130%', m.zoom)
for (let i = 0; i < 7; i += 1) await click('zoom in', ZOOM_IN)
await sleep(1500)
m = await checkClear('200%', 'floating-contents-room-1600px-200.png')
check('the zoom is 200%', m.zoom === '200%', m.zoom)
check('200%: the page is wider than the page area, which scrolls sideways', m.scrollsSideways)
await click('the zoom level', ZOOM_RESET)
await sleep(1500)
check('the zoom is back to 100%', (await evaluate(readLayout)).zoom === '100%')

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: "auto width" fits the page into the room beside the panel')
await click('auto width', AUTO_WIDTH)
await sleep(1500)
m = await checkClear('auto width', 'floating-contents-room-1600px-auto-width.png')
check('auto width: the zoom changed', m.zoom !== '100%', m.zoom)
check('auto width: the page fits without scrolling sideways', !m.scrollsSideways)
await click('auto width again', AUTO_WIDTH)
await sleep(1500)
check('the zoom is back to 100%', (await evaluate(readLayout)).zoom === '100%')

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: the outline sidebar is open on the left, at 1600 px')
await click('the outline button', OUTLINE)
await sleep(1200)
check('the outline sidebar is open', await evaluate(`!!document.querySelector('.pdoc-toc-container')`))
await checkClear('outline open', 'floating-contents-room-1600px-outline.png')
await click('the outline button', OUTLINE)
await sleep(800)
check('the outline sidebar is closed', await evaluate(`!document.querySelector('.pdoc-toc-container')`))

// ---------------------------------------------------------------------------------------------
console.log('\nCase F: web layout, at 1366 px')
await resize(1366, 768)
await click('the layout menu', LAYOUT_MENU)
await sleep(500)
await click('Web View', layoutItem('Web View'))
await sleep(1500)
m = await checkClear('web layout', 'floating-contents-room-1366px-web.png')
check('the page is in web layout', m.web)
await click('the layout menu', LAYOUT_MENU)
await sleep(500)
await click('Page View', layoutItem('Page View'))
await sleep(1500)
check('the page is back in page layout', !(await evaluate(readLayout)).web)

// ---------------------------------------------------------------------------------------------
// Seen by the README session on 2026-12-01: the panel over a landscape sheet at 1440 px. A landscape
// section is wider than the portrait pages, so the grey beside it is narrower.
console.log('\nCase G: a landscape section after a page break, at 1440, 1600 and 1920 px')
await resize(1600, 900)
const LANDSCAPE_LINE = 'Bagian ini dicetak melintang.'
await click('the last line', `[...document.querySelectorAll('.ProseMirror p')].at(-1)`, { inPage: true })
await key('End', 35, 2)
await sleep(300)
// Ctrl+Enter is the Page Break button's shortcut; the caret lands in the line after the break.
await key('Enter', 13, 2)
await sleep(500)
await call('Input.insertText', { text: LANDSCAPE_LINE }, sessionId)
await sleep(2500)
const breaks = await evaluate(`document.querySelectorAll('.ProseMirror .pdoc-page-break').length`)
check('Ctrl+Enter made a page break', breaks === 1, `${breaks} break(s)`)
await click('the Page tab', `[...document.querySelectorAll('.pdoc-ribbon-tabs-item')].find((el) => el.textContent.trim() === 'Page')`)
await sleep(600)
await click('Orientation', `[...document.querySelectorAll('.pdoc-toolbar .pdoc-button, .pdoc-toolbar button')].find((el) => el.offsetParent && el.textContent.trim() === 'Orientation')`)
await sleep(600)
await click('Landscape', `[...document.querySelectorAll('.pdoc-page-orientation-dropdown .pdoc-dropdown__item')].find((el) => el.textContent.trim() === 'Landscape')`)
await sleep(4000)
const landscapeSpot = `[...document.querySelectorAll('.ProseMirror p')].find((el) => (el.textContent || '').trim() === ${JSON.stringify(LANDSCAPE_LINE)})`
const sheetShapes = await evaluate(`[...document.querySelectorAll('.pdoc-page-sheet')].map((s) => s.getBoundingClientRect()).map((r) => r.width > r.height ? 'landscape' : 'portrait')`)
check('the section after the break is landscape, the pages before it are not',
  sheetShapes.at(-1) === 'landscape' && sheetShapes[0] === 'portrait', JSON.stringify(sheetShapes))
for (const [width, height] of [[1440, 900], [1600, 900], [1920, 1080]]) {
  await resize(width, height)
  // Brought on screen the way a writer gets there: by clicking into the landscape page's text.
  await click('the landscape line', landscapeSpot, { inPage: true })
  await sleep(600)
  const g = await checkClear(`landscape, ${width} px`, width === 1440 ? 'floating-contents-room-1440px-landscape.png' : null)
  const wide = await evaluate(`(() => {
    const area = document.querySelector('.pdoc-zoomable-container').getBoundingClientRect()
    return [...document.querySelectorAll('.pdoc-page-sheet')].map((s) => s.getBoundingClientRect())
      .some((r) => r.width > r.height && r.bottom > area.top && r.top < area.bottom)
  })()`)
  check(`landscape, ${width} px: a landscape sheet is on screen`, wide)
  check(`landscape, ${width} px: the zoom is 100%`, g.zoom === '100%', g.zoom)
}

// ---------------------------------------------------------------------------------------------
console.log(`\nRESULT: ${failures.length === 0 ? 'PASSED' : `FAILED -- ${failures.length} check(s)`}`)
for (const label of failures) console.log(`  - ${label}`)
await finish(failures.length === 0 ? 0 : 1)
