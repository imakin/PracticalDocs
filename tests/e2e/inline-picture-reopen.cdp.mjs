/**
 * An inline picture keeps its source and size when its document is saved and opened again.
 *
 * The editor saves an inline picture as `<inline-img src="./assets/..." width height>`, and read it
 * back from an <img> inside that element, which it never writes. Opened again, every inline picture
 * had no source: a picture that never loads, in its sentence.
 *
 * - Case A, as the writer does it with the mouse: a sentence typed, Insert > Image > Inline Image, a
 *   picture chosen in the file chooser, Save to the test's own server, New Document, and the document
 *   opened again through the Open dialog.
 * - Case B: a document saved before the fix, with `<inline-img src=...>` and nothing inside it, put
 *   on the test's own server through its save API, and opened through the Open dialog.
 *
 * Both documents are this test's own, removed before the run and on every way out.
 *
 * Endpoints come from CDP_URL, EDITOR_URL, STORAGE_URL and STORAGE_DATA_DIR, the private stack's
 * (`node tests/stack.mjs run inline-picture-reopen`). Per adr/0006 there is no built-in fallback.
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
const DOC = 'pdoc-test-inline-picture'
const OLD = 'pdoc-test-inline-picture-old'
const removeOwnDocuments = () =>
  Promise.all([DOC, OLD].map((name) => request('DELETE', `${STORAGE}/api/documents/${name}`).catch(() => null)))

// The picture: a 48x32 PNG in two colours, made here so its size is known exactly.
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
const PICTURE = png()
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-inline-picture-'))
const PICTURE_FILE = path.join(folder, 'ikon.png')
await fs.writeFile(PICTURE_FILE, PICTURE)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  await fs.rm(folder, { recursive: true, force: true })
  process.exit(1)
}
await removeOwnDocuments()

const t = await openEditor({ name: 'inline-picture-reopen', defaultProfiles: true, serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocuments)
t.atExit(() => fs.rm(folder, { recursive: true, force: true }))
const { evaluate, click, clickAt, type, check, byText } = t

// The file chooser, answered with the one file, from a session of the test's own on the same tab.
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
  // Answered the moment it opens: its input is held by nothing but the editor's closure.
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

// Controls, found by the words on them the way the writer finds them.
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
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
  const named = (el) => [...el.querySelectorAll('code')].some((c) => c.textContent.trim().replace(/\\.enc$/, '') === ${JSON.stringify(name)})
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && named(el))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`
const sentence = (words) =>
  `[...document.querySelectorAll('.pdoc-page-content p')].find((p) => (p.textContent || '').includes(${JSON.stringify(words)}))`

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
const openByMouse = async (name, words) => {
  await openStatusPopup()
  await click('Open Document...', button('Open Document...'))
  const listed = await until(rowButton(name), { tries: 30 })
  check(`${name} is listed in the Open dialog`, listed)
  if (!listed) return false
  await click(`the row of ${name}`, rowButton(name))
  await sleep(900)
  if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
    await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
  }
  await until(sentence(words))
  await t.waitForLayout()
  return true
}

// The pictures inside a sentence, as drawn. Read, never written.
const pictures = (words) =>
  evaluate(`(() => {
  const p = ${sentence(words)}
  if (!p) return null
  // ProseMirror puts an empty separator image after an inline node at the end of a line; the
  // picture's own node view is a figure inside the paragraph.
  return [...p.querySelectorAll('img')].filter((img) => !img.classList.contains('ProseMirror-separator')).map((img) => ({
    inSentence: img.closest('p') === p,
    loaded: img.complete && img.naturalWidth > 0,
    natural: img.naturalWidth + 'x' + img.naturalHeight,
    width: Math.round(img.getBoundingClientRect().width),
  }))
})()`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: an inline picture inserted with the mouse, saved, and opened again')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Ikon di dalam kalimat ')
await sleep(400)
await click('the Insert tab of the ribbon', ribbonTab('Insert'))
await sleep(500)
await click('the Image button', ribbonButton('Image'))
await until(`[...document.querySelectorAll('.pdoc-image-dropdown-title')].some((el) => el.offsetParent)`)
const chosen = await chooser.choose(PICTURE_FILE, () =>
  click('the Inline Image entry of its menu', byText('.pdoc-image-dropdown-title', 'Inline Image')),
)
check('a file chooser opened, and the picture was chosen in it', !!chosen && !chosen.error, JSON.stringify(chosen))
await until(`(${sentence('Ikon di dalam kalimat')})?.querySelector('img')?.naturalWidth > 0`)
await sleep(800)
const inserted = await pictures('Ikon di dalam kalimat')
console.log(`          ${JSON.stringify(inserted)}`)
check(
  'the picture is drawn inside the sentence',
  inserted?.length === 1 && inserted[0].inSentence && inserted[0].loaded && inserted[0].natural === `${WIDTH}x${HEIGHT}`,
  JSON.stringify(inserted),
)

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
const html = await fs.readFile(path.join(DATA, DOC, 'document.html'), 'utf8')
check('the editor saved it as an inline picture with its source on the element', /<inline-img[^>]*src="\.\/assets\/[^"]+"/.test(html))

await openStatusPopup()
await click('New Document', button('New Document'))
await sleep(600)
await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
await sleep(1500)
check('the new document holds no picture', !(await evaluate(`!!document.querySelector('.pdoc-page-content img')`)))

if (await openByMouse(DOC, 'Ikon di dalam kalimat')) {
  await until(`(${sentence('Ikon di dalam kalimat')})?.querySelector('img')?.naturalWidth > 0`, { tries: 20 })
  const reopened = await pictures('Ikon di dalam kalimat')
  console.log(`          ${JSON.stringify(reopened)}`)
  check(
    'opened again, the picture is drawn inside its sentence, at the size it had',
    reopened?.length === 1 && reopened[0].inSentence && reopened[0].loaded && reopened[0].width === inserted?.[0]?.width,
    JSON.stringify(reopened),
  )
  await t.shoot('inline-picture-reopen-a.png')
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: a document saved before the fix opens with its inline picture')

// The form every saved inline picture has: its source on the element, nothing inside it. Put on the
// test's own server through the request the editor's save sends.
const body = JSON.stringify({
  filename: OLD,
  title: OLD,
  html: `<div class="pdoc-document"><p>Gambar lama di kalimat <inline-img vnode="true" type="image/png" name="lama.png" size="${PICTURE.length}" src="./assets/lama.png" width="${WIDTH}" height="${HEIGHT}" uploaded="true" inline="true"></inline-img> yang disimpan dulu.</p></div>`,
  assets: [{ name: 'lama.png', type: 'image/png', data: PICTURE.toString('base64') }],
})
const put = await request('POST', `${STORAGE}/api/documents/save`, body)
check('the old document is on the test\'s own server', put.status === 200, put.body.slice(0, 200))
if (await openByMouse(OLD, 'Gambar lama di kalimat')) {
  await until(`(${sentence('Gambar lama di kalimat')})?.querySelector('img')?.naturalWidth > 0`, { tries: 20 })
  const old = await pictures('Gambar lama di kalimat')
  console.log(`          ${JSON.stringify(old)}`)
  check(
    'its picture is drawn inside the sentence, at its own size',
    old?.length === 1 && old[0].inSentence && old[0].loaded && old[0].natural === `${WIDTH}x${HEIGHT}` && old[0].width === WIDTH,
    JSON.stringify(old),
  )
  await t.shoot('inline-picture-reopen-b.png')
}

await t.done('an inline picture keeps its source and size when its document is saved and opened again.')
