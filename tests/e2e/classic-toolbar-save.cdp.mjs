/**
 * With the classic toolbar, saving and opening work and guard unsaved changes as with the ribbon.
 *
 * The classic toolbar has no save or open controls of its own: the save status button and its popup -
 * Save, Open Document..., New Document, the destination and the File Name - sit beside both toolbars,
 * and Ctrl+S is the editor's. Only Open Document... was driven with the classic toolbar before
 * (`open-dialog-every-tab`). Here, with the classic toolbar chosen from the Toolbar menu:
 *
 * - the classic menu is shown, the ribbon's tabs are not, and the status button is there;
 * - Save in the popup, with a File Name, writes the document to the server, and the button says
 *   "Saved at"; a change makes it Unsaved, and Ctrl+S writes it;
 * - Open Document... over unsaved changes asks first: Cancel keeps them, Open Document replaces them
 *   with the stored document;
 * - New Document over unsaved changes asks first: Cancel keeps them, New Document leaves a blank page,
 *   and a reload asks nothing;
 * - the dialog's From Local File tab opens a file from this computer;
 * - with another classic menu shown (Insert), Save still writes the change;
 * - the ribbon comes back from the Toolbar menu.
 *
 * Driven by the mouse and the keyboard. The browser's file chooser is answered with the test's own file
 * through CDP (`Page.setInterceptFileChooserDialog`); a reload is CDP's `Page.reload`, its "leave site?"
 * question watched for on a second CDP session and answered by the harness, which leaves.
 *
 * The storage server must be the test's own: the test writes one document to it under a name of its
 * own, removed before the run and on every way out. Its file is its own too, in a folder of its own.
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
const DOC = 'pdoc-test-classic-toolbar-save'
const S1 = 'Kalimat pertama, disimpan dengan tombol Save.'
const S2 = 'Kalimat kedua, disimpan dengan Ctrl+S.'
const S3 = 'Kalimat ketiga, belum tersimpan saat dokumen dibuka.'
const S4 = 'Kalimat keempat, belum tersimpan saat New Document.'
const S5 = 'Kalimat kelima, disimpan dengan menu Insert terbuka.'
const FILE_SENTENCE = 'Kalimat dari berkas di komputer ini.'

const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)
const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

// The test's own file: a document under the test's name, made with the editor's own serializer.
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-classic-toolbar-save-'))
const FILE = path.join(folder, `${DOC}.practicaldocs.json`)
await fs.writeFile(FILE, serializeDocumentSnapshot({
  editorVersion: 'test',
  savedAt: '2026-11-30T08:00:00.000Z',
  document: { title: DOC },
  content: `<p>${FILE_SENTENCE}</p>`,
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

const t = await openEditor({ name: 'classic-toolbar-save', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(() => fs.rm(folder, { recursive: true, force: true }))
t.atExit(removeOwnDocument)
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
  // Answered the moment it opens (see image-crop).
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
    choose: async (file, open) => {
      const before = answered.length
      wanted = file
      await open()
      for (let i = 0; i < 50 && answered.length === before; i += 1) await sleep(100)
      return answered[before] === 'ok'
    },
    rearm: () => call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId),
  }
})()

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `document.querySelector('[data-testid="document-status"]')`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const menuItem = (text) => `[...document.querySelectorAll('.pdoc-dropdown__item, [class*="dropdown__item"]')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const CLASSIC_MENU = `[...document.querySelectorAll('.pdoc-classic-menu')].find((el) => el.offsetParent)`
const RIBBON_TABS = `[...document.querySelectorAll('.pdoc-ribbon-tabs-item')].filter((el) => el.offsetParent).length`
const PICKER = `document.querySelector('.pdoc-classic-menu .pdoc-select, .pdoc-classic-menu [class*="select__wrap"], .pdoc-classic-menu [class*="input"]')`
const pickerOption = (text) => `[...document.querySelectorAll('[class*="select-option"]')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const LOCAL_TAB = `[...document.querySelectorAll('[class*="tabs__nav-item"]')].find((el) => el.offsetParent && (el.textContent || '').trim() === 'From Local File (.json / .umodoc)')`
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
const rowButton = (name) => `(() => {
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(name)}))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`
const REPLACE = 'Replace the current document?'
const CREATE = 'Create New Document?'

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
const messageAfter = async (from, { tries = 40 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    const text = await evaluate(`window.__pdocMessages.slice(${from}).find((m) => m && !/saving/i.test(m)) || ''`)
    if (text) return text
    await sleep(300)
  }
  return ''
}
const refused = (text) => /fail|error|HTTP \d/i.test(text) && !/successfully/i.test(text)
const stored = async () => {
  const r = await request('GET', `${STORAGE}/api/documents/load?id=${DOC}`)
  const doc = r.status === 200 ? JSON.parse(r.body).document : null
  return (doc?.html || '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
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
const clickEndOfText = async () => {
  const spot = await evaluate(`(() => {
    const blocks = [...document.querySelectorAll('.ProseMirror > *')].filter((el) => (el.textContent || '').trim())
    const last = blocks.pop()
    if (!last) return null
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
  if (!spot) throw new Error('no text in the page to click after')
  await clickAt(spot.x, spot.y)
}
const typeAfterLastText = async (words) => {
  await clickEndOfText()
  await t.key('Enter')
  await type(words)
  await sleep(400)
}
const pressCtrlS = async () => {
  const keyEvent = { modifiers: 2, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 }
  await t.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...keyEvent }, t.sessionId)
  await t.call('Input.dispatchKeyEvent', { type: 'keyUp', ...keyEvent }, t.sessionId)
}
const openOwnDocument = async () => {
  await openStatusPopup()
  await click('Open Document...', button('Open Document...'))
  check('the stored document is listed', await until(rowButton(DOC), { tries: 30 }))
  await click(`the row of ${DOC}`, rowButton(DOC))
  await sleep(900)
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
console.log('\nCase A: the classic toolbar, chosen from the Toolbar menu')

await click('the Toolbar menu', button('Toolbar'))
await until(menuItem('Classic'), { tries: 20 })
await click('Classic', menuItem('Classic'))
check('the classic menu is shown', await until(CLASSIC_MENU, { tries: 20 }))
check('the ribbon\'s tabs are not', (await evaluate(RIBBON_TABS)) === 0, String(await evaluate(RIBBON_TABS)))
check('the save status button is there', await until(`(${STATUS})?.offsetParent`, { tries: 10 }))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: Save in the popup writes the document, and the button says Saved at')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type(S1)
await sleep(300)
check('the status button says Unsaved', isUnsaved(await status()), JSON.stringify(await status()))
await openStatusPopup()
const nameSpot = await t.centreOf(FILE_NAME)
await clickAt(nameSpot.x, nameSpot.y, { clickCount: 3 })
await type(DOC)
await sleep(300)
let from = await messageCount()
await click('Save', button('Save'))
const savedB = await messageAfter(from)
check('the save reached the server', savedB.includes(DOC) && !refused(savedB), savedB)
await clickAt(1500, 600)
await sleep(600)
check('the server holds the sentence', (await stored()).includes(S1), await stored())
check('the status button says Saved at', await untilTrue(async () => isSaved(await status())), JSON.stringify(await status()))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: a change makes it Unsaved, and Ctrl+S writes it')

await typeAfterLastText(S2)
check('the status button says Unsaved', isUnsaved(await status()), JSON.stringify(await status()))
from = await messageCount()
await pressCtrlS()
const savedC = await messageAfter(from)
check('Ctrl+S reached the server', savedC.includes(DOC) && !refused(savedC), savedC)
check('the server holds the change', (await stored()).includes(S2), await stored())
check('the status button says Saved at', await untilTrue(async () => isSaved(await status())), JSON.stringify(await status()))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: Open Document... over unsaved changes asks first')

await typeAfterLastText(S3)
await openOwnDocument()
const askedD = await until(dialogButton(REPLACE, 'Cancel'), { tries: 10 })
check('opening asks first', askedD)
if (askedD) await click('Cancel', dialogButton(REPLACE, 'Cancel'))
await sleep(600)
if (await until(rowButton(DOC), { tries: 2 })) await t.key('Escape')
await sleep(600)
check('Cancel keeps the change on the page', (await documentText()).includes(S3), JSON.stringify(await documentText()))
check('and Unsaved', isUnsaved(await status()), JSON.stringify(await status()))
await openOwnDocument()
const askedD2 = await until(dialogButton(REPLACE, 'Open Document'), { tries: 10 })
check('opening asks again', askedD2)
if (askedD2) await click('the confirmation', dialogButton(REPLACE, 'Open Document'))
check('the stored document replaced the page', await untilTrue(async () => { const s = await documentText(); return s.includes(S2) && !s.includes(S3) }), JSON.stringify(await documentText()))
await sleep(1500)
check('the status button says Saved at', isSaved(await status()), JSON.stringify(await status()))

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: New Document over unsaved changes asks first')

await typeAfterLastText(S4)
await openStatusPopup()
await click('New Document', button('New Document'))
const askedE = await until(dialogButton(CREATE, 'Cancel'), { tries: 10 })
check('New Document asks first', askedE)
if (askedE) await click('Cancel', dialogButton(CREATE, 'Cancel'))
await sleep(600)
check('Cancel keeps the change on the page', (await documentText()).includes(S4), JSON.stringify(await documentText()))
await openStatusPopup()
await click('New Document', button('New Document'))
const askedE2 = await until(dialogButton(CREATE, 'New Document'), { tries: 10 })
check('New Document asks again', askedE2)
if (askedE2) await click('the confirmation', dialogButton(CREATE, 'New Document'))
await sleep(1500)
check('the page is blank', (await documentText()) === '', JSON.stringify(await documentText()))
check('the server still holds the stored document, without the discarded sentence', !(await stored()).includes(S4))
check('reloading the blank page asks nothing', !(await reloadAsks()), JSON.stringify(questions))
check('after the reload, the classic toolbar is still chosen', await until(CLASSIC_MENU, { tries: 20 }))

// ---------------------------------------------------------------------------------------------
console.log('\nCase F: the dialog\'s From Local File tab opens a file from this computer')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await sleep(400)
await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the Open dialog shows its From Local File tab', await until(LOCAL_TAB, { tries: 20 }))
await click('the From Local File tab', LOCAL_TAB)
await until(button('Choose Document File...'), { tries: 20 })
const given = await second.choose(FILE, () => click('Choose Document File...', button('Choose Document File...')))
check('the file chooser was answered with the test\'s file', given)
await sleep(900)
const askedF = await until(dialogButton(REPLACE, 'Open Document'), { tries: 4 })
check('opening onto a blank page asks nothing', !askedF)
if (askedF) await click('the confirmation', dialogButton(REPLACE, 'Open Document'))
check('the page shows the file', await untilTrue(async () => (await documentText()).includes(FILE_SENTENCE)), JSON.stringify(await documentText()))
check('the status button says Saved at', isSaved(await status()), JSON.stringify(await status()))

// ---------------------------------------------------------------------------------------------
console.log('\nCase G: with the classic Insert menu shown, Save still writes the change')

await click('the classic menu picker', PICKER)
await until(pickerOption('Insert'), { tries: 20 })
await click('Insert in the picker', pickerOption('Insert'))
await sleep(800)
const picked = await evaluate(`(document.querySelector('.pdoc-classic-menu input')?.value || '').trim()`)
check('the classic toolbar shows the Insert menu', picked === 'Insert', JSON.stringify(picked))
await typeAfterLastText(S5)
check('the status button says Unsaved', isUnsaved(await status()), JSON.stringify(await status()))
await openStatusPopup()
from = await messageCount()
await click('Save', button('Save'))
const savedG = await messageAfter(from)
check('the save reached the server', savedG.includes(DOC) && !refused(savedG), savedG)
await clickAt(1500, 600)
await sleep(600)
const afterG = await stored()
check('the server holds the file\'s text and the new sentence', afterG.includes(FILE_SENTENCE) && afterG.includes(S5), afterG)
check('the status button says Saved at', await untilTrue(async () => isSaved(await status())), JSON.stringify(await status()))

// ---------------------------------------------------------------------------------------------
console.log('\nCase H: the ribbon comes back from the Toolbar menu')

await click('the Toolbar menu', button('Toolbar'))
await until(menuItem('Professional'), { tries: 20 })
await click('Professional', menuItem('Professional'))
check('the ribbon\'s tabs are shown again', await untilTrue(async () => (await evaluate(RIBBON_TABS)) > 0, { tries: 20 }))

await t.done('with the classic toolbar, Save, Ctrl+S, Open Document..., New Document and a file from this computer work, and unsaved changes are asked about first.')
