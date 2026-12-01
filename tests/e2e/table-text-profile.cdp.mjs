/**
 * Text in a new table cell starts on the Table Text profile, not on Normal.
 *
 * Seen 2026-12-01 by the README session: a table's cells took the Normal paragraph profile - justified,
 * with a first-line indent - so the words of a narrow cell were spread apart and broken. Asked, the
 * writer chose a built-in profile of its own for cell text, "Table Text": left aligned, no indent,
 * Normal's font and size, changed in the Profiles dialog like any other. It is given to a paragraph in
 * a cell that follows no profile yet, so a document written before keeps what its cells have.
 *
 * The test types its own document, inserts the table with the Table tab, writes in it with Tab and
 * Enter, adds a row with the Table tab, and opens a document file of its own through the Open dialog's
 * file chooser, as one saved before would be. Every check reads what is drawn: the profile class a
 * cell's paragraph carries and the alignment, first-line indent and font size it is drawn with.
 *
 * Nothing is saved anywhere: the Server API URL points at an address nobody listens on while it runs,
 * and the localStorage keys the test touches are frozen and put back at the end.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import WebSocket from 'ws'

import { createDocumentSnapshot, serializeDocumentSnapshot } from '../../src/utils/document-file.js'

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
// The file chooser is answered by the test instead of opening a window.
await call('DOM.enable', {}, sessionId)
await call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)
let chooser = null
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.sessionId === sessionId && msg.method === 'Page.fileChooserOpened') chooser = msg.params
})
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
  // Opening the Open dialog remembers the Server API URL in the history its field offers.
  'practicaldocs:server-url-history',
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
let localDir = null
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
  if (localDir) await rm(localDir, { recursive: true, force: true }).catch(() => {})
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
  await shoot('table-text-profile-failure.png').catch(() => {})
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


const ribbonTab = (name) =>
  `[...document.querySelectorAll('.pdoc-ribbon-tabs-item')].find((el) => el.textContent.trim() === ${JSON.stringify(name)})`
const buttonByText = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-toolbar button, .pdoc-toolbar .pdoc-button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const cellParagraph = (text) =>
  `[...document.querySelectorAll('.ProseMirror td p, .ProseMirror th p')].find((el) => el.textContent.trim() === ${JSON.stringify(text)})`

// The first cell of the table's last row, which is where Insert Row Below puts the new row here.
const NEW_ROW_CELL = `[...document.querySelectorAll('.ProseMirror table tr')].at(-1)?.querySelector('td p, th p')`
const TABLE_TEXT = 'pdoc-profile-table-text'
const NORMAL = 'pdoc-profile-paragraph'
// How a paragraph is drawn, by its text.
const drawn = (expression) => evaluate(`(() => {
  const p = ${expression}
  if (!p) return null
  const style = getComputedStyle(p)
  return {
    profile: [...p.classList].find((c) => c.startsWith('pdoc-profile-')) || '',
    align: style.textAlign, indent: Number.parseFloat(style.textIndent), size: style.fontSize,
  }
})()`)
const show = (d) => (d ? `${d.profile || 'no profile'}, ${d.align}, indent ${d.indent}px, ${d.size}` : 'not found')
const isTableText = (d) => !!d && d.profile === TABLE_TEXT && (d.align === 'left' || d.align === 'start') && d.indent === 0
const isNormal = (d) => !!d && d.profile === NORMAL && d.align === 'justify' && d.indent > 0

const BODY = 'Paragraf biasa di luar tabel, yang tetap memakai profil Normal seperti sebelumnya.'
const CELLS = [['No', 'Sumber'], ['1', 'Penulis dan tahun terbit penelitian yang pertama'], ['2', 'Penulis dan tahun terbit penelitian yang kedua']]

console.log('\nCase A: a new table is written in Table Text')
const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
await click('the page', `document.querySelector('.ProseMirror')`, { inPage: true })
await call('Input.insertText', { text: BODY }, sessionId)
await key('Enter', 13)
await click('the Table tab', ribbonTab('Table'))
await sleep(500)
await click('Insert Table', buttonByText('Insert Table'))
await sleep(600)
// Three rows and two columns on the grid, chosen with the mouse.
const g = await spotOf(`document.querySelectorAll('.pdoc-table-grid .row')[2]?.querySelectorAll('.cell')[1]`)
await mouse('mouseMoved', g.x, g.y)
await sleep(200)
await clickAt(g.x, g.y)
await sleep(800)
for (let r = 0; r < CELLS.length; r += 1) {
  for (let c = 0; c < 2; c += 1) {
    await call('Input.insertText', { text: CELLS[r][c] }, sessionId)
    if (!(r === CELLS.length - 1 && c === 1)) await key('Tab', 9)
    await sleep(40)
  }
}
await sleep(1500)
const body = await drawn(`[...document.querySelectorAll('.ProseMirror > p')].find((el) => el.textContent.trim() === ${JSON.stringify(BODY)})`)
check('the paragraph outside the table is Normal: justified, indented', isNormal(body), show(body))
for (const text of CELLS.flat()) {
  const d = await drawn(cellParagraph(text))
  check(`cell "${text}" is Table Text: left aligned, no indent`, isTableText(d), show(d))
  check(`cell "${text}" has Normal's font size`, !!d && !!body && d.size === body.size, `${d?.size} against ${body?.size}`)
}
await shoot('table-text-profile-new-table.png')

console.log('\nCase B: a second paragraph in a cell, and a new row')
await click('the cell "Penulis dan tahun terbit penelitian yang kedua"', cellParagraph('Penulis dan tahun terbit penelitian yang kedua'), { inPage: true })
await key('End', 35)
await key('Enter', 13)
await call('Input.insertText', { text: 'Paragraf kedua di sel yang sama' }, sessionId)
await sleep(800)
let d = await drawn(cellParagraph('Paragraf kedua di sel yang sama'))
check('a second paragraph in the cell is Table Text', isTableText(d), show(d))
await click('Insert Row Below', buttonByText('Insert Row Below'))
await sleep(600)
// The caret stays where it was; the writer clicks into the new row.
await click('the new row', NEW_ROW_CELL, { inPage: true })
await call('Input.insertText', { text: '3' }, sessionId)
await sleep(800)
d = await drawn(cellParagraph('3'))
check('the new row\'s cell is Table Text', isTableText(d), show(d))

console.log('\nCase C: a document saved before keeps Normal in its cells')
// As this editor saved a table before Table Text existed: every paragraph carries Normal's class.
const OLD_CELL = 'Sel lama yang disimpan dengan profil Normal'
const OLD_HTML = [
  `<p class="${NORMAL}">Dokumen lama dengan tabel.</p>`,
  '<table><tbody>',
  `<tr><th><p class="${NORMAL}">Kolom</p></th><th><p class="${NORMAL}">Isi</p></th></tr>`,
  `<tr><td><p class="${NORMAL}">A</p></td><td><p class="${NORMAL}">${OLD_CELL}</p></td></tr>`,
  '</tbody></table>',
  `<p class="${NORMAL}">Akhir dokumen lama.</p>`,
].join('')
localDir = await mkdtemp(path.join(required('TMPDIR'), 'pdoc-table-text-'))
const localFile = path.join(localDir, 'pdoc-table-text-old.json')
await writeFile(localFile, serializeDocumentSnapshot(createDocumentSnapshot({
  content: OLD_HTML,
  document: { title: 'pdoc-table-text-old' },
  page: {
    layout: 'page',
    size: { label: 'A4', width: 21, height: 29.7 },
    margin: { left: 3.18, right: 3.18, top: 2.54, bottom: 2.54 },
    orientation: 'portrait',
    background: '#ffffff',
    watermark: { type: 'compact', alpha: 0.2, fontColor: '#000000', fontSize: 16, fontFamily: 'SimSun', fontWeight: 'normal', text: '' },
    showBreakMarks: false,
    showLineNumber: false,
    showBookmark: false,
    showToc: false,
    zoomLevel: 100,
    preview: { enabled: false },
  },
  editorVersion: 'test',
})))
const shown = async (expression) => {
  for (let i = 0; i < 50; i += 1) {
    if (await evaluate(`!!(${expression})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)) return true
    await sleep(200)
  }
  return false
}
const LOCAL_TAB = `[...document.querySelectorAll('.pdoc-tabs__nav-item')].find((el) => el.offsetParent && (el.textContent || '').includes('From Local File'))`
// The Open dialog is drawn by a component of the Home tab, so with another ribbon tab in front the
// status popup's Open Document... does nothing (found here, 2026-12-01, not this test's subject).
// The writer goes back to Home first.
await click('the Home tab', ribbonTab('Home'))
await sleep(500)
// The popup and the dialog fade and zoom in, and a click that lands before they have finished does
// nothing; each step is tried again from the start until the dialog is there.
let dialogOpen = false
for (let attempt = 0; attempt < 3 && !dialogOpen; attempt += 1) {
  await click('the save status button', `document.querySelector('[data-testid="document-status"]')`)
  if (!(await shown(button('Open Document...')))) continue
  await sleep(300)
  await click('Open Document...', button('Open Document...'))
  dialogOpen = await shown(LOCAL_TAB)
}
check('the Open dialog opened', dialogOpen)
await sleep(500)
for (let attempt = 0; attempt < 3; attempt += 1) {
  await click('the From Local File tab', LOCAL_TAB)
  if (await shown(button('Choose Document File...'))) break
}
await click('Choose Document File...', button('Choose Document File...'))
for (let i = 0; i < 20 && !chooser; i += 1) await sleep(200)
if (!chooser) throw new Error('the file chooser did not open')
await call('DOM.setFileInputFiles', { files: [localFile], backendNodeId: chooser.backendNodeId }, sessionId)
await sleep(900)
// Asked only while there are changes nobody saved, which there are.
const replace = `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes('Replace the current document?'))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === 'Open Document')
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
if (await evaluate(`!!(${replace})`)) await click('the confirmation', replace)
await sleep(3000)
const opened = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').includes(${JSON.stringify(OLD_CELL)})`)
check('the saved document opened', opened)
for (const text of ['Kolom', 'Isi', 'A', OLD_CELL]) {
  d = await drawn(cellParagraph(text))
  check(`old cell "${text}" stays Normal`, isNormal(d) || (!!d && d.profile === NORMAL), show(d))
}
await click(`the old cell "${OLD_CELL}"`, cellParagraph(OLD_CELL), { inPage: true })
await click('the Table tab', ribbonTab('Table'))
await sleep(500)
await click('Insert Row Below', buttonByText('Insert Row Below'))
await sleep(600)
await click('the new row', NEW_ROW_CELL, { inPage: true })
await call('Input.insertText', { text: 'B' }, sessionId)
await sleep(800)
d = await drawn(cellParagraph('B'))
check('a row added to the old table is Table Text', isTableText(d), show(d))
d = await drawn(cellParagraph(OLD_CELL))
check(`and the old cell "${OLD_CELL}" is still Normal`, !!d && d.profile === NORMAL, show(d))
await shoot('table-text-profile-old-document.png')

console.log(`\nRESULT: ${failures.length === 0 ? 'PASSED' : `FAILED -- ${failures.length} check(s)`}`)
for (const label of failures) console.log(`  - ${label}`)
await finish(failures.length === 0 ? 0 : 1)
