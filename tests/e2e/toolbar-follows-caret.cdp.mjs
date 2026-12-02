/**
 * Bold lights up at once when the caret is put into bold text, and goes out at once when it leaves.
 *
 * The toolbar learned about a click two animation frames after it, through `@tiptap/vue-3`'s reactive
 * state, and then waited for every button whose answer it had to work out again. On the writer's thesis,
 * with the CPU slowed four times, Bold lit up 0.3 to 0.4 s after the click. It is now told as soon as
 * the click's transaction has been applied, and only buttons whose answer changed are redrawn, so Bold
 * changes before the next frame is painted.
 *
 * What is measured is the order of three things in the page: the selection changing, the Bold button's
 * class changing, and the animation frames. Bold must change before the first frame after the selection
 * changed. That is an order, not a number of milliseconds, so it does not depend on how fast the
 * machine is.
 *
 * Also checked, because the same change stopped every toolbar button from listening for clicks outside
 * a popup it does not have open: a popup still closes on a click in the page, and not on a click inside
 * it.
 *
 * Driven by the keyboard and the mouse: the words typed, Ctrl+B on and off, clicks into the words, the
 * Insert tab, the Divider button. localStorage is put back by the harness.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'toolbar-follows-caret' })
const { evaluate, call, sessionId, click, mouse, ctrl, check, byText } = t

const keys = async (text) => {
  for (const ch of text) {
    const code = ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}`
    const keyCode = ch === ' ' ? 32 : ch.toUpperCase().charCodeAt(0)
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code, text: ch, windowsVirtualKeyCode: keyCode }, sessionId)
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code, windowsVirtualKeyCode: keyCode }, sessionId)
  }
}

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await keys('plain words here ')
await ctrl('b', null)
await keys('strongword')
await ctrl('b', null)
await keys(' more plain words')
await sleep(2500)

const BOLD = `document.querySelector('.pdoc-toolbar-container use[href="#pdoc-icon-bold"], .pdoc-toolbar-container use[*|href="#pdoc-icon-bold"]')?.closest('button')`
check('the Bold button is in the toolbar', await evaluate(`!!(${BOLD})`))

// A watcher in the page that only reads: selection changes, Bold's class, and animation frames.
await evaluate(`(() => {
  const W = window.__caretWatch = { events: [] }
  const now = () => performance.now()
  document.addEventListener('selectionchange', () => W.events.push(['selection', now()]))
  const button = ${BOLD}
  new MutationObserver(() => W.events.push([button.classList.contains('active') ? 'bold on' : 'bold off', now()]))
    .observe(button, { attributes: true, attributeFilter: ['class'] })
  const frame = () => { W.events.push(['frame', now()]); requestAnimationFrame(frame) }
  requestAnimationFrame(frame)
  return true
})()`)

// The middle of a word on screen, found by its text; one Range, made once.
const spotIn = (word) => evaluate(`(() => {
  const walk = document.createTreeWalker(document.querySelector('.ProseMirror'), NodeFilter.SHOW_TEXT, null)
  let node
  while ((node = walk.nextNode())) {
    const at = node.textContent.indexOf(${JSON.stringify(word)})
    if (at < 0) continue
    window.__caretRange = window.__caretRange || document.createRange()
    window.__caretRange.setStart(node, at + 3)
    window.__caretRange.setEnd(node, at + 4)
    const r = window.__caretRange.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  }
  return null
})()`)

// A click into a word; then, from the page's own record, whether Bold changed as expected and how many
// frames were painted between the selection changing and Bold changing.
const clickInto = async (word, expected) => {
  const at = await spotIn(word)
  await mouse('mouseMoved', at.x, at.y)
  await sleep(300)
  await evaluate(`(() => { window.__caretWatch.events.length = 0; return true })()`)
  await mouse('mousePressed', at.x, at.y, 'left', 1)
  await mouse('mouseReleased', at.x, at.y, 'left', 1)
  await sleep(800)
  return evaluate(`(() => {
    const E = window.__caretWatch.events
    const selection = E.find(([name]) => name === 'selection')
    const bold = E.find(([name]) => name === ${JSON.stringify(expected)})
    if (!selection || !bold) return { selection: !!selection, bold: !!bold }
    const framesBetween = E.filter(([name, at]) => name === 'frame' && at > selection[1] && at < bold[1]).length
    return { selection: true, bold: true, framesBetween, ms: Math.round(bold[1] - selection[1]) }
  })()`)
}

console.log('\nCase A: the caret put into bold text lights Bold up before the next frame')
await clickInto('here', 'bold off')
const into = await clickInto('strongword', 'bold on')
check('Bold lights up', into.bold, JSON.stringify(into))
check('before a frame is painted after the click moved the caret', into.framesBetween === 0, JSON.stringify(into))

console.log('\nCase B: the caret put back into plain text puts Bold out before the next frame')
const out = await clickInto('more', 'bold off')
check('Bold goes out', out.bold, JSON.stringify(out))
check('before a frame is painted after the click moved the caret', out.framesBetween === 0, JSON.stringify(out))

console.log('\nCase C: a toolbar popup still closes on a click in the page, and not on a click inside it')
await click('the Insert tab', byText('.pdoc-ribbon-tabs-item', 'Insert'))
await sleep(400)
const DIVIDER = `document.querySelector('.pdoc-toolbar-container use[href="#pdoc-icon-hr"], .pdoc-toolbar-container use[*|href="#pdoc-icon-hr"]')?.closest('button')`
const POPUP = `[...document.querySelectorAll('.pdoc-page-divider-dropdown')].find((el) => el.offsetParent)`
await click('the Divider button', DIVIDER)
await sleep(500)
check('the Divider popup opens', await evaluate(`!!(${POPUP})`))
await click('the popup title', `${POPUP}?.querySelector('.pdoc-page-divider-item-title')`)
await sleep(400)
check('a click inside it leaves it open', await evaluate(`!!(${POPUP})`))
await click('the page', `document.querySelector('.ProseMirror p')`)
await sleep(600)
check('a click in the page closes it', await evaluate(`!(${POPUP})`))

await t.done('Bold follows the caret before the next frame, and popups still close on a click outside.')
