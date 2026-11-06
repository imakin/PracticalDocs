/**
 * The save status button shows the front of the sha256 of the open document's `document.html`.
 *
 * Asked for by the writer, so it is plain at a glance which document is being worked on. The digits
 * are the start of the line `checksums.txt` holds for `document.html` in the document's folder, and of
 * what `sha256sum document.html` prints there. A document with no such file shows none: a new one
 * never saved, and one opened from a file on this computer.
 *
 * Driven by the mouse and the keyboard: typing, the save status popup, its File Name field and its
 * Save, Open Document... and New Document buttons, Ctrl+S, and the Open dialog's file chooser. What
 * the digits are checked against is read from the storage server's folder on disk, which is why the
 * test needs the server's data folder as well as its address.
 *
 * The storage server must be the test's own, never the writer's: the test writes one document to it,
 * edits that document's `document.html` by hand, and deletes the document at the end. It must run the
 * storage server from this tree, which answers a save and a load with `documentSha256`. Everything in
 * the tab's localStorage is put back at the end.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL, and the folder from STORAGE_DATA_DIR. Per
 * adr/0006 there is no built-in fallback.
 */
import crypto from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import WebSocket from 'ws'

import { createDocumentSnapshot, serializeDocumentSnapshot } from '../../src/utils/document-file.js'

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
const DATA_DIR = required('STORAGE_DATA_DIR')
const SAVE_URL = `${STORAGE}/api/documents/save`
const DOC = 'pdoc-checksum-probe'
const DOC_FILE = path.join(DATA_DIR, DOC, 'document.html')
const DOC_SUMS = path.join(DATA_DIR, DOC, 'checksums.txt')
const DIGITS = 8
const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'screenshots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')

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

// The file on disk, and the line the server wrote for it in checksums.txt at the last save.
const fileSha = async () => sha256(await readFile(DOC_FILE))
const sumsLine = async () =>
  ((await readFile(DOC_SUMS, 'utf8')).split('\n').find((line) => line.endsWith('  document.html')) || '').split('  ')[0]

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
const version = await request('GET', `${CDP}/json/version`).catch(() => null)
if (version?.status !== 200) {
  console.error(`FAIL: no CDP endpoint at ${CDP}.`)
  process.exit(1)
}

// A document file as one saved on this computer would be, for the case that opens one.
const localDir = await mkdtemp(path.join(tmpdir(), 'pdoc-checksum-'))
const LOCAL_TEXT = 'Dibuka dari file di komputer ini.'
const localFile = path.join(localDir, 'pdoc-checksum-local.json')
await writeFile(localFile, serializeDocumentSnapshot(createDocumentSnapshot({
  content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: LOCAL_TEXT }] }] },
  document: { title: 'pdoc-checksum-local' },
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
await call('DOM.enable', {}, sessionId)
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
await call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId)
// The file chooser is answered by the test instead of opening a window.
await call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)

const pageErrors = []
let chooser = null
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.sessionId !== sessionId) return
  if (msg.method === 'Page.javascriptDialogOpening') {
    call('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
  } else if (msg.method === 'Page.fileChooserOpened') {
    chooser = msg.params
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    pageErrors.push(d.exception?.description || d.text || 'exception')
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    pageErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
  }
})

const evaluate = async (expression) => {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails))
  }
  return r.result.value
}

// The whole of localStorage, put back as it was found. The editor writes several keys of its own
// while it runs - the page settings of an opened file among them - so a list would miss some.
let storedBefore = null
let finishing = false
const finish = async (code) => {
  if (finishing) return
  finishing = true
  await request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => {})
  await rm(localDir, { recursive: true, force: true }).catch(() => {})
  if (storedBefore) {
    // Frozen before it is put back: the page keeps running and would write again over the restore.
    await evaluate(`(() => {
      const si = Storage.prototype.setItem, cl = Storage.prototype.clear
      localStorage.setItem = () => {}
      localStorage.removeItem = () => {}
      localStorage.clear = () => {}
      cl.call(localStorage)
      const saved = ${JSON.stringify(storedBefore)}
      for (const [k, v] of Object.entries(saved)) si.call(localStorage, k, v)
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
  await call('Page.captureScreenshot', { format: 'png' }, sessionId)
    .then(({ data }) => writeFile(path.join(SHOTS, 'document-checksum-failure.png'), Buffer.from(data, 'base64')))
    .catch(() => {})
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
storedBefore = await evaluate(`(() => {
  const o = {}
  for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }
  return o
})()`)
await request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => {})
// The test's own server, alone, and a save that goes to it.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:default:document')
  localStorage.removeItem('practicaldocs:server-url-2')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(SAVE_URL)})
  localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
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
const clickAt = async (x, y, count = 1) => {
  await mouse('mouseMoved', x, y)
  await sleep(120)
  await mouse('mousePressed', x, y, 'left', count)
  await mouse('mouseReleased', x, y, 'left', count)
  await sleep(400)
}
const key = async (name, code, keyCode, modifiers = 0) => {
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers }, sessionId)
}
const typeText = async (text) => {
  for (const char of text) {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char }, sessionId)
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char }, sessionId)
    await sleep(10)
  }
}
// A popup or a dialog is in the page, but hidden, until its opening transition has run, and the
// transition waits for animation frames, which a background tab gets few of. So a control counts as
// there only once it is visible and the point to be clicked lands on it.
const centreOf = async (expression) => {
  await evaluate(`(() => { const el = ${expression}; if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' }); return true })()`)
  await sleep(250)
  return evaluate(`(() => {
    const el = ${expression}
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return { hidden: true }
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return { hidden: true, transition: true }
    const x = Math.round(r.left + Math.min(r.width / 2, 40)), y = Math.round(r.top + r.height / 2)
    const at = document.elementFromPoint(x, y)
    return { x, y, covered: !(at === el || el.contains(at) || at?.contains(el)) }
  })()`)
}
const clickElement = async (label, expression) => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const spot = await centreOf(expression)
    if (spot && !spot.hidden && !spot.covered) {
      await clickAt(spot.x, spot.y)
      return
    }
    await sleep(300)
  }
  // What is open, so a dialog that is not the one expected says what it is.
  const open = await evaluate(`[...document.querySelectorAll('[class*="dialog"]')].filter((el) => el.offsetParent || getComputedStyle(el).position === 'fixed').map((el) => String(el.className).split(' ')[0] + ': ' + (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80)).slice(0, 8)`)
  throw new Error(`${label}: nothing clickable (${JSON.stringify(await centreOf(expression))}); dialogs: ${JSON.stringify(open)}`)
}

const failures = []
const check = (label, condition, detail) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!condition) failures.push(label)
}

const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const TITLE_FIELD = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
// A button of the dialog that carries this header: the Open dialog's rows say "Open Document" too.
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
const docRowButton = (name) => `(() => {
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(name)}))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`

// What the status button shows: its words, and the piece of checksum in it with its full value.
const status = () => evaluate(`(() => {
  const b = ${STATUS}
  const c = document.querySelector('[data-testid="document-checksum"]')
  return {
    text: (b?.textContent || '').replace(/\\s+/g, ' ').trim(),
    piece: c && c.offsetParent ? c.textContent.trim() : null,
    title: c?.getAttribute('title') || null,
    inButton: !!(b && c && b.contains(c)),
  }
})()`)
const documentText = () => evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
const clearMessages = () => evaluate(`(() => { for (const el of document.querySelectorAll('[class*="message"]')) el.remove(); return true })()`)
const outcome = async () => {
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    const text = await evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean).pop() || ''`)
    if (text && !/saving/i.test(text)) return text
  }
  return ''
}
const openPopup = async () => {
  await clickElement('the save status button', STATUS)
  for (let i = 0; i < 50; i += 1) {
    await sleep(300)
    if (await evaluate(`!!(${button('Open Document...')})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)) break
  }
}
const closePopup = async () => {
  await clickAt(1500, 600)
  await sleep(600)
}
// Words typed on a line of their own after the last text: the click goes to the end of the last line
// itself, because Ctrl+End sent by CDP leaves the caret where the click put it.
const typeIntoDocument = async (words) => {
  const empty = (await documentText()) === ''
  const spot = await evaluate(`(() => {
    const blocks = [...document.querySelectorAll('.ProseMirror > *')].filter((el) => (el.textContent || '').trim())
    const last = blocks.pop()
    if (!last) {
      const p = document.querySelector('.ProseMirror p') || document.querySelector('.ProseMirror')
      p.scrollIntoView({ block: 'center', behavior: 'instant' })
      const r = p.getBoundingClientRect()
      return { x: Math.round(r.left + 20), y: Math.round(r.top + Math.min(r.height, 30) / 2) }
    }
    last.scrollIntoView({ block: 'center', behavior: 'instant' })
    const walk = document.createTreeWalker(last, NodeFilter.SHOW_TEXT, null)
    let node, end = null
    while ((node = walk.nextNode())) if (node.textContent.trim()) end = node
    const range = document.createRange()
    range.selectNodeContents(end)
    const rects = [...range.getClientRects()].filter((r) => r.width > 0)
    const r = rects[rects.length - 1]
    return { x: Math.round(r.right + 2), y: Math.round(r.top + r.height / 2) }
  })()`)
  await clickAt(spot.x, spot.y)
  if (!empty) await key('Enter', 'Enter', 13)
  await typeText(words)
  await sleep(500)
}
// Waits for the status to show what is expected, and returns what it shows.
const statusUntil = async (test) => {
  let now = await status()
  for (let i = 0; i < 30 && !test(now); i += 1) {
    await sleep(300)
    now = await status()
  }
  return now
}
const openFromServer = async () => {
  await openPopup()
  await clickElement('Open Document...', button('Open Document...'))
  for (let i = 0; i < 30; i += 1) {
    await sleep(300)
    if (await evaluate(`!!(${docRowButton(DOC)})`)) break
  }
  await clearMessages()
  await clickElement(`the row of ${DOC}`, docRowButton(DOC))
  await sleep(900)
  // Asked only while there are changes nobody saved.
  if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
    await clickElement('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
  }
  return outcome()
}
const isHex = (text, length) => typeof text === 'string' && new RegExp(`^[0-9a-f]{${length}}$`).test(text)
const fullOf = (s) => (s.title || '').match(/[0-9a-f]{64}/)?.[0] || null

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a new document, never saved, shows no checksum')
const a = await status()
check('the status button is there and says Unsaved', a.text.startsWith('Unsaved'), JSON.stringify(a.text))
check('it shows no checksum', a.piece === null, JSON.stringify(a))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the first save to the server shows the front of the checksum of document.html')
await typeIntoDocument('Dokumen untuk checksum.')
await openPopup()
const titleSpot = await centreOf(TITLE_FIELD)
await clickAt(titleSpot.x, titleSpot.y, 3)
await typeText(DOC)
await sleep(300)
await clearMessages()
await clickElement('Save', button('Save'))
const savedB = await outcome()
await closePopup()
check('the save reached the server', savedB.includes(DOC), savedB)
const b = await statusUntil((s) => s.piece !== null)
const diskB = await fileSha()
const sumsB = await sumsLine()
console.log(`          shown ${b.piece}, document.html ${diskB}`)
check(`it shows ${DIGITS} hexadecimal digits`, isHex(b.piece, DIGITS), JSON.stringify(b.piece))
check('inside the status button', b.inButton, JSON.stringify(b))
check('they are the front of the sha256 of document.html on disk', diskB.startsWith(b.piece || '-'),
  `${b.piece} against ${diskB}`)
check('and the front of its line in checksums.txt', sumsB.startsWith(b.piece || '-'), `${b.piece} against ${sumsB}`)
check('the whole checksum is in the hover text', fullOf(b) === diskB, JSON.stringify(b.title))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: an edit leaves it alone until the next save, which shows the new file\'s')
await typeIntoDocument('Baris kedua, belum disimpan.')
const c1 = await status()
check('after an edit it still shows the file on disk', c1.piece === b.piece, `${c1.piece} against ${b.piece}`)
await clearMessages()
await key('s', 'KeyS', 83, 2)
const savedC = await outcome()
check('Ctrl+S saved again', savedC.includes(DOC), savedC)
const c2 = await statusUntil((s) => s.piece !== b.piece)
const diskC = await fileSha()
console.log(`          shown ${c2.piece}, document.html ${diskC}`)
check('the file changed with the save', diskC !== diskB, `${diskB} then ${diskC}`)
check('and so did the digits, to the new file\'s', isHex(c2.piece, DIGITS) && diskC.startsWith(c2.piece),
  `${c2.piece} against ${diskC}`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: New Document takes the checksum away')
await openPopup()
await clickElement('New Document', button('New Document'))
await sleep(700)
await clickElement('the confirmation', dialogButton('Create New Document?', 'New Document'))
const d = await statusUntil((s) => s.piece === null)
check('a new document shows no checksum', d.piece === null, JSON.stringify(d))
check('and the page is empty', (await documentText()) === '', JSON.stringify(await documentText()))

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: opening from the server shows the checksum of the file as it is on disk')
// Edited by hand, as the writer may: checksums.txt is written only by a save, so it now disagrees.
await writeFile(DOC_FILE, `${await readFile(DOC_FILE, 'utf8')}\n<!-- edited by hand -->\n`)
const diskE = await fileSha()
const sumsE = await sumsLine()
const openedE = await openFromServer()
check('the document opened', /opened/i.test(openedE), openedE)
const e = await statusUntil((s) => s.piece !== null)
console.log(`          shown ${e.piece}, document.html ${diskE}, checksums.txt ${sumsE}`)
check('it holds what was saved', (await documentText()).includes('Baris kedua, belum disimpan.'),
  JSON.stringify((await documentText()).slice(0, 80)))
check('the digits are the front of the file as it is now', isHex(e.piece, DIGITS) && diskE.startsWith(e.piece),
  `${e.piece} against ${diskE}`)
check('the whole checksum is the file\'s', fullOf(e) === diskE, JSON.stringify(e.title))
check('not the stale line in checksums.txt', fullOf(e) !== sumsE, `checksums.txt says ${sumsE}`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase F: a save to Local Storage writes no document.html, and leaves the digits alone')
await openPopup()
await clickElement('the Local Storage choice',
  `[...document.querySelectorAll('.pdoc-save-target-group label')].find((el) => el.offsetParent && el.textContent.trim() === 'Local Storage')`)
await sleep(400)
await closePopup()
await typeIntoDocument('Disimpan ke Local Storage.')
await clearMessages()
await key('s', 'KeyS', 83, 2)
const savedF = await outcome()
check('the save went to Local Storage', /Local Storage/.test(savedF), savedF)
const f = await status()
check('the digits stay the server file\'s', f.piece === e.piece, `${f.piece} against ${e.piece}`)
check('the file on the server is untouched', (await fileSha()) === diskE)
await openPopup()
await clickElement('the practicaldocs-server choice',
  `[...document.querySelectorAll('.pdoc-save-target-group label')].find((el) => el.offsetParent && el.textContent.trim().startsWith('practicaldocs-server'))`)
await sleep(400)
await closePopup()

// ---------------------------------------------------------------------------------------------
console.log('\nCase G: a document opened from a file on this computer shows no checksum')
await openPopup()
await clickElement('Open Document...', button('Open Document...'))
await sleep(800)
await clickElement('the From Local File tab',
  `[...document.querySelectorAll('[class*="tabs__nav-item"]')].find((el) => el.offsetParent && (el.textContent || '').includes('From Local File'))`)
await sleep(500)
chooser = null
await clearMessages()
await clickElement('Choose Document File...', button('Choose Document File...'))
for (let i = 0; i < 20 && !chooser; i += 1) await sleep(200)
check('the file chooser opened', !!chooser, JSON.stringify(chooser))
await call('DOM.setFileInputFiles', { files: [localFile], backendNodeId: chooser.backendNodeId }, sessionId)
await sleep(900)
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await clickElement('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
const openedG = await outcome()
check('the file opened', /opened/i.test(openedG), openedG)
const g = await statusUntil((s) => s.piece === null)
check('it holds the file\'s text', (await documentText()) === LOCAL_TEXT, JSON.stringify(await documentText()))
check('and shows no checksum', g.piece === null, JSON.stringify(g))

// ---------------------------------------------------------------------------------------------
console.log('\nCase H: nothing was thrown')
check('the page reported no error', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((x) => console.log(`  - ${x}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- the status shows the front of the sha256 of document.html, and nothing for a document without one.')
await finish(0)
