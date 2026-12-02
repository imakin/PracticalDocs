/**
 * The settings a page break can change, reached the way a writer reaches them.
 *
 * The engine resolves the count, the numerals, the position, the chapter-first-page position and the
 * template per section; the Page Numbers panel shows the controls for the break that is selected.
 * `page-numbering.test.mjs` covers what the engine does with each field. This covers what no unit test
 * can: that the controls are there, that they appear only for a selected break, and that turning one
 * changes the numbers on the page.
 *
 * Everything is done with the mouse and the keyboard, as the writer does it. An earlier version built
 * the document with `setContent`, wrote the settings into the page object, selected the break with
 * `setNodeSelection` and changed the section with `setPageBreakSection`, so the panel's section
 * controls, the very thing it named, were never touched. Here:
 *
 * - a document is typed: a short first part, Page > Page Break, and a second part long enough for two
 *   sheets;
 * - page numbers are turned on with the panel's own checkbox;
 * - with the caret in a sentence the panel says no break is selected and offers no section controls;
 * - the break is clicked where it is drawn, and the panel offers the section's controls;
 * - Restart the count at 1, the section's Position set to Top right, and Use its own template with the
 *   template emptied, each through its control, each checked on the numbers drawn on the sheets.
 *
 * Own fixture: the document is typed. It never opens a stored document and saves nothing.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'page-number-section' })
const { evaluate, click, clickAt, type, key, check, byText } = t

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const PANEL = `document.querySelector('.pdoc-page-number-panel')`
// A control of the panel's own section part: what comes after its "At this page break" title.
const sectionField = (label) => `(() => {
  const panel = ${PANEL}
  const title = panel && [...panel.querySelectorAll('.pdoc-page-number-title')].find((el) => el.textContent.trim() === 'At this page break')
  if (!title) return null
  const after = (el) => title.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING
  const field = [...panel.querySelectorAll('.pdoc-page-number-field')].filter(after).find((f) => f.querySelector('label')?.textContent.trim() === ${JSON.stringify(label)})
  return field?.querySelector('input') || null
})()`
const panelChoice = (text) =>
  `[...(${PANEL})?.querySelectorAll('label, .pdoc-radio, .pdoc-checkbox') || []].filter((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)}).sort((a, b) => a.textContent.length - b.textContent.length)[0]`
const option = (text) =>
  `[...document.querySelectorAll('[class*="select-option"]')].filter((el) => el.offsetParent).find((el) => (el.textContent || '').trim() === ${JSON.stringify(text)})`

const until = async (expression, { tries = 40, every = 250 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const openPanel = async () => {
  if (!(await evaluate(`!!(${PANEL})?.offsetParent`))) {
    await click('the Page Numbers button', ribbonButton('Page Numbers'))
  }
  return until(`(${PANEL})?.offsetParent`)
}
// Closed the way a writer closes a popup: a click on the grey beside the page.
const closePanel = async () => {
  await clickAt(1560, 700)
  await sleep(500)
}
const choose = async (label, field, text) => {
  await click(`the ${label} select`, field)
  await until(option(text), { tries: 20 })
  await click(`"${text}" in its list`, option(text))
  await sleep(300)
}

// The numbers drawn on the sheets, in sheet order, and what the engine counted. Read, never written.
const folios = () => evaluate(`(() => {
  const host = document.querySelector('.pdoc-page-content')
  const sheets = [...host.querySelectorAll(':scope > .pdoc-page-sheet')].map((s) => s.getBoundingClientRect())
  const drawn = [...host.querySelectorAll(':scope > .pdoc-page-number')].map((el) => {
    const r = el.getBoundingClientRect()
    const sheet = sheets.findIndex((s) => r.top >= s.top - 1 && r.bottom <= s.bottom + 1)
    return { sheet, text: el.textContent.trim(), align: el.style.textAlign, half: sheet < 0 ? null : (r.top - sheets[sheet].top < sheets[sheet].height / 2 ? 'top' : 'bottom') }
  })
  const storage = window.__ed?.extensionStorage?.pagination || window.__ed?.storage?.pagination
  return { sheets: sheets.length, drawn, counted: (storage?.pages || []).map((p) => p.text) }
})()`)
// The sheet the break opens: the one that holds the first words typed after it.
const sectionSheet = () => evaluate(`(() => {
  const host = document.querySelector('.pdoc-page-content')
  const sheets = [...host.querySelectorAll(':scope > .pdoc-page-sheet')].map((s) => s.getBoundingClientRect())
  const p = [...document.querySelectorAll('.ProseMirror > p')].find((el) => el.textContent.startsWith('Bab dua, paragraf 1 '))
  const r = p?.getBoundingClientRect()
  return r ? sheets.findIndex((s) => r.top >= s.top - 1 && r.top <= s.bottom) : -1
})()`)
const show = (f) => JSON.stringify(f.drawn.map((d) => [d.sheet, d.text, d.align, d.half]))

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a typed document with a page break, page numbers turned on in the panel')

const LONG = ' dengan isi yang cukup panjang untuk mengisi ruang halaman sehingga dokumen ini melewati batas lembar.'
await click('the empty page', `document.querySelector('.ProseMirror p')`)
for (let i = 1; i <= 6; i += 1) {
  await type(`Bab satu, paragraf ${i}${LONG}`)
  await key('Enter')
}
await click('the Page tab of the ribbon', ribbonTab('Page'))
await sleep(500)
await click('the Page Break button', ribbonButton('Page Break'))
await sleep(500)
for (let i = 1; i <= 34; i += 1) {
  await type(`Bab dua, paragraf ${i}${LONG}`)
  if (i < 34) await key('Enter')
}
await t.waitForLayout()

check('the panel opens from the Page tab', await openPanel())
await click('Show page numbers', panelChoice('Show page numbers'))
await t.waitForLayout()
const a = await folios()
const opened = await sectionSheet()
console.log(`          ${a.sheets} sheets, the break opens sheet ${opened}: ${show(a)}`)
check('the document runs to at least three sheets, the break opening the second', a.sheets >= 3 && opened === 1, `${a.sheets} sheets, break opens ${opened}`)
check('every sheet has its number, bottom centre, counting from 1',
  a.drawn.length === a.sheets && a.drawn.every((d, i) => d.sheet === i && d.text === String(i + 1) && d.align === 'center' && d.half === 'bottom'),
  show(a))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the section part of the panel speaks only for a selected break')

const none = await evaluate(`(() => {
  const panel = ${PANEL}
  return { text: panel?.textContent || '', radios: panel ? panel.querySelectorAll('.pdoc-radio, [class*="radio"] input').length : -1 }
})()`)
check('with the caret in a sentence it says no break is selected', none.text.includes('No page break selected'), none.text.slice(-160))
check('and offers no section control', !(await evaluate(`!!${sectionField('Position')}`)) && !none.text.includes('Restart the count at'), `${none.radios} radio(s)`)

await closePanel()
const marker = await evaluate(`(() => {
  const el = document.querySelector('.pdoc-page-content .pdoc-page-break')
  el.scrollIntoView({ block: 'center', behavior: 'instant' })
  return true
})()`)
await sleep(400)
const spot = await evaluate(`(() => {
  const r = document.querySelector('.pdoc-page-content .pdoc-page-break').getBoundingClientRect()
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
})()`)
check('the break is drawn in the page', marker && !!spot)
await clickAt(spot.x, spot.y)
await sleep(400)
check('the panel opens again', await openPanel())
const revealed = await evaluate(`(() => {
  const panel = ${PANEL}
  return { text: panel?.textContent || '' }
})()`)
check('with the break clicked, the panel offers its count', revealed.text.includes('Follow the previous count') && revealed.text.includes('Restart the count at'), revealed.text.slice(-200))
check('its position and its chapter first page', !!(await evaluate(`${sectionField('Position')}`)) && !!(await evaluate(`${sectionField('Chapter first page')}`)))
check('and a template of its own', revealed.text.includes('Use its own template'))
await t.shoot('page-number-section-panel.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: Restart the count at 1 restarts it on the sheet the break opens')

await click('Restart the count at', panelChoice('Restart the count at'))
await t.waitForLayout()
const c = await folios()
console.log(`          ${show(c)}`)
check('the first part keeps its numbers', c.drawn[0]?.text === '1', show(c))
check('the section counts again from 1', c.drawn.slice(1).every((d, i) => d.text === String(i + 1)) && c.drawn.length === c.sheets, show(c))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: the section\'s Position, set to Top right, moves every number of the section')

check('the panel is still open on the break', await openPanel() && !!(await evaluate(`${sectionField('Position')}`)))
await choose('section Position', sectionField('Position'), 'Top right')
await t.waitForLayout()
const d = await folios()
console.log(`          ${show(d)}`)
check('the first part\'s number stays at the bottom centre', d.drawn[0]?.align === 'center' && d.drawn[0]?.half === 'bottom', show(d))
check('every number of the section moves to the top right, its first page and the ones after',
  d.drawn.length === d.sheets && d.drawn.slice(1).length >= 2 && d.drawn.slice(1).every((x) => x.align === 'right' && x.half === 'top'), show(d))
check('and the numbers themselves are the same', JSON.stringify(d.drawn.map((x) => x.text)) === JSON.stringify(c.drawn.map((x) => x.text)),
  `${JSON.stringify(c.drawn.map((x) => x.text))} then ${JSON.stringify(d.drawn.map((x) => x.text))}`)
await t.shoot('page-number-section-top-right.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: Use its own template, emptied, hides the section\'s numbers and the count goes on')

await click('Use its own template', panelChoice('Use its own template'))
check('the section\'s template field appears', await until(sectionField('Template'), { tries: 20 }))
const field = await t.centreOf(sectionField('Template'))
await clickAt(field.x, field.y, { clickCount: 3 })
await key('Backspace')
await sleep(300)
await closePanel()
await t.waitForLayout()
const e = await folios()
console.log(`          ${e.sheets} sheets; drawn ${show(e)}; counted ${JSON.stringify(e.counted)}`)
check('only the first part\'s number is drawn', e.drawn.length === 1 && e.drawn[0].sheet === 0 && e.drawn[0].text === '1', show(e))
check('while the engine still counts every sheet', e.counted.length === e.sheets && e.sheets === d.sheets, `${e.counted.length} counted, ${e.sheets} sheets`)
await t.shoot('page-number-section-empty-template.png')

await t.done('a page break\'s own count, position and template are set in the panel and reach the page.')
