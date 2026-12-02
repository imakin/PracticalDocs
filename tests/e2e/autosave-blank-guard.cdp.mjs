/**
 * Autosave never overwrites a stored document with a blank one, and still saves a real one.
 *
 * The hazard: `contentUpdated` is armed by page-setting changes alone, so an editor that holds nothing
 * but an empty paragraph can still schedule an autosave, and that autosave writes to the server under
 * whatever document title is loaded. A blank editor carrying a loaded title therefore erased that file.
 *
 * An earlier version opened hand-built snapshots with `openDocumentFile`, changed a margin by writing
 * into the page object, and caught every save request before it left. This one does what the writer
 * does, with the mouse and the keyboard, and looks for the damage where it would be done: in the
 * document stored on the test's own server.
 *
 * One thing is set in code, because no control sets it: the autosave interval, five minutes in the
 * editor's options, is shortened to three seconds for the run. Everything else:
 *
 * - a sentence typed and saved with the save popup's Save to the test's own storage server; New
 *   Document; the saved document opened through the Open dialog, which loads its title;
 * - everything selected and deleted: after the interval the stored document still holds its text;
 * - the page turned to landscape with Page > Orientation, a page setting alone: still untouched;
 * - a sentence typed into the empty page: autosave writes it;
 * - everything deleted again and a divider inserted from the Insert tab, no text at all: autosave
 *   writes that too, because a divider is content.
 *
 * The test saves under a name of its own, removed before the run and on every way out, and opens no
 * other document.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-autosave-blank-guard'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)
const INTERVAL_MS = 3000
const FIRST = 'Isi dokumen yang tersimpan di server.'
const LATER = 'Kalimat yang diketik sesudah dokumen dikosongkan.'

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({ name: 'autosave-blank-guard', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocument)
const { evaluate, click, clickAt, type, key, ctrl, check, byText } = t

// The one setting with no control: the autosave interval, from five minutes to three seconds.
const shortened = await evaluate(`(() => {
  let el = document.querySelector('.ProseMirror')
  while (el && !el.__vueParentComponent) el = el.parentElement
  let inst = el?.__vueParentComponent
  while (inst) {
    const options = inst.provides?.options
    if (options?.value?.document?.autoSave) {
      options.value.document.autoSave.enabled = true
      options.value.document.autoSave.interval = ${INTERVAL_MS}
      return true
    }
    inst = inst.parent
  }
  return false
})()`)
check(`the autosave interval is shortened to ${INTERVAL_MS / 1000} s for the run`, shortened)

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const menuEntry = (text) =>
  `[...document.querySelectorAll('[class*="dropdown__item"]')].filter((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})[0]`
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
const rowButton = (name) => `(() => {
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(name)}))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`

const until = async (expression, { tries = 40, every = 300 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const messages = () => evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean)`)
const newMessage = async (before) => {
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    const text = (await messages()).find((m) => !before.includes(m) && !/saving/i.test(m))
    if (text) return text
  }
  return ''
}
const openStatusPopup = async () => {
  await click('the save status button', STATUS)
  await until(button('Open Document...'))
}
// What the server holds for the test's document: when it was saved and what it says.
const stored = async () => {
  const r = await request('GET', `${STORAGE}/api/documents/load?id=${DOC}`)
  const doc = r.status === 200 ? JSON.parse(r.body).document : null
  const body = (doc?.html || '').replace(/<style[\s\S]*?<\/style>/g, '')
  return { savedAt: doc?.savedAt ?? null, text: body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), hr: /<hr\b/.test(body) }
}
// Long enough for the autosave interval to have run out twice.
const waitPastInterval = () => sleep(INTERVAL_MS * 2.5)
const editorText = () => evaluate(`(window.__ed?.state.doc.textContent || '').trim()`)
const clearAll = async () => {
  await click('the page', `document.querySelector('.ProseMirror p, .ProseMirror')`)
  await ctrl('a', 'selectAll')
  await key('Delete')
  await sleep(500)
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a document saved, and opened again so its title is loaded')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type(FIRST)
await openStatusPopup()
const nameSpot = await t.centreOf(FILE_NAME)
await clickAt(nameSpot.x, nameSpot.y, { clickCount: 3 })
await type(DOC)
await sleep(300)
const beforeSave = await messages()
await click('Save', button('Save'))
const said = await newMessage(beforeSave)
check('the save reached the test\'s own server', said.includes(DOC), said)
await clickAt(1500, 600)
await sleep(600)
await openStatusPopup()
await click('New Document', button('New Document'))
await sleep(600)
await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
await sleep(1500)
await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
await until(`(document.querySelector('.ProseMirror')?.textContent || '').includes(${JSON.stringify(FIRST)})`)
await t.waitForLayout()
const a = await stored()
check('the stored document holds the sentence', a.text.includes(FIRST), a.text)

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: everything deleted; autosave does not write the blank page over it')

await clearAll()
check('the editor is blank', (await editorText()) === '', JSON.stringify(await editorText()))
await waitPastInterval()
const b = await stored()
check('the stored document still holds its sentence, unsaved since', b.text.includes(FIRST) && b.savedAt === a.savedAt, `${b.savedAt} / ${b.text}`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: a page setting changed on the blank page; still nothing written')

await click('the Page tab of the ribbon', ribbonTab('Page'))
await sleep(400)
await click('Orientation', ribbonButton('Orientation'))
check('the Orientation menu opens', await until(menuEntry('Landscape'), { tries: 20 }))
await click('Landscape', menuEntry('Landscape'))
await waitPastInterval()
// Read after the wait: the sheets are redrawn when the layout's own wait has run out.
const landscape = await evaluate(`(() => { const s = document.querySelector('.pdoc-page-content > .pdoc-page-sheet'); if (!s) return null; const r = s.getBoundingClientRect(); return r.width > r.height })()`)
check('the page turned to landscape', landscape === true, String(landscape))
const c = await stored()
check('the stored document is still untouched', c.text.includes(FIRST) && c.savedAt === a.savedAt, `${c.savedAt} / ${c.text}`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: a sentence typed on the blank page is autosaved')

await click('the page', `document.querySelector('.ProseMirror p, .ProseMirror')`)
await type(LATER)
await waitPastInterval()
const d = await stored()
check('autosave wrote the new sentence', d.text.includes(LATER) && d.savedAt !== a.savedAt, `${d.savedAt} / ${d.text}`)
check('and the deleted one is gone, as the page shows', !d.text.includes(FIRST), d.text)

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: no text but a divider is content, and is autosaved')

await clearAll()
await click('the Insert tab of the ribbon', ribbonTab('Insert'))
await sleep(400)
await click('Divider', ribbonButton('Divider'))
check('the Divider menu opens', await until(`document.querySelector('.pdoc-page-divider-item')?.offsetParent`, { tries: 20 }))
await click('the single line', `document.querySelector('.pdoc-page-divider-item')`)
await sleep(500)
check('the page holds a divider and no text', (await editorText()) === '' && (await evaluate(`!!document.querySelector('.pdoc-page-content hr')`)))
await waitPastInterval()
const e = await stored()
check('autosave wrote the divider over the sentence', e.hr && !e.text.includes(LATER) && e.savedAt !== d.savedAt, `${e.savedAt} / hr ${e.hr} / ${e.text}`)

await t.done('autosave never wrote a blank page over a stored document, and still saved real content.')
