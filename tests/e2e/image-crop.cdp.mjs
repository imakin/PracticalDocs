/**
 * The crop bubble's two words do what they say: Crop Image starts a crop, Apply Crop applies it.
 *
 * A picture's bubble has one crop button whose word follows the state. Apply Crop sent the same
 * request as Crop Image, and the picture's view answered it, while a crop was running, by ending the
 * crop and dropping the box: the writer who pressed Apply Crop lost the crop, and only a double-click
 * on the box applied it.
 *
 * Checked by the mouse on a picture of the test's own, put in through Insert > Image and the file
 * chooser:
 *
 * - Case A: a click on the picture offers Crop Image; pressed, the crop box is drawn and the button
 *   reads Apply Crop.
 * - Case B: Apply Crop with the box never moved ends the crop and leaves the picture as it was.
 * - Case C: the box's corner dragged in, Apply Crop: the picture becomes the boxed part - a new picture,
 *   a new id, its width and height those of the box - the crop ends, and the button reads Crop Image.
 * - Case D: Ctrl+Z gives the picture back as it was.
 * - Case E: the corner dragged in, then a click in the page outside the picture: the crop ends and the
 *   picture is as it was.
 * - Case F: the corner dragged in and the box double-clicked: applied, as before.
 * - Case G: the corner dragged in, then Escape: the crop ends, the box is dropped, the picture is as
 *   it was and the button reads Crop Image.
 * - Case H: a picture with more pixels than it is shown at (1600x1000, drawn in the column): the crop is
 *   the box's size on the page and keeps the source's resolution, more pixels than it is drawn at.
 * - Case I: the document, its two pictures cropped, is saved with the Save button to the test's own
 *   server. A cropped picture could not be saved: Reset All's snapshot still named the picture it was
 *   cut from, by an address the save did not carry, and the save refused it. The saved folder holds
 *   both crops and both originals, and document.html each picture's snapshot.
 *
 * Every crop applied is the box exactly, to half a pixel. Every time the picture is clicked, one click
 * must select it and bring its bubble - after Ctrl+Z too, where it once took two.
 *
 * What is read is the picture as drawn and as the document holds it (its id, picture, width and
 * height), never driven through the editor. The picture is a PNG made here, written to a folder of the
 * test's own under the system's temporary folder and removed on every way out. The one save, Case I,
 * goes to the test's own server, into a document of the test's own removed before and after.
 *
 * Endpoints come from CDP_URL, EDITOR_URL, STORAGE_URL and STORAGE_DATA_DIR. Per adr/0006 there is no
 * built-in fallback.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

import WebSocket from 'ws'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const CDP = required('CDP_URL').replace(/\/$/, '')
const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DATA = path.resolve(required('STORAGE_DATA_DIR'))
const DOC = 'pdoc-test-image-crop'
const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

// The picture: 320x200, four coloured quarters, big enough for its crop box to be handled by hand.
const WIDTH = 320
const HEIGHT = 200
const png = (WIDTH = 320, HEIGHT = 200) => {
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
      const top = y < HEIGHT / 2
      row[1 + x * 3] = left ? 0x2a : 0xe0
      row[2 + x * 3] = top ? 0x6f : 0x30
      row[3 + x * 3] = left === top ? 0xc0 : 0x20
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
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-image-crop-test-'))
const PICTURE_FILE = path.join(folder, 'kuadran.png')
await fs.writeFile(PICTURE_FILE, png())
// The second: 1600x1000, more pixels than the column shows it at.
const BIG_FILE = path.join(folder, 'besar.png')
await fs.writeFile(BIG_FILE, png(1600, 1000))

await removeOwnDocument()
const t = await openEditor({ name: 'image-crop', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(() => fs.rm(folder, { recursive: true, force: true }))
t.atExit(removeOwnDocument)
const { evaluate, click, clickAt, type, key, ctrl, check, byText } = t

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
const until = async (expression, { tries = 40, every = 200 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-ribbon-container .pdoc-menu-button')].find((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})`
const bubbleButton = (text) =>
  `[...document.querySelectorAll('.pdoc-editor-bubble-menu .pdoc-menu-button')].find((b) => b.offsetParent && (b.textContent || '').trim() === ${JSON.stringify(text)})`
// The picture the test is working on: the first, then the second.
let current = 0
const PIC = () => `[...document.querySelectorAll('.ProseMirror img')].filter((i) => !i.closest('.pdoc-node-image-cropper'))[${current}]`
const CROPPING = `document.querySelector('.ProseMirror .pdoc-node-image-cropper')`

// The picture as the document holds it and as it is drawn.
const picture = () => evaluate(`(() => {
  const images = []
  window.__ed.state.doc.descendants((n) => { if (n.type.name === 'image') images.push(n.attrs) })
  const attrs = images[${current}]
  const img = ${PIC()}
  return attrs && {
    id: attrs.id, src: (attrs.src || '').slice(0, 40) + '#' + (attrs.src || '').length,
    width: Number(attrs.width), height: Number(attrs.height),
    natural: img ? img.naturalWidth + 'x' + img.naturalHeight : null,
  }
})()`)
// One click on the picture, which must select it and bring its bubble. If it does not, that is the
// answer, and a second click is made only so the test can go on.
const clickPicture = async () => {
  const s = await evaluate(`(() => { const i = ${PIC()}; i.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = i.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  await sleep(200)
  await clickAt(s.x, s.y)
  if (await until(bubbleButton('Crop Image'), { tries: 15 })) return true
  await clickAt(s.x, s.y)
  await until(bubbleButton('Crop Image'), { tries: 15 })
  return false
}
const startCrop = async () => {
  await click('Crop Image', bubbleButton('Crop Image'))
  return until(CROPPING, { tries: 15 })
}
// The box as the cropper holds it.
const box = () => evaluate(`(() => { const s = document.querySelector('.pdoc-node-image-cropper cropper-selection'); return s ? { width: Number(s.width.toFixed(2)), height: Number(s.height.toFixed(2)) } : null })()`)
// The box's bottom-right corner dragged in by the mouse.
const dragCorner = async (dx, dy) => {
  const h = await evaluate(`(() => { const e = document.querySelector('.pdoc-node-image-cropper cropper-handle[action="se-resize"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  if (!h) return false
  await t.mouse('mouseMoved', h.x, h.y)
  await t.mouse('mousePressed', h.x, h.y, 'left', 1)
  for (let k = 1; k <= 8; k += 1) { await t.mouse('mouseMoved', Math.round(h.x - (dx * k) / 8), Math.round(h.y - (dy * k) / 8), 'left'); await sleep(30) }
  await t.mouse('mouseReleased', h.x - dx, h.y - dy, 'left', 1)
  await sleep(400)
  return true
}
const same = (a, b) => !!a && !!b && a.id === b.id && a.src === b.src && a.width === b.width && a.height === b.height

// ---------------------------------------------------------------------------------------------
await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Gambar di bawah dipotong.')
await key('Enter')
await click('the Insert tab of the ribbon', ribbonTab('Insert'))
await sleep(500)
await click('the Image button', ribbonButton('Image'))
await until(`[...document.querySelectorAll('.pdoc-image-dropdown-title')].some((el) => el.offsetParent)`)
const chosen = await chooser.choose(PICTURE_FILE, () => click('the Image entry of its menu', byText('.pdoc-image-dropdown-title', 'Image')))
check('a picture was chosen through Insert > Image', !!chosen && !chosen.error, JSON.stringify(chosen))
await until(`${PIC()}?.complete && ${PIC()}.naturalWidth > 0`)
await sleep(800)
const original = await picture()
console.log(`  the picture: ${JSON.stringify(original)}`)
check('it is in the document and drawn at its own size', !!original && original.natural === `${WIDTH}x${HEIGHT}`, JSON.stringify(original))

console.log('\nCase A: Crop Image starts a crop, and the button turns into Apply Crop')
check('a click on the picture offers Crop Image', await clickPicture())
check('pressed, the crop box is drawn', await startCrop())
check('and the button reads Apply Crop', await until(bubbleButton('Apply Crop'), { tries: 10 }))

console.log('\nCase B: Apply Crop with the box never moved changes nothing')
await click('Apply Crop', bubbleButton('Apply Crop'))
await sleep(1500)
check('the crop ends', !(await evaluate(`!!${CROPPING}`)))
check('and the picture is as it was', same(await picture(), original), JSON.stringify(await picture()))

console.log('\nCase C: the box dragged in, Apply Crop makes the picture the boxed part')
check('a click on the picture offers Crop Image again', await clickPicture())
check('the crop box is drawn', await startCrop())
check('its corner can be dragged in', await dragCorner(80, 50))
const boxed = await box()
console.log(`  the box: ${JSON.stringify(boxed)}`)
await click('Apply Crop', bubbleButton('Apply Crop'))
await until(`!${CROPPING}`, { tries: 20 })
await sleep(1500)
const cropped = await picture()
console.log(`  the picture after Apply Crop: ${JSON.stringify(cropped)}`)
check('the crop ends', !(await evaluate(`!!${CROPPING}`)))
check('the picture is a new one, with a new id', !!cropped && cropped.src !== original.src && cropped.id !== original.id, JSON.stringify(cropped))
check('its width and height are the box\'s, to half a pixel', !!cropped && !!boxed && Math.abs(cropped.width - boxed.width) <= 0.5 && Math.abs(cropped.height - boxed.height) <= 0.5, `${JSON.stringify(boxed)} -> ${cropped?.width}x${cropped?.height}`)
check('and it is smaller than the picture it was cut from', !!cropped && cropped.width < original.width && cropped.height < original.height, `${original.width}x${original.height} -> ${cropped?.width}x${cropped?.height}`)
check('the button reads Crop Image again', await clickPicture())

console.log('\nCase D: Ctrl+Z gives the picture back')
// Only when Case C changed the picture: with nothing cropped, Ctrl+Z would take back the picture itself.
if (cropped && cropped.id !== original.id) {
  await key('Escape')
  await ctrl('z')
  await sleep(1500)
  check('the picture is as it was', same(await picture(), original), JSON.stringify(await picture()))
  check('one click on it selects it and brings Crop Image', await clickPicture())
  await key('Escape')
} else {
  check('the picture is as it was', false, 'nothing was cropped in Case C, so there is nothing to undo')
}

console.log('\nCase E: the box dragged in, then a click outside, changes nothing')
check('a click on the picture offers Crop Image', await clickPicture())
check('the crop box is drawn', await startCrop())
await dragCorner(80, 50)
// A spot of the page below or beside the picture, checked to be the page: the bubble sits over the line
// above the picture, and a click on the bubble is rightly not a click outside.
const outside = await evaluate(`(() => {
  // While cropping, the crop surface is where the picture is.
  const r = document.querySelector('.ProseMirror .pdoc-node-image-cropper').getBoundingClientRect()
  const spots = [[r.left + 10, r.bottom + 30], [r.right + 40, r.top + r.height / 2], [r.left + 10, r.bottom + 60]]
  for (const [x, y] of spots) {
    const e = document.elementFromPoint(x, y)
    if (e && e.closest('.pdoc-page-content') && !e.closest('.pdoc-editor-bubble-menu, .pdoc-node-image-cropper, img')) return { x: Math.round(x), y: Math.round(y), on: e.tagName.toLowerCase() + '.' + String(e.className).slice(0, 30) }
  }
  return null
})()`)
check('a spot of the page outside the picture is found', !!outside, JSON.stringify(outside))
if (outside) await clickAt(outside.x, outside.y)
await sleep(1200)
check('the crop ends', !(await evaluate(`!!${CROPPING}`)))
check('and the picture is as it was', same(await picture(), original), JSON.stringify(await picture()))

console.log('\nCase F: a double-click on the box still applies it')
check('a click on the picture offers Crop Image', await clickPicture())
check('the crop box is drawn', await startCrop())
await dragCorner(80, 50)
const boxF = await box()
const centre = await evaluate(`(() => { const s = document.querySelector('.pdoc-node-image-cropper cropper-selection'); const r = s.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
await t.mouse('mouseMoved', centre.x, centre.y)
await t.mouse('mousePressed', centre.x, centre.y, 'left', 1)
await t.mouse('mouseReleased', centre.x, centre.y, 'left', 1)
await t.mouse('mousePressed', centre.x, centre.y, 'left', 2)
await t.mouse('mouseReleased', centre.x, centre.y, 'left', 2)
await until(`!${CROPPING}`, { tries: 20 })
await sleep(1500)
const doubled = await picture()
check('the crop ends and the picture is the boxed part', !(await evaluate(`!!${CROPPING}`)) && !!doubled && doubled.id !== original.id && !!boxF && Math.abs(doubled.width - boxF.width) <= 0.5 && Math.abs(doubled.height - boxF.height) <= 0.5, `${JSON.stringify(boxF)} -> ${JSON.stringify(doubled)}`)

console.log('\nCase G: the box dragged in, then Escape, changes nothing')
await key('Escape')
await sleep(500)
const beforeG = await picture()
check('a click on the picture offers Crop Image', await clickPicture())
check('the crop box is drawn', await startCrop())
await dragCorner(80, 50)
await key('Escape')
await sleep(1000)
check('Escape ends the crop', !(await evaluate(`!!${CROPPING}`)))
// A crop Escape left running is ended by a click outside, so the cases after this can still run.
if (await evaluate(`!!${CROPPING}`)) {
  const spot = await evaluate(`(() => {
    const r = document.querySelector('.ProseMirror .pdoc-node-image-cropper').getBoundingClientRect()
    for (const [x, y] of [[r.left + 10, r.bottom + 30], [r.right + 40, r.top + r.height / 2]]) {
      const e = document.elementFromPoint(x, y)
      if (e && e.closest('.pdoc-page-content') && !e.closest('.pdoc-editor-bubble-menu, .pdoc-node-image-cropper, img')) return { x: Math.round(x), y: Math.round(y) }
    }
    return null
  })()`)
  if (spot) { await clickAt(spot.x, spot.y); await sleep(1000) }
}
check('the picture is as it was before Crop Image', same(await picture(), beforeG), `${JSON.stringify(beforeG)} -> ${JSON.stringify(await picture())}`)
check('and the button reads Crop Image', await until(bubbleButton('Crop Image'), { tries: 10 }) || await clickPicture())

console.log('\nCase H: a picture with more pixels than it is shown at keeps them')
await key('Escape')
await click('the line after the picture', `[...document.querySelectorAll('.ProseMirror > p')].pop()`)
await type('Gambar besar.')
await key('Enter')
await click('the Insert tab of the ribbon', ribbonTab('Insert'))
await sleep(500)
await click('the Image button', ribbonButton('Image'))
await until(`[...document.querySelectorAll('.pdoc-image-dropdown-title')].some((el) => el.offsetParent)`)
const chosenBig = await chooser.choose(BIG_FILE, () => click('the Image entry of its menu', byText('.pdoc-image-dropdown-title', 'Image')))
check('the large picture was chosen through Insert > Image', !!chosenBig && !chosenBig.error, JSON.stringify(chosenBig))
current = 1
await until(`${PIC()}?.complete && ${PIC()}.naturalWidth > 0`)
await sleep(800)
const big = await picture()
console.log(`  the large picture: ${JSON.stringify(big)}`)
check('it is 1600x1000, drawn smaller than that', !!big && big.natural === '1600x1000' && big.width < 1600, JSON.stringify(big))
check('a click on it offers Crop Image', await clickPicture())
check('the crop box is drawn', await startCrop())
await dragCorner(80, 50)
const boxH = await box()
await click('Apply Crop', bubbleButton('Apply Crop'))
await until(`!${CROPPING}`, { tries: 20 })
await sleep(1500)
const croppedBig = await picture()
console.log(`  the box: ${JSON.stringify(boxH)}; the picture: ${JSON.stringify(croppedBig)}`)
const [nw, nh] = (croppedBig?.natural || '0x0').split('x').map(Number)
check('the crop is the box, to half a pixel', !!croppedBig && !!boxH && croppedBig.id !== big.id && Math.abs(croppedBig.width - boxH.width) <= 0.5 && Math.abs(croppedBig.height - boxH.height) <= 0.5, `${JSON.stringify(boxH)} -> ${croppedBig?.width}x${croppedBig?.height}`)
// The box at the source's scale: drawn at big.width for 1600 pixels.
const scale = 1600 / big.width
check('and keeps the source\'s resolution: more pixels than it is drawn at', nw > boxH.width && Math.abs(nw - boxH.width * scale) <= 2 && Math.abs(nh - boxH.height * scale) <= 2, `${nw}x${nh} pixels for a box of ${boxH.width}x${boxH.height} at ${scale.toFixed(3)} pixels a point`)

console.log('\nCase I: the document with its cropped pictures saves')
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const messages = () =>
  evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean)`)
await key('Escape')
await click('the line after the picture', `[...document.querySelectorAll('.ProseMirror > p')].pop()`)
await sleep(500)
await click('the save status button', STATUS)
await until(button('Open Document...'))
const nameSpot = await t.centreOf(FILE_NAME)
await clickAt(nameSpot.x, nameSpot.y, { clickCount: 3 })
await type(DOC)
await sleep(300)
await click('Save', button('Save'))
let saved = ''
for (let i = 0; i < 40 && !saved; i += 1) {
  await sleep(250)
  saved = (await messages()).find((m) => m.includes(DOC) || /could not|failed/i.test(m)) || ''
}
check('Save saves the document with its cropped pictures', saved.includes(DOC) && !/could not|failed/i.test(saved), saved)
const html = await fs.readFile(path.join(DATA, DOC, 'document.html'), 'utf8').catch(() => '')
const files = await fs.readdir(path.join(DATA, DOC, 'assets')).catch(() => [])
const shown = [...html.matchAll(/<img src="\.\/assets\/([^"]+)"/g)].map((m) => decodeURIComponent(m[1]))
const snapshots = [...html.matchAll(/data-initial-attrs="([^"]*)"/g)].map((m) => JSON.parse(m[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&')))
const startedAs = snapshots.map((snap) => decodeURIComponent(String(snap.src || '').replace(/^\.\/assets\//, '')))
console.log(`  the folder: ${JSON.stringify(files)}; shown: ${JSON.stringify(shown)}; started as: ${JSON.stringify(startedAs)}`)
check('both cropped pictures are in the folder', shown.length === 2 && shown.every((name) => files.includes(name)), JSON.stringify({ shown, files }))
check('and so are the pictures they were cut from, named by their Reset All snapshots', snapshots.length === 2 && startedAs.every((name) => files.includes(name)), JSON.stringify({ startedAs, files }))
check('document.html holds no blob address', !html.includes('blob:'))

await t.done('Crop Image starts a crop and Apply Crop applies it, exactly the box; Escape, a click outside and Ctrl+Z leave the picture as it was; the cropped pictures save.')
