/**
 * A cross-reference is still a cross-reference after the document is saved and opened again.
 *
 * The server stores a document as HTML, and opening it parses that HTML back. A reference is written
 * out as `<a data-type="cross-reference" href="#reference-...">`, and the Link mark's rule, `a[href]`,
 * matches that anchor too. While both rules had the same priority the mark won: the reference came
 * back as its own words wearing a link. It looked the same on the page, but it had lost its wiring and
 * never renumbered again (fix `e809002`, which gave the reference's rule priority 100).
 *
 * So this does what the writer does, with the mouse and the keyboard only: types a chapter heading
 * and a sentence, inserts a reference to the heading through Insert > Cross-reference, saves the
 * document to the server, starts a New Document, opens the saved one through the Open dialog, and
 * then turns an earlier paragraph into a chapter. The reference has to come back as a reference and
 * take the heading's new number.
 *
 * The document is saved to the test's own storage server, the private stack's, under a name of its
 * own. That name is removed before the run and again on every way out, and no other document is
 * opened or touched.
 *
 * Endpoints come from CDP_URL, EDITOR_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-cross-reference-round-trip'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({
  name: 'cross-reference-round-trip',
  defaultProfiles: true,
  serverUrl: `${STORAGE}/api/documents/save`,
})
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
const profileCard = (name) =>
  `[...document.querySelectorAll('.pdoc-heading-container .card')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().startsWith(${JSON.stringify(name)}))`
const block = (text) =>
  `[...document.querySelectorAll('.pdoc-page-content p, .pdoc-page-content h1')]` +
  `.find((el) => (el.textContent || '').includes(${JSON.stringify(text)}))`
const option = (text) =>
  `[...document.querySelectorAll('[class*="select-option"]')]` +
  `.filter((el) => el.offsetParent).find((el) => (el.textContent || '').includes(${JSON.stringify(text)}))`
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
// A button of the dialog with this header: the Open dialog's rows say "Open Document" too.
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
// The messages on screen, read and never removed: they are the app's own elements, and taking them out
// of the page under Vue made it throw when it next updated them.
const messages = () => evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean)`)
// The first message that was not on screen before, and is not the one that says the save is under way.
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
// The caret at the end of a block's words: a click just past its last character.
const clickEndOf = async (label, text) => {
  await click(label, block(text))
  const spot = await evaluate(`(() => {
    const el = ${block(text)}
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null)
    let node, last = null
    while ((node = walk.nextNode())) if (node.textContent.length) last = node
    const range = document.createRange()
    range.selectNodeContents(last)
    const r = [...range.getClientRects()].filter((c) => c.width > 0).pop()
    return { x: Math.round(r.right + 2), y: Math.round(r.top + r.height / 2) }
  })()`)
  await clickAt(spot.x, spot.y)
}

// What the page shows, and what the editor holds: a reference has to be a node of its own, not text
// wearing a link. Read, never written.
const state = () => evaluate(`(() => {
  const headings = [...document.querySelectorAll('.pdoc-page-content h1')].map((h) => ({
    number: h.querySelector('.pdoc-heading-number')?.textContent.trim() ?? '',
    text: [...h.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(),
    id: h.getAttribute('data-reference-id'),
  }))
  const anchors = [...document.querySelectorAll('.pdoc-page-content a[data-type="cross-reference"]')].map((a) => ({
    text: a.textContent.trim(),
    targetId: a.getAttribute('data-target-id'),
    missing: a.getAttribute('data-missing'),
  }))
  const nodes = []
  const linked = []
  window.__ed?.state.doc.descendants((n) => {
    if (n.type.name === 'crossReference') nodes.push(n.attrs.targetId)
    const link = n.isText && n.marks.find((m) => m.type.name === 'link')
    if (link) linked.push({ text: n.text, href: link.attrs.href })
  })
  const sentence = [...document.querySelectorAll('.pdoc-page-content p')].find((p) => (p.textContent || '').includes('Lihat'))
  return { headings, anchors, nodes, linked, sentence: (sentence?.textContent || '').trim() }
})()`)
const heading = (s, text) => s.headings.find((h) => h.text.includes(text))

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a reference inserted by hand points at the chapter and wears its number')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Pendahuluan')
await key('Enter')
await type('Metodologi Penelitian')
await key('Enter')
await type('Lihat ')
await sleep(1000)

await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(500)
await click('the paragraph to be the chapter', block('Metodologi Penelitian'))
await click('the Title 1 profile card', profileCard('Title 1 (H1)'))
await sleep(1500)

await clickEndOf('the sentence that will hold the reference', 'Lihat')
await click('the Insert tab of the ribbon', ribbonTab('Insert'))
await sleep(600)
await click('the Cross-reference button', ribbonButton('Cross-reference'))
check('the Cross-reference dialog opened', await until(`document.querySelector('.pdoc-cross-reference-form')?.offsetParent`))
await click('the target dropdown', `document.querySelector('.pdoc-cross-reference-form input')`)
check('the chapter is offered as a target', await until(option('Metodologi')))
await click('the chapter in the target list', option('Metodologi'))
await sleep(500)
await click('the Insert Reference button', ribbonButton('Insert Reference'))
await sleep(1500)

const a = await state()
const chapterA = heading(a, 'Metodologi')
console.log(`          ${JSON.stringify(a)}`)
check('the chapter wears a number', !!chapterA?.number, JSON.stringify(a.headings))
check('the sentence holds one reference, a node of its own', a.anchors.length === 1 && a.nodes.length === 1,
  `${a.anchors.length} anchor(s), ${a.nodes.length} node(s)`)
check('it points at the chapter', !!chapterA?.id && a.anchors[0]?.targetId === chapterA.id,
  `${a.anchors[0]?.targetId} against ${chapterA?.id}`)
check('it shows the chapter\'s number', a.anchors[0]?.text === chapterA?.number,
  `${JSON.stringify(a.anchors[0]?.text)} against ${JSON.stringify(chapterA?.number)}`)
check('it sits after the words typed before it', a.sentence.startsWith('Lihat ') && a.sentence.endsWith(a.anchors[0]?.text || '-'),
  JSON.stringify(a.sentence))
await t.shoot('cross-reference-round-trip-inserted.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the save stores the reference as an anchor the Link mark\'s rule also matches')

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

const stored = await request('GET', `${STORAGE}/api/documents/load?id=${DOC}`)
const html = stored.status === 200 ? JSON.parse(stored.body).document?.html || '' : ''
const storedAnchor = html.match(/<a\b[^>]*data-type="cross-reference"[^>]*>/)?.[0] || ''
check('the stored HTML carries the reference as an anchor', !!storedAnchor, storedAnchor || `${html.length} bytes, no anchor`)
// This is what makes the round trip a test of the fix: without an href the Link mark would not compete.
check('and that anchor has an href', /\bhref="#reference-/.test(storedAnchor), storedAnchor)

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: New Document, then the saved one opened again through the Open dialog')

await openStatusPopup()
await click('New Document', button('New Document'))
await sleep(600)
await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
await sleep(1500)
const empty = await state()
check('the page is empty before the document is opened again', empty.anchors.length === 0 && empty.headings.length === 0 && empty.nodes.length === 0,
  JSON.stringify(empty))

await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
// Asked only while there are changes nobody saved.
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
await until(`[...document.querySelectorAll('.pdoc-page-content h1')].length > 0`)
await t.waitForLayout()

const c = await state()
const chapterC = heading(c, 'Metodologi')
console.log(`          ${JSON.stringify(c)}`)
check('the chapter came back with its number', chapterC?.number === chapterA?.number,
  `${JSON.stringify(chapterC?.number)} against ${JSON.stringify(chapterA?.number)}`)
check('the reference came back as a reference node', c.anchors.length === 1 && c.nodes.length === 1,
  `${c.anchors.length} anchor(s), ${c.nodes.length} node(s)`)
check('not as words wearing a link', c.linked.length === 0, JSON.stringify(c.linked))
check('it still points at the chapter', !!chapterC?.id && c.anchors[0]?.targetId === chapterC.id && c.anchors[0]?.missing === 'false',
  JSON.stringify({ anchor: c.anchors[0], chapter: chapterC?.id }))
await t.shoot('cross-reference-round-trip-reopened.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: a chapter added before it renumbers the reference that came back')

await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(500)
await click('the first paragraph', block('Pendahuluan'))
await click('the Title 1 profile card', profileCard('Title 1 (H1)'))
await sleep(2500)

const d = await state()
const first = heading(d, 'Pendahuluan')
const chapterD = heading(d, 'Metodologi')
console.log(`          ${JSON.stringify(d)}`)
check('there are two chapters, each with its number', d.headings.length === 2 && !!first?.number && !!chapterD?.number,
  JSON.stringify(d.headings))
check('the referenced chapter took the next number', !!chapterD?.number && chapterD.number !== chapterA?.number,
  `${JSON.stringify(chapterA?.number)} then ${JSON.stringify(chapterD?.number)}`)
check('the reference followed it', d.anchors[0]?.text === chapterD?.number,
  `${JSON.stringify(d.anchors[0]?.text)} against ${JSON.stringify(chapterD?.number)}`)
await t.shoot('cross-reference-round-trip-renumbered.png')

await t.done('a cross-reference saved to the server and opened again is still a reference, and still renumbers.')
