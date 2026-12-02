/**
 * The Markdown switch in the Home tab turns Markdown mode off and on, and the choice survives the
 * reload the switch asks for.
 *
 * Markdown mode is what makes typed shorthand into formatting: "- " at the start of a line makes a
 * bulleted list, "# " a heading, "**" around words bold. The switch asks for confirmation and reloads
 * the page, because the editor reads the mode when it is made. It wrote the choice into its own copy of
 * the document state, which nothing keeps across a reload (`useState('document')` stopped persisting in
 * `996ace0`), so the editor came back in Markdown mode every time: the switch did nothing.
 *
 * What is checked is the mode itself, by typing "- item" at the start of an empty line in a fresh
 * document after each reload: in Markdown mode that is a bulleted list item, without it the line keeps
 * the characters as typed. And the button, which must show the mode the editor is in.
 *
 * Driven by the mouse and the keyboard: the Markdown button, the confirmation's Switch Now, the page,
 * the keys. The choice is kept in this browser's localStorage; the harness puts localStorage back.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'markdown-mode-switch' })
const { evaluate, call, sessionId, click, check, byText } = t

const MARKDOWN = `[...document.querySelectorAll('.pdoc-toolbar-container button')].find((b) => b.offsetParent && b.querySelector('.pdoc-button-text')?.textContent.trim() === 'Markdown')`
const SWITCH = `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && /Markdown/.test(el.textContent || ''))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === 'Switch Now')
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`

const press = async (key, code, keyCode, text) => {
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode }, sessionId)
}
// "- item" typed at the start of the empty first line, then what the page made of it.
const typeListShorthand = async () => {
  await click('the empty page', `document.querySelector('.ProseMirror p')`)
  await press('-', 'Minus', 189, '-')
  await press(' ', 'Space', 32, ' ')
  for (const ch of 'item') await press(ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), ch)
  await sleep(500)
  return evaluate(`(() => {
    const pm = document.querySelector('.ProseMirror')
    return {
      listItem: [...pm.querySelectorAll('ul li')].some((li) => (li.textContent || '').includes('item')),
      typedAsText: [...pm.querySelectorAll('p')].some((p) => (p.textContent || '').trim() === '- item'),
    }
  })()`)
}
const buttonOn = () => evaluate(`(() => { const b = ${MARKDOWN}; return b ? b.classList.contains('active') : null })()`)
const flip = async () => {
  await click('the Home tab', byText('.pdoc-ribbon-tabs-item', 'Home'))
  await click('the Markdown button', MARKDOWN)
  await sleep(600)
  const asked = await evaluate(`!!(${SWITCH})`)
  await evaluate(`(() => { window.__pdocOldPage = true; return true })()`)
  if (asked) await click('Switch Now', SWITCH)
  await t.waitForEditor()
  await sleep(800)
  return asked
}

console.log('\nCase A: Markdown mode is on to begin with')
check('the Markdown button is in the Home tab', (await buttonOn()) !== null)
check('it shows the mode on', (await buttonOn()) === true)
const first = await typeListShorthand()
check('"- item" at the start of a line makes a list item', first.listItem, JSON.stringify(first))

console.log('\nCase B: switched off, and the page reloaded, it is off')
check('the switch asks before it reloads', await flip())
check('the button shows the mode off', (await buttonOn()) === false)
const off = await typeListShorthand()
check('"- item" stays as typed', off.typedAsText && !off.listItem, JSON.stringify(off))

console.log('\nCase C: switched on again, and reloaded, it is on')
check('the switch asks before it reloads', await flip())
check('the button shows the mode on', (await buttonOn()) === true)
const on = await typeListShorthand()
check('"- item" makes a list item again', on.listItem, JSON.stringify(on))

await t.done('the Markdown switch turns Markdown mode off and on, across the reload it asks for.')
