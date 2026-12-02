/**
 * A table carries no text the writer did not write, and a save and an open add nothing to it.
 *
 * The table used to render a `<caption>` holding `label: caption`, composed by the editor from the
 * numbering profile. It was not editable in place and it could not survive a save: the table schema
 * is `tableRow+` and nothing parses `<caption>`, so reopening a saved file made ProseMirror fit that
 * text somewhere, and it wrapped it into a row. Every save and open grew the table by one row.
 *
 * An earlier version built its tables with `setContent`, "saved and reopened" by feeding `getHTML`
 * back to `setContent`, and asked the caption command directly whether it applied to a table: the
 * real save, the stored file, the Open dialog and the Caption button never took part. This one does
 * what the writer does, with the mouse and the keyboard:
 *
 * - a chapter heading typed and given Title 1, a 2 x 2 table chosen on the Insert Table grid and typed;
 * - saved with the save popup's Save to the test's own storage server, New Document, opened through
 *   the Open dialog; then saved and opened a second time: the table keeps two rows, its cells, and no
 *   text outside them, on the page and in the stored file;
 * - a document written before the removal, carrying the old `<caption>`, opened through the Open
 *   dialog and saved again: the caption goes instead of becoming a row, and does not come back;
 * - with the caret in a cell, the Caption button cannot be pressed.
 *
 * The legacy document is the test's own fixture: no build today can write it, so the test stores it
 * on its own server, under a name of its own, before opening it the way the writer would. Both of the
 * test's documents are removed before the run and on every way out; no other document is opened.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-table-caption-removal'
const LEGACY_DOC = 'pdoc-test-table-caption-legacy'
const removeOwnDocuments = async () => {
  for (const name of [DOC, LEGACY_DOC]) await request('DELETE', `${STORAGE}/api/documents/${name}`).catch(() => null)
}

// A document written before captions were removed: what the old renderHTML produced. Opening it is
// what grew a row.
const LEGACY_HTML = [
  '<h1>Chapter</h1>',
  '<table data-caption="Ringkasan" data-reference-id="ref-legacy-table">',
  '<caption class="pdoc-node-table-caption" contenteditable="false">Tabel 1: Ringkasan</caption>',
  '<tbody>',
  '<tr><td><p>r1c1</p></td><td><p>r1c2</p></td></tr>',
  '<tr><td><p>r2c1</p></td><td><p>r2c2</p></td></tr>',
  '</tbody></table>',
].join('')

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocuments()

const t = await openEditor({ name: 'table-caption-removal', defaultProfiles: true, serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocuments)
const { evaluate, click, clickAt, mouse, type, key, check, byText } = t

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
const cellWith = (text) =>
  `[...document.querySelectorAll('.pdoc-page-content table td, .pdoc-page-content table th')].find((c) => (c.textContent || '').trim() === ${JSON.stringify(text)})`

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
// Save under a name: the File Name field filled, then Save. Returns the message the save showed.
const saveAs = async (name) => {
  await openStatusPopup()
  const spot = await t.centreOf(FILE_NAME)
  await clickAt(spot.x, spot.y, { clickCount: 3 })
  await type(name)
  await sleep(300)
  const before = await messages()
  await click('Save', button('Save'))
  const said = await newMessage(before)
  await clickAt(1500, 600)
  await sleep(600)
  return said
}
const newDocument = async () => {
  await openStatusPopup()
  await click('New Document', button('New Document'))
  await sleep(600)
  await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
  await sleep(1500)
}
const openFromServer = async (name) => {
  await openStatusPopup()
  await click('Open Document...', button('Open Document...'))
  const listed = await until(rowButton(name), { tries: 30 })
  if (!listed) return false
  await click(`the row of ${name}`, rowButton(name))
  await sleep(900)
  if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
    await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
  }
  await until(`document.querySelector('.pdoc-page-content table')`)
  await t.waitForLayout()
  return true
}
const storedHtml = async (name) => {
  const r = await request('GET', `${STORAGE}/api/documents/load?id=${name}`)
  return r.status === 200 ? JSON.parse(r.body).document?.html || '' : ''
}

// Rows, cell text, and any text the table renders that is not inside a cell: what the writer saw
// and could not remove. Read, never written.
const inspect = () => evaluate(`(() => {
  const table = document.querySelector('.pdoc-page-content table')
  if (!table) return null
  const rows = [...table.querySelectorAll('tr')]
  const cells = rows.map((tr) => [...tr.querySelectorAll('td, th')].map((c) => (c.textContent || '').trim()))
  const inCells = new Set()
  for (const cell of table.querySelectorAll('td, th')) {
    const inner = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT, null)
    let text
    while ((text = inner.nextNode())) inCells.add(text)
  }
  const stray = []
  const walk = document.createTreeWalker(table, NodeFilter.SHOW_TEXT, null)
  let node
  while ((node = walk.nextNode())) {
    if (inCells.has(node)) continue
    const value = (node.textContent || '').trim()
    if (value) stray.push(value)
  }
  return { rows: rows.length, cells, stray, captions: table.querySelectorAll('caption').length }
})()`)
const show = (x) => JSON.stringify(x)
const CELLS = [['Metrik', 'Nilai'], ['Latensi', '12 ms']]
const sameCells = (s, cells) => !!s && JSON.stringify(s.cells) === JSON.stringify(cells)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a table made by hand renders nothing but its cells')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Hasil Pengujian')
await key('Enter')
await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(400)
await click('the chapter heading', `[...document.querySelectorAll('.pdoc-page-content p')].find((p) => p.textContent.includes('Hasil Pengujian'))`)
await click('the Title 1 profile card', profileCard('Title 1 (H1)'))
await sleep(800)
await click('the empty line under it', `[...document.querySelectorAll('.ProseMirror > p')].pop()`)
await click('the Table tab of the ribbon', ribbonTab('Table'))
await sleep(500)
await click('Insert Table', ribbonButton('Insert Table'))
await until(`document.querySelector('.pdoc-table-grid .row .cell')?.offsetParent`)
const corner = await t.centreOf(`document.querySelectorAll('.pdoc-table-grid .row')[1]?.querySelectorAll('.cell')[1]`)
await mouse('mouseMoved', corner.x - 15, corner.y - 15)
await sleep(150)
await mouse('mouseMoved', corner.x, corner.y)
await sleep(200)
await clickAt(corner.x, corner.y)
await until(`document.querySelector('.pdoc-page-content table')`)
await sleep(500)
for (let r = 0; r < 2; r += 1) {
  for (let c = 0; c < 2; c += 1) {
    await type(CELLS[r][c])
    if (!(r === 1 && c === 1)) await key('Tab')
    await sleep(60)
  }
}
await t.waitForLayout()
const a = await inspect()
console.log(`          ${show(a)}`)
check('the table has the two rows and the cells typed', a?.rows === 2 && sameCells(a, CELLS), show(a))
check('it renders no caption element and no text outside its cells', a?.captions === 0 && a?.stray.length === 0, show(a))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: two saves and opens leave the table as it was')

for (const cycle of [1, 2]) {
  const said = await saveAs(DOC)
  check(`save ${cycle} reached the test's own server`, said.includes(DOC), said)
  const html = await storedHtml(DOC)
  check(`the stored file ${cycle} carries no caption and no composed label`,
    !!html && !html.includes('<caption') && !/Tabel\s*\d|Table\s*\d/.test(html), html.slice(0, 160))
  await newDocument()
  check(`New Document ${cycle} leaves no table`, (await inspect()) === null)
  check(`open ${cycle}: the document is listed and opens`, await openFromServer(DOC))
  const back = await inspect()
  console.log(`          ${show(back)}`)
  check(`open ${cycle}: two rows, the same cells, nothing outside them`,
    back?.rows === 2 && sameCells(back, CELLS) && back?.stray.length === 0 && back?.captions === 0, show(back))
}
await t.shoot('table-caption-removal-reopened.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: a document written before the removal loses the caption instead of gaining a row')

// Stored by the test, as no build today can write it: the fixture, on the test's own server.
const stored = await request('POST', `${STORAGE}/api/documents/save`, JSON.stringify({
  id: LEGACY_DOC, filename: LEGACY_DOC, title: LEGACY_DOC, html: LEGACY_HTML, profiles: [], pageSettings: null,
}))
check('the legacy document is on the test\'s own server', stored.status === 200, `HTTP ${stored.status}`)
await newDocument()
check('it opens through the Open dialog', await openFromServer(LEGACY_DOC))
const LEGACY_CELLS = [['r1c1', 'r1c2'], ['r2c1', 'r2c2']]
const c = await inspect()
console.log(`          ${show(c)}`)
check('the legacy caption did not become a row', c?.rows === 2 && sameCells(c, LEGACY_CELLS), show(c))
check('and its text is nowhere in the table', c?.stray.length === 0 && c?.captions === 0 && !(await evaluate(`document.querySelector('.pdoc-page-content').textContent.includes('Ringkasan')`)), show(c))
const resaved = await saveAs(LEGACY_DOC)
check('saved again', resaved.includes(LEGACY_DOC), resaved)
const legacyHtml = await storedHtml(LEGACY_DOC)
check('the stored file no longer carries the caption', !!legacyHtml && !legacyHtml.includes('Ringkasan') && !legacyHtml.includes('<caption'), legacyHtml.slice(0, 200))
check('and the table keeps its reference id', legacyHtml.includes('ref-legacy-table'), legacyHtml.slice(0, 200))
await newDocument()
check('opened once more', await openFromServer(LEGACY_DOC))
const c2 = await inspect()
check('it still has two rows', c2?.rows === 2 && sameCells(c2, LEGACY_CELLS) && c2?.stray.length === 0, show(c2))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: with the caret in a cell, the Caption button cannot be pressed')

await click('the cell "r1c1"', cellWith('r1c1'))
await click('the Insert tab of the ribbon', ribbonTab('Insert'))
await sleep(500)
const refused = await evaluate(`(() => {
  const el = [...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')].find((b) => b.offsetParent && (b.textContent || '').trim() === 'Caption')
  if (!el) return null
  return el.disabled === true || el.classList.contains('disabled') || el.getAttribute('aria-disabled') === 'true' || !!el.closest('[disabled], .disabled, [class*="is-disabled"]')
})()`)
check('Caption is refused inside a table', refused === true, String(refused))

await t.done('a table renders only its cells, and saves and opens add nothing to it.')
