/**
 * The time since the last save moves on while it is on screen, and showing it leaves nothing running.
 *
 * Two things went wrong together:
 *
 * - `timeAgo()` is called from the toolbar's template, so on every redraw, and it made a new
 *   `useTimeAgoIntl` each time. Each started a 30 s timer nothing ever stopped: two more timers with
 *   every redraw of the toolbar, and the words moved on only when one of them fired. With the popup
 *   open, "2 seconds ago" stood for 30 s, then jumped to "32 seconds ago".
 * - Each save read the time with `useTimestamp`, which keeps its value current with an animation-frame
 *   loop. Made outside any component's setup, nothing stopped it: every save added a loop running
 *   sixty times a second for as long as the page was open.
 *
 * Driven by the mouse: the status button, the Local Storage radio and Save. Saving to Local Storage
 * writes only to this browser's localStorage, which the harness puts back at the end. The checks read
 * the words drawn in the popup and on the status button. To count what is left running, the page's
 * `setInterval`, `clearInterval` and `requestAnimationFrame` are wrapped with counters before the
 * editor loads; nothing else about the page is touched.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'save-status-time-moves-on' })
const { check } = t

// The counters, in place before the editor's own code runs.
await t.call('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    const live = new Set()
    const setI = window.setInterval.bind(window), clearI = window.clearInterval.bind(window)
    const raf = window.requestAnimationFrame.bind(window)
    window.setInterval = function (fn, ms, ...rest) { const id = setI(fn, ms, ...rest); live.add(id); return id }
    window.clearInterval = function (id) { live.delete(id); return clearI(id) }
    window.__pdocFrames = 0
    window.requestAnimationFrame = function (fn) { window.__pdocFrames += 1; return raf(fn) }
    window.__pdocIntervals = () => live.size
  })()`,
}, t.sessionId)
await t.reload()

const STATUS = `document.querySelector('[data-testid="document-status"]')`
const POPUP = `[...document.querySelectorAll('.pdoc-document-status-container')].find((el) => el.offsetParent)`
const savedRow = () => t.evaluate(`(${POPUP})?.children[1]?.textContent.replace(/\\s+/g, ' ').trim() ?? null`)
const buttonText = () => t.evaluate(`(${STATUS})?.textContent.replace(/\\s+/g, ' ').trim() ?? null`)
const intervals = () => t.evaluate('window.__pdocIntervals()')
// Animation-frame requests a second, over three quiet seconds.
const framesPerSecond = async () => {
  const before = await t.evaluate('window.__pdocFrames')
  await sleep(3000)
  return Math.round(((await t.evaluate('window.__pdocFrames')) - before) / 3)
}
const shown = async (expression) => {
  for (let i = 0; i < 50; i += 1) {
    if (await t.evaluate(`!!(${expression})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)) return true
    await sleep(200)
  }
  return false
}
const openPopup = async () => {
  await t.click('the save status button', STATUS)
  if (!(await shown(POPUP))) throw new Error('the save status popup did not open')
  await sleep(400)
}
const save = async () => {
  await openPopup()
  await t.click('the Save button', `[...document.querySelectorAll('.pdoc-document-button-container button')].find((el) => el.textContent.trim() === 'Save')`)
  // Save closes the popup.
  await sleep(2000)
}
// The words after the label, or after "Saved at" on the button.
const timeIn = (text) => String(text ?? '').replace(/^Saved at:? */, '')

console.log('\nNothing runs on every frame before a save')
await sleep(2000)
const idle = await framesPerSecond()
check('no animation-frame loop runs while nothing moves', idle < 30, `${idle} a second`)

console.log('\nThe time moves on while the popup is open')
await openPopup()
await t.click('the Local Storage radio', `[...document.querySelectorAll('.pdoc-save-target-group label')].find((el) => el.textContent.trim() === 'Local Storage')`)
await sleep(400)
await t.click('the save status button, to close the popup', STATUS)
await sleep(600)
await save()
await openPopup()
const first = { row: await savedRow(), button: await buttonText() }
await sleep(6000)
const second = { row: await savedRow(), button: await buttonText() }
await sleep(6000)
const third = { row: await savedRow(), button: await buttonText() }
const rows = [first, second, third].map((s) => s.row)
const buttons = [first, second, third].map((s) => s.button)
check('the popup row moved on in the first six seconds', timeIn(second.row) !== timeIn(first.row), JSON.stringify(rows))
check('and again in the next six', timeIn(third.row) !== timeIn(second.row), JSON.stringify(rows))
check('the status button moved on with it', timeIn(second.button) !== timeIn(first.button) && timeIn(third.button) !== timeIn(second.button),
  JSON.stringify(buttons))
check('the popup and the button show the same time', timeIn(third.row) === timeIn(third.button),
  `${JSON.stringify(third.row)} / ${JSON.stringify(third.button)}`)
await t.shoot('save-status-time-moves-on.png')

console.log('\nRedrawing the toolbar starts nothing new')
const before = await intervals()
// Each click opens or closes the popup, and the toolbar is drawn again.
for (let i = 0; i < 20; i += 1) {
  await t.click('the save status button', STATUS)
  await sleep(400)
}
await sleep(1000)
const after = await intervals()
check('the count of live intervals is the same after twenty redraws', after === before, `${before} before, ${after} after`)

console.log('\nSaving leaves nothing running')
if (await t.evaluate(`!!(${POPUP})`)) {
  await t.click('the save status button, to close the popup', STATUS)
  await sleep(600)
}
await save()
await save()
await sleep(1500)
const busy = await framesPerSecond()
check('after three saves no animation-frame loop runs', busy < 30, `${busy} a second (one loop is about 60)`)
const afterSaves = await intervals()
// Not more: a save may also stop the autosave timer.
check('and no interval was left behind by the saves', afterSaves <= after, `${after} before the saves, ${afterSaves} after`)

await t.done('the time since the save moves on while it is shown, and showing it or saving leaves nothing running.')
