/**
 * A fence typed with a language name the way it is usually written makes a code block in that
 * language.
 *
 * The fence shortcut took only lower-case letters after the backticks, `[a-z]+`. So ```` ```c++ ````,
 * ```` ```C ````, ```` ```C# ```` and ```` ```python3 ```` followed by a space made no code block at
 * all: the backticks and the name stayed as text. A name it did take was stored as typed, so
 * ```` ```js ```` made a block whose language picker could not show it, since the picker lists the
 * names lowlight files its languages under (`javascript`, `cpp`, `csharp`, `python`).
 *
 * Case A types each fence and a line of code on a fresh page, and reads what was drawn: the class on
 * the `code` element, the language the picker shows, and whether the highlighter marked the code.
 * Case B keeps what already worked: a name lowlight files a language under, and a name it does not
 * know, which still makes a code block, as typed.
 *
 * A space ends every fence here, never Enter, so this test does not depend on the fix that lets Enter
 * end a markdown shortcut.
 *
 * Driven by the keyboard: every character is a key press. Nothing here calls an editor command.
 *
 * Its own fixture: it types every document it reads, on a fresh page each time, and never opens a
 * stored document. Nothing is saved anywhere: autosave fires five minutes after a change, far longer
 * than this test runs, and in case it does, the first Server API URL is pointed at an address under
 * `.invalid`, which never resolves, and the second one is taken away while it runs. The
 * localStorage keys the test touches are frozen and put back at the end, both URLs included. The
 * tab is opened in front: a tab in the background draws no frames in a headless browser.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import WebSocket from 'ws'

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
const NOWHERE = 'http://code-fence-language-names.invalid/api/documents/save'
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
    // failure takes the run through `bail` and `finish` like any other.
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
// is not, so the tab is closed on a wire failure too.
const closeTab = (id) =>
  call('Target.closeTarget', { targetId: id })
    .catch(() => request('PUT', `${CDP}/json/close/${id}`))
    .catch(() => {})

// In front: a tab in the background draws no frames in a headless browser.
const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
await call('Runtime.enable', {}, sessionId)
await call('Page.enable', {}, sessionId)
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
await call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId)

const pageErrors = []
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.sessionId !== sessionId) return
  if (msg.method === 'Page.javascriptDialogOpening') {
    // A reload asks whether to leave a page with changes; the answer is yes.
    call('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    pageErrors.push(d.exception?.description || d.text || 'exception')
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    pageErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
  }
})

const PERSISTED_KEYS = [
  'practicaldocs:default:document',
  'practicaldocs:profiles',
  'practicaldocs:server-url',
  // A save goes to the second Server API URL as well as the first, so it is taken away for the run.
  'practicaldocs:server-url-2',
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
// A picture is evidence, not a check: one that does not come within 20 s is reported and the run goes
// on, so a failing run still reaches `finish`.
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
  await shoot('code-fence-language-names-failure.png').catch(() => {})
  await finish(1)
}
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)
process.on('SIGINT', () => finish(130))
// A connection that closes under the run is a failure of its own, and still has a tab to close.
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
// No server a stray autosave could reach.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:default:document')
  localStorage.removeItem('practicaldocs:server-url-2')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
  return true
})()`)

// ---------------------------------------------------------------------------------------------
// Input. Real events only.
// ---------------------------------------------------------------------------------------------
const mouse = (type, x, y, button = 'none', clickCount = 0) =>
  call('Input.dispatchMouseEvent', {
    type, x, y, button, clickCount,
    buttons: button === 'left' && type === 'mousePressed' ? 1 : 0,
  }, sessionId)
const clickAt = async (x, y) => {
  await mouse('mouseMoved', x, y)
  await sleep(120)
  await mouse('mousePressed', x, y, 'left', 1)
  await mouse('mouseReleased', x, y, 'left', 1)
  await sleep(300)
}
const key = async (name, keyCode) => {
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
  await sleep(60)
}
const enter = () => key('Enter', 13)
// One key press per character, as a keyboard types: a shortcut is recognised as its characters
// arrive, so pasting the text in one piece would not be the same thing.
const typeText = async (text) => {
  for (const char of text) {
    if (char === '\n') {
      await enter()
    } else {
      await call('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char }, sessionId)
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char }, sessionId)
    }
    await sleep(30)
  }
  await sleep(300)
}
const left = async (times) => {
  await sleep(300)
  for (let i = 0; i < times; i += 1) await key('ArrowLeft', 37)
  await sleep(200)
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
// A fresh, empty document with the caret in its first line: the page is loaded again, which is a
// new document since the editor keeps none across a reload.
const freshPage = async () => {
  await call('Page.reload', {}, sessionId)
  await waitForEditor()
  for (let i = 0; i < 50; i += 1) {
    if (await evaluate(`!!document.querySelector('.ProseMirror p')`).catch(() => false)) break
    await sleep(200)
  }
  const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
  if (empty !== '') throw new Error(`the page did not start empty: ${JSON.stringify(empty.slice(0, 40))}`)
  await click('the first line of the page', `document.querySelector('.ProseMirror p')`)
}

const failures = []
const check = (label, condition, detail) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!condition) failures.push(label)
}

// The code block that holds some typed code, as drawn: the language its `code` element is classed
// with, what its picker shows, and which highlight classes the highlighter put inside it. The code is
// found by its whole text, which the highlighter may have cut into several pieces.
const blockWith = (words) => evaluate(`(() => {
  const code = [...document.querySelectorAll('.ProseMirror pre code')].find((el) => (el.textContent || '').includes(${JSON.stringify(words)}))
  if (!code) return null
  return {
    language: [...code.classList].find((c) => c.startsWith('language-'))?.slice('language-'.length) ?? null,
    picker: code.closest('.pdoc-node-code-block')?.querySelector('.pdoc-node-code-block-toolbar-left input')?.value ?? null,
    spans: [...new Set([...code.querySelectorAll('[class*="hljs-"]')].flatMap((s) => [...s.classList]))].sort(),
  }
})()`)
const leftAsText = (typed) => evaluate(`[...document.querySelectorAll('.ProseMirror p')].some((p) => (p.textContent || '').includes(${JSON.stringify(typed)}))`)
const show = (b) => (b ? JSON.stringify(b) : 'no code block')

// Each fence with code of its own, so a check can only find its own block.
const fence = async ({ typed, code, language, known = true }, label) => {
  await freshPage()
  await typeText(`${typed} `)
  await typeText(code)
  const drawn = await blockWith(code)
  const stayed = await leftAsText(typed)
  // A language lowlight knows is listed in the picker and highlighted; one it does not know is in
  // neither, and the block is only expected to exist under the name typed.
  check(label, drawn?.language === language && (!known || (drawn.picker === language && drawn.spans.includes('hljs-keyword'))) && !stayed,
    `${show(drawn)}${stayed ? `, and "${typed}" is still text on the page` : ''}`)
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a fence with a name written the usual way makes a block in that language')

await fence({ typed: '```c++', code: 'int tambah(int a) { return a; }', language: 'cpp' }, '```c++ makes a cpp code block')
await fence({ typed: '```C', code: 'int kurang(int b) { return b; }', language: 'c' }, '```C makes a c code block')
await fence({ typed: '```CPP', code: 'int kali(int c) { return c; }', language: 'cpp' }, '```CPP makes a cpp code block')
await fence({ typed: '```C#', code: 'public class Bagi { }', language: 'csharp' }, '```C# makes a csharp code block')
await fence({ typed: '```python3', code: 'def luas(r): return r', language: 'python' }, '```python3 makes a python code block')
await fence({ typed: '```JavaScript', code: 'const keliling = 1', language: 'javascript' }, '```JavaScript makes a javascript code block')
await fence({ typed: '```js', code: 'let volume = 2', language: 'javascript' }, '```js is stored as javascript, the name the picker lists')
await fence({ typed: '~~~python3', code: 'def isi(v): return v', language: 'python' }, '~~~python3 makes a python code block')
await shoot('code-fence-language-names.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: what already worked still does')

await fence({ typed: '```cpp', code: 'int sisi(int s) { return s; }', language: 'cpp' }, '```cpp makes a cpp code block')
await fence({ typed: '```dockerfile', code: 'FROM node', language: 'dockerfile', known: false },
  'a name lowlight does not know still makes a code block, as typed')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: nothing was thrown')
check('the page reported no error', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- a fence named the usual way makes a code block in that language.')
await finish(0)
