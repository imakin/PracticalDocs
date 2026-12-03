/**
 * The save status button says "Unsaved" from the first change after a save until the next save.
 *
 * The button shows "Saved at ..." or "Unsaved", and then the front of the checksum of the document's
 * `document.html`. It used to say "Unsaved" only before the first save: its words followed the time
 * of the last save, and nothing took that away when the document changed, so after one save it said
 * "Saved at ..." whatever happened next. A writer had no hint that their changes were not written,
 * for the five minutes until autosave wrote them. The checksum digits are not part of this: after an
 * edit they still show the file on disk, until the next save shows the new file's.
 *
 * Driven by the mouse and the keyboard, against the test's own storage server:
 *
 * - a new document says Unsaved;
 * - a sentence typed and saved with the save popup's File Name and Save: Saved at, and digits;
 * - one more sentence typed: Unsaved, with the same digits, and still Unsaved a few seconds later;
 *   the popup's "Saved at:" row still gives the time of that save;
 * - Ctrl+S: Saved at again, with the new file's digits;
 * - Page > Orientation > Landscape, a page setting alone: Unsaved; the popup's Save: Saved at;
 * - a sentence typed, then the document opened again with Open Document... and its row: the
 *   document as it was saved says Saved at, and still does once its layout has settled.
 *
 * The test saves under a name of its own, removed before the run and on every way out, and opens no
 * other document. The autosave interval is left at the editor's five minutes, longer than the run.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-save-status-unsaved'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({ name: 'save-status-unsaved', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocument)
const { evaluate, click, clickAt, type, check, byText } = t

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const menuEntry = (text) =>
  `[...document.querySelectorAll('[class*="dropdown__item"]')].filter((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})[0]`
const STATUS = `document.querySelector('[data-testid="document-status"]')`
const POPUP = `[...document.querySelectorAll('.pdoc-document-status-container')].find((el) => el.offsetParent)`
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

const until = async (expression, { tries = 40, every = 300 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const messages = () => evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean)`)
const newMessage = async (before) => {
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    const text = (await messages()).find((m) => !before.includes(m) && !/saving/i.test(m))
    if (text) return text
  }
  return ''
}

// What the status button shows: its words, and the digits of the checksum after them.
const status = () => evaluate(`(() => {
  const b = ${STATUS}
  const c = b?.querySelector('[data-testid="document-checksum"]')
  const digits = c && c.offsetParent ? c.textContent.trim() : null
  const all = (b?.textContent || '').replace(/\\s+/g, ' ').trim()
  return { words: digits && all.endsWith(digits) ? all.slice(0, -digits.length).trim() : all, digits }
})()`)
// Waits for the status to pass `test`, and returns what it shows then, or at the end of the wait.
const statusUntil = async (test) => {
  let now = await status()
  for (let i = 0; i < 30 && !test(now); i += 1) {
    await sleep(300)
    now = await status()
  }
  return now
}
const isUnsaved = (s) => s.words === 'Unsaved'
const isSaved = (s) => /^Saved at \S/.test(s.words)
const isDigits = (text) => typeof text === 'string' && /^[0-9a-f]{8}$/.test(text)
const show = (s) => JSON.stringify(s)

const openStatusPopup = async () => {
  await click('the save status button', STATUS)
  await until(`(${POPUP}) && (${button('Open Document...')})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)
  await sleep(300)
}
const closeStatusPopup = async () => {
  await clickAt(1500, 600)
  await sleep(600)
}
// The popup's "Saved at:" row, as drawn.
const savedRow = () => evaluate(`(() => {
  const box = ${POPUP}
  return box ? box.children[1]?.textContent.replace(/\\s+/g, ' ').trim() ?? null : null
})()`)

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
  await sleep(500)
}
// Ctrl+S as the keyboard sends it, with the key's codes, as the other tests that save by it do.
const pressCtrlS = async () => {
  const keyEvent = { modifiers: 2, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 }
  await t.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...keyEvent }, t.sessionId)
  await t.call('Input.dispatchKeyEvent', { type: 'keyUp', ...keyEvent }, t.sessionId)
}
const documentText = () => evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a new document says Unsaved')

const a = await status()
check('the status button says Unsaved', isUnsaved(a), show(a))
check('with no digits, as there is no file', a.digits === null, show(a))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the first save says Saved at')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Kalimat pertama, lalu disimpan.')
await openStatusPopup()
const nameSpot = await t.centreOf(FILE_NAME)
await clickAt(nameSpot.x, nameSpot.y, { clickCount: 3 })
await type(DOC)
await sleep(300)
const beforeB = await messages()
await click('Save', button('Save'))
const savedB = await newMessage(beforeB)
check('the save reached the test\'s own server', savedB.includes(DOC), savedB)
await closeStatusPopup()
const b = await statusUntil((s) => isSaved(s) && s.digits !== null)
check('the status button says Saved at', isSaved(b), show(b))
check('with the digits of the saved file', isDigits(b.digits), show(b))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: an edit after the save says Unsaved, until the next save')

await typeAfterLastText('Kalimat kedua, belum disimpan.')
const c1 = await statusUntil(isUnsaved)
check('the status button says Unsaved after the edit', isUnsaved(c1), show(c1))
check('the digits are still the saved file\'s', c1.digits === b.digits, `${c1.digits} against ${b.digits}`)
// Long enough for the time after "Saved at" to be drawn again, which would bring the words back.
await sleep(4000)
const c2 = await status()
check('a few seconds later it still says Unsaved', isUnsaved(c2), show(c2))
check('and the digits are still the saved file\'s', c2.digits === b.digits, `${c2.digits} against ${b.digits}`)
await openStatusPopup()
const row = await savedRow()
check('the popup\'s "Saved at:" row still gives the time of the last save', /^Saved at: \S/.test(row ?? '') && !/unsaved/i.test(row ?? ''), JSON.stringify(row))
await closeStatusPopup()

// Back in the text, as a writer is when they press Ctrl+S.
await clickEndOfText()
const beforeC = await messages()
await pressCtrlS()
const savedC = await newMessage(beforeC)
check('Ctrl+S saved to the test\'s own server', savedC.includes(DOC), savedC)
const c3 = await statusUntil((s) => isSaved(s) && s.digits !== b.digits)
check('after Ctrl+S the status button says Saved at', isSaved(c3), show(c3))
check('with the new file\'s digits', isDigits(c3.digits) && c3.digits !== b.digits, `${c3.digits} after ${b.digits}`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: a page setting alone says Unsaved, until the next save')

await click('the Page tab of the ribbon', ribbonTab('Page'))
await sleep(400)
await click('Orientation', ribbonButton('Orientation'))
check('the Orientation menu opens', await until(menuEntry('Landscape'), { tries: 20 }))
await click('Landscape', menuEntry('Landscape'))
const d1 = await statusUntil(isUnsaved)
check('after Landscape the status button says Unsaved', isUnsaved(d1), show(d1))
check('the digits are still the saved file\'s', d1.digits === c3.digits, `${d1.digits} against ${c3.digits}`)
await openStatusPopup()
const beforeD = await messages()
await click('Save', button('Save'))
const savedD = await newMessage(beforeD)
check('the popup\'s Save saved to the test\'s own server', savedD.includes(DOC), savedD)
await closeStatusPopup()
const d2 = await statusUntil(isSaved)
check('after the save the status button says Saved at', isSaved(d2), show(d2))
check('with digits', isDigits(d2.digits), show(d2))

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: opening the saved document says Saved at, though there were changes')

await typeAfterLastText('Kalimat ketiga, tidak akan disimpan.')
const e1 = await statusUntil(isUnsaved)
check('the edit says Unsaved', isUnsaved(e1), show(e1))
await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
// Asked only while there are changes nobody saved, as there are.
check('opening asks first, as there are changes', await until(dialogButton('Replace the current document?', 'Open Document'), { tries: 10 }))
await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
check('the saved document opened, without the unsaved sentence',
  await until(`(() => { const text = document.querySelector('.ProseMirror')?.textContent || ''; return text.includes('Kalimat kedua') && !text.includes('Kalimat ketiga') })()`),
  JSON.stringify(await documentText()))
const e2 = await statusUntil(isSaved)
check('the opened document says Saved at', isSaved(e2), show(e2))
check('with the digits of its file', e2.digits === d2.digits, `${e2.digits} against ${d2.digits}`)
await t.waitForLayout()
const e3 = await status()
check('and still does once its layout has settled', isSaved(e3), show(e3))

await t.done('the save status button says Unsaved from the first change after a save until the next save, and keeps its digits.')
