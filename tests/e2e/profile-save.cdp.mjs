/**
 * A save carries the document's profiles as the writer last edited them, and the document opens with
 * those profiles, not with whatever the browser holds by then.
 *
 * Profiles define every block's font, line height, margins, indent and numbering template. If a save
 * writes `profiles: []`, the stored document keeps its look only because its styling is also inlined
 * into the HTML; the definitions are gone, so reopening it cannot restyle it and the Profiles dialog has
 * nothing to edit. And a document opened in a browser that holds other profiles must be numbered with
 * its own (the intent of `test-clean-state-load`, which checked it without ever opening the document in
 * an editor).
 *
 * An earlier version caught the save request on its way out, edited a value straight into the live
 * profile object, and never opened what it saved. This one does what the writer does, with the mouse and
 * the keyboard:
 *
 * - two chapter headings typed and given Title 1: "BAB I" and "BAB II", each number on a line of its own;
 * - in the Profiles dialog, Title 1's Placement Template changed to "BAGIAN {number}" with its line
 *   break, and the headings checked;
 * - saved with the save popup's Save to the test's own storage server under its own name, and the
 *   stored profiles read back from the server: every profile, the edited template among them;
 * - Title 1's template changed again in the dialog, to "Chapter {number}" with no break, so the browser
 *   now holds other profiles than the saved document; New Document; and the saved document opened
 *   through the Open dialog: the headings are numbered with the document's own "BAGIAN" and the break,
 *   and the Profiles dialog shows the document's template.
 *
 * The test saves under a name of its own, removed before the run and on every way out, and opens no
 * other document. The browser's stored profiles are put back by the harness.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-profile-save'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({ name: 'profile-save', defaultProfiles: true, serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocument)
const { evaluate, click, clickAt, type, key, ctrl, check, byText } = t

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const profileCard = (name) =>
  `[...document.querySelectorAll('.pdoc-heading-container .card')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().startsWith(${JSON.stringify(name)}))`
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
// The Profiles dialog's card for a profile, and its edit button: the last button of the card.
const PROFILE_ROW = (name) =>
  `[...document.querySelectorAll('.pdoc-profiles-manager .profile-card')].find((el) => el.offsetParent && el.querySelector('.profile-name')?.textContent.trim() === ${JSON.stringify(name)})`
const EDIT_BUTTON = (name) => `[...(${PROFILE_ROW(name)})?.querySelectorAll('.profile-actions button') || []].pop()`
const TEMPLATE_FIELD = `(() => {
  const item = [...document.querySelectorAll('[class*="form__item"]')].filter((el) => el.offsetParent)
    .find((el) => (el.querySelector('[class*="form__label"]')?.textContent || '').trim() === 'Placement Template')
  return item?.querySelector('textarea') || null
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
const openStatusPopup = async () => {
  await click('the save status button', STATUS)
  await until(button('Open Document...'))
}
const openProfiles = async () => {
  await click('the Home tab of the ribbon', ribbonTab('Home'))
  await sleep(300)
  await click('the arrow of the profile strip', `document.querySelector('.pdoc-heading-container .arrow')`)
  await until(`document.querySelector('.profile-action-bar')?.offsetParent`, { tries: 20 })
  await click('Profiles', `document.querySelector('.profile-action-bar')`)
  return until(PROFILE_ROW('Title 1 (H1)'), { tries: 20 })
}
// Title 1's Placement Template replaced by typing, the Profile saved, the Profiles dialog closed.
const setTitle1Template = async (template) => {
  check(`the Profiles dialog lists Title 1 (for "${template.trim()}")`, await openProfiles())
  await click('the edit button of Title 1', EDIT_BUTTON('Title 1 (H1)'))
  check('its edit dialog opens with the template field', await until(TEMPLATE_FIELD, { tries: 20 }))
  await click('the Placement Template field', TEMPLATE_FIELD)
  await ctrl('a', 'selectAll')
  await type(template)
  await sleep(300)
  await click('Save Profile', dialogButton('Edit Profile', 'Save Profile'))
  await sleep(800)
  await click('Close', dialogButton('Profiles', 'Close'))
  await sleep(1500)
}

// Each chapter heading's number, and whether it sits on a line of its own above the title. Read only.
const chapters = () => evaluate(`(() => [...document.querySelectorAll('.pdoc-page-content h1')].map((h) => {
  const number = h.querySelector('.pdoc-heading-number')
  const walk = document.createTreeWalker(h, NodeFilter.SHOW_TEXT, { acceptNode: (n) => number && number.contains(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT })
  let node, first = null
  while ((node = walk.nextNode())) if (node.textContent.trim()) { first = node; break }
  const range = document.createRange()
  if (first) range.selectNodeContents(first)
  const title = first ? [...range.getClientRects()].find((r) => r.width > 0) : null
  const n = number ? [...number.getClientRects()].filter((r) => r.width > 0) : []
  const numberBottom = n.length ? Math.max(...n.map((r) => r.bottom)) : null
  return {
    number: (number?.textContent || '').trim(),
    title: first ? first.textContent.trim() : '',
    ownLine: numberBottom !== null && !!title && numberBottom <= title.top + 2,
  }
}))()`)
const show = (c) => JSON.stringify(c)
const numbered = (c, prefix, ownLine) =>
  c.length === 2 && c[0].number === `${prefix} I` && c[1].number === `${prefix} II` &&
  c[0].title === 'Pendahuluan' && c[1].title === 'Tinjauan Pustaka' && c.every((h) => h.ownLine === ownLine)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: two chapters typed and given Title 1 are BAB I and BAB II, each number on its own line')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Pendahuluan')
await key('Enter')
await type('Tinjauan Pustaka')
await sleep(500)
await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(300)
for (const text of ['Pendahuluan', 'Tinjauan Pustaka']) {
  await click(`"${text}"`, `[...document.querySelectorAll('.pdoc-page-content p, .pdoc-page-content h1')].find((el) => el.textContent.includes(${JSON.stringify(text)}))`)
  await click('the Title 1 profile card', profileCard('Title 1 (H1)'))
  await sleep(800)
}
await t.waitForLayout()
const a = await chapters()
console.log(`          ${show(a)}`)
check('BAB I and BAB II, the number above the title', numbered(a, 'BAB', true), show(a))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: Title 1\'s template edited in the Profiles dialog renumbers the chapters')

await setTitle1Template('BAGIAN {number}\n')
await t.waitForLayout()
const b = await chapters()
console.log(`          ${show(b)}`)
check('BAGIAN I and BAGIAN II, the number still above the title', numbered(b, 'BAGIAN', true), show(b))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: the save carries every profile, the edited one as it was edited')

const editorProfiles = await evaluate(`(() => {
  const s = window.__ed?.storage?.documentReferences || window.__ed?.extensionStorage?.documentReferences
  return (s?.profiles || []).map((p) => p.id)
})()`)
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
const storedProfiles = stored.status === 200 ? JSON.parse(stored.body).document?.profiles || [] : []
const storedTitle1 = storedProfiles.find((p) => p.id === 'profile-h1')
check('the server holds every profile the editor has', storedProfiles.length > 0 && JSON.stringify(storedProfiles.map((p) => p.id)) === JSON.stringify(editorProfiles),
  `${storedProfiles.length} stored, ${editorProfiles.length} in the editor`)
check('with Title 1\'s template as edited, the line break kept', storedTitle1?.template === 'BAGIAN {number}\n', JSON.stringify(storedTitle1?.template))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: with other profiles in the browser, the saved document opens with its own')

await setTitle1Template('Chapter {number}')
await t.waitForLayout()
const d1 = await chapters()
check('the browser now numbers Chapter I and Chapter II, on the title\'s line', numbered(d1, 'Chapter', false), show(d1))
await openStatusPopup()
await click('New Document', button('New Document'))
await sleep(600)
await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
await sleep(1500)
check('New Document leaves no chapter', (await chapters()).length === 0)
await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
await until(`document.querySelector('.pdoc-page-content h1 .pdoc-heading-number')`)
await t.waitForLayout()
const d2 = await chapters()
console.log(`          ${show(d2)}`)
check('the chapters are BAGIAN I and BAGIAN II again, each number on its own line', numbered(d2, 'BAGIAN', true), show(d2))
check('and the Profiles dialog shows the document\'s template', await openProfiles() &&
  (await evaluate(`(${PROFILE_ROW('Title 1 (H1)')})?.querySelector('.profile-details')?.textContent.includes('BAGIAN {number}')`)) === true,
  await evaluate(`(${PROFILE_ROW('Title 1 (H1)')})?.querySelector('.profile-details')?.textContent.replace(/\\s+/g, ' ').trim() ?? null`))
await click('Close', dialogButton('Profiles', 'Close'))
await sleep(500)
await t.shoot('profile-save-reopened.png')

await t.done('a save carries the profiles as edited, and the document opens with its own profiles.')
