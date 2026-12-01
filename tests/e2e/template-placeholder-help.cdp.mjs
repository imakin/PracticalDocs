/**
 * The help beside a numbering template names the placeholders the writer types.
 *
 * Two help texts describe a template in its own words - the Edit Profile dialog's Placement Template,
 * "{number} is this profile's own count. {h1} to {h6} are the enclosing heading numbers ...", and the
 * list's Numbering Template, "{number} is this level's own number, {parent} is the marker of the level
 * above ...". vue-i18n reads braces in a message as its own placeholders, and neither call passed a
 * value for them, so every one came out empty: the writer read " is this profile's own count.  to  are
 * the enclosing heading numbers", with nothing to type.
 *
 * The test opens both dialogs the way a writer does - the profile strip's arrow, Profiles, the edit
 * button of a profile; an ordered list typed with "1. ", its marker, Numbering Template - and reads the
 * help as it is drawn. Nothing is changed: each dialog is cancelled. Nothing is saved anywhere: the
 * Server API URLs are pointed at an address under `.invalid` while it runs, and the whole of
 * localStorage is read first and put back at the end, frozen so the closing page cannot write over the
 * restore.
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
const NOWHERE = 'http://template-placeholder-help.invalid/api/documents/save'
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
const ws = new WebSocket(webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 })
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

// A new tab in the front of the window. A background tab draws no frames, so the ribbon's popups
// never finish opening; the writer's own tabs are left as they are.
const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
// The viewport first, before anything is measured: a control the window is too narrow to show is
// one no dispatched click can reach.
await call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId)
await call('Runtime.enable', {}, sessionId)
await call('Page.enable', {}, sessionId)
await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
const pageErrors = []
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.sessionId !== sessionId) return
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    pageErrors.push(d.exception?.description || d.text || 'exception')
  } else if (msg.method === 'Page.javascriptDialogOpening') {
    // A reload asks whether to leave a page with changes; the answer is yes.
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

// Every call on the way out gives up after a few seconds, and a tab that does not answer is closed
// over HTTP instead, so no exit path leaves a tab of this test behind.
const within = (promise, ms) =>
  Promise.race([promise, sleep(ms).then(() => { throw new Error(`no answer in ${ms}ms`) })])
let restoreStorage = null
let finishing = false
const closeTab = async (id) => {
  const closed = await within(call('Target.closeTarget', { targetId: id }), 5000).then(() => true, () => false)
  if (!closed) await request('PUT', `${CDP}/json/close/${id}`).catch(() => {})
}
const finish = async (code) => {
  if (finishing) return
  finishing = true
  if (restoreStorage) {
    await within(restoreStorage(), 5000).catch((e) => {
      console.error(`WARNING: localStorage could not be put back: ${e.message}`)
    })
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
const bail = async (e) => {
  console.error('\nRESULT: FAILED -- unexpected error')
  console.error(e?.stack || String(e))
  await within(shoot('template-placeholder-help-failure.png'), 5000).catch(() => {})
  await finish(1)
}
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)
process.on('SIGINT', () => finish(130))
process.on('SIGTERM', () => finish(143))
ws.on('close', async (code, reason) => {
  if (finishing) return
  finishing = true
  console.error(`\nRESULT: FAILED -- the browser connection closed (${code} ${String(reason)})`)
  await request('PUT', `${CDP}/json/close/${targetId}`).catch(() => {})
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
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
  localStorage.setItem('practicaldocs:server-url-2', ${JSON.stringify(NOWHERE.replace('page-number', 'second.page-number'))})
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
const key = async (name, keyCode, code = name) => {
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, sessionId)
}
const typeChar = async (char) => {
  await call('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char }, sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char }, sessionId)
}

// Where to click an element, and whether a click there lands on it. Blocks in the page are brought
// on screen first, as a writer scrolls to what they click.
const spotOf = async (expression, { inPage = false } = {}) => {
  if (inPage) {
    await evaluate(`(() => { const el = ${expression}; if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' }); return true })()`)
    await sleep(300)
  }
  return evaluate(`(() => {
    const el = ${expression}
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return { hidden: true }
    const x = Math.round(r.left + Math.min(r.width / 2, 40)), y = Math.round(r.top + r.height / 2)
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
const paragraphByText = (text) =>
  `[...document.querySelectorAll('.ProseMirror p')]` +
  `.find((el) => (el.textContent || '').trim() === ${JSON.stringify(text)})`
// The drawn text of the first visible element a selector finds, with its runs of white space shown as
// they are, so a placeholder that came out empty leaves its double space behind for the check to see.
const drawnText = (selector) => evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent)
  return el ? el.textContent : null
})()`)
const checkHelp = (where, text, tokens) => {
  check(`${where}: the help is on screen`, typeof text === 'string' && text.trim().length > 0, JSON.stringify(text))
  if (typeof text !== 'string') return
  for (const token of tokens) {
    check(`${where}: the help names ${token}`, text.includes(token), JSON.stringify(text))
  }
  // A placeholder that came out empty leaves two spaces where a word was.
  check(`${where}: no placeholder left a gap`, !/ {2,}/.test(text.trim()), JSON.stringify(text))
}
// The close mark of the dialog on top: the one a click at its own centre actually reaches.
const topCloseMark =
  `[...document.querySelectorAll('[class*="dialog__close"]')].filter((el) => el.offsetParent).find((el) => {` +
  `const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);` +
  `return at === el || el.contains(at) })`

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: the Edit Profile dialog explains its Placement Template')
const empty = await evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').trim()`)
check('the document starts empty', empty === '', JSON.stringify(empty.slice(0, 40)))
await click('the Home tab of the ribbon', ribbonTab('home'))
await sleep(600)
await click('the arrow of the profile strip', `document.querySelector('.pdoc-toolbar-headding .arrow')`)
await sleep(800)
await click('Profiles', `[...document.querySelectorAll('.profile-action-bar')].find((el) => el.offsetParent)`)
await sleep(1200)
await click('the edit button of the first profile',
  `[...document.querySelectorAll('.pdoc-profiles-manager .profile-card')].find((el) => el.offsetParent)?.querySelector('.profile-actions button:last-of-type')`)
await sleep(1200)
const editHeader = await evaluate(`[...document.querySelectorAll('[class*="dialog__header"]')].filter((e) => e.offsetParent).map((e) => e.textContent.trim()).pop() || null`)
check('the Edit Profile dialog is open', /Edit Profile/.test(editHeader || ''), JSON.stringify(editHeader))
const profileHelp = await drawnText('.pdoc-profile-template-help')
checkHelp('Placement Template', profileHelp, ['{number}', '{h1}', '{h6}'])
await shoot('template-placeholder-help-profile.png')
// Closed by their close marks, which is cancelling: the Save button is below the fold of a long form.
await click('the close mark of the Edit Profile dialog', topCloseMark)
await sleep(900)
await click('the close mark of the Profiles dialog', topCloseMark)
await sleep(900)

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: the list Numbering Template dialog explains its template')
await click('the page', `document.querySelector('.ProseMirror')`, { inPage: true })
await sleep(300)
// "1. " is the input rule a writer types to start an ordered list.
for (const char of '1. ') await typeChar(char)
await sleep(300)
await call('Input.insertText', { text: 'Butir pertama' }, sessionId)
await sleep(800)
const listed = await evaluate(`document.querySelectorAll('.ProseMirror ol .pdoc-list-item-marker').length`)
check('an ordered list was typed', listed === 1, `${listed} markers`)
await click('the marker of the first item', `document.querySelector('.ProseMirror .pdoc-list-item-marker')`)
await sleep(900)
await click('Numbering Template',
  `[...document.querySelectorAll('.pdoc-list-item-menu-item')].find((el) => el.offsetParent && (el.textContent || '').trim() === 'Numbering Template')`)
await sleep(1200)
const listHelp = await drawnText('.pdoc-list-item-template-hint')
checkHelp('Numbering Template', listHelp, ['{number}', '{parent}'])
await shoot('template-placeholder-help-list.png')
await click('the close mark of the Numbering Template dialog', topCloseMark)
await sleep(600)

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: nothing was thrown')
check('nothing was thrown during the whole test', pageErrors.length === 0, JSON.stringify(pageErrors).slice(0, 400))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- both template helps name the placeholders the writer types.')
await finish(0)
