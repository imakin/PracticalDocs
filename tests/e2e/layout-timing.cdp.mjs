/**
 * The status bar says the page is being laid out, and how long it took.
 *
 * The engine holds the main thread for a whole solve - measured at 1764 ms on a 44 sheet thesis - so
 * the writer had no way of telling a slow document from a stuck one. The bar says so now, and the
 * saying has to begin when the solve is **scheduled** rather than when it starts: a message raised at
 * the top of a solve cannot be painted until that solve has finished, which is exactly too late.
 *
 * The typing is real typing. Only the fixture is set up in code.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const version = await fetch(`${CDP}/json/version`).catch(() => null)
if (!version?.ok) {
  console.error(`FAIL: no CDP endpoint at ${CDP}.`)
  process.exit(1)
}
const { webSocketDebuggerUrl } = await version.json()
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

const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
await call('Runtime.enable', {}, sessionId)
await call('Page.enable', {}, sessionId)

const PERSISTED_KEYS = [
  'practicaldocs:default:document',
  'practicaldocs:profiles',
  'practicaldocs:server-url',
  'practicaldocs:server-url-2',
]
let persistedBefore = null
const evaluate = async (expression) => {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails))
  }
  return r.result.value
}
const finish = async (code) => {
  if (persistedBefore) {
    await evaluate(`(() => {
      const frozen = ${JSON.stringify(PERSISTED_KEYS)}
      const si = localStorage.setItem.bind(localStorage), ri = localStorage.removeItem.bind(localStorage)
      localStorage.setItem = (k, v) => { if (!frozen.includes(k)) si(k, v) }
      localStorage.removeItem = (k) => { if (!frozen.includes(k)) ri(k) }
      const saved = ${JSON.stringify(persistedBefore)}
      for (const [k, v] of Object.entries(saved)) { if (v === null) ri(k); else si(k, v) }
      return true
    })()`).catch(() => {})
  }
  await call('Target.closeTarget', { targetId }).catch(() => {})
  ws.close()
  process.exit(code)
}
let bailing = false
process.on('uncaughtException', async (e) => { if (bailing) return; bailing = true; console.error('\nRESULT: FAILED -- unexpected error'); console.error(e?.stack || String(e)); await finish(1) })
process.on('unhandledRejection', async (e) => { if (bailing) return; bailing = true; console.error('\nRESULT: FAILED -- unexpected error'); console.error(e?.stack || String(e)); await finish(1) })
// Ctrl+C, and the kill `timeout` sends, close the tab and put the keys back like any other ending.
process.on('SIGINT', () => finish(130))
process.on('SIGTERM', () => finish(143))

for (let i = 0; i < 150; i += 1) {
  if (await evaluate(`!!document.querySelector('.ProseMirror')`)) break
  await sleep(200)
}
await sleep(2000)
const wired = await evaluate(`(() => {
  let el = document.querySelector('.ProseMirror')
  while (el && !el.__vueParentComponent) el = el.parentElement
  if (!el) return 'NO_VUE_COMPONENT'
  let inst = el.__vueParentComponent
  while (inst) {
    const p = inst.provides || {}
    if (p.editor?.value?.state) { window.__ed = p.editor.value; window.__p = p; break }
    inst = inst.parent
  }
  return window.__ed ? 'OK' : 'NO_EDITOR'
})()`)
assert.equal(wired, 'OK', `could not reach the editor internals: ${wired}`)
persistedBefore = await evaluate(`(() => {
  const o = {}; for (const k of ${JSON.stringify(PERSISTED_KEYS)}) o[k] = localStorage.getItem(k); return o
})()`)
// No real server can be reached while this runs: the first Server API URL points at a name under
// `.invalid`, which never resolves, and the second is removed. Both are put back at the end.
await evaluate(`(() => {
  localStorage.setItem('practicaldocs:server-url', 'http://layout-timing.invalid/api/documents/save')
  localStorage.removeItem('practicaldocs:server-url-2')
  return true
})()`)

const failures = []
const check = (label, condition, detail) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!condition) failures.push(label)
}
const readTiming = () => evaluate(`(() => {
  const el = document.querySelector('.pdoc-layout-timing')
  if (!el) return null
  return { text: el.textContent.trim(), working: el.classList.contains('working') }
})()`)

// Long enough that a solve takes a moment, so the working state is not gone before it can be seen.
await evaluate(`(async () => {
  const content = []
  for (let i = 0; i < 120; i += 1) {
    content.push({ type: 'paragraph', content: [{ type: 'text', text: (i + 1) + '. Kalimat yang cukup panjang untuk membungkus lebih dari satu baris di halaman ini.' }] })
  }
  window.__ed.commands.setContent({ type: 'doc', content })
  await new Promise((r) => setTimeout(r, 6000))
  return true
})()`)

console.log('\nCase A: once the page has settled, the bar carries the measurement')
const settled = await readTiming()
check('the bar shows a layout timing', Boolean(settled), JSON.stringify(settled))
check('it is not still working', settled && !settled.working, JSON.stringify(settled?.text))
check(
  'and it reads as a number of milliseconds',
  settled && /^Layout\s+\d+\s+ms$/.test(settled.text),
  JSON.stringify(settled?.text),
)
const firstMs = Number.parseInt(String(settled.text).replace(/[^0-9]/g, ''), 10)
check('the measurement is a real one', firstMs > 0, `${firstMs} ms`)

console.log('\nCase B: typing sets it working again, and it is visible while the writer waits')
// Click into the document and type, the way a writer does.
const at = await evaluate(`(() => {
  const p = document.querySelector('.ProseMirror p')
  const box = p.getBoundingClientRect()
  return { x: Math.round(box.right - 4), y: Math.round(box.top + box.height / 2) }
})()`)
for (const type of ['mousePressed', 'mouseReleased']) {
  await call('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 }, sessionId)
}
await sleep(300)

let seen = { inPage: null, painted: null }
// The bar is watched from inside the page, by every change made to it. Polling it from here every 50 ms
// used to be enough only because every edit bought two solves with a full wait between them, so the
// bar said it was working for over two seconds; one solve per edit on this short document is a few
// tens of milliseconds, announced one painted frame before it starts, and a poll can fall either side.
//
// Being in the page is not enough: a bar set working at the top of a solve and back when it ends is in
// the page for the whole solve and on the screen for none of it, which is the fault this test is for.
// A frame callback runs just before its frame is painted, so a bar still working there is one the
// writer sees.
await evaluate(`(() => {
  window.__layoutTimingSeen = { inPage: null, painted: null }
  const working = () => {
    const el = document.querySelector('.pdoc-layout-timing')
    return el && el.classList.contains('working') ? el.textContent.trim() : null
  }
  const look = () => {
    const text = working()
    if (text === null) return
    const seen = window.__layoutTimingSeen
    if (seen.inPage === null) seen.inPage = text
    requestAnimationFrame(() => {
      const still = working()
      if (still !== null && seen.painted === null) seen.painted = still
    })
  }
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] })
  return true
})()`)
const typing = (async () => {
  for (const text of ['h', 'a', 'l', 'o']) {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', text }, sessionId)
    await call('Input.dispatchKeyEvent', { type: 'keyUp' }, sessionId)
    await sleep(120)
  }
})()
// Wait while the typing and the solve go on, and until the bar has settled again, so that a bar
// working only between two frames has had its chance to be painted and has not been.
for (let tick = 0; tick < 120; tick += 1) {
  seen = JSON.parse(await evaluate('JSON.stringify(window.__layoutTimingSeen)'))
  if (seen.painted !== null) break
  const now = await readTiming()
  if (seen.inPage !== null && now && !now.working) break
  await sleep(50)
}
await typing
// Read once more: a frame may have been painted with it between the two reads above.
seen = JSON.parse(await evaluate('JSON.stringify(window.__layoutTimingSeen)'))
check(
  'the bar says it is laying out while the writer waits, in a painted frame',
  seen.painted !== null,
  seen.painted !== null
    ? JSON.stringify(seen.painted)
    : seen.inPage !== null
      ? `${JSON.stringify(seen.inPage)} was in the page, but no frame was painted with it`
      : 'never seen working',
)

console.log('\nCase C: and it settles back to a measurement')
let after = null
for (let tick = 0; tick < 60; tick += 1) {
  after = await readTiming()
  if (after && !after.working) break
  await sleep(250)
}
check(
  'the working state gives way to a measurement',
  after && !after.working && /^Layout\s+\d+\s+ms$/.test(after.text),
  JSON.stringify(after?.text),
)

const shot = await call('Page.captureScreenshot', { format: 'png' }, sessionId)
await mkdir(SHOTS, { recursive: true })
await writeFile(path.join(SHOTS, 'layout-timing.png'), Buffer.from(shot.data, 'base64'))
console.log('\nscreenshot written to tests/screenshots/layout-timing.png')

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- the bar says the page is being laid out, and how long it took.')
await finish(0)
