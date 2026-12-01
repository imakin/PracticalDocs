/**
 * A small contents floats beside the page, above the back-to-top button, and takes the writer to a
 * heading with one click.
 *
 * Asked for by the writer: navigating a thesis meant scrolling back to its table of contents. The
 * floating contents lists every section heading - its number, its text and the page it is on - in a
 * panel that scrolls on its own, and a toggle beside the back-to-top button hides and shows it. The
 * choice is remembered by the browser.
 *
 * The test builds its own document by typing and by clicking the heading cards, and drives the panel
 * with the mouse. Every check reads what is on screen: the rows, where the heading's first line lands
 * in the page area, where the caret is, which sheet a heading is drawn on.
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
  await shoot('floating-contents-failure.png').catch(() => {})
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

// Where to click an element, read without moving anything: the floating panel and its toggle are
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

const PANEL = `document.querySelector('.pdoc-floating-contents-panel')`
const TOGGLE = `document.querySelector('.pdoc-floating-contents-toggle')`
const rowFor = (text) =>
  `[...document.querySelectorAll('.pdoc-floating-contents-row')]` +
  `.find((el) => (el.querySelector('.pdoc-floating-contents-text')?.textContent || '').trim() === ${JSON.stringify(text)})`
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
console.log('\nCase A: the panel is shown by default and lists every heading with its page')

const readPanel = `(() => {
  const panel = document.querySelector('.pdoc-floating-contents-panel')
  const toggle = document.querySelector('.pdoc-floating-contents-toggle')
  const back = document.querySelector('.pdoc-back-top')
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } }
  // The first rendered line of a heading, not its box, which can start in the sheet before.
  const lineTop = (el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null)
    const range = document.createRange()
    let node
    while ((node = walk.nextNode())) {
      if (!node.textContent.trim()) continue
      range.selectNodeContents(node)
      const rect = [...range.getClientRects()].find((r) => r.width > 0 && r.height > 0)
      if (rect) return rect.top
    }
    return el.getBoundingClientRect().top
  }
  const sheets = [...document.querySelectorAll('.pdoc-page-sheet')].map((s) => s.getBoundingClientRect())
  const headings = [...document.querySelectorAll('.ProseMirror [data-toc-id]')].map((el) => {
    const top = lineTop(el)
    return {
      text: el.textContent.replace(/\\s+/g, ' ').trim(),
      number: (el.querySelector('.pdoc-heading-number')?.textContent || '').replace(/\\s+/g, ' ').trim(),
      level: Number(el.tagName.slice(1)),
      sheet: sheets.findIndex((r) => top >= r.top && top < r.bottom) + 1,
    }
  })
  const rows = panel ? [...panel.querySelectorAll('.pdoc-floating-contents-row')].map((row) => ({
    label: (row.querySelector('.pdoc-floating-contents-label')?.textContent || '').trim(),
    text: (row.querySelector('.pdoc-floating-contents-text')?.textContent || '').trim(),
    page: (row.querySelector('.pdoc-floating-contents-page')?.textContent || '').trim(),
    // The row's first item, the number or the text: where the row starts, whatever the number's width.
    startLeft: Math.round(row.firstElementChild.getBoundingClientRect().left),
  })) : []
  return {
    panel: box(panel), toggle: box(toggle), back: box(back),
    panelScroll: panel ? { height: panel.scrollHeight, client: panel.clientHeight, top: panel.scrollTop } : null,
    pressed: toggle?.getAttribute('aria-pressed') ?? null,
    empty: (panel?.querySelector('.pdoc-floating-contents-empty')?.textContent || '').trim(),
    sheet: box(document.querySelector('.pdoc-page-sheet')),
    floating: box(document.querySelector('.pdoc-main-floating-actions')),
    sheetCount: sheets.length,
    headings, rows,
  }
})()`
const a = await evaluate(readPanel)
for (const row of a.rows) console.log(`          ${JSON.stringify(row.label)} ${JSON.stringify(row.text)} -> ${JSON.stringify(row.page)}`)
check('the toggle is on screen', !!a.toggle && a.toggle.right > a.toggle.left, JSON.stringify(a.toggle))
check('the panel is shown without being asked for', !!a.panel, JSON.stringify(a.panel))
check('the toggle says the panel is shown', a.pressed === 'true', String(a.pressed))
check('the toggle sits right above the back-to-top button',
  !!a.back && a.toggle.bottom <= a.back.top && a.back.top - a.toggle.bottom <= 12 &&
    Math.abs(a.toggle.right - a.back.right) <= 1,
  `toggle ${JSON.stringify(a.toggle)}, back-to-top ${JSON.stringify(a.back)}`)
check('the panel sits above the toggle, on the same right edge',
  a.panel.bottom <= a.toggle.top && Math.abs(a.panel.right - a.toggle.right) <= 1,
  `panel ${JSON.stringify(a.panel)}`)
check('the panel does not cover the sheet at this window width',
  a.panel.left >= a.sheet.right, `panel from ${Math.round(a.panel.left)}, sheet to ${Math.round(a.sheet.right)}`)
check('the document spans several sheets', a.sheetCount >= 3, `${a.sheetCount} sheets`)
check('every heading is listed, in order',
  JSON.stringify(a.rows.map((r) => r.text)) === JSON.stringify(a.headings.map((h) => h.text.slice(h.number.length).trim())),
  JSON.stringify(a.rows.map((r) => r.text)))
check('each row carries the number drawn on its heading',
  a.rows.every((r, i) => r.label === a.headings[i].number), JSON.stringify(a.rows.map((r) => r.label)))
const expectedPages = a.headings.map((h) => String(h.sheet))
check('each row gives the sheet its heading is drawn on',
  JSON.stringify(a.rows.map((r) => r.page)) === JSON.stringify(expectedPages),
  `${JSON.stringify(a.rows.map((r) => r.page))} against ${JSON.stringify(expectedPages)}`)
check('not every heading is on the same page', new Set(a.rows.map((r) => r.page)).size > 1,
  JSON.stringify(a.rows.map((r) => r.page)))
const startsAt = (level) => [...new Set(a.rows.filter((r, i) => a.headings[i].level === level).map((r) => r.startLeft))]
check('every first level row starts at one edge', startsAt(1).length === 1, JSON.stringify(startsAt(1)))
check('a first level row keeps a distance from the panel\'s left edge',
  startsAt(1)[0] - a.panel.left >= 6, `row at ${startsAt(1)[0]}, panel edge at ${Math.round(a.panel.left)}`)
check('every second level row starts at one edge, further in',
  startsAt(2).length === 1 && startsAt(2)[0] > startsAt(1)[0],
  `${JSON.stringify(startsAt(1))} then ${JSON.stringify(startsAt(2))}`)
await shoot('floating-contents.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: a click on a row takes the page to the heading and the caret into it')

const scroller = `document.querySelector('.pdoc-zoomable-container')`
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
    caretInside: !!sel?.anchorNode && el.contains(sel.anchorNode),
    focused: document.activeElement?.classList?.contains('ProseMirror') ?? false,
  }
})()`)

// The page area scrolls smoothly, so it is read once it has stood still.
const scrollSettled = async () => {
  let last = null
  let still = 0
  for (let i = 0; i < 40 && still < 3; i += 1) {
    await sleep(200)
    const now = await evaluate(`Math.round(${scroller}.scrollTop)`)
    still = now === last ? still + 1 : 0
    last = now
  }
  return last
}
const startedAt = await scrollSettled()
await click('the row "Bab Tiga"', rowFor('Bab Tiga'))
await scrollSettled()
const tiga = await landing('Bab Tiga')
check('the page moved to it', Math.abs(tiga.scrollTop - startedAt) > 300,
  `scrollTop ${startedAt} then ${tiga.scrollTop}`)
check('its first line is near the top of the page area', tiga.offset >= 0 && tiga.offset <= 100,
  `${tiga.offset}px below the top`)
check('the caret is in the heading', tiga.caretInside, JSON.stringify(tiga))
check('the editor has the focus, so typing goes there', tiga.focused, JSON.stringify(tiga))

await typeChar('X')
await sleep(800)
const typed = await evaluate(`(() => ({
  heading: !!(${headingFor('XBab Tiga')}),
  row: !!(${rowFor('XBab Tiga')}),
}))()`)
check('what is typed lands at the start of the heading', typed.heading, JSON.stringify(typed))
check('the panel follows the edit', typed.row, JSON.stringify(typed))
await key('Backspace', 8)
await sleep(800)
const undone = await evaluate(`({
  heading: !!(${headingFor('Bab Tiga')}), headingTyped: !!(${headingFor('XBab Tiga')}),
  plain: !!(${rowFor('Bab Tiga')}), typed: !!(${rowFor('XBab Tiga')}),
})`)
check('Backspace takes the letter out of the heading', undone.heading && !undone.headingTyped, JSON.stringify(undone))
check('and the panel follows it back', undone.plain && !undone.typed, JSON.stringify(undone))

// At another zoom: the scroll is measured from the rendered line, so the zoom must not matter.
for (let i = 0; i < 3; i += 1) {
  await click('the zoom out button',
    `document.querySelector('.pdoc-zoom-level-bar use[*|href="#pdoc-icon-minus"]')?.closest('button')`)
}
await settle()
const zoom = await evaluate(`(document.querySelector('.pdoc-zoom-level-bar .auto-width')?.textContent || '').trim()`)
check('the zoom is now 70%', zoom === '70%', zoom)
for (const title of ['Bab Dua', 'Latar Belakang']) {
  await click(`the row "${title}"`, rowFor(title))
  await scrollSettled()
  const spot = await landing(title)
  check(`at 70%, "${title}" lands near the top`, spot.offset >= 0 && spot.offset <= 100,
    `${spot.offset}px below the top`)
  check(`at 70%, the caret is in "${title}"`, spot.caretInside, JSON.stringify(spot))
}
await click('the zoom reset button', `document.querySelector('.pdoc-zoom-level-bar .auto-width')`)
await settle()

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: in a short window the panel shrinks and scrolls inside itself')
await setViewport(WIDTH, 520)
await sleep(1000)
const c = await evaluate(readPanel)
check('the panel still fits between the top of its column and the toggle',
  c.panel.top >= c.floating.top - 1 && c.panel.bottom <= c.toggle.top,
  `panel ${Math.round(c.panel.top)}..${Math.round(c.panel.bottom)}, column from ${Math.round(c.floating.top)}, toggle at ${Math.round(c.toggle.top)}`)
check('it holds more than it shows', c.panelScroll.height > c.panelScroll.client,
  `${c.panelScroll.height}px of rows in ${c.panelScroll.client}px`)
await shoot('floating-contents-short-window.png')
const pageBefore = await evaluate(`Math.round(${scroller}.scrollTop)`)
const centre = await spotOf(PANEL)
await mouse('mouseMoved', centre.x, centre.y)
await sleep(150)
await mouse('mouseWheel', centre.x, centre.y, 'none', 0, { deltaX: 0, deltaY: 120 })
await sleep(800)
const wheeled = await evaluate(`({ panel: ${PANEL}.scrollTop, page: Math.round(${scroller}.scrollTop) })`)
check('the wheel over the panel scrolls the panel', wheeled.panel > 0, `panel scrollTop ${wheeled.panel}`)
check('and not the page', wheeled.page === pageBefore, `page scrollTop ${pageBefore} then ${wheeled.page}`)
await setViewport(WIDTH, HEIGHT)
await sleep(1000)

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: the panel hides and shows, and the browser remembers')
const through = await evaluate(`(() => {
  const t = ${TOGGLE}.getBoundingClientRect()
  const at = document.elementFromPoint(t.left - 120, t.top + t.height / 2)
  return { inside: !!at?.closest('.pdoc-main-floating-actions'), at: at ? at.tagName + '.' + String(at.className).slice(0, 40) : null }
})()`)
check('beside the toggle the page takes the pointer, not the floating box', !through.inside, JSON.stringify(through))

await click('the toggle', TOGGLE)
await sleep(500)
const hidden = await evaluate(readPanel)
const stored = await evaluate(`localStorage.getItem(${JSON.stringify(VISIBLE_KEY)})`)
check('one click hides the panel', hidden.panel === null, JSON.stringify(hidden.panel))
check('the toggle stays, and says the panel is hidden', !!hidden.toggle && hidden.pressed === 'false',
  String(hidden.pressed))
check('the choice is stored', stored === 'false', JSON.stringify(stored))

await call('Page.reload', {}, sessionId)
await waitForEditor()
const reloaded = await evaluate(readPanel)
check('after a reload the panel is still hidden', reloaded.panel === null && !!reloaded.toggle,
  JSON.stringify({ panel: reloaded.panel, toggle: !!reloaded.toggle }))

await click('the toggle', TOGGLE)
await sleep(800)
const shown = await evaluate(readPanel)
check('another click shows it again', !!shown.panel && shown.pressed === 'true', String(shown.pressed))
check('with no headings it says so', shown.empty === 'No headings yet', JSON.stringify(shown.empty))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- the floating contents lists the headings, takes the page to them, and hides on request.')
await finish(0)
