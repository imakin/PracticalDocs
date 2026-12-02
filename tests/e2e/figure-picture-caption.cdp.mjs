/**
 * A picture inserted through the Insert tab, captioned through the Caption dialog and numbered by the
 * Figure profile, survives a save to the server and an open.
 *
 * Nothing else covers this route. The tests that hold pictures build them with `setImage` and a
 * hand-made upload, and the Caption dialog was never opened by any test. So this does what the writer
 * does, with the mouse and the keyboard only:
 *
 * - a chapter heading and a sentence typed into an empty document;
 * - Insert > Image > Image, and a picture chosen in the file chooser that opens. The chooser is the
 *   browser's own; the test answers it the way a person would, with one file, through the DevTools
 *   protocol's file-chooser interception, because a headless browser has no window to show it in;
 * - the Caption button refused while the caret is in a sentence, and offered once the picture is
 *   clicked; the caption typed into its dialog;
 * - a caption sentence typed under the picture and given the Figure profile with its card, which is
 *   how a figure is numbered (adr/0017: the number is on the caption the writer wrote);
 * - saved through the save popup to the test's own storage server, New Document, opened again
 *   through the Open dialog.
 *
 * The picture is the test's own: a PNG made here, written to a folder of its own under the system's
 * temporary folder and removed on every way out, as is the document it stores under its own name.
 *
 * Endpoints come from CDP_URL, EDITOR_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

import WebSocket from 'ws'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const CDP = required('CDP_URL').replace(/\/$/, '')
const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-figure-picture-caption'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

// ---------------------------------------------------------------------------------------------
// The picture: a 48x32 PNG in two colours, made here so its bytes and size are known exactly.
// ---------------------------------------------------------------------------------------------
const WIDTH = 48
const HEIGHT = 32
const png = () => {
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
  header[8] = 8 // bits per channel
  header[9] = 2 // RGB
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
const PICTURE = png()
const PICTURE_SHA = crypto.createHash('sha256').update(PICTURE).digest('hex')
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-figure-test-'))
const PICTURE_FILE = path.join(folder, 'diagram-alir.png')
await fs.writeFile(PICTURE_FILE, PICTURE)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  await fs.rm(folder, { recursive: true, force: true })
  process.exit(1)
}
await removeOwnDocument()

const t = await openEditor({
  name: 'figure-picture-caption',
  defaultProfiles: true,
  serverUrl: `${STORAGE}/api/documents/save`,
})
t.atExit(removeOwnDocument)
t.atExit(() => fs.rm(folder, { recursive: true, force: true }))
const { evaluate, click, clickAt, type, key, check, byText } = t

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
  // The chooser is answered the moment it opens. Its input element is held by nothing but the
  // editor's closure, and a wait of even a tenth of a second let it be collected before the answer.
  let wanted = null
  const answered = []
  const answer = (params) => {
    const file = wanted
    wanted = null
    if (!file) { answered.push({ params, error: 'no file was waiting' }); return }
    call('DOM.setFileInputFiles', { files: [file], backendNodeId: params.backendNodeId }, sessionId)
      .then(() => answered.push({ params }), (e) => answered.push({ params, error: e.message }))
  }
  let sessionId = null
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw))
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Page.fileChooserOpened') {
      answer(msg.params)
    }
  })
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const i = ++id
    const timer = setTimeout(() => { pending.delete(i); reject(new Error(`${method} timed out`)) }, 30000)
    pending.set(i, (m) => { clearTimeout(timer); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result) })
    ws.send(JSON.stringify({ id: i, method, params, sessionId }))
  })
  ;({ sessionId } = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true }))
  await call('Page.enable', {}, sessionId)
  await call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)
  t.atExit(() => { ws.close() })
  return {
    /** Clicks what opens the chooser, and answers it with the one file. */
    choose: async (file, open) => {
      wanted = file
      await open()
      for (let i = 0; i < 50 && answered.length === 0; i += 1) await sleep(100)
      wanted = null
      const result = answered.shift()
      return result && !result.error ? result.params : (result ? { error: result.error } : null)
    },
  }
})()

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const profileCard = (name) =>
  `[...document.querySelectorAll('.pdoc-heading-container .card')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().startsWith(${JSON.stringify(name)}))`
const block = (text) =>
  `[...document.querySelectorAll('.pdoc-page-content p, .pdoc-page-content h1')]` +
  `.find((el) => !el.closest('figure') && (el.textContent || '').includes(${JSON.stringify(text)}))`
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
const dialogInput = (header) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  while (box && !box.querySelector('input')) box = box.parentElement
  return box ? box.querySelector('input') : null
})()`
const rowButton = (name) => `(() => {
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(name)}))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`
const PICTURE_EL = `document.querySelector('.pdoc-page-content figure[data-type="image"] img')`

const until = async (expression, { tries = 40, every = 300 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
// The messages on screen, read and never removed: they are the app's own elements.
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
const clickEndOf = async (label, expression) => {
  await click(label, expression)
  const spot = await evaluate(`(() => {
    const el = ${expression}
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null)
    let node, last = null
    while ((node = walk.nextNode())) if (node.textContent.length) last = node
    const range = document.createRange()
    range.selectNodeContents(last)
    const r = [...range.getClientRects()].filter((c) => c.width > 0).pop()
    return { x: Math.round(r.right + 2), y: Math.round(r.top + r.height / 2) }
  })()`)
  await clickAt(spot.x, spot.y)
}
// Whether the Caption button can be pressed: the button itself, or the control wrapped round it.
const captionDisabled = () => evaluate(`(() => {
  const el = ${ribbonButton('Caption')}
  if (!el) return null
  return el.disabled === true || el.classList.contains('disabled') || el.getAttribute('aria-disabled') === 'true' ||
    !!el.closest('[disabled], .disabled, [class*="is-disabled"]')
})()`)

// What the page shows, and what the editor holds. Read, never written.
const state = () => evaluate(`(() => {
  const figures = [...document.querySelectorAll('.pdoc-page-content figure[data-type="image"]')].map((f) => {
    const img = f.querySelector('img')
    const cap = f.querySelector('figcaption')
    return {
      src: img?.getAttribute('src') || null,
      loaded: !!img && img.complete && img.naturalWidth > 0,
      size: img ? img.naturalWidth + 'x' + img.naturalHeight : null,
      caption: (cap?.textContent || '').trim(),
      captionShown: !!cap && getComputedStyle(cap).display !== 'none',
    }
  })
  const captions = [...document.querySelectorAll('.pdoc-page-content p')].filter((p) => !p.closest('figure')).map((p) => ({
    number: p.querySelector('.pdoc-heading-number')?.textContent.trim() ?? '',
    text: [...p.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(),
  }))
  const headings = [...document.querySelectorAll('.pdoc-page-content h1')].map((h) => h.querySelector('.pdoc-heading-number')?.textContent.trim() ?? '')
  const images = []
  window.__ed?.state.doc.descendants((n) => { if (n.type.name === 'image') images.push({ src: n.attrs.src, inline: n.attrs.inline, caption: n.textContent }) })
  const blocks = (window.__ed?.state.doc.content.content || []).map((n) => n.type.name + (n.textContent ? ':' + n.textContent.slice(0, 24) : ''))
  return { figures, captions, headings, images, blocks }
})()`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a picture chosen through Insert > Image lands in the document')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Hasil Penelitian')
await key('Enter')
await type('Alur kerja sistem digambarkan di bawah.')
await sleep(800)
await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(400)
await click('the chapter heading', block('Hasil Penelitian'))
await click('the Title 1 profile card', profileCard('Title 1 (H1)'))
await sleep(1200)

await clickEndOf('the end of the sentence', block('Alur kerja sistem'))
await click('the Insert tab of the ribbon', ribbonTab('Insert'))
await sleep(500)
check('with the caret in a sentence, Caption cannot be pressed', (await captionDisabled()) === true, String(await captionDisabled()))
await click('the Image button', ribbonButton('Image'))
await until(`[...document.querySelectorAll('.pdoc-image-dropdown-title')].some((el) => el.offsetParent)`)
const chosen = await chooser.choose(PICTURE_FILE, () => click('the Image entry of its menu', byText('.pdoc-image-dropdown-title', 'Image')))
// The editor's chooser allows several files (`useFileDialog`'s default); the writer picks one.
check('a file chooser opened, and one picture was chosen in it', !!chosen && !chosen.error, JSON.stringify(chosen))
await until(`${PICTURE_EL}?.complete && ${PICTURE_EL}.naturalWidth > 0`)
await sleep(800)

const a = await state()
console.log(`          ${JSON.stringify(a)}`)
check('one picture is in the document, as a block', a.images.length === 1 && a.images[0].inline === false, JSON.stringify(a.images))
check('it is drawn at its own size', a.figures[0]?.loaded === true && a.figures[0]?.size === `${WIDTH}x${HEIGHT}`, JSON.stringify(a.figures[0]))
await t.shoot('figure-picture-caption-inserted.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the Caption dialog captions the picture once it is clicked')

await click('the picture', PICTURE_EL)
await sleep(500)
check('with the picture clicked, Caption can be pressed', (await captionDisabled()) === false, String(await captionDisabled()))
await click('the Caption button', ribbonButton('Caption'))
check('the Caption dialog opened', await until(dialogInput('Caption')))
await click('the caption field', dialogInput('Caption'))
await type('Diagram alir sistem')
await sleep(300)
await click('Apply Caption', dialogButton('Caption', 'Apply Caption'))
await sleep(1000)

const b = await state()
console.log(`          ${JSON.stringify(b)}`)
check('the dialog closed', !(await evaluate(`!!(${dialogInput('Caption')})`)))
check('the picture carries the caption', b.images[0]?.caption === 'Diagram alir sistem', JSON.stringify(b.images))
check('and shows it under the picture', b.figures[0]?.caption === 'Diagram alir sistem' && b.figures[0]?.captionShown === true, JSON.stringify(b.figures[0]))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: a sentence under the picture, given the Figure profile, numbers the figure')

// The first paragraph after the picture: a figure's number is on the caption the writer writes there.
const AFTER_PICTURE = `(() => {
  const blocks = [...document.querySelector('.ProseMirror').children]
  const at = blocks.findIndex((el) => el.matches('figure[data-type="image"]') || el.querySelector('figure[data-type="image"]'))
  return at < 0 ? null : blocks.slice(at + 1).find((el) => el.matches('p'))
})()`
check('there is a paragraph under the picture to write in', await until(AFTER_PICTURE, { tries: 5 }))
await click('the paragraph under the picture', AFTER_PICTURE)
await type('Alur data penelitian')
await sleep(500)
await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(400)
await click('the caption sentence', block('Alur data penelitian'))
await click('the Figure profile card', profileCard('Figure'))
await sleep(1500)

const c = await state()
const numbered = c.captions.find((p) => p.text.includes('Alur data penelitian'))
console.log(`          ${JSON.stringify(c)}`)
check('the caption sentence wears the figure number of chapter I', numbered?.number === 'Figure 1.1', JSON.stringify(numbered))
await t.shoot('figure-picture-caption-numbered.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: saved to the server, the picture is stored as its own bytes')

await openStatusPopup()
const nameSpot = await t.centreOf(FILE_NAME)
await clickAt(nameSpot.x, nameSpot.y, { clickCount: 3 })
await type(DOC)
await sleep(300)
const beforeSave = await messages()
await click('Save', button('Save'))
const saved = await newMessage(beforeSave)
check('the save reached the test\'s own server', saved.includes(DOC), saved)
await clickAt(1500, 600)
await sleep(600)

const stored = await request('GET', `${STORAGE}/api/documents/load?id=${DOC}`)
const storedBody = stored.status === 200 ? JSON.parse(stored.body) : {}
const asset = (storedBody.assets || []).find((x) => x.sha256 === PICTURE_SHA)
const html = storedBody.document?.html || ''
check('the server holds the picture, byte for byte', !!asset, JSON.stringify((storedBody.assets || []).map((x) => ({ name: x.name, length: x.length }))))
check('the stored document points at it by a relative path, not at the tab', !!asset && html.includes(`./assets/${asset.name}`) && !html.includes('blob:'),
  (html.match(/<img\b[^>]*>/) || [''])[0])
check('and keeps the caption with it', html.includes('Diagram alir sistem'), `${html.length} bytes`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: New Document, then the saved one opened again through the Open dialog')

await openStatusPopup()
await click('New Document', button('New Document'))
await sleep(600)
await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
await sleep(1500)
const empty = await state()
check('the page is empty before the document is opened again', empty.images.length === 0 && empty.figures.length === 0, JSON.stringify(empty.blocks))

await openStatusPopup()
await click('Open Document...', button('Open Document...'))
check('the saved document is listed', await until(rowButton(DOC), { tries: 30 }))
await click(`the row of ${DOC}`, rowButton(DOC))
await sleep(900)
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
await until(`${PICTURE_EL}?.complete && ${PICTURE_EL}.naturalWidth > 0`)
await t.waitForLayout()

const e = await state()
const numberedAgain = e.captions.find((p) => p.text.includes('Alur data penelitian'))
console.log(`          ${JSON.stringify(e)}`)
check('the picture came back from the server and is drawn at its own size',
  e.figures.length === 1 && e.figures[0].loaded === true && e.figures[0].size === `${WIDTH}x${HEIGHT}` && (e.figures[0].src || '').startsWith(STORAGE),
  JSON.stringify(e.figures))
check('with its caption', e.figures[0]?.caption === 'Diagram alir sistem' && e.figures[0]?.captionShown === true, JSON.stringify(e.figures[0]))
check('and the figure number on the sentence under it', numberedAgain?.number === 'Figure 1.1', JSON.stringify(numberedAgain))
await t.shoot('figure-picture-caption-reopened.png')

await t.done('a picture inserted through the Insert tab keeps its caption, its number and its bytes through a save and an open.')
