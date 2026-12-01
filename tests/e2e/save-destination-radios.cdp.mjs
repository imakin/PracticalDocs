/**
 * The three Save Destination radios stand one under another, each at the left edge of the popup's
 * content, under the "Save Destination:" title.
 *
 * The popup lays the radio group out as a column, but the group's own style is made for a row: it
 * centres its radios across the line and puts 24px after each one. So each radio was centred across
 * the popup and then pushed 12px to the left, and the three, being of different widths, stood at three
 * different places: measured at 1600px, 27px, 44px and 0px in from the title.
 *
 * Driven by the mouse: the status button opens the popup and closes it again. Checked at the window
 * sizes the editor is used at, from a wide screen down to a small laptop window. The checks read where
 * each radio, and the circle a click chooses it by, is drawn.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'save-destination-radios' })
const { check } = t

const STATUS = `document.querySelector('[data-testid="document-status"]')`
const POPUP = `[...document.querySelectorAll('.pdoc-document-status-container')].find((el) => el.offsetParent)`
const shown = async (expression) => {
  for (let i = 0; i < 50; i += 1) {
    if (await t.evaluate(`!!(${expression})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)) return true
    await sleep(200)
  }
  return false
}
// Where the title, each radio and each radio's circle are drawn.
const measure = () => t.evaluate(`(() => {
  const box = ${POPUP}
  if (!box) return null
  const popup = box.getBoundingClientRect()
  const title = box.querySelector('.pdoc-save-target-title').getBoundingClientRect()
  const radios = [...box.querySelectorAll('.pdoc-save-target-group .pdoc-radio')].map((el) => {
    const r = el.getBoundingClientRect()
    const circle = el.querySelector('.pdoc-radio__input')?.getBoundingClientRect()
    return { text: el.textContent.trim(), left: r.left, right: r.right, height: r.height, circle: circle?.left ?? null }
  })
  return { popupLeft: popup.left, popupRight: popup.right, viewport: innerWidth, title: title.left, radios }
})()`)
const near = (a, b) => a !== null && b !== null && Math.abs(a - b) < 0.5
const px = (n) => (n === null || n === undefined ? 'none' : `${Math.round((n) * 10) / 10}`)

for (const [width, height] of [[1600, 1000], [1366, 768], [1024, 768], [800, 600]]) {
  console.log(`\nAt ${width}x${height}`)
  await t.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, t.sessionId)
  await sleep(1200)
  await t.click('the save status button', STATUS)
  if (!(await shown(POPUP))) throw new Error('the save status popup did not open')
  await sleep(500)
  const m = await measure()
  const lefts = m.radios.map((r) => `${r.text} ${px(r.left - m.title)}`).join(', ')
  check('there are three radios', m.radios.length === 3, JSON.stringify(m.radios.map((r) => r.text)))
  check('each radio starts where the title starts', m.radios.every((r) => near(r.left, m.title)),
    `in from the title: ${lefts}`)
  check('each radio\'s circle starts there too', m.radios.every((r) => near(r.circle, m.title)),
    m.radios.map((r) => px(r.circle - m.title)).join(', '))
  check('each radio is one line, as high as the others', m.radios.every((r) => near(r.height, m.radios[0].height)),
    m.radios.map((r) => px(r.height)).join(', '))
  check('the popup is inside the window', m.popupLeft >= 0 && m.popupRight <= m.viewport,
    `${px(m.popupLeft)} to ${px(m.popupRight)} of ${m.viewport}`)
  if (width === 1600) await t.shoot('save-destination-radios.png')
  await t.click('the save status button', STATUS)
  await sleep(600)
}

await t.done('the three Save Destination radios stand at the left edge, under the title, at every size tried.')
