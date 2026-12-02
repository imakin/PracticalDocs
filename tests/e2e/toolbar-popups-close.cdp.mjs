/**
 * Five toolbar popups close on a click in the page and stay open on a click inside them: Symbol,
 * Chinese Date, Page Numbers, Watermark and Zoom.
 *
 * They were seen to stay open when the page was clicked. They hang down over the top of the page, and
 * the spot a test clicks as "the page", the start of the first paragraph, lies under Symbol, Page
 * Numbers, Watermark and the Chinese Date list, and on Zoom's edge: a click there is a click inside the
 * popup, which keeps it open as it keeps every other popup open. A click on the page beside them closes
 * them. This test holds both halves. The page is clicked at two spots taken from the open popup's own
 * box, just to its right on the line it covers and just below it, each checked to be the page before
 * the click, the popup opened again in between. The click inside is on a spot of the popup that does
 * nothing, and the document is checked to be unchanged by it.
 *
 * Symbol, Page Numbers and Watermark are the toolbar's own popups, closed by the button's click-outside
 * listener; Chinese Date and Zoom are dropdown lists, closed by the dropdown itself.
 *
 * Driven by the mouse only: the ribbon tab, the button, a spot inside, the page. localStorage is put
 * back by the harness.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'toolbar-popups-close' })
const { evaluate, click, clickAt, check, byText } = t

const BUTTON = (label) =>
  `[...document.querySelectorAll('.pdoc-toolbar-container .pdoc-button-text')]` +
  `.find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(label)})?.closest('button')`
// A popup on screen. A closed one can stay in the page, hidden, for its leaving transition; a tooltip
// is a popup too, so each popup is told by what it holds.
const POPUP = ({ holds, item }) => `[...document.querySelectorAll('.pdoc-popup')].find((el) => {
  const r = el.getBoundingClientRect(), s = getComputedStyle(el)
  if (!(r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden')) return false
  if (!el.querySelector(${JSON.stringify(holds)})) return false
  return ${item ? `[...el.querySelectorAll('.pdoc-dropdown__item')].some((i) => new RegExp(${JSON.stringify(item)}).test(i.textContent.trim()))` : 'true'}
})`
const isOpen = async (c) => !!(await evaluate(`!!(${POPUP(c)})`))
const pageText = () => evaluate(`document.querySelector('.ProseMirror').textContent`)

const CASES = [
  // `plain`: an element inside the popup that a click does nothing to. For the dropdown lists there is
  // none but the list's own padding, so `plain` is null and its corner is clicked.
  { label: 'Symbol', tab: 'Insert', holds: '.pdoc-symbols-container', plain: '.pdoc-symbols-group-title' },
  { label: 'Chinese Date', tab: 'Insert', holds: '.pdoc-dropdown__menu', item: '^\\d{4}-\\d{1,2}-\\d{1,2}$', plain: null },
  { label: 'Page Numbers', tab: 'Page', holds: '.pdoc-page-number-panel', plain: '.pdoc-page-number-field label' },
  { label: 'Watermark', tab: 'Page', holds: '.pdoc-watermark-container', plain: '.pdoc-watermark-type-title' },
  { label: 'Zoom', tab: 'View', holds: '.pdoc-dropdown__menu', item: '^100%$', plain: null },
]

/** A spot inside the open popup that a click does nothing to, checked to be on that spot. */
const insideSpot = (c) => evaluate(`(() => {
  const popup = ${POPUP(c)}
  const el = popup?.querySelector(${JSON.stringify(c.plain ?? c.holds)})
  if (!el) return null
  const r = el.getBoundingClientRect()
  const x = Math.round(${c.plain ? 'r.left + Math.min(r.width / 2, 40)' : 'r.left + 4'})
  const y = Math.round(${c.plain ? 'r.top + r.height / 2' : 'r.top + 4'})
  const at = document.elementFromPoint(x, y)
  return { x, y, on: at === el || el.contains(at) }
})()`)

/**
 * A spot on the page just outside the open popup, taken from the popup's own box: `beside` is 30 px to
 * its right at the height of the first paragraph, the line the popup covers; `below` is 30 px under its
 * bottom edge. Checked to be the page itself and no popup.
 */
const OUTSIDE = 30
const pageSpot = (c, where) => evaluate(`(() => {
  const popup = (${POPUP(c)})?.getBoundingClientRect()
  if (!popup) return null
  const para = document.querySelector('.ProseMirror p').getBoundingClientRect()
  const [x0, y0] = ${JSON.stringify(where)} === 'beside'
    ? [popup.right + ${OUTSIDE}, para.top + para.height / 2]
    : [popup.left + ${OUTSIDE}, popup.bottom + ${OUTSIDE}]
  const x = Math.round(x0), y = Math.round(y0)
  const at = document.elementFromPoint(x, y)
  return { x, y, page: !!(at && at.closest('.ProseMirror') && !at.closest('.pdoc-popup')) }
})()`)
const open = async (c) => {
  if (await isOpen(c)) return true
  await click(`the ${c.label} button`, BUTTON(c.label))
  await sleep(600)
  return isOpen(c)
}

for (const c of CASES) {
  console.log(`\n${c.label}, on the ${c.tab} tab`)
  await click(`the ${c.tab} tab`, byText('.pdoc-ribbon-tabs-item', c.tab))
  await sleep(400)
  check(`the ${c.label} button is in the toolbar`, await evaluate(`!!(${BUTTON(c.label)})`))
  const opened = await open(c)
  check(`its button opens the ${c.label} popup`, opened)
  if (!opened) continue

  const inside = await insideSpot(c)
  check('a spot inside it that does nothing is found', inside?.on, JSON.stringify(inside))
  if (inside?.on) {
    const before = await pageText()
    await clickAt(inside.x, inside.y)
    await sleep(500)
    check('a click inside it leaves it open', await isOpen(c), `at ${inside.x},${inside.y}`)
    check('and leaves the document as it was', (await pageText()) === before)
  }

  for (const where of ['beside', 'below']) {
    if (!(await open(c))) {
      check(`it opens again before the click ${where} it`, false)
      break
    }
    const spot = await pageSpot(c, where)
    check(`the spot ${OUTSIDE} px ${where} it is the page`, spot?.page, JSON.stringify(spot))
    if (!spot?.page) continue
    await clickAt(spot.x, spot.y)
    await sleep(600)
    check(`a click in the page ${where} it closes it`, !(await isOpen(c)), `at ${spot.x},${spot.y}`)
  }
  // A popup left open would cover the next one: close it by its own button.
  if (await isOpen(c)) {
    await click(`the ${c.label} button`, BUTTON(c.label))
    await sleep(500)
  }
}

await t.done('Symbol, Chinese Date, Page Numbers, Watermark and Zoom close on a click in the page and stay open on a click inside.')
