/**
 * Acceptance test for paginated page view.
 *
 * The requirement, from the user's LibreOffice comparison: the editor shows discrete sheets of paper,
 * a long paragraph splits between its own text lines at the page boundary, and the band made of
 * bottom margin + sheet gap + top margin holds no text at all.
 *
 * This test measures where text actually lands. Every text line rect must lie entirely inside some
 * sheet's text column. It also guards the two defects that made the previous engine unusable: a
 * scroll container taller than its content, and a render loop that never settles.
 *
 * The document comes from a storage server of the test's own, never the writer's, with a copy of the
 * document on it: the Open dialog and every save the editor makes - autosave among them, which an
 * opened document can trigger - go to the browser's Server API URL, so before anything is opened it is
 * pointed at STORAGE_URL, alone (the second Server API URL emptied), and everything in localStorage
 * is put back at the end. It used to open from whatever server the browser held, and every address
 * and the document fell back to built-in defaults.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL, the document's name from PAGINATION_DOC.
 * Per adr/0006 there is no fallback.
 *
 * Opens a new tab in the existing window and closes only the tabs it opened.
 */
import { mkdir, writeFile } from 'node:fs/promises'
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
const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
// The document is the writer's to choose, and it must be on the test's own storage server.
const DOCUMENT = required('PAGINATION_DOC')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const probe = await fetch(`${CDP}/json/version`).catch(() => null)
if (!probe || !probe.ok) {
  console.error(`FAIL: no CDP endpoint at ${CDP}.`)
  process.exit(1)
}
const { webSocketDebuggerUrl } = await probe.json()
const ws = new WebSocket(webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 })
const pending = new Map()
await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (!msg.id || !pending.has(msg.id)) return
  const { resolve, reject } = pending.get(msg.id)
  pending.delete(msg.id)
  if (msg.error) reject(new Error(JSON.stringify(msg.error)))
  else resolve(msg.result)
})
let nextId = 0
const call = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    nextId += 1
    pending.set(nextId, { resolve, reject })
    ws.send(JSON.stringify({ id: nextId, method, params, ...(sessionId ? { sessionId } : {}) }))
  })

const tabsBefore = new Set(
  ((await call('Target.getTargets').catch(() => ({}))).targetInfos || [])
    .filter((info) => info.type === 'page')
    .map((info) => info.targetId),
)
const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
// The whole of localStorage, put back as it was found; a list of keys would miss some.
let storedBefore = null

const evaluate = async (expression) => {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'evaluate failed')
  return r.result.value
}
const finish = async (code) => {
  if (storedBefore) {
    // Frozen before it is put back: the page keeps running and would write again over the restore.
    await evaluate(`(() => {
      const si = Storage.prototype.setItem
      localStorage.setItem = () => {}
      localStorage.removeItem = () => {}
      localStorage.clear = () => {}
      Storage.prototype.clear.call(localStorage)
      const saved = ${JSON.stringify(storedBefore)}
      for (const [k, v] of Object.entries(saved)) si.call(localStorage, k, v)
      return true
    })()`).catch(() => {})
  }
  await call('Target.closeTarget', { targetId }).catch(() => {})
  // Close whatever else this run opened, and nothing else.
  //
  // Exporting to PDF opens a tab of its own, so closing only the tab this file created still left
  // one behind on every run. Tabs that existed before the run are the writer's and are never
  // touched - the set is captured at startup for exactly that reason.
  const { targetInfos = [] } = await call('Target.getTargets').catch(() => ({}))
  for (const info of targetInfos) {
    if (info.type === 'page' && !tabsBefore.has(info.targetId)) {
      await call('Target.closeTarget', { targetId: info.targetId }).catch(() => {})
    }
  }
  ws.close()
  process.exit(code)
}
let bailing = false
const bail = async (e) => { if (bailing) return; bailing = true; console.error('\nRESULT: FAILED -- unexpected error'); console.error(e?.stack || String(e)); await finish(1) }
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)

await call('Page.enable', {}, sessionId)
await call('Runtime.enable', {}, sessionId)
// Waits for the editor of the page now loaded: a reload leaves the old page answering for a moment,
// so the old one is marked and not taken for the new one.
const waitForEditor = async () => {
  for (let i = 0; i < 150; i += 1) {
    if (await evaluate(`!window.__pdocOldPage && !!document.querySelector('.ProseMirror')`).catch(() => false)) break
    await sleep(200)
  }
  await sleep(2000)
}
await waitForEditor()

// The layout after a change, once it stands. The engine waits before it solves, then solves again to
// confirm (adr 0027): on the thesis the last solve of a margin change ends about 6.5 s after it, and a
// fixed wait of 3 s measured the page before that, 1360 lines in the band of a page that came out right.
// So this waits for a solve newer than `before`, the solve as it stood before the change, and then
// until three reads a second apart find the same one. An engine that never solves again for the change
// never gets past the first: the wait ends at its limit and the page is measured as it is.
// The editor is found as the checks below find it, since `window.__ed` is set only further down.
const SOLVE = `(() => {
  let ed = window.__ed
  if (!ed) {
    let el = document.querySelector('.ProseMirror')
    while (el && !el.__vueParentComponent) el = el.parentElement
    let inst = el && el.__vueParentComponent
    while (inst && !ed) { const p = inst.provides || {}; if (p.editor?.value?.state) ed = p.editor.value; inst = inst.parent }
  }
  const storage = ed && (ed.extensionStorage?.pagination || ed.storage?.pagination)
  return JSON.stringify(storage?.solve ?? null)
})()`
const solveNow = () => evaluate(SOLVE)
const waitForLayout = async (before, { still = 3, limit = 60 } = {}) => {
  let last = await solveNow()
  let moved = last !== before
  let unchanged = 0
  for (let i = 0; i < limit && !(moved && unchanged >= still); i += 1) {
    await sleep(1000)
    const now = await solveNow()
    if (now !== before) moved = true
    unchanged = now === last ? unchanged + 1 : 0
    last = now
  }
  return moved && unchanged >= still
}

storedBefore = await evaluate(`(() => {
  const o = {}
  for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }
  return o
})()`)
// The Open dialog reads the test's own server, and any save the editor makes goes there, alone.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:server-url-2')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(`${STORAGE}/api/documents/save`)})
  localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
  window.__pdocOldPage = true
  return true
})()`)
await call('Page.reload', {}, sessionId)
await waitForEditor()

await evaluate(`(() => { window.__raf = 0; const o = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => { window.__raf++; return o(cb) }; return 1 })()`)

// open the document under test
const beforeOpening = await solveNow()
// The Open dialog has no button of its own any more; it is reached through the status control.
const statusClicked = await evaluate(`(() => {
    const status = document.querySelector('[data-testid="document-status"]')
    if (!status) return 'NO_STATUS_BUTTON'
    status.click()
    return 'CLICKED'
  })()`)
if (statusClicked !== 'CLICKED') throw new Error(`could not reach the status control: ${statusClicked}`)
await sleep(700)
const openEntry = await evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open Document...')
    if (!btn) return 'NO_OPEN_ENTRY'
    btn.click()
    return 'CLICKED'
  })()`)
if (openEntry !== 'CLICKED') throw new Error(`could not reach Open Document: ${openEntry}`)
await sleep(2000)
const opened = await evaluate(`(() => {
  const modal = [...document.querySelectorAll('.t-dialog')].find(d => d.textContent.includes('Open & Load Document'))
  if (!modal) return 'MODAL_NOT_OPEN'
  const btns = [...modal.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Open Document')
  const labels = btns.map(b => { let n = b; for (let i = 0; i < 6 && n; i++) { const m = (n.textContent || '').match(/Folder:\\s*(\\S+?)\\s/); if (m) return m[1]; n = n.parentElement } return '?' })
  const i = labels.indexOf(${JSON.stringify(DOCUMENT)})
  if (i < 0) return 'DOCUMENT_NOT_ON_SERVER'
  btns[i].click(); return 'OPENED'
})()`)
if (opened !== 'OPENED') { console.error(`FAIL: could not open ${DOCUMENT}: ${opened}`); await finish(1) }
await sleep(1500)
await evaluate(`(() => { const d = [...document.querySelectorAll('.t-dialog')].find(x => x.offsetParent !== null && x.textContent.includes('Replace the current document')); if (d) { const ok = [...d.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open Document'); if (ok) ok.click() } return 1 })()`)
const openedSettled = await waitForLayout(beforeOpening, { limit: 120 })
console.log(`the opened document's layout ${openedSettled ? 'stood still' : 'did not settle within 120 s'}`)

const failures = []
const check = (label, ok, detail) => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!ok) failures.push(label)
}

// ---------------------------------------------------------------------------
console.log(`\nDocument under test: ${DOCUMENT}`)
// Where each drawn sheet's text column is, read from the sheet the engine drew and the two guides it
// put at the column's top and bottom (`renderSheets`, src/extensions/pagination/index.js). The test once
// placed sheet n at n x (page height + gap) from the CSS variables. The engine positions its sheets
// itself, about half a pixel a sheet away from that, so by sheet 12 of a real document a line 2.7 px
// inside its column was counted as in the band (measured 2026-12-01). This reads the drawn positions
// instead, in the page's own coordinates.
const DRAWN_COLUMNS = `(() => [...document.querySelectorAll('.pdoc-page-content > .pdoc-page-sheet')].map((sheet) => {
  const box = sheet.getBoundingClientRect()
  const top = sheet.querySelector('.pdoc-page-sheet-guide.top')?.getBoundingClientRect()
  const bottom = sheet.querySelector('.pdoc-page-sheet-guide.bottom')?.getBoundingClientRect()
  return { top: box.top, bottom: box.bottom, colTop: top ? top.top : box.top, colBottom: bottom ? bottom.top : box.bottom }
}))()`
// The sheet a line lies on, and whether it is inside that sheet's column. A line on no sheet is in a gap.
const PLACE_LINE = `(columns, top, bottom) => {
  const index = columns.findIndex((c) => top >= c.top - 1 && top < c.bottom)
  if (index < 0) return { sheet: null, inside: false }
  const c = columns[index]
  return { sheet: index + 1, inside: top >= c.colTop - 1 && bottom <= c.colBottom + 1, colTop: c.colTop, colBottom: c.colBottom }
}`

const geometry = await evaluate(`(() => {
  const pc = document.querySelector('.pdoc-page-content')
  const pm = document.querySelector('.ProseMirror')
  const ruler = document.createElement('div')
  ruler.style.cssText = 'position:absolute;visibility:hidden;width:1px'
  pc.appendChild(ruler)
  const measure = (v, fallback) => {
    ruler.style.height = 'var(' + v + ', ' + fallback + ')'
    return ruler.getBoundingClientRect().height
  }
  const pageH = measure('--pdoc-page-height', '29.7cm')
  const mTop = measure('--pdoc-page-margin-top', '0cm')
  const mBot = measure('--pdoc-page-margin-bottom', '0cm')
  const gap = measure('--pdoc-page-sheet-gap', '16px')
  ruler.remove()

  const origin = pc.getBoundingClientRect().top
  const lines = []
  // A formula is measured by its own box - the part of its line it takes up - and not by the glyphs
  // inside it: a superscript or a prime is raised above the formula's box by design, and a glyph's box
  // reaches the font's whole ascent, so its ink can stand above the line it belongs to. Measured: a
  // prime 2px above its formula, at the top of a sheet whose line sat inside the column. Print shows
  // that ink the same way; what has to stay inside the column is the line.
  const outsideFormulas = { acceptNode: (t) => (t.parentElement && t.parentElement.closest('.katex') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) }
  const walk = document.createTreeWalker(pm, NodeFilter.SHOW_TEXT, outsideFormulas)
  let n
  while ((n = walk.nextNode())) {
    if (!n.textContent || !n.textContent.trim()) continue
    const range = document.createRange()
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) {
      if (r.height > 0 && r.width > 0) lines.push({ top: r.top - origin, bottom: r.bottom - origin, text: n.textContent.trim().slice(0, 30) })
    }
  }
  for (const formula of pm.querySelectorAll('.katex')) {
    const r = formula.getBoundingClientRect()
    if (r.height > 0 && r.width > 0) lines.push({ top: r.top - origin, bottom: r.bottom - origin, text: (formula.textContent || '').trim().slice(0, 30) })
  }
  lines.sort((a, b) => a.top - b.top)

  const stride = pageH + gap
  const columns = ${DRAWN_COLUMNS}
  const place = ${PLACE_LINE}
  const offenders = []
  for (const l of lines) {
    // allow a sub-pixel tolerance for rounding in line boxes
    const at = place(columns, l.top + origin, l.bottom + origin)
    if (!at.inside) {
      offenders.push({ sheet: at.sheet ?? 'gap', top: Math.round(l.top), bottom: Math.round(l.bottom),
                       colTop: at.sheet ? Math.round(at.colTop - origin) : null, colBottom: at.sheet ? Math.round(at.colBottom - origin) : null, text: l.text })
    }
  }

  const sc = document.querySelector('.pdoc-zoomable-container')
  const zc = document.querySelector('.pdoc-zoomable-content')
  return {
    pageH, mTop, mBot, gap, columnHeight: pageH - mTop - mBot,
    lineCount: lines.length,
    contentHeight: pc.clientHeight,
    forcedHeight: parseFloat(zc.style.height) || zc.getBoundingClientRect().height,
    scrollHeight: sc.scrollHeight, viewport: sc.clientHeight,
    offenders: offenders.length, sample: offenders.slice(0, 8),
    sheets: Math.max(1, Math.ceil(pc.clientHeight / stride)),
  }
})()`)

const r = Math.round
console.log(`  sheet ${r(geometry.pageH)}px, margins top ${r(geometry.mTop)}px / bottom ${r(geometry.mBot)}px, gap ${r(geometry.gap)}px`)
console.log(`  text column per sheet: ${r(geometry.columnHeight)}px`)
console.log(`  ${geometry.lineCount} text lines across about ${geometry.sheets} sheets\n`)

check(
  'every text line sits inside a sheet text column',
  geometry.offenders === 0,
  `${geometry.offenders} of ${geometry.lineCount} lines fall in the bottom-margin / gap / top-margin band`,
)
for (const o of geometry.sample) {
  console.log(`          sheet ${o.sheet}: line ${o.top}-${o.bottom}px vs column ${o.colTop}-${o.colBottom}px  "${o.text}"`)
}

check(
  'the scroll container is not taller than its content',
  Math.abs(geometry.forcedHeight - geometry.contentHeight) <= 2,
  `container ${r(geometry.forcedHeight)}px vs content ${r(geometry.contentHeight)}px`,
)

const raf1 = await evaluate(`window.__raf`)
await sleep(2000)
const raf2 = await evaluate(`window.__raf`)
check('the page settles when idle', raf2 - raf1 <= 4, `${raf2 - raf1} animation frames scheduled in 2 s while idle`)

// The container animates scrolling (scroll-behavior: smooth), so read the value only once it has
// stopped moving. Sampling mid-flight would report a false failure.
const scroll = await evaluate(`(async () => {
  const sc = document.querySelector('.pdoc-zoomable-container')
  const settle = async () => {
    let last = -1
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 100))
      if (sc.scrollTop === last) return sc.scrollTop
      last = sc.scrollTop
    }
    return sc.scrollTop
  }
  sc.scrollTop = sc.scrollHeight
  const bottom = await settle()
  sc.scrollTop = 0
  const backToTop = await settle()
  return { bottom, backToTop, maxScrollTop: sc.scrollHeight - sc.clientHeight }
})()`)
check('scrolling reaches the true bottom', Math.abs(scroll.bottom - scroll.maxScrollTop) <= 2, `stopped at ${scroll.bottom} of ${scroll.maxScrollTop}`)
check('scrolling returns to the top', scroll.backToTop === 0, `landed at ${scroll.backToTop} after scrolling back from ${scroll.bottom}`)

// ---------------------------------------------------------------------------
// The spacers are decorations, so they must never reach the document, the saved HTML or the JSON.
// If they ever did, every save file would carry them and reopening would compound them.
const leak = await evaluate(`(() => {
  let el = document.querySelector('.ProseMirror')
  while (el && !el.__vueParentComponent) el = el.parentElement
  let inst = el && el.__vueParentComponent
  let ed = null
  while (inst) { const p = inst.provides || {}; if (p.editor?.value?.state) { window.__p = p; ed = p.editor.value; break } inst = inst.parent }
  if (!ed) return { unreachable: true }
  window.__ed = ed
  return {
    renderedSpacers: document.querySelectorAll('.ProseMirror .pdoc-page-spacer').length,
    inHtml: ed.getHTML().includes('pdoc-page-spacer'),
    inJson: JSON.stringify(ed.getJSON()).includes('pdoc-page-spacer'),
    inText: ed.getText().includes('pdoc-page-spacer'),
  }
})()`)
check('spacers are rendered as decorations', !leak.unreachable && leak.renderedSpacers > 0, `${leak.renderedSpacers} spacer(s) in the view`)
check('spacers never reach the saved content', leak.inHtml === false && leak.inJson === false && leak.inText === false,
  `html ${leak.inHtml}, json ${leak.inJson}, text ${leak.inText}`)

// ---------------------------------------------------------------------------
// Editing must repaginate, and must not disturb the document itself.
const liveStats = `(() => {
  const pc = document.querySelector('.pdoc-page-content')
  const ruler = document.createElement('div')
  ruler.style.cssText = 'position:absolute;visibility:hidden;width:1px'
  pc.appendChild(ruler)
  const m = (v, f) => { ruler.style.height = 'var(' + v + ', ' + f + ')'; return ruler.getBoundingClientRect().height }
  const pageH = m('--pdoc-page-height', '29.7cm'), mTop = m('--pdoc-page-margin-top', '0cm')
  const mBot = m('--pdoc-page-margin-bottom', '0cm'), gap = m('--pdoc-page-sheet-gap', '16px')
  ruler.remove()
  const stride = pageH + gap, origin = pc.getBoundingClientRect().top
  const pm = document.querySelector('.ProseMirror')
  const columns = ${DRAWN_COLUMNS}
  const place = ${PLACE_LINE}
  let bad = 0
  const offenders = []
  // Formulas by their own box, not by the glyphs inside them (see the opening check above).
  const w = document.createTreeWalker(pm, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement && t.parentElement.closest('.katex') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) })
  const r = document.createRange()
  const boxes = []
  let n
  while ((n = w.nextNode())) {
    if (!n.textContent || !n.textContent.trim()) continue
    r.selectNodeContents(n)
    for (const c of r.getClientRects()) boxes.push({ c, text: n.textContent.trim().slice(0, 30) })
  }
  for (const formula of pm.querySelectorAll('.katex')) boxes.push({ c: formula.getBoundingClientRect(), text: (formula.textContent || '').trim().slice(0, 30) })
  for (const { c, text } of boxes) {
    if (c.height <= 0) continue
    const at = place(columns, c.top, c.bottom)
    if (!at.inside) {
      bad++
      if (offenders.length < 6) offenders.push({ sheet: at.sheet ?? 'gap', top: Math.round(c.top - origin), bottom: Math.round(c.bottom - origin),
        colTop: at.sheet ? Math.round(at.colTop - origin) : null, colBottom: at.sheet ? Math.round(at.colBottom - origin) : null, text })
    }
  }
  // The bottom margin each sheet is drawn with, from its box to its bottom guide: the engine draws the
  // sheets from the geometry it last solved for, so they show whether it took a change of the page.
  const drawn = columns.map((c) => c.bottom - c.colBottom)
  return { bad, offenders, spacers: pm.querySelectorAll('.pdoc-page-spacer').length,
           drawnBottom: { min: Math.round(Math.min(...drawn)), max: Math.round(Math.max(...drawn)) },
           marginBottom: Math.round(mBot), marginTop: Math.round(mTop),
           pageHeight: Math.round(pageH), stride: Math.round(stride),
           chars: window.__ed.state.doc.textContent.length }
})()`

const MARKER = 'PAGINATION PROBE MARKER. '
const baseline = await evaluate(liveStats)
await evaluate(`(() => { window.__ed.commands.focus('start'); return 1 })()`)
await sleep(400)
let before = await solveNow()
await call('Input.insertText', { text: MARKER }, sessionId)
const typedSettled = await waitForLayout(before)
const typed = await evaluate(liveStats)
check('typing repaginates instead of dropping the page breaks', typed.bad === 0 && typed.spacers > 0,
  `${typed.bad} lines in the band, ${typed.spacers} spacers, the layout ${typedSettled ? 'stood still' : 'did not settle'}`)
check('typed text reaches the document', typed.chars === baseline.chars + MARKER.length,
  `${baseline.chars} -> ${typed.chars} characters`)

before = await solveNow()
await evaluate(`(() => { window.__ed.commands.undo(); return 1 })()`)
const undoneSettled = await waitForLayout(before)
const undone = await evaluate(liveStats)
const markerGone = await evaluate(`!window.__ed.state.doc.textContent.includes(${JSON.stringify(MARKER.trim())})`)
check('undo restores the document exactly', undone.chars === baseline.chars && markerGone,
  `${undone.chars} characters, marker removed: ${markerGone}`)
check('undo leaves the page breaks correct', undone.bad === 0 && undone.spacers > 0,
  `${undone.bad} lines in the band, ${undone.spacers} spacers, the layout ${undoneSettled ? 'stood still' : 'did not settle'}`)

// A margin change alters the geometry without touching the document, which the engine cannot see
// from document changes alone.
before = await solveNow()
await evaluate(`(() => { window.__p.page.value.margin.bottom = 6; return 1 })()`)
const remarginedSettled = await waitForLayout(before)
const remargined = await evaluate(liveStats)
// Lines inside the drawn columns are not enough: an engine that never solves again keeps drawing the
// old columns, and the text still fits them. So the engine must have solved again for the change, and
// drawn every sheet with the new margin: the smallest drawn margin as well as the largest. The largest
// alone passed while the sheets drawn before the change kept their old guide lines and only the sheets
// the change added had the new one (113px beside 227px on the thesis, 96px beside 227px on tesis4).
const takenUp = remarginedSettled && Math.abs(remargined.drawnBottom.max - remargined.marginBottom) <= 1 &&
  Math.abs(remargined.drawnBottom.min - remargined.marginBottom) <= 1
check('changing the bottom margin repaginates', remargined.bad === 0 && remargined.marginBottom > baseline.marginBottom && takenUp,
  `bottom margin ${baseline.marginBottom}px -> ${remargined.marginBottom}px, sheets drawn with ${remargined.drawnBottom.min}-${remargined.drawnBottom.max}px, ${remargined.bad} lines in the band, ${remargined.spacers} spacers, the layout ${remarginedSettled ? 'stood still' : 'did not settle'}`)
for (const o of remargined.offenders || []) {
  console.log(`          sheet ${o.sheet}: line ${o.top}-${o.bottom} vs column ${o.colTop}-${o.colBottom}  "${o.text}"`)
}
before = await solveNow()
await evaluate(`(() => { window.__p.page.value.margin.bottom = 3; return 1 })()`)
await waitForLayout(before)

// ---------------------------------------------------------------------------
// Export builds its own document from the live DOM. The spacers must not travel with it, or their
// blank space would stack on top of the browser's own @page breaks in the PDF.
const printHtml = await evaluate(`(async () => {
  const p = window.__p
  if (!p || !p.exportFile) return { unreachable: true }
  p.exportFile.value.pdf = true
  await new Promise(r => setTimeout(r, 1500))
  const iframe = document.querySelector('.pdoc-print-iframe')
  const srcdoc = iframe ? iframe.getAttribute('srcdoc') || '' : ''
  const dialog = [...document.querySelectorAll('.t-dialog')].find(d => d.offsetParent !== null)
  if (dialog) {
    const cancel = [...dialog.querySelectorAll('button')].find(b => /cancel|batal/i.test(b.textContent))
    if (cancel) cancel.click()
  }
  p.exportFile.value.pdf = false
  await new Promise(r => setTimeout(r, 500))
  // Parse rather than string-match: the stylesheet legitimately mentions --pdoc-page-total-height as a
  // CSS fallback, and only the inline value on the sheet element would distort the print layout.
  const parsed = new DOMParser().parseFromString(srcdoc, 'text/html')
  const sheet = parsed.querySelector('.pdoc-page-content')
  return {
    built: srcdoc.length > 0,
    hasSpacer: parsed.querySelectorAll('.pdoc-page-spacer').length > 0,
    inlinePaddedHeight: sheet ? sheet.style.getPropertyValue('--pdoc-page-total-height') : 'NO_SHEET',
    carriesText: srcdoc.includes('Latar Belakang'),
  }
})()`)
if (printHtml.unreachable) {
  check('the exported document excludes the screen spacers', false, 'could not reach the export state')
} else {
  check('the export document is built from the live page', printHtml.built && printHtml.carriesText, `srcdoc built: ${printHtml.built}, carries text: ${printHtml.carriesText}`)
  check('the exported document excludes the screen spacers', printHtml.hasSpacer === false && printHtml.inlinePaddedHeight === '',
    `spacer elements: ${printHtml.hasSpacer}, inline padded height: ${JSON.stringify(printHtml.inlinePaddedHeight)}`)
}

await mkdir(SHOTS, { recursive: true })
const shot = await call('Page.captureScreenshot', { format: 'png' }, sessionId)
await writeFile(path.join(SHOTS, 'pagination-geometry-top.png'), Buffer.from(shot.data, 'base64'))
await evaluate(`(() => { document.querySelector('.pdoc-zoomable-container').scrollTop = ${Math.round(geometry.pageH * 0.75)}; return 1 })()`)
await sleep(800)
const shot2 = await call('Page.captureScreenshot', { format: 'png' }, sessionId)
await writeFile(path.join(SHOTS, 'pagination-geometry-boundary.png'), Buffer.from(shot2.data, 'base64'))
console.log('\nscreenshots: tests/screenshots/pagination-geometry-top.png, pagination-geometry-boundary.png')

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- no text sits in the margin or gap band.')
await finish(0)
