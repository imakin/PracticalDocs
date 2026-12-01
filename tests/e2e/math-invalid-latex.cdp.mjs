/**
 * A formula whose LaTeX KaTeX cannot read is drawn by KaTeX as an error, and a formula it can read is
 * drawn as it always was.
 *
 * The math extension was configured with `katex: { throwOnError: false }`, but
 * `@tiptap/extension-mathematics` has no `katex` option: it reads `katexOptions` and hands that to
 * `katex.render`. The setting never reached KaTeX, so KaTeX threw on bad LaTeX, and the extension's
 * own catch put the bare source into the formula's box as plain text. With the option reaching
 * KaTeX, KaTeX draws the source itself as its error element: the LaTeX in KaTeX's error colour, with
 * the parse error as the element's tooltip.
 *
 * The test types its own document and inserts every formula the ways a writer does: the Tools tab's
 * Mathematics dialog, as Inline Math and as Block Math, and a Markdown Block whose source holds an
 * inline and a display formula. It reads what is drawn: KaTeX's error element, its text, its colour
 * and its tooltip, and for good LaTeX the formula KaTeX built. For good LaTeX it also prints a
 * fingerprint of the drawn markup, so a run before a change and a run after it can be compared.
 *
 * Nothing is saved anywhere. Autosave fires five minutes after a change, far longer than this test
 * runs, and the Server API URL is pointed at an address under `.invalid`, which never resolves, while
 * it runs in case it does not. The whole of localStorage is read first and put back at the end,
 * frozen so the closing page cannot write over the restore.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { createHash } from 'node:crypto'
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
const NOWHERE = 'http://math-invalid-latex.invalid/api/documents/save'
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
const call = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    nextId += 1
    pending.set(nextId, { resolve, reject })
    ws.send(JSON.stringify({ id: nextId, method, params, ...(sessionId ? { sessionId } : {}) }))
  })

// A new tab in the front of the window, not a background one. A background tab draws no frames, so
// the Insert Math menu never finished growing in, the dialog's own transitions stalled with it, and
// a screenshot waited for a frame that never came: measured in a headless Chrome, a capture that
// had not answered after fifteen seconds. The writer's own tabs are left as they are.
const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
// The viewport first, before anything is measured: a control the window is too narrow to show is
// one no dispatched click can reach.
const WIDTH = 1600
const HEIGHT = 1000
await call('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false }, sessionId)
await call('Runtime.enable', {}, sessionId)
await call('Page.enable', {}, sessionId)
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
// Whatever the page throws, or reports as an error, while the formulas go in.
const pageErrors = []
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.sessionId !== sessionId) return
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    pageErrors.push(d.exception?.description || d.text || 'exception')
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    pageErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
  }
})
// A reload asks whether to leave a page with changes; the answer is yes.
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.method === 'Page.javascriptDialogOpening') {
    call('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
  }
})

const evaluate = async (expression) => {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails))
  }
  return r.result.value
}
const shoot = async (name) => {
  const { data } = await call('Page.captureScreenshot', { format: 'png' }, sessionId)
  await mkdir(SHOTS, { recursive: true })
  await writeFile(path.join(SHOTS, name), Buffer.from(data, 'base64'))
}

// A tab that stops answering would hold the way out forever, and stay open when an outer timeout
// kills the run: every call on the way out gives up after a few seconds, and the tab is then closed
// over HTTP instead.
const within = (promise, ms) =>
  Promise.race([promise, sleep(ms).then(() => { throw new Error(`no answer in ${ms}ms`) })])

// Puts localStorage back as it was found; set once it has been read.
let restoreStorage = null
let finishing = false
const finish = async (code) => {
  if (finishing) return
  finishing = true
  if (restoreStorage) {
    await within(restoreStorage(), 5000).catch((e) => {
      console.error(`WARNING: localStorage could not be put back: ${e.message}`)
    })
  }
  const closed = await within(call('Target.closeTarget', { targetId }), 5000).then(() => true, () => false)
  if (!closed) await request('PUT', `${CDP}/json/close/${targetId}`).catch(() => {})
  ws.close()
  await sleep(500)
  const tabsAfter = await countTabs()
  if (tabsBefore !== null && tabsAfter !== tabsBefore) {
    console.error(`WARNING: the browser had ${tabsBefore} tab(s) before and ${tabsAfter} after.`)
  }
  process.exit(code)
}
const bail = async (e) => {
  console.error('\nRESULT: FAILED -- unexpected error')
  console.error(e?.stack || String(e))
  await within(shoot('math-invalid-latex-failure.png'), 5000).catch(() => {})
  await finish(1)
}
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)
process.on('SIGINT', () => finish(130))
// With the debugging socket gone the tab can still be closed over HTTP, and is: a test leaves no tab
// of its own behind, whichever way it ends.
ws.on('close', async (code, reason) => {
  if (finishing) return
  finishing = true
  console.error(`\nRESULT: FAILED -- the browser connection closed (${code} ${String(reason)})`)
  await request('PUT', `${CDP}/json/close/${targetId}`).catch(() => {})
  await sleep(500)
  const tabsAfter = await countTabs()
  if (tabsBefore !== null && tabsAfter !== tabsBefore) {
    console.error(`WARNING: the browser had ${tabsBefore} tab(s) before and ${tabsAfter} after.`)
  }
  process.exit(1)
})

const waitForEditor = async () => {
  for (let i = 0; i < 300; i += 1) {
    const ready = await evaluate(`!window.__pdocOldPage && !!document.querySelector('.ProseMirror')`).catch(() => false)
    if (ready) return true
    await sleep(200)
  }
  return false
}
if (!(await waitForEditor())) throw new Error(`the editor did not load at ${EDITOR_URL}`)
await sleep(2000)
// The whole of localStorage, read before anything is changed. The restore freezes the page's writes
// first: the page keeps running, and would write the keys again over what is put back.
const storedBefore = await evaluate(`(() => {
  const o = {}
  for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }
  return o
})()`)
restoreStorage = () => evaluate(`(() => {
  const si = Storage.prototype.setItem
  localStorage.setItem = () => {}
  localStorage.removeItem = () => {}
  localStorage.clear = () => {}
  Storage.prototype.clear.call(localStorage)
  for (const [k, v] of Object.entries(${JSON.stringify(storedBefore)})) si.call(localStorage, k, v)
  return true
})()`)
// A blank document, and no server a stray autosave could reach.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:default:document')
  localStorage.removeItem('practicaldocs:server-url-2')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
  localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
  window.__pdocOldPage = true
  return true
})()`)
await call('Page.reload', {}, sessionId)
if (!(await waitForEditor())) throw new Error('the editor did not come back after the reload')
await sleep(2500)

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
}
// Typed one key at a time, as a writer types LaTeX into the dialog's text box.
const typeText = async (text) => {
  for (const char of text) {
    if (char === '\n') {
      await key('Enter', 13)
    } else {
      await call('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char }, sessionId)
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char }, sessionId)
    }
    await sleep(20)
  }
}

// Where to click an element, and whether a click there lands on it. Blocks in the page are brought
// on screen first, as a writer scrolls to what they click.
const spotOf = async (expression, { inPage = false, atEnd = false } = {}) => {
  if (inPage) {
    await evaluate(`(() => { const el = ${expression}; if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' }); return true })()`)
    await sleep(300)
  }
  return evaluate(`(() => {
    const el = ${expression}
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return { hidden: true }
    let x = Math.round(r.left + Math.min(r.width / 2, 40)), y = Math.round(r.top + r.height / 2)
    if (${atEnd}) {
      // Just past the last letter of the line, which puts the caret at its end.
      const range = document.createRange()
      range.selectNodeContents(el)
      const rects = [...range.getClientRects()].filter((c) => c.width > 0 && c.height > 0)
      const last = rects[rects.length - 1]
      if (last) { x = Math.round(last.right - 1); y = Math.round(last.top + last.height / 2) }
    }
    const at = document.elementFromPoint(x, y)
    return { x, y, covered: !(at === el || el.contains(at)) }
  })()`)
}
const click = async (label, expression, options = {}) => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const spot = await spotOf(expression, options)
    if (spot && !spot.hidden && !spot.covered) {
      await clickAt(spot.x, spot.y)
      return spot
    }
    await sleep(400)
  }
  throw new Error(`${label}: nothing clickable for ${expression}`)
}

const failures = []
const check = (label, condition, detail) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!condition) failures.push(label)
}

const ribbonTab = (name) =>
  `[...document.querySelectorAll('.pdoc-ribbon-tabs-item')]` +
  `.find((el) => (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(name)})`
const buttonByText = (text) =>
  `[...document.querySelectorAll('.pdoc-menu-button, .pdoc-ribbon button, button')]` +
  `.filter((el) => el.offsetParent && (el.textContent || '').trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())})` +
  `.sort((a, b) => a.textContent.length - b.textContent.length)[0]`
// A line by the words it starts with: once an inline formula is in it, the formula's own text is
// part of the paragraph's text too.
const paragraphByText = (text) =>
  `[...document.querySelectorAll('.ProseMirror p')]` +
  `.find((el) => (el.textContent || '').trim().startsWith(${JSON.stringify(text)}))`
const dropdownItem = (text) =>
  `[...document.querySelectorAll('.pdoc-dropdown__item')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})`
const mathTextBox = `[...document.querySelectorAll('.pdoc-math-input textarea')].find((el) => el.offsetParent)`

// ---------------------------------------------------------------------------------------------
// What a formula's box holds, read off the page.
// ---------------------------------------------------------------------------------------------
const BAD = '\\frac{1}{'
const GOOD_INLINE = 'a^2 + b^2 = c^2'
const GOOD_BLOCK = 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}'
const drawn = (scope, type, latex) => evaluate(`(() => {
  const all = [...document.querySelectorAll(${JSON.stringify(`${scope} [data-type="${type}"]`)})]
    .filter((el) => el.getAttribute('data-latex') === ${JSON.stringify(latex)})
  const el = all[0]
  if (!el) return { count: 0 }
  const error = el.querySelector('.katex-error')
  const box = (error || el).getBoundingClientRect()
  const errorStyle = error ? getComputedStyle(error) : null
  const ownStyle = getComputedStyle(el)
  return {
    count: all.length,
    classes: el.className,
    text: (el.textContent || '').trim(),
    katex: !!el.querySelector('.katex .katex-html'),
    error: error ? {
      text: error.textContent,
      title: error.getAttribute('title') || '',
      color: errorStyle.color,
      width: Math.round(box.width),
      height: Math.round(box.height),
    } : null,
    // What the box itself looks like, for the record: the extension's own fallback is plain text
    // in it, so its colour and border are what the writer saw before KaTeX drew the error.
    boxColor: ownStyle.color,
    boxBorder: ownStyle.borderTopWidth + ' ' + ownStyle.borderTopStyle,
    html: el.innerHTML,
    width: Math.round(el.getBoundingClientRect().width),
    height: Math.round(el.getBoundingClientRect().height),
  }
})()`)
// KaTeX's default error colour, #cc0000, as getComputedStyle writes it.
const KATEX_ERROR_RED = 'rgb(204, 0, 0)'
const checkBad = (where, got) => {
  check(`${where}: the formula is in the document`, got.count === 1, `${got.count} found`)
  if (!got.count) return
  check(`${where}: KaTeX drew its error element`, !!got.error,
    got.error ? 'span.katex-error' : `none; the box holds ${JSON.stringify(got.text)} with classes "${got.classes}"`)
  check(`${where}: the error shows the LaTeX as typed`, got.error?.text === BAD, JSON.stringify(got.error?.text ?? got.text))
  check(`${where}: the error is in KaTeX's red`, got.error?.color === KATEX_ERROR_RED, got.error?.color ?? `box colour ${got.boxColor}`)
  check(`${where}: hovering it names the parse error`, /^ParseError: KaTeX parse error: /.test(got.error?.title || ''),
    JSON.stringify(got.error?.title || null))
  check(`${where}: the error takes room on the page`, (got.error?.width ?? 0) > 0 && (got.error?.height ?? 0) > 0,
    got.error ? `${got.error.width}x${got.error.height}px` : 'no error element')
}
const fingerprint = (got) => createHash('sha256').update(got.html || '').digest('hex').slice(0, 16)
const checkGood = (where, got) => {
  check(`${where}: the formula is in the document`, got.count === 1, `${got.count} found`)
  if (!got.count) return
  check(`${where}: KaTeX drew the formula`, got.katex && !got.error && !/math-error/.test(got.classes),
    `classes "${got.classes}"${got.error ? ', and an error element' : ''}`)
  console.log(`          drawn markup ${fingerprint(got)}, ${got.html.length} characters, box ${got.width}x${got.height}px`)
}

// The Mathematics dialog of the Tools tab, the LaTeX typed into it, and the kind picked from the
// Insert Math button.
const insertWithDialog = async (latex, kind) => {
  await click('the Tools tab of the ribbon', ribbonTab('tools'))
  await sleep(500)
  await click('the Mathematics button', buttonByText('Mathematics'))
  await sleep(900)
  await click('the LaTeX text box', mathTextBox)
  await typeText(latex)
  await sleep(500)
  await click('the Insert Math button', buttonByText('Insert Math'))
  // The menu grows in from the button, and until it has finished, a click where its item will be
  // lands on the dialog behind it instead, which closes the dialog. `click` waits until the item is
  // the element at its own centre.
  await sleep(600)
  await click(`the ${kind} choice`, dropdownItem(kind))
  await sleep(1200)
}

// ---------------------------------------------------------------------------------------------
console.log('\nThe fixture is typed')
const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
await click('the page', `document.querySelector('.ProseMirror')`, { inPage: true })
const LINES = ['Rumus sebaris salah', 'Rumus blok salah', 'Rumus sebaris benar', 'Rumus blok benar', 'Blok markdown']
for (let i = 0; i < LINES.length; i += 1) {
  await call('Input.insertText', { text: LINES[i] }, sessionId)
  if (i < LINES.length - 1) await key('Enter', 13)
  await sleep(30)
}
await sleep(1500)

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: bad LaTeX through the Mathematics dialog, as Inline Math')
await click('the end of the first line', paragraphByText(LINES[0]), { inPage: true, atEnd: true })
await insertWithDialog(BAD, 'Inline Math')
const badInline = await drawn('.ProseMirror', 'inline-math', BAD)
checkBad('inline', badInline)

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: bad LaTeX through the Mathematics dialog, as Block Math')
await click('the end of the second line', paragraphByText(LINES[1]), { inPage: true, atEnd: true })
await insertWithDialog(BAD, 'Block Math')
const badBlock = await drawn('.ProseMirror', 'block-math', BAD)
checkBad('block', badBlock)

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: good LaTeX through the same dialog is drawn as a formula')
await click('the end of the third line', paragraphByText(LINES[2]), { inPage: true, atEnd: true })
await insertWithDialog(GOOD_INLINE, 'Inline Math')
checkGood('good inline', await drawn('.ProseMirror', 'inline-math', GOOD_INLINE))
await click('the end of the fourth line', paragraphByText(LINES[3]), { inPage: true, atEnd: true })
await insertWithDialog(GOOD_BLOCK, 'Block Math')
checkGood('good block', await drawn('.ProseMirror', 'block-math', GOOD_BLOCK))
await shoot('math-invalid-latex.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: bad LaTeX in a Markdown Block, inline and display')
await click('the last line', paragraphByText(LINES[4]), { inPage: true })
await click('the Home tab of the ribbon', ribbonTab('home'))
await sleep(500)
await click('the Markdown Block button', buttonByText('Markdown Block'))
await sleep(1500)
await click('the markdown block, to open its source', `document.querySelector('.pdoc-node-markdown-block .pdoc-markdown-rendered')`, { inPage: true })
await sleep(800)
const source = await evaluate(`(() => {
  const el = document.querySelector('.pdoc-node-markdown-block textarea')
  if (!el || !el.offsetParent) return null
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.right - 8), y: Math.round(r.top + 10) }
})()`)
if (!source) throw new Error('the markdown source did not open')
await clickAt(source.x, source.y)
await sleep(400)
// The source goes in the way a textarea receives typing; ADR 0012, amendment 4.
await call('Input.insertText', { text: ['', '', `Sebaris $${BAD}$ di sini.`, '', `$$${BAD}$$`].join('\n') }, sessionId)
await sleep(600)
await click('the first line, to leave the block', paragraphByText(LINES[0]), { inPage: true })
await sleep(2000)
checkBad('markdown inline', await drawn('.pdoc-node-markdown-block', 'inline-math', BAD))
checkBad('markdown display', await drawn('.pdoc-node-markdown-block', 'block-math', BAD))
// Scrolled to, not clicked: a click would open the source in place of what was drawn.
await spotOf(`document.querySelector('.pdoc-node-markdown-block .pdoc-markdown-rendered')`, { inPage: true })
await shoot('math-invalid-latex-markdown.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: nothing was thrown')
check('nothing was thrown during the whole test', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))
console.log(`\n  for the record, the bad inline formula's box: colour ${badInline.boxColor}, border ${badInline.boxBorder}, classes "${badInline.classes}"`)
console.log(`  and the bad block formula's box: colour ${badBlock.boxColor}, border ${badBlock.boxBorder}, classes "${badBlock.classes}"`)

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- bad LaTeX is drawn by KaTeX as its error, and good LaTeX as a formula.')
await finish(0)
