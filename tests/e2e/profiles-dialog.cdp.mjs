/**
 * The Profiles dialog offers a choice, not a setting.
 *
 * Its list is where a profile is found and opened. It used to carry a numbering switch on every row,
 * so a profile's numbering could be turned on or off from a list that exists for choosing which
 * profile to look at - a setting changed without the thing it belongs to ever being opened. The
 * switch is in the edit dialog now, where every other decision about the profile is made, and the
 * list states the numbering state as text instead.
 *
 * Driven by the mouse and the keyboard, as a writer would: a chapter and a section typed and made
 * headings with the Home tab's heading cards; the Profiles dialog opened from the cards' arrow; the
 * Title 2 profile opened with its edit button, its numbering switched off and saved; the list read
 * again, the edit dialog opened again, and the page looked at. The profiles are the editor's built-in
 * ones (`defaultProfiles`), so the browser's own cannot change the outcome. localStorage is put back by
 * the harness.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'profiles-dialog', defaultProfiles: true })
const { evaluate, click, type, key, check } = t

const CARD = (name) =>
  `[...document.querySelectorAll('.pdoc-toolbar-headding .pdoc-heading-container .card')]` +
  `.find((c) => c.offsetParent && c.querySelector('.title')?.textContent.trim() === ${JSON.stringify(name)})`
const MANAGER = `document.querySelector('.pdoc-profiles-manager')`
const ROW = (name) =>
  `[...document.querySelectorAll('.pdoc-profiles-manager .profile-card')]` +
  `.find((r) => r.querySelector('.profile-name')?.textContent.trim() === ${JSON.stringify(name)})`
// The edit button is the icon one, last in the row.
const EDIT = (name) => `[...(${ROW(name)})?.querySelectorAll('.profile-actions button') || []].pop()`
// A dialog on screen, found by its header, as the whole box that holds its buttons.
const DIALOG = (header, button) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  const has = (el) => [...el.querySelectorAll('button')].some((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(button)})
  let box = head
  while (box && !has(box)) box = box.parentElement
  return box
})()`
const EDITOR = DIALOG('Edit Profile', 'Save Profile')
const IN_EDITOR = (text) => `[...(${EDITOR})?.querySelectorAll('button') || []].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})`
const SWITCH = `(${EDITOR})?.querySelector('.t-switch, .pdoc-switch')`
const until = async (expression, tries = 20) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(200)
  }
  return false
}
// The number drawn before the first heading of a level, or null when there is none.
const numberOf = (tag) => evaluate(`(() => {
  const h = document.querySelector('.ProseMirror ${tag}')
  if (!h) return 'no heading'
  return h.querySelector('.pdoc-heading-number')?.textContent.replace(/\\s+/g, ' ').trim() || null
})()`)
const list = () => evaluate(`(() => {
  const manager = ${MANAGER}
  if (!manager || !manager.offsetParent) return null
  const rows = [...manager.querySelectorAll('.profile-card')]
  return {
    rows: rows.length,
    switches: manager.querySelectorAll('.t-switch, .pdoc-switch').length,
    names: rows.map((r) => r.querySelector('.profile-name')?.textContent?.trim() ?? ''),
    details: rows.map((r) => (r.querySelector('.profile-details')?.textContent || '').replace(/\\s+/g, ' ').trim()),
    editButtons: rows.filter((r) => r.querySelector('.profile-actions button')).length,
  }
})()`)
const detailsOf = (l, name) => l.details[l.names.indexOf(name)] ?? null
const switchOn = () => evaluate(`(() => { const s = ${SWITCH}; return s ? /is-checked/.test(s.className) : null })()`)
const openManager = async () => {
  await click('the heading cards\' arrow', `document.querySelector('.pdoc-toolbar-headding .arrow')`)
  await until(`document.querySelector('.profile-action-bar')?.offsetParent`)
  await click('Profiles', `document.querySelector('.profile-action-bar')`)
  return until(`${MANAGER}?.offsetParent`)
}
const openEditFor = async (name) => {
  await click(`the edit button of ${name}`, EDIT(name))
  return until(`${SWITCH}`)
}

console.log('\nA chapter and a section, typed and made headings with the cards')
await click('the page', `document.querySelector('.ProseMirror p')`)
await type('Bab pertama')
await click('the Title 1 card', CARD('Title 1 (H1)'))
await sleep(400)
await key('End')
await key('Enter')
await type('Bagian pertama')
await click('the Title 2 card', CARD('Title 2 (H2)'))
await sleep(400)
await key('End')
await key('Enter')
await type('Sebuah paragraf.')
await sleep(800)
const h1Before = await numberOf('h1')
const h2Before = await numberOf('h2')
check('the chapter is numbered', !!h1Before && h1Before !== 'no heading', JSON.stringify(h1Before))
check('the section is numbered', !!h2Before && h2Before !== 'no heading', JSON.stringify(h2Before))

console.log('\nThe profile list offers no numbering switch')
check('the Profiles dialog opens from the cards', await openManager())
const first = await list()
if (!first) await t.done('unreachable')
console.log(`  ${first.rows} profiles listed`)
check('the dialog lists the profiles', first.rows > 0, `${first.rows} rows`)
check('no row carries a switch', first.switches === 0, `${first.switches} switch(es)`)
check('every row offers its actions', first.editButtons === first.rows, `${first.editButtons} of ${first.rows}`)
check('Title 2 has numbering on, and the list does not say off', first.names.includes('Title 2 (H2)') && !/numbering off/i.test(detailsOf(first, 'Title 2 (H2)')), JSON.stringify(detailsOf(first, 'Title 2 (H2)')))

console.log('\nThe switch is in the edit dialog, where the profile is')
check('Title 2\'s edit button opens its edit dialog', await openEditFor('Title 2 (H2)'))
const switches = await evaluate(`(${EDITOR})?.querySelectorAll('.t-switch, .pdoc-switch').length ?? 0`)
check('the edit dialog has exactly one switch', switches === 1, `${switches} switch(es)`)
check('and it shows numbering on, as the profile has it', (await switchOn()) === true)
await click('the numbering switch', SWITCH)
await sleep(300)
check('a click turns it off', (await switchOn()) === false)
await click('Save Profile', IN_EDITOR('Save Profile'))
await sleep(800)

console.log('\nThe list says what the profile now does, as text')
const after = await list()
check('the list is still a list, with no switch', !!after && after.switches === 0, JSON.stringify(after?.switches))
check('Title 2 says numbering off', /numbering off/i.test(detailsOf(after, 'Title 2 (H2)') || ''), JSON.stringify(detailsOf(after, 'Title 2 (H2)')))
check('Title 1 does not', !/numbering off/i.test(detailsOf(after, 'Title 1 (H1)') || ''), JSON.stringify(detailsOf(after, 'Title 1 (H1)')))

console.log('\nOpened again, the edit dialog shows the state the profile has')
check('Title 2\'s edit dialog opens again', await openEditFor('Title 2 (H2)'))
check('its switch shows numbering off', (await switchOn()) === false)
await click('Cancel', IN_EDITOR('Cancel'))
await sleep(500)
const close = `[...(${DIALOG('Profiles', 'Close')})?.querySelectorAll('button') || []].find((b) => b.offsetParent && b.textContent.trim() === 'Close')`
await click('Close', close)
await sleep(800)

console.log('\nAnd the page follows the profile')
const h1After = await numberOf('h1')
const h2After = await numberOf('h2')
check('the section has no number now', h2After === null, JSON.stringify(h2After))
check('the chapter keeps its own', h1After === h1Before, `${JSON.stringify(h1Before)} -> ${JSON.stringify(h1After)}`)

await t.done('the profile list chooses, and the edit dialog sets.')
