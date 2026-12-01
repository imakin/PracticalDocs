/**
 * A page count that starts at 0 prints 0, on screen and in the exported PDF.
 *
 * The Page Numbers panel takes 0 as a start value, for the document and for a page break that
 * restarts the count, and the engine counted from it correctly: 0, 1, 2. But the numeral was written
 * by a formatter that read 0 as "no number" and put 1 in its place, so the first page and the second
 * both printed "1", and a section restarting at 0 printed "1" where the page after it did too. The
 * export reads the numbers the engine drew, so the PDF carried the same pair.
 *
 * The test types its own document - three short pages, divided by two page breaks from the Page tab -
 * and sets everything through the panel the way a writer does: Show page numbers, the Start at box
 * cleared and 0 typed, a click on the second page break and Restart the count at 0. It reads the
 * numbers drawn on the sheets, then exports through Export > PDF, prints the export document with
 * Chrome, and reads the number on each page of the PDF with pdftotext.
 *
 * Nothing is saved anywhere. Autosave fires five minutes after a change, far longer than this test
 * runs, and the Server API URLs are pointed at an address under `.invalid`, which never resolves,
 * while it runs in case it does not. The whole of localStorage is read first and put back at the
 * end, frozen so the closing page cannot write over the restore.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 * Needs poppler-utils for pdfinfo and pdftotext.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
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
const NOWHERE = 'http://page-number-start-zero.invalid/api/documents/save'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Both tools have to be poppler's: another pdftotext on PATH has no -bbox.
for (const tool of ['pdfinfo', 'pdftotext']) {
  const probe = spawnSync(tool, ['-v'], { encoding: 'utf8' })
  if (probe.error || !/poppler/i.test(`${probe.stdout ?? ''}${probe.stderr ?? ''}`)) {
    console.error(`FAIL: ${tool} is not poppler's, or is missing. Install poppler-utils.`)
    process.exit(1)
  }
}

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

const workDir = await mkdtemp(path.join(tmpdir(), 'pdoc-page-number-start-zero-'))
// A new tab in the front of the window. A background tab draws no frames, so the ribbon's popups
// never finish opening; the writer's own tabs are left as they are.
const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
let printTargetId = null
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
  if (printTargetId) await closeTab(printTargetId)
  await closeTab(targetId)
  await rm(workDir, { recursive: true, force: true }).catch(() => {})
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
  await within(shoot('page-number-start-zero-failure.png'), 5000).catch(() => {})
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
  if (printTargetId) await request('PUT', `${CDP}/json/close/${printTargetId}`).catch(() => {})
  await request('PUT', `${CDP}/json/close/${targetId}`).catch(() => {})
  await rm(workDir, { recursive: true, force: true }).catch(() => {})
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
// The Start at box of the document, and the box beside the section's Restart choice: the first and
// the second number box in the panel.
const numberBox = (which) =>
  `[...document.querySelectorAll('.pdoc-page-number-panel .pdoc-input-number input')]` +
  `.filter((el) => el.offsetParent)[${which}]`

// The numbers drawn on the sheets, in sheet order, once the layout has stood still for a while: the
// engine repaginates two seconds after the last change and confirms its answer with a second solve.
const drawnNumbers = () => evaluate(`(() => {
  const host = document.querySelector('.pdoc-page-content')
  if (!host) return { sheets: 0, numbers: [] }
  const sheets = host.querySelectorAll(':scope > .pdoc-page-sheet').length
  const numbers = [...host.querySelectorAll(':scope > .pdoc-page-number')]
    .sort((a, b) => Number(a.dataset.sheet) - Number(b.dataset.sheet))
    .map((el) => el.textContent)
  return { sheets, numbers }
})()`)
const settled = async () => {
  let last = null
  let still = 0
  for (let i = 0; i < 80; i += 1) {
    await sleep(500)
    const now = JSON.stringify(await drawnNumbers())
    still = now === last ? still + 1 : 0
    last = now
    if (still >= 6) break
  }
  return JSON.parse(last)
}

// Set a number box the way a writer does: click into it, take out what is there, type, press Enter.
const typeIntoNumberBox = async (label, which, value) => {
  await click(label, numberBox(which))
  await key('End', 35)
  for (let i = 0; i < 6; i += 1) await key('Backspace', 8)
  for (const char of String(value)) await typeChar(char)
  await key('Enter', 13)
  await sleep(600)
  return evaluate(`(${numberBox(which)})?.value ?? null`)
}

// The panel stays open while its box has the focus, so it is closed the way it was opened: by its
// button on the ribbon.
const closePanel = async () => {
  await click('the Page Numbers button, to close the panel', buttonByText('Page Numbers'))
  await sleep(700)
  return evaluate(`!(${panel})?.offsetParent`)
}

// A control of the panel by the label beside it, and an option of the list it opens.
const fieldControl = (text) =>
  `[...document.querySelectorAll('.pdoc-page-number-panel .pdoc-page-number-field')]` +
  `.find((f) => f.offsetParent && (f.querySelector('label')?.textContent || '').trim() === ${JSON.stringify(text)})` +
  `?.querySelector('.pdoc-select, .pdoc-input')`
const selectOption = (text) =>
  `[...document.querySelectorAll('[class*="select-option"]')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})`

// Every sheet in one picture, for a person to look at: the window is made tall enough to hold them
// for the moment of the capture, then put back. Nothing is measured from it.
const shootSheets = async (name) => {
  const tall = await evaluate(`(() => {
    const host = document.querySelector('.pdoc-page-content')
    return host ? Math.ceil(host.getBoundingClientRect().height + 400) : 1000
  })()`)
  await call('Emulation.setDeviceMetricsOverride', { width: 1600, height: Math.max(1000, tall), deviceScaleFactor: 1, mobile: false }, sessionId)
  await sleep(1500)
  await evaluate(`(() => { document.querySelector('.pdoc-page-content')?.scrollIntoView({ block: 'start', behavior: 'instant' }); return true })()`)
  await sleep(500)
  const { data } = await call('Page.captureScreenshot', {
    format: 'png', clip: { x: 0, y: 0, width: 1600, height: Math.max(1000, tall), scale: 0.4 },
  }, sessionId)
  await mkdir(SHOTS, { recursive: true })
  await writeFile(path.join(SHOTS, name), Buffer.from(data, 'base64'))
  await call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId)
  await sleep(1500)
}

// Export > PDF, the export document printed by Chrome, and the folio read off each page of the PDF:
// a word made only of digits or roman letters in the top or bottom tenth of the paper, where the
// margin bands are and the text column never reaches.
const exportFolios = async (fileName) => {
  await click('the Export tab of the ribbon', ribbonTab('export'))
  await sleep(700)
  await click('the PDF button', buttonByText('PDF'))
  // The export document is built as the dialog opens, and the frame keeps the one before it after a
  // Cancel - so it is read only once this export's dialog is on screen.
  const cancelButton =
    `[...document.querySelectorAll('[class*="dialog"] button')].find((el) => el.offsetParent && /cancel/i.test(el.textContent || ''))`
  let dialogOpen = false
  for (let i = 0; i < 30 && !dialogOpen; i += 1) {
    await sleep(500)
    dialogOpen = await evaluate(`!!(${cancelButton})`)
  }
  check(`the export dialog opens (${fileName})`, dialogOpen)
  await sleep(1000)
  const srcdoc = await evaluate(`document.querySelector('.pdoc-print-iframe')?.getAttribute('srcdoc') || ''`)
  check(`the export document is built (${fileName})`, srcdoc.length > 0, `${srcdoc.length} characters`)
  if (dialogOpen) await click('the Cancel button of the export dialog', cancelButton)
  await sleep(500)
  if (!srcdoc) return null

  const printTarget = await call('Target.createTarget', { url: 'about:blank' })
  printTargetId = printTarget.targetId
  const printSession = (await call('Target.attachToTarget', { targetId: printTargetId, flatten: true })).sessionId
  await call('Page.enable', {}, printSession)
  const frameId = (await call('Page.getFrameTree', {}, printSession)).frameTree.frame.id
  await call('Page.setDocumentContent', { frameId, html: srcdoc }, printSession)
  await sleep(4000)
  const printed = await call('Page.printToPDF', {
    printBackground: true, preferCSSPageSize: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0,
  }, printSession)
  // Closed the moment the bytes are in hand.
  await closeTab(printTargetId)
  printTargetId = null
  const pdfPath = path.join(workDir, fileName)
  await writeFile(pdfPath, Buffer.from(printed.data, 'base64'))

  const info = execFileSync('pdfinfo', [pdfPath]).toString()
  const pageCount = Number(info.match(/Pages:\s+(\d+)/)[1])
  const pageHeight = Number(info.match(/Page size:\s+[\d.]+ x ([\d.]+)/)[1])
  const folios = []
  for (let p = 1; p <= pageCount; p += 1) {
    const bbox = execFileSync('pdftotext', ['-bbox', '-f', String(p), '-l', String(p), pdfPath, '-']).toString()
    const words = []
    for (const line of bbox.split('\n')) {
      const m = line.match(/<word xMin="[\d.]+" yMin="([\d.]+)" xMax="[\d.]+" yMax="[\d.]+">([^<]+)<\/word>/)
      if (!m) continue
      const y = Number(m[1])
      if (y > pageHeight * 0.1 && y < pageHeight * 0.9) continue
      if (/^-?(?:\d+|[ivxlcdm]+)$/i.test(m[2])) words.push(m[2])
    }
    folios.push(words.join(' ') || null)
  }
  return folios
}

// ---------------------------------------------------------------------------------------------
console.log('\nThe fixture is typed: three short pages divided by two page breaks')
const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
// The words carry no digits and no word made only of roman letters, so the only number on a printed
// page is its folio.
const PAGES = ['Sampul naskah', 'Kata pengantar', 'Bab pertama']
await click('the page', `document.querySelector('.ProseMirror')`, { inPage: true })
await call('Input.insertText', { text: PAGES[0] }, sessionId)
await sleep(300)
await click('the Page tab of the ribbon', ribbonTab('page'))
await sleep(600)
for (const text of PAGES.slice(1)) {
  await click('the Page Break button', buttonByText('Page Break'))
  await sleep(1200)
  // The cursor rests after the break, at the head of the next page.
  await call('Input.insertText', { text }, sessionId)
  await sleep(400)
}
const breaks = await evaluate(`document.querySelectorAll('.ProseMirror .pdoc-page-break').length`)
check('two page breaks divide the document', breaks === 2, `${breaks} breaks`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: the document starts its count at 0')
await click('the first line, so no page break is selected', paragraphByText(PAGES[0]), { inPage: true })
await click('the Page Numbers button', buttonByText('Page Numbers'))
await sleep(900)
check('the Page Numbers panel opens', !!(await evaluate(`!!(${panel})`)))
await click('the Show page numbers checkbox', panelLabel('Show page numbers'))
await sleep(800)
const startShown = await typeIntoNumberBox('the Start at box', 0, 0)
check('the Start at box takes 0', startShown === '0', JSON.stringify(startShown))
check('the panel closes', await closePanel())
await click('the first line', paragraphByText(PAGES[0]), { inPage: true })
const caseA = await settled()
check('the document has three sheets', caseA.sheets === 3, `${caseA.sheets} sheets`)
check('the sheets are numbered 0, 1, 2', JSON.stringify(caseA.numbers) === JSON.stringify(['0', '1', '2']),
  JSON.stringify(caseA.numbers))
check('no number is printed on two sheets', new Set(caseA.numbers).size === caseA.numbers.length,
  JSON.stringify(caseA.numbers))
// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the second page break restarts the count at 0')
await click('the second page break', `document.querySelectorAll('.ProseMirror .pdoc-page-break')[1]`, { inPage: true })
await sleep(400)
await click('the Page Numbers button', buttonByText('Page Numbers'))
await sleep(900)
const sectionShown = await evaluate(`!!(${panelLabel('Restart the count at')})`)
check('the panel offers the break a restart', sectionShown)
await click('the Restart the count at choice', panelLabel('Restart the count at'))
await sleep(800)
const restartShown = await typeIntoNumberBox('the restart box of the break', 1, 0)
check('the restart box takes 0', restartShown === '0', JSON.stringify(restartShown))
check('the panel closes', await closePanel())
await click('the first line', paragraphByText(PAGES[0]), { inPage: true })
const caseB = await settled()
check('the sheets are numbered 0, 1, 0', JSON.stringify(caseB.numbers) === JSON.stringify(['0', '1', '0']),
  JSON.stringify(caseB.numbers))
await shootSheets('page-number-start-zero-numeric.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: the exported PDF carries the same numbers')
const numericFolios = await exportFolios('numeric.pdf')
if (numericFolios) {
  check('the PDF has one page per sheet', numericFolios.length === caseB.sheets,
    `${numericFolios.length} pages for ${caseB.sheets} sheets`)
  check('the PDF pages are numbered 0, 1, 0', JSON.stringify(numericFolios) === JSON.stringify(['0', '1', '0']),
    JSON.stringify(numericFolios))
  check('and exactly as the screen numbers them', JSON.stringify(numericFolios) === JSON.stringify(caseB.numbers),
    `${JSON.stringify(numericFolios)} against ${JSON.stringify(caseB.numbers)}`)
}

// ---------------------------------------------------------------------------------------------
// Roman numerals have no zero. The writer's choice (2026-12-01): the page counted 0 prints 0, in
// digits, and the count goes on in roman from i.
console.log('\nCase D: in roman numerals a page counted 0 prints 0, and the next page i')
await click('the Page tab of the ribbon', ribbonTab('page'))
await sleep(600)
await click('the first line, so no page break is selected', paragraphByText(PAGES[0]), { inPage: true })
await click('the Page Numbers button', buttonByText('Page Numbers'))
await sleep(900)
await click('the Numerals list', fieldControl('Numerals'))
await sleep(700)
await click('the i, ii, iii choice', selectOption('i, ii, iii'))
await sleep(700)
const numeralsShown = await evaluate(`(${fieldControl('Numerals')})?.querySelector('input')?.value ?? null`)
check('the Numerals list shows i, ii, iii', numeralsShown === 'i, ii, iii', JSON.stringify(numeralsShown))
check('the panel closes', await closePanel())
await click('the first line', paragraphByText(PAGES[0]), { inPage: true })
const caseD = await settled()
check('the sheets are numbered 0, i, 0', JSON.stringify(caseD.numbers) === JSON.stringify(['0', 'i', '0']),
  JSON.stringify(caseD.numbers))
await shootSheets('page-number-start-zero-roman.png')
const romanFolios = await exportFolios('roman.pdf')
if (romanFolios) {
  check('the PDF pages are numbered 0, i, 0', JSON.stringify(romanFolios) === JSON.stringify(['0', 'i', '0']),
    JSON.stringify(romanFolios))
  check('and exactly as the screen numbers them', JSON.stringify(romanFolios) === JSON.stringify(caseD.numbers),
    `${JSON.stringify(romanFolios)} against ${JSON.stringify(caseD.numbers)}`)
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: nothing was thrown')
check('nothing was thrown during the whole test', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- a count that starts at 0 prints 0, on screen and in the PDF.')
await finish(0)
