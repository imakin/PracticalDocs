/**
 * Search and Replace finds, steps through and replaces what the writer typed.
 *
 * No test opened the Search and Replace dialog before. This does what the writer does, with the
 * mouse and the keyboard:
 *
 * - three sentences typed, holding "Data" once and "data" three times;
 * - the Search button of the Home tab; "data" typed into the search field: four results, counted in
 *   the field and marked on the page, the current one marked as such;
 * - the arrows step to the next and the previous result, and wrap at the ends;
 * - Case Sensitive ticked: three results, the capitalised one no longer among them;
 * - "informasi" typed into the replace field; Replace replaces the current result only, Replace All
 *   the two left; the capitalised "Data" is left as it was, and nothing is found any more.
 *
 * Own fixture: the document is typed. It saves nothing and opens no stored document.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'search-replace' })
const { evaluate, click, type, key, check, byText } = t

const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const DIALOG = `[...document.querySelectorAll('.pdoc-search-replace-dialog, [class*="dialog"]')].find((el) => el.offsetParent && el.querySelector('.pdoc-search-replace-container'))`
const SEARCH_FIELD = `(${DIALOG})?.querySelector('.pdoc-search-text input')`
const REPLACE_FIELD = `(${DIALOG})?.querySelector('.pdoc-replace-text input')`
const NEXT = `(${DIALOG})?.querySelector('.pdoc-search-text .icon-next')?.closest('button')`
const PREVIOUS = `(${DIALOG})?.querySelector('.pdoc-search-text .icon-prev')?.closest('button')`
const CASE = `[...((${DIALOG})?.querySelectorAll('label, [class*="checkbox"]') || [])].filter((el) => el.offsetParent && (el.textContent || '').trim() === 'Case Sensitive').sort((a, b) => a.textContent.length - b.textContent.length)[0]`
const action = (text) => `[...((${DIALOG})?.querySelectorAll('.pdoc-button-actions button') || [])].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`

const until = async (expression, { tries = 40, every = 250 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
// What the dialog counts and what the page marks. Read, never written.
const state = () => evaluate(`(() => {
  const suffix = (${SEARCH_FIELD})?.closest('[class*="input"]')?.parentElement?.querySelector('[class*="suffix"]') ||
    (${DIALOG})?.querySelector('.pdoc-search-text [class*="suffix"]')
  const marks = [...document.querySelectorAll('.pdoc-page-content .pdoc-search-result')]
  return {
    counter: (suffix?.textContent || '').replace(/\\s+/g, ''),
    marks: marks.map((m) => m.textContent),
    current: [...document.querySelectorAll('.pdoc-page-content .pdoc-search-result-current')].map((m) => {
      const p = m.closest('p')
      return p ? [...document.querySelectorAll('.pdoc-page-content p')].indexOf(p) : -1
    }),
    text: [...document.querySelectorAll('.pdoc-page-content p')].map((p) => p.textContent.trim()).filter(Boolean),
  }
})()`)
const show = (s) => JSON.stringify(s)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: "data" is found four times, counted and marked')

const SENTENCES = ['Data penelitian diambil dari survei.', 'Survei kedua memakai data yang sama.', 'Kesimpulan: data cukup, data lengkap.']
await click('the empty page', `document.querySelector('.ProseMirror p')`)
for (let i = 0; i < SENTENCES.length; i += 1) {
  await type(SENTENCES[i])
  if (i < SENTENCES.length - 1) await key('Enter')
}
await sleep(500)
await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(300)
await click('the Search button', ribbonButton('Search'))
check('the Search and Replace dialog opens', await until(SEARCH_FIELD, { tries: 20 }))
await click('the search field', SEARCH_FIELD)
await type('data')
await sleep(800)
const a = await state()
console.log(`          ${show(a)}`)
check('four results, counted 1 / 4', a.counter === '1/4' && a.marks.length === 4, show(a))
check('each marked word is a "data", whatever its case', a.marks.every((m) => m.toLowerCase() === 'data'), show(a.marks))
check('the first is the current one', JSON.stringify(a.current) === '[0]', show(a.current))
await t.shoot('search-replace-found.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the arrows step through the results and wrap')

await click('the next arrow', NEXT)
await sleep(300)
const b1 = await state()
await click('the next arrow', NEXT)
await sleep(300)
const b2 = await state()
await click('the next arrow', NEXT)
await sleep(300)
const b3 = await state()
await click('the next arrow', NEXT)
await sleep(300)
const b4 = await state()
await click('the previous arrow', PREVIOUS)
await sleep(300)
const b5 = await state()
console.log(`          ${show([b1.counter, b2.counter, b3.counter, b4.counter, b5.counter])} current ${show([b1.current, b2.current, b3.current, b4.current, b5.current])}`)
check('next goes to 2 / 4, in the second sentence', b1.counter === '2/4' && JSON.stringify(b1.current) === '[1]', show(b1))
check('then 3 / 4 and 4 / 4, both in the third', b2.counter === '3/4' && b3.counter === '4/4' && JSON.stringify(b2.current) === '[2]' && JSON.stringify(b3.current) === '[2]', show([b2, b3]))
check('then back round to 1 / 4', b4.counter === '1/4' && JSON.stringify(b4.current) === '[0]', show(b4))
check('previous from the first goes round to 4 / 4', b5.counter === '4/4' && JSON.stringify(b5.current) === '[2]', show(b5))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: Case Sensitive leaves out the capitalised one')

await click('Case Sensitive', CASE)
await sleep(800)
const c = await state()
console.log(`          ${show(c)}`)
check('three results, all "data" in lower case', c.marks.length === 3 && c.marks.every((m) => m === 'data') && /\/3$/.test(c.counter), show(c))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: Replace replaces the current one, Replace All the rest')

await click('the replace field', REPLACE_FIELD)
await type('informasi')
await sleep(400)
const beforeReplace = await state()
await click('Replace', action('Replace'))
await sleep(800)
const d1 = await state()
console.log(`          ${show(d1)}`)
check('one "data" is replaced, two are left', d1.marks.length === 2 && d1.text.join(' ').split('informasi').length === 2, show(d1))
check('it was in the sentence of the current one', beforeReplace.current.length === 1 && d1.text[beforeReplace.current[0]].includes('informasi'), show({ before: beforeReplace.current, text: d1.text }))
await click('Replace All', action('Replace All'))
await sleep(800)
const d2 = await state()
console.log(`          ${show(d2)}`)
check('nothing is found any more', d2.marks.length === 0 && /^0\/0$/.test(d2.counter), show(d2))
check('all three lower-case words are "informasi", the capitalised "Data" is as it was', JSON.stringify(d2.text) === JSON.stringify([
  'Data penelitian diambil dari survei.', 'Survei kedua memakai informasi yang sama.', 'Kesimpulan: informasi cukup, informasi lengkap.',
]), show(d2.text))
await t.shoot('search-replace-replaced.png')

await t.done('Search and Replace finds, steps through and replaces what was typed.')
