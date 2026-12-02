/**
 * Footnotes inserted from the Insert tab are numbered in reading order, keep their text, renumber when
 * one is added in front or one is taken out, and survive a save to the server and an open.
 *
 * No test inserted a footnote before. This does what the writer does, with the mouse and the keyboard
 * only:
 *
 * - two sentences typed into an empty document;
 * - Insert > Footnote with the caret at the end of the second sentence, and the footnote's text typed
 *   into the entry the list at the end of the document gains for it;
 * - a second footnote inserted the same way at the end of the first sentence, in front of the one
 *   already there, and its text typed;
 * - the numbers on the page and in the list checked for reading order, and each reference's hover
 *   text checked against its footnote;
 * - saved through the save popup to the test's own storage server, New Document, opened again through
 *   the Open dialog;
 * - the first reference taken out with Backspace, and its footnote checked gone with it.
 *
 * The test saves under a name of its own, removed before the run and on every way out, and opens no
 * other document.
 *
 * Endpoints come from CDP_URL, EDITOR_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-footnotes'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({ name: 'footnotes', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocument)
const { evaluate, click, clickAt, type, key, check, byText } = t

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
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
// A sentence of the document, outside the footnote list.
const sentence = (text) =>
  `[...document.querySelectorAll('.pdoc-page-content p')].find((p) => !p.closest('ol.pdoc-node-footnotes') && (p.textContent || '').includes(${JSON.stringify(text)}))`
// The paragraph of the n-th entry of the footnote list.
const entry = (n) => `document.querySelectorAll('.pdoc-page-content ol.pdoc-node-footnotes > li')[${n}]?.querySelector('p')`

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
const openStatusPopup = async () => {
  await click('the save status button', STATUS)
  await until(button('Open Document...'))
}
// The caret just past the last character of a block's own words.
const clickEndOf = async (label, expression) => {
  await click(label, expression)
  const spot = await evaluate(`(() => {
    const el = ${expression}
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest('sup') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT })
    let node, last = null
    while ((node = walk.nextNode())) if (node.textContent.length) last = node
    const range = document.createRange()
    range.selectNodeContents(last)
    const r = [...range.getClientRects()].filter((c) => c.width > 0).pop()
    return { x: Math.round(r.right + 1), y: Math.round(r.top + r.height / 2) }
  })()`)
  await clickAt(spot.x, spot.y)
}
// The caret just after a footnote reference: a click on its right edge.
const clickAfterReference = async (label, n) => {
  const spot = await evaluate(`(() => {
    const a = document.querySelectorAll('.pdoc-page-content a.pdoc-node-footnote-ref')[${n}]
    a.scrollIntoView({ block: 'center', behavior: 'instant' })
    const r = a.getBoundingClientRect()
    return { x: Math.round(r.right + 1), y: Math.round(r.top + r.height / 2) }
  })()`)
  await clickAt(spot.x, spot.y)
}

// The references in the order they are read, and the footnote list. Read, never written.
const state = () => evaluate(`(() => {
  const refs = [...document.querySelectorAll('.pdoc-page-content a.pdoc-node-footnote-ref')].map((a) => ({
    shown: a.textContent.trim(),
    id: a.getAttribute('data-fn-id'),
    title: a.getAttribute('title') || '',
    in: (a.closest('p')?.textContent || '').replace(/\\[\\d+\\]/g, '').trim(),
  }))
  const list = document.querySelector('.pdoc-page-content ol.pdoc-node-footnotes')
  const notes = list ? [...list.querySelectorAll(':scope > li')].map((li) => ({ id: li.getAttribute('data-fn-id'), text: li.textContent.trim() })) : null
  return { refs, notes }
})()`)
const show = (s) => JSON.stringify(s)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a footnote at the end of the second sentence, its text typed in the list')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Kalimat pertama.')
await key('Enter')
await type('Kalimat kedua.')
await sleep(600)
await click('the Insert tab of the ribbon', ribbonTab('Insert'))
await sleep(500)
await clickEndOf('the end of the second sentence', sentence('Kalimat kedua.'))
await click('the Footnote button', ribbonButton('Footnote'))
await until(entry(0))
await sleep(500)
await click('the new footnote', entry(0))
await type('Catatan kedua.')
await sleep(800)

const a = await state()
console.log(`          ${show(a)}`)
check('the second sentence carries reference [1]', a.refs.length === 1 && a.refs[0].shown === '[1]' && a.refs[0].in === 'Kalimat kedua.', show(a.refs))
check('the list at the end holds its text', a.notes?.length === 1 && a.notes[0].text === 'Catatan kedua.' && a.notes[0].id === a.refs[0].id, show(a.notes))
check('the reference shows that text when hovered', a.refs[0]?.title === 'Catatan kedua.', show(a.refs[0]))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: a footnote inserted in front of it takes number 1, and the other moves to 2')

await clickEndOf('the end of the first sentence', sentence('Kalimat pertama.'))
await click('the Footnote button', ribbonButton('Footnote'))
await until(entry(1))
await sleep(500)
await click('the new footnote, first in the list', entry(0))
await type('Catatan pertama.')
await sleep(800)

const b = await state()
console.log(`          ${show(b)}`)
check('the references are numbered in reading order',
  b.refs.length === 2 && b.refs[0].shown === '[1]' && b.refs[0].in === 'Kalimat pertama.' && b.refs[1].shown === '[2]' && b.refs[1].in === 'Kalimat kedua.',
  show(b.refs))
check('the list follows the same order, each entry its own reference\'s',
  b.notes?.length === 2 && b.notes[0].id === b.refs[0].id && b.notes[0].text === 'Catatan pertama.' && b.notes[1].id === b.refs[1].id && b.notes[1].text === 'Catatan kedua.',
  show(b.notes))
check('each reference shows its own footnote when hovered', b.refs[0]?.title === 'Catatan pertama.' && b.refs[1]?.title === 'Catatan kedua.', show(b.refs))
await t.shoot('footnotes-two.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: saved to the server and opened again, the footnotes are as they were')

await openStatusPopup()
const nameSpot = await t.centreOf(FILE_NAME)
await clickAt(nameSpot.x, nameSpot.y, { clickCount: 3 })
await type(DOC)
await sleep(300)
const beforeSave = await messages()
await click('Save', button('Save'))
const saved = await newMessage(beforeSave)
check('the save reached the test\'s own server', saved.includes(DOC), saved)
await clickAt(1500, 600)
await sleep(600)

await openStatusPopup()
await click('New Document', button('New Document'))
await sleep(600)
await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
await sleep(1500)
const empty = await state()
check('the page holds no footnote before the document is opened again', empty.refs.length === 0 && !empty.notes?.length, show(empty))

await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
await until(`document.querySelector('.pdoc-page-content a.pdoc-node-footnote-ref')`)
await t.waitForLayout()

const c = await state()
console.log(`          ${show(c)}`)
check('both references came back, in order', c.refs.length === 2 && c.refs[0].shown === '[1]' && c.refs[0].in === 'Kalimat pertama.' && c.refs[1].shown === '[2]' && c.refs[1].in === 'Kalimat kedua.', show(c.refs))
check('and the list with their texts, in the same order',
  c.notes?.length === 2 && c.notes[0].text === 'Catatan pertama.' && c.notes[1].text === 'Catatan kedua.' && c.notes[0].id === c.refs[0].id && c.notes[1].id === c.refs[1].id,
  show(c.notes))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: taking out the first reference takes its footnote with it and renumbers the other')

await clickAfterReference('just after reference [1]', 0)
await key('Backspace')
await sleep(1000)
const d = await state()
console.log(`          ${show(d)}`)
check('one reference is left, in the second sentence, numbered 1', d.refs.length === 1 && d.refs[0].shown === '[1]' && d.refs[0].in === 'Kalimat kedua.', show(d.refs))
check('the first sentence kept its words', await evaluate(`!!(${sentence('Kalimat pertama.')})`))
check('the list holds only the second sentence\'s footnote', d.notes?.length === 1 && d.notes[0].text === 'Catatan kedua.' && d.notes[0].id === d.refs[0]?.id, show(d.notes))
await t.shoot('footnotes-one-left.png')

await t.done('footnotes are numbered in reading order, renumber, keep their text and survive a save and an open.')
