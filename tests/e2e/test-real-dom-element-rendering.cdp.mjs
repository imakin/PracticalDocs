/**
 * A chapter heading is drawn the way its profile and its own formatting say: the number `BAB I` on a
 * line of its own above the words, the profile's 14pt, bold, 1.5 lines and 4em below, the heading's
 * own centring, and the Times New Roman of its text.
 *
 * Rewritten on 2026-11-06. It could not fail before: it built this document but never put it in the
 * editor - it only wrote the profile into localStorage, which nothing reads until the next page load -
 * then printed whatever first heading the page happened to have and failed only if there was none.
 * Its addresses fell back to built-in defaults, and when nothing answered at the debugging one it
 * started a Chrome of its own there. Now the document is opened the way a writer opens a file, through
 * the Open dialog and its file chooser, and what is drawn is measured and checked.
 *
 * It saves nothing, but the editor's autosave would save the opened document to whatever Server API
 * URL the browser holds; that is pointed at an address under `.invalid`, which never resolves, with
 * the second one emptied, and everything in localStorage is put back at the end.
 *
 * Endpoints come from EDITOR_URL and CDP_URL; per adr/0006 there is no fallback.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
// Never a server: `.invalid` is reserved never to resolve.
const NOWHERE = 'http://real-dom-element-rendering.invalid/api/documents/save'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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
const version = await request('GET', `${CDP}/json/version`).catch(() => null)
if (version?.status !== 200) {
  console.error(`FAIL: no CDP endpoint at ${CDP}.`)
  process.exit(1)
}

// The fixture this test always had: the profile numbers and sizes the heading, the heading centres
// itself, and its text carries the font.
const HEADING = 'PENDAHULUAN'
const localDir = await mkdtemp(path.join(tmpdir(), 'pdoc-real-dom-'))
const localFile = path.join(localDir, 'pdoc-real-dom-fixture.practicaldocs.json')
await writeFile(localFile, serializeDocumentSnapshot(createDocumentSnapshot({
  content: {
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 1, textAlign: 'center' },
        content: [{
          type: 'text',
          marks: [{ type: 'textStyle', attrs: { fontFamily: '"Times New Roman"', fontSize: '14pt' } }],
          text: HEADING,
        }],
      },
    ],
  },
  document: { title: 'pdoc-real-dom-fixture' },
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
  profiles: [{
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
  }],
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
await waitForEditor()
storedBefore = await evaluate(`(() => {
  const o = {}
  for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }
  return o
})()`)
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:server-url-2')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
  localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
  window.__pdocOldPage = true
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

// ---------------------------------------------------------------------------------------------
console.log('\nStep 1: the document is opened from a file on this computer')
const opened = await openLocalFile()
check('the file opened', /opened/i.test(opened), opened)

console.log('\nStep 2: the heading as it is drawn')
const h = await heading()
check('the heading is there', h?.text === HEADING, JSON.stringify(h?.text))
check('the profile numbers it BAB I', h?.label === 'BAB I', JSON.stringify(h?.label))
check('the number is a block', !!h?.labelIsBlock)
check('ending in a line break', !!h?.labelBreaks)
check('and it sits above the words, not beside them', !!h?.labelAbove)
check('the profile makes it 14pt', near(h?.fontSize, PX_14PT), `${h?.fontSize}px`)
check('bold', Number(h?.fontWeight) >= 700, h?.fontWeight)
check('1.5 lines', near(h?.lineHeight, PX_14PT * 1.5), `${h?.lineHeight}px`)
check('4em below', near(h?.marginBottom, PX_14PT * 4), `${h?.marginBottom}px`)
check('the heading centres itself', h?.textAlign === 'center', h?.textAlign)
const text = await evaluate(`(() => {
  const span = [...document.querySelectorAll('.ProseMirror h1 span[style]')].find((el) => !el.closest('.pdoc-heading-number'))
  return span ? { family: getComputedStyle(span).fontFamily, size: Number.parseFloat(getComputedStyle(span).fontSize) } : null
})()`)
check('its text is in Times New Roman', /Times New Roman/.test(text?.family || ''), text?.family)
check('at 14pt', near(text?.size, PX_14PT), `${text?.size}px`)

console.log('\nStep 3: nothing was thrown')
// The Open dialog asks the server for its list whenever it opens, and the server here is nowhere on
// purpose, so that one complaint is the test's own doing and nothing else is allowed.
const errors = pageErrors.filter((text) => !text.startsWith('Failed to list server documents'))
check('the page reported no error', errors.length === 0, JSON.stringify(errors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((x) => console.log(`  - ${x}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- the chapter heading is drawn the way its profile and its formatting say.')
await finish(0)
