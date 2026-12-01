/**
 * The three case buttons in the selection bar.
 *
 * Press one, the selected text changes case. Nothing else about it changes: bold, links, colours and
 * fonts stay exactly where they were, which is why the text is replaced run by run rather than
 * wholesale.
 *
 * Capitalize puts the first letter of each word up, and a word does not start in the middle of one:
 * not after an apostrophe inside it ("don't" is "Don't", not "Don'T"), not after a digit ("3rd" is
 * "3rd", not "3Rd"), and not where bold starts or stops inside it ("ja**kar**ta" is "Jakarta", not
 * "JaKarTa"). A hyphen and a quote still start one, as before: "Trade-Off", "'Kutip'".
 *
 * Driven by the mouse and the keyboard: the fixture is typed, Ctrl+B makes the bold runs, Ctrl+A
 * selects, and the buttons are clicked where they are drawn. Nothing here calls an editor command or
 * sets content. The checks read what is drawn: the text of each paragraph and the bold runs in it.
 *
 * Its own fixture: what it types into a fresh document. It never opens a stored document. Nothing is
 * saved anywhere: autosave fires five minutes after a change, far longer than this test runs, and
 * both Server API URLs point at an address nobody listens on while it runs in case it does not. The
 * localStorage keys the test touches are frozen and put back at the end.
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
// Nothing listens on the discard port; a save that fires anyway fails instead of landing somewhere.
const NOWHERE = 'http://127.0.0.1:9/api/documents/save'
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
const ws = new WebSocket(webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 })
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

const WIDTH = 1600
const HEIGHT = 1000
// In front: a tab opened in the background of a headless browser may draw no frame at all.
const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
await call('Runtime.enable', {}, sessionId)
await call('Page.enable', {}, sessionId)
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
await call('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false }, sessionId)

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
  }
})

const PERSISTED_KEYS = [
  'practicaldocs:default:document',
  'practicaldocs:profiles',
  'practicaldocs:server-url',
  'practicaldocs:server-url-2',
]
let persistedBefore = null
// Every key, to warn about one this test changed without putting it back.
let everythingBefore = null
// Reading only: what is drawn, and localStorage. Nothing the page does is done from here.
const evaluate = async (expression) => {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails))
  }
  return r.result.value
}
// A picture is evidence, not a check, so one that does not come is reported and the run goes on.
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
  await shoot('text-case-failure.png').catch(() => {})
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
// A fresh start, and no server a stray autosave could reach.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:default:document')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
  localStorage.setItem('practicaldocs:server-url-2', ${JSON.stringify(NOWHERE)})
  return true
})()`)
await call('Page.reload', {}, sessionId)
await waitForEditor()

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
// Ctrl plus a letter. The editor's own keymap answers the key; the browser command named with it is
// what the browser would run for that shortcut if nothing did.
const ctrl = async (letter, command) => {
  const code = `Key${letter.toUpperCase()}`
  const keyCode = letter.toUpperCase().charCodeAt(0)
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: letter, code, windowsVirtualKeyCode: keyCode, modifiers: 2, ...(command ? { commands: [command] } : {}) }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: letter, code, windowsVirtualKeyCode: keyCode, modifiers: 2 }, sessionId)
  await sleep(150)
}
const shiftEnter = async () => {
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: 8 }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: 8 }, sessionId)
  await sleep(80)
}
const type = async (text) => {
  await call('Input.insertText', { text }, sessionId)
  await sleep(80)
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
// The selection bar fades in, and a click that lands before it has finished does nothing: wait
// until the control is fully drawn.
const shown = async (expression) => {
  for (let i = 0; i < 50; i += 1) {
    if (await evaluate(`!!(${expression})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)) return true
    await sleep(200)
  }
  return false
}

const failures = []
const check = (label, condition, detail) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!condition) failures.push(label)
}

const BAR = `document.querySelector('.pdoc-editor-bubble-menu')`
const barButton = (label) =>
  `[...(${BAR}?.querySelectorAll('button, .pdoc-menu-button') || [])]` +
  `.find((b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === ${JSON.stringify(label)})`
const press = async (label) => {
  if (!(await shown(barButton(label)))) throw new Error(`the selection bar shows no ${label} button`)
  await click(`the ${label} button`, barButton(label))
  await sleep(600)
}
// What is drawn: each paragraph's text, a line break in it as a newline, and the bold runs in it.
const paragraphs = () => evaluate(`[...document.querySelectorAll('.ProseMirror p')].map((p) => {
  const copy = p.cloneNode(true)
  copy.querySelectorAll('br:not(.ProseMirror-trailingBreak)').forEach((br) => br.replaceWith('\\n'))
  return { text: copy.textContent, bold: [...p.querySelectorAll('strong, b')].map((b) => b.textContent) }
})`)
// Typing may turn a straight quote into a curly one (the editor's typography rules). Which of the
// two a quote is drawn as is not what these checks are about, so both sides are compared with
// straight quotes.
const straight = (text) => String(text ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')

// ---------------------------------------------------------------------------------------------
console.log('\nThe three buttons are in the selection bar')

const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
await click('the first paragraph', `document.querySelector('.ProseMirror p')`)
// One bold word, so a lost mark shows up as plainly as a wrong letter.
await type('evaluating ')
await ctrl('b')
await type('cnn')
await ctrl('b')
await type(' model trade-off (edge)')
await sleep(400)
await ctrl('a', 'selectAll')
await shown(barButton('Capitalize'))
const labels = await evaluate(`[...(${BAR}?.querySelectorAll('button, .pdoc-menu-button') || [])]
  .map((b) => (b.textContent || '').replace(/\\s+/g, ' ').trim())`)
for (const label of ['UPPERCASE', 'lowercase', 'Capitalize']) {
  check(`the bar offers ${label}`, labels.includes(label), JSON.stringify(labels))
}

console.log('\nPressing one changes the case of the selection, and nothing else')
for (const [label, expected] of [
  ['UPPERCASE', 'EVALUATING CNN MODEL TRADE-OFF (EDGE)'],
  ['lowercase', 'evaluating cnn model trade-off (edge)'],
  ['Capitalize', 'Evaluating Cnn Model Trade-Off (Edge)'],
]) {
  // The selection stays on the text after each press, so the next button works on the same text.
  await press(label)
  const [first] = await paragraphs()
  check(`${label} gives the expected text`, first?.text === expected, `${JSON.stringify(first?.text)} vs ${JSON.stringify(expected)}`)
  check(`${label} leaves the bold word bold`, first?.bold.length === 1 && first.bold[0].toLowerCase() === 'cnn',
    `bold runs: ${JSON.stringify(first?.bold)}`)
}

// ---------------------------------------------------------------------------------------------
console.log('\nCapitalize starts a word only where a word starts')

// Typed over everything, one line a paragraph. `**` marks a bold run, made with Ctrl+B.
const LINES = [
  // An apostrophe inside a word does not start one, straight or curly.
  { typed: "don't stop, won\u2019t stop, it's the 3rd time", expected: "Don't Stop, Won't Stop, It's The 3rd Time" },
  // Indonesian words written with an apostrophe, and letters after a digit.
  { typed: "jum'at ke-2, abad ke-21, qur'an, 21st century", expected: "Jum'at Ke-2, Abad Ke-21, Qur'an, 21st Century" },
  // Bold starting and stopping inside a word does not start one.
  { typed: 'ja**kar**ta pagi, **dok**umen', expected: 'Jakarta Pagi, Dokumen', bold: ['kar', 'Dok'] },
  // Unchanged: a hyphen starts a word, as "Trade-Off" always has.
  { typed: 'di-PHK, anak-anak, di rumah', expected: 'Di-Phk, Anak-Anak, Di Rumah' },
  // Unchanged: a quote before a word is not inside it.
  { typed: `'kutip' "dua" rock 'n' roll`, expected: `'Kutip' "Dua" Rock 'N' Roll` },
  // Unchanged: a word after a line break (Shift+Enter, written here as a newline) starts afresh.
  { typed: 'baris satu\nbaris dua', expected: 'Baris Satu\nBaris Dua' },
]
await ctrl('a', 'selectAll')
for (const [i, line] of LINES.entries()) {
  if (i > 0) await key('Enter', 13)
  // Bold toggled at each `**`: on, then off. A newline is Shift+Enter, a line break in the paragraph.
  for (const [j, piece] of line.typed.split('**').entries()) {
    if (j > 0) await ctrl('b')
    for (const [k, part] of piece.split('\n').entries()) {
      if (k > 0) await shiftEnter()
      if (part) await type(part)
    }
  }
}
await sleep(600)
const typed = await paragraphs()
check('the lines were typed as written', typed.length === LINES.length &&
  LINES.every((line, i) => straight(typed[i].text) === straight(line.typed.replaceAll('**', ''))),
  JSON.stringify(typed.map((p) => p.text)))

await ctrl('a', 'selectAll')
await press('Capitalize')
const capitalized = await paragraphs()
for (const [i, line] of LINES.entries()) {
  const drawn = capitalized[i]
  check(`${JSON.stringify(line.typed.replaceAll('**', ''))} becomes ${JSON.stringify(line.expected)}`, straight(drawn?.text) === line.expected,
    JSON.stringify(drawn?.text))
  if (line.bold) {
    check(`  and its bold runs are still ${JSON.stringify(line.bold)}`, JSON.stringify(drawn?.bold) === JSON.stringify(line.bold),
      JSON.stringify(drawn?.bold))
  }
}
await shoot('text-case-capitalize.png')

console.log('\nPressing Capitalize again changes nothing')
await press('Capitalize')
const again = await paragraphs()
check('the text is the same after a second press', JSON.stringify(again.map((p) => p.text)) === JSON.stringify(capitalized.map((p) => p.text)),
  JSON.stringify(again.map((p) => p.text)))

// ---------------------------------------------------------------------------------------------
console.log('\nWith nothing selected there is nothing to press')
// A click in the text leaves only a caret, and the selection bar goes away with the selection.
await click('the last paragraph', `[...document.querySelectorAll('.ProseMirror p')].pop()`)
await sleep(800)
const offered = await evaluate(`!!(${barButton('Capitalize')})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)
check('the Capitalize button is not offered', !offered, String(offered))
const untouched = await paragraphs()
check('the document is untouched', JSON.stringify(untouched.map((p) => p.text)) === JSON.stringify(again.map((p) => p.text)),
  JSON.stringify(untouched.map((p) => p.text)))

check('the page threw no error', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- the case buttons change case, start a word only where one starts, and leave marks alone.')
await finish(0)
