/**
 * A picture's bubble does not cover the writer's text.
 *
 * The bubble stood above the selected picture. Under a line of text, that line was hidden behind it:
 * a click on a word, or on an inline picture in that line, pressed one of the bubble's buttons instead
 * (Flip, as it happened). Now, for a block picture and an inline one alike:
 *
 * - a picture tall enough to hold the bubble, with a margin, has it over its own top edge;
 * - a picture too short for that has it below, when the sheet's text area has room for it;
 * - only then above;
 * - Escape closes the bubble and changes neither the document nor the selection; a click on the
 *   picture brings it back.
 *
 * Driven by the mouse and the keyboard: Insert > Image > Image and Inline Image with the file chooser,
 * clicks on the pictures and on a word, Escape. The places are read from the page as drawn.
 *
 * - Case A: a tall block picture right under a line of text that holds an inline picture. With the
 *   block picture selected, the bubble lies within the picture, and both a word on the line above and
 *   the inline picture can be clicked.
 * - Case B: a short block picture: the bubble is below it.
 * - Case C: the inline picture, too short to hold the bubble: the bubble is below it.
 * - Case D: a short block picture at the foot of a sheet, with no room below in the text area: the
 *   bubble is above it.
 * - Case E: Escape closes the bubble of the selected picture, and a click on it brings the bubble back.
 *
 * The pictures are PNGs made here, written to a folder of the test's own under the system's temporary
 * folder and removed on every way out; nothing is saved.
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
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-picture-bubble-place-'))
const TALL_FILE = path.join(folder, 'tinggi.png')
const SHORT_FILE = path.join(folder, 'pendek.png')
const INLINE_FILE = path.join(folder, 'sebaris.png')
await fs.writeFile(TALL_FILE, png(400, 200))
await fs.writeFile(SHORT_FILE, png(600, 40))
await fs.writeFile(INLINE_FILE, png(96, 48))

const t = await openEditor({ name: 'picture-bubble-placement', width: 1600, height: 1000 })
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

// Controls, pictures and places, found and read as the writer sees them.
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-ribbon-container .pdoc-menu-button')].find((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})`
const BUBBLE = `[...document.querySelectorAll('.pdoc-editor-bubble-menu')].find((el) => el.offsetParent && getComputedStyle(el).visibility !== 'hidden')`
const bubbleButton = (text) =>
  `[...document.querySelectorAll('.pdoc-editor-bubble-menu .pdoc-menu-button')].find((b) => b.offsetParent && (b.textContent || '').trim().startsWith(${JSON.stringify(text)}))`
const BLOCKS = `[...document.querySelectorAll('.ProseMirror figure.pdoc-node-view:not(.is-inline-image)')]`
const FIG = { tall: `${BLOCKS}[0]`, short: `${BLOCKS}[1]`, foot: `${BLOCKS}[2]`, inline: `document.querySelector('.ProseMirror figure.is-inline-image')` }
const until = async (expression, { tries = 40, every = 200 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const insertPicture = async (file, entry) => {
  const count = await evaluate(`document.querySelectorAll('.ProseMirror figure img').length`)
  await click('the Insert tab of the ribbon', ribbonTab('Insert'))
  await sleep(400)
  await click('the Image button', ribbonButton('Image'))
  await until(`[...document.querySelectorAll('.pdoc-image-dropdown-title')].some((el) => el.offsetParent)`)
  const chosen = await chooser.choose(file, () => click(`the ${entry} entry`, byText('.pdoc-image-dropdown-title', entry)))
  check(`a picture was chosen through Insert > Image > ${entry}`, !!chosen && !chosen.error, JSON.stringify(chosen))
  await until(`[...document.querySelectorAll('.ProseMirror figure img')].filter((i) => i.naturalWidth > 0).length > ${count}`)
  await sleep(1000)
}
const LAST_LINE = `[...document.querySelectorAll('.ProseMirror > p')].pop()`
// A picture's places: the picture itself (its frame), its whole figure, its sheet's text area, and the
// bubble's box, each as drawn.
const places = (fig) =>
  evaluate(`(() => {
  const fig = ${fig}
  const frame = fig.querySelector('.pdoc-node-image-frame').getBoundingClientRect()
  const box = fig.getBoundingClientRect()
  const sheet = [...document.querySelectorAll('.pdoc-page-content > .pdoc-page-sheet')].find((s) => { const r = s.getBoundingClientRect(); return box.top >= r.top && box.top < r.bottom })
  const columnBottom = sheet?.querySelector('.pdoc-page-sheet-guide.bottom')?.getBoundingClientRect().top ?? null
  const b = (${BUBBLE})?.getBoundingClientRect()
  const r = (x) => Math.round(x)
  return {
    frame: { top: r(frame.top), bottom: r(frame.bottom) }, figure: { top: r(box.top), bottom: r(box.bottom) },
    columnBottom: columnBottom === null ? null : r(columnBottom),
    bubble: b ? { top: r(b.top), bottom: r(b.bottom), height: r(b.height) } : null,
  }
})()`)
// The document without the pictures' Reset All snapshots, which a first click on a picture takes.
const DOC_JSON = `JSON.stringify(window.__ed.getJSON(), (key, value) => (key === 'initialAttrs' ? undefined : value))`
// A caret in a line of text first, so the picture's click is a fresh selection: Escape closes a
// picture bubble that may lie over the last line, and the line clicked is one the bubble leaves free.
const selectFigure = async (fig) => {
  await key('Escape')
  await sleep(300)
  const spot = await evaluate(`(() => {
    for (const p of [${LAST_LINE}, document.querySelector('.ProseMirror > p')]) {
      const r = p.getBoundingClientRect()
      const x = Math.round(r.left + 8), y = Math.round(r.top + Math.min(r.height, 24) / 2)
      const top = document.elementFromPoint(x, y)
      if (top && p.contains(top)) return { x, y }
    }
    return null
  })()`)
  if (spot) await clickAt(spot.x, spot.y)
  await sleep(300)
  const s = await evaluate(`(() => { const e = (${fig}).querySelector('img'); e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  await sleep(300)
  const again = await evaluate(`(() => { const r = (${fig}).querySelector('img').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  await clickAt(again.x, again.y)
  await until(`window.__ed.state.selection.node && (${fig}).contains(window.__ed.view.nodeDOM(window.__ed.state.selection.from))`, { tries: 15 })
  await until(BUBBLE, { tries: 10 })
  await sleep(500)
}

// ---------------------------------------------------------------------------------------------
console.log('\nThe document: a line with an inline picture, a tall picture, a line, a short picture, a line')
await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Kata pertama di baris ini ')
await key('Enter')
await insertPicture(TALL_FILE, 'Image')
await click('the line after it', LAST_LINE)
await type('Kalimat di bawah gambar tinggi.')
await key('Enter')
await insertPicture(SHORT_FILE, 'Image')
await click('the line after it', LAST_LINE)
await type('Kalimat di bawah gambar pendek.')
await click('the first line', `document.querySelector('.ProseMirror > p')`)
await key('End')
await insertPicture(INLINE_FILE, 'Inline Image')
await t.waitForLayout()

console.log('\nCase A: a tall block picture right under a line of text')
await selectFigure(FIG.tall)
const a = await places(FIG.tall)
console.log(`  ${JSON.stringify(a)}`)
check('the bubble lies over the picture\'s own top edge, within the picture', !!a.bubble && a.bubble.top >= a.frame.top && a.bubble.bottom <= a.frame.bottom, JSON.stringify(a))
const word = await evaluate(`(() => {
  const p = document.querySelector('.ProseMirror > p')
  const text = [...p.childNodes].find((n) => n.nodeType === 3)
  const i = text.textContent.indexOf('pertama')
  const range = document.createRange()
  range.setStart(text, i)
  range.setEnd(text, i + 'pertama'.length)
  const r = range.getBoundingClientRect()
  const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2)
  return { x, y, inBubble: !!document.elementFromPoint(x, y)?.closest('.pdoc-editor-bubble-menu') }
})()`)
check('a word on the line above is not under the bubble', !word.inBubble, JSON.stringify(word))
const docBefore = await evaluate(DOC_JSON)
await clickAt(word.x, word.y)
await sleep(500)
check('a click on it puts the caret in that line', await evaluate(`(() => { const s = window.__ed.state.selection; return !s.node && s.$from.parent.textContent.startsWith('Kata pertama') })()`), await evaluate(`JSON.stringify(window.__ed.state.selection.toJSON())`))
await selectFigure(FIG.tall)
const inl = await evaluate(`(() => { const r = (${FIG.inline}).querySelector('img').getBoundingClientRect(); const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2); return { x, y, inBubble: !!document.elementFromPoint(x, y)?.closest('.pdoc-editor-bubble-menu') } })()`)
check('the inline picture on that line is not under the bubble', !inl.inBubble, JSON.stringify(inl))
await clickAt(inl.x, inl.y)
check('a click on it selects it and brings its bubble', await until(`window.__ed.state.selection.node?.type?.name === 'inlineImage'`, { tries: 15 }) && await until(bubbleButton('Crop Image'), { tries: 10 }))
check('and the document is as it was: nothing was pressed by mistake', (await evaluate(DOC_JSON)) === docBefore)

console.log('\nCase B: a short block picture')
await selectFigure(FIG.short)
const b = await places(FIG.short)
console.log(`  ${JSON.stringify(b)}`)
check('it is too short to hold the bubble', !!b.bubble && b.frame.bottom - b.frame.top < b.bubble.height + 16, JSON.stringify(b))
check('the bubble is below it, within the sheet\'s text area', !!b.bubble && b.bubble.top >= b.figure.bottom && b.bubble.bottom <= b.columnBottom, JSON.stringify(b))

console.log('\nCase C: the inline picture')
await selectFigure(FIG.inline)
const c = await places(FIG.inline)
console.log(`  ${JSON.stringify(c)}`)
check('it is too short to hold the bubble', !!c.bubble && c.frame.bottom - c.frame.top < c.bubble.height + 16, JSON.stringify(c))
check('the bubble is below it', !!c.bubble && c.bubble.top >= c.figure.bottom, JSON.stringify(c))

console.log('\nCase D: a short block picture at the foot of a sheet')
// Lines are added until the room left in the first sheet's text area is just more than the short
// picture needs, and the picture goes there.
const shortHeight = b.figure.bottom - b.figure.top
let room = null
for (let i = 0; i < 60; i += 1) {
  await click('the last line', LAST_LINE)
  await key('End')
  await key('Enter')
  await type(`Baris ${i + 1}.`)
  await t.waitForLayout()
  room = await evaluate(`(() => {
    const p = ${LAST_LINE}
    const r = p.getBoundingClientRect()
    const sheet = [...document.querySelectorAll('.pdoc-page-content > .pdoc-page-sheet')].find((s) => { const q = s.getBoundingClientRect(); return r.top >= q.top && r.top < q.bottom })
    const first = document.querySelector('.pdoc-page-content > .pdoc-page-sheet')
    if (sheet !== first) return -1
    return Math.round(sheet.querySelector('.pdoc-page-sheet-guide.bottom').getBoundingClientRect().top - r.bottom)
  })()`)
  if (room >= 0 && room < shortHeight + 30) break
}
console.log(`  room left under the last line of the first sheet: ${room} px; the short picture takes ${shortHeight}`)
await key('Enter')
await insertPicture(SHORT_FILE, 'Image')
await t.waitForLayout()
await selectFigure(FIG.foot)
const d = await places(FIG.foot)
console.log(`  ${JSON.stringify(d)}`)
check('the picture stands at the foot of the sheet, with no room below for the bubble', !!d.bubble && d.columnBottom !== null && d.columnBottom - d.figure.bottom < d.bubble.height + 8, JSON.stringify(d))
check('the bubble is above it', !!d.bubble && d.bubble.bottom <= d.figure.top, JSON.stringify(d))

console.log('\nCase E: Escape closes the bubble')
await selectFigure(FIG.tall)
const before = await evaluate(`({ doc: JSON.stringify(window.__ed.getJSON()), sel: JSON.stringify(window.__ed.state.selection.toJSON()) })`)
check('the bubble is up', await until(BUBBLE, { tries: 5 }))
await key('Escape')
await sleep(500)
check('Escape closes it', !(await evaluate(`!!(${BUBBLE})`)))
const after = await evaluate(`({ doc: JSON.stringify(window.__ed.getJSON()), sel: JSON.stringify(window.__ed.state.selection.toJSON()) })`)
check('and changes neither the document nor the selection', after.doc === before.doc && after.sel === before.sel, `${before.sel} -> ${after.sel}`)
const s = await evaluate(`(() => { const r = (${FIG.tall}).querySelector('img').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.75) } })()`)
await clickAt(s.x, s.y)
check('a click on the picture brings the bubble back', await until(BUBBLE, { tries: 10 }))

await t.done('a picture\'s bubble stays off the writer\'s text: over a tall picture, below a short one, above at a sheet\'s foot; Escape closes it.')
