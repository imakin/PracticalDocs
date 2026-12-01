/**
 * The wait before the pages are laid out again is set by the writer, from the layout timing in the
 * status bar.
 *
 * The pagination engine waits for quiet after a change before it lays the document out: two seconds,
 * the value the writer asked for. They asked to set it themselves, to feel what the wait buys on a large
 * document. A click on "Layout ... ms" opens a small control beside it, outside the page, in seconds
 * with a step of 0.1, from 0 to 30 (the writer's choice). The value applies to the next change and is
 * kept in this browser across a reload.
 *
 * What is measured is the wait itself, as the writer would feel it: one character is typed with real key
 * events, and the time from that keystroke to the moment the status bar turns to "Layouting..." is read
 * from the page. The engine announces the layout when its wait ends, so that interval is the wait.
 *
 * Driven by the mouse and the keyboard: the layout timing, the number field, its + button, a click in
 * the page to close the control. Nothing is set in code. localStorage is put back by the harness.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'layout-delay' })
const { evaluate, call, sessionId, click, type, ctrl, check } = t

const TIMING = `document.querySelector('.pdoc-layout-timing')`
const CONTROL = `[...document.querySelectorAll('.pdoc-layout-delay')].find((el) => el.offsetParent)`
const FIELD = `${CONTROL}?.querySelector('input')`
const PLUS = `${CONTROL}?.querySelector('[class*="input-number__increase"]')`
const PARAGRAPH = `document.querySelector('.ProseMirror p')`

const until = async (expression, { tries = 60, every = 250 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
// The engine has answered and nothing is pending: the status bar carries a measurement, not
// "Layouting...". A settled answer schedules nothing more (adr/0027), so this is quiet.
const settled = () => until(`${TIMING} && !${TIMING}.classList.contains('working')`, { tries: 160 })

/**
 * A watcher in the page that only reads: when the last keystroke arrived, and when the status bar turned
 * to "Layouting...". Installed again after a reload, which drops it.
 */
const installWatcher = () => evaluate(`(() => {
  const w = { lastInput: 0, starts: [], working: false }
  window.__layoutDelayWatch = w
  document.addEventListener('beforeinput', () => { w.lastInput = performance.now() }, true)
  const look = () => {
    const el = document.querySelector('.pdoc-layout-timing')
    const working = !!el && el.classList.contains('working')
    if (working && !w.working) w.starts.push(performance.now())
    w.working = working
  }
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  look()
  return true
})()`)

/** One character typed with real key events, then the wait until the layout begins, in milliseconds. */
const typeOneAndTime = async () => {
  await evaluate(`(() => { window.__layoutDelayWatch.starts = []; return true })()`)
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', code: 'KeyX', text: 'x', windowsVirtualKeyCode: 88 }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88 }, sessionId)
  await until(`window.__layoutDelayWatch.starts.length > 0`, { tries: 200, every: 50 })
  const waited = await evaluate(`(() => {
    const w = window.__layoutDelayWatch
    return w.starts.length && w.lastInput ? Math.round(w.starts[0] - w.lastInput) : null
  })()`)
  await settled()
  return waited
}
// The engine's own timer: never early, and late only by the time a busy thread takes to reach it. The
// document here is a few characters long, so the thread is free.
const near = (waited, expected) => waited !== null && waited >= expected - 5 && waited <= expected + 400

const openControl = async () => {
  await click('the layout timing in the status bar', TIMING)
  return until(CONTROL, { tries: 20 })
}
const fieldText = () => evaluate(`${FIELD}?.value ?? null`)
/** The number typed into the field the way a hand does it: click, select what is there, type. */
const typeIntoField = async (text) => {
  await click('the wait field', FIELD)
  await ctrl('a', 'selectAll')
  await type(text)
  await sleep(200)
}
// A click in the page closes the control, as any click outside a popup does, and puts the caret back.
const closeByClickingThePage = async () => {
  await click('the paragraph', PARAGRAPH)
  await until(`!(${CONTROL})`, { tries: 20 })
  await sleep(200)
}

check('the layout timing is in the status bar', await settled())
await installWatcher()
await click('the paragraph', PARAGRAPH)

console.log('\nCase A: before anything is set, a keystroke waits the default two seconds')
const first = await typeOneAndTime()
check('the layout began about 2 s after the keystroke', near(first, 2000), `${first} ms`)

console.log('\nCase B: a click on the layout timing opens the control, outside the page')
const opened = await openControl()
check('the control opens from the layout timing', opened)
if (!opened) {
  await t.shoot('layout-delay-no-control.png')
  check('the remaining cases could run', false, 'there is no control to set the wait in')
  await t.done('unreachable')
}
const where = await evaluate(`(() => {
  const el = ${CONTROL}
  return { inPage: !!el.closest('.pdoc-page-content, .ProseMirror'), text: el.textContent.replace(/\\s+/g, ' ').trim() }
})()`)
check('it is not inside the page', !where.inPage, where.text)
check('it shows the current wait, 2.0 seconds', (await fieldText()) === '2.0', JSON.stringify(await fieldText()))
await t.shoot('layout-delay-control.png')

console.log('\nCase C: set 4 seconds by typing; the next keystroke waits 4 s, not 2')
await typeIntoField('4')
await closeByClickingThePage()
const longer = await typeOneAndTime()
check('the layout began about 4 s after the keystroke', near(longer, 4000), `${longer} ms`)
check('which is not the old two seconds', longer !== null && longer > 3000, `${longer} ms`)

console.log('\nCase D: set 0.5 by typing, then the + button twice; the next keystroke waits 0.7 s')
check('the control opens again', await openControl())
check('it shows the 4.0 just set', (await fieldText()) === '4.0', JSON.stringify(await fieldText()))
await typeIntoField('0.5')
await click('the + button', PLUS)
await click('the + button', PLUS)
check('the field reads 0.7', (await fieldText()) === '0.7', JSON.stringify(await fieldText()))
await closeByClickingThePage()
const shorter = await typeOneAndTime()
check('the layout began about 0.7 s after the keystroke', near(shorter, 700), `${shorter} ms`)
check('which is not the old two seconds', shorter !== null && shorter < 1500, `${shorter} ms`)

console.log('\nCase E: after a reload the wait is still 0.7 s, shown and kept')
await t.reload()
check('the layout timing is back after the reload', await settled())
await installWatcher()
check('the control opens after the reload', await openControl())
check('it shows 0.7', (await fieldText()) === '0.7', JSON.stringify(await fieldText()))
await closeByClickingThePage()
const reloaded = await typeOneAndTime()
check('the layout began about 0.7 s after the keystroke', near(reloaded, 700), `${reloaded} ms`)

await t.done('the wait before the next layout is set from the layout timing, applies at once and survives a reload.')
