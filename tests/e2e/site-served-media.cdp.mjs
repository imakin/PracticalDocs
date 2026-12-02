/**
 * What moved off the CDN works from the site's own copy: the audio and video player, the file icons
 * and Mermaid; and nothing the page asks for leaves the site.
 *
 * The player (Plyr, its stylesheet and its icon sprite), the file icons and Mermaid used to come from
 * cdn.umodoc.com. They are now served from `/editor-external/` beside the editor (`vite.config.js`,
 * `cdnUrl: './editor-external'` in `src/app.vue`), and STATE.md records that none of them was run
 * after the move. This runs each one the way the writer reaches it, with the mouse and the keyboard:
 *
 * - Insert > Audio and Insert > Video, each answered in the file chooser with a recording of the
 *   test's own; the player has to wrap it, with its controls and their icons drawn, and the recording
 *   has to load;
 * - Insert > File with a PDF of the test's own; its card has to show the PDF icon;
 * - Tools > Mermaid, its own sample diagram drawn in the dialog and inserted with Confirm; the picture
 *   has to be drawn in the page;
 * - the document cleared, so both players are taken down: Plyr's default then fetches a blank video
 *   from cdn.plyr.io, and the site must not.
 *
 * Every request the page makes while it does this is watched: each of those files has to be asked
 * for from `/editor-external/` and answered, and no request may go to any host but the editor's own.
 *
 * The recordings and the PDF are made here, written to a folder of their own under the system's
 * temporary folder and removed on every way out. Nothing is saved.
 *
 * Endpoints come from CDP_URL and EDITOR_URL. Per adr/0006 there is no built-in fallback.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import WebSocket from 'ws'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const CDP = required('CDP_URL').replace(/\/$/, '')

// ---------------------------------------------------------------------------------------------
// The test's own files.
// ---------------------------------------------------------------------------------------------
// One second of a 440 Hz tone, 8 kHz, 8 bit, mono: a WAV every browser plays.
const wav = () => {
  const rate = 8000
  const samples = Buffer.alloc(rate)
  for (let i = 0; i < rate; i += 1) samples[i] = 128 + Math.round(100 * Math.sin((2 * Math.PI * 440 * i) / rate))
  const head = Buffer.alloc(44)
  head.write('RIFF', 0, 'ascii')
  head.writeUInt32LE(36 + samples.length, 4)
  head.write('WAVEfmt ', 8, 'ascii')
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20) // PCM
  head.writeUInt16LE(1, 22) // mono
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate, 28) // bytes per second
  head.writeUInt16LE(1, 32) // block align
  head.writeUInt16LE(8, 34) // bits per sample
  head.write('data', 36, 'ascii')
  head.writeUInt32LE(samples.length, 40)
  return Buffer.concat([head, samples])
}
// One second of a plain 32 x 24 picture at 5 frames a second, VP8 in WebM (648 bytes), made once with
// `ffmpeg -f lavfi -i color=c=0x2a6fc0:s=32x24:d=1:r=5 -c:v libvpx -b:v 20k -an` and kept here, so
// the test needs nothing installed.
const WEBM = Buffer.from(
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJYEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggEeTbuMU6uEHFO7a1OsggJC7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjAuMTYuMTAwV0GNTGF2ZjYwLjE2LjEwMESJiECPQAAAAAAAFlSua8GuAQAAAAAAADjXgQFzxYiK5mYmrXn1cpyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDgibCBILqBGJqBAhJUw2f8c3OgY8CAZ8iaRaOHRU5DT0RFUkSHjUxhdmY2MC4xNi4xMDBzc9ZjwItjxYiK5mYmrXn1cmfIoUWjh0VOQ09ERVJEh5RMYXZjNjAuMzEuMTAyIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDEuMDAwMDAwMDAwAB9DtnVAneeBAKO8gQAAgBADAJ0BKiAAGAAARwiFhYiFhIgCAgJ1qgP4A/oCCFkMvQD++F9//6OJYrSZ/6ON/+HH1GFB/4X8o5WBAMgAsQEAARAQABgAGFgv9AAIcACjlYEBkACxAQABEBAAGAAYWC/0AAhwAKOVgQJYALEBAAEQEAAYABhYL/QACHAAo5WBAyAAsQEAARAQABgAGFgv9AAIcAAcU7trkbuPs4EAt4r3gQHxggGf8IED',
  'base64',
)
// A PDF in name: the File card shows an icon for the kind of file, and never opens it.
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')

const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-media-test-'))
const files = {
  audio: path.join(folder, 'rekaman-wawancara.wav'),
  video: path.join(folder, 'cuplikan-uji.webm'),
  file: path.join(folder, 'lampiran-surat.pdf'),
}
await fs.writeFile(files.audio, wav())
await fs.writeFile(files.video, WEBM)
await fs.writeFile(files.file, PDF)

const t = await openEditor({ name: 'site-served-media' })
t.atExit(() => fs.rm(folder, { recursive: true, force: true }))
const { evaluate, click, check, byText } = t
const ORIGIN = new URL(t.editorUrl).origin

// ---------------------------------------------------------------------------------------------
// A session of the test's own on the same tab, for what the harness does not pass on: the file
// chooser, answered with one file, and every request the page makes with how it was answered.
// ---------------------------------------------------------------------------------------------
const watch = await (async () => {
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
  const requests = new Map()
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw))
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
      return
    }
    const p = msg.params
    if (msg.method === 'Page.fileChooserOpened') answer(p)
    else if (msg.method === 'Network.requestWillBeSent') requests.set(p.requestId, { url: p.request.url, status: null, type: null, failed: null })
    else if (msg.method === 'Network.responseReceived' && requests.has(p.requestId)) Object.assign(requests.get(p.requestId), { status: p.response.status, type: p.response.mimeType })
    else if (msg.method === 'Network.loadingFailed' && requests.has(p.requestId)) requests.get(p.requestId).failed = p.errorText
  })
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const i = ++id
    const timer = setTimeout(() => { pending.delete(i); reject(new Error(`${method} timed out`)) }, 30000)
    pending.set(i, (m) => { clearTimeout(timer); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result) })
    ws.send(JSON.stringify({ id: i, method, params, sessionId }))
  })
  ;({ sessionId } = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true }))
  await call('Page.enable', {}, sessionId)
  await call('Network.enable', {}, sessionId)
  await call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)
  t.atExit(() => { ws.close() })
  return {
    requests: () => [...requests.values()],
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

const ribbonButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const dialogButton = (header, selector) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  while (box && !box.querySelector(${JSON.stringify(selector)})) box = box.parentElement
  return box ? box.querySelector(${JSON.stringify(selector)}) : null
})()`
const until = async (expression, { tries = 40, every = 300 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
// How a file of the site's own copy was answered, wherever the page asked for it: the status and the
// type of what came back. A status alone proves nothing: a path the server does not know is answered
// 200 with the editor's own HTML page.
const served = (part) => {
  const hit = watch.requests().filter((r) => r.url.includes('/editor-external/') && r.url.includes(part))
  return hit.length ? hit.map((r) => `${r.url.replace(ORIGIN, '')} ${r.failed || `${r.status} ${r.type}`}`).join(', ') : 'never asked for'
}
const servedAs = (part, type) => {
  const hit = watch.requests().filter((r) => r.url.includes('/editor-external/') && r.url.includes(part))
  return hit.length > 0 && hit.every((r) => !r.failed && r.status === 200 && r.type === type)
}
// The caret at the end of the document's last paragraph, where each insert goes.
const caretAtEnd = async () => {
  const spot = await evaluate(`(() => {
    const blocks = [...document.querySelectorAll('.ProseMirror > p')]
    const p = blocks[blocks.length - 1]
    p.scrollIntoView({ block: 'center', behavior: 'instant' })
    const r = p.getBoundingClientRect()
    return { x: Math.round(r.left + 10), y: Math.round(r.top + r.height / 2) }
  })()`)
  await t.clickAt(spot.x, spot.y)
}
// A player as drawn: its container, its controls, and whether the icons on them have a shape. The
// icons point into the sprite file itself (`plyr.svg#plyr-play`), so a `<use>` has a box only once
// the browser has that file.
const player = (kind) => evaluate(`(() => {
  const media = document.querySelector('.pdoc-page-content ${kind}')
  const plyr = media?.closest('.plyr')
  const uses = plyr ? [...plyr.querySelectorAll('.plyr__controls svg use')] : []
  const shaped = uses.filter((u) => { try { return u.getBBox().width > 0 } catch { return false } })
  return {
    wrapped: !!plyr && plyr.classList.contains('plyr--${kind}'),
    controls: plyr ? plyr.querySelectorAll('.plyr__controls button, .plyr__controls input').length : 0,
    icon: uses[0] ? (uses[0].getAttribute('href') || uses[0].getAttribute('xlink:href') || '') : '',
    iconDrawn: shaped.length > 0,
    duration: media ? Math.round(media.duration * 10) / 10 : null,
    width: media && '${kind}' === 'video' ? media.videoWidth : null,
  }
})()`)

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await t.type('Lampiran penelitian.')
await t.key('Enter')
await click('the Insert tab of the ribbon', ribbonTab('Insert'))
await sleep(500)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: Insert > Audio, a recording chosen; the player wraps it')

await caretAtEnd()
const chosenAudio = await watch.choose(files.audio, () => click('the Audio button', ribbonButton('Audio')))
check('a file chooser opened, and the recording was chosen in it', !!chosenAudio && !chosenAudio.error, JSON.stringify(chosenAudio))
await until(`document.querySelector('.pdoc-page-content audio')?.closest('.plyr') && document.querySelector('.pdoc-page-content audio').duration > 0`)
await sleep(500)
const a = await player('audio')
console.log(`          ${JSON.stringify(a)}`)
check('the player wraps the recording, with its controls', a.wrapped && a.controls >= 3, JSON.stringify(a))
check('its icons come from the sprite and are drawn', a.iconDrawn, a.icon)
check('the recording loaded: one second long', a.duration === 1, String(a.duration))
check('the player script was served by the site', servedAs('/libs/plyr/plyr.min.js', 'text/javascript'), served('/libs/plyr/plyr.min.js'))
check('and its stylesheet', servedAs('/libs/plyr/plyr.css', 'text/css'), served('/libs/plyr/plyr.css'))
check('and its icon sprite', servedAs('/libs/plyr/plyr.svg', 'image/svg+xml'), served('/libs/plyr/plyr.svg'))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: Insert > Video, a clip chosen; the player wraps it')

await caretAtEnd()
const chosenVideo = await watch.choose(files.video, () => click('the Video button', ribbonButton('Video')))
check('a file chooser opened, and the clip was chosen in it', !!chosenVideo && !chosenVideo.error, JSON.stringify(chosenVideo))
await until(`document.querySelector('.pdoc-page-content video')?.closest('.plyr') && document.querySelector('.pdoc-page-content video').videoWidth > 0`)
await sleep(500)
const b = await player('video')
console.log(`          ${JSON.stringify(b)}`)
check('the player wraps the clip, with its controls', b.wrapped && b.controls >= 3, JSON.stringify(b))
check('its icons are drawn', b.iconDrawn, b.icon)
check('the clip loaded: 32 pixels wide, one second long', b.width === 32 && b.duration === 1, JSON.stringify({ width: b.width, duration: b.duration }))
await t.shoot('site-served-media-players.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: Insert > File, a PDF chosen; its card shows the PDF icon')

await caretAtEnd()
const chosenFile = await watch.choose(files.file, () => click('the File button', ribbonButton('File')))
check('a file chooser opened, and the PDF was chosen in it', !!chosenFile && !chosenFile.error, JSON.stringify(chosenFile))
await until(`document.querySelector('.pdoc-page-content .pdoc-node-file img.icon-file')?.complete`)
await sleep(500)
const c = await evaluate(`(() => {
  const card = document.querySelector('.pdoc-page-content .pdoc-node-file')
  const img = card?.querySelector('img.icon-file')
  return { name: card?.querySelector('.pdoc-file-name')?.textContent.trim() ?? null, icon: img?.getAttribute('src') || null, drawn: !!img && img.complete && img.naturalWidth > 0 }
})()`)
console.log(`          ${JSON.stringify(c)}`)
check('the card names the file', c.name === 'lampiran-surat.pdf', JSON.stringify(c.name))
check('and shows the PDF icon, drawn', /\/icons\/file\/pdf\.svg$/.test(c.icon || '') && c.drawn, JSON.stringify(c))
check('the icon was served by the site', servedAs('/icons/file/pdf.svg', 'image/svg+xml'), served('/icons/file/pdf.svg'))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: Tools > Mermaid draws its sample and inserts it as a picture')

await caretAtEnd()
await click('the Tools tab of the ribbon', ribbonTab('Tools'))
await sleep(500)
await click('the Mermaid button', ribbonButton('Mermaid'))
check('the Mermaid dialog drew its sample diagram', await until(`document.querySelector('.pdoc-mermaid-render svg')`))
await click('Confirm', dialogButton('Mermaid', '[class*="dialog__confirm"]'))
await until(`[...document.querySelectorAll('.pdoc-page-content figure[data-type="image"] img')].some((i) => i.complete && i.naturalWidth > 0)`)
await sleep(500)
const d = await evaluate(`(() => {
  const img = document.querySelector('.pdoc-page-content figure[data-type="image"] img')
  const types = []
  window.__ed?.state.doc.descendants((n) => { if (n.type.name === 'image') types.push(n.attrs.type) })
  return { src: (img?.getAttribute('src') || '').slice(0, 30), drawn: !!img && img.complete && img.naturalWidth > 0, types }
})()`)
console.log(`          ${JSON.stringify(d)}`)
check('a Mermaid picture is in the document, and drawn', d.types.includes('mermaid') && d.drawn, JSON.stringify(d))
check('Mermaid was served by the site', servedAs('/libs/mermaid/mermaid.min.js', 'text/javascript'), served('/libs/mermaid/mermaid.min.js'))
await t.shoot('site-served-media-mermaid.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: taking the players out of the document asks nothing of anyone')

// A player that is taken down loads something in place of its recording to stop the download; Plyr's
// own default is a video on cdn.plyr.io. The writer clears the document: everything selected, deleted.
const beforeRemoval = watch.requests().length
// A dialog still open (the Mermaid one stays when Mermaid cannot load) is closed the way a writer
// closes it, so the click reaches the page.
await t.key('Escape')
await sleep(500)
await click('the first paragraph', `document.querySelector('.ProseMirror p')`)
await t.ctrl('a', 'selectAll')
await t.key('Backspace')
check('no player is left in the page', await until(`!document.querySelector('.pdoc-page-content .plyr')`, { tries: 40 }))
await sleep(3000)
const onRemoval = watch.requests().slice(beforeRemoval).map((r) => r.url).filter((u) => /^https?:/.test(u) && !u.startsWith(ORIGIN))
check('removing them made no request to another host', onRemoval.length === 0, onRemoval.join(' ') || 'none')

// ---------------------------------------------------------------------------------------------
console.log('\nAt the end: nothing left the site')
const elsewhere = watch.requests().map((r) => r.url).filter((u) => /^https?:/.test(u) && !u.startsWith(ORIGIN))
check('no request went to any host but the editor\'s own', elsewhere.length === 0, elsewhere.slice(0, 5).join(' ') || 'none')

await t.done('the player, the file icons and Mermaid work from the site\'s own copy, and nothing is fetched from elsewhere.')
