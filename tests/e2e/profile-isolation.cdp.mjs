/**
 * Editing one profile must leave every other profile's blocks alone.
 *
 * The profile assignment was matched by node type and level as well as by id, in three places: the
 * command that saves a profile edit, the dialog that seeds the edit form, and the sync that resolves
 * a block to its profile. Between them, editing any paragraph profile moved every paragraph in the
 * document onto it, editing a level-1 heading profile took every h1, and a profile list that was
 * momentarily incomplete reassigned blocks permanently. Since the profile is now the block's CSS
 * class, one edit restyled the whole document.
 *
 * Rewritten on 2026-12-03 to do what the writer does, with the mouse and the keyboard (it built its
 * document with `setContent` and changed the profiles with editor commands):
 *
 * - five blocks typed, two of them made chapter headings with the Home tab's Title 1 card;
 * - two profiles added in the Profiles dialog (its Add Profile button, the name typed, numbering
 *   switched off, the target type chosen from its list, Save Profile): "Abstract body" for paragraphs
 *   and "Chapter, no number" for level-1 headings;
 * - each applied to one block with the dialog's Apply to Active Block, the caret in that block; the
 *   abstract paragraph centred with the Home tab's Center button;
 * - each profile's font size changed in its edit dialog, from the Font Size list.
 *
 * After each edit, which profile every block follows is read from the document and the size and the
 * alignment every block is drawn with are measured: only the edited profile's own blocks change. One
 * of the two abstract paragraphs is centred by hand; editing their profile must not store that
 * centring in the profile, nor centre the other one. It does today, on 6beebea as after the set: the
 * edit dialog fills the fields the profile leaves empty from a block that follows it, and Save Profile
 * writes them into the profile. Deleting a profile is not tested: the editor has no
 * control for it.
 *
 * The profiles are the editor's built-in ones at the start (`defaultProfiles`), so the browser's own
 * cannot change the outcome; localStorage is put back by the harness. Nothing is saved: the Server API
 * URL points at an address that never resolves.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'profile-isolation', defaultProfiles: true })
const { evaluate, click, type, key, check } = t

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const CARD = (name) =>
  `[...document.querySelectorAll('.pdoc-toolbar-headding .pdoc-heading-container .card')]` +
  `.find((c) => c.offsetParent && c.querySelector('.title')?.textContent.trim() === ${JSON.stringify(name)})`
const MANAGER = `document.querySelector('.pdoc-profiles-manager')`
const MANAGER_BUTTON = (text) => `[...(${MANAGER})?.querySelectorAll('button') || []].find((b) => b.offsetParent && b.textContent.trim().replace(/^\\+\\s*/, '') === ${JSON.stringify(text)})`
const ROW = (name) =>
  `[...document.querySelectorAll('.pdoc-profiles-manager .profile-card')]` +
  `.find((r) => r.offsetParent && r.querySelector('.profile-name')?.textContent.trim() === ${JSON.stringify(name)})`
const APPLY = (name) => `[...(${ROW(name)})?.querySelectorAll('.profile-actions button') || []].find((b) => b.textContent.trim() === 'Apply to Active Block')`
// The edit button is the icon one, last in the row.
const EDIT = (name) => `[...(${ROW(name)})?.querySelectorAll('.profile-actions button') || []].pop()`
// A dialog on screen, found by its header, as the whole box that holds its buttons.
const DIALOG = (header, button) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').trim().startsWith(${JSON.stringify(header)}))
  const has = (el) => [...el.querySelectorAll('button')].some((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(button)})
  let box = head
  while (box && !has(box)) box = box.parentElement
  return box
})()`
const FORM = (header) => DIALOG(header, 'Save Profile')
const IN_FORM = (header, text) => `[...(${FORM(header)})?.querySelectorAll('button') || []].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})`
// A field of the edit form, by its label, and the control inside it.
const FIELD = (header, label) => `[...(${FORM(header)})?.querySelectorAll('[class*="form__item"]') || []].find((i) => (i.querySelector('[class*="form__label"]')?.textContent || '').trim() === ${JSON.stringify(label)})`
const FIELD_INPUT = (header, label) => `(${FIELD(header, label)})?.querySelector('input')`
const FIELD_SWITCH = (header, label) => `(${FIELD(header, label)})?.querySelector('[class*="switch"]')`
const OPTION = (text) => `[...document.querySelectorAll('[class*="select-option"]')].find((o) => o.offsetParent && o.textContent.trim() === ${JSON.stringify(text)})`
const CENTER = `[...document.querySelectorAll('.pdoc-menu-button')].find((b) => b.offsetParent && !b.closest('.pdoc-page-content') && [...b.querySelectorAll('use')].some((u) => (u.getAttribute('href') || u.getAttribute('xlink:href') || '').endsWith('-align-center')))`
const block = (text) => `[...document.querySelectorAll('.ProseMirror > p, .ProseMirror > h1, .ProseMirror > h2')].find((el) => el.textContent.includes(${JSON.stringify(text)}))`

const until = async (expression, { tries = 40, every = 250 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}

// ---------------------------------------------------------------------------------------------
// The dialog's own steps.
// ---------------------------------------------------------------------------------------------
const openProfiles = async () => {
  await click('the heading cards\' arrow', `document.querySelector('.pdoc-toolbar-headding .arrow')`)
  await until(`document.querySelector('.profile-action-bar')?.offsetParent`, { tries: 20 })
  await click('Profiles', `document.querySelector('.profile-action-bar')`)
  if (!(await until(`(${MANAGER})?.offsetParent`, { tries: 20 }))) throw new Error('the Profiles dialog did not open')
  await sleep(400)
}
const closeProfiles = async () => {
  const close = `[...(${DIALOG('Profiles', 'Close')})?.querySelectorAll('button') || []].find((b) => b.offsetParent && b.textContent.trim() === 'Close')`
  if (await until(close, { tries: 4 })) await click('Close', close)
  await until(`!(${MANAGER})?.offsetParent`, { tries: 20 })
  await sleep(300)
}
const chooseOption = async (header, label, option) => {
  await click(`the ${label} list`, FIELD_INPUT(header, label))
  if (!(await until(OPTION(option), { tries: 20 }))) throw new Error(`${label}: no option ${option}`)
  await click(`${option} in the ${label} list`, OPTION(option))
  await sleep(300)
}
const saveForm = async (header) => {
  await click('Save Profile', IN_FORM(header, 'Save Profile'))
  await until(`!(${FORM(header)})`, { tries: 20 })
  await sleep(1200)
}
// A new profile: Add Profile, its name typed, numbering off, its target type chosen, saved.
const addProfile = async (name, target) => {
  await click('Add Profile', MANAGER_BUTTON('Add Profile'))
  if (!(await until(FORM('Add Profile'), { tries: 20 }))) throw new Error('the Add Profile form did not open')
  await click('the Profile Name field', FIELD_INPUT('Add Profile', 'Profile Name'), { clickCount: 3 })
  await type(name)
  await click('the numbering switch', FIELD_SWITCH('Add Profile', 'Enable numbering for this profile'))
  await chooseOption('Add Profile', 'Target Element Type', target)
  await saveForm('Add Profile')
}
// The caret into a block, then the dialog's Apply to Active Block on one profile's row.
const applyTo = async (text, profile) => {
  await click(`the block "${text}"`, block(text))
  await openProfiles()
  await click(`Apply to Active Block on ${profile}`, APPLY(profile))
  await until(`!(${MANAGER})?.offsetParent`, { tries: 20 })
  await sleep(1200)
}
const setFontSize = async (profile, size) => {
  await openProfiles()
  await click(`the edit button of ${profile}`, EDIT(profile))
  if (!(await until(FORM('Edit Profile'), { tries: 20 }))) throw new Error('the Edit Profile form did not open')
  await chooseOption('Edit Profile', 'Font Size', size)
  await saveForm('Edit Profile')
  await closeProfiles()
}

// ---------------------------------------------------------------------------------------------
// What the page shows: which profile every block follows, and the size it is drawn at.
// ---------------------------------------------------------------------------------------------
const BLOCKS = ['ABSTRACT', 'Judul abstrak', 'Isi abstrak', 'PENDAHULUAN', 'Isi bab satu', 'Paragraf tanpa profil']
const read = () => evaluate(`(() => {
  const ids = {}
  window.__ed.state.doc.descendants((n) => {
    if (n.type.name === 'paragraph' || n.type.name === 'heading') ids[n.textContent] = n.attrs.numberingProfileId
  })
  const idOf = (text) => Object.entries(ids).find(([k]) => k.includes(text))?.[1] || null
  const profiles = window.__ed.storage.documentReferences.profiles.map((p) => ({ id: p.id, name: p.name }))
  const out = {}
  for (const text of ${JSON.stringify(BLOCKS)}) {
    const el = ${block('__TEXT__').replace('"__TEXT__"', 'text')}
    out[text] = { id: idOf(text), profile: profiles.find((p) => p.id === idOf(text))?.name || null, tag: el?.tagName || null, size: el ? parseFloat(getComputedStyle(el).fontSize) : null, align: el ? getComputedStyle(el).textAlign : null }
  }
  return out
})()`)

// ---------------------------------------------------------------------------------------------
console.log('\nThe document typed, two blocks made chapter headings')
await click('the page', `document.querySelector('.ProseMirror p')`)
await type('ABSTRACT')
await key('Enter')
await type('Judul abstrak')
await key('Enter')
await type('Isi abstrak tanpa perataan tengah')
await key('Enter')
await type('PENDAHULUAN')
await click('the Title 1 card', CARD('Title 1 (H1)'))
await sleep(600)
await key('End')
await key('Enter')
await type('Isi bab satu')
await key('Enter')
await type('Paragraf tanpa profil')
await sleep(1500)
let before = await read()
check('PENDAHULUAN is a chapter heading, under Title 1', before.PENDAHULUAN.tag === 'H1' && before.PENDAHULUAN.profile === 'Title 1 (H1)', JSON.stringify(before.PENDAHULUAN))

console.log('\nTwo profiles added in the Profiles dialog, each applied to one block')
await openProfiles()
await addProfile('Abstract body', 'Normal')
check('Abstract body is listed', await until(ROW('Abstract body'), { tries: 20 }))
await addProfile('Chapter, no number', 'Section')
check('Chapter, no number is listed', await until(ROW('Chapter, no number'), { tries: 20 }))
await closeProfiles()
await applyTo('Judul abstrak', 'Abstract body')
await applyTo('Isi abstrak', 'Abstract body')
await applyTo('ABSTRACT', 'Chapter, no number')
await click('the abstract paragraph', block('Judul abstrak'))
await click('Center', CENTER)
await sleep(1200)
before = await read()
check('both abstract paragraphs follow Abstract body', before['Judul abstrak'].profile === 'Abstract body' && before['Isi abstrak'].profile === 'Abstract body', JSON.stringify([before['Judul abstrak'], before['Isi abstrak']]))
check('ABSTRACT is a chapter heading following Chapter, no number', before.ABSTRACT.tag === 'H1' && before.ABSTRACT.profile === 'Chapter, no number', JSON.stringify(before.ABSTRACT))
check('the first is centred, the second is not', before['Judul abstrak'].align === 'center' && before['Isi abstrak'].align !== 'center', JSON.stringify([before['Judul abstrak'].align, before['Isi abstrak'].align]))

console.log('\nCase A: a block nobody gave a profile follows the default for its type')
check('the last paragraph follows Normal', before['Paragraf tanpa profil'].id === 'profile-paragraph', JSON.stringify(before['Paragraf tanpa profil']))
check('so does the chapter paragraph', before['Isi bab satu'].id === 'profile-paragraph', JSON.stringify(before['Isi bab satu']))

console.log('\nCase B: editing a paragraph profile touches only its own paragraphs')
await setFontSize('Abstract body', '11px')
let after = await read()
check('both abstract paragraphs are drawn at the new size', after['Judul abstrak'].size === 11 && after['Isi abstrak'].size === 11, `${after['Judul abstrak'].size}px and ${after['Isi abstrak'].size}px`)
check('and keeps its own profile', after['Judul abstrak'].profile === 'Abstract body', JSON.stringify(after['Judul abstrak']))
check('the other paragraphs keep Normal', after['Isi bab satu'].id === 'profile-paragraph' && after['Paragraf tanpa profil'].id === 'profile-paragraph',
  JSON.stringify([after['Isi bab satu'], after['Paragraf tanpa profil']]))
check('and their size', after['Isi bab satu'].size === before['Isi bab satu'].size && after['Paragraf tanpa profil'].size === before['Paragraf tanpa profil'].size,
  `${after['Isi bab satu'].size}px and ${after['Paragraf tanpa profil'].size}px, were ${before['Isi bab satu'].size}px`)
check('the headings are untouched', after.ABSTRACT.size === before.ABSTRACT.size && after.PENDAHULUAN.size === before.PENDAHULUAN.size)

console.log('\nCase C: editing a heading profile touches only its own headings')
before = after
await setFontSize('Chapter, no number', '22px')
after = await read()
check('ABSTRACT is drawn at the new size', after.ABSTRACT.size === 22, `${after.ABSTRACT.size}px`)
check('and keeps its own profile', after.ABSTRACT.profile === 'Chapter, no number', JSON.stringify(after.ABSTRACT))
check('the numbered chapter keeps Title 1 and its size', after.PENDAHULUAN.profile === 'Title 1 (H1)' && after.PENDAHULUAN.size === before.PENDAHULUAN.size,
  JSON.stringify(after.PENDAHULUAN))
check('the paragraphs are untouched', BLOCKS.filter((b) => b !== 'ABSTRACT').every((b) => after[b].size === before[b].size && after[b].id === before[b].id))

console.log("\nCase D: one block's own formatting does not reach its profile, nor the profile's other blocks")
const stored = await evaluate(`(window.__ed.storage.documentReferences.profiles.find((p) => p.name === 'Abstract body') || {}).textAlign || ''`)
// The profile may hold an alignment of its own (the dialog gives a new one a default); what it must
// not hold is the centring one of its paragraphs was given by hand.
check('Abstract body did not take the paragraph\'s centring', stored !== 'center', JSON.stringify(stored))
check('the second abstract paragraph is still not centred', after['Isi abstrak'].align !== 'center', after['Isi abstrak'].align)
check('the first is still centred, by its own formatting', after['Judul abstrak'].align === 'center', after['Judul abstrak'].align)


await t.done('editing one profile reaches only the blocks that follow it.')
