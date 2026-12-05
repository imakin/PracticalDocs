/**
 * Word and OpenDocument files imported with `tools/import/cli.mjs` open in the editor as they were
 * written, numbered by the editor as the source numbers them, and stay so after the editor's own save.
 *
 * Three documents, each imported as .docx, .odt and .doc (the .doc through the running server,
 * --server; the others into the stack's storage folder, --data):
 * - `everything`: headings and captions numbered, a contents block, lists, a table with merged cells,
 *   pictures (one inside a sentence), a footnote, a cross-reference, equations, a text box, a chart, a
 *   page break, a landscape section, and a footer that reads "Halaman N dari M";
 * - `numbering`: a thesis's numbering - BAB I, 1.1, 1.1.1, an unnumbered chapter, Gambar 1.1 counted
 *   again in each chapter, Tabel 2.1 - and cross-references to captions and a chapter;
 * - test-track's `uji`: captions written as text, lists, a picture in a sentence, Letter paper, a
 *   custom style.
 *
 * Each is opened the way the writer opens a document - the save status button, Open Document..., its
 * row, the confirmation - and read on the page: the numbers the editor draws on headings, captions
 * and numbered list items, compared with the ones the source shows; the cross-references; the math
 * KaTeX drew; the text box; the chart ECharts drew; the page numbers; the pictures; the sheets. Then
 * the Save button is pressed with the File Name field as it opened, which must write back to the
 * imported folder and nowhere else; the document is opened again and read again.
 *
 * Nothing is typed into a document and nothing is set from a script: the page is read, never written.
 * The documents are this test's own, removed before the run and on every way out.
 *
 * Endpoints come from CDP_URL, EDITOR_URL, STORAGE_URL and STORAGE_DATA_DIR, the private stack's
 * (`node tests/stack.mjs run import-documents`). Per adr/0006 there is no built-in fallback.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const ED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DATA = path.resolve(required('STORAGE_DATA_DIR'))
const CLI = path.join(ED, 'tools', 'import', 'cli.mjs')
const FIXTURES = path.join(ED, 'tests', 'import', 'fixtures')

// The writer's documents live beside the server in the checkout; this test never writes there.
if (DATA === path.join(ED, 'storage-server', 'data')) {
  console.error('FAIL: STORAGE_DATA_DIR is the checkout\'s own storage folder. Run this on a private stack.')
  process.exit(1)
}
const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}

// The documents, and how each is named: by a title, as the editor's own save names a document
// ("pdoc test import docx" is stored as pdoc_test_import_docx), or by a name.
const via = (format, extra) => [...(format === 'doc' ? ['--server', STORAGE] : ['--data', DATA]), ...extra]
const named = (doc, format, name) => ({ doc, format, name, args: via(format, ['--name', name]) })
const CASES = [
  { doc: 'everything', format: 'docx', name: 'pdoc_test_import_docx', args: via('docx', ['--title', 'pdoc test import docx']) },
  named('everything', 'odt', 'pdoc-test-import-odt'),
  named('everything', 'doc', 'pdoc-test-import-doc'),
  named('numbering', 'docx', 'pdoc-test-import-numbering-docx'),
  named('numbering', 'odt', 'pdoc-test-import-numbering-odt'),
  named('numbering', 'doc', 'pdoc-test-import-numbering-doc'),
  named('test-track/uji', 'docx', 'pdoc-test-import-uji-docx'),
  named('test-track/uji', 'odt', 'pdoc-test-import-uji-odt'),
  named('test-track/uji', 'doc', 'pdoc-test-import-uji-doc'),
]
const removeOwnDocuments = () =>
  Promise.all(CASES.map(({ name }) => request('DELETE', `${STORAGE}/api/documents/${name}`).catch(() => null)))
await removeOwnDocuments()

// ---------------------------------------------------------------------------------------------
console.log('Importing everything, numbering and test-track\'s uji, as .docx, .odt and .doc')

for (const c of CASES) {
  const file = path.join(FIXTURES, `${c.doc}.${c.format}`)
  const run = spawnSync(process.execPath, [CLI, file, ...c.args], { encoding: 'utf8', timeout: 240000 })
  c.imported = run.status === 0
  c.output = `${run.stdout}${run.stderr}`.trim()
  console.log(`  ${c.doc}.${c.format}: exit ${run.status}`)
  if (run.status !== 0) console.log(c.output)
}

const t = await openEditor({ name: 'import-documents', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocuments)
const { evaluate, click, clickAt, check } = t
for (const c of CASES) check(`${c.doc}.${c.format} is imported by the command line`, c.imported, c.output)

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
// The row that names exactly this document: pdoc-test-import-doc must not find pdoc-test-import-docx.
const rowButton = (name) => `(() => {
  // A row shows its folder as Folder: <code>name</code>, or, before the editor's 381f0d1, as
  // File: <code>name.enc</code>.
  const named = (el) => [...el.querySelectorAll('code')].some((c) => c.textContent.trim().replace(/\\.enc$/, '') === ${JSON.stringify(name)})
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && named(el))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`

const until = async (expression, { tries = 40, every = 300 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const messages = () =>
  evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean)`)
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

const FIRST_WORDS = { everything: 'Everything At Once', numbering: 'A chapter heading the source leaves unnumbered', 'test-track/uji': 'Paragraf biasa dengan' }
const openByMouse = async (c) => {
  await openStatusPopup()
  await click('Open Document...', button('Open Document...'))
  const listed = await until(rowButton(c.name), { tries: 30 })
  check(`${c.name} is listed in the Open dialog`, listed)
  if (!listed) {
    // Closed with its own button, so the next case starts from the page.
    await click('Close', dialogButton('Open & Load Document', 'Close'))
    await sleep(600)
    return false
  }
  await click(`the row of ${c.name}`, rowButton(c.name))
  await sleep(900)
  if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
    await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
  }
  await until(`[...document.querySelectorAll('.pdoc-page-content p')].some((p) => p.textContent.includes(${JSON.stringify(FIRST_WORDS[c.doc])}))`)
  await t.waitForLayout()
  // ECharts is loaded on first use, and draws once it is.
  if (c.doc === 'everything') await until(`document.querySelector('.pdoc-node-echarts canvas, .pdoc-node-echarts svg')`, { tries: 30 })
  return true
}

// What the page shows. Read, never written.
const page = () =>
  evaluate(`(() => {
  const host = document.querySelector('.pdoc-page-content')
  const pm = host.querySelector('.ProseMirror')
  const text = (el) => (el?.textContent || '').replace(/\\s+/g, ' ').trim()
  const number = (el) => text(el.querySelector('.pdoc-heading-number'))
  const own = (el) => {
    const copy = el.cloneNode(true)
    copy.querySelectorAll('.pdoc-heading-number').forEach((n) => n.remove())
    return text(copy)
  }
  const body = (el) => !el.closest('ol.pdoc-node-footnotes')
  const sheets = [...host.querySelectorAll(':scope > .pdoc-page-sheet')].map((s) => s.getBoundingClientRect())
  const style = (el) => {
    const inner = el && [...el.querySelectorAll('*')].reverse().find((each) => each.textContent.trim() && !each.closest('.pdoc-heading-number'))
    const s = inner && getComputedStyle(inner)
    return s ? { fontStyle: s.fontStyle, color: s.color } : null
  }
  const headings = [...pm.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(body)
  const captions = [...pm.querySelectorAll('p.pdoc-profile-figure, p.pdoc-profile-table')]
  const math = [...pm.querySelectorAll('[data-type="inline-math"], [data-type="block-math"]')].map((el) => ({
    kind: el.getAttribute('data-type'),
    tex: (el.querySelector('annotation')?.textContent || '').trim(),
    drawn: !!el.querySelector('.katex') && !el.querySelector('.katex-error'),
  }))
  const sentence = [...pm.querySelectorAll('p')].find((p) => /^(A small picture|Gambar kecil di dalam baris)/.test(text(p)))
  const first = sheets[0]
  return {
    headings: headings.map((h) => [own(h), number(h)]),
    captions: captions.map((p) => [number(p), own(p)]),
    references: [...pm.querySelectorAll('a[data-type="cross-reference"]')].map(text),
    lists: [...pm.querySelectorAll('.is-ordered-list-marker .pdoc-list-item-marker-text')].map(text),
    math,
    textBoxes: [...pm.querySelectorAll('.pdoc-node-text-box-content')].map(text),
    charts: [...pm.querySelectorAll('.pdoc-node-echarts')].map((el) => !!el.querySelector('canvas, svg')),
    pictures: [...pm.querySelectorAll('figure[data-type="image"] img')].filter((img) => !img.closest('p')).map((img) => img.complete && img.naturalWidth > 0),
    sentence: sentence ? [...sentence.querySelectorAll('img')].filter((img) => !img.classList.contains('ProseMirror-separator')).map((img) => img.complete && img.naturalWidth > 0) : null,
    quote: style([...pm.querySelectorAll('p')].find((p) => /^(A quotation, italic|Kutipan dengan gaya sendiri)/.test(text(p)))),
    notes: [...pm.querySelectorAll('ol.pdoc-node-footnotes > li')].map(text),
    breaks: pm.querySelectorAll('.pdoc-page-break').length,
    numbers: [...host.querySelectorAll(':scope > .pdoc-page-number')].map((el) => {
      const r = el.getBoundingClientRect()
      return { sheet: sheets.findIndex((s) => r.top >= s.top - 1 && r.bottom <= s.bottom + 1), text: text(el) }
    }),
    sheets: sheets.length,
    ratio: first ? first.width / first.height : null,
    landscape: sheets.some((s) => s.width > s.height),
    solve: window.__ed?.extensionStorage?.pagination?.solve?.stopped || null,
  }
})()`)

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// What each document must show, the numbers as its source shows them.
const EXPECT = {
  everything: (p, format) => {
    check('the headings are numbered by the editor as the source numbers them', same(p.headings, [['Introduction', '1'], ['Scope', '1.1'], ['Results', '2'], ['Appendix in landscape', '3']]), JSON.stringify(p.headings))
    check('the captions are numbered as the source numbers them, their words beside', same(p.captions, [['Table 1:', 'Measurements'], ['Figure 1:', 'A red square'], ['Figure 2:', 'A drawing']]), JSON.stringify(p.captions))
    check('the cross-reference names the figure it points at', same(p.references, ['Figure 1:']), JSON.stringify(p.references))
    // LibreOffice writes "E=mc" as plain text in the .doc it makes.
    const inline = format === 'doc' ? '{\\text{E=mc}}^{2}' : 'E=m{c}^{2}'
    check(
      'the equations are drawn by KaTeX, one in the sentence and one on its own line',
      p.math.length === 2 && p.math.every((m) => m.drawn) && p.math[0].kind === 'inline-math' && p.math[0].tex === inline && p.math[1].kind === 'block-math' && p.math[1].tex === '\\frac{a+b}{2}',
      JSON.stringify(p.math),
    )
    check('the text box is the editor\'s, with its words', same(p.textBoxes, ['Isi kotak teks']), JSON.stringify(p.textBoxes))
    check('the chart is drawn by ECharts', p.charts.length === 1 && p.charts[0], JSON.stringify(p.charts))
    // LibreOffice keeps a .doc's text box as a rectangle and a frame of text: the rectangle is a third
    // picture there.
    check('the numbered list items read 1., 2. and a., as the source numbers them', same(p.lists, ['1.', '2.', 'a.']), JSON.stringify(p.lists))
    const blocks = format === 'doc' ? 3 : 2
    check('the block pictures are drawn, and the small one in its sentence', p.pictures.length === blocks && p.pictures.every(Boolean) && p.sentence?.length === 1 && p.sentence[0], JSON.stringify([p.pictures, p.sentence]))
    check('the quotation is italic and grey, as its style makes it', p.quote?.fontStyle === 'italic' && p.quote.color === 'rgb(85, 85, 85)', JSON.stringify(p.quote))
    check('the footnote is listed with its words', same(p.notes, ['A footnote in the everything fixture.']), JSON.stringify(p.notes))
    check('the page break and the section break are both there', p.breaks === 2, `${p.breaks}`)
    check('the first sheet is A4 portrait, and a landscape sheet follows', Math.abs(p.ratio - 21 / 29.7) < 0.01 && p.landscape, `${p.ratio}`)
    check(
      'every sheet reads "Halaman N dari M" in its footer, as the source\'s footer does',
      p.numbers.length === p.sheets && p.numbers.every((n, i) => n.sheet === i && n.text === `Halaman ${i + 1} dari ${p.sheets}`),
      JSON.stringify(p.numbers),
    )
  },
  numbering: (p) => {
    check(
      'the chapters read BAB I and BAB II, the sections 1.1 and 2.1, and KATA PENGANTAR no number',
      same(p.headings, [['KATA PENGANTAR', ''], ['PENDAHULUAN', 'BAB I'], ['Latar Belakang', '1.1'], ['Rumusan', '1.1.1'], ['TINJAUAN PUSTAKA', 'BAB II'], ['Dasar Teori', '2.1'], ['Teori Kedua', '2.2']]),
      JSON.stringify(p.headings),
    )
    check(
      'the figures count again in each chapter, Gambar 1.1, 1.2, 2.1, and the table is Tabel 2.1',
      same(p.captions, [['Gambar 1.1:', 'Diagram pertama'], ['Gambar 1.2:', 'Diagram kedua'], ['Gambar 2.1:', 'Diagram bab dua'], ['Tabel 2.1:', 'Data bab dua']]),
      JSON.stringify(p.captions),
    )
    check('the cross-references name the second figure, the chapter and the table', same(p.references, ['Gambar 1.2:', 'PENDAHULUAN', 'Tabel 2.1:']), JSON.stringify(p.references))
  },
  'test-track/uji': (p, format) => {
    // LibreOffice reads the .doc's list that carries on from 4 as two lists, "4." and "4.", as its own
    // text export of the file does.
    const markers = ['1.', '2.', 'a)', 'b)', '3.', '4.', format === 'doc' ? '4.' : '5.']
    check('the numbered list items read as the source numbers them', same(p.lists, markers), JSON.stringify(p.lists))
    check('the captions written as text are numbered by the editor: Tabel 1, Gambar 1', same(p.captions, [['Tabel 1:', 'Contoh tabel'], ['Gambar 1:', 'Kotak biru']]), JSON.stringify(p.captions))
    check('the headings carry no number, as in the source', p.headings.length >= 3 && p.headings.every(([, n]) => n === ''), JSON.stringify(p.headings))
    check('the small picture is drawn in its sentence', p.sentence?.length === 1 && p.sentence[0], JSON.stringify(p.sentence))
    check('the custom style is italic and grey', p.quote?.fontStyle === 'italic' && p.quote.color === 'rgb(85, 85, 85)', JSON.stringify(p.quote))
    check('the first sheet is Letter, and the landscape section has its sheet', Math.abs(p.ratio - 21.59 / 27.94) < 0.01 && p.landscape, `${p.ratio}`)
    check('every sheet has its page number', p.numbers.length === p.sheets && p.numbers.every((n, i) => n.sheet === i && n.text === String(i + 1)), JSON.stringify(p.numbers))
  },
}

// ---------------------------------------------------------------------------------------------
for (const c of CASES) {
  console.log(`\nCase ${c.doc}.${c.format}: imported, opened by mouse`)
  if (!c.imported || !(await openByMouse(c))) continue
  const p = await page()
  console.log(`          ${JSON.stringify({ headings: p.headings, captions: p.captions, sheets: p.sheets })}`)
  check('the engine paginated the whole document', p.solve === 'settled', `${p.solve}`)
  EXPECT[c.doc](p, c.format)
  await t.shoot(`import-documents-${c.doc.replace('/', '-')}-${c.format}.png`)

  console.log(`          saving ${c.name} with the Save button, the File Name field as it opened`)
  const folders = () => fs.readdirSync(DATA).sort()
  const savedAt = () => JSON.parse(fs.readFileSync(path.join(DATA, c.name, 'settings.json'), 'utf8')).savedAt
  const foldersBefore = folders()
  const importedAt = savedAt()
  await openStatusPopup()
  const field = await evaluate(`${FILE_NAME}?.value ?? null`)
  const before = await messages()
  await click('Save', button('Save'))
  const saved = await newMessage(before)
  check('the save writes to the imported document\'s own name', saved.includes(`'${c.name}'`), `${field} -> ${saved}`)
  check('it rewrote the imported folder and made no other', savedAt() !== importedAt && same(folders(), foldersBefore), JSON.stringify(folders()))
  await clickAt(1500, 600)
  await sleep(600)

  console.log(`          opening ${c.name} again, as the editor saved it`)
  if (await openByMouse(c)) {
    const again = await page()
    check('opened again, the document reads as it did', same({ ...again, solve: null }, { ...p, solve: null }), JSON.stringify(again).slice(0, 600))
    EXPECT[c.doc](again, c.format)
  }
}

await t.done('imported .docx, .odt and .doc open as written, numbered as their sources number them, and the editor\'s save keeps them.')
