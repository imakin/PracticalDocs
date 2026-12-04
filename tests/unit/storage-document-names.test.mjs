import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

import {
  listDocuments,
  readDocumentAsset,
  readDocumentFolder,
  recoverDocuments,
  removeDocument,
  writeDocument,
} from '../../storage-server/documents.js'

// A document is a folder directly inside the server's data/ folder, and its name comes from the
// request. A name such as ".." used to be let through, so that a save or a load reached the folder
// above data/. These tests send such names through the server's real routes and check that each is
// refused with 400 before the server touches a file: no call to the file system at all, nothing
// created, changed or removed anywhere, and nothing read back.
//
// Every test works in a folder of its own under the system's temporary folder and removes it after.
// Never `storage-server/data`: that is where the writer's own documents live.

const SERVER_FILES = new URL('../../storage-server/', import.meta.url)
// Written where a name that escapes data/ would be read from, so that a read shows in the answer.
const DECOY = 'DECOY-OUTSIDE-A-DOCUMENT'
const PICTURE = Buffer.from('a picture')
const SAVE = '/api/documents/save'
const LOAD = '/api/documents/load'

// Loaded into the server before its own code, so that every call it makes to node:fs/promises -
// the only file system module server.js and documents.js use - is written to a log first,
// synchronously, before the call starts. A request's calls are all in the log by the time its
// answer arrives.
const FS_LOG_HOOK = `
import fs from 'node:fs/promises'
import { appendFileSync } from 'node:fs'
const log = process.env.PDOC_FS_LOG
for (const name of Object.keys(fs)) {
  const original = fs[name]
  if (typeof original !== 'function') continue
  fs[name] = function (...args) {
    appendFileSync(log, JSON.stringify([name, String(args[0])]) + '\\n')
    return original.apply(this, args)
  }
}
`

const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })

// Every file and folder under `root`, but the hook's own folder, with each file's sha256.
const tree = async (root) => {
  const found = new Map()
  const walk = async (dir) => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      const relative = path.relative(root, full)
      if (relative === 'hook') continue
      if (entry.isDirectory()) {
        found.set(`${relative}/`, 'folder')
        await walk(full)
      } else {
        found.set(relative, sha(await fs.readFile(full)))
      }
    }
  }
  await walk(root)
  return found
}

const changesBetween = (before, after) => [
  ...[...after.keys()].filter((key) => !before.has(key)).map((key) => `created ${key}`),
  ...[...before.keys()].filter((key) => !after.has(key)).map((key) => `removed ${key}`),
  ...[...before.keys()]
    .filter((key) => after.has(key) && after.get(key) !== before.get(key))
    .map((key) => `changed ${key}`),
]

// One request, sent as written: the path is not resolved or encoded on the way, as fetch() would.
const send = (port, { method = 'GET', target, body }) =>
  new Promise((resolve, reject) => {
    const headers = body === undefined ? {} : { 'Content-Type': 'application/json' }
    const request = http.request(
      { host: '127.0.0.1', port, method, path: target, headers },
      (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve({ status: response.statusCode, body: text })
        })
      },
    )
    request.on('error', reject)
    request.end(body)
  })

/**
 * A copy of the server in a folder of its own, as tests/stack.mjs makes one - the server keeps its
 * documents in the data/ beside its own server.js - started on a free port with the hook above,
 * and given two documents through its own save route: "kept", with a picture, and
 * "file-identifier".
 *
 *   <root>/document.html               decoy
 *   <root>/server/server.js ...        the copy
 *   <root>/server/document.html        decoy, and settings.json, assets/decoy.png: ".." from data/
 *   <root>/server/data/document.html   decoy, and assets/decoy.png: "." from data/
 *   <root>/server/data/kept/ ...       the documents
 */
const withServer = (name, body) =>
  test(name, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-names-test-'))
    const serverDir = path.join(root, 'server')
    const dataDir = path.join(serverDir, 'data')
    const hook = path.join(root, 'hook', 'fs-log.mjs')
    const log = path.join(root, 'hook', 'fs.log')
    let started
    try {
      await fs.mkdir(path.join(dataDir, 'assets'), { recursive: true })
      await fs.mkdir(path.join(serverDir, 'assets'), { recursive: true })
      await fs.mkdir(path.dirname(hook), { recursive: true })
      for (const file of await fs.readdir(SERVER_FILES)) {
        if (file.endsWith('.js') || file === 'package.json') {
          await fs.copyFile(new URL(file, SERVER_FILES), path.join(serverDir, file))
        }
      }
      for (const dir of [root, serverDir, dataDir]) {
        await fs.writeFile(path.join(dir, 'document.html'), `<p>${DECOY}</p>`)
      }
      await fs.writeFile(path.join(serverDir, 'settings.json'), JSON.stringify({ title: DECOY }))
      await fs.writeFile(path.join(serverDir, 'assets', 'decoy.png'), DECOY)
      await fs.writeFile(path.join(dataDir, 'assets', 'decoy.png'), DECOY)
      await fs.writeFile(hook, FS_LOG_HOOK)
      await fs.writeFile(log, '')

      const port = await freePort()
      let stderr = ''
      const args = ['--import', pathToFileURL(hook).href, 'server.js']
      started = spawn(process.execPath, args, {
        cwd: serverDir,
        env: { ...process.env, PORT: String(port), PDOC_FS_LOG: log },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      started.stderr.on('data', (chunk) => {
        stderr += chunk
      })
      await new Promise((resolve, reject) => {
        started.stdout.on('data', (chunk) => String(chunk).includes('running') && resolve())
        started.on('exit', (code) => reject(new Error(`the server stopped: ${code}\n${stderr}`)))
      })

      const save = (filename, assets = []) => {
        const doc = { filename, title: filename, html: `<p>${filename}</p>`, assets }
        return send(port, { method: 'POST', target: SAVE, body: JSON.stringify(doc) })
      }
      const picture = { name: 'p.png', type: 'image/png', data: PICTURE.toString('base64') }
      assert.equal((await save('kept', [picture])).status, 200)
      assert.equal((await save('file-identifier')).status, 200)

      // What one request did: its answer, the file system calls it made - by path from data/, so
      // that one outside data/ starts with ".." - and what it changed on the disk under <root>.
      const fromData = ([call, file]) =>
        `${call} ${path.relative(dataDir, path.resolve(serverDir, file)) || '.'}`
      const attempt = async (request) => {
        const before = await tree(root)
        const logged = (await fs.readFile(log, 'utf8')).length
        const answer = await send(port, request)
        const calls = (await fs.readFile(log, 'utf8'))
          .slice(logged)
          .split('\n')
          .filter(Boolean)
          .map((line) => fromData(JSON.parse(line)))
        return {
          status: answer.status,
          body: answer.body,
          decoy: answer.body.includes(DECOY),
          // Where the server keeps its files, which no answer has any reason to name.
          path: answer.body.includes(root),
          calls,
          changes: changesBetween(before, await tree(root)),
        }
      }
      await body({ port, root, dataDir, attempt, save, serverLog: () => stderr })
    } finally {
      if (started && started.exitCode === null) {
        const exited = new Promise((resolve) => started.on('exit', resolve))
        started.kill()
        await exited
      }
      await fs.rm(root, { recursive: true, force: true })
    }
  })

// Each request refused with 400, with no file system call, nothing changed and no decoy in the
// answer. Everything that went otherwise is listed, one line a request, so that a failure shows
// all of it.
const assertAllRefused = async (attempt, requests) => {
  const wrong = []
  for (const request of requests) {
    const done = await attempt(request)
    const { status, decoy, calls, changes } = done
    if (status === 400 && !decoy && !done.path && !calls.length && !changes.length) continue
    const more = calls.length > 6 ? `, and ${calls.length - 6} more` : ''
    const sentBody = request.body ? ` ${request.body}` : ''
    const sent = `${request.method ?? 'GET'} ${request.target}${sentBody}`
    wrong.push(
      `${sent}: ${status}${decoy ? ', the answer holds a decoy' : ''}` +
        `${done.path ? ', the answer names the server\'s folder' : ''}` +
        `${calls.length ? `; file system: ${calls.slice(0, 6).join(', ')}${more}` : ''}` +
        `${changes.length ? `; disk: ${changes.join(', ')}` : ''}`,
    )
  }
  assert.deepEqual(wrong, [])
}

// The names the brief names, a NUL, and two that the old cleaning turned into dots: it made every
// character outside [a-zA-Z0-9_.-] an underscore and then dropped the underscores at either end.
const NAMES = ['..', '.', '../x', 'a/b', 'a\\b', 'a\u0000b', '..~', '.~']
// A name in a path, as the editor sends it (encodeURIComponent) and as typed, and encoded dots.
const SEGMENTS = [
  ...new Set([
    ...NAMES.map((name) => encodeURIComponent(name)),
    ...NAMES.filter((name) => !name.includes('\u0000')),
    '%2e%2e',
    '%2E%2e',
    '.%2e',
    '%2e',
    '%zz',
  ]),
]

const saveOf = (fields) => ({
  method: 'POST',
  target: SAVE,
  body: JSON.stringify({ html: '<p>x</p>', ...fields }),
})

withServer('a save refuses a name outside data/, from its file name, id or title', async ({ attempt }) => {
  await assertAllRefused(attempt, [
    ...NAMES.map((filename) => saveOf({ filename })),
    ...['..', '.', 'a/b'].map((id) => saveOf({ id })),
    ...['..', '.', 'a/b'].map((title) => saveOf({ title })),
    // ".." as JSON encodes it: a body is not URL-encoded, so %2e%2e in a body is six characters.
    { method: 'POST', target: SAVE, body: '{"filename":"\\u002e\\u002e","html":"<p>x</p>"}' },
  ])
})

withServer('a load refuses a name outside data/, in its query', async ({ attempt }) => {
  await assertAllRefused(attempt, [
    ...NAMES.map((name) => ({ target: `${LOAD}?id=${encodeURIComponent(name)}` })),
    ...NAMES.map((name) => ({ target: `${LOAD}?filename=${encodeURIComponent(name)}` })),
    { target: '/api/documents/load?id=%2e%2e' },
    { target: '/api/documents/load?id=%2E%2E' },
    { target: '/api/documents/load?id=%2e' },
  ])
})

withServer('a load refuses a name outside data/, in its path', async ({ attempt }) => {
  await assertAllRefused(
    attempt,
    SEGMENTS.map((segment) => ({ target: `/api/documents/${segment}` })),
  )
})

withServer('a delete refuses a name outside data/', async ({ attempt }) => {
  await assertAllRefused(
    attempt,
    SEGMENTS.map((segment) => ({ method: 'DELETE', target: `/api/documents/${segment}` })),
  )
})

withServer('a picture is not served for a document name outside data/', async ({ attempt }) => {
  await assertAllRefused(
    attempt,
    SEGMENTS.map((segment) => ({ target: `/api/documents/${segment}/assets/decoy.png` })),
  )
})

withServer("a picture name outside its document's assets folder is refused", async ({ attempt }) => {
  // The picture's own cleaning keeps a name's last part and drops its leading dots, so nothing it
  // leaves is dots; the names here are those the route refuses as sent.
  const pictureNames = ['..', '.', '../x', 'a/b', 'a\\b', 'a\u0000b', '../../server.js']
  const segments = [
    ...new Set([
      ...pictureNames.map((name) => encodeURIComponent(name)),
      ...pictureNames.filter((name) => !name.includes('\u0000')),
      '%2e%2e',
      '%zz',
    ]),
  ]
  await assertAllRefused(
    attempt,
    segments.map((segment) => ({ target: `/api/documents/kept/assets/${segment}` })),
  )
})

withServer('a path with a "." or ".." segment is refused on every route, as sent', async ({ attempt }) => {
  // The URL parser would resolve these first, to other routes and documents than the ones named:
  // DELETE /api/documents/kept/.. deleted the document "file-identifier", and
  // /api/documents/kept/%2e%2e/kept loaded "kept".
  await assertAllRefused(attempt, [
    { target: '/api/documents/x/..' },
    { target: '/api/documents/list/..' },
    { target: '/api/documents/kept/%2e%2e/kept' },
    { target: '/api/health/..' },
    { method: 'POST', target: `${SAVE}/..`, body: JSON.stringify({ filename: 'kept' }) },
    { method: 'DELETE', target: '/api/documents/kept/..' },
    { method: 'DELETE', target: '/api/documents/file-identifier/./' },
  ])
})

withServer('a good name is saved, loaded, served and deleted inside data/', async ({ attempt, dataDir }) => {
  // The control: the routes work and the log sees their calls, so the refusals above are not empty.
  const folderOf = (folder) => `server${path.sep}data${path.sep}${folder}`
  const insideData = (done, folder) =>
    done.calls.length > 0 &&
    done.calls.every((call) => call.split(' ')[1].startsWith(folder)) &&
    done.changes.every((change) => change.split(' ')[1].startsWith(folderOf(folder)))
  const picture = { name: 'q.png', type: 'image/png', data: PICTURE.toString('base64') }
  const saved = await attempt(
    saveOf({ filename: 'bab-satu', title: 'Bab Satu', html: '<p>Isi.</p>', assets: [picture] }),
  )
  assert.equal(saved.status, 200, saved.body)
  assert.ok(insideData(saved, 'bab-satu'), JSON.stringify(saved))
  assert.ok(saved.changes.includes(`created ${folderOf('bab-satu')}${path.sep}document.html`))

  const loaded = await attempt({ target: '/api/documents/load?id=bab-satu' })
  assert.equal(loaded.status, 200)
  // As saved, laid out by format-html.js.
  assert.match(JSON.parse(loaded.body).document.html, /Isi\./)
  assert.ok(insideData(loaded, 'bab-satu'), JSON.stringify(loaded))
  assert.deepEqual(loaded.changes, [])

  const byPath = await attempt({ target: '/api/documents/bab-satu' })
  assert.equal(byPath.status, 200)

  const served = await attempt({ target: '/api/documents/bab-satu/assets/q.png' })
  assert.equal(served.status, 200)
  assert.equal(served.body, PICTURE.toString('utf8'))
  assert.ok(insideData(served, 'bab-satu'), JSON.stringify(served))

  // A name with a dot inside it is a name like any other.
  const dotted = await attempt(saveOf({ filename: 'bab.1..2' }))
  assert.equal(dotted.status, 200, dotted.body)
  assert.ok(insideData(dotted, 'bab.1..2'), JSON.stringify(dotted))

  // %2e%2e in a body is not an encoding: the cleaning makes it the name "2e_2e", a folder in data/.
  const percent = await attempt(saveOf({ filename: '%2e%2e' }))
  assert.equal(percent.status, 200, percent.body)
  assert.equal(JSON.parse(percent.body).filename, '2e_2e')
  assert.ok(insideData(percent, '2e_2e'), JSON.stringify(percent))

  const deleted = await attempt({ method: 'DELETE', target: '/api/documents/bab-satu' })
  assert.equal(deleted.status, 200)
  assert.ok(insideData(deleted, 'bab-satu'), JSON.stringify(deleted))
  await assert.rejects(fs.access(path.join(dataDir, 'bab-satu')))
})

// documents.js, the second guard: a name that is not a folder directly inside the data folder is
// refused before anything is touched, whatever calls it.
const withFolders = (name, body) =>
  test(name, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-names-guard-'))
    try {
      const dataDir = path.join(root, 'data')
      await fs.mkdir(path.join(root, 'assets'), { recursive: true })
      await fs.mkdir(dataDir)
      // ".." from data/ looks like a document folder: a removal of it would take the whole root.
      await fs.writeFile(path.join(root, 'document.html'), `<p>${DECOY}</p>`)
      await fs.writeFile(path.join(root, 'assets', 'decoy.png'), DECOY)
      await body({ root, dataDir })
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

const REFUSED_BY_THE_GUARD = ['..', '.', '', '...', '../x', 'a/b', 'a/..', 'a\u0000b', '/tmp']
const PAYLOAD = {
  id: 'x',
  filename: 'x',
  title: 'x',
  savedAt: '2026-12-04T00:00:00.000Z',
  html: '<p>x</p>',
}

withFolders('documents.js refuses a name that is not a folder directly in data/', async ({ root, dataDir }) => {
  const before = await tree(root)
  const refused = { code: 'EDOCUMENTNAME' }
  for (const name of REFUSED_BY_THE_GUARD) {
    const shown = JSON.stringify(name)
    await assert.rejects(writeDocument(dataDir, name, PAYLOAD), refused, `write ${shown}`)
    await assert.rejects(readDocumentFolder(dataDir, name), refused, `read ${shown}`)
    await assert.rejects(readDocumentAsset(dataDir, name, 'decoy.png'), refused, `asset ${shown}`)
    await assert.rejects(removeDocument(dataDir, name), refused, `remove ${shown}`)
  }
  assert.deepEqual(changesBetween(before, await tree(root)), [])
})

withFolders('the list and the recovery pass over a folder no request could open', async ({ dataDir }) => {
  await writeDocument(dataDir, 'bab-satu', PAYLOAD)
  // Made by hand: a folder named with dots alone, which the server refuses to open.
  await fs.mkdir(path.join(dataDir, '...'))
  await fs.writeFile(path.join(dataDir, '...', 'document.html'), '<p>by hand</p>')
  assert.deepEqual((await listDocuments(dataDir)).map((doc) => doc.filename), ['x'])
  await recoverDocuments(dataDir)
  const kept = await fs.readFile(path.join(dataDir, '...', 'document.html'), 'utf8')
  assert.equal(kept, '<p>by hand</p>')
})

// A name the disk cannot hold, a body of the wrong shape, the name of a file: each refused with 400
// and saying why, where they used to fail part way with a 500. The longest name a file system takes
// for one file or folder is 255 bytes; the names here are plain ASCII.
const LONG = 'a'.repeat(256)

withServer('a name longer than 255 characters is refused with 400, on every route', async ({ attempt }) => {
  await assertAllRefused(attempt, [
    saveOf({ filename: LONG }),
    saveOf({ id: LONG }),
    saveOf({ title: LONG }),
    { target: `${LOAD}?id=${LONG}` },
    { target: `${LOAD}?filename=${LONG}` },
    { target: `/api/documents/${LONG}` },
    { method: 'DELETE', target: `/api/documents/${LONG}` },
    { target: `/api/documents/${LONG}/assets/decoy.png` },
    { target: `/api/documents/kept/assets/${'p'.repeat(252)}.png` },
    saveOf({ filename: 'bab-dua', assets: [{ name: `${'q'.repeat(252)}.png`, data: 'eA==' }] }),
  ])
})

withServer('a save whose body is not a JSON object, or whose names are not text, is refused with 400', async ({ attempt }) => {
  const raw = (body) => ({ method: 'POST', target: SAVE, body })
  const picture = (fields) => saveOf({ filename: 'bab-dua', assets: [fields] })
  await assertAllRefused(attempt, [
    raw('{not json'),
    raw('null'),
    raw('[1]'),
    raw('"bab-dua"'),
    raw('12'),
    saveOf({ filename: { a: 1 } }),
    saveOf({ filename: 12 }),
    saveOf({ filename: ['bab-dua'] }),
    saveOf({ id: { a: 1 } }),
    saveOf({ filename: 'bab-dua', title: { a: 1 } }),
    saveOf({ filename: 'bab-dua', title: 5 }),
    saveOf({ filename: 'bab-dua', html: { a: 1 } }),
    saveOf({ filename: 'bab-dua', assets: 'p.png' }),
    saveOf({ filename: 'bab-dua', assets: { name: 'p.png' } }),
    saveOf({ filename: 'bab-dua', assets: [null] }),
    saveOf({ filename: 'bab-dua', assets: ['p.png'] }),
    picture({ name: { a: 1 }, data: 'eA==' }),
    picture({ data: 'eA==' }),
    picture({ name: 'p.png', data: { a: 1 } }),
    picture({ name: 'p.png', type: 5, data: 'eA==' }),
  ])
})

withServer('a save that names no document is refused with 400, and "file-identifier" left alone', async ({ attempt }) => {
  // A save with no name used to be taken for the document "file-identifier", which withServer has
  // saved: an empty body, or a body whose names were all left out, wrote over it. The editor always
  // sends a name (src/utils/save-to-server.js).
  const raw = (body) => ({ method: 'POST', target: SAVE, body })
  await assertAllRefused(attempt, [
    // Content-Length 0, with and without a Content-Type.
    raw(''),
    raw(undefined),
    raw('{}'),
    saveOf({}),
    saveOf({ filename: null }),
    saveOf({ filename: null, id: null, title: null }),
    saveOf({ filename: '', id: '', title: '' }),
    saveOf({ title: '   ' }),
  ])
  const message = async (request) => JSON.parse((await attempt(request)).body).message
  assert.match(await message(raw('')), /its body is not JSON/)
  assert.match(await message(saveOf({ filename: null })), /names no document/)

  // One name of the three is enough, as before: the file name, else the id, else the title.
  const byTitle = await attempt(saveOf({ title: 'Bab Tiga' }))
  assert.equal(byTitle.status, 200, byTitle.body)
  assert.equal(JSON.parse(byTitle.body).filename, 'Bab_Tiga')
  const byId = await attempt(saveOf({ filename: '', id: 'bab-empat' }))
  assert.equal(byId.status, 200, byId.body)
  assert.equal(JSON.parse(byId.body).filename, 'bab-empat')
})

withServer('a save under the name of a file in data/ is refused with 400, and the file left alone', async ({ attempt }) => {
  // data/document.html is a file, not a document's folder: a save of that name used to fail part
  // way with a 500 that named the folder the server keeps its documents in.
  const done = await attempt(saveOf({ filename: 'document.html' }))
  assert.equal(done.status, 400, done.body)
  assert.match(JSON.parse(done.body).message, /is a file in the data folder/)
  assert.equal(done.path, false, done.body)
  assert.deepEqual(done.changes, [])
})

withServer('a picture named with 255 characters is saved, and served', async ({ attempt, dataDir }) => {
  // The file a save writes first, beside the picture, used to take the picture's whole name and 46
  // characters more, which no file system takes in one name past a picture named with 209.
  const name = `${'q'.repeat(251)}.png`
  const data = PICTURE.toString('base64')
  const assets = [{ name, type: 'image/png', data }]
  const saved = await attempt(saveOf({ filename: 'bab-dua', assets }))
  assert.equal(saved.status, 200, saved.body)
  assert.deepEqual(await fs.readFile(path.join(dataDir, 'bab-dua', 'assets', name)), PICTURE)
  const served = await attempt({ target: `/api/documents/bab-dua/assets/${name}` })
  assert.equal(served.status, 200, served.body)
  assert.equal(served.body, PICTURE.toString('utf8'))
})

withServer('a failure inside the server answers with its code and names no path', async ({ attempt, dataDir, serverLog }) => {
  // A document folder made by hand with a file where its assets folder goes: the save cannot make
  // the folder, which is the server's failure, not the request's.
  await fs.mkdir(path.join(dataDir, 'by-hand'))
  await fs.writeFile(path.join(dataDir, 'by-hand', 'assets'), 'a file where the folder goes')
  const done = await attempt(saveOf({ filename: 'by-hand' }))
  const answer = JSON.parse(done.body)
  assert.equal(done.status, 500, done.body)
  assert.equal(done.path, false, `the answer names the server's folder: ${done.body}`)
  assert.ok(!answer.message.includes(path.sep), done.body)
  assert.match(answer.code, /^E[A-Z]+$/, done.body)
  assert.ok(answer.message.includes(answer.code), done.body)
  // The detail is in the server's own log, where whoever runs it can read it.
  assert.ok(serverLog().includes(path.join(dataDir, 'by-hand', 'assets')), serverLog())
})
