/**
 * The page number settings must survive being saved and opened again.
 *
 * `validatePage` in `utils/document-file.js` is a whitelist, and `pageNumber` was not on it, so the
 * settings never reached the stored file in either direction: a document saved with numbering on
 * came back with numbering off, and the writer's numerals, position, template and start value were
 * gone. The per-section changes are not tested here - they live on the page break nodes and travel
 * with the content (`page-number-section` drives them).
 *
 * An earlier version wrote the settings into the page object, saved through `saveContent` with the
 * request caught on its way out, and fed that request's snapshot to `openDocumentFile`: neither the
 * Page Numbers panel, nor the stored file, nor the Open dialog took part. This one does what the writer
 * does, with the mouse and the keyboard:
 *
 * - a document of two sheets typed;
 * - in the Page Numbers panel: Show page numbers, Position top right, Chapter first page bottom centre,
 *   numerals i, ii, iii, Start at 3 and the template "- {number} -", each with its own control, and the
 *   numbers checked on both sheets;
 * - saved with the save popup's Save to the test's own storage server under its own name, and the
 *   stored page settings read back from the server;
 * - the page reloaded, which leaves no numbering (page settings are not kept in the browser), and the
 *   document opened again through the Open dialog: the numbers and the panel come back as they were.
 *
 * The test saves under a name of its own, removed before the run and on every way out, and opens no
 * other document.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-page-number-persistence'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)
const SETTINGS = {
  enabled: true,
  position: 'top-right',
  firstPagePosition: 'bottom-center',
  format: 'roman-lower',
  startAt: 3,
  template: '- {number} -',
}

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({ name: 'page-number-persistence', serverUrl: `${STORAGE}/api/documents/save` })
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
const PANEL = `document.querySelector('.pdoc-page-number-panel')`
// A field of the panel's document part, the one above "At this page break", by its label.
const docField = (label) => `(() => {
  const panel = ${PANEL}
  const field = panel && [...panel.querySelectorAll('.pdoc-page-number-field')].find((f) => f.querySelector('label')?.textContent.trim() === ${JSON.stringify(label)})
  return field?.querySelector('input') || null
})()`
const SHOW = `[...(${PANEL})?.querySelectorAll('label, .pdoc-checkbox') || []].filter((el) => el.offsetParent && (el.textContent || '').trim() === 'Show page numbers').sort((a, b) => a.textContent.length - b.textContent.length)[0]`
const option = (text) =>
  `[...document.querySelectorAll('[class*="select-option"]')].filter((el) => el.offsetParent).find((el) => (el.textContent || '').trim() === ${JSON.stringify(text)})`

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
const openPanel = async () => {
  await click('the Page tab of the ribbon', ribbonTab('Page'))
  await sleep(400)
  if (!(await evaluate(`!!(${PANEL})?.offsetParent`))) await click('the Page Numbers button', ribbonButton('Page Numbers'))
  return until(`(${PANEL})?.offsetParent`)
}
const closePanel = async () => {
  await clickAt(1560, 700)
  await sleep(500)
}
const choose = async (label, text) => {
  await click(`the ${label} select`, docField(label))
  await until(option(text), { tries: 20 })
  await click(`"${text}" in its list`, option(text))
  await sleep(400)
}
// A field typed over: everything in it selected and replaced, then left with Enter.
const fill = async (label, text) => {
  await click(`the ${label} field`, docField(label))
  await ctrl('a', 'selectAll')
  await type(text)
  await key('Enter')
  await sleep(400)
}

// The numbers on the sheets, each with where it sits. Read, never written.
const folios = () => evaluate(`(() => {
  const host = document.querySelector('.pdoc-page-content')
  const sheets = [...host.querySelectorAll(':scope > .pdoc-page-sheet')].map((s) => s.getBoundingClientRect())
  return [...host.querySelectorAll(':scope > .pdoc-page-number')].map((el) => {
    const r = el.getBoundingClientRect()
    const sheet = sheets.findIndex((s) => r.top >= s.top - 1 && r.bottom <= s.bottom + 1)
    return { sheet, text: el.textContent.trim(), align: el.style.textAlign, half: sheet < 0 ? null : (r.top - sheets[sheet].top < sheets[sheet].height / 2 ? 'top' : 'bottom') }
  })
})()`)
const show = (f) => JSON.stringify(f.map((x) => [x.sheet, x.text, x.align, x.half]))
// The first sheet is a chapter's first page; the second is not.
const EXPECTED = [[0, '- iii -', 'center', 'bottom'], [1, '- iv -', 'right', 'top']]
const asExpected = (f) => show(f) === JSON.stringify(EXPECTED)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: every page number setting set in the panel reaches the page')

const LONG = ' dengan isi yang cukup panjang untuk mengisi ruang halaman sehingga dokumen ini melewati batas lembar.'
await click('the empty page', `document.querySelector('.ProseMirror p')`)
for (let i = 1; i <= 26; i += 1) {
  await type(`Paragraf ${i}${LONG}`)
  if (i < 26) await key('Enter')
}
await t.waitForLayout()
check('the panel opens from the Page tab', await openPanel())
await click('Show page numbers', SHOW)
await choose('Position', 'Top right')
await choose('Chapter first page', 'Bottom centre')
await choose('Numerals', 'i, ii, iii')
await fill('Start at', '3')
await fill('Template', '- {number} -')
await closePanel()
await t.waitForLayout()
const a = await folios()
console.log(`          ${show(a)}`)
check('two sheets, numbered "- iii -" at the bottom centre of the first and "- iv -" at the top right of the second', asExpected(a), show(a))
await t.shoot('page-number-persistence-set.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the save carries them to the server')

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
const storedNumbers = stored.status === 200 ? JSON.parse(stored.body).document?.pageSettings?.pageNumber : null
const storedPart = storedNumbers && Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, storedNumbers[k]]))
check('the server holds every setting', JSON.stringify(storedPart) === JSON.stringify(SETTINGS), JSON.stringify(storedNumbers))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: after a reload, the document opened again is numbered as it was')

await t.reload()
check('the reloaded page draws no number', (await folios()).length === 0)
await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
await until(`document.querySelector('.pdoc-page-content > .pdoc-page-number')`)
await t.waitForLayout()
const c = await folios()
console.log(`          ${show(c)}`)
check('the numbers come back as they were saved', asExpected(c), show(c))
check('the panel opens again', await openPanel())
const panel = await evaluate(`(() => ({
  shown: !!(${PANEL})?.querySelector('[class*="checkbox"][class*="checked"], input[type="checkbox"]:checked'),
  startAt: ${docField('Start at')}?.value ?? null,
  template: ${docField('Template')}?.value ?? null,
}))()`)
check('and shows the settings that were saved', panel.shown && panel.startAt === '3' && panel.template === '- {number} -', JSON.stringify(panel))
await closePanel()
await t.shoot('page-number-persistence-reopened.png')

await t.done('page number settings set in the panel survive a save and an open.')
