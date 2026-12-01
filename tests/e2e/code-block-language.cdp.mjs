/**
 * A code block keeps the language its HTML names, wherever that HTML comes from.
 *
 * The code block extension redefined its `language` attribute as `{ default: 'plaintext' }`, which
 * threw away the upstream attribute's `parseHTML`: the one that reads the language from the `code`
 * element's `class="language-xxx"`. What was left read only a `language` attribute on the `pre`,
 * which this editor writes into its own files and nothing else in the world writes. So every
 * `<pre><code class="language-cpp">` arrived as plain text, with no highlighting:
 *
 * - a fence in a markdown block, whose rendered half is markdown-it's `<pre><code class="language-cpp">`
 *   parsed by the schema (ADR 0012),
 * - code copied from a web page and pasted,
 * - a document whose `document.html` carries a code block written by hand or by another tool
 *   (ADR 0005), and the rendered half of a markdown block saved while the bug was in place, which the
 *   editor rebuilds from its source when the document is opened.
 *
 * What the editor already saved must open exactly as before: a block it wrote carries the language
 * twice, `<pre language="python">` and `<code class="language-python">`, and the `pre` one is the one
 * read back. Case C opens such a block beside the broken kinds.
 *
 * Driven by the mouse and the keyboard: typing the fixture, the ribbon's Markdown Block button, a
 * click into the source, Ctrl+A and Ctrl+C on a page of its own, Ctrl+V in the editor, the save
 * status popup and the Open dialog's file chooser. Nothing here calls an editor command. The checks
 * read what is drawn: the class on the `code` element, the highlight spans inside it and their
 * colour, the language the block's picker shows, and the `pre` the markdown block draws from the
 * node's own `toDOM`, which is the markup a save writes.
 *
 * Its own fixture: what it types, a page it opens in a second tab of its own and closes as soon as
 * the copy is made, and a document file it writes to a temporary folder and removes at the end.
 * It never opens a stored document. Each case has code text of its own, so a check can only find the
 * block its own case made. Nothing is saved anywhere: autosave fires five minutes after a change, far
 * longer than this test runs, and in case it does, the first Server API URL is pointed at an address
 * under `.invalid`, which never resolves, and the second one is taken away while it runs. The
 * localStorage keys the test touches are frozen and put back at the end, both URLs included.
 *
 * Both tabs are opened in front. A tab in the background draws no frames in a headless browser: run
 * that way on the fixed code, Case C's file never opened and five of its checks failed, twice in a
 * row, where the same run with the tabs in front passed.
 *
 * **Case B replaces the clipboard, and does not put it back.** In a browser with a window, that is
 * the computer's own clipboard: whatever was copied last before the run is gone after it. It is not
 * put back because it cannot be put back as it was, both measured:
 * - a page reads the clipboard only once the browser has been told to grant it `clipboard-read`, and
 *   taking that grant back left the permission at `denied`, in new tabs too, where it had been
 *   `prompt`: the run would change the browser's settings to restore its clipboard,
 * - a page can read and write only plain text, HTML and PNG, so anything else on the clipboard - files
 *   copied in a file manager, another program's own formats - would be lost all the same.
 * A paste that leaves the clipboard alone does not exist: pasting is reading the clipboard. Dragging
 * the code from the page into the editor goes through the same parser and leaves the clipboard alone,
 * and works over CDP, but it is a different way in from the paste this case is about. Which of the
 * two this case does is the writer's decision.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import WebSocket from 'ws'

import { createDocumentSnapshot, serializeDocumentSnapshot } from '../../src/utils/document-file.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SHOTS = path.join(__dirname, '..', 'screenshots')
const required = (name) => {
  const value = process.env[name]
  if (!value) {
    console.error(`FAIL: ${name} is not set. Runtime endpoints are per-session configuration (adr/0006).`)
    process.exit(1)
  }
  return value
}
const CDP = required('CDP_URL').replace(/\/$/, '')
const EDITOR_URL = required('EDITOR_URL')
// A name under `.invalid` never resolves; a save that fires anyway fails instead of landing somewhere.
const NOWHERE = 'http://code-block-language.invalid/api/documents/save'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// `node:http` rather than `fetch`: fetch keeps its sockets alive, and `process.exit` over a handle
// that is still closing made a passing run exit 127 (journal 2026-09-12).
const request = (method, url) =>
  new Promise((resolve, reject) => {
    http
      .request(url, { method, agent: false }, (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }))
      })
      .on('error', reject)
      .end()
  })
const countTabs = async () => {
  const list = await request('GET', `${CDP}/json/list`).catch(() => null)
  return list?.status === 200 ? JSON.parse(list.body).filter((t) => t.type === 'page').length : null
}

const version = await request('GET', `${CDP}/json/version`).catch(() => null)
if (version?.status !== 200) {
  console.error(`FAIL: no CDP endpoint at ${CDP}.`)
  process.exit(1)
}

// ---------------------------------------------------------------------------------------------
// The document file Case C opens, as one saved on this computer would be.
// ---------------------------------------------------------------------------------------------
// Three code blocks, one of each kind a writer can already have:
// - one this editor wrote: the language on the `pre` and on the `code`, as every save writes it,
// - one written by hand or by another tool: the language only as a class on the `code`,
// - a markdown block saved while the bug was in place: its source says `cpp`, its rendered half was
//   stored as plain text. The source is the truth (ADR 0012) and is rebuilt from on the way in.
// Every case names its functions differently - `kuadrat` in A, `tambah` in B, `luas`, `kurang` and
// `kali` here - so no check can find a block another case left behind.
const SAVED_PYTHON = 'def luas(r):\n    return 3.14 * r * r'
const HAND_CPP = 'int kurang(int a, int b) { return a - b; }'
const STALE_CPP = 'int kali(int a, int b) {\n  return a * b;\n}'
const FILE_FIRST = 'Dokumen yang sudah disimpan.'
const FILE_LAST = 'Akhir dokumen.'
const FILE_HTML = [
  `<p>${FILE_FIRST}</p>`,
  `<pre language="python" theme="light" textwrap="true"><code class="language-python">${SAVED_PYTHON}</code></pre>`,
  '<p>Blok yang ditulis tangan.</p>',
  `<pre><code class="language-cpp">${HAND_CPP}</code></pre>`,
  '<p>Blok markdown lama.</p>',
  '<div data-markdown-block="" class="pdoc-markdown-block">' +
    `<pre data-markdown-source="" hidden="hidden">\`\`\`cpp\n${STALE_CPP}\n\`\`\`</pre>` +
    '<div data-markdown-rendered="">' +
    `<pre language="plaintext" theme="light" textwrap="true"><code class="language-plaintext">${STALE_CPP}\n</code></pre>` +
    '</div></div>',
  `<p>${FILE_LAST}</p>`,
].join('')
const localDir = await mkdtemp(path.join(tmpdir(), 'pdoc-code-block-language-'))
const localFile = path.join(localDir, 'pdoc-code-block-language.json')
await writeFile(localFile, serializeDocumentSnapshot(createDocumentSnapshot({
  content: FILE_HTML,
  document: { title: 'pdoc-code-block-language' },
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

// The page Case B copies from: code on a web page, marked the way most sites mark it.
const PAGE_CPP = '#include <cstdio>\nint tambah(int a, int b) { return a + b; }'
const SOURCE_HTML = [
  '<!doctype html><html><body><p>Contoh kode:</p>',
  `<pre><code class="language-cpp">${PAGE_CPP.replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</code></pre>`,
  '</body></html>',
].join('')
const SOURCE_PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(SOURCE_HTML)}`

// ---------------------------------------------------------------------------------------------
// The browser.
// ---------------------------------------------------------------------------------------------
const tabsBefore = await countTabs()
const { webSocketDebuggerUrl } = JSON.parse(version.body)
const ws = new WebSocket(webSocketDebuggerUrl, { maxPayload: 128 * 1024 * 1024 })
const pending = new Map()
await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  }
})
let nextId = 0
const CALL_TIMEOUT = 60000
const call = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) {
      reject(new Error(`${method}: the connection to the browser is closed`))
      return
    }
    nextId += 1
    const id = nextId
    // A page that has stopped answering must not hold the run open for ever: the call fails, and the
    // failure takes the run through `bail` and `finish` like any other. Seen in a headless browser,
    // where a screenshot that never came was followed by the connection going quiet and the run
    // ending with its tab still open.
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`${method}: no answer from the browser within ${CALL_TIMEOUT / 1000} s`))
    }, CALL_TIMEOUT)
    pending.set(id, {
      resolve: (value) => { clearTimeout(timer); resolve(value) },
      reject: (error) => { clearTimeout(timer); reject(error) },
    })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
// Closed over the connection when it is there, and through the endpoint's own HTTP interface when it
// is not, so a tab is closed on a wire failure too.
const closeTab = (id) =>
  call('Target.closeTarget', { targetId: id })
    .catch(() => request('PUT', `${CDP}/json/close/${id}`))
    .catch(() => {})

const WIDTH = 1600
const HEIGHT = 1000
// In front: see the header for what a tab in the background does to this test.
const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
// The page Case B copies from, while it is open. Closed the moment the copy is made, and on every
// exit path in case the test stops before that.
let sourceTargetId = null
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
await call('Runtime.enable', {}, sessionId)
await call('Page.enable', {}, sessionId)
await call('DOM.enable', {}, sessionId)
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
await call('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false }, sessionId)
// The file chooser is answered by the test instead of opening a window.
await call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)

const pageErrors = []
let chooser = null
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.sessionId !== sessionId) return
  if (msg.method === 'Page.javascriptDialogOpening') {
    // A reload asks whether to leave a page with changes; the answer is yes.
    call('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
  } else if (msg.method === 'Page.fileChooserOpened') {
    chooser = msg.params
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    pageErrors.push(d.exception?.description || d.text || 'exception')
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
    // The Open dialog lists the documents of the Server API URL whenever it opens, and this test
    // points that URL at nowhere on purpose. The failed listing is the test's doing, not the page's.
    if (!text.startsWith('Failed to list server documents')) pageErrors.push(text)
  }
})

const PERSISTED_KEYS = [
  'practicaldocs:default:document',
  'practicaldocs:profiles',
  'practicaldocs:server-url',
  // A save goes to the second Server API URL as well as the first, so it is taken away for the run.
  'practicaldocs:server-url-2',
  // Opening the Open dialog remembers the Server API URL in the history the URL field offers, and
  // that URL is the test's address of nowhere.
  'practicaldocs:server-url-history',
]
let persistedBefore = null
// Every key, to warn about one this test changed without putting it back.
let everythingBefore = null
const evaluate = async (expression) => {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails))
  }
  return r.result.value
}
// A screenshot waits for the page to draw a frame, and a tab in the background can be slow to draw
// one: seen waiting for minutes in a headless browser. A picture is evidence, not a check, so one
// that does not come is reported and the run goes on - and a failing run still reaches `finish`.
const shoot = async (name) => {
  const shot = await Promise.race([
    call('Page.captureScreenshot', { format: 'png' }, sessionId),
    sleep(20000).then(() => null),
  ])
  if (!shot) {
    console.error(`WARNING: no screenshot for ${name}, the page drew no frame within 20 s.`)
    return
  }
  await mkdir(SHOTS, { recursive: true })
  await writeFile(path.join(SHOTS, name), Buffer.from(shot.data, 'base64'))
}
const ALL_KEYS = `(() => { const o = {}; for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }; return o })()`
let finishing = false
const finish = async (code) => {
  if (finishing) return
  finishing = true
  if (sourceTargetId) await closeTab(sourceTargetId)
  if (persistedBefore) {
    const now = await evaluate(ALL_KEYS).catch(() => null)
    if (!now) console.error('WARNING: the page did not answer, so its localStorage keys could not be put back.')
    // Frozen before they are put back: the page keeps running and would write them again over the
    // restore.
    await evaluate(`(() => {
      const frozen = ${JSON.stringify(PERSISTED_KEYS)}
      const si = localStorage.setItem.bind(localStorage), ri = localStorage.removeItem.bind(localStorage)
      localStorage.setItem = (k, v) => { if (!frozen.includes(k)) si(k, v) }
      localStorage.removeItem = (k) => { if (!frozen.includes(k)) ri(k) }
      const saved = ${JSON.stringify(persistedBefore)}
      for (const [k, v] of Object.entries(saved)) { if (v === null) ri(k); else si(k, v) }
      return true
    })()`).catch(() => {})
    if (now && everythingBefore) {
      const strays = [...new Set([...Object.keys(now), ...Object.keys(everythingBefore)])]
        .filter((k) => !PERSISTED_KEYS.includes(k) && now[k] !== everythingBefore[k])
      if (strays.length) console.error(`WARNING: localStorage keys changed and not put back: ${strays.join(', ')}`)
    }
  }
  await closeTab(targetId)
  ws.close()
  await rm(localDir, { recursive: true, force: true }).catch(() => {})
  await sleep(500)
  const tabsAfter = await countTabs()
  if (tabsBefore !== null && tabsAfter !== tabsBefore) {
    console.error(`WARNING: the browser had ${tabsBefore} tab(s) before and ${tabsAfter} after.`)
  }
  process.exit(code)
}
let bailing = false
const bail = async (e) => {
  if (bailing || finishing) return
  bailing = true
  console.error('\nRESULT: FAILED -- unexpected error')
  console.error(e?.stack || String(e))
  await shoot('code-block-language-failure.png').catch(() => {})
  await finish(1)
}
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)
process.on('SIGINT', () => finish(130))
// A connection that closes under the run is a failure of its own, and still has tabs to close.
ws.on('close', () => bail(new Error('the connection to the browser closed')))

const waitForEditor = async () => {
  for (let i = 0; i < 300; i += 1) {
    if (await evaluate(`!!document.querySelector('.ProseMirror')`).catch(() => false)) break
    await sleep(200)
  }
  await sleep(2500)
}
await waitForEditor()
persistedBefore = await evaluate(`(() => {
  const o = {}; for (const k of ${JSON.stringify(PERSISTED_KEYS)}) o[k] = localStorage.getItem(k); return o
})()`)
everythingBefore = await evaluate(ALL_KEYS)
// A fresh start, and no server a stray autosave could reach.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:default:document')
  localStorage.removeItem('practicaldocs:server-url-2')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
  return true
})()`)
await call('Page.reload', {}, sessionId)
await waitForEditor()

// ---------------------------------------------------------------------------------------------
// Input. Real events only.
// ---------------------------------------------------------------------------------------------
const mouse = (type, x, y, button = 'none', clickCount = 0, target = sessionId) =>
  call('Input.dispatchMouseEvent', {
    type, x, y, button, clickCount,
    buttons: button === 'left' && type === 'mousePressed' ? 1 : 0,
  }, target)
const clickAt = async (x, y, target = sessionId) => {
  await mouse('mouseMoved', x, y, 'none', 0, target)
  await sleep(120)
  await mouse('mousePressed', x, y, 'left', 1, target)
  await mouse('mouseReleased', x, y, 'left', 1, target)
  await sleep(300)
}
const key = async (name, keyCode) => {
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
}
// Ctrl plus a letter, carrying the editing command the browser runs for that shortcut: a key event
// sent over CDP does not trigger the browser's own shortcuts, so the command is named with it.
const ctrl = async (letter, command, target = sessionId) => {
  const code = `Key${letter.toUpperCase()}`
  const keyCode = letter.toUpperCase().charCodeAt(0)
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: letter, code, windowsVirtualKeyCode: keyCode, modifiers: 2, commands: [command] }, target)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: letter, code, windowsVirtualKeyCode: keyCode, modifiers: 2 }, target)
}

// The centre of an element once it is on screen, with a check that a click there lands on it.
const centreOf = async (expression) => {
  await evaluate(`(() => { const el = ${expression}; if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' }); return true })()`)
  await sleep(300)
  return evaluate(`(() => {
    const el = ${expression}
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return { hidden: true }
    const x = Math.round(r.left + Math.min(r.width / 2, 40)), y = Math.round(r.top + r.height / 2)
    const at = document.elementFromPoint(x, y)
    return { x, y, covered: !(at === el || el.contains(at) || at?.contains(el)) }
  })()`)
}
const click = async (label, expression) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const spot = await centreOf(expression)
    if (spot && !spot.hidden && !spot.covered) {
      await clickAt(spot.x, spot.y)
      return spot
    }
    await sleep(400)
  }
  throw new Error(`${label}: nothing clickable (${JSON.stringify(await centreOf(expression))}) for ${expression}`)
}
// The end of the text of a paragraph: a click past its last character puts the caret there.
const clickEndOf = async (label, expression) => {
  await centreOf(expression)
  const spot = await evaluate(`(() => {
    const el = ${expression}
    if (!el) return null
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null)
    let node, end = null
    while ((node = walk.nextNode())) if (node.textContent.trim()) end = node
    if (!end) return null
    const range = document.createRange()
    range.selectNodeContents(end)
    const rects = [...range.getClientRects()].filter((r) => r.width > 0)
    const r = rects[rects.length - 1]
    return { x: Math.round(r.right + 2), y: Math.round(r.top + r.height / 2) }
  })()`)
  if (!spot) throw new Error(`${label}: no text to click the end of`)
  await clickAt(spot.x, spot.y)
}

const failures = []
const check = (label, condition, detail) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!condition) failures.push(label)
}

const buttonByText = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.filter((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})` +
  `.sort((a, b) => a.textContent.length - b.textContent.length)[0]`
const paragraphByText = (text) =>
  `[...document.querySelectorAll('.pdoc-page-content p')]` +
  `.find((el) => (el.textContent || '').trim() === ${JSON.stringify(text)})`
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
// A button of the dialog that carries this header: the Open dialog's rows say "Open Document" too.
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`

// Every code block on the page, as it is drawn: which language the `code` element is classed with,
// which highlight spans the highlighter put inside it, whether a keyword is drawn in a colour of its
// own, what the block's language picker shows, and the attributes of the `pre`. Inside a markdown
// block that `pre` is drawn from the node's own `toDOM`, so it is also what a save writes.
const codeBlocks = () => evaluate(`(() => {
  return [...document.querySelectorAll('.pdoc-page-content pre')]
    .filter((pre) => !pre.hasAttribute('data-markdown-source'))
    .map((pre) => {
      const code = pre.querySelector('code')
      const spans = [...(code?.querySelectorAll('[class*="hljs-"]') || [])]
      const keyword = spans.find((s) => s.classList.contains('hljs-keyword'))
      return {
        inMarkdown: !!pre.closest('.pdoc-node-markdown-block'),
        text: code?.textContent ?? '',
        codeClass: code?.className ?? null,
        spans: [...new Set(spans.flatMap((s) => [...s.classList]))].sort(),
        keywordColoured: keyword ? getComputedStyle(keyword).color !== getComputedStyle(code).color : false,
        picker: pre.closest('.pdoc-node-code-block')?.querySelector('.pdoc-node-code-block-toolbar-left input')?.value ?? null,
        pre: Object.fromEntries([...pre.attributes].map((a) => [a.name, a.value])),
      }
    })
})()`)
const languageOf = (block) => (block?.codeClass || '').split(/\s+/).find((c) => c.startsWith('language-'))?.slice('language-'.length) ?? null
const show = (block) => block ? JSON.stringify({ code: block.codeClass, spans: block.spans.slice(0, 5), picker: block.picker, pre: block.pre.language }) : 'missing'

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a fence in a markdown block keeps the language it names')

const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
const body = await centreOf(`document.querySelector('.ProseMirror')`)
await clickAt(body.x, body.y - 200)
for (const [i, line] of ['Paragraf pembuka', 'Kode di markdown', 'Paragraf penutup'].entries()) {
  if (i > 0) await key('Enter', 13)
  await call('Input.insertText', { text: line }, sessionId)
  await sleep(50)
}
await sleep(1500)

await click('the paragraph to be made markdown', paragraphByText('Kode di markdown'))
await click('the Markdown Block button in the ribbon', buttonByText('Markdown Block'))
await sleep(1500)
// Clicking the rendered half opens its source; a click past the end of the first line puts the
// caret at the end of what was typed.
await click('the markdown block, to open its source',
  `document.querySelector('.pdoc-node-markdown-block .pdoc-markdown-rendered')`)
await sleep(800)
const sourceBox = await evaluate(`(() => {
  const el = document.querySelector('.pdoc-node-markdown-block textarea')
  if (!el || !el.offsetParent) return null
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.right - 8), y: Math.round(r.top + 10) }
})()`)
if (!sourceBox) throw new Error('the markdown source did not open')
await clickAt(sourceBox.x, sourceBox.y)
await sleep(400)
// `Input.insertText` is the keyboard as a textarea sees it, with no race against the block's Vue
// draft (ADR 0012, amendment 4). One fence names its language, the other names none.
const MD_CPP = '#include <cmath>\nint kuadrat(int x) { return x * x; }'
const MD_PLAIN = 'teks biasa tanpa bahasa'
await call('Input.insertText', { text: `\n\n\`\`\`cpp\n${MD_CPP}\n\`\`\`\n\n\`\`\`\n${MD_PLAIN}\n\`\`\`` }, sessionId)
await sleep(600)
// Leaving the block renders it.
await click('the closing paragraph, to leave the block', paragraphByText('Paragraf penutup'))
await sleep(2500)

let blocks = await codeBlocks()
const mdCpp = blocks.find((b) => b.inMarkdown && b.text.includes('kuadrat'))
const mdPlain = blocks.find((b) => b.inMarkdown && b.text.includes(MD_PLAIN))
check('the markdown block drew both fences as code blocks', !!mdCpp && !!mdPlain,
  JSON.stringify(blocks.map((b) => b.text.slice(0, 20))))
check('the cpp fence is drawn as cpp', languageOf(mdCpp) === 'cpp', show(mdCpp))
check('and highlighted: the highlighter marked its keywords', mdCpp?.spans.includes('hljs-keyword'), show(mdCpp))
check('the pre carries the language as every save writes it, language="cpp"',
  mdCpp?.pre.language === 'cpp' && mdCpp?.pre.theme === 'light' && mdCpp?.pre.textwrap === 'true',
  JSON.stringify(mdCpp?.pre))
check('a fence that names no language is still plain text', languageOf(mdPlain) === 'plaintext' &&
  mdPlain?.spans.length === 0 && mdPlain?.pre.language === 'plaintext', show(mdPlain))
await shoot('code-block-language-markdown.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: code copied from a web page keeps its language when pasted')

// The clipboard this replaces is not put back: the header says why, and that it is the writer's call.
const opened = await call('Target.createTarget', { url: SOURCE_PAGE })
sourceTargetId = opened.targetId
const source = await call('Target.attachToTarget', { targetId: sourceTargetId, flatten: true })
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, source.sessionId).catch(() => {})
await call('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false }, source.sessionId)
await sleep(1200)
await clickAt(40, 20, source.sessionId)
await ctrl('a', 'selectAll', source.sessionId)
await ctrl('c', 'copy', source.sessionId)
await sleep(400)
await closeTab(sourceTargetId)
sourceTargetId = null
// Back to the editor's tab, which closing the page in front does not promise to bring forward.
await call('Target.activateTarget', { targetId })
await sleep(500)

await clickEndOf('the closing paragraph', paragraphByText('Paragraf penutup'))
await key('Enter', 13)
await ctrl('v', 'paste')
await sleep(2000)

blocks = await codeBlocks()
const pasted = blocks.find((b) => !b.inMarkdown && b.text.includes('tambah'))
check('the paste made a code block', !!pasted, JSON.stringify(blocks.map((b) => b.text.slice(0, 20))))
check('drawn as cpp', languageOf(pasted) === 'cpp', show(pasted))
check('its language picker shows cpp', pasted?.picker === 'cpp', show(pasted))
check('highlighted, with its keywords in a colour of their own',
  pasted?.spans.includes('hljs-keyword') && pasted?.keywordColoured, show(pasted))
await shoot('code-block-language-paste.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: a document file opens with the language each of its code blocks names')

const outcome = async () => {
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    const text = await evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean).pop() || ''`)
    if (text) return text
  }
  return ''
}
// The popup and the dialog fade and zoom in, and a click that lands before they have finished does
// nothing: wait until the control is fully drawn, then click it.
const shown = async (expression) => {
  for (let i = 0; i < 50; i += 1) {
    if (await evaluate(`!!(${expression})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)) return true
    await sleep(200)
  }
  return false
}
const LOCAL_TAB = `[...document.querySelectorAll('.pdoc-tabs__nav-item')].find((el) => el.offsetParent && (el.textContent || '').includes('From Local File'))`
await click('the save status button', `document.querySelector('[data-testid="document-status"]')`)
await shown(button('Open Document...'))
await sleep(300)
await click('Open Document...', button('Open Document...'))
await shown(LOCAL_TAB)
await sleep(500)
for (let attempt = 0; attempt < 3; attempt += 1) {
  await click('the From Local File tab', LOCAL_TAB)
  if (await shown(button('Choose Document File...'))) break
}
await evaluate(`(() => { for (const el of document.querySelectorAll('[class*="message"]')) el.remove(); return true })()`)
await click('Choose Document File...', button('Choose Document File...'))
for (let i = 0; i < 20 && !chooser; i += 1) await sleep(200)
if (!chooser) throw new Error('the file chooser did not open')
await call('DOM.setFileInputFiles', { files: [localFile], backendNodeId: chooser.backendNodeId }, sessionId)
await sleep(900)
// Asked only while there are changes nobody saved, which there are.
if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
  await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
}
const openedFile = await outcome()
check('the file opened', /opened/i.test(openedFile), openedFile)
await sleep(2500)

// The page holds the file now, and nothing of the document Cases A and B typed: every check below
// reads a block of the file, never one left over from before it.
const page = await evaluate(`(() => {
  const text = document.querySelector('.ProseMirror')?.textContent || ''
  return { text: text.slice(0, 80), first: text.includes(${JSON.stringify(FILE_FIRST)}), last: text.includes(${JSON.stringify(FILE_LAST)}),
    before: ['Paragraf penutup', 'kuadrat', 'tambah'].filter((words) => text.includes(words)) }
})()`)
check('the page holds the file\'s document', page.first && page.last, JSON.stringify(page.text))
check('and nothing of the document typed before it', page.before.length === 0, JSON.stringify(page.before))

blocks = await codeBlocks()
const saved = blocks.find((b) => b.text.includes('def luas'))
const hand = blocks.find((b) => !b.inMarkdown && b.text.includes('kurang'))
const stale = blocks.find((b) => b.inMarkdown && b.text.includes('kali'))
check('the block this editor saved opens as python, as it was saved', languageOf(saved) === 'python' &&
  saved?.picker === 'python', show(saved))
check('and highlighted', saved?.spans.includes('hljs-keyword') && saved?.keywordColoured, show(saved))
check('a block whose language is only a class on its code opens as cpp', languageOf(hand) === 'cpp' &&
  hand?.picker === 'cpp', show(hand))
check('and highlighted', hand?.spans.includes('hljs-keyword') && hand?.keywordColoured, show(hand))
check('a markdown block saved as plain text is drawn again from its source, as cpp',
  languageOf(stale) === 'cpp' && stale?.pre.language === 'cpp', show(stale))
check('and highlighted', stale?.spans.includes('hljs-keyword'), show(stale))
await shoot('code-block-language-open.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: nothing was thrown')
check('the page reported no error', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- a code block keeps the language its HTML names, from markdown, a paste and a file.')
await finish(0)
