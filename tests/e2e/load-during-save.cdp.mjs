/**
 * A document loaded while it is being saved comes back whole: as it was before the save, or as the
 * save leaves it, never in between.
 *
 * The storage server wrote each file of a save in place: `fs.writeFile` empties the file and then
 * writes it 512 KiB at a time, and nothing made a load of the same document wait. On a copy of the
 * writer's thesis, of 128 loads made while it was being saved, 24 came back empty and 2 cut off after
 * the first 512 KiB. The editor refuses an empty one, but it opens a cut one as if it were whole, and
 * the next edit's autosave writes the cut document over the file on the server.
 *
 * The document is the test's own, more than twice the 512 KiB, saved to this stack's storage server and
 * removed at the end. Case A saves it back to back in two versions while loading it, by requests to
 * the server, and every load must be one version or the other, whole. Case B opens it by the Open
 * dialog, by mouse, while the saves go on, and every time the editor must hold the whole document,
 * with no error reported by the page.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL (the private stack's own storage server).
 * Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const NAME = 'load-during-save'
const t = await openEditor({ name: NAME, serverUrl: `${STORAGE}/api/documents/save` })
const { evaluate, click, check } = t

// Two versions of one document, with words of the same length, so both hold as much text.
const html = (word) =>
  `<div class="pdoc-document">${Array.from({ length: 4000 }, (_, i) => `<p>${word} ${i}: ${'kalimat panjang tentang penelitian ini '.repeat(8)}</p>`).join('')}</div>`
const save = (word) =>
  request('POST', `${STORAGE}/api/documents/save`, JSON.stringify({ filename: NAME, title: NAME, html: html(word), assets: [] }))
const load = async () => JSON.parse((await request('GET', `${STORAGE}/api/documents/load?id=${NAME}`)).body)

// Each version as the server keeps it - laid out for a person to read - loaded with nothing else going on.
await save('lama')
const lama = (await load()).document.html
await save('baru')
const baru = (await load()).document.html
check('the document is more than twice 512 KiB', Buffer.byteLength(baru) > 2 * 512 * 1024, `${Buffer.byteLength(baru)} bytes`)

// Saves back to back, alternating the two versions, until told to stop.
let saving = true
let saves = 0
const saver = (async () => {
  while (saving) {
    await save(saves % 2 ? 'lama' : 'baru')
    saves += 1
  }
})()

console.log('\nCase A: loaded while it is saved, by requests to the server')
const loads = { whole: 0, empty: 0, cut: 0, lengths: new Set() }
const until = Date.now() + 6000
while (Date.now() < until) {
  const got = (await load()).document.html
  if (got === lama || got === baru) loads.whole += 1
  else {
    if (got.length === 0) loads.empty += 1
    else loads.cut += 1
    loads.lengths.add(got.length)
  }
}
check('loads were made while saves were running', saves > 3 && loads.whole + loads.empty + loads.cut > 20, `${saves} saves`)
check('no load came back empty', loads.empty === 0, JSON.stringify({ ...loads, lengths: [...loads.lengths].slice(0, 4) }))
check('no load came back cut off', loads.cut === 0, JSON.stringify({ ...loads, lengths: [...loads.lengths].slice(0, 4) }))

console.log('\nCase B: opened by the Open dialog while it is saved')
const button = (text) => `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const row = `(() => {
  const item = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(NAME)}))
  return item ? [...item.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`
const confirmButton = `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes('Replace the current document?'))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === 'Open Document')
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
const waitFor = async (expression, tries = 40) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`).catch(() => false)) return true
    await sleep(250)
  }
  return false
}
// What the whole document holds, as text: every paragraph's words, the same in both versions.
const expected = (await evaluate(`(() => {
  const box = document.createElement('div')
  box.innerHTML = ${JSON.stringify(baru)}
  return [...box.querySelectorAll('p')].map((p) => p.textContent.trim()).join('').length
})()`))
const opened = []
for (let round = 1; round <= 5; round += 1) {
  await click('the save status button', STATUS)
  await waitFor(button('Open Document...'))
  await click('Open Document...', button('Open Document...'))
  if (!(await waitFor(row))) throw new Error(`${NAME} is not listed`)
  await click(`the row of ${NAME}`, row)
  await sleep(500)
  if (await waitFor(confirmButton, 6)) await click('the confirmation', confirmButton)
  // An open the editor refused leaves what it held before, and the page reports the refusal: the
  // page-error check at the end counts it.
  await waitFor(`document.querySelectorAll('.ProseMirror p').length >= 4000`, 60)
  await sleep(500)
  const text = await evaluate(`[...document.querySelectorAll('.ProseMirror p')].map((p) => p.textContent.trim()).join('').length`)
  opened.push(text)
}
check('every open holds the whole document', opened.every((text) => text === expected), `${JSON.stringify(opened)} of ${expected} characters`)

saving = false
await saver
await request('DELETE', `${STORAGE}/api/documents/${NAME}`)
check('the test\'s document is removed', (await request('GET', `${STORAGE}/api/documents/load?id=${NAME}`)).status === 404)

await t.done('a document loaded while it is saved comes back whole.')
