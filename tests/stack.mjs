#!/usr/bin/env node
/**
 * A private stack for the tests: a headless Chrome, the editor served by Vite, and two throwaway storage
 * servers, all of them this script's own, on ports the system hands out.
 *
 * The tests must never reach the writer's browser, editor or storage server, and never a process merely
 * because it answers on a conventional port (adr/0006). Every session that ran them used to build this
 * stack by hand and learn the same lessons again; they are written down here once:
 *
 * - Chrome gets a fresh profile, a window of a known size, and `--host-resolver-rules` that make
 *   `localhost` unreachable from it. The editor's default Server API URL is a `localhost` address that
 *   may be the writer's real server, so a test that forgets to pin it fails its save instead of writing
 *   somewhere real. The stack itself is reached through 127.0.0.1 only. Chrome is started without the
 *   tests' `TMPDIR`: a fresh Chrome given that folder aborted at start.
 * - Vite runs with HMR off, so an edit another session makes does not reload a page in the middle of a
 *   test, and with a cache of its own.
 * - Each storage server is a copy of `storage-server/*.js` in a folder of its own with an empty `data/`.
 *   The server keeps its documents in the `data/` beside its own `server.js`, so one started from
 *   `editor/storage-server` would write into the writer's documents. Beside the copies, `tools` links
 *   to this tree's `tools/`, where the server finds the importer as it does in the checkout.
 *
 * Commands, run from anywhere:
 *
 *   node tests/stack.mjs up   [--root DIR] [--window 1600x1000] [--serve-old REV:PATH]... [--fixture NAME=FOLDER]...
 *   node tests/stack.mjs env  --root DIR
 *   node tests/stack.mjs run  [--root DIR] [--keep] [--repeat N] [--timeout SECONDS] [up options] TEST...
 *   node tests/stack.mjs down --root DIR
 *
 * `up` prints the environment the tests read (`CDP_URL`, `EDITOR_URL`, `STORAGE_URL`, `STORAGE_A_URL`,
 * `STORAGE_B_URL`, `STORAGE_DATA_DIR`, `TMPDIR`) as `export` lines, and writes them to `<root>/stack.env`.
 * `run` brings a stack up unless `--root` names a running one, runs each test the given number of times,
 * one at a time, and prints what each run did; a stack it brought up itself is stopped at the end unless
 * `--keep`, and its logs stay in `<root>/logs`. `down` stops a stack and removes its folder.
 *
 * `--serve-old REV:PATH` serves `git show REV:PATH` in place of the working-tree file (PATH relative to
 * `editor/`), so a test can be run against the code before a change without touching the checkout.
 * `--fixture NAME=FOLDER` copies a document folder into storage A as document NAME. Only the copy is
 * ever opened.
 *
 * A TEST is a file under `tests/e2e/` named with or without `.cdp.mjs`, or a path from `editor/`.
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const ED = path.resolve(path.dirname(SELF), '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const die = (message) => {
  console.error(`stack: ${message}`)
  process.exit(1)
}

// ---------------------------------------------------------------------------------------------
// Arguments.
// ---------------------------------------------------------------------------------------------
const [command, ...rest] = process.argv.slice(2)
const opts = { serveOld: [], fixtures: [], tests: [], repeat: 1, timeout: 900, keep: false, root: null, window: '1600x1000' }
for (let i = 0; i < rest.length; i += 1) {
  const a = rest[i]
  const value = () => {
    i += 1
    if (rest[i] === undefined) die(`${a} needs a value`)
    return rest[i]
  }
  if (a === '--root') opts.root = path.resolve(value())
  else if (a === '--window') opts.window = value()
  else if (a === '--serve-old') opts.serveOld.push(value())
  else if (a === '--fixture') opts.fixtures.push(value())
  else if (a === '--repeat') opts.repeat = Number(value())
  else if (a === '--timeout') opts.timeout = Number(value())
  else if (a === '--keep') opts.keep = true
  else if (a.startsWith('--')) die(`unknown option ${a}`)
  else opts.tests.push(a)
}
if (!/^\d+x\d+$/.test(opts.window)) die('--window is WIDTHxHEIGHT, for example 1600x1000')
if (!(opts.repeat >= 1)) die('--repeat is a number of runs, 1 or more')

const request = (method, url, { timeout = 10000 } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(url, { method, agent: false, timeout }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }))
    })
    req.on('timeout', () => req.destroy(new Error(`${url}: no answer`)))
    req.on('error', reject)
    req.end()
  })

// ---------------------------------------------------------------------------------------------
// Vite, in a child process of its own: the editor's config, HMR off, a cache of its own, and the
// files `--serve-old` names served as they were at that revision.
// ---------------------------------------------------------------------------------------------
if (command === 'vite-child') {
  const { port, cacheDir, serveOld, readyFile } = JSON.parse(rest[0])
  const oldFiles = new Map(serveOld.map((spec) => {
    const at = spec.indexOf(':')
    const rev = spec.slice(0, at)
    const rel = spec.slice(at + 1)
    return [path.join(ED, rel), execFileSync('git', ['-C', ED, 'show', `${rev}:${rel}`], { encoding: 'utf8' })]
  }))
  const { createServer } = await import('vite')
  const server = await createServer({
    configFile: path.join(ED, 'vite.config.js'),
    root: ED,
    mode: 'development',
    cacheDir,
    clearScreen: false,
    plugins: [{
      name: 'stack-serve-old',
      enforce: 'pre',
      load(id) {
        return id.includes('?') ? null : (oldFiles.get(id) ?? null)
      },
    }],
    server: {
      host: '127.0.0.1', port, strictPort: true, hmr: false, open: false,
      // KaTeX's fonts and other files are served from node_modules through Vite's /@fs/ path, which Vite
      // refuses outside the folders it allows. When node_modules is a link to another folder, as in a
      // tree extracted with `git archive`, the editor draws every formula with fallback fonts unless
      // that folder is allowed too.
      fs: { allow: [ED, fs.realpathSync(path.join(ED, 'node_modules'))] },
    },
  })
  await server.listen()
  const url = new URL(server.config.base, `http://127.0.0.1:${port}`).href
  fs.writeFileSync(readyFile, JSON.stringify({ url, served: [...oldFiles.keys()].map((f) => path.relative(ED, f)) }))
  // Stays up until the stack is stopped.
}

// ---------------------------------------------------------------------------------------------
// up / down.
// ---------------------------------------------------------------------------------------------
const freePorts = async (n) => {
  const servers = []
  for (let i = 0; i < n; i += 1) {
    const s = net.createServer()
    await new Promise((r) => s.listen(0, '127.0.0.1', r))
    servers.push(s)
  }
  const ports = servers.map((s) => s.address().port)
  for (const s of servers) await new Promise((r) => s.close(r))
  return ports
}
const statePath = (root) => path.join(root, 'stack.json')
const readState = (root) => {
  if (!root || !fs.existsSync(statePath(root))) return null
  return JSON.parse(fs.readFileSync(statePath(root), 'utf8'))
}
const exportsOf = (env) => Object.entries(env).map(([k, v]) => `export ${k}=${v}`).join('\n')
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
// Started detached, each in a process group of its own, so stopping one stops what it started too.
const start = (name, cmd, args, { cwd, env, logs }) => {
  const out = fs.openSync(path.join(logs, `${name}.log`), 'a')
  const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', out, out] })
  child.unref()
  fs.closeSync(out)
  return child.pid
}
const stop = async (state) => {
  for (const pid of Object.values(state.pids)) {
    try { process.kill(-pid, 'SIGTERM') } catch { try { process.kill(pid, 'SIGTERM') } catch {} }
  }
  for (let i = 0; i < 25 && Object.values(state.pids).some(alive); i += 1) await sleep(200)
  for (const pid of Object.values(state.pids)) {
    if (alive(pid)) try { process.kill(-pid, 'SIGKILL') } catch { try { process.kill(pid, 'SIGKILL') } catch {} }
  }
}
const waitFor = async (label, probe, seconds = 90) => {
  for (let i = 0; i < seconds * 4; i += 1) {
    if (await probe().catch(() => false)) return
    await sleep(250)
  }
  throw new Error(`${label} did not come up within ${seconds} s`)
}

const up = async () => {
  if (opts.root && readState(opts.root)) die(`${opts.root} already holds a stack; use it with --root, or stop it with down`)
  const root = opts.root ?? fs.mkdtempSync(path.join(os.tmpdir(), 'pdoc-stack-'))
  if (path.resolve(root).startsWith(ED + path.sep)) die('the stack folder must be outside the repository')
  const logs = path.join(root, 'logs')
  fs.mkdirSync(logs, { recursive: true })
  fs.mkdirSync(path.join(root, 'tmp'), { recursive: true })
  const [cdpPort, vitePort, portA, portB] = await freePorts(4)
  const state = { root, pids: {}, env: {} }
  const save = () => fs.writeFileSync(statePath(root), JSON.stringify(state, null, 2))
  try {
    // The server loads the importer from `../tools/import`, beside its own folder as in the checkout:
    // a link to this tree's, which the copies share. Removing the stack removes the link, not the tools.
    fs.symlinkSync(path.join(ED, 'tools'), path.join(root, 'tools'))
    for (const [name, port] of [['storage-a', portA], ['storage-b', portB]]) {
      const dir = path.join(root, name)
      fs.mkdirSync(path.join(dir, 'data'), { recursive: true })
      for (const f of fs.readdirSync(path.join(ED, 'storage-server'))) {
        if (f.endsWith('.js') || f === 'package.json') fs.copyFileSync(path.join(ED, 'storage-server', f), path.join(dir, f))
      }
      state.pids[name] = start(name, process.execPath, ['server.js'], { cwd: dir, env: { ...process.env, PORT: String(port) }, logs })
      save()
    }
    for (const spec of opts.fixtures) {
      const at = spec.indexOf('=')
      if (at < 1) die('--fixture is NAME=FOLDER')
      const name = spec.slice(0, at)
      const from = path.resolve(spec.slice(at + 1))
      if (!/^[A-Za-z0-9_.-]+$/.test(name)) die(`--fixture name ${name} is not a plain folder name`)
      fs.cpSync(from, path.join(root, 'storage-a', 'data', name), { recursive: true })
    }

    const [width, height] = opts.window.split('x').map(Number)
    const chromeEnv = { ...process.env }
    delete chromeEnv.TMPDIR
    state.pids.chrome = start('chrome', process.env.CHROME_BIN || 'google-chrome', [
      '--headless=new',
      `--remote-debugging-port=${cdpPort}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${path.join(root, 'chrome-profile')}`,
      `--crash-dumps-dir=${path.join(root, 'crash')}`,
      `--window-size=${width},${height}`,
      `--ozone-override-screen-size=${Math.max(width, 1920)},${Math.max(height, 1080)}`,
      '--host-resolver-rules=MAP localhost ~NOTFOUND, MAP *.localhost ~NOTFOUND',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ], { cwd: root, env: chromeEnv, logs })
    save()

    const readyFile = path.join(root, 'vite.json')
    state.pids.vite = start('vite', process.execPath, [SELF, 'vite-child', JSON.stringify({
      port: vitePort, cacheDir: path.join(root, 'vite-cache'), serveOld: opts.serveOld, readyFile,
    })], { cwd: ED, env: process.env, logs })
    save()

    await waitFor('storage A', async () => (await request('GET', `http://127.0.0.1:${portA}/api/documents`)).status === 200)
    await waitFor('storage B', async () => (await request('GET', `http://127.0.0.1:${portB}/api/documents`)).status === 200)
    await waitFor('Chrome', async () => (await request('GET', `http://127.0.0.1:${cdpPort}/json/version`)).status === 200)
    await waitFor('Vite', async () => fs.existsSync(readyFile))
    const vite = JSON.parse(fs.readFileSync(readyFile, 'utf8'))
    await waitFor('the editor page', async () => (await request('GET', vite.url, { timeout: 60000 })).status === 200)

    state.env = {
      CDP_URL: `http://127.0.0.1:${cdpPort}`,
      EDITOR_URL: vite.url,
      STORAGE_URL: `http://127.0.0.1:${portA}`,
      STORAGE_A_URL: `http://127.0.0.1:${portA}`,
      STORAGE_B_URL: `http://127.0.0.1:${portB}`,
      STORAGE_DATA_DIR: path.join(root, 'storage-a', 'data'),
      TMPDIR: path.join(root, 'tmp'),
    }
    state.served = vite.served
    save()
    fs.writeFileSync(path.join(root, 'stack.env'), `${exportsOf(state.env)}\n`)
    await warmUp(state.env)
    return state
  } catch (e) {
    await stop(state)
    console.error(`stack: ${e.message}; logs in ${logs}`)
    process.exit(1)
  }
}

// ---------------------------------------------------------------------------------------------
// What a run left behind, read from the browser and the storage copies.
// ---------------------------------------------------------------------------------------------
const pageTabs = async (env) => {
  const list = await request('GET', `${env.CDP_URL}/json/list`).catch(() => null)
  return list?.status === 200 ? JSON.parse(list.body).filter((t) => t.type === 'page').length : null
}
// One tab, opened in the foreground, used for one piece of work and closed again.
const withTab = async (env, url, work) => {
  const { default: WebSocket } = await import('ws')
  const { webSocketDebuggerUrl } = JSON.parse((await request('GET', `${env.CDP_URL}/json/version`)).body)
  const ws = new WebSocket(webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
  let id = 0
  const pending = new Map()
  ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } })
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const i = ++id
    const timer = setTimeout(() => { pending.delete(i); reject(new Error(`${method} timed out`)) }, 20000)
    pending.set(i, (m) => { clearTimeout(timer); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result) })
    ws.send(JSON.stringify({ id: i, method, params, sessionId }))
  })
  const { targetId } = await call('Target.createTarget', { url, background: false })
  try {
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
    const evaluate = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true }, sessionId)).result.value
    // A new tab starts on about:blank, where localStorage throws; wait until it is on the page asked for.
    for (let i = 0; i < 100; i += 1) {
      if ((await evaluate('location.origin + " " + document.readyState')) === `${new URL(url).origin} complete`) break
      await sleep(100)
    }
    return await work(evaluate)
  } finally {
    await call('Target.closeTarget', { targetId }).catch(() => request('PUT', `${env.CDP_URL}/json/close/${targetId}`)).catch(() => {})
    ws.close()
    // A closed tab stays in the browser's list for a moment. Gone before this returns, or the next test
    // counts it among the tabs that were there before it, and fails when the count comes back one short.
    for (let i = 0; i < 50; i += 1) {
      const list = await request('GET', `${env.CDP_URL}/json/list`).catch(() => null)
      if (list?.status === 200 && !JSON.parse(list.body).some((t) => t.id === targetId)) break
      await sleep(100)
    }
  }
}
// The whole of the editor origin's localStorage, read from a page of that origin that does not run the
// editor, so reading it writes no defaults.
const storageOf = (env) =>
  withTab(env, `${new URL(env.EDITOR_URL).origin}/__pdoc_test_harness__`, async (evaluate) => {
    const all = JSON.parse(await evaluate(`(() => { const o = {}; const keys = []; for (let i = 0; i < localStorage.length; i += 1) keys.push(localStorage.key(i)); for (const k of keys.sort()) o[k] = localStorage.getItem(k); return JSON.stringify(o) })()`))
    return { hash: createHash('sha256').update(JSON.stringify(all)).digest('hex').slice(0, 12), keys: Object.keys(all) }
  })
// The editor loaded once before any test: the first load of a fresh browser writes the editor's default
// settings, which would otherwise read as the first test's leftovers, and Vite prepares its modules.
const warmUp = (env) =>
  withTab(env, env.EDITOR_URL, async (evaluate) => {
    for (let i = 0; i < 300; i += 1) {
      if (await evaluate(`!!document.querySelector('.ProseMirror')`)) break
      await sleep(200)
    }
    await sleep(2000)
  })
const documentsIn = (root, name) => {
  const dir = path.join(root, name, 'data')
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []
}

const resolveTest = (t) => {
  const candidates = [t, path.join('tests', 'e2e', t), path.join('tests', 'e2e', `${t}.cdp.mjs`), path.join('tests', 'e2e', `${t}.mjs`)]
  const found = candidates.map((c) => path.resolve(ED, c)).find((c) => fs.existsSync(c) && fs.statSync(c).isFile())
  if (!found) die(`no test named ${t}`)
  return found
}

const runOne = (file, env, log) => new Promise((resolve) => {
  const out = fs.openSync(log, 'w')
  const child = spawn(process.execPath, [file], { cwd: ED, env: { ...process.env, ...env }, stdio: ['ignore', out, out] })
  let timedOut = false
  const term = setTimeout(() => { timedOut = true; child.kill('SIGTERM') }, opts.timeout * 1000)
  const kill = setTimeout(() => child.kill('SIGKILL'), opts.timeout * 1000 + 10000)
  child.on('exit', (code, signal) => {
    // Kept the moment the test ends, before anything else can overwrite it.
    clearTimeout(term)
    clearTimeout(kill)
    fs.closeSync(out)
    resolve({ code: code ?? (signal ? 128 : 1), signal, timedOut })
  })
})

const run = async () => {
  if (!opts.tests.length) die('run needs at least one test')
  const files = opts.tests.map(resolveTest)
  let state = readState(opts.root)
  const own = !state
  if (own) state = await up()
  const { env, root } = state
  const logs = path.join(root, 'logs')
  const results = []
  for (const file of files) {
    const name = path.basename(file).replace(/\.cdp\.mjs$|\.mjs$/, '')
    for (let n = 1; n <= opts.repeat; n += 1) {
      const tabsBefore = await pageTabs(env)
      const lsBefore = await storageOf(env).catch(() => null)
      const docsBefore = { a: documentsIn(root, 'storage-a'), b: documentsIn(root, 'storage-b') }
      const log = path.join(logs, `${name}.${n}.log`)
      const started = Date.now()
      const { code, signal, timedOut } = await runOne(file, env, log)
      const seconds = Math.round((Date.now() - started) / 1000)
      let tabsAfter = null
      for (let i = 0; i < 15; i += 1) {
        tabsAfter = await pageTabs(env)
        if (tabsAfter === tabsBefore) break
        await sleep(200)
      }
      const lsAfter = await storageOf(env).catch(() => null)
      const text = fs.readFileSync(log, 'utf8')
      const lines = text.split('\n')
      const pass = lines.filter((l) => /^\s*PASS\b/.test(l)).length
      const failed = lines.filter((l) => /^\s*FAIL\b/.test(l)).map((l) => l.replace(/^\s*FAIL\s+/, '').split(' -- ')[0])
      const notes = []
      if (timedOut) notes.push(`timed out after ${opts.timeout} s`)
      if (signal) notes.push(`ended by ${signal}`)
      if (code === 0 && failed.length) notes.push('exit 0 but FAIL lines')
      if (code !== 0 && !failed.length && !timedOut) notes.push('failed with no FAIL line, see the log')
      if (tabsAfter !== tabsBefore) notes.push(`tabs ${tabsBefore} -> ${tabsAfter}`)
      if (lsBefore && lsAfter && lsBefore.hash !== lsAfter.hash) {
        const added = lsAfter.keys.filter((k) => !lsBefore.keys.includes(k))
        const removed = lsBefore.keys.filter((k) => !lsAfter.keys.includes(k))
        notes.push(`localStorage changed${added.length ? `, added ${added.join(' ')}` : ''}${removed.length ? `, removed ${removed.join(' ')}` : ''}`)
      }
      // Only what this run added: a document an earlier run left is that run's, and was reported there.
      const leftA = documentsIn(root, 'storage-a').filter((d) => !docsBefore.a.includes(d))
      const leftB = documentsIn(root, 'storage-b').filter((d) => !docsBefore.b.includes(d))
      if (leftA.length || leftB.length) notes.push(`left on storage: ${[...leftA.map((d) => `A/${d}`), ...leftB.map((d) => `B/${d}`)].join(' ')}`)
      const row = { test: name, run: n, code, seconds, pass, fail: failed.length, failed, notes, log }
      results.push(row)
      fs.appendFileSync(path.join(root, 'results.jsonl'), `${JSON.stringify(row)}\n`)
      console.log(`${code === 0 ? 'ok  ' : 'RED '} ${name} #${n}  exit ${code}  ${pass} pass, ${failed.length} fail  ${seconds}s${notes.length ? `  [${notes.join('; ')}]` : ''}`)
    }
  }
  if (opts.repeat > 1) {
    console.log('\nAcross the repeats:')
    for (const name of [...new Set(results.map((r) => r.test))]) {
      const runs = results.filter((r) => r.test === name)
      const red = runs.filter((r) => r.code !== 0).length
      const counts = new Map()
      for (const r of runs) for (const f of r.failed) counts.set(f, (counts.get(f) || 0) + 1)
      console.log(`  ${name}: ${runs.length - red} of ${runs.length} green${counts.size ? `; failing: ${[...counts].map(([f, c]) => `"${f}" ${c}x`).join(', ')}` : ''}`)
    }
  }
  if (own && !opts.keep) {
    await stop(state)
    console.log(`\nstack stopped; logs and results.jsonl are in ${root}`)
  } else {
    console.log(`\nstack still up at ${root}`)
  }
  process.exit(results.every((r) => r.code === 0) ? 0 : 1)
}

const down = async () => {
  const state = readState(opts.root)
  if (!state) die('down needs --root naming a folder that holds a stack')
  await stop(state)
  // Only a folder this script made: it holds stack.json and nothing outside it is touched.
  fs.rmSync(state.root, { recursive: true, force: true })
  console.log(`stack at ${state.root} stopped and removed`)
}

if (command === 'up') {
  const state = await up()
  console.log(exportsOf(state.env))
  console.log(`# stack folder: ${state.root}${state.served?.length ? `; serving the old ${state.served.join(', ')}` : ''}`)
  process.exit(0)
} else if (command === 'env') {
  const state = readState(opts.root)
  if (!state) die('env needs --root naming a folder that holds a stack')
  console.log(exportsOf(state.env))
} else if (command === 'run') {
  await run()
} else if (command === 'down') {
  await down()
} else if (command !== 'vite-child') {
  die('usage: node tests/stack.mjs up|env|run|down [options] (see the top of this file)')
}
