/**
 * A bubble action that changes a picture leaves the picture selected, with its bubble, so the next
 * action can follow at once.
 *
 * Flip, Rotate, keep proportion, the alignment buttons and Image Floating change the picture's
 * attributes. Each did it by putting a new copy of the picture in its place, and the selection did not
 * survive that: the caret went into the block picture's caption, or beside the inline picture, the
 * picture bubble went away, and every further action needed another click on the picture.
 *
 * Driven by the mouse: Insert > Image > Image and Inline Image with the file chooser, a click on the
 * picture, and the bubble's buttons. For a block picture and an inline one:
 *
 * - select, Flip Horizontally, Rotate Clockwise, Flip Vertically: after each the picture is still
 *   selected and its bubble offers Crop Image, and the picture is flipped and turned as asked;
 * - then Rotate Counter-Clockwise, Lock Image Aspect Ratio twice, Center, Right, Left, Image Floating
 *   twice: the same after each;
 * - Reset All Settings: the picture is as it was, still selected.
 * - A block picture's Show Image Description: shown, the caret goes into the description, as it is
 *   meant to; the picture selected again and the description hidden, the picture stays selected.
 *
 * The pictures are PNGs made here, written to a folder of the test's own under the system's
 * temporary folder and removed on every way out; nothing is saved.
 *
 * Endpoints come from CDP_URL and EDITOR_URL. Per adr/0006 there is no built-in fallback.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

import WebSocket from 'ws'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const CDP = required('CDP_URL').replace(/\/$/, '')

const png = (width, height) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(zlib.crc32(body), 8 + data.length)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const rows = []
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3)
    for (let x = 0; x < width; x += 1) {
      const left = x < width / 2
      const top = y < height / 2
      row[1 + x * 3] = left ? 0x2a : 0xe0
      row[2 + x * 3] = top ? 0x6f : 0x30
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
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-picture-bubble-'))
const BLOCK_FILE = path.join(folder, 'blok.png')
const INLINE_FILE = path.join(folder, 'sebaris.png')
await fs.writeFile(BLOCK_FILE, png(400, 200))
await fs.writeFile(INLINE_FILE, png(96, 48))

const t = await openEditor({ name: 'picture-bubble-keeps-selection' })
t.atExit(() => fs.rm(folder, { recursive: true, force: true }))
const { evaluate, click, clickAt, type, key, check, byText } = t

// The file chooser, answered with one file, from a session of the check's own on the same tab.
const chooser = await (async () => {
  const { webSocketDebuggerUrl } = JSON.parse((await request('GET', `${CDP}/json/version`)).body)
  const ws = new WebSocket(webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  let id = 0
  const pending = new Map()
  let wanted = null
  const answered = []
  let sessionId = null
  const call = (method, params = {}, session) =>
    new Promise((resolve, reject) => {
      const i = ++id
      const timer = setTimeout(() => {
        pending.delete(i)
        reject(new Error(`${method} timed out`))
      }, 30000)
      pending.set(i, (m) => {
        clearTimeout(timer)
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
      })
      ws.send(JSON.stringify({ id: i, method, params, sessionId: session }))
    })
  const answer = (params) => {
    const file = wanted
    wanted = null
    if (!file) {
      answered.push({ params, error: 'no file was waiting' })
      return
    }
    call('DOM.setFileInputFiles', { files: [file], backendNodeId: params.backendNodeId }, sessionId).then(
      () => answered.push({ params }),
      (e) => answered.push({ params, error: e.message }),
    )
  }
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw))
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Page.fileChooserOpened') {
      answer(msg.params)
    }
  })
  ;({ sessionId } = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true }))
  await call('Page.enable', {}, sessionId)
  await call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)
  t.atExit(() => ws.close())
  return {
    choose: async (file, open) => {
      wanted = file
      await open()
      for (let i = 0; i < 50 && answered.length === 0; i += 1) await sleep(100)
      wanted = null
      const result = answered.shift()
      return result && !result.error ? result.params : result ? { error: result.error } : null
    },
  }
})()

// Controls and the pictures, found the way the writer finds them.
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-ribbon-container .pdoc-menu-button')].find((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})`
const bubbleButton = (text) =>
  `[...document.querySelectorAll('.pdoc-editor-bubble-menu .pdoc-menu-button')].find((b) => b.offsetParent && (b.textContent || '').trim().startsWith(${JSON.stringify(text)}))`
const KINDS = {
  block: { node: 'image', img: `document.querySelector('.ProseMirror figure.pdoc-node-view:not(.is-inline-image) img')`, entry: 'Image', file: BLOCK_FILE },
  inline: { node: 'inlineImage', img: `document.querySelector('.ProseMirror figure.is-inline-image img')`, entry: 'Inline Image', file: INLINE_FILE },
}
const until = async (expression, { tries = 40, every = 200 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const centre = (expression) =>
  evaluate(`(() => { const e = ${expression}; e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
// The picture as the document holds it, and whether it is the one selected. Read, never written.
const state = (kind) =>
  evaluate(`(() => {
  const sel = window.__ed.state.selection
  let attrs = null
  window.__ed.state.doc.descendants((n) => { if (n.type.name === ${JSON.stringify(KINDS[kind].node)} && !attrs) attrs = n.attrs })
  return {
    selected: sel.node?.type?.name === ${JSON.stringify(KINDS[kind].node)},
    selection: sel.node ? 'node ' + sel.node.type.name : 'text at ' + sel.from,
    flipX: !!attrs?.flipX, flipY: !!attrs?.flipY, angle: Number(attrs?.angle) || 0,
    // As drawn: a left-right mirror is rotateY(180deg), an upside-down one rotateX(180deg).
    mirrored: /rotateY\\(180deg\\)/.test(${KINDS[kind].img}?.style.transform || ''),
    upsideDown: /rotateX\\(180deg\\)/.test(${KINDS[kind].img}?.style.transform || ''),
    equalProportion: attrs?.equalProportion, nodeAlign: attrs?.nodeAlign ?? null, draggable: !!attrs?.draggable,
  }
})()`)
const insertPicture = async (kind) => {
  await click('the Insert tab of the ribbon', ribbonTab('Insert'))
  await sleep(500)
  await click('the Image button', ribbonButton('Image'))
  await until(`[...document.querySelectorAll('.pdoc-image-dropdown-title')].some((el) => el.offsetParent)`)
  const chosen = await chooser.choose(KINDS[kind].file, () => click(`the ${KINDS[kind].entry} entry`, byText('.pdoc-image-dropdown-title', KINDS[kind].entry)))
  check(`the ${kind} picture was chosen through Insert > Image > ${KINDS[kind].entry}`, !!chosen && !chosen.error, JSON.stringify(chosen))
  await until(`${KINDS[kind].img}?.naturalWidth > 0`)
  await sleep(1200)
}
const LAST_LINE = `[...document.querySelectorAll('.ProseMirror > p')].pop()`
const selectPicture = async (kind) => {
  // A caret in the last line first, below both pictures, where no picture bubble lies.
  await click('the last line', LAST_LINE)
  await sleep(400)
  const s = await centre(KINDS[kind].img)
  await clickAt(s.x, s.y)
  return until(`window.__ed.state.selection.node?.type?.name === ${JSON.stringify(KINDS[kind].node)}`, { tries: 15 })
}
// One bubble button pressed; then the picture must still be selected, with its bubble.
const press = async (kind, label, expect) => {
  if (!(await until(bubbleButton(label), { tries: 10 }))) {
    check(`${kind}: the bubble offers ${label}`, false)
    return
  }
  await click(label, bubbleButton(label))
  await sleep(700)
  const now = await state(kind)
  const bubble = await until(bubbleButton('Crop Image'), { tries: 5 })
  check(`${kind}: after ${label}, the picture is still selected, with its bubble`, now.selected && bubble, JSON.stringify(now))
  if (expect) check(`${kind}: ${label} did what it says`, expect(now), JSON.stringify(now))
}

// ---------------------------------------------------------------------------------------------
await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Gambar sebaris di sini: ')
await key('Enter')
await insertPicture('block')
await click('the line after the picture', LAST_LINE)
await type('Kalimat penutup.')
await click('the first line', `document.querySelector('.ProseMirror > p')`)
await key('End')
await insertPicture('inline')

for (const kind of ['inline', 'block']) {
  console.log(`\nThe ${kind} picture`)
  const first = await state(kind)
  check(`${kind}: a click selects it`, await selectPicture(kind), JSON.stringify(await state(kind)))
  await press(kind, 'Flip Horizontally', (s) => s.mirrored && !s.upsideDown)
  await press(kind, 'Rotate Clockwise', (s) => s.angle === first.angle + 90)
  await press(kind, 'Flip Vertically', (s) => s.mirrored && s.upsideDown)
  await press(kind, 'Rotate Counter-Clockwise', (s) => s.angle === first.angle)
  await press(kind, 'Lock Image Aspect Ratio', (s) => s.equalProportion === !first.equalProportion)
  await press(kind, 'Lock Image Aspect Ratio', (s) => s.equalProportion === first.equalProportion)
  await press(kind, 'Center')
  await press(kind, 'Right')
  await press(kind, 'Left')
  await press(kind, 'Image Floating', (s) => s.draggable === true)
  await press(kind, 'Image Floating', (s) => s.draggable === false)
  await press(kind, 'Reset All Settings', (s) => s.flipX === first.flipX && s.flipY === first.flipY && s.angle === first.angle)
}

console.log('\nThe block picture\'s description')
const showTitle = () => evaluate(`(() => { let a = null; window.__ed.state.doc.descendants((n) => { if (n.type.name === 'image' && !a) a = n.attrs }); return a?.showTitle })()`)
check('block: a click selects it', await selectPicture('block'))
await until(bubbleButton('Show Image Description'), { tries: 10 })
await click('Show Image Description', bubbleButton('Show Image Description'))
await sleep(900)
const shown = await state('block')
check('block: Show Image Description shows the description', (await showTitle()) === true, JSON.stringify(await showTitle()))
check('block: and puts the caret in it, as it is meant to', !shown.selected && /^text at/.test(shown.selection), JSON.stringify(shown))
check('block: a click selects the picture again', await selectPicture('block'))
await press('block', 'Show Image Description')
check('block: the description is hidden again', (await showTitle()) === false, JSON.stringify(await showTitle()))

await t.done('a bubble action that changes a picture leaves it selected, with its bubble, block or inline.')
