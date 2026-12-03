/**
 * An edit in front of figures keeps the editor: a chapter heading typed before them, a page break cut
 * and pasted, a page break added and deleted.
 *
 * Each of these took the editor down in a thesis with figures, with `TypeError: Cannot read
 * properties of undefined (reading 'destroy')` from deep inside ProseMirror's update of the page, and
 * left the page empty: no text, no heading numbers, nothing to type into. The cause was the picture's
 * own view. Whenever ProseMirror took a picture's view away in the middle of an update - which it does
 * for the figures after an edit that renumbers or lays them out again - the view dispatched a
 * transaction from its unmount hook, to tell the crop bubble that no crop was running. That started a
 * second update inside the first, which rebuilt the list of views the first was still walking.
 *
 * It needs pictures, and a new document has none, so it never showed in one. So the test makes a
 * document of its own: four chapters, each with two paragraphs and two figures - a picture in a table
 * cell with its caption under it, as the thesis has them - and a page break before every chapter but
 * the first, the third chapter on landscape paper as the thesis turns its wide tables. Sections that
 * differ in paper make every block carry the number of its section, and a break cut or added before
 * them changes it for every block after: that is what made the page breaks crash. The pictures are a small PNG made here. The document is a file written to a folder of the
 * test's own and opened the way the writer opens one, through the Open dialog's From Local File tab
 * and the browser's file chooser; it is removed on every way out. Everything after that is done with
 * the mouse and the keyboard, and each case starts from the file opened afresh:
 *
 * - Case A: the caret at the end of the second chapter's title, Enter, `#`, a space and a title;
 * - Case B: the page break before the second chapter clicked, Ctrl+X, a click at the end of a
 *   paragraph of the first chapter, Ctrl+V;
 * - Case C: the Page tab's Page Break button at the end of a paragraph of the second chapter, the new
 *   break clicked, Delete;
 * - Case D: the page break before the second chapter clicked, Delete. When the update threw, the key
 *   went on to the browser's own Delete and took the next character too: in the thesis "DAFTAR ISI"
 *   was left as "AFTAR ISI", and autosave saved it so.
 *
 * Each case checks what is drawn: the editor is still on the page, the chapter and figure numbers
 * follow the edit, the words next to it are whole, every picture is drawn, and the page reported no
 * error.
 *
 * **Case B replaces the clipboard, and does not put it back.** Cutting and pasting is the edit the
 * crash was found with. The clipboard cannot be put back as it was without granting the page
 * `clipboard-read`, which changes the browser's permissions (measured for `code-block-language`).
 * Whether to keep it is the writer's decision, as it is for that test.
 *
 * Nothing is saved anywhere: the first Server API URL is an address under `.invalid` while it runs and
 * the second is taken away (the harness), and the built-in profiles are used.
 *
 * Endpoints come from CDP_URL and EDITOR_URL. Per adr/0006 there is no built-in fallback.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

import WebSocket from 'ws'

import { createDocumentSnapshot, serializeDocumentSnapshot } from '../../src/utils/document-file.js'
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const CDP = required('CDP_URL').replace(/\/$/, '')

// ---------------------------------------------------------------------------------------------
// The picture: a 48x32 PNG in two colours.
// ---------------------------------------------------------------------------------------------
const png = () => {
  const WIDTH = 48
  const HEIGHT = 32
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(zlib.crc32(body), 8 + data.length)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(WIDTH, 0)
  header.writeUInt32BE(HEIGHT, 4)
  header[8] = 8
  header[9] = 2
  const rows = []
  for (let y = 0; y < HEIGHT; y += 1) {
    const row = Buffer.alloc(1 + WIDTH * 3)
    for (let x = 0; x < WIDTH; x += 1) {
      const left = x < WIDTH / 2
      row[1 + x * 3] = left ? 0x2a : 0xe0
      row[2 + x * 3] = left ? 0x6f : 0x90
      row[3 + x * 3] = left ? 0xc0 : 0x20
    }
    rows.push(row)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const PICTURE = `data:image/png;base64,${png().toString('base64')}`

// ---------------------------------------------------------------------------------------------
// The document: four chapters, two paragraphs and two figures each, a page break before chapters
// two to four, the third chapter on landscape paper. Every paragraph and caption has words of its
// own, so a check finds the one it means.
// ---------------------------------------------------------------------------------------------
const CHAPTERS = ['Pendahuluan', 'Tinjauan Pustaka', 'Metode Penelitian', 'Hasil dan Pembahasan']
const KEYS = ['pendahuluan', 'tinjauan', 'metode', 'hasil']
const ORDINALS = ['pertama', 'kedua']
// The third chapter on landscape paper and the fourth back on portrait, as the thesis turns its wide
// tables. Sections that differ in paper are what make every block carry the number of its section,
// which a break added or taken away before them changes for every block after it.
const ORIENTATION = [null, null, 'landscape', 'portrait']
const FILLER =
  'Model jaringan saraf konvolusi dikompresi dengan pemangkasan filter dan kuantisasi, lalu ' +
  'dipetakan ke akselerator perangkat keras sehingga latensi turun sementara akurasi tetap terjaga.'
const figure = (key, n) =>
  '<table style="width: 488px;"><colgroup><col style="width: 488px;"></colgroup><tbody><tr>' +
  '<th colspan="1" rowspan="1" colwidth="488">' +
  `<figure data-type="image" type="image/png" name="gambar-${key}-${n}.png" uploaded="true" error="false" previewtype="image" inline="false" style="justify-content: center;">` +
  `<img src="${PICTURE}" width="240" height="160"><figcaption></figcaption></figure>` +
  `<p class="pdoc-profile-figure">Gambar ${key} ${ORDINALS[n]}</p>` +
  '</th></tr></tbody></table>'
const CONTENT = [
  '<p style="text-align: center;"><b>DOKUMEN UJI</b></p>',
  ...CHAPTERS.flatMap((title, c) => [
    ...(c ? [`<div class="pdoc-page-break" data-line-number="false"${ORIENTATION[c] ? ` data-section-orientation="${ORIENTATION[c]}"` : ''}></div>`] : []),
    `<h1 class="pdoc-profile-h1">${title}</h1>`,
    ...ORDINALS.flatMap((ordinal, n) => [
      `<p class="pdoc-profile-paragraph">Paragraf ${KEYS[c]} ${ordinal}. ${FILLER}</p>`,
      figure(KEYS[c], n),
    ]),
  ]),
].join('')

const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-edit-before-figures-'))
const FILE = path.join(folder, 'edit-before-figures.json')
await fs.writeFile(FILE, serializeDocumentSnapshot(createDocumentSnapshot({
  content: CONTENT,
  document: { title: 'edit-before-figures' },
  page: {
    layout: 'page',
    size: { label: 'A4', width: 21, height: 29.7 },
    margin: { left: 3.18, right: 3.18, top: 2.54, bottom: 2.54 },
    orientation: 'portrait',
    background: '#ffffff',
    watermark: { type: 'compact', alpha: 0.2, fontColor: '#000000', fontSize: 16, fontFamily: 'SimSun', fontWeight: 'normal', text: '' },
    showBreakMarks: false,
    showLineNumber: false,
    showBookmark: false,
    showToc: false,
    zoomLevel: 100,
    preview: { enabled: false },
  },
  editorVersion: 'test',
})))

const t = await openEditor({ name: 'edit-before-figures', defaultProfiles: true })
t.atExit(() => fs.rm(folder, { recursive: true, force: true }))
const { evaluate, click, clickAt, type, key, ctrl, check, byText } = t

// ---------------------------------------------------------------------------------------------
// The file chooser. The harness passes no browser events on, so the test holds a session of its own
// on the same tab: there the chooser is intercepted, and answered with the one file.
// ---------------------------------------------------------------------------------------------
const chooser = await (async () => {
  const { webSocketDebuggerUrl } = JSON.parse((await request('GET', `${CDP}/json/version`)).body)
  const ws = new WebSocket(webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
  let id = 0
  const pending = new Map()
  // Answered the moment it opens: its input element is held by nothing but the editor's closure,
  // and a wait of even a tenth of a second let it be collected before the answer.
  let wanted = null
  const answered = []
  let sessionId = null
  const call = (method, params = {}, session) => new Promise((resolve, reject) => {
    const i = ++id
    const timer = setTimeout(() => { pending.delete(i); reject(new Error(`${method} timed out`)) }, 30000)
    pending.set(i, (m) => { clearTimeout(timer); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result) })
    ws.send(JSON.stringify({ id: i, method, params, sessionId: session }))
  })
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw))
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Page.fileChooserOpened') {
      const file = wanted
      wanted = null
      if (!file) { answered.push({ error: 'no file was waiting' }); return }
      call('DOM.setFileInputFiles', { files: [file], backendNodeId: msg.params.backendNodeId }, sessionId)
        .then(() => answered.push({ ok: true }), (e) => answered.push({ error: e.message }))
    }
  })
  ;({ sessionId } = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true }))
  await call('Page.enable', {}, sessionId)
  await call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)
  t.atExit(() => { ws.close() })
  return {
    choose: async (file, open) => {
      wanted = file
      await open()
      for (let i = 0; i < 50 && answered.length === 0; i += 1) await sleep(100)
      wanted = null
      return answered.shift() || { error: 'the chooser did not open' }
    },
  }
})()

// ---------------------------------------------------------------------------------------------
// Controls, and what is drawn.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const STATUS = `document.querySelector('[data-testid="document-status"]')`
const LOCAL_TAB = `[...document.querySelectorAll('.pdoc-tabs__nav-item')].find((el) => el.offsetParent && (el.textContent || '').includes('From Local File'))`
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
// The block of the page whose own words include `words`, never one inside a figure or a label.
const block = (words) =>
  `[...document.querySelectorAll('.ProseMirror p, .ProseMirror h1')]` +
  `.find((el) => !el.closest('[contenteditable=false]') && (el.textContent || '').includes(${JSON.stringify(words)}))`
const BREAKS = `[...document.querySelectorAll('.ProseMirror .pdoc-page-break')]`
// A point just inside the end of a block's last line of text, to put the caret there with a click.
const endOf = (expression) => evaluate(`(() => {
  const el = ${expression}
  if (!el) return null
  el.scrollIntoView({ block: 'center', behavior: 'instant' })
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => n.parentElement.closest('[contenteditable=false]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  let last = null
  while (walker.nextNode()) if (walker.currentNode.textContent.trim()) last = walker.currentNode
  if (!last) return null
  const range = document.createRange()
  range.setStart(last, last.textContent.length)
  const rect = [...range.getClientRects()].pop()
  return rect ? { x: Math.round(rect.right) - 1, y: Math.round(rect.top + rect.height / 2) } : null
})()`)
const caretAtEndOf = async (label, expression) => {
  const spot = await endOf(expression)
  if (!spot) throw new Error(`${label}: not on the page`)
  await clickAt(spot.x, spot.y)
  await key('End')
  await sleep(300)
}
const shown = async (expression) => {
  for (let i = 0; i < 50; i += 1) {
    if (await evaluate(`!!(${expression})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`).catch(() => false)) return true
    await sleep(200)
  }
  return false
}
const page = () => evaluate(`(() => {
  const labels = [...document.querySelectorAll('.ProseMirror .pdoc-heading-number')].map((el) => el.textContent.replace(/\\s+/g, ' ').trim())
  return {
    editor: !!document.querySelector('.ProseMirror'),
    text: (document.querySelector('.ProseMirror')?.textContent || '').length,
    chapters: labels.filter((l) => l.startsWith('BAB')),
    figures: labels.filter((l) => l.startsWith('Figure')),
    pictures: [...document.querySelectorAll('.ProseMirror figure img')].filter((img) => img.complete && img.naturalWidth > 0).length,
    breaks: ${BREAKS}.length,
  }
})()`)

// The file, opened afresh, on a page reloaded first: a case that took the editor down must not leave
// the next one without it.
const openTheFile = async () => {
  await t.reload()
  await click('the save status button', STATUS)
  await shown(button('Open Document...'))
  await sleep(300)
  await click('Open Document...', button('Open Document...'))
  await shown(LOCAL_TAB)
  await sleep(500)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await click('the From Local File tab', LOCAL_TAB)
    if (await shown(button('Choose Document File...'))) break
  }
  const chosen = await chooser.choose(FILE, () => click('Choose Document File...', button('Choose Document File...')))
  if (!chosen.ok) throw new Error(`the file chooser: ${chosen.error}`)
  await sleep(900)
  if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
    await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
  }
  for (let i = 0; i < 60; i += 1) {
    if (await evaluate(`!!(${block('Paragraf hasil kedua')})`)) break
    await sleep(250)
  }
  await t.waitForLayout()
  return page()
}

const CHAPTER_LABELS = (n) => ['BAB I', 'BAB II', 'BAB III', 'BAB IV', 'BAB V'].slice(0, n)
const ALL = 8
// The errors of one case, taken out of the run's list so each case answers for its own.
const errorsOf = (from) => t.pageErrors.splice(from)
const noError = (errors) =>
  check('the page reported no error', errors.length === 0, errors[0]?.split('\n').slice(0, 3).join(' | ').slice(0, 400))

// ---------------------------------------------------------------------------------------------
console.log('\nThe document, opened from its file')
const opened = await openTheFile()
check('it opened with four chapters, numbered', JSON.stringify(opened.chapters) === JSON.stringify(CHAPTER_LABELS(4)), JSON.stringify(opened.chapters))
check(`and its ${ALL} figures, numbered and drawn`, opened.figures.length === ALL && opened.pictures === ALL, `${JSON.stringify(opened.figures)} drawn ${opened.pictures}`)
check('and three page breaks', opened.breaks === 3, String(opened.breaks))
noError(errorsOf(0))

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a chapter heading typed after the second chapter title')
await caretAtEndOf('the second chapter title', block('Tinjauan Pustaka'))
let from = t.pageErrors.length
await key('Enter')
await sleep(400)
await type('#')
await sleep(150)
await type(' ')
await sleep(600)
await type('Bab sisipan')
await sleep(2500)
let now = await page()
check('the editor is still on the page', now.editor && now.text > 1000, JSON.stringify({ editor: now.editor, text: now.text }))
const inserted = await evaluate(`(() => {
  const el = ${block('Bab sisipan')}
  return el ? { tag: el.tagName.toLowerCase(), label: el.querySelector('.pdoc-heading-number')?.textContent.replace(/\\s+/g, ' ').trim() ?? null } : null
})()`)
check('the words are a new chapter, BAB III', inserted?.tag === 'h1' && inserted?.label === 'BAB III', JSON.stringify(inserted))
check('the chapters after it are numbered on', JSON.stringify(now.chapters) === JSON.stringify(CHAPTER_LABELS(5)), JSON.stringify(now.chapters))
const methodFigure = await evaluate(`${block('Gambar metode pertama')}?.querySelector('.pdoc-heading-number')?.textContent.trim() ?? null`)
check('the figures after it are renumbered: the first figure of Metode is 4.1', methodFigure === 'Figure 4.1', methodFigure)
check(`every picture is drawn, ${ALL}`, now.pictures === ALL, String(now.pictures))
await type(' kedua')
await sleep(800)
check('and typing still goes into it', !!(await evaluate(`!!(${block('Bab sisipan kedua')})`)))
noError(errorsOf(from))
await t.shoot('edit-before-figures-heading.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the page break before the second chapter cut, and pasted into the first')
await openTheFile()
from = t.pageErrors.length
await click('the page break before Tinjauan Pustaka', `${BREAKS}[0]`)
await sleep(400)
await ctrl('x', 'cut')
await sleep(2500)
now = await page()
check('after the cut the editor is still on the page', now.editor && now.text > 1000, JSON.stringify({ editor: now.editor, text: now.text }))
check('and two breaks are left', now.breaks === 2, String(now.breaks))
if (now.editor) {
  await caretAtEndOf('the first paragraph of the first chapter', block('Paragraf pendahuluan pertama'))
  await ctrl('v', 'paste')
  await sleep(2500)
}
now = await page()
check('after the paste the editor is still on the page', now.editor && now.text > 1000, JSON.stringify({ editor: now.editor, text: now.text }))
check('three breaks again', now.breaks === 3, String(now.breaks))
check('the chapters are numbered as before', JSON.stringify(now.chapters) === JSON.stringify(CHAPTER_LABELS(4)), JSON.stringify(now.chapters))
check(`every picture is drawn, ${ALL}`, now.pictures === ALL, String(now.pictures))
noError(errorsOf(from))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: a page break added with the Page tab, clicked, and deleted')
await openTheFile()
from = t.pageErrors.length
await caretAtEndOf('the second paragraph of the second chapter', block('Paragraf tinjauan kedua'))
await click('the Page tab', ribbonTab('Page'))
await sleep(400)
await click('Page Break', ribbonButton('Page Break'))
await t.waitForLayout()
now = await page()
check('after the break is added the editor is still on the page', now.editor && now.text > 1000, JSON.stringify({ editor: now.editor, text: now.text }))
check('four breaks', now.breaks === 4, String(now.breaks))
if (now.editor) {
  // The new break is the first one after the paragraph the caret was in.
  await click('the new break', `(() => {
    const p = ${block('Paragraf tinjauan kedua')}
    return ${BREAKS}.find((el) => p && (p.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))
  })()`)
  await sleep(400)
  await key('Delete')
  await t.waitForLayout()
}
now = await page()
check('after it is deleted the editor is still on the page', now.editor && now.text > 1000, JSON.stringify({ editor: now.editor, text: now.text }))
check('three breaks again', now.breaks === 3, String(now.breaks))
check('the chapters are numbered as before', JSON.stringify(now.chapters) === JSON.stringify(CHAPTER_LABELS(4)), JSON.stringify(now.chapters))
check(`every picture is drawn, ${ALL}`, now.pictures === ALL, String(now.pictures))
noError(errorsOf(from))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: the page break before the second chapter clicked and deleted with Delete')
await openTheFile()
from = t.pageErrors.length
await click('the page break before Tinjauan Pustaka', `${BREAKS}[0]`)
await sleep(400)
await key('Delete')
await sleep(2500)
now = await page()
check('the editor is still on the page', now.editor && now.text > 1000, JSON.stringify({ editor: now.editor, text: now.text }))
check('two breaks are left', now.breaks === 2, String(now.breaks))
// When the update threw, the key went on to the browser's own Delete, which took the next character
// as well: in the thesis "DAFTAR ISI" was left as "AFTAR ISI".
const title = await evaluate(`(() => {
  const el = ${block('Pustaka')}
  if (!el) return null
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => n.parentElement.closest('[contenteditable=false]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  let text = ''
  while (walker.nextNode()) text += walker.currentNode.textContent
  return text.trim()
})()`)
check('the chapter title after it is whole, Tinjauan Pustaka', title === 'Tinjauan Pustaka', JSON.stringify(title))
check(`every picture is drawn, ${ALL}`, now.pictures === ALL, String(now.pictures))
noError(errorsOf(from))

await t.done('an edit in front of figures keeps the editor, its numbers and its pictures.')
