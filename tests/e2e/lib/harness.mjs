/**
 * What every browser test needs, written once.
 *
 * Each test used to carry its own copy of this, and each copy had its own gap: one closed its tab on
 * a throw but not on Ctrl+C, one pinned the Server API URL but not the second one, one put back two
 * localStorage keys and not the five its own saves wrote, one resized the writer's window. The rules
 * the writer set are all here, so a test that uses this module keeps them without thinking about it:
 *
 * - Endpoints come from `CDP_URL` and `EDITOR_URL` and nowhere else (adr/0006). There is no fallback.
 * - The test opens its own tab, in the foreground: a background tab in a headless browser draws no
 *   frames, so transitions stall and clicks land on the wrong layer. The viewport is pinned before
 *   anything else happens in that tab, so the verdict does not depend on how wide a window was left.
 * - The whole of localStorage is read before the test changes anything, and put back at the end.
 *   It is put back only after every editor tab of the test is closed, from a page of the same origin
 *   that does not run the editor, so no running editor can write over the restore; then it is read
 *   back and compared, and a difference fails the run.
 * - While the test runs, the first Server API URL points at `<name>.invalid`, which never resolves
 *   (RFC 2606), or at the test's own throwaway server when it names one, and the second is removed:
 *   an autosave or a save cannot reach any server the writer uses. The
 *   toolbar mode, the locale, the layout, Markdown mode and spell check are pinned to the editor's
 *   own defaults, so a test's expectations do not depend on what the browser happened to hold. With `defaultProfiles` the
 *   stored profiles are removed for the run, so the editor starts from its built-in ones.
 * - Every tab the test opens is closed on every way out: the end, a failed check, a throw, an
 *   unhandled rejection, Ctrl+C, a kill from `timeout`, and a connection that drops. Every call to the
 *   browser has a time limit, so a page that stops answering cannot keep the run, and its tabs, alive.
 * - The browser's page tabs are counted before and after; a count that does not come back fails the run.
 *
 * Usage:
 *
 *   import { openEditor } from './lib/harness.mjs'
 *   const t = await openEditor({ name: 'my-test' })
 *   await t.click('the Insert tab', t.byText('.pdoc-ribbon-tabs-item', 'Insert'))
 *   t.check('something is drawn', await t.evaluate(`!!document.querySelector('...')`))
 *   await t.done('what the test proves')
 *
 * The names a test can use are documented where they are defined below.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import WebSocket from 'ws'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const SHOTS = path.join(__dirname, '..', '..', 'screenshots')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** A required environment variable, or the run stops here naming it (adr/0006). */
export const required = (name) => {
  const value = process.env[name]
  if (!value) {
    console.error(`FAIL: ${name} is not set. Runtime endpoints are per-session configuration (adr/0006).`)
    process.exit(1)
  }
  return value
}

// `node:http` rather than `fetch`: fetch keeps its sockets alive, and `process.exit` over a handle that
// is still closing made a passing run exit 127 (journal 2026-09-12).
export const request = (method, url, body) =>
  new Promise((resolve, reject) => {
    const req = http.request(url, { method, agent: false, timeout: 15000 }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }))
    })
    req.on('timeout', () => req.destroy(new Error(`${method} ${url}: no answer within 15 s`)))
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })

const CALL_TIMEOUT = 60000
const PAGE_KEYS = {
  toolbar: 'practicaldocs:default:toolbar',
  locale: 'practicaldocs:locale',
  layout: 'practicaldocs:default:layout',
  // The Markdown switch, kept per browser (src/utils/markdown-mode.js).
  markdown: 'practicaldocs:default:markdown',
  // The status bar's spell check switch, kept per browser (src/utils/spellcheck-mode.js).
  spellcheck: 'practicaldocs:default:spellcheck',
}
// The editor's own defaults (`src/options/config/index.js`, `src/composables/state.js`).
const DEFAULT_UI = {
  [PAGE_KEYS.toolbar]: JSON.stringify({ mode: 'ribbon', show: true }),
  [PAGE_KEYS.locale]: 'en-US',
  [PAGE_KEYS.layout]: 'page',
}
const READ_ALL = `(() => { const o = {}; for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) } return o })()`
const same = (a, b) => {
  const keys = [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])]
  return keys.filter((k) => a?.[k] !== b?.[k])
}

/**
 * Opens the editor in a tab of its own and returns the test's handle on it.
 *
 * - `name`: the test's name, used for the `.invalid` address and the screenshot names.
 * - `width`, `height`: the pinned viewport, 1600x1000 unless said otherwise.
 * - `defaultProfiles`: remove the stored profiles for the run, so the built-in ones apply.
 * - `ignoreErrors`: console errors that start with one of these strings are not page errors, for
 *   errors the test causes on purpose (the Open dialog cannot list documents from `.invalid`).
 * - `serverUrl`: the first Server API URL for the run, for a test that saves and opens for real. It
 *   must be the test's own throwaway server (the private stack's `STORAGE_URL`), never one the writer
 *   uses. Without it the address is under `.invalid`, and nothing a test does can reach a server.
 * - `markdownMode`: Markdown mode for the run, pinned before the editor loads like the Server API URLs
 *   and put back with the rest of localStorage. On unless said otherwise, the editor's own default, so
 *   a test that types shorthand does not depend on the writer having left it on in this browser;
 *   `false` runs the test with the mode off.
 * - `spellcheck`: the status bar's spell check switch for the run, pinned and put back the same way;
 *   on unless said otherwise, the editor's own default.
 */
export async function openEditor({
  name,
  width = 1600,
  height = 1000,
  defaultProfiles = false,
  ignoreErrors = ['Failed to list server documents'],
  serverUrl = null,
  markdownMode = true,
  spellcheck = true,
} = {}) {
  if (!name) throw new Error('openEditor needs the test name')
  const CDP = required('CDP_URL').replace(/\/$/, '')
  const EDITOR_URL = required('EDITOR_URL')
  const ORIGIN = new URL(EDITOR_URL).origin
  // A page of the editor's own origin that does not run the editor: localStorage can be read and
  // written there without the editor writing its defaults or reacting.
  const QUIET_PAGE = `${ORIGIN}/__pdoc_test_harness__`
  const NOWHERE = `http://${name}.invalid/api/documents/save`
  const SERVER_URL = serverUrl || NOWHERE

  const countTabs = async () => {
    const list = await request('GET', `${CDP}/json/list`).catch(() => null)
    return list?.status === 200 ? JSON.parse(list.body).filter((t) => t.type === 'page').length : null
  }
  const version = await request('GET', `${CDP}/json/version`).catch(() => null)
  if (version?.status !== 200) {
    console.error(`FAIL: no CDP endpoint at ${CDP}.`)
    process.exit(1)
  }
  // Counted once two reads agree: a tab closed just before this run (by the runner, or by the test
  // before) can still be listed for a moment, and counting it here would fail this run at its end.
  let tabsBefore = await countTabs()
  for (let i = 0; i < 10; i += 1) {
    await sleep(150)
    const again = await countTabs()
    if (again === tabsBefore) break
    tabsBefore = again
  }

  // The connection, with a time limit on every call. Re-opened at the end if it dropped, so the tabs
  // can still be closed and the storage put back.
  let ws = null
  let nextId = 0
  const pending = new Map()
  const listeners = new Set()
  const connect = async () => {
    const { webSocketDebuggerUrl } = JSON.parse((await request('GET', `${CDP}/json/version`)).body)
    const socket = new WebSocket(webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 })
    await new Promise((res, rej) => { socket.once('open', res); socket.once('error', rej) })
    socket.on('message', (raw) => {
      const msg = JSON.parse(String(raw))
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
        return
      }
      for (const listener of listeners) listener(msg)
    })
    return socket
  }
  ws = await connect()
  const call = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error(`${method}: the connection to the browser is closed`))
        return
      }
      nextId += 1
      const id = nextId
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

  // Every tab this run opens, so every one of them is closed on the way out.
  const tabs = new Set()
  const closeTab = async (targetId) => {
    tabs.delete(targetId)
    await call('Target.closeTarget', { targetId })
      .catch(() => request('PUT', `${CDP}/json/close/${targetId}`))
      .catch(() => {})
  }

  const pageErrors = []
  // A tab in the foreground, its viewport pinned before anything else happens in it.
  const openTab = async (url, { size = { width, height }, editor = false } = {}) => {
    const { targetId } = await call('Target.createTarget', { url, background: false })
    tabs.add(targetId)
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
    await call('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false }, sessionId)
    await call('Runtime.enable', {}, sessionId)
    await call('Page.enable', {}, sessionId)
    await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {})
    listeners.add((msg) => {
      if (msg.sessionId !== sessionId) return
      if (msg.method === 'Page.javascriptDialogOpening') {
        // A reload asks whether to leave a page with changes; the answer is yes.
        call('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {})
      } else if (editor && msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails
        pageErrors.push(d.exception?.description || d.text || 'exception')
      } else if (editor && msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
        if (!ignoreErrors.some((prefix) => text.startsWith(prefix))) pageErrors.push(text)
      }
    })
    const evaluate = async (expression) => {
      const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails))
      }
      return r.result.value
    }
    // A new tab starts on about:blank, where localStorage throws; wait until it is on the page asked for.
    const want = new URL(url).origin
    for (let i = 0; i < 100; i += 1) {
      const at = await evaluate(`location.origin + ' ' + document.readyState`).catch(() => '')
      if (at === `${want} complete` || (editor && at.startsWith(want))) break
      await sleep(100)
    }
    return { targetId, sessionId, evaluate, close: () => closeTab(targetId) }
  }

  // localStorage as it was before the test. Read before anything is pinned, and put back only if read.
  let storedBefore = null

  const failures = []
  // A test's own clean-up (a document it stored on its server, say), run first on every way out.
  const exits = []
  let finishing = false
  // The way out, whichever way the run ends. Idempotent, and every step has its own time limit.
  const finish = async (code) => {
    if (finishing) return
    finishing = true
    for (const fn of exits) {
      const ran = await Promise.race([
        Promise.resolve().then(fn).then(() => true, (e) => { console.error(`FAIL: a clean-up step threw: ${e?.message || e}`); return false }),
        sleep(20000).then(() => { console.error('FAIL: a clean-up step did not end within 20 s'); return false }),
      ])
      if (!ran && code === 0) code = 1
    }
    if (!ws || ws.readyState !== WebSocket.OPEN) ws = await connect().catch(() => null)
    for (const id of [...tabs]) await closeTab(id)
    // Put back with no editor of this test still running.
    let restored = storedBefore === null
    if (ws && storedBefore !== null) {
      try {
        const page = await openTab(QUIET_PAGE)
        await page.evaluate(`(() => {
          Storage.prototype.clear.call(localStorage)
          for (const [k, v] of Object.entries(${JSON.stringify(storedBefore)})) Storage.prototype.setItem.call(localStorage, k, v)
          return true
        })()`)
        const after = await page.evaluate(READ_ALL)
        const differ = same(storedBefore, after)
        await page.close()
        if (differ.length) console.error(`FAIL: localStorage differs after the restore in: ${differ.join(', ')}`)
        else restored = true
      } catch (e) {
        console.error(`FAIL: localStorage could not be put back: ${e.message}`)
      }
    }
    for (const id of [...tabs]) await closeTab(id)
    ws?.close()
    let tabsAfter = null
    for (let i = 0; i < 15; i += 1) {
      tabsAfter = await countTabs()
      if (tabsAfter === tabsBefore) break
      await sleep(200)
    }
    const tabsBack = tabsBefore === null || tabsAfter === tabsBefore
    if (!tabsBack) console.error(`FAIL: the browser had ${tabsBefore} page tab(s) before and ${tabsAfter} after.`)
    process.exit(code === 0 && (!restored || !tabsBack) ? 1 : code)
  }

  const shoot = async (file, sessionId) => {
    const shot = await Promise.race([
      call('Page.captureScreenshot', { format: 'png' }, sessionId),
      sleep(20000).then(() => null),
    ]).catch(() => null)
    if (!shot) {
      console.error(`WARNING: no screenshot for ${file}, the page drew no frame within 20 s.`)
      return
    }
    await mkdir(SHOTS, { recursive: true })
    await writeFile(path.join(SHOTS, file), Buffer.from(shot.data, 'base64'))
  }

  let bailing = false
  let mainSession = null
  const bail = async (e) => {
    if (bailing || finishing) return
    bailing = true
    console.error('\nRESULT: FAILED -- unexpected error')
    console.error(e?.stack || String(e))
    if (mainSession) await shoot(`${name}-failure.png`, mainSession)
    await finish(1)
  }
  process.on('uncaughtException', bail)
  process.on('unhandledRejection', bail)
  process.on('SIGINT', () => { console.error('\nRESULT: STOPPED -- interrupted'); finish(130) })
  process.on('SIGTERM', () => { console.error('\nRESULT: STOPPED -- terminated'); finish(143) })
  const watchSocket = () => ws.on('close', () => { if (!finishing) bail(new Error('the connection to the browser closed')) })
  watchSocket()

  // Read and pinned only now that every way out puts it back.
  const quiet = await openTab(QUIET_PAGE)
  storedBefore = await quiet.evaluate(READ_ALL)
  // Pinned for the run, before the editor ever loads.
  await quiet.evaluate(`(() => {
    localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(SERVER_URL)})
    localStorage.removeItem('practicaldocs:server-url-2')
    localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
    for (const [k, v] of Object.entries(${JSON.stringify(DEFAULT_UI)})) localStorage.setItem(k, v)
    localStorage.setItem(${JSON.stringify(PAGE_KEYS.markdown)}, ${JSON.stringify(String(markdownMode !== false))})
    localStorage.setItem(${JSON.stringify(PAGE_KEYS.spellcheck)}, ${JSON.stringify(String(spellcheck !== false))})
    ${defaultProfiles ? "localStorage.removeItem('practicaldocs:profiles')" : ''}
    return true
  })()`)
  await quiet.close()

  // The editor itself.
  const main = await openTab(EDITOR_URL, { editor: true })
  mainSession = main.sessionId
  const { evaluate } = main
  const waitForEditor = async () => {
    for (let i = 0; i < 300; i += 1) {
      if (await evaluate(`!window.__pdocOldPage && !!document.querySelector('.ProseMirror')`).catch(() => false)) break
      await sleep(200)
    }
    await sleep(2000)
  }
  await waitForEditor()

  // The editor instance, for reading what the engine records: never for driving it.
  const findEditor = () => evaluate(`(() => {
    let el = document.querySelector('.ProseMirror')
    while (el && !el.__vueParentComponent) el = el.parentElement
    let inst = el?.__vueParentComponent
    while (inst) {
      const p = inst.provides || {}
      if (p.editor?.value?.state) { window.__ed = p.editor.value; break }
      inst = inst.parent
    }
    return !!window.__ed
  })()`)
  await findEditor()

  // ---------------------------------------------------------------------------------------------
  // Input: real events only.
  // ---------------------------------------------------------------------------------------------
  const mouse = (type, x, y, button = 'none', clickCount = 0) =>
    call('Input.dispatchMouseEvent', {
      type, x, y, button, clickCount,
      buttons: button === 'left' && type === 'mousePressed' ? 1 : 0,
    }, mainSession)
  /** A click at a point of the viewport, moving there first as a hand would. */
  const clickAt = async (x, y, { clickCount = 1 } = {}) => {
    await mouse('mouseMoved', x, y)
    await sleep(100)
    for (let n = 1; n <= clickCount; n += 1) {
      await mouse('mousePressed', x, y, 'left', n)
      await mouse('mouseReleased', x, y, 'left', n)
    }
    await sleep(300)
  }
  /**
   * Where an element is on screen, brought into view first, and whether a click there lands on it.
   * `expression` is page code that evaluates to the element.
   */
  const centreOf = async (expression) => {
    await evaluate(`(() => { const el = ${expression}; if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' }); return true })()`)
    await sleep(250)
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
  /** A click on an element, once it is drawn and nothing covers it; throws if it never is. */
  const click = async (label, expression, options) => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const spot = await centreOf(expression)
      if (spot && !spot.hidden && !spot.covered) {
        await clickAt(spot.x, spot.y, options)
        return spot
      }
      await sleep(300)
    }
    throw new Error(`${label}: nothing clickable (${JSON.stringify(await centreOf(expression))})`)
  }
  /** Text as the keyboard delivers it to whatever has the focus. */
  const type = (text) => call('Input.insertText', { text }, mainSession)
  const KEY_CODES = { Enter: 13, Escape: 27, Backspace: 8, Delete: 46, Tab: 9, Home: 36, End: 35, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 }
  /** One named key, pressed and released. */
  const key = async (name, { modifiers = 0 } = {}) => {
    const keyCode = KEY_CODES[name]
    await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers }, mainSession)
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers }, mainSession)
  }
  /**
   * Ctrl plus a letter. A key event sent over CDP does not run the browser's own shortcut, so the
   * editing command it stands for (`selectAll`, `copy`, `paste`, ...) is named with it.
   */
  const ctrl = async (letter, command) => {
    const code = `Key${letter.toUpperCase()}`
    const keyCode = letter.toUpperCase().charCodeAt(0)
    await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: letter, code, windowsVirtualKeyCode: keyCode, modifiers: 2, ...(command ? { commands: [command] } : {}) }, mainSession)
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: letter, code, windowsVirtualKeyCode: keyCode, modifiers: 2 }, mainSession)
  }
  /** One wheel gesture. Chrome merges gestures sent close together, so assert on one per test. */
  const wheel = (x, y, deltaY, deltaX = 0) =>
    call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY }, mainSession)

  /** Page code for the visible element of `selector` whose own text is exactly `text`. */
  const byText = (selector, text) =>
    `[...document.querySelectorAll(${JSON.stringify(selector)})]` +
    `.filter((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})` +
    `.sort((a, b) => a.textContent.length - b.textContent.length)[0]`

  /**
   * Waits until the pagination engine has stood still for `still` seconds: the debounce is 2 s and a
   * confirming solve follows, so a fixed sleep shorter than that measures an unsettled page.
   */
  const waitForLayout = async ({ still = 3, limit = 60 } = {}) => {
    await findEditor()
    let last = ''
    let unchanged = 0
    for (let i = 0; i < limit && unchanged < still; i += 1) {
      await sleep(1000)
      const now = await evaluate(`JSON.stringify((window.__ed?.extensionStorage?.pagination || window.__ed?.storage?.pagination)?.solve?.at ?? null)`)
      unchanged = now === last ? unchanged + 1 : 0
      last = now
    }
    return unchanged >= still
  }

  /** A reload of the editor tab, waiting for the new page rather than the old one. */
  const reload = async () => {
    await evaluate(`(() => { window.__pdocOldPage = true; return true })()`)
    await call('Page.reload', {}, mainSession)
    await waitForEditor()
    await findEditor()
  }

  const check = (label, condition, detail) => {
    console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
    if (!condition) failures.push(label)
  }
  /** The end of a test: one RESULT line, then the way out. */
  const done = async (passedSummary) => {
    if (pageErrors.length) check('the page reported no error', false, JSON.stringify(pageErrors).slice(0, 400))
    if (failures.length) {
      console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
      failures.forEach((f) => console.log(`  - ${f}`))
      await finish(1)
    }
    console.log(`\nRESULT: PASSED -- ${passedSummary}`)
    await finish(0)
  }

  return {
    name, call, evaluate, sessionId: mainSession, targetId: main.targetId, editorUrl: EDITOR_URL,
    nowhere: NOWHERE, serverUrl: SERVER_URL, pageErrors, failures,
    /** Runs `fn` on every way out, before the tabs close: the end, a failed check, a throw, a signal. */
    atExit: (fn) => exits.push(fn),
    /** Another tab of the test's own, in the foreground, closed on every way out like the first. */
    openTab: (url, options) => openTab(url, options),
    mouse, clickAt, centreOf, click, type, key, ctrl, wheel, byText,
    waitForEditor, waitForLayout, reload, check, done, finish,
    shoot: (file) => shoot(file, mainSession),
  }
}
