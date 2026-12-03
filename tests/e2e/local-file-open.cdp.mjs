/**
 * A document file from this computer, opened over unsaved changes, asks first; and the Local Storage
 * save destination is a save like any other.
 *
 * - A file opened onto a page with nothing typed asks nothing, and leaves nothing unsaved: the status
 *   button says "Saved at" (the time the file was saved), with no checksum digits, as the file came from
 *   no server, and a reload asks nothing.
 * - Over unsaved changes, opening a file asks "Replace the current document?". Cancel keeps the changes
 *   on the page, still Unsaved. Open Document replaces them with the file, and then nothing is unsaved.
 * - A file that is not a document changes nothing: the editor says so, the changes stay on the page,
 *   Unsaved, and a reload asks first.
 * - Save with the destination Local Storage writes the document into the browser and counts as a save:
 *   "Saved at", and a reload asks nothing.
 *
 * The editor has no control that saves to a file on this computer: "Save to JSON" was dropped from the
 * toolbar (see `toolbar/classic.vue`), and `saveDocumentFile` is reachable only through the editor's API.
 * This test opens files; it cannot save one.
 *
 * Driven by the mouse and the keyboard: the save status button and its popup, Open Document..., the
 * dialog's From Local File tab and Choose Document File..., the questions' Cancel and Open Document, the
 * Save Destination radios and Save. The browser's file chooser is answered with the test's own file
 * through CDP (`Page.setInterceptFileChooserDialog`), as no hand can reach a native dialog in a headless
 * browser. A reload is CDP's `Page.reload`; the "leave site?" question it raises is watched for on a
 * second CDP session and answered by the harness, which leaves.
 *
 * Its files are its own, written into a folder of its own and removed on every way out: a document file
 * made with the editor's own `serializeDocumentSnapshot`, and one that is not JSON.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import WebSocket from 'ws'

import { serializeDocumentSnapshot } from '../../src/utils/document-file.js'
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const CDP = required('CDP_URL').replace(/\/$/, '')
const TITLE = 'pdoc-test-local-file-open'
const FILE_SENTENCE = 'Kalimat dari berkas di komputer ini.'
const S1 = 'Kalimat pertama, belum tersimpan saat berkas dibuka.'
const S2 = 'Kalimat kedua, belum tersimpan saat berkas rusak dipilih.'
const S3 = 'Kalimat ketiga, disimpan ke Local Storage.'

// ---------------------------------------------------------------------------------------------
// The test's own files.
// ---------------------------------------------------------------------------------------------
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-local-file-open-'))
const GOOD = path.join(folder, `${TITLE}.practicaldocs.json`)
const BROKEN = path.join(folder, 'rusak.practicaldocs.json')
await fs.writeFile(GOOD, serializeDocumentSnapshot({
  editorVersion: 'test',
  savedAt: '2026-11-30T08:00:00.000Z',
  document: { title: TITLE },
  content: `<h1>Berkas dari komputer ini</h1><p>${FILE_SENTENCE}</p>`,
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
  },
  profiles: [],
}))
await fs.writeFile(BROKEN, '{ "content": "<p>Berkas ini terpotong')

// Should autosave fire in a slow run, it writes under the file's title: removed on every way out.
const removeStored = () => request('DELETE', `${STORAGE}/api/documents/${TITLE}`).catch(() => null)

// The broken file is meant to fail: the editor logs that it could not open it, which is no fault here.
const t = await openEditor({
  name: 'local-file-open',
  serverUrl: `${STORAGE}/api/documents/save`,
  ignoreErrors: ['Unable to open the document file.'],
})
t.atExit(() => fs.rm(folder, { recursive: true, force: true }))
t.atExit(removeStored)
const { evaluate, click, clickAt, type, check } = t

// ---------------------------------------------------------------------------------------------
// A second CDP session on the tab: it answers the file chooser, and sees the "leave site?" question.
// ---------------------------------------------------------------------------------------------
const questions = []
const second = await (async () => {
  const { webSocketDebuggerUrl } = JSON.parse((await request('GET', `${CDP}/json/version`)).body)
  const ws = new WebSocket(webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
  let id = 0
  const pending = new Map()
  let sessionId = null
  // The chooser is answered the moment it opens: its input element is held by nothing but the
  // editor's closure, and a wait let it be collected before the answer (see image-crop).
  let wanted = null
  const answered = []
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw))
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Page.fileChooserOpened') {
      const file = wanted
      wanted = null
      if (!file) { answered.push('no file was waiting'); return }
      call('DOM.setFileInputFiles', { files: [file], backendNodeId: msg.params.backendNodeId }, sessionId)
        .then(() => answered.push('ok'), (e) => answered.push(e.message))
    } else if (msg.method === 'Page.javascriptDialogOpening') {
      questions.push(msg.params.type)
    }
  })
  const call = (method, params = {}, session) => new Promise((resolve, reject) => {
    const i = ++id
    const timer = setTimeout(() => { pending.delete(i); reject(new Error(`${method} timed out`)) }, 30000)
    pending.set(i, (m) => { clearTimeout(timer); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result) })
    ws.send(JSON.stringify({ id: i, method, params, ...(session ? { sessionId: session } : {}) }))
  })
  ;({ sessionId } = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true }))
  await call('Page.enable', {}, sessionId)
  await call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)
  t.atExit(() => { try { ws.close() } catch {} })
  return {
    /** Clicks what opens the chooser and answers it with the file; whether it was answered. */
    choose: async (file, open) => {
      const before = answered.length
      wanted = file
      await open()
      for (let i = 0; i < 50 && answered.length === before; i += 1) await sleep(100)
      return answered[before] === 'ok'
    },
    // A reload makes a new document: the interception is set again on it.
    rearm: () => call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId),
  }
})()

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `document.querySelector('[data-testid="document-status"]')`
const CHECKSUM = `document.querySelector('[data-testid="document-checksum"]')`
const LOCAL_TAB = `[...document.querySelectorAll('[class*="tabs__nav-item"]')].find((el) => el.offsetParent && (el.textContent || '').trim() === 'From Local File (.json / .umodoc)')`
const radio = (label) =>
  `[...document.querySelectorAll('label')].find((el) => el.offsetParent && el.querySelector('input[type="radio"]') && (el.textContent || '').trim() === ${JSON.stringify(label)})`
const radioChecked = (label) => `!!(${radio(label)})?.querySelector('input:checked')`
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
const REPLACE = 'Replace the current document?'

const until = async (expression, { tries = 40, every = 300 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const untilTrue = async (test, { tries = 40, every = 300 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await test()) return true
    await sleep(every)
  }
  return false
}
// Every message the editor shows, as it appears: read, never changed.
const watchMessages = () => evaluate(`(() => {
  if (window.__pdocMessages) return true
  window.__pdocMessages = []
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue
      const found = n.matches('.t-message') ? [n] : [...n.querySelectorAll('.t-message')]
      for (const el of found) window.__pdocMessages.push((el.textContent || '').trim())
    }
  }).observe(document.body, { childList: true, subtree: true })
  return true
})()`)
const messageCount = () => evaluate(`window.__pdocMessages.length`)
const messageAfter = async (from, { tries = 30 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    const text = await evaluate(`window.__pdocMessages.slice(${from}).find((m) => m && !/saving/i.test(m)) || ''`)
    if (text) return text
    await sleep(300)
  }
  return ''
}
const status = () => evaluate(`((${STATUS})?.textContent || '').replace(/\\s+/g, ' ').trim()`)
const isUnsaved = (text) => /^Unsaved/.test(text)
const isSaved = (text) => /^Saved at \S/.test(text)
const documentText = () => evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)

const openStatusPopup = async () => {
  await click('the save status button', STATUS)
  await until(`(${button('Open Document...')})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)
  await sleep(300)
}
// Open Document..., the From Local File tab, Choose Document File..., and the file given to the chooser.
const openLocalFile = async (file) => {
  await openStatusPopup()
  await click('Open Document...', button('Open Document...'))
  check('the Open dialog shows its From Local File tab', await until(LOCAL_TAB, { tries: 20 }))
  await click('the From Local File tab', LOCAL_TAB)
  await until(button('Choose Document File...'), { tries: 20 })
  const given = await second.choose(file, () => click('Choose Document File...', button('Choose Document File...')))
  check(`the file chooser was answered with ${path.basename(file)}`, given)
  await sleep(900)
}
const typeIntoEmptyPage = async (words) => {
  await click('the page', `document.querySelector('.ProseMirror p')`)
  await t.key('End', { modifiers: 2 })
  await type(words)
  await sleep(400)
}
const reloadAsks = async () => {
  const before = questions.length
  await t.reload()
  await sleep(500)
  await until(`document.querySelector('.ProseMirror p')?.offsetParent`, { tries: 60 })
  await second.rearm()
  await watchMessages()
  return questions.slice(before).includes('beforeunload')
}
await watchMessages()

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a file opened onto a page with nothing typed asks nothing, and leaves nothing unsaved')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await sleep(600)
await openLocalFile(GOOD)
const askedA = await until(dialogButton(REPLACE, 'Open Document'), { tries: 4 })
check('opening asks nothing', !askedA)
if (askedA) await click('the confirmation', dialogButton(REPLACE, 'Open Document'))
check('the page shows the file', await untilTrue(async () => (await documentText()).includes(FILE_SENTENCE)), JSON.stringify(await documentText()))
check('the status button says Saved at', isSaved(await status()), JSON.stringify(await status()))
check('with no checksum digits, as the file came from no server', !(await evaluate(`!!(${CHECKSUM})`)))
check('reloading asks nothing', !(await reloadAsks()), JSON.stringify(questions))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: over unsaved changes, opening a file asks first, and Cancel keeps them')

await typeIntoEmptyPage(S1)
check('the status button says Unsaved', isUnsaved(await status()), JSON.stringify(await status()))
await openLocalFile(GOOD)
const askedB = await until(dialogButton(REPLACE, 'Cancel'), { tries: 10 })
check('opening asks first', askedB)
if (askedB) await click('Cancel', dialogButton(REPLACE, 'Cancel'))
await sleep(800)
if (await until(button('Choose Document File...'), { tries: 2 })) await t.key('Escape')
await sleep(500)
check('Cancel keeps the change on the page, without the file', await untilTrue(async () => { const s = await documentText(); return s.includes(S1) && !s.includes(FILE_SENTENCE) }), JSON.stringify(await documentText()))
check('and the status button still says Unsaved', isUnsaved(await status()), JSON.stringify(await status()))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: answered Open Document, the file replaces the changes, and nothing is unsaved')

await openLocalFile(GOOD)
const askedC = await until(dialogButton(REPLACE, 'Open Document'), { tries: 10 })
check('opening asks again', askedC)
if (askedC) await click('the confirmation', dialogButton(REPLACE, 'Open Document'))
check('the file replaced the page', await untilTrue(async () => { const s = await documentText(); return s.includes(FILE_SENTENCE) && !s.includes(S1) }), JSON.stringify(await documentText()))
await sleep(1500)
check('the status button says Saved at', isSaved(await status()), JSON.stringify(await status()))
check('reloading asks nothing', !(await reloadAsks()), JSON.stringify(questions))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: a file that is not a document changes nothing, and the change stays guarded')

await typeIntoEmptyPage(S2)
let from = await messageCount()
await openLocalFile(BROKEN)
const said = await messageAfter(from)
check('the editor says the file is not valid', /not valid JSON/i.test(said), said)
check('it asks nothing about replacing', !(await until(dialogButton(REPLACE, 'Cancel'), { tries: 3 })))
if (await until(button('Choose Document File...'), { tries: 2 })) await t.key('Escape')
await sleep(500)
check('the change is still on the page', (await documentText()).includes(S2), JSON.stringify(await documentText()))
check('the status button still says Unsaved', isUnsaved(await status()), JSON.stringify(await status()))
check('reloading asks first', await reloadAsks(), JSON.stringify(questions))

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: Save with the destination Local Storage is a save')

await typeIntoEmptyPage(S3)
check('the status button says Unsaved', isUnsaved(await status()), JSON.stringify(await status()))
await openStatusPopup()
await click('the Local Storage destination', radio('Local Storage'))
check('Local Storage is chosen', await until(radioChecked('Local Storage'), { tries: 10 }))
from = await messageCount()
await click('Save', button('Save'))
const savedE = await messageAfter(from)
check('the editor says it saved to Local Storage', /Local Storage successfully/i.test(savedE), savedE)
await clickAt(1500, 600)
await sleep(800)
check('the browser holds the document', (await evaluate(`localStorage.getItem('document.content') || ''`)).includes(S3))
check('the status button says Saved at', await untilTrue(async () => isSaved(await status())), JSON.stringify(await status()))
check('reloading asks nothing', !(await reloadAsks()), JSON.stringify(questions))
// The destination back as it was, by its radio.
await openStatusPopup()
await click('the practicaldocs-server destination', radio('practicaldocs-server'))
check('practicaldocs-server is chosen again', await until(radioChecked('practicaldocs-server'), { tries: 10 }))
await t.key('Escape')

await t.done('a file from this computer opened over unsaved changes asks first, Cancel keeps them, a broken file changes nothing, and Local Storage is a save.')
