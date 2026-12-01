/**
 * A table row that reaches the foot of a sheet moves to the next sheet whole, on screen and in the PDF,
 * and the page number in the margin it left is not drawn inside the table.
 *
 * Seen 2026-12-01 by the README session: a table in a portrait section, a row crossing the sheet
 * boundary drawn oddly, and the page number inside the table. The engine anchored its break inside the
 * row's longest cell, so only that cell's text moved: the row grew across the foot of the sheet, the
 * bottom margin and the gap, its short cells floated across the boundary, and the folio drawn in that
 * margin was inside the row. Print kept the row whole (`tr { page-break-inside: avoid }`).
 *
 * The test types its own document, inserts the table with the Table tab, fills it with Tab, turns the
 * page numbers on with the Page tab, and pushes the table down by typing lines above it - as many as
 * the heights it measured say are needed, so the same row reaches the foot of the sheet whatever the
 * fonts measure. Every check measures what is drawn: rows, cells, the margin guides of each sheet and
 * the folios; and the exported PDF page by page with poppler's `pdftotext` and `pdfinfo`.
 *
 * Nothing is saved anywhere: the Server API URL points at an address nobody listens on while it runs,
 * and the localStorage keys the test touches are frozen and put back at the end.
 *
 * Endpoints come from EDITOR_URL and CDP_URL, a scratch folder from TMPDIR. Per adr/0006 there is no
 * built-in fallback.
 */
import { execFileSync } from 'node:child_process'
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
  await shoot('table-row-at-sheet-foot-failure.png').catch(() => {})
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
// The engine's own record of when it last solved, read and nothing else: the debounce is 2 s and a
// confirming solve follows, so the breaks are settled once the record stands still.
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

const SCRATCH = required('TMPDIR')
const ribbonTab = (name) =>
  `[...document.querySelectorAll('.pdoc-ribbon-tabs-item')].find((el) => el.textContent.trim() === ${JSON.stringify(name)})`
const buttonByText = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-toolbar button, .pdoc-toolbar .pdoc-button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const lineByText = (text) =>
  `[...document.querySelectorAll('.ProseMirror > p')].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`

// Each row says which it is in its first cell, so it can be found on screen and in the PDF.
const ROWS = [
  ['Kepala', 'Judul kolom kedua yang cukup panjang untuk dibungkus menjadi beberapa baris di dalam sel ini.'],
  ['Baris B', 'Ringkasan temuan utama yang cukup panjang sehingga baris ini membungkus beberapa kali di dalam sel tabel.'],
  ['Baris C', 'Ringkasan temuan utama yang cukup panjang sehingga baris ini membungkus beberapa kali di dalam sel tabel.'],
  ['Baris D', 'Ringkasan temuan utama yang cukup panjang sehingga baris ini membungkus beberapa kali di dalam sel tabel.'],
]

// Everything that decides the verdict, in canvas coordinates.
const readTable = `(() => {
  const area = document.querySelector('.pdoc-zoomable-container')
  const y = (r) => ({ top: r.top + area.scrollTop, bottom: r.bottom + area.scrollTop, left: r.left, right: r.right })
  const sheets = [...document.querySelectorAll('.pdoc-page-sheet')].map((s) => ({
    ...y(s.getBoundingClientRect()),
    columnTop: y(s.querySelector('.pdoc-page-sheet-guide.top').getBoundingClientRect()).top,
    columnBottom: y(s.querySelector('.pdoc-page-sheet-guide.bottom').getBoundingClientRect()).top,
  }))
  const sheetOf = (top) => sheets.findIndex((s) => top >= s.top - 1 && top < s.bottom) + 1
  const table = document.querySelector('.ProseMirror table')
  const rows = table ? [...table.querySelectorAll('tr')].map((tr) => {
    const box = y(tr.getBoundingClientRect())
    const s = sheetOf(box.top)
    const sheet = sheets[s - 1]
    return {
      name: (tr.firstElementChild?.textContent || '').trim(),
      top: box.top, bottom: box.bottom, height: box.bottom - box.top, sheet: s,
      inColumn: !!sheet && box.top >= sheet.columnTop - 1 && box.bottom <= sheet.columnBottom + 1,
      atColumnTop: !!sheet && Math.abs(box.top - sheet.columnTop) <= 2,
    }
  }) : []
  const cells = table ? [...table.querySelectorAll('td, th')].map((c) => y(c.getBoundingClientRect())) : []
  const folios = [...document.querySelectorAll('.pdoc-page-content > .pdoc-page-number')].map((el) => {
    const b = y(el.getBoundingClientRect())
    return { text: el.textContent.trim(), ...b, overCell: cells.some((c) => c.left < b.right && c.right > b.left && c.top < b.bottom && c.bottom > b.top) }
  })
  const lines = [...document.querySelectorAll('.ProseMirror > p')].map((p) => y(p.getBoundingClientRect()).top)
  return {
    sheets, rows, folios,
    table: table ? y(table.getBoundingClientRect()) : null,
    tableSheets: table ? [sheetOf(y(table.getBoundingClientRect()).top), sheetOf(y(table.getBoundingClientRect()).bottom - 1)] : [],
    spacersInCells: document.querySelectorAll('.ProseMirror td .pdoc-page-spacer, .ProseMirror th .pdoc-page-spacer').length,
    lineStep: lines.length > 2 ? lines[2] - lines[1] : null,
  }
})()`
const span = (r) => `${Math.round(r.top)}..${Math.round(r.bottom)}`

console.log('\nThe fixture: two lines, a table of four rows between them, page numbers on')
const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
await click('the page', `document.querySelector('.ProseMirror')`, { inPage: true })
await call('Input.insertText', { text: 'Pembuka dokumen.' }, sessionId)
await key('Enter', 13)
await call('Input.insertText', { text: 'Isi pengisi 1.' }, sessionId)
await key('Enter', 13)
await call('Input.insertText', { text: 'Isi pengisi 2.' }, sessionId)
await key('Enter', 13)
await call('Input.insertText', { text: 'Penutup dokumen.' }, sessionId)
await sleep(800)
await click('the end of the second filler line', lineByText('Isi pengisi 2.'), { inPage: true })
await key('End', 35)
await click('the Table tab', ribbonTab('Table'))
await sleep(500)
await click('Insert Table', buttonByText('Insert Table'))
await sleep(600)
// Four rows and two columns on the grid, chosen with the mouse.
const gridCell = `document.querySelectorAll('.pdoc-table-grid .row')[3]?.querySelectorAll('.cell')[1]`
const g = await spotOf(gridCell)
await mouse('mouseMoved', g.x, g.y)
await sleep(200)
await clickAt(g.x, g.y)
await sleep(800)
for (let r = 0; r < ROWS.length; r += 1) {
  for (let c = 0; c < 2; c += 1) {
    await call('Input.insertText', { text: ROWS[r][c] }, sessionId)
    if (!(r === ROWS.length - 1 && c === 1)) await key('Tab', 9)
    await sleep(40)
  }
}
await click('the Page tab', ribbonTab('Page'))
await sleep(500)
await click('Page Numbers', buttonByText('Page Numbers'))
await sleep(600)
await click('Show page numbers', `[...document.querySelectorAll('.pdoc-page-number-panel label, .pdoc-page-number-panel .pdoc-checkbox')].find((el) => el.textContent.trim() === 'Show page numbers')`)
await sleep(500)
// The panel stays open over the page; its own button closes it.
await click('Page Numbers, to close its panel', buttonByText('Page Numbers'))
await sleep(500)
check('the page numbers panel is closed', await evaluate(`!document.querySelector('.pdoc-page-number-panel')?.offsetParent`))
await click('the first line', lineByText('Pembuka dokumen.'), { inPage: true })
await settle()
let m = await evaluate(readTable)
check('the table has its four rows, filled', m.rows.length === 4 && m.rows.map((r) => r.name).join(',') === 'Kepala,Baris B,Baris C,Baris D',
  JSON.stringify(m.rows.map((r) => r.name)))
check('the whole table is on the first sheet', m.tableSheets.join(',') === '1,1', JSON.stringify(m.tableSheets))
check('page numbers are drawn', m.folios.length >= 1 && m.folios[0].text === '1', JSON.stringify(m.folios.map((f) => f.text)))
// Measured once, while nothing of the table is moved: where the table starts, how tall each row is,
// how far apart two lines are, and where the first sheet's column ends.
const natural = { top: m.table.top, heights: m.rows.map((r) => r.height), step: m.lineStep, bottom: m.sheets[0].columnBottom }
console.log(`          table at ${Math.round(natural.top)}, rows ${natural.heights.map(Math.round).join('/')}, line step ${Math.round(natural.step)}, column ends at ${Math.round(natural.bottom)}`)

// Pushes the table down by typing lines above it, after the second filler line, so that the given
// height above the table's top reaches the foot of the first sheet's column.
let added = 0
const pushTableTo = async (topWanted) => {
  const lines = Math.max(0, Math.round((topWanted - natural.top) / natural.step) - added)
  await click('the end of the second filler line', lineByText('Isi pengisi 2.'), { inPage: true })
  await key('End', 35)
  for (let i = 0; i < lines; i += 1) {
    await key('Enter', 13)
    await call('Input.insertText', { text: `Baris tambahan ${added + i + 1}.` }, sessionId)
    await sleep(20)
  }
  added += lines
  // Back above the table, so the caret in a cell changes nothing.
  await click('the first line', lineByText('Pembuka dokumen.'), { inPage: true })
  await settle()
}

const checkRowsWhole = async (label, shot) => {
  m = await evaluate(readTable)
  check(`${label}: the table runs from the first sheet onto the second`, m.tableSheets.join(',') === '1,2', JSON.stringify(m.tableSheets))
  for (const row of m.rows) {
    check(`${label}: row "${row.name}" lies inside one sheet's column`, row.inColumn, `${span(row)} on sheet ${row.sheet}`)
  }
  check(`${label}: no page break sits inside a cell`, m.spacersInCells === 0, `${m.spacersInCells} inside cells`)
  const first = m.folios.find((f) => f.text === '1')
  check(`${label}: the first sheet's page number is drawn`, !!first, JSON.stringify(m.folios.map((f) => f.text)))
  check(`${label}: no page number is drawn over a cell of the table`, m.folios.every((f) => !f.overCell),
    m.folios.map((f) => `"${f.text}" ${span(f)}${f.overCell ? ' over a cell' : ''}`).join(', '))
  if (shot) {
    await evaluate(`(() => { const s = document.querySelectorAll('.pdoc-page-sheet')[0]; const a = document.querySelector('.pdoc-zoomable-container'); a.scrollTop += s.getBoundingClientRect().bottom - a.getBoundingClientRect().top - a.clientHeight / 2; return true })()`)
    await sleep(400)
    await shoot(shot)
  }
  return m
}

// The PDF, built by the Export tab's PDF button and printed page for page.
let exports = 0
const checkPdf = async (label) => {
  await click('the Export tab', ribbonTab('Export'))
  await sleep(700)
  await click('the PDF button', buttonByText('PDF'))
  await sleep(6000)
  const srcdoc = await evaluate(`document.querySelector('.pdoc-print-iframe')?.getAttribute('srcdoc') || ''`)
  check(`${label}: the export document was built`, srcdoc.length > 0, `${srcdoc.length} characters`)
  const cancel = `[...document.querySelectorAll('.pdoc-dialog__cancel, [class*="dialog__cancel"]')].find((el) => el.getBoundingClientRect().width > 0)`
  if (await evaluate(`!!(${cancel})`)) await click('Cancel', cancel)
  await sleep(500)
  if (!srcdoc) return
  const printTarget = await call('Target.createTarget', { url: 'about:blank', background: false })
  let data = null
  try {
    const printSession = (await call('Target.attachToTarget', { targetId: printTarget.targetId, flatten: true })).sessionId
    await call('Page.enable', {}, printSession)
    const frameId = (await call('Page.getFrameTree', {}, printSession)).frameTree.frame.id
    await call('Page.setDocumentContent', { frameId, html: srcdoc }, printSession)
    await sleep(4000)
    ;({ data } = await call('Page.printToPDF', {
      printBackground: true, preferCSSPageSize: true,
      marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0,
    }, printSession, 60000))
  } finally {
    await call('Target.closeTarget', { targetId: printTarget.targetId }, undefined, 5000).catch(() => {})
  }
  exports += 1
  const pdfPath = path.join(SCRATCH, `pdoc-table-row-at-sheet-foot-${exports}.pdf`)
  await writeFile(pdfPath, Buffer.from(data, 'base64'))
  // Kept beside the PDF, for whoever has to find out why a page came out wrong.
  await writeFile(pdfPath.replace(/\.pdf$/, '.html'), srcdoc)
  const pageCount = Number(execFileSync('pdfinfo', [pdfPath]).toString().match(/Pages:\s+(\d+)/)[1])
  const pages = []
  for (let p = 1; p <= pageCount; p += 1) {
    pages.push(execFileSync('pdftotext', ['-f', String(p), '-l', String(p), '-layout', pdfPath, '-']).toString()
      .split('\n').map((l) => l.trim()).filter(Boolean))
  }
  check(`${label}: the PDF has one page per sheet`, pageCount === m.sheets.length, `${pageCount} pages against ${m.sheets.length} sheets`)
  for (const row of m.rows) {
    const printedOn = pages.findIndex((lines) => lines.some((l) => l.startsWith(row.name))) + 1
    check(`${label}: row "${row.name}" is printed on the page it is drawn on`, printedOn === row.sheet,
      `PDF page ${printedOn}, sheet ${row.sheet}`)
  }
  const lastWords = pages.map((lines) => (lines[lines.length - 1] || '').split(/\s+/).pop())
  check(`${label}: every page ends with its own number`,
    JSON.stringify(lastWords) === JSON.stringify(m.sheets.map((_, i) => String(i + 1))), JSON.stringify(lastWords))
  await click('the first line', lineByText('Pembuka dokumen.'), { inPage: true })
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: the third row reaches the foot of the first sheet')
const [h0, h1, h2] = natural.heights
await pushTableTo(natural.bottom - h0 - h1 - h2 / 2)
m = await checkRowsWhole('third row', 'table-row-at-sheet-foot-row.png')
const c = m.rows.find((r) => r.name === 'Baris C')
check('third row: the row that reached the foot starts the second sheet\'s column', !!c && c.sheet === 2 && c.atColumnTop,
  c ? `${span(c)} on sheet ${c.sheet}, column from ${Math.round(m.sheets[1]?.columnTop)}` : 'no row')
const b = m.rows.find((r) => r.name === 'Baris B')
check('third row: the row above it stays on the first sheet', !!b && b.sheet === 1, b ? `sheet ${b.sheet}` : 'no row')
await checkPdf('third row')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the first row reaches the foot, so the whole table moves')
await pushTableTo(natural.bottom - h0 / 2)
m = await evaluate(readTable)
check('first row: the whole table is on the second sheet', m.tableSheets.join(',') === '2,2', JSON.stringify(m.tableSheets))
const [head] = m.rows
check('first row: the table starts the second sheet\'s column', !!head && head.sheet === 2 && head.atColumnTop,
  head ? `${span(head)} on sheet ${head.sheet}, column from ${Math.round(m.sheets[1]?.columnTop)}` : 'no row')
for (const row of m.rows) {
  check(`first row: row "${row.name}" lies inside one sheet's column`, row.inColumn, `${span(row)} on sheet ${row.sheet}`)
}
check('first row: no page break sits inside the table', await evaluate(`document.querySelectorAll('.ProseMirror table .pdoc-page-spacer').length`) === 0)
check('first row: no page number is drawn over a cell of the table', m.folios.every((f) => !f.overCell),
  m.folios.map((f) => `"${f.text}" ${span(f)}${f.overCell ? ' over a cell' : ''}`).join(', '))
await checkPdf('first row')

// ---------------------------------------------------------------------------------------------
console.log(`\nRESULT: ${failures.length === 0 ? 'PASSED' : `FAILED -- ${failures.length} check(s)`}`)
for (const label of failures) console.log(`  - ${label}`)
await finish(failures.length === 0 ? 0 : 1)
