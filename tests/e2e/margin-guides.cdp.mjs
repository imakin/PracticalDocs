/**
 * The guide lines of every sheet follow the margins set in Page Settings.
 *
 * Each sheet the engine draws carries two guide lines, at the top and at the foot of its text column,
 * and they are what the writer sees of the margins on screen. They were moved only when a sheet's own
 * box changed, so a change of the margins alone - an A4 document set to 1 cm margins - kept the lines
 * of the margins before, 2.54 cm in, while the text itself moved to the new margins.
 *
 * What is measured is the page as drawn: each sheet's box, its two guide lines, and its first and last
 * lines of text. The screen's scale is taken from the sheet itself (its width over the paper's width),
 * so the checks hold at any zoom. A guide is right when it lies that far in from its edge of the
 * sheet, to within 1.5 px, and when the text agrees with it: the sheet's first line starts at the top
 * guide, less than one line below it, and no line of a full sheet goes below the bottom guide.
 *
 * Its own fixture: it types the document, and saves nothing (the harness's Server API URL leads
 * nowhere). Driven by the mouse and the keyboard: the Page tab, the Margins button, the dialog's
 * fields and Confirm.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'margin-guides' })
const { evaluate, click, clickAt, type, key, check, byText } = t

const ribbonButton = (icon) =>
  `[...document.querySelectorAll('.pdoc-ribbon-container .pdoc-menu-button')].find((b) => b.offsetParent && (b.querySelector('use')?.getAttribute('xlink:href') || '') === '#pdoc-icon-${icon}')`
// The dialog itself, by its header and its form. Its buttons are found by their place, not their
// words, as in page-setup.cdp.mjs.
const SETTINGS = `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes('Page Settings'))
  let box = head
  while (box && !box.querySelector('.pdoc-page-options-container')) box = box.parentElement
  while (box && !box.querySelector('[class*="dialog__footer"] button')) box = box.parentElement
  return box
})()`
const CONFIRM = `[...(${SETTINGS})?.querySelector('[class*="dialog__footer"]')?.querySelectorAll('button') || []].filter((b) => b.offsetParent).find((b) => /theme-primary/.test(b.className))`
const FIELD = (label) =>
  `[...(${SETTINGS})?.querySelectorAll('.pdoc-page-setting .item') || []].find((el) => (el.textContent || '').includes(${JSON.stringify(label)}))?.querySelector('input')`
const until = async (expression, { tries = 40, every = 250 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const toPage = async () => {
  await t.mouse('mouseMoved', 1560, 700)
  await sleep(300)
  await click('the Page tab', byText('.pdoc-ribbon-tabs-item', 'Page'))
  await sleep(300)
}
const openSettings = async () => {
  await toPage()
  await click('the Margins button', ribbonButton('page-margin'))
  return until(`${SETTINGS}`)
}
const setField = async (label, value) => {
  const spot = await t.centreOf(FIELD(label))
  await clickAt(spot.x, spot.y, { clickCount: 3 })
  await type(String(value))
  await key('Tab')
  await sleep(200)
}

// Every sheet as drawn: its box, where its two guide lines are, and its first and last lines of text,
// each as a distance in from its own edge of the sheet.
const GEOMETRY = `(() => {
  const host = document.querySelector('.pdoc-page-content')
  const paras = [...host.querySelectorAll('.ProseMirror > p')].filter((p) => p.textContent.trim())
  const lines = []
  const range = document.createRange()
  for (const p of paras) {
    range.selectNodeContents(p)
    for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1) lines.push(r)
  }
  return [...host.querySelectorAll(':scope > .pdoc-page-sheet')].map((sheet) => {
    const s = sheet.getBoundingClientRect()
    const top = sheet.querySelector('.pdoc-page-sheet-guide.top')?.getBoundingClientRect()
    const bottom = sheet.querySelector('.pdoc-page-sheet-guide.bottom')?.getBoundingClientRect()
    const mine = lines.filter((r) => r.top >= s.top - 0.5 && r.bottom <= s.bottom + 0.5)
    return {
      w: s.width,
      topGuide: top ? top.top - s.top : null,
      bottomGuide: bottom ? s.bottom - bottom.top : null,
      top: mine.length ? Math.min(...mine.map((r) => r.top)) - s.top : null,
      bottom: mine.length ? s.bottom - Math.max(...mine.map((r) => r.bottom)) : null,
      line: mine.length ? Math.max(...mine.map((r) => r.height)) : null,
      lines: mine.length,
    }
  })
})()`
const r1 = (x) => Math.round(x * 10) / 10
const A4_WIDTH = 21
const holds = async (label, margin) => {
  await t.waitForLayout({ still: 3, limit: 60 })
  const sheets = await evaluate(GEOMETRY)
  const scale = sheets[0].w / A4_WIDTH
  const cm = (px) => (px === null ? 'none' : r1(px / scale))
  const shown = sheets.map((s, i) =>
    `sheet ${i + 1}: guides ${cm(s.topGuide)}/${cm(s.bottomGuide)} cm in, text ${cm(s.top)}/${cm(s.bottom)} cm in`)
  console.log(`  ${label}: ${sheets.length} sheets; ${shown[0]} ... ${shown[shown.length - 1]}`)
  const full = sheets.slice(0, -1)
  check(`${label}: more than one sheet, all with text`, sheets.length > 1 && sheets.every((s) => s.lines > 0), `${sheets.length} sheets`)
  check(`${label}: the first line of every sheet starts at the ${margin.top} cm top margin`,
    sheets.every((s) => s.top >= margin.top * scale - 1 && s.top < margin.top * scale + s.line), shown.join('; '))
  check(`${label}: every sheet's top guide is ${margin.top} cm in from its top`,
    sheets.every((s) => s.topGuide !== null && Math.abs(s.topGuide - margin.top * scale) <= 1.5), shown.join('; '))
  check(`${label}: every sheet's bottom guide is ${margin.bottom} cm in from its foot`,
    sheets.every((s) => s.bottomGuide !== null && Math.abs(s.bottomGuide - margin.bottom * scale) <= 1.5), shown.join('; '))
  check(`${label}: the first line of every sheet starts at its top guide`,
    sheets.every((s) => s.top >= s.topGuide - 1 && s.top < s.topGuide + s.line), shown.join('; '))
  check(`${label}: no line of a full sheet goes below its bottom guide`,
    full.every((s) => s.bottom >= s.bottomGuide - 1), shown.join('; '))
}
const setMargins = async (label, margin) => {
  console.log(`\n${label}`)
  check(`${label}: the Margins button opens Page Settings`, await openSettings())
  for (const [field, value] of Object.entries({ 'Top:': margin.top, 'Bottom:': margin.bottom, 'Left:': margin.left, 'Right:': margin.right })) {
    await setField(field, value)
  }
  await click('Confirm', CONFIRM)
  await sleep(800)
  await holds(label, margin)
}

console.log('\nA document of its own, typed over several sheets')
await click('the page', `document.querySelector('.ProseMirror p')`)
for (let i = 1; i <= 70; i += 1) {
  if (i > 1) await key('Enter')
  await type(`Kalimat nomor ${i} untuk mengisi halaman dengan baris yang cukup panjang agar membungkus ke baris berikutnya.`)
}
await holds('the defaults', { top: 2.54, bottom: 2.54 })

// Only the margins change: the sheets keep their A4 box, which is what the guides were redrawn from.
await setMargins('1 cm margins all round', { top: 1, bottom: 1, left: 1, right: 1 })
await setMargins('then 3 cm at the top and 2 cm at the foot', { top: 3, bottom: 2, left: 1, right: 1 })

await t.done('the guide lines of every sheet follow the margins set in Page Settings.')
