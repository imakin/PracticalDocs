/**
 * A chapter heading styled by its profile - `BAB {number}` on a line of its own, 14pt, bold, 1.5
 * lines, 4em below, Times New Roman - looks the same after it is saved to the storage server and
 * opened again, in this browser and in one that holds other profiles. Plus the defaults the writer
 * asked for: the title of a new document is `file-identifier`, and New Document is in the save status
 * popup.
 *
 * Rewritten on 2026-11-06. The audit it replaces checked `a.enc` and a stored editor `snapshot`, which
 * the storage server has not written since adr/0005, so it failed every time; on its way there it
 * saved a document named `a` to a hard-coded address, which could be the writer's own server, cleared
 * the whole of the browser's localStorage, and, when nothing answered at the debugging address it
 * fell back to, started a Chrome of its own on it. Several of its checks could not fail: it built the
 * heading-number element it then inspected, set inline styles and read the same styles back, and set
 * page sizes and margins and read the same numbers back. Those are gone; what they meant to check is
 * measured on what the editor renders.
 *
 * Driven by the mouse and the keyboard: the save status popup, its File Name field and its Save, Open
 * Document... and New Document buttons, the Open dialog with its server list and its file chooser.
 *
 * The storage server must be the test's own, never the writer's: the editor is pointed at it before
 * anything is opened - Server API URL set to STORAGE_URL, the second Server API URL emptied - and the
 * test writes one document to it and deletes it at the end. What is on disk is read from its data
 * folder. Everything in localStorage is put back at the end.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL, and the folder from STORAGE_DATA_DIR. Per
 * adr/0006 there is no fallback.
 */
import crypto from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'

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
const DATA_DIR = path.resolve(required('STORAGE_DATA_DIR'))
const SAVE_URL = `${STORAGE}/api/documents/save`
const DOC = 'pdoc-comprehensive-probe'
const FIXTURE_TITLE = 'pdoc-comprehensive-fixture'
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

// The writer's chapter heading, as a file saved on this computer would carry it.
const PROFILES = [
  {
    id: 'profile-h1',
    name: 'Title 1 (H1)',
    enabled: true,
    style: 'roman-upper',
    template: 'BAB {number}\n',
    targetType: 'heading',
    level: 1,
    fontSize: '14pt',
    fontWeight: 'bold',
    lineHeight: '1.5',
    marginBottom: '4em',
    fontFamily: 'Times New Roman',
  },
]
const HEADING = 'PENDAHULUAN UTAMA'
const localDir = await mkdtemp(path.join(tmpdir(), 'pdoc-comprehensive-'))
const localFile = path.join(localDir, `${FIXTURE_TITLE}.practicaldocs.json`)
await writeFile(localFile, serializeDocumentSnapshot(createDocumentSnapshot({
  content: {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1, textAlign: 'center' }, content: [{ type: 'text', text: HEADING }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Paragraf pertama bab ini.' }] },
    ],
  },
  document: { title: FIXTURE_TITLE },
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
  profiles: PROFILES,
  editorVersion: 'test',
})))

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

// The whole of localStorage, put back as it was found. Opening a file writes its profiles and page
// settings there, and a list of keys would miss some.
let storedBefore = null
let finishing = false
const finish = async (code) => {
  if (finishing) return
  finishing = true
  for (const name of [DOC, FIXTURE_TITLE]) {
    await request('DELETE', `${STORAGE}/api/documents/${name}`).catch(() => {})
  }
  await rm(localDir, { recursive: true, force: true }).catch(() => {})
  if (storedBefore) {
    // Frozen before it is put back: the page keeps running and would write again over the restore.
    await evaluate(`(() => {
      const si = Storage.prototype.setItem
      localStorage.setItem = () => {}
      localStorage.removeItem = () => {}
      localStorage.clear = () => {}
      Storage.prototype.clear.call(localStorage)
      for (const [k, v] of Object.entries(${JSON.stringify(storedBefore)})) si.call(localStorage, k, v)
      return true
    })()`).catch(() => {})
  }
  await call('Target.closeTarget', { targetId }).catch(() => {})
  ws.close()
  process.exit(code)
}
const bail = async (e) => {
  console.error('\nRESULT: FAILED -- unexpected error')
  console.error(e?.stack || String(e))
  await finish(1)
}
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)
process.on('SIGINT', () => finish(130))

// Waits for the editor of the page now loaded: a reload leaves the old page answering for a moment,
// so the old one is marked and not taken for the new one.
const waitForEditor = async () => {
  for (let i = 0; i < 300; i += 1) {
    if (await evaluate(`!window.__pdocOldPage && !!document.querySelector('.ProseMirror')`).catch(() => false)) break
    await sleep(200)
  }
  await sleep(2500)
}
const reload = async () => {
  await evaluate('window.__pdocOldPage = true')
  await call('Page.reload', {}, sessionId)
  await waitForEditor()
}
await waitForEditor()
storedBefore = await evaluate(`(() => {
  const o = {}
  for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }
  return o
})()`)
// Left over from a run that was stopped before its own clean-up.
for (const name of [DOC, FIXTURE_TITLE]) {
  await request('DELETE', `${STORAGE}/api/documents/${name}`).catch(() => {})
}
// The test's own server, alone, and a save that goes to it.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:server-url-2')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(SAVE_URL)})
  localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
  return true
})()`)
await reload()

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
const confirmReplace = async () => {
  await sleep(900)
  // Asked only while there are changes nobody saved.
  if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
    await clickElement('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
  }
}
const openLocalFile = async () => {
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
  if (!chooser) throw new Error('the file chooser never opened')
  await call('DOM.setFileInputFiles', { files: [localFile], backendNodeId: chooser.backendNodeId }, sessionId)
  await confirmReplace()
  return outcome()
}
const openFromServer = async (name) => {
  await openPopup()
  await clickElement('Open Document...', button('Open Document...'))
  for (let i = 0; i < 30; i += 1) {
    await sleep(300)
    if (await evaluate(`!!(${docRowButton(name)})`)) break
  }
  await clearMessages()
  await clickElement(`the row of ${name}`, docRowButton(name))
  await confirmReplace()
  return outcome()
}

// How the chapter heading is drawn: its own box, and the number the profile puts in front of it.
const heading = () => evaluate(`(() => {
  const h1 = document.querySelector('.ProseMirror h1')
  if (!h1) return null
  const cs = getComputedStyle(h1)
  const number = h1.querySelector('.pdoc-heading-number')
  const words = [...h1.childNodes].filter((n) => !(n.nodeType === 1 && n.classList.contains('pdoc-heading-number')))
  let textTop = null
  if (words.length) {
    const range = document.createRange()
    range.setStartBefore(words[0])
    range.setEndAfter(words[words.length - 1])
    textTop = range.getBoundingClientRect().top
  }
  return {
    text: words.map((n) => n.textContent).join('').trim(),
    fontSize: Number.parseFloat(cs.fontSize),
    fontWeight: cs.fontWeight,
    lineHeight: Number.parseFloat(cs.lineHeight),
    textAlign: cs.textAlign,
    marginBottom: Number.parseFloat(cs.marginBottom),
    fontFamily: cs.fontFamily,
    label: number ? number.textContent.trim() : null,
    labelIsBlock: number ? getComputedStyle(number).display === 'block' : false,
    labelBreaks: !!number?.querySelector('br'),
    labelAbove: number && textTop !== null ? number.getBoundingClientRect().bottom <= textTop + 1 : false,
  }
})()`)
const near = (value, expected) => typeof value === 'number' && Math.abs(value - expected) < 0.1
// 14pt is 18.67px; 1.5 lines of it 28px; 4em of it 74.67px.
const PX_14PT = (14 * 96) / 72
const checkHeading = (where, h) => {
  check(`${where}: the heading is there`, h?.text === HEADING, JSON.stringify(h?.text))
  check(`${where}: numbered BAB I`, h?.label === 'BAB I', JSON.stringify(h?.label))
  check(`${where}: the number is a line of its own, above the words`, !!(h?.labelIsBlock && h?.labelBreaks && h?.labelAbove), JSON.stringify(h && [h.labelIsBlock, h.labelBreaks, h.labelAbove]))
  check(`${where}: 14pt`, near(h?.fontSize, PX_14PT), `${h?.fontSize}px`)
  check(`${where}: bold`, Number(h?.fontWeight) >= 700, h?.fontWeight)
  check(`${where}: 1.5 lines`, near(h?.lineHeight, PX_14PT * 1.5), `${h?.lineHeight}px`)
  check(`${where}: 4em below`, near(h?.marginBottom, PX_14PT * 4), `${h?.marginBottom}px`)
  check(`${where}: centred`, h?.textAlign === 'center', h?.textAlign)
  check(`${where}: Times New Roman`, /Times New Roman/.test(h?.fontFamily || ''), h?.fontFamily)
}

// ---------------------------------------------------------------------------------------------
console.log('\nTest 1: a new document is called file-identifier')
await openPopup()
const defaultTitle = await evaluate(`(${TITLE_FIELD})?.value ?? null`)
check('the File Name field says file-identifier', defaultTitle === 'file-identifier', JSON.stringify(defaultTitle))
check('not the Chinese title it once had', defaultTitle !== '测试文档', JSON.stringify(defaultTitle))
await closePopup()

// ---------------------------------------------------------------------------------------------
console.log('\nTest 2: the chapter heading, opened from a file on this computer')
const openedLocal = await openLocalFile()
check('the file opened', /opened/i.test(openedLocal), openedLocal)
checkHeading('opened from the file', await heading())

// ---------------------------------------------------------------------------------------------
console.log('\nTest 3: saved to the server under a name typed into File Name')
await openPopup()
const titleSpot = await centreOf(TITLE_FIELD)
await clickAt(titleSpot.x, titleSpot.y, 3)
await typeText(DOC)
await sleep(300)
await clearMessages()
await clickElement('Save', button('Save'))
const saved = await outcome()
await closePopup()
check('the save reached the server', saved.includes(DOC), saved)
const folder = path.join(DATA_DIR, DOC)
for (const name of ['document.html', 'settings.json', 'checksums.txt']) {
  check(`${name} is on disk`, existsSync(path.join(folder, name)), path.join(DOC, name))
}
const onDisk = await readFile(path.join(folder, 'document.html')).catch(() => Buffer.alloc(0))
const sums = await readFile(path.join(folder, 'checksums.txt'), 'utf8').catch(() => '')
const settings = JSON.parse(await readFile(path.join(folder, 'settings.json'), 'utf8').catch(() => '{}'))
const [sumLine] = (sums.split('\n').find((line) => line.endsWith('  document.html')) || '').split('  ')
check('checksums.txt holds the sha256 of document.html', sumLine === sha256(onDisk), `${sumLine.slice(0, 12)} against ${sha256(onDisk).slice(0, 12)}`)
check('settings.json holds the profile, line break and all', settings.profiles?.[0]?.template === 'BAB {number}\n' && settings.profiles?.[0]?.fontSize === '14pt', JSON.stringify(settings.profiles?.[0] && [settings.profiles[0].template, settings.profiles[0].fontSize]))
check(
  'document.html carries the numbering with its line break, for reading with no editor',
  /content: "BAB " counter\([^)]*upper-roman\) "\\A ?"/.test(onDisk.toString('utf8')),
  (onDisk.toString('utf8').match(/content:[^;]*;/) || [''])[0],
)
check('and the heading', onDisk.toString('utf8').includes(HEADING))

// ---------------------------------------------------------------------------------------------
console.log('\nTest 4: a new page load opens it from the server and draws it the same')
await reload()
check('the reloaded page starts without it', !(await documentText()).includes(HEADING), JSON.stringify((await documentText()).slice(0, 60)))
const openedServer = await openFromServer(DOC)
check('it opened from the server', /opened/i.test(openedServer), openedServer)
checkHeading('opened from the server', await heading())

// ---------------------------------------------------------------------------------------------
// The original simulated a private window by clearing localStorage. A browser that has profiles of
// its own is the harder case, and it does not wipe the writer's settings: its chapter profile has no
// line break and another size, so the right heading can only come from the server.
console.log('\nTest 5: a browser that holds other profiles opens it with the document\'s')
await evaluate(`(() => {
  localStorage.setItem('practicaldocs:profiles', ${JSON.stringify(JSON.stringify([{ ...PROFILES[0], template: 'BAB {number}', fontSize: '20pt', fontFamily: 'Arial' }]))})
  return true
})()`)
await reload()
const own = await evaluate(`JSON.parse(localStorage.getItem('practicaldocs:profiles') || '[]')[0] || null`)
check('the browser starts with its own profile', own?.template === 'BAB {number}' && own?.fontSize === '20pt', JSON.stringify(own && [own.template, own.fontSize]))
const openedClean = await openFromServer(DOC)
check('it opened from the server', /opened/i.test(openedClean), openedClean)
checkHeading('in that browser', await heading())

// ---------------------------------------------------------------------------------------------
console.log('\nTest 6: New Document is in the save status popup, and asks first')
await openPopup()
check('the New Document button is there', !!(await evaluate(`!!(${button('New Document')})`)))
await clickElement('New Document', button('New Document'))
await sleep(700)
check('it asks before emptying the page', await evaluate(`!!(${dialogButton('Create New Document?', 'New Document')})`))
await clickElement('the confirmation', dialogButton('Create New Document?', 'New Document'))
await sleep(1200)
check('and then the page is empty', (await documentText()) === '', JSON.stringify(await documentText()))

// ---------------------------------------------------------------------------------------------
console.log('\nTest 7: nothing was thrown')
check('the page reported no error', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((x) => console.log(`  - ${x}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- the chapter heading looks the same saved, reopened, and opened in another browser.')
await finish(0)
