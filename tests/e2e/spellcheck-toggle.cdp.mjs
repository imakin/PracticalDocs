/**
 * The spell check button in the status bar switches the browser's spell check in the page.
 *
 * The button and the page read the same setting, `enableSpellcheck` of the document state. That state
 * came from `useState('document')`, and since it stopped persisting (`996ace0`) every call returns a
 * ref of its own: the button flipped the status bar's copy, which redrew the button, while the page
 * kept reading the editor component's copy. So the button looked as if it worked and the page went on
 * being spell checked.
 *
 * The browser decides from the `spellcheck` attribute, which the editor puts on the element around the
 * text and which the text inherits, so that is what is read: the effective `spellcheck` of the
 * ProseMirror element, as the browser answers it.
 *
 * The choice is kept in this browser, as the Markdown switch's is. Case D turns spell check off and
 * reloads the page, and it is still off, on the button and in the page; then on, and reloaded, on.
 *
 * Driven by the mouse: the button, clicked, then clicked again, and the page reloaded. localStorage,
 * where the choice is kept, is put back by the harness.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'spellcheck-toggle' })
const { evaluate, click, check } = t

const BUTTON = `document.querySelector('.pdoc-status-bar use[href*="spellcheck"], .pdoc-status-bar use[*|href*="spellcheck"]')?.closest('button')`

const read = () => evaluate(`(() => {
  const button = ${BUTTON}
  const text = document.querySelector('.ProseMirror')
  return {
    button: !!button,
    active: !!button && button.classList.contains('active'),
    page: text ? text.spellcheck : null,
  }
})()`)

console.log('\nCase A: as the editor opens, spell check is on, on the button and in the page')
const start = await read()
check('the status bar has a spell check button', start.button, JSON.stringify(start))
check('the button shows it on', start.active, JSON.stringify(start))
check('and the page is spell checked', start.page === true, JSON.stringify(start))
if (!start.button) await t.done('unreachable')

console.log('\nCase B: one click turns it off, on the button and in the page')
await click('the spell check button', BUTTON)
await sleep(400)
const off = await read()
check('the button shows it off', !off.active, JSON.stringify(off))
check('and the page is no longer spell checked', off.page === false, JSON.stringify(off))

console.log('\nCase C: a second click turns it back on')
await click('the spell check button', BUTTON)
await sleep(400)
const on = await read()
check('the button shows it on again', on.active, JSON.stringify(on))
check('and the page is spell checked again', on.page === true, JSON.stringify(on))

console.log('\nCase D: turned off, it stays off when the page is reloaded; turned on, it stays on')
await click('the spell check button', BUTTON)
await sleep(400)
await t.reload()
for (let i = 0; i < 30 && !(await read()).button; i += 1) await sleep(300)
const reloadedOff = await read()
check('after the reload the button still shows it off', reloadedOff.button && !reloadedOff.active, JSON.stringify(reloadedOff))
check('and the page is still not spell checked', reloadedOff.page === false, JSON.stringify(reloadedOff))
await click('the spell check button', BUTTON)
await sleep(400)
await t.reload()
for (let i = 0; i < 30 && !(await read()).button; i += 1) await sleep(300)
const reloadedOn = await read()
check('turned on and reloaded, the button shows it on', reloadedOn.active, JSON.stringify(reloadedOn))
check('and the page is spell checked', reloadedOn.page === true, JSON.stringify(reloadedOn))

await t.done('the spell check button switches spell check in the page, and the choice outlasts a reload.')
