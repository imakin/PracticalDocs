/**
 * The Table tab's own buttons do what they say, and a merged cell survives a save and an open.
 *
 * The table tests until now built their tables with commands or `setContent`, and none pressed Insert
 * Row, Insert Column, Delete Row, Delete Column, Merge Cells or Split Cell. A thesis is full of tables,
 * so this does what the writer does, with the mouse and the keyboard only:
 *
 * - a 3 x 3 table chosen on the Insert Table grid, its cells typed with Tab between them;
 * - Insert Row Below and Insert Column After, each pressed with the caret in a known cell, and the new
 *   row and column checked for where they went and that nothing else moved;
 * - Delete Column and Delete Row, each answered in its confirmation dialog;
 * - two cells of a row selected by dragging across them, and Merge Cells;
 * - saved through the save popup to the test's own storage server, New Document, opened again through
 *   the Open dialog, and the merged cell checked;
 * - Split Cell on it.
 *
 * The test saves under a name of its own, removed before the run and on every way out, and opens no
 * other document.
 *
 * Endpoints come from CDP_URL, EDITOR_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-table-operations'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({ name: 'table-operations', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocument)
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
// A cell of the table by its words, or by its place when it has none.
const cellWith = (text) =>
  `[...document.querySelectorAll('.pdoc-page-content table td, .pdoc-page-content table th')].find((c) => (c.textContent || '').trim() === ${JSON.stringify(text)})`
const cellAt = (row, col) =>
  `document.querySelectorAll('.pdoc-page-content table tr')[${row}]?.querySelectorAll('td, th')[${col}]`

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
// A table button pressed with the caret in a cell; the ribbon is on the Table tab throughout.
const press = async (label) => {
  await click(label, ribbonButton(label))
  await sleep(700)
}
// What the table holds, row by row: each cell's words and how many columns it spans. Read, never written.
const grid = () => evaluate(`(() => {
  const table = document.querySelector('.pdoc-page-content table')
  if (!table) return null
  return [...table.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('td, th')].map((c) => {
    const words = [...c.querySelectorAll('p')].map((p) => p.textContent.trim()).filter(Boolean).join('|')
    const span = Number(c.getAttribute('colspan') || 1)
    return span > 1 ? words + '{' + span + '}' : words
  }))
})()`)
const show = (g) => JSON.stringify(g)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a 3 x 3 table chosen on the Insert Table grid, typed cell by cell')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Nilai ujian peserta.')
await key('Enter')
await click('the Table tab of the ribbon', ribbonTab('Table'))
await sleep(500)
await click('Insert Table', ribbonButton('Insert Table'))
await until(`document.querySelector('.pdoc-table-grid .row .cell')?.offsetParent`)
// The grid is chosen by moving over it: the cell under the pointer sets the size, a click inserts.
const corner = await t.centreOf(`document.querySelectorAll('.pdoc-table-grid .row')[2]?.querySelectorAll('.cell')[2]`)
await mouse('mouseMoved', corner.x - 20, corner.y - 20)
await sleep(150)
await mouse('mouseMoved', corner.x, corner.y)
await sleep(200)
await clickAt(corner.x, corner.y)
await until(`document.querySelector('.pdoc-page-content table')`)
await sleep(600)
const CELLS = [['No', 'Nama', 'Nilai'], ['1', 'Ani', '80'], ['2', 'Budi', '75']]
for (let r = 0; r < 3; r += 1) {
  for (let c = 0; c < 3; c += 1) {
    await type(CELLS[r][c])
    if (!(r === 2 && c === 2)) await key('Tab')
    await sleep(60)
  }
}
await sleep(800)
const a = await grid()
check('a table of 3 rows and 3 columns, the words in their cells', same(a, CELLS), show(a))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: Insert Row Below puts an empty row under the caret\'s row')

await click('the cell "Ani"', cellWith('Ani'))
await press('Insert Row Below')
const b = await grid()
check('a fourth row, empty, right under the row of "Ani"', same(b, [CELLS[0], CELLS[1], ['', '', ''], CELLS[2]]), show(b))
await click('the first cell of the new row', cellAt(2, 0))
await type('3')
await key('Tab')
await type('Citra')
await key('Tab')
await type('90')
await sleep(500)

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: Insert Column After puts an empty column right of the caret\'s column')

await click('the cell "Nama"', cellWith('Nama'))
await press('Insert Column After')
const c = await grid()
check('a fourth column, empty, right of "Nama", in every row',
  same(c, [['No', 'Nama', '', 'Nilai'], ['1', 'Ani', '', '80'], ['3', 'Citra', '', '90'], ['2', 'Budi', '', '75']]), show(c))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: Delete Column and Delete Row, each confirmed in its dialog')

await click('a cell of the new column', cellAt(1, 2))
await press('Delete Column')
check('Delete Column asks first', await until(dialogButton('Delete Table Column', 'Delete Now'), { tries: 10 }))
await click('Delete Now', dialogButton('Delete Table Column', 'Delete Now'))
await sleep(800)
const d1 = await grid()
check('the new column is gone and the others are as they were',
  same(d1, [['No', 'Nama', 'Nilai'], ['1', 'Ani', '80'], ['3', 'Citra', '90'], ['2', 'Budi', '75']]), show(d1))

await click('the cell "Citra"', cellWith('Citra'))
await press('Delete Row')
check('Delete Row asks first', await until(dialogButton('Delete Table Row', 'Delete Now'), { tries: 10 }))
await click('Delete Now', dialogButton('Delete Table Row', 'Delete Now'))
await sleep(800)
const d2 = await grid()
check('the row of "Citra" is gone and the others are as they were', same(d2, CELLS), show(d2))

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: two cells dragged across and merged')

const from = await t.centreOf(cellWith('1'))
const to = await t.centreOf(cellWith('Ani'))
await mouse('mouseMoved', from.x, from.y)
await sleep(100)
await mouse('mousePressed', from.x, from.y, 'left', 1)
for (let i = 1; i <= 6; i += 1) {
  await mouse('mouseMoved', Math.round(from.x + ((to.x - from.x) * i) / 6), Math.round(from.y + ((to.y - from.y) * i) / 6))
  await sleep(50)
}
await mouse('mouseReleased', to.x, to.y, 'left', 1)
await sleep(500)
const selectedCells = await evaluate(`document.querySelectorAll('.pdoc-page-content table .selectedCell').length`)
check('the drag selected the two cells', selectedCells === 2, `${selectedCells} selected`)
await press('Merge Cells')
const e = await grid()
check('they are one cell spanning two columns, holding both words',
  same(e, [CELLS[0], ['1|Ani{2}', '80'], CELLS[2]]), show(e))
await t.shoot('table-operations-merged.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase F: the merged cell survives a save to the server and an open')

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
check('the page holds no table before the document is opened again', (await grid()) === null)

await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
await until(`document.querySelector('.pdoc-page-content table')`)
await t.waitForLayout()
const f = await grid()
check('the table came back with the merged cell', same(f, [CELLS[0], ['1|Ani{2}', '80'], CELLS[2]]), show(f))

// ---------------------------------------------------------------------------------------------
console.log('\nCase G: Split Cell undoes the merge')

await click('the Table tab of the ribbon', ribbonTab('Table'))
await sleep(400)
await click('the merged cell', cellAt(1, 0))
await press('Split Cell')
const g = await grid()
check('two cells again, the words in the first, the second empty', same(g, [CELLS[0], ['1|Ani', '', '80'], CELLS[2]]), show(g))
await t.shoot('table-operations-split.png')

await t.done('the Table tab inserts, deletes, merges and splits as it says, and a merged cell survives a save and an open.')
