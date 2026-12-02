/**
 * A cell draws the sides the writer chose, and only those, and keeps them through a save and an open.
 *
 * Every table came out as the same full grid. A thesis rarely wants one: the house rule is a line
 * above and below and nothing else, and an equation written as a table wants no lines at all, with
 * the number in a cell of its own. The Border Color entry that stood in the menu set an attribute
 * the cell schema never declared, so it did nothing, and it had been commented out of both toolbars.
 *
 * An earlier version drove the border controls by mouse but built its table with `setContent`, and its
 * "saved and opened again" was `getHTML` fed back to `setContent`: the real save, the stored file and
 * the Open dialog never took part. This one does all of it the way the writer does:
 *
 * - a 2 x 2 table chosen on the Insert Table grid and typed;
 * - every cell selected by dragging across the table, and a choice made in Table > Cell Borders: No
 *   Borders, then Top and Bottom Only, then All Borders, each checked on every side of every cell;
 * - after No Borders and after Top and Bottom Only, the document saved with the save popup's Save to
 *   the test's own storage server, New Document, and opened again through the Open dialog: the sides
 *   come back as they were chosen.
 *
 * The test saves under a name of its own, removed before the run and on every way out, and opens no
 * other document.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-cell-borders'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({ name: 'cell-borders', serverUrl: `${STORAGE}/api/documents/save` })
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
const menuEntry = (text) =>
  `[...document.querySelectorAll('[class*="dropdown__item"], li')].filter((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)}).sort((a, b) => a.textContent.length - b.textContent.length)[0]`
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
// Saved, a New Document, and opened again: the whole round trip a writer makes, by the controls.
const saveAndOpenAgain = async (label) => {
  await openStatusPopup()
  const spot = await t.centreOf(FILE_NAME)
  await clickAt(spot.x, spot.y, { clickCount: 3 })
  await type(DOC)
  await sleep(300)
  const before = await messages()
  await click('Save', button('Save'))
  const said = await newMessage(before)
  check(`${label}: the save reached the test's own server`, said.includes(DOC), said)
  await clickAt(1500, 600)
  await sleep(600)
  await openStatusPopup()
  await click('New Document', button('New Document'))
  await sleep(600)
  await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
  await sleep(1500)
  check(`${label}: New Document leaves no table`, !(await evaluate(`!!document.querySelector('.pdoc-page-content table')`)))
  await openStatusPopup()
  await click('Open Document...', button('Open Document...'))
  await until(rowButton(DOC), { tries: 30 })
  await click(`the row of ${DOC}`, rowButton(DOC))
  await sleep(900)
  if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
    await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
  }
  const opened = await until(`document.querySelector('.pdoc-page-content table')`)
  await t.waitForLayout()
  check(`${label}: the document opened again through the Open dialog`, opened)
}

// Every cell: its words, where it is, and the width of each side as the browser draws it.
const cellBoxes = () => evaluate(`(() => [...document.querySelectorAll('.pdoc-page-content table td, .pdoc-page-content table th')].map((td) => {
  const r = td.getBoundingClientRect()
  const style = getComputedStyle(td)
  return {
    text: td.textContent.trim(),
    x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
    sides: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].map((w) => Number.parseFloat(w)),
  }
}))()`)
const show = (cells) => JSON.stringify(cells.map((c) => `${c.text}:${c.sides.join('/')}`))
const allSides = (cells) => cells.length === 4 && cells.every((c) => c.sides.every((w) => w > 0))
const noSides = (cells) => cells.length === 4 && cells.every((c) => c.sides.every((w) => w === 0))
const topAndBottom = (cells) => cells.length === 4 && cells.every((c) => c.sides[0] > 0 && c.sides[2] > 0 && c.sides[1] === 0 && c.sides[3] === 0)
const WORDS = ['kiri atas', 'kanan atas', 'kiri bawah', 'kanan bawah']
const sameWords = (cells) => JSON.stringify(cells.map((c) => c.text)) === JSON.stringify(WORDS)

// Every cell selected the way a writer does it: pressed in the first and dragged to the last.
const dragAcross = async () => {
  await click('the Table tab of the ribbon', ribbonTab('Table'))
  await sleep(300)
  const cells = await cellBoxes()
  const [first] = cells
  const last = cells[cells.length - 1]
  await mouse('mouseMoved', first.x, first.y)
  await sleep(100)
  await mouse('mousePressed', first.x, first.y, 'left', 1)
  for (let i = 1; i <= 6; i += 1) {
    await mouse('mouseMoved', Math.round(first.x + ((last.x - first.x) * i) / 6), Math.round(first.y + ((last.y - first.y) * i) / 6))
    await sleep(50)
  }
  await mouse('mouseReleased', last.x, last.y, 'left', 1)
  await sleep(500)
  return evaluate(`document.querySelectorAll('.pdoc-page-content td.selectedCell, .pdoc-page-content th.selectedCell').length`)
}
const chooseBorder = async (label) => {
  await click('Cell Borders', ribbonButton('Cell Borders'))
  await until(menuEntry(label), { tries: 20 })
  await click(`the ${label} entry`, menuEntry(label))
  await sleep(700)
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a table made on the grid is the full grid it always was')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Sebelum tabel.')
await key('Enter')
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
for (let i = 0; i < WORDS.length; i += 1) {
  await type(WORDS[i])
  if (i < WORDS.length - 1) await key('Tab')
  await sleep(60)
}
await t.waitForLayout()
const a = await cellBoxes()
check('the table has the four cells typed', sameWords(a), show(a))
check('and every side of every cell draws a line', allSides(a), show(a))
check('dragging across the table selects every cell', (await dragAcross()) === 4)

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: No Borders leaves no line at all, and still none after a save and an open')

await chooseBorder('No Borders')
const b = await cellBoxes()
check('no cell draws a line on any side', noSides(b), show(b))
await saveAndOpenAgain('No Borders')
const b2 = await cellBoxes()
check('the table is still bare, with its words', noSides(b2) && sameWords(b2), show(b2))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: Top and Bottom Only, the rule a thesis asks for, also survives a save and an open')

check('dragging across the opened table selects every cell', (await dragAcross()) === 4)
await chooseBorder('Top and Bottom Only')
const c = await cellBoxes()
check('the lines above and below are drawn, the sides are not', topAndBottom(c), show(c))
await saveAndOpenAgain('Top and Bottom Only')
const c2 = await cellBoxes()
check('they come back as chosen', topAndBottom(c2) && sameWords(c2), show(c2))
await t.shoot('cell-borders.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: All Borders puts the grid back')

check('dragging across the table selects every cell', (await dragAcross()) === 4)
await chooseBorder('All Borders')
const d = await cellBoxes()
check('every side draws again', allSides(d), show(d))

await t.done('a cell draws the sides the writer chose, and keeps them through a save and an open.')
