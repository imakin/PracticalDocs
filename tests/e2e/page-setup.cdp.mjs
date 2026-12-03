/**
 * The Page Settings dialog and the Size list set the paper and the margins of every sheet of a
 * one-section document, and a save and an open keep them.
 *
 * A thesis is printed on the paper and within the margins the writer sets here, so every sheet has
 * to be drawn at that paper's proportions with the text column exactly that far in from each edge -
 * not only the first sheet, and not only until the document is saved and opened again.
 *
 * What is measured is the page as drawn: each sheet's box, the left and right edges of the paragraphs
 * on it, and its first and last lines of text. The screen's scale is taken from the sheet itself (its
 * width over the paper's width), so the checks hold at any zoom. A margin is right when the column
 * lies that far in, to within 1.5 px; the top margin when the sheet's first line starts no higher than
 * the margin and less than one line lower; the bottom margin when no line of a full sheet comes into it.
 *
 * Its own fixture: it types the document. It saves under a name of its own to the test's own server
 * (the private stack's STORAGE_URL), removed before the run and on every way out, and opens it again
 * through the Open dialog. Driven by the mouse and the keyboard: the Page tab, the Margins button, the
 * dialog's presets, fields and Confirm, the Size list, the save popup, New Document, the Open dialog.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-page-setup'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({ name: 'page-setup', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocument)
const { evaluate, click, clickAt, type, key, check, byText } = t

const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const ribbonButton = (icon) =>
  `[...document.querySelectorAll('.pdoc-ribbon-container .pdoc-menu-button')].find((b) => b.offsetParent && (b.querySelector('use')?.getAttribute('xlink:href') || '') === '#pdoc-icon-${icon}')`
// A dialog on screen, found by its header, as the box that holds the given button.
const dialog = (header, buttonText) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  const has = (el) => [...el.querySelectorAll('button')].some((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(buttonText)})
  let box = head
  while (box && !has(box)) box = box.parentElement
  return box
})()`
const dialogButton = (header, text) => `[...(${dialog(header, text)})?.querySelectorAll('button') || []].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})`
// The dialog itself, by its header and its form. Its buttons are found by their place, not their
// words: at HEAD they read "base.confirm" and "base.cancel" (checked apart, at the end).
const SETTINGS = `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes('Page Settings'))
  let box = head
  while (box && !box.querySelector('.pdoc-page-options-container')) box = box.parentElement
  while (box && !box.querySelector('[class*="dialog__footer"] button')) box = box.parentElement
  return box
})()`
const FOOTER_BUTTONS = `[...(${SETTINGS})?.querySelector('[class*="dialog__footer"]')?.querySelectorAll('button') || []].filter((b) => b.offsetParent)`
const CONFIRM = `${FOOTER_BUTTONS}.find((b) => /theme-primary/.test(b.className))`
const FIELD = (label) =>
  `[...(${SETTINGS})?.querySelectorAll('.pdoc-page-setting .item') || []].find((el) => (el.textContent || '').includes(${JSON.stringify(label)}))?.querySelector('input')`
const PRESET = (name) =>
  `[...(${SETTINGS})?.querySelectorAll('.pdoc-page-margin-inbuilt .item') || []].find((el) => el.textContent.trim() === ${JSON.stringify(name)})`
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const rowButton = (name) => `(() => {
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(name)}))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`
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

// Every sheet as drawn: its box, the column's edges from the paragraphs on it, its first and last line.
const GEOMETRY = `(() => {
  const host = document.querySelector('.pdoc-page-content')
  const sheets = [...host.querySelectorAll(':scope > .pdoc-page-sheet')].map((s) => s.getBoundingClientRect())
  const paras = [...host.querySelectorAll('.ProseMirror > p')].filter((p) => p.textContent.trim())
  const lines = []
  const range = document.createRange()
  for (const p of paras) {
    range.selectNodeContents(p)
    for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1) lines.push(r)
  }
  const inside = (r, s) => r.top >= s.top - 0.5 && r.bottom <= s.bottom + 0.5
  return sheets.map((s) => {
    const own = paras.map((p) => p.getBoundingClientRect()).filter((r) => r.top >= s.top - 0.5 && r.top < s.bottom)
    const mine = lines.filter((r) => inside(r, s))
    return {
      w: s.width, h: s.height,
      left: own.length ? Math.min(...own.map((r) => r.left)) - s.left : null,
      right: own.length ? s.right - Math.max(...own.map((r) => r.right)) : null,
      top: mine.length ? Math.min(...mine.map((r) => r.top)) - s.top : null,
      bottom: mine.length ? s.bottom - Math.max(...mine.map((r) => r.bottom)) : null,
      line: mine.length ? Math.max(...mine.map((r) => r.height)) : null,
      lines: mine.length,
    }
  })
})()`
const r1 = (x) => Math.round(x * 10) / 10
const holds = async (label, paper, margin) => {
  await t.waitForLayout({ still: 3, limit: 60 })
  const sheets = await evaluate(GEOMETRY)
  const scale = sheets[0].w / paper.width
  const shown = sheets.map((s) => `${r1(s.w / scale)}x${r1(s.h / scale)} cm, in ${r1(s.top / scale)}/${r1(s.right / scale)}/${r1((s.bottom ?? 0) / scale)}/${r1(s.left / scale)}`)
  console.log(`  ${label}: ${sheets.length} sheets; ${shown[0]} ... ${shown[shown.length - 1]}`)
  check(`${label}: more than one sheet, all with text`, sheets.length > 1 && sheets.every((s) => s.lines > 0), `${sheets.length} sheets`)
  check(`${label}: every sheet is ${paper.width} x ${paper.height} cm`, sheets.every((s) => Math.abs(s.w - sheets[0].w) < 0.5 && Math.abs(s.h / scale - paper.height) < 0.05), shown.join('; '))
  check(`${label}: the column is ${margin.left} cm in from the left of every sheet`, sheets.every((s) => Math.abs(s.left - margin.left * scale) <= 1.5), shown.join('; '))
  check(`${label}: and ${margin.right} cm in from the right`, sheets.every((s) => Math.abs(s.right - margin.right * scale) <= 1.5), shown.join('; '))
  check(`${label}: the first line of every sheet starts at the ${margin.top} cm top margin`, sheets.every((s) => s.top >= margin.top * scale - 1 && s.top < margin.top * scale + s.line), shown.join('; '))
  check(`${label}: no line of a full sheet comes into the ${margin.bottom} cm bottom margin`, sheets.slice(0, -1).every((s) => s.bottom >= margin.bottom * scale - 1), shown.join('; '))
}
// The Page Settings dialog, from the Page tab's Margins button.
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
const fieldValues = () => evaluate(`(() => {
  const items = [...(${SETTINGS})?.querySelectorAll('.pdoc-page-setting .item') || []]
  return Object.fromEntries(['Top:', 'Bottom:', 'Left:', 'Right:', 'Width:', 'Height:'].map((l) => [l, Number(items.find((el) => (el.textContent || '').includes(l))?.querySelector('input')?.value)]))
})()`)
const confirm = async () => {
  await click('Confirm', CONFIRM)
  await sleep(800)
}

const A4 = { width: 21, height: 29.7 }
console.log('\nA document of its own, typed over several sheets')
await click('the page', `document.querySelector('.ProseMirror p')`)
for (let i = 1; i <= 70; i += 1) {
  if (i > 1) await key('Enter')
  await type(`Kalimat nomor ${i} untuk mengisi halaman dengan baris yang cukup panjang agar membungkus ke baris berikutnya.`)
}
await holds('the defaults', A4, { top: 2.54, bottom: 2.54, left: 3.18, right: 3.18 })

console.log('\nThe Narrow preset in the Page Settings dialog')
check('the Margins button opens Page Settings', await openSettings())
check('which says it applies to every page of the document', /every page of the document/i.test(await evaluate(`(${SETTINGS})?.querySelector('.pdoc-page-section-scope')?.textContent || ''`)))
await click('the Narrow preset', PRESET('Narrow'))
await sleep(300)
const narrow = await fieldValues()
console.log(`  the fields show ${JSON.stringify(narrow)}`)
check('the preset fills the margin fields', narrow['Top:'] > 0 && narrow['Left:'] > 0 && narrow['Left:'] < 3.18, JSON.stringify(narrow))
await confirm()
await holds('Narrow', A4, { top: narrow['Top:'], bottom: narrow['Bottom:'], left: narrow['Left:'], right: narrow['Right:'] })

console.log('\nMargins typed into the fields')
const custom = { top: 3, bottom: 2, left: 4, right: 2.5 }
await openSettings()
await setField('Top:', custom.top)
await setField('Bottom:', custom.bottom)
await setField('Left:', custom.left)
await setField('Right:', custom.right)
await confirm()
await holds('typed margins', A4, custom)

console.log('\nA5 from the Size list')
const A5 = { width: 14.8, height: 21 }
await toPage()
const sizeHandle = `(${ribbonButton('page-size')})`
await click('the Size button', sizeHandle)
const a5 = `[...document.querySelectorAll('.pdoc-page-size-dropdown .pdoc-dropdown__item')].find((el) => el.offsetParent && el.querySelector('.label')?.textContent.trim() === 'A5')`
check('the Size list offers A5', await until(a5, { tries: 12 }))
await click('A5', a5)
await sleep(800)
await holds('A5', A5, custom)

console.log('\nA size typed into the dialog')
const typed = { width: 18, height: 25 }
await openSettings()
await setField('Width:', typed.width)
await setField('Height:', typed.height)
await confirm()
await holds('18 x 25 cm', typed, custom)

console.log('\nSaved, a new document, and opened again')
await click('the save status button', STATUS)
await until(button('Open Document...'))
const nameSpot = await t.centreOf(FILE_NAME)
await clickAt(nameSpot.x, nameSpot.y, { clickCount: 3 })
await type(DOC)
await sleep(300)
await click('Save', button('Save'))
await sleep(3000)
await clickAt(1500, 600)
await sleep(600)
const stored = await request('GET', `${STORAGE}/api/documents/load?id=${DOC}`)
// The storage server keeps the page settings beside the document, as `pageSettings`.
const page = stored.status === 200 ? JSON.parse(stored.body).document?.pageSettings : null
check('the server holds the paper and the margins as set', page && page.size?.width === typed.width && page.size?.height === typed.height &&
  ['top', 'bottom', 'left', 'right'].every((k) => page.margin?.[k] === custom[k]), JSON.stringify({ size: page?.size && { width: page.size.width, height: page.size.height }, margin: page?.margin }))
await click('the save status button', STATUS)
await until(button('New Document'))
await click('New Document', button('New Document'))
await sleep(600)
if (await until(dialogButton('Create New Document?', 'New Document'), { tries: 8 })) await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
await sleep(1500)
// Whatever New Document leaves, the page is set back to A4 and the default margins by hand, so that
// only the open can bring the saved paper and margins back: the open fills what a file lacks from the
// settings in effect.
await toPage()
await click('the Size button', sizeHandle)
const a4 = `[...document.querySelectorAll('.pdoc-page-size-dropdown .pdoc-dropdown__item')].find((el) => el.offsetParent && el.querySelector('.label')?.textContent.trim() === 'A4')`
check('the Size list offers A4', await until(a4, { tries: 12 }))
await click('A4', a4)
await sleep(500)
await openSettings()
await click('the Default preset', PRESET('Default'))
await sleep(300)
await confirm()
const reset = await evaluate(`(() => { const s = document.querySelector('.pdoc-page-content > .pdoc-page-sheet').getBoundingClientRect(); return s.height / s.width })()`)
check('the new document is on A4 again', Math.abs(reset - 29.7 / 21) < 0.005, String(reset))
await click('the save status button', STATUS)
await until(button('Open Document...'))
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
if (await until(dialogButton('Replace the current document?', 'Open Document'), { tries: 8 })) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
check('it opens', await until(`[...document.querySelectorAll('.ProseMirror > p')].length > 60`, { tries: 60 }))
await holds('opened again', typed, custom)

console.log('\nThe dialog\'s buttons say what they do')
await openSettings()
const labels = await evaluate(`${FOOTER_BUTTONS}.map((b) => b.textContent.trim())`)
check('neither button shows a translation key instead of a word', labels.length === 2 && labels.every((l) => l && !/^[a-z]+\.[a-z]+$/i.test(l)), JSON.stringify(labels))
await key('Escape')

await t.done('the paper and the margins set in Page Settings and the Size list hold on every sheet, and through a save and an open.')
