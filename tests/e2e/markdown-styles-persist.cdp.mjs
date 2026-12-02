/**
 * Markdown styling is kept when the document is saved, and applied when it is opened.
 *
 * The Markdown Styles dialog changed the page and lost the change on the next save: the settings were
 * in the editor's snapshot, but the save never sent them, the storage server never wrote them - its
 * `settings.json` held page settings and profiles and nothing else - and the Open dialog never read
 * them back. Three places, none of them talking to the next.
 *
 * An earlier version of this test pressed no Save: it built the save request itself, with the styling
 * copied out of the snapshot, so the first of those three faults could never turn it red; and its
 * markdown blocks came from `setContent`. This one does it all the way the writer does, with the mouse
 * and the keyboard:
 *
 * - a sentence typed, made a Markdown Block with its ribbon button, and its source replaced by typing
 *   a heading, a paragraph and a two-item list;
 * - in the Markdown Styles dialog, Heading 1 given a font size and Normal Paragraph a first-line indent,
 *   each checked on the page, the indent also checked not to reach the list's text;
 * - saved with the save popup's Save to the test's own storage server, under its own name, and the
 *   stored settings read back from the server;
 * - the page reloaded, so nothing of this session's styling is left on it, and the document opened
 *   again through the Open dialog: the styling has to come back with it.
 *
 * The test saves under a name of its own, removed before the run and on every way out, and opens no
 * other document.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-markdown-styles-persist'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)
const SIZE = '21pt'
const SIZE_PX = 28 // 21pt
const INDENT = '2em'

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({ name: 'markdown-styles-persist', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocument)
const { evaluate, click, clickAt, type, key, ctrl, check, byText } = t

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
const styleSection = (name) => byText('.pdoc-markdown-styles-section', name)
// A field of the dialog's form, by its label.
const styleField = (label) => `(() => {
  const item = [...document.querySelectorAll('.pdoc-markdown-styles-form [class*="form__item"]')]
    .filter((el) => el.offsetParent)
    .find((el) => (el.querySelector('[class*="form__label"]')?.textContent || '').trim() === ${JSON.stringify(label)})
  return item?.querySelector('input') || null
})()`
const BLOCK = `document.querySelector('.pdoc-page-content .pdoc-node-markdown-block')`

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
// One setting of one section of the dialog, typed and committed with Enter as the writer does.
const setStyle = async (section, label, value) => {
  await click(`the ${section} section`, styleSection(section))
  await sleep(300)
  await click(`the ${label} field`, styleField(label))
  await ctrl('a', 'selectAll')
  await type(value)
  await key('Enter')
  await sleep(1000)
}
// What the rendered markdown looks like. Read, never written.
const look = () => evaluate(`(() => {
  const block = ${BLOCK}
  if (!block) return null
  const px = (el, prop) => (el ? Math.round(Number.parseFloat(getComputedStyle(el)[prop])) : null)
  const h1 = block.querySelector('h1')
  const plain = [...block.querySelectorAll('p')].find((p) => !p.closest('li') && p.offsetParent)
  const inList = block.querySelector('li p')
  return {
    heading: h1?.textContent.trim() ?? null, headingPx: px(h1, 'fontSize'),
    paragraph: plain?.textContent.trim() ?? null, paragraphIndent: px(plain, 'textIndent'),
    items: block.querySelectorAll('li').length, itemsAsParagraphs: block.querySelectorAll('li p').length, itemIndent: px(inList, 'textIndent'),
  }
})()`)
const show = (l) => JSON.stringify(l)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a markdown block made by hand, its heading styled in the dialog')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Judul Uji')
await sleep(400)
await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(400)
await click('the Markdown Block button', ribbonButton('Markdown Block'))
check('the sentence became a markdown block', await until(BLOCK, { tries: 20 }))
await click('the markdown block, to open its source', `document.querySelector('.pdoc-node-markdown-block .pdoc-markdown-rendered') || ${BLOCK}`)
check('its source opened', await until(`document.querySelector('.pdoc-node-markdown-block textarea')?.offsetParent`, { tries: 20 }))
await click('the source', `document.querySelector('.pdoc-node-markdown-block textarea')`)
await ctrl('a', 'selectAll')
// A spaced list: markdown renders each item's text as a paragraph inside it (`li > p`), which is
// where the writer saw the paragraph indent arrive.
await type('# Judul Uji\n\nParagraf biasa.\n\n- satu\n\n- dua')
await key('Escape')
await sleep(1200)
const before = await look()
console.log(`          ${show(before)}`)
check('it renders a heading, a paragraph and a list of two, each item\'s text a paragraph', before?.heading === 'Judul Uji' && before?.paragraph === 'Paragraf biasa.' && before?.items === 2 && before?.itemsAsParagraphs === 2, show(before))
check('the heading is not at the size about to be set', before?.headingPx !== SIZE_PX, `${before?.headingPx}px`)

await click('the Markdown Styles button', ribbonButton('Markdown Styles'))
check('the Markdown Styles dialog opened', await until(styleSection('Heading 1'), { tries: 20 }))
await setStyle('Heading 1', 'Font Size', SIZE)
const a = await look()
check(`the heading takes ${SIZE}`, a?.headingPx === SIZE_PX, `${before?.headingPx}px before, ${a?.headingPx}px after`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: a first-line indent for paragraphs does not reach into the list')

await setStyle('Normal Paragraph', 'First Line Indent', INDENT)
await click('Close', dialogButton('Markdown Styles', 'Close'))
await sleep(800)
const b = await look()
console.log(`          ${show(b)}`)
check('the paragraph is indented', b?.paragraphIndent > 0, `${b?.paragraphIndent}px`)
check('and the text of a bullet is not', b?.itemIndent === 0, `${b?.itemIndent}px`)
await t.shoot('markdown-styles-persist-styled.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: the save carries the styling to the server')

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
const styles = stored.status === 200 ? JSON.parse(stored.body).document?.markdownStyles : null
check('the server kept the heading size', styles?.h1?.fontSize === SIZE, JSON.stringify(styles?.h1 ?? null))
check('and the paragraph indent', styles?.paragraph?.textIndent === INDENT, JSON.stringify(styles?.paragraph ?? null))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: after a reload, the document opened again comes back styled')

// Reloaded, not just emptied: the styling of this session would otherwise still be on the page, and
// the document would open looking right whatever was saved.
await t.reload()
check('the reloaded page holds no markdown block', (await look()) === null)
await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
await until(`document.querySelector('.pdoc-page-content .pdoc-node-markdown-block h1')`)
await t.waitForLayout()
const d = await look()
console.log(`          ${show(d)}`)
check('the heading comes back at the size that was saved', d?.heading === 'Judul Uji' && d?.headingPx === SIZE_PX, `${d?.headingPx}px, ${SIZE_PX}px expected`)
check('the paragraph comes back indented', d?.paragraphIndent > 0 && d?.paragraphIndent === b?.paragraphIndent, `${d?.paragraphIndent}px, ${b?.paragraphIndent}px before`)
check('and the bullets still are not', d?.items === 2 && d?.itemIndent === 0, show(d))
await t.shoot('markdown-styles-persist-reopened.png')

await t.done('markdown styling set in its dialog is saved with the document and applied when it is opened.')
