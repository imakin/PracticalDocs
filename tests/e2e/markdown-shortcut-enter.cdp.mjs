/**
 * A markdown shortcut works when it is ended with Enter, and Enter does nothing else differently.
 *
 * Typing ```` ```cpp ```` and pressing Enter left a paragraph reading "```cpp" where a code block was
 * expected, and so did `~~~`, `##`, `-`, `*`, `1.`, `>` and `[ ]` followed by Enter; followed by a
 * space, every one of them worked. Tiptap runs its input rules on Enter as well as on a space, but the
 * columns extension's keymap is the editor's Enter everywhere, and it stands ahead of the plugins
 * holding those rules: it split the paragraph before any of them was asked.
 *
 * Case A types each shortcut and Enter into a fresh document and reads what was drawn. Case B pins
 * down what Enter did before, so the fix cannot change it: a line split in the middle, the paragraph
 * after a centred one is not centred, the paragraph after a heading is an ordinary paragraph, and
 * Enter three times inside a code block stays inside it. Moving the columns Enter out of the way
 * instead of letting the shortcuts go first broke the second, third and fourth of those, measured.
 * Case C does the same inside columns, where an empty line must also stay in its column.
 *
 * Driven by the mouse and the keyboard: every character is a key press, Enter is the Enter key, and
 * alignment and columns come from the ribbon's buttons. Nothing here calls an editor command. The
 * checks read the page: which element the typed words were drawn in, its class and computed
 * alignment, and which column holds them.
 *
 * Its own fixture: it types every document it reads, on a fresh page each time, and never opens a
 * stored document. Nothing is saved anywhere: autosave fires five minutes after a change, far longer
 * than this test runs, and in case it does, the first Server API URL is pointed at an address under
 * `.invalid`, which never resolves, and the second one is taken away while it runs. The
 * localStorage keys the test touches are frozen and put back at the end, both URLs included. Markdown
 * mode is pinned on for the run and put back with them: the writer's choice is kept in the browser,
 * and these cases type shorthand, which is Markdown mode. The tab is opened in front: a tab in the
 * background draws no frames in a headless browser.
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
const NOWHERE = 'http://markdown-shortcut-enter.invalid/api/documents/save'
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
  // Markdown mode, on for the run whatever this browser holds (src/utils/markdown-mode.js).
  'practicaldocs:default:markdown',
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
  await shoot('markdown-shortcut-enter-failure.png').catch(() => {})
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
  // Read when the editor is made, so it holds from the first case on: each starts on a reloaded page.
  localStorage.setItem('practicaldocs:default:markdown', 'true')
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
const ribbonTab = (name) =>
  `[...document.querySelectorAll('.pdoc-ribbon-tabs-item')]` +
  `.find((el) => (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(name)})`
const menuButton = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button')].find((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})`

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

// What the page drew for some typed words: the innermost line holding them - a paragraph, a heading
// or the code of a code block, whose text a highlighter may have cut into several pieces - the chain
// of elements from the document down to it, its class and alignment, and the column it is in.
const drawnAt = (words) => evaluate(`(() => {
  const root = document.querySelector('.ProseMirror')
  const line = [...root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, code')]
    .filter((el) => (el.textContent || '').includes(${JSON.stringify(words)}))
    .find((el) => !el.querySelector('p, h1, h2, h3, h4, h5, h6, code'))
  if (!line) return null
  const chain = []
  for (let el = line; el && el !== root; el = el.parentElement) {
    const type = el.getAttribute('data-type')
    if (/^(P|H[1-6]|PRE|CODE|UL|OL|LI|BLOCKQUOTE)$/.test(el.tagName) || type || el.classList.contains('pdoc-node-column')) {
      chain.unshift(el.tagName.toLowerCase() + (type ? '[' + type + ']' : '') + (el.classList.contains('pdoc-node-column') ? '.column' : ''))
    }
  }
  return {
    chain: chain.join(' > '),
    line: line.tagName.toLowerCase(),
    text: line.textContent,
    lineClass: line.className,
    align: getComputedStyle(line).textAlign,
    codeClass: line.tagName === 'CODE' ? line.className : null,
    picker: line.closest('.pdoc-node-code-block')?.querySelector('.pdoc-node-code-block-toolbar-left input')?.value ?? null,
    column: [...root.querySelectorAll('.pdoc-node-column')].findIndex((c) => c.contains(line)),
  }
})()`)
// Whether a line of the page still reads exactly what was typed as a shortcut: the mark of one that
// did not fire. A list's own marker is drawn as text too, so the page's whole text cannot tell.
const leftAsText = (typed) => evaluate(`[...document.querySelectorAll('.ProseMirror p')].some((p) => (p.textContent || '').trim() === ${JSON.stringify(typed)})`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: each shortcut, ended with Enter, makes its block')

// The words typed after Enter are each shortcut's own, so a check can only find its own block.
const SHORTCUTS = [
  { typed: '```cpp', words: 'int kode_cpp;', expect: 'a cpp code block',
    ok: (d) => d?.line === 'code' && /\blanguage-cpp\b/.test(d.codeClass) && d.picker === 'cpp' },
  { typed: '~~~', words: 'kode_tilde', expect: 'a code block',
    ok: (d) => d?.line === 'code' && d.chain.includes('pre') },
  { typed: '##', words: 'judul dua', expect: 'a level 2 heading', ok: (d) => d?.line === 'h2' },
  { typed: '-', words: 'butir minus', expect: 'a bulleted list', ok: (d) => /ul(\[\w+\])? > li > p$/.test(d?.chain || '') },
  { typed: '*', words: 'butir bintang', expect: 'a bulleted list', ok: (d) => /ul(\[\w+\])? > li > p$/.test(d?.chain || '') },
  { typed: '1.', words: 'butir nomor', expect: 'a numbered list', ok: (d) => /ol(\[\w+\])? > li > p$/.test(d?.chain || '') },
  { typed: '>', words: 'kutipan', expect: 'a quote', ok: (d) => /blockquote > p$/.test(d?.chain || '') },
  { typed: '[ ]', words: 'tugas', expect: 'a task list', ok: (d) => /\[taskList\]/.test(d?.chain || '') },
]
for (const shortcut of SHORTCUTS) {
  await freshPage()
  await typeText(shortcut.typed)
  await enter()
  await typeText(shortcut.words)
  const drawn = await drawnAt(shortcut.words)
  const stayed = await leftAsText(shortcut.typed)
  check(`${shortcut.typed} and Enter make ${shortcut.expect}`, shortcut.ok(drawn) && !stayed,
    `${JSON.stringify(drawn?.chain)}${drawn?.codeClass ? ` code.${drawn.codeClass} picker ${drawn.picker}` : ''}${stayed ? `, and "${shortcut.typed}" is still on the page` : ''}`)
}
await shoot('markdown-shortcut-enter-code-block.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: Enter does what it did everywhere else')

await freshPage()
await typeText('awalakhir')
await left(5)
await enter()
const first = await drawnAt('awal')
const second = await drawnAt('akhir')
check('Enter in the middle of a line splits it there', first?.text.trim() === 'awal' && second?.text.trim() === 'akhir',
  `${JSON.stringify(first?.text)} / ${JSON.stringify(second?.text)}`)

await freshPage()
await typeText('di tengah')
await click('the Center button', menuButton('Center'))
await sleep(400)
const centred = await drawnAt('di tengah')
await click('the end of the centred line', `document.querySelector('.ProseMirror p')`)
await key('End', 35)
await enter()
await typeText('baris berikutnya')
const after = await drawnAt('baris berikutnya')
check('the centred line is centred', centred?.align === 'center', centred?.align)
check('the line Enter makes after it is not centred', after?.line === 'p' && after.align !== 'center', after?.align)

await freshPage()
await typeText('## Judul bagian\nparagraf sesudahnya')
const afterHeading = await drawnAt('paragraf sesudahnya')
check('after a heading, Enter makes an ordinary paragraph', afterHeading?.line === 'p' &&
  /\bpdoc-profile-paragraph\b/.test(afterHeading.lineClass) && !/\bpdoc-profile-h\d\b/.test(afterHeading.lineClass),
  `${afterHeading?.line} class "${afterHeading?.lineClass}"`)

await freshPage()
// A space ends this shortcut, so the case does not depend on the fix.
await typeText('```js baris_a\n\n\nbaris_b')
const inCode = await drawnAt('baris_b')
check('Enter three times inside a code block stays inside it', inCode?.line === 'code' &&
  inCode.text.includes('baris_a') && inCode.text.split('\n').length >= 4,
  `${JSON.stringify(inCode?.chain)} ${JSON.stringify(inCode?.text)}`)

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: inside columns, Enter is what it was, and the shortcuts work too')

await freshPage()
await click('the Insert tab of the ribbon', ribbonTab('insert'))
await sleep(600)
await click('the Columns button', menuButton('Columns'))
await sleep(600)
await click('two columns', `[...document.querySelectorAll('.pdoc-columns-item')].find((el) => el.offsetParent && el.textContent.trim() === '2')`)
await sleep(1200)
await click('the first column', `document.querySelector('.ProseMirror .pdoc-node-column p')`)
await typeText('kolom satu\nkolom dua\n\n\nkolom tiga\n```cpp\nint di_kolom;')
const lines = await Promise.all(['kolom satu', 'kolom dua', 'kolom tiga', 'int di_kolom;'].map(drawnAt))
const columns = await evaluate(`document.querySelectorAll('.ProseMirror .pdoc-node-column').length`)
check('every line stays in the first column, the empty ones too', lines.every((d) => d?.column === 0) && columns === 2,
  `${JSON.stringify(lines.map((d) => d?.column))}, ${columns} columns`)
check('the lines are paragraphs of their own', lines.slice(0, 3).every((d) => d?.line === 'p'),
  JSON.stringify(lines.slice(0, 3).map((d) => d?.line)))
check('```cpp and Enter make a cpp code block inside the column', lines[3]?.line === 'code' &&
  /\blanguage-cpp\b/.test(lines[3].codeClass) && !(await leftAsText('```cpp')), JSON.stringify(lines[3]?.chain))
await shoot('markdown-shortcut-enter-columns.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: nothing was thrown')
check('the page reported no error', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- every shortcut works when ended with Enter, and Enter does what it did.')
await finish(0)
