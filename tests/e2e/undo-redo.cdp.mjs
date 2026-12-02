/**
 * The Undo and Redo buttons take back and put back what the writer did, one step at a time.
 *
 * No test pressed them before. This does what the writer does, with the mouse and the keyboard:
 *
 * - on an empty document both buttons are refused;
 * - a sentence typed: Undo takes the typing back, Redo puts it back;
 * - a word made bold with the Bold button: Undo takes the bold off, Redo puts it on;
 * - the sentence given Title 1 with its profile card: Undo makes it a sentence again, Redo a chapter;
 * - a table chosen on the Insert Table grid: Undo removes it, Redo brings it back;
 * - after an Undo, something new typed: Redo is refused, as there is nothing left to put back.
 *
 * Own fixture: the document is typed. It saves nothing and opens no stored document.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'undo-redo', defaultProfiles: true })
const { evaluate, click, clickAt, mouse, type, check, byText } = t

const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
// An icon-only button of the toolbar, found by its icon the way the eye finds it.
const iconButton = (name) =>
  `[...document.querySelectorAll('.pdoc-menu-button')].find((b) => b.offsetParent && b.querySelector('use')?.getAttribute('xlink:href') === '#pdoc-icon-${name}')`
const UNDO = iconButton('undo')
const REDO = iconButton('redo')
const profileCard = (name) =>
  `[...document.querySelectorAll('.pdoc-heading-container .card')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().startsWith(${JSON.stringify(name)}))`
const SENTENCE = 'Pengujian tombol urungkan dan ulangi.'

const until = async (expression, { tries = 40, every = 250 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const refused = (button) => evaluate(`(() => { const b = ${button}; return b ? (b.disabled === true || b.classList.contains('disabled') || b.getAttribute('aria-disabled') === 'true') : null })()`)
// Pressed, then a moment for the page to follow. Undo and Redo sit on the Home tab, and the ribbon
// moves to the Table tab when the caret lands in a table, so the Home tab is opened first if need be.
const press = async (label, button) => {
  if (!(await evaluate(`!!(${button})`))) {
    // The pointer moved off the ribbon first, as a hand would: a tooltip left over a button covers
    // the tabs above it.
    await mouse('mouseMoved', 1560, 700)
    await sleep(400)
    await click('the Home tab of the ribbon', ribbonTab('Home'))
    await sleep(300)
  }
  await click(label, button)
  await sleep(600)
}
// What the page shows. Read, never written.
const page = () => evaluate(`(() => {
  const root = document.querySelector('.pdoc-page-content .ProseMirror') || document.querySelector('.ProseMirror')
  return {
    text: (root.textContent || '').trim(),
    bold: [...root.querySelectorAll('strong, b')].map((el) => el.textContent.trim()),
    headings: [...root.querySelectorAll('h1')].map((h) => [...h.childNodes].filter((n) => n.nodeType === 3 || n.nodeName === 'STRONG').map((n) => n.textContent).join('').trim()),
    tables: root.querySelectorAll('table').length,
  }
})()`)
const show = (p) => JSON.stringify(p)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: on an empty document there is nothing to undo or redo')

await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(300)
check('the Undo button is there', await until(UNDO, { tries: 10 }))
check('Undo is refused', (await refused(UNDO)) === true, String(await refused(UNDO)))
check('Redo is refused', (await refused(REDO)) === true, String(await refused(REDO)))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: typing, taken back and put back')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type(SENTENCE)
await sleep(800)
check('Undo is offered once there is typing', (await refused(UNDO)) === false)
await press('Undo', UNDO)
const b1 = await page()
check('Undo takes the sentence back', b1.text === '', show(b1))
check('and Redo is offered', (await refused(REDO)) === false)
await press('Redo', REDO)
const b2 = await page()
check('Redo puts it back', b2.text === SENTENCE, show(b2))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: a word made bold, the bold taken off and put back')

const word = await evaluate(`(() => {
  const p = document.querySelector('.ProseMirror p')
  const node = [...p.childNodes].find((n) => n.nodeType === 3)
  const range = document.createRange()
  range.setStart(node, 0)
  range.setEnd(node, 'Pengujian'.length)
  const r = range.getBoundingClientRect()
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
})()`)
await clickAt(word.x, word.y, { clickCount: 2 })
await sleep(300)
await press('the Bold button', iconButton('bold'))
const c1 = await page()
check('the word is bold', JSON.stringify(c1.bold) === '["Pengujian"]', show(c1))
await press('Undo', UNDO)
const c2 = await page()
check('Undo takes the bold off and leaves the words', c2.bold.length === 0 && c2.text === SENTENCE, show(c2))
await press('Redo', REDO)
const c3 = await page()
check('Redo puts it back on', JSON.stringify(c3.bold) === '["Pengujian"]', show(c3))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: the sentence made a chapter, made a sentence again, and a chapter again')

await click('the sentence', `document.querySelector('.ProseMirror p')`)
await click('the Title 1 profile card', profileCard('Title 1 (H1)'))
await sleep(800)
const d1 = await page()
check('the sentence is a chapter heading', d1.headings.length === 1 && d1.headings[0].includes('tombol urungkan'), show(d1))
await press('Undo', UNDO)
const d2 = await page()
check('Undo makes it a sentence again', d2.headings.length === 0 && d2.text === SENTENCE, show(d2))
await press('Redo', REDO)
const d3 = await page()
check('Redo makes it a chapter again', d3.headings.length === 1, show(d3))

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: a table inserted, removed by Undo, brought back by Redo')

const end = await evaluate(`(() => {
  const h = document.querySelector('.pdoc-page-content h1')
  const r = h.getBoundingClientRect()
  return { x: Math.round(r.right - 4), y: Math.round(r.bottom - 6) }
})()`)
await clickAt(end.x, end.y)
await click('the Table tab of the ribbon', ribbonTab('Table'))
await sleep(400)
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
check('a table is on the page', (await page()).tables === 1)
await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(300)
await press('Undo', UNDO)
const e1 = await page()
check('Undo removes the table and keeps the chapter', e1.tables === 0 && e1.headings.length === 1, show(e1))
await press('Redo', REDO)
check('Redo brings the table back', (await page()).tables === 1)

// ---------------------------------------------------------------------------------------------
console.log('\nCase F: something new after an Undo leaves nothing to redo')

await press('Undo', UNDO)
check('after Undo, Redo is offered', (await refused(REDO)) === false)
await click('the chapter heading', `document.querySelector('.pdoc-page-content h1')`)
await type(' Baru')
await sleep(800)
check('after new typing, Redo is refused', (await refused(REDO)) === true, String(await refused(REDO)))
await t.shoot('undo-redo.png')

await t.done('Undo and Redo take back and put back typing, bold, a profile and a table, one step at a time.')
