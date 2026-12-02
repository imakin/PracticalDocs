/**
 * Scrolling the page does not rebuild the contents, and the contents shows the same after a scroll.
 *
 * The TableOfContents extension rebuilt its heading store on every scroll event of the page: it read
 * the position of every heading again to work out which ones the page had scrolled past, and handed
 * out a new list, so the contents block in the document and the document map rebuilt themselves at the
 * next transaction. Nothing in the editor reads what it worked out. On the writer's thesis, with the
 * CPU slowed four times, that rebuild was 110 ms of the first click after a scroll.
 *
 * Checked: after one wheel gesture that scrolls the page, the heading store still holds the very
 * entries it held before (read from the editor, never driven through it), and after a click in the
 * page the contents block and the floating contents list the same rows, with the same page numbers,
 * as before the scroll.
 *
 * Driven by the mouse and the keyboard: the lines typed, the heading cards, the Insert tab's Document
 * Map button, the wheel, a click in the page. localStorage is put back by the harness.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'contents-scroll' })
const { evaluate, click, type, key, check, wheel, byText } = t

const SECTIONS = [['Bab Satu', 1], ['Latar Belakang', 2], ['Bab Dua', 1], ['Tinjauan', 2], ['Bab Tiga', 1], ['Metode', 2]]
const FILLER = 12

await click('the empty page', `document.querySelector('.ProseMirror p')`)
const lines = SECTIONS.flatMap(([title]) => [
  title,
  ...Array.from({ length: FILLER }, (_, i) => `${title}, baris ${i + 1} dari bagian ini, cukup panjang untuk satu baris penuh.`),
])
for (let i = 0; i < lines.length; i += 1) {
  await type(lines[i])
  if (i < lines.length - 1) await key('Enter')
  await sleep(15)
}
await t.waitForLayout()

const lineFor = (title) => `[...document.querySelectorAll('.ProseMirror p')].find((el) => (el.textContent || '').trim() === ${JSON.stringify(title)})`
const card = (level) => `[...document.querySelectorAll('.pdoc-heading-container .card')].find((el) => el.offsetParent && (el.textContent || '').trim().startsWith('Title ${level} (H${level})'))`
for (const [title, level] of SECTIONS) {
  await click(`the line "${title}"`, lineFor(title))
  await click(`the Title ${level} card`, card(level))
  await sleep(250)
}
await t.waitForLayout()
check('the headings were made', (await evaluate(`document.querySelectorAll('.ProseMirror [data-toc-id]').length`)) === SECTIONS.length)

await click('the first heading', `[...document.querySelectorAll('.ProseMirror h1')].find((el) => (el.textContent || '').includes('Bab Satu'))`)
await key('Home')
await click('the Insert tab', byText('.pdoc-ribbon-tabs-item', 'Insert'))
await sleep(500)
await click('the Document Map button', `[...document.querySelectorAll('.pdoc-toolbar-container button')].find((b) => b.offsetParent && (b.textContent || '').trim() === 'Document Map')`)
await t.waitForLayout()

const shown = () => evaluate(`({
  block: [...document.querySelectorAll('.pdoc-node-toc .pdoc-toc-item-row')].map((el) => el.textContent.replace(/\\s+/g, ' ').trim()),
  floating: [...document.querySelectorAll('.pdoc-floating-contents-row')].map((el) => el.textContent.replace(/\\s+/g, ' ').trim()),
})`)
const before = await shown()
check('the contents block lists the headings', before.block.length === SECTIONS.length, JSON.stringify(before.block))
check('so does the floating contents', before.floating.length === SECTIONS.length, JSON.stringify(before.floating))

// The heading store as it is, kept in the page to compare with after the scroll. Read, never driven.
await evaluate(`(() => { window.__contentsBefore = [...window.__ed.storage.tableOfContents.content]; return true })()`)

console.log('\nCase A: one wheel gesture scrolls the page, and the heading store is the same')
const scroller = `document.querySelector('.pdoc-zoomable-container')`
const topBefore = await evaluate(`${scroller}.scrollTop`)
const spot = await evaluate(`(() => { const r = ${scroller}.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
await t.mouse('mouseMoved', spot.x, spot.y)
await sleep(200)
await wheel(spot.x, spot.y, 600)
await sleep(800)
const topAfter = await evaluate(`${scroller}.scrollTop`)
check('the page scrolled', topAfter > topBefore, `${topBefore} -> ${topAfter}`)
const same = await evaluate(`(() => {
  const now = window.__ed.storage.tableOfContents.content
  const was = window.__contentsBefore
  return { length: [was.length, now.length], sameEntries: now.length === was.length && now.every((item, i) => item === was[i]) }
})()`)
check('the heading store holds the same entries: the scroll rebuilt nothing', same.sameEntries, JSON.stringify(same))

console.log('\nCase B: after a click in the page, the contents shows what it showed before the scroll')
await click('a line of the page', `[...document.querySelectorAll('.ProseMirror p')].find((el) => el.offsetParent && el.getBoundingClientRect().top > 200 && el.getBoundingClientRect().bottom < 800)`)
await sleep(1500)
const after = await shown()
check('the contents block lists the same rows', JSON.stringify(after.block) === JSON.stringify(before.block), JSON.stringify(after.block))
check('the floating contents lists the same rows', JSON.stringify(after.floating) === JSON.stringify(before.floating), JSON.stringify(after.floating))

await t.done('a scroll rebuilds nothing, and the contents is the same after it.')
