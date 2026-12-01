/**
 * The shared harness (`lib/harness.mjs`) keeps its promises on every way a test can end.
 *
 * A harness that leaves a tab open on Ctrl+C, or a Server API URL pinned after a throw, does the
 * damage the writer's rules were written against, and nothing else would notice: a test that passes
 * never takes the paths that matter. So this runs the harness in a child process once per way out -
 * a pass, a failed check, a throw, Ctrl+C, and the kill `timeout` sends - and after each one looks at
 * the browser from outside: the child's exit code, the browser's page tabs, and the whole of
 * localStorage, which must be exactly what it was, a planted marker and a planted second Server API URL
 * included, and that the test's own clean-up step ran. While each child runs it also reports what the
 * harness pinned: the first Server API URL at an address under `.invalid`, or at the one the test named
 * as its own server, the second one gone, the ribbon, English, page layout, the viewport, and a tab
 * that is visible and drawing.
 *
 * It saves nothing and opens no stored document. The planted values are its own and are taken out
 * again; whatever localStorage held before it started is put back at the end.
 *
 * Endpoints come from CDP_URL and EDITOR_URL. Per adr/0006 there is no built-in fallback.
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import WebSocket from 'ws'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const CHILD = process.env.HARNESS_SELF_CHECK_CHILD

// ---------------------------------------------------------------------------------------------
// The child: one test that uses the harness and ends the way it is told to.
// ---------------------------------------------------------------------------------------------
if (CHILD) {
  const t = await openEditor({ name: 'harness-self-check', serverUrl: process.env.HARNESS_SELF_CHECK_SERVER || null })
  t.atExit(async () => { await sleep(200); console.log('CLEAN-UP RAN') })
  const seen = await t.evaluate(`(() => ({
    url: localStorage.getItem('practicaldocs:server-url'),
    url2: localStorage.getItem('practicaldocs:server-url-2'),
    toolbar: JSON.parse(localStorage.getItem('practicaldocs:default:toolbar') || 'null')?.mode ?? null,
    locale: localStorage.getItem('practicaldocs:locale'),
    layout: localStorage.getItem('practicaldocs:default:layout'),
    size: [innerWidth, innerHeight],
    visible: document.visibilityState,
    ribbon: !!document.querySelector('.pdoc-ribbon-tabs-item'),
  }))()`)
  // A frame is drawn: a background tab in a headless browser never gets one.
  const framed = await t.evaluate(`new Promise((r) => { requestAnimationFrame(() => r(true)); setTimeout(() => r(false), 3000) })`)
  // What a test's own saves and clicks leave behind, which the restore must undo.
  await t.evaluate(`(() => {
    localStorage.setItem('practicaldocs-test:left-behind', 'x')
    localStorage.setItem('practicaldocs:server-url-history', JSON.stringify(['http://left-behind.invalid/api/documents/save']))
    return true
  })()`)
  console.log(`SEEN ${JSON.stringify({ ...seen, framed })}`)
  if (CHILD === 'pass') await t.done('the child ran')
  if (CHILD === 'fail') {
    t.check('a check that fails on purpose', false)
    await t.done('never printed')
  }
  if (CHILD === 'throw') throw new Error('thrown on purpose')
  // 'hold': wait for the parent's signal.
  console.log('READY')
  await new Promise(() => {})
}

// ---------------------------------------------------------------------------------------------
// The parent.
// ---------------------------------------------------------------------------------------------
const CDP = required('CDP_URL').replace(/\/$/, '')
const EDITOR_URL = required('EDITOR_URL')
const QUIET_PAGE = `${new URL(EDITOR_URL).origin}/__pdoc_test_harness__`
const MARKER = 'practicaldocs-test:harness-marker'
const DECOY = 'http://harness-decoy.invalid/api/documents/save'
const OWN_SERVER = 'http://harness-own-server.invalid/api/documents/save'

const countTabs = async () => {
  const list = await request('GET', `${CDP}/json/list`).catch(() => null)
  return list?.status === 200 ? JSON.parse(list.body).filter((t) => t.type === 'page').length : null
}
// A quiet page of the editor's origin, opened for one piece of storage work and closed at once.
const onQuietPage = async (expression) => {
  const { webSocketDebuggerUrl } = JSON.parse((await request('GET', `${CDP}/json/version`)).body)
  const ws = new WebSocket(webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
  let id = 0
  const pending = new Map()
  ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } })
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const i = ++id
    const timer = setTimeout(() => { pending.delete(i); reject(new Error(`${method} timed out`)) }, 30000)
    pending.set(i, (m) => { clearTimeout(timer); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result) })
    ws.send(JSON.stringify({ id: i, method, params, sessionId }))
  })
  const { targetId } = await call('Target.createTarget', { url: QUIET_PAGE, background: false })
  try {
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
    // Until the tab has left about:blank, where localStorage throws.
    for (let i = 0; i < 50; i += 1) {
      const at = await call('Runtime.evaluate', { expression: 'location.origin + " " + document.readyState', returnByValue: true }, sessionId)
      if (at.result.value === `${new URL(QUIET_PAGE).origin} complete`) break
      await sleep(100)
    }
    const r = await call('Runtime.evaluate', { expression, returnByValue: true }, sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'evaluate failed')
    return r.result.value
  } finally {
    await call('Target.closeTarget', { targetId }).catch(() => request('PUT', `${CDP}/json/close/${targetId}`)).catch(() => {})
    ws.close()
  }
}
const READ_ALL = `(() => { const o = {}; for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) } return o })()`
const differ = (a = {}, b = {}) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k])

const failures = []
const check = (label, condition, detail) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!condition) failures.push(label)
}

const tabsBefore = await countTabs()
const original = await onQuietPage(READ_ALL)
let restoring = false
const putBack = async () => {
  if (restoring) return
  restoring = true
  await onQuietPage(`(() => {
    localStorage.clear()
    for (const [k, v] of Object.entries(${JSON.stringify(original)})) localStorage.setItem(k, v)
    return true
  })()`).catch((e) => console.error(`FAIL: localStorage could not be put back: ${e.message}`))
}
process.on('SIGINT', async () => { await putBack(); process.exit(130) })
process.on('uncaughtException', async (e) => { console.error(e); await putBack(); process.exit(1) })
process.on('unhandledRejection', async (e) => { console.error(e); await putBack(); process.exit(1) })

// The state every child must leave behind exactly: the original plus two planted values.
const planted = await onQuietPage(`(() => {
  localStorage.setItem(${JSON.stringify(MARKER)}, String(Date.now()))
  localStorage.setItem('practicaldocs:server-url-2', ${JSON.stringify(DECOY)})
  return ${READ_ALL}
})()`)

const runChild = (mode, signal, server) => new Promise((resolve) => {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
    env: { ...process.env, HARNESS_SELF_CHECK_CHILD: mode, ...(server ? { HARNESS_SELF_CHECK_SERVER: server } : {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  const onData = (chunk) => {
    out += chunk
    if (signal && out.includes('READY')) child.kill(signal)
  }
  child.stdout.on('data', onData)
  child.stderr.on('data', (chunk) => { out += chunk })
  const limit = setTimeout(() => child.kill('SIGKILL'), 120000)
  child.on('exit', (code, sig) => { clearTimeout(limit); resolve({ code, sig, out }) })
})

const cases = [
  { mode: 'pass', label: 'a test that passes', exit: 0 },
  { mode: 'fail', label: 'a test with a failed check', exit: 1 },
  { mode: 'throw', label: 'a test that throws', exit: 1 },
  { mode: 'hold', signal: 'SIGINT', label: 'Ctrl+C', exit: 130 },
  { mode: 'hold', signal: 'SIGTERM', label: 'the kill timeout sends', exit: 143 },
  // A test that names its own server: still under .invalid here, as nothing may be saved.
  { mode: 'pass', server: OWN_SERVER, label: 'a test that names its own server', exit: 0 },
]
for (const c of cases) {
  console.log(`\nCase: ${c.label}`)
  const { code, out } = await runChild(c.mode, c.signal, c.server)
  const seenLine = out.split('\n').find((l) => l.startsWith('SEEN '))
  const seen = seenLine ? JSON.parse(seenLine.slice(5)) : null
  check('the child exits with the code its ending calls for', code === c.exit, `exit ${code}`)
  if (code !== c.exit) console.log(out.split('\n').slice(-12).map((l) => `      | ${l}`).join('\n'))
  if (c.server) check('while it ran, the first Server API URL was the one the test named', seen?.url === c.server, seen?.url)
  else check('while it ran, the first Server API URL was under .invalid', /^http:\/\/harness-self-check\.invalid\//.test(seen?.url || ''), seen?.url)
  // Empty is what the editor writes for "no second server" when it loads with the key absent.
  check('and the planted second Server API URL was gone', seen && !seen.url2, JSON.stringify(seen?.url2))
  check('the test\'s own clean-up ran on the way out', /^CLEAN-UP RAN$/m.test(out), out.includes('CLEAN-UP RAN') ? 'ran' : 'did not run')
  check('the ribbon, English and page layout were pinned',
    seen?.toolbar === 'ribbon' && seen?.locale === 'en-US' && seen?.layout === 'page' && seen?.ribbon === true,
    JSON.stringify(seen && { toolbar: seen.toolbar, locale: seen.locale, layout: seen.layout, ribbon: seen.ribbon }))
  check('the viewport was pinned to 1600x1000', seen?.size?.[0] === 1600 && seen?.size?.[1] === 1000, JSON.stringify(seen?.size))
  check('its tab was visible and drew frames', seen?.visible === 'visible' && seen?.framed === true, JSON.stringify(seen && { visible: seen.visible, framed: seen.framed }))
  let tabs = null
  for (let i = 0; i < 15; i += 1) { tabs = await countTabs(); if (tabs === tabsBefore) break; await sleep(200) }
  check('the browser has as many page tabs as before', tabs === tabsBefore, `${tabsBefore} before, ${tabs} after`)
  const after = await onQuietPage(READ_ALL)
  const changed = differ(planted, after)
  check('localStorage is exactly what it was, the planted values included', changed.length === 0, changed.join(', ') || 'identical')
}

await putBack()
const finalState = await onQuietPage(READ_ALL)
console.log('\nAt the end')
check('what localStorage held before this run is back', differ(original, finalState).length === 0, differ(original, finalState).join(', ') || 'identical')

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  process.exit(1)
}
console.log('\nRESULT: PASSED -- the harness closes its tabs and puts localStorage back on every way out.')
process.exit(0)
