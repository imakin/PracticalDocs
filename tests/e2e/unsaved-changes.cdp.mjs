/**
 * Changes nobody has saved stay unsaved until a save writes them, and the editor guards them.
 *
 * - A save the server refuses leaves the document unsaved, and autosave tries again on its next tick,
 *   one interval later, with no new change needed and no loop in between.
 * - A change made while a save is under way is not in that save: afterwards the status button says
 *   Unsaved, and the next autosave writes it.
 * - Opening another document while there are unsaved changes asks first, as New Document does; a page
 *   with nothing typed, or a new blank document, has nothing to lose and asks nothing.
 * - Leaving or reloading the page with unsaved changes gets the browser's own "leave site?" question.
 *
 * Each was broken after a failed autosave: autosave marked the document as saved before it saved, so a
 * refusal left nothing to retry, nothing to ask about and nothing to warn about. A save that succeeded
 * marked it saved even when the writer had typed while it was under way.
 *
 * Driven by the mouse and the keyboard: typing, the save popup's File Name and Save, Ctrl+S, Open
 * Document... and a row, New Document, and the dialogs' Cancel. A reload is CDP's `Page.reload`, the
 * browser's reload button; the "leave site?" question it raises is watched for on a second CDP session
 * and answered by the harness, which leaves. Set in code, because no control sets them:
 *
 * - the autosave interval, five minutes in the editor's options, shortened to three seconds after the
 *   first save;
 * - the server's refusal: the editor saves through a small proxy of the test's own, which can answer a
 *   save with HTTP 500 as a server that cannot write would, and pass saves on again. (Making the
 *   stored `document.html` read only no longer refuses one: the server writes a new file and renames it
 *   over the old, which a file's own permissions do not stop.)
 * - a save held under way: the editor saves through a small proxy of the test's own in front of the
 *   storage server, which can hold one save until the test lets it go.
 *
 * The storage server must be the test's own: the test writes one document to it under a name of its
 * own, removed before the run and on every way out.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per
 * adr/0006 there is no built-in fallback.
 */
import http from 'node:http'

import WebSocket from 'ws'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const CDP = required('CDP_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-unsaved-changes'
const INTERVAL_MS = 3000
const S1 = 'Kalimat pertama, disimpan dengan tombol Save.'
const S2 = 'Kalimat kedua, ditolak server lalu dicoba lagi.'
const S3 = 'Kalimat ketiga, diketik selama penyimpanan.'
const S4 = 'Kalimat keempat, belum tersimpan saat membuka dokumen.'
const S5 = 'Kalimat kelima, belum tersimpan saat halaman dimuat ulang.'
const S6 = 'Kalimat keenam, disimpan sebelum halaman dimuat ulang.'

const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)
// While true, the proxy answers every save with HTTP 500 instead of passing it on.
let refusing = false
const refuseSaves = async () => {
  refusing = true
}
const acceptSaves = async () => {
  refusing = false
}

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

// ---------------------------------------------------------------------------------------------
// The proxy: every request goes on to the storage server as it came; a save can be held, or refused.
// ---------------------------------------------------------------------------------------------
const held = []
let holdNextSave = false
const proxy = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', async () => {
    const isSave = req.method === 'POST' && req.url.startsWith('/api/documents/save')
    if (holdNextSave && isSave) {
      holdNextSave = false
      await new Promise((resolve) => held.push(resolve))
    }
    if (refusing && isSave) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ success: false, message: 'The test refuses this save.' }))
      return
    }
    const target = new URL(req.url, `${STORAGE}/`)
    const onward = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host }, agent: false }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers)
      answer.pipe(res)
    })
    onward.on('error', (error) => {
      res.writeHead(502, { 'Content-Type': 'text/plain' })
      res.end(String(error))
    })
    onward.end(Buffer.concat(chunks))
  })
})
await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve))
const PROXY = `http://127.0.0.1:${proxy.address().port}`
const closeProxy = () => {
  for (const release of held.splice(0)) release()
  proxy.closeAllConnections?.()
  proxy.close()
}

const t = await openEditor({ name: 'unsaved-changes', serverUrl: `${PROXY}/api/documents/save` })
t.atExit(closeProxy)
t.atExit(async () => {
  await acceptSaves()
  await removeOwnDocument()
})
const { evaluate, click, clickAt, type, check, byText } = t

// ---------------------------------------------------------------------------------------------
// A second CDP session on the tab, to see the "leave site?" question; the harness answers it.
// ---------------------------------------------------------------------------------------------
const questions = []
const { webSocketDebuggerUrl } = JSON.parse((await request('GET', `${CDP}/json/version`)).body)
const ws = new WebSocket(webSocketDebuggerUrl)
await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
let nextId = 0
const pending = new Map()
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return }
  if (msg.method === 'Page.javascriptDialogOpening') questions.push(msg.params.type)
})
const watch = (method, params = {}, sessionId) => new Promise((resolve) => {
  nextId += 1
  pending.set(nextId, resolve)
  ws.send(JSON.stringify({ id: nextId, method, params, ...(sessionId ? { sessionId } : {}) }))
})
const watchSession = (await watch('Target.attachToTarget', { targetId: t.targetId, flatten: true })).result.sessionId
await watch('Page.enable', {}, watchSession)
t.atExit(() => { try { ws.close() } catch {} })

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `document.querySelector('[data-testid="document-status"]')`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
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

// The editor's options hold the autosave interval; nothing in the interface sets it.
const shortenAutosave = () => evaluate(`(() => {
  let el = document.querySelector('.ProseMirror')
  while (el && !el.__vueParentComponent) el = el.parentElement
  let inst = el?.__vueParentComponent
  while (inst) {
    const options = inst.provides?.options
    if (options?.value?.document?.autoSave) {
      options.value.document.autoSave.enabled = true
      options.value.document.autoSave.interval = ${INTERVAL_MS}
      return true
    }
    inst = inst.parent
  }
  return false
})()`)

// Every message the editor shows, in order, as it appears: read, never changed.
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
// The first message after `from` that is not the "Saving..." one, or '' when none came in time.
const messageAfter = async (from, { tries = 40 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    const text = await evaluate(`window.__pdocMessages.slice(${from}).find((m) => m && !/saving/i.test(m)) || ''`)
    if (text) return text
    await sleep(300)
  }
  return ''
}
const refused = (text) => /fail|error|HTTP 5/i.test(text) && !/successfully/i.test(text)

// What the server holds for the test's document, read from it directly, not through the proxy.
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
// A click at the right end of the last line of text, which puts the caret there.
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
// Words typed on a line of their own after the last text.
const typeAfterLastText = async (words) => {
  await clickEndOfText()
  await t.key('Enter')
  await type(words)
  await sleep(300)
}
// Ctrl+S as the keyboard sends it, with the key's codes.
const pressCtrlS = async () => {
  const keyEvent = { modifiers: 2, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 }
  await t.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...keyEvent }, t.sessionId)
  await t.call('Input.dispatchKeyEvent', { type: 'keyUp', ...keyEvent }, t.sessionId)
}
// The Open dialog, and the test's document in it.
const openOwnDocument = async () => {
  await openStatusPopup()
  await click('Open Document...', button('Open Document...'))
  check('the stored document is listed', await until(rowButton(DOC), { tries: 30 }))
  await click(`the row of ${DOC}`, rowButton(DOC))
  await sleep(900)
}
// A reload of the page, and whether the browser asked first.
const reloadAsks = async () => {
  const before = questions.length
  await t.reload()
  await sleep(500)
  return questions.slice(before).includes('beforeunload')
}
await watchMessages()

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a page with nothing typed asks nothing when it is reloaded')

// A click in the page, so the browser may ask: it asks only on a page that has been used.
await click('the empty page', `document.querySelector('.ProseMirror p')`)
await sleep(1500)
check('reloading asks nothing', !(await reloadAsks()), JSON.stringify(questions))
await watchMessages()

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: a save the server refuses keeps the change, and autosave tries again')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type(S1)
await openStatusPopup()
const nameSpot = await t.centreOf(FILE_NAME)
await clickAt(nameSpot.x, nameSpot.y, { clickCount: 3 })
await type(DOC)
await sleep(300)
let from = await messageCount()
await click('Save', button('Save'))
const savedB = await messageAfter(from)
check('the first save reached the server', savedB.includes(DOC) && !refused(savedB), savedB)
await clickAt(1500, 600)
await sleep(600)
// Shortened only now, so no autosave runs before the first save has named the document.
check(`the autosave interval is shortened to ${INTERVAL_MS / 1000} s`, await shortenAutosave())

await refuseSaves()
from = await messageCount()
await typeAfterLastText(S2)
const refusedB = await messageAfter(from)
check('autosave tried, and the server refused it', refused(refusedB), refusedB)
check('the server does not hold the change', !(await stored()).includes(S2))
check('the status button says Unsaved', isUnsaved(await status()), JSON.stringify(await status()))

await acceptSaves()
const retried = await untilTrue(async () => (await stored()).includes(S2), { tries: 20, every: 500 })
check('with no new change, autosave tried again and the server now holds the change', retried, await stored())
check('the status button says Saved at', await untilTrue(async () => isSaved(await status())), JSON.stringify(await status()))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: a change made while a save is under way stays unsaved, and autosave writes it')

await clickEndOfText()
holdNextSave = true
from = await messageCount()
await pressCtrlS()
check('the save is under way, held on its way to the server', await untilTrue(async () => held.length === 1, { tries: 30, every: 200 }))
await t.key('Enter')
await type(S3)
await sleep(300)
held.shift()?.()
const savedC = await messageAfter(from)
check('the save then reached the server', savedC.includes(DOC) && !refused(savedC), savedC)
const afterC = await stored()
check('it holds what was there when the save began, without the change', afterC.includes(S2) && !afterC.includes(S3), afterC)
await sleep(300)
check('the status button says Unsaved', isUnsaved(await status()), JSON.stringify(await status()))
const writtenC = await untilTrue(async () => (await stored()).includes(S3), { tries: 30, every: 500 })
check('the next autosave writes the change', writtenC, await stored())
check('the status button then says Saved at', await untilTrue(async () => isSaved(await status())), JSON.stringify(await status()))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: after a refused autosave, opening another document and New Document ask first')

await refuseSaves()
from = await messageCount()
await typeAfterLastText(S4)
const refusedD = await messageAfter(from)
check('autosave tried, and the server refused it', refused(refusedD), refusedD)
await openOwnDocument()
const askedD = await until(dialogButton(REPLACE, 'Cancel'), { tries: 10 })
check('opening asks first', askedD)
if (askedD) {
  await click('Cancel', dialogButton(REPLACE, 'Cancel'))
  await sleep(600)
  if (await until(rowButton(DOC), { tries: 2 })) await t.key('Escape')
  await sleep(600)
  check('Cancel keeps the unsaved change on the page', (await documentText()).includes(S4), JSON.stringify(await documentText()))
  await openStatusPopup()
  await click('New Document', button('New Document'))
  const askedNew = await until(dialogButton('Create New Document?', 'Cancel'), { tries: 10 })
  check('New Document asks first', askedNew)
  if (askedNew) await click('Cancel', dialogButton('Create New Document?', 'Cancel'))
  await sleep(600)
  check('Cancel keeps the unsaved change on the page', (await documentText()).includes(S4), JSON.stringify(await documentText()))
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: after a refused autosave, reloading the page asks first')

from = await messageCount()
await typeAfterLastText(S5)
const refusedE = await messageAfter(from)
check('autosave tried, and the server refused it', refused(refusedE), refusedE)
check('reloading asks first', await reloadAsks(), JSON.stringify(questions))
await watchMessages()

// ---------------------------------------------------------------------------------------------
console.log('\nCase F: with every change saved, reloading asks nothing')

await acceptSaves()
await openOwnDocument()
if (await until(dialogButton(REPLACE, 'Open Document'), { tries: 4 })) await click('the confirmation', dialogButton(REPLACE, 'Open Document'))
check('the stored document opened', await until(`(document.querySelector('.ProseMirror')?.textContent || '').includes(${JSON.stringify(S1)})`))
await typeAfterLastText(S6)
await clickEndOfText()
from = await messageCount()
await pressCtrlS()
const savedF = await messageAfter(from)
check('Ctrl+S reached the server', savedF.includes(DOC) && !refused(savedF), savedF)
check('the server holds the change', (await stored()).includes(S6))
check('the status button says Saved at', await untilTrue(async () => isSaved(await status())), JSON.stringify(await status()))
check('reloading asks nothing', !(await reloadAsks()), JSON.stringify(questions))
await watchMessages()

// ---------------------------------------------------------------------------------------------
console.log('\nCase G: a new blank document holds nothing to lose, so opening another asks nothing')

await openStatusPopup()
await click('New Document', button('New Document'))
check('New Document asks first', await until(dialogButton('Create New Document?', 'New Document'), { tries: 10 }))
await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
await sleep(1500)
check('the page is blank', (await documentText()) === '', JSON.stringify(await documentText()))
await openOwnDocument()
const askedG = await until(dialogButton(REPLACE, 'Open Document'), { tries: 4 })
check('opening asks nothing', !askedG)
if (askedG) await click('the confirmation', dialogButton(REPLACE, 'Open Document'))
check('the stored document opened', await until(`(document.querySelector('.ProseMirror')?.textContent || '').includes(${JSON.stringify(S6)})`))

await t.done('a refused save is tried again, a change made during a save stays unsaved until autosave writes it, and opening, New Document and leaving ask first while changes are unsaved.')
