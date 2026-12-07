/**
 * The storage server's import route, POST /api/documents/import: a .docx, .odt or .doc file sent as the
 * body is imported with tools/import's own code and saved as a document folder the editor opens and
 * saves back to; what it cannot take is refused with a reason, and nothing is written then.
 *
 * Every server here is a throwaway copy of storage-server's code in a temporary folder, with a `tools`
 * link beside it as the checkout has, its own empty data folder and its own TMPDIR. Never
 * `storage-server/data`, where the writer's documents live.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { storedFilename } from '../../tools/import/write.mjs'
import { ED, fixture, hasSoffice } from '../import/helpers.mjs'

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
const tempDir = (label) => fs.mkdtemp(path.join(os.tmpdir(), `pdoc-import-route-${label}-`))
const MB = 1024 * 1024

const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })

/**
 * A server copy started on a free port: `{ port, data, tmp, root }`, stopped and removed after the test.
 * `tools: false` leaves the importer out; `env` is added to the server's environment.
 */
const startServer = async (t, { tools = true, env = {} } = {}) => {
  const root = await tempDir('server')
  const dir = path.join(root, 'server')
  const tmp = path.join(root, 'tmp')
  await fs.mkdir(dir)
  await fs.mkdir(tmp)
  for (const name of await fs.readdir(path.join(ED, 'storage-server'))) {
    if (name.endsWith('.js') || name === 'package.json') {
      await fs.copyFile(path.join(ED, 'storage-server', name), path.join(dir, name))
    }
  }
  if (tools) await fs.symlink(path.join(ED, 'tools'), path.join(root, 'tools'))
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = await freePort()
    const server = spawn(process.execPath, ['server.js'], {
      cwd: dir,
      env: { ...process.env, ...env, PORT: String(port), TMPDIR: tmp },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let log = ''
    server.stderr.on('data', (chunk) => (log += chunk))
    const started = await new Promise((resolve) => {
      let said = ''
      const timer = setTimeout(() => resolve(false), 30000)
      server.stdout.on('data', (chunk) => {
        said += chunk
        if (said.includes(`running on http://localhost:${port}`)) {
          clearTimeout(timer)
          resolve(true)
        }
      })
      server.on('exit', () => {
        clearTimeout(timer)
        resolve(false)
      })
    })
    if (started) {
      t.after(async () => {
        server.kill()
        await fs.rm(root, { recursive: true, force: true })
      })
      return { port, root, data: path.join(dir, 'data'), tmp, log: () => log }
    }
    server.kill()
  }
  throw new Error('the throwaway storage server did not start')
}

// A request of its own connection each time: a pooled one closed by the server between two requests
// failed a request with "other side closed".
const send = (port, method, target, body = null, headers = {}) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, method, path: target, agent: false, headers: body ? { 'Content-Type': 'application/octet-stream', ...headers } : headers },
      (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json = null
          try {
            json = JSON.parse(text)
          } catch {}
          resolve({ status: response.statusCode, json, text })
        })
      },
    )
    request.on('error', reject)
    request.end(body)
  })

const query = (params) =>
  Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')
const importFile = async (server, file, params = {}) =>
  send(server.port, 'POST', `/api/documents/import?${query({ file: path.basename(file), ...params })}`, await fs.readFile(file))
const finishHeld = (server, held, params = {}) =>
  send(server.port, 'POST', `/api/documents/import?${query({ held, ...params })}`)

// Every file under a folder with its sha256, to show a refusal changed nothing.
const snapshot = async (dir) => {
  const out = {}
  const walk = async (current, prefix) => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`)
      else out[`${prefix}${entry.name}`] = sha256(await fs.readFile(full))
    }
  }
  await walk(dir, '')
  return out
}

// No answer says where the server keeps its documents or its temporary files.
const noPaths = (server, answer) => {
  for (const place of [server.data, server.root, server.tmp, ED, os.tmpdir()]) {
    assert.ok(!answer.text.includes(place), `the answer names ${place}: ${answer.text}`)
  }
}

test('a .docx is imported as a document folder the server opens, named as the editor names its title', async (t) => {
  const server = await startServer(t)
  const answer = await importFile(server, fixture('everything', 'docx'))
  assert.equal(answer.status, 200, answer.text)
  noPaths(server, answer)
  const { json } = answer
  assert.equal(json.success, true)
  // The file's own title, and the name the editor's Save gives that title: the first Save goes back here.
  assert.equal(json.title, 'Everything fixture')
  assert.equal(json.name, 'Everything_fixture')
  assert.equal(json.name, storedFilename(json.title))
  assert.equal(json.format, 'docx')
  assert.equal(json.counts.headings, 4)
  assert.equal(json.counts.tables, 1)
  assert.ok(json.report.some((entry) => entry.key === 'tocEntries' && entry.message && entry.count === 1), JSON.stringify(json.report))

  const folder = path.join(server.data, json.name)
  const html = await fs.readFile(path.join(folder, 'document.html'))
  assert.equal(json.documentSha256, sha256(html))
  const loaded = await send(server.port, 'GET', `/api/documents/load?id=${json.name}`)
  assert.equal(loaded.status, 200)
  assert.equal(loaded.json.document.title, 'Everything fixture')
  assert.equal(loaded.json.documentSha256, json.documentSha256)
  const listed = await send(server.port, 'GET', '/api/documents/list')
  assert.deepEqual(listed.json.documents.map((doc) => doc.filename), ['Everything_fixture'])
  // The pictures went into the folder, and the server serves them.
  const picture = loaded.json.assets[0]
  assert.ok(picture, 'the document has pictures')
  const served = await send(server.port, 'GET', `/api/documents/${json.name}/assets/${picture.name}`)
  assert.equal(served.status, 200)
})

test('the route writes what the command line writes: the same document.html and the same pictures', async (t) => {
  const server = await startServer(t)
  const answer = await importFile(server, fixture('everything', 'odt'), { title: 'Same import' })
  assert.equal(answer.status, 200, answer.text)
  assert.equal(answer.json.name, 'Same_import')

  const data = await tempDir('cli')
  t.after(() => fs.rm(data, { recursive: true, force: true }))
  const run = spawnSync(process.execPath, [path.join(ED, 'tools', 'import', 'cli.mjs'), fixture('everything', 'odt'), '--data', data, '--title', 'Same import'], {
    encoding: 'utf8',
    timeout: 180000,
  })
  assert.equal(run.status, 0, run.stderr)
  const byRoute = await snapshot(path.join(server.data, 'Same_import'))
  const byCli = await snapshot(path.join(data, 'Same_import'))
  // settings.json holds the time of the save, and checksums.txt its checksum.
  for (const each of [byRoute, byCli]) {
    delete each['settings.json']
    delete each['checksums.txt']
  }
  assert.deepEqual(byRoute, byCli)
})

test('a title given with the file names the document, as the editor names it', async (t) => {
  const server = await startServer(t)
  const answer = await importFile(server, fixture('captions', 'docx'), { title: 'Bab 2 Tinjauan Pustaka' })
  assert.equal(answer.status, 200, answer.text)
  assert.equal(answer.json.title, 'Bab 2 Tinjauan Pustaka')
  assert.equal(answer.json.name, 'Bab_2_Tinjauan_Pustaka')
  const settings = JSON.parse(await fs.readFile(path.join(server.data, 'Bab_2_Tinjauan_Pustaka', 'settings.json'), 'utf8'))
  assert.equal(settings.title, 'Bab 2 Tinjauan Pustaka')
})

test('a taken name is not replaced unasked: the import waits for Replace, or a copy under a free title', async (t) => {
  const server = await startServer(t)
  // The second file's document.html, under another name: it does not hold its name or title.
  const reference = await importFile(server, fixture('columns', 'docx'), { title: 'Reference' })
  const columnsHtml = reference.json.documentSha256
  const first = await importFile(server, fixture('captions', 'docx'), { title: 'Taken' })
  assert.equal(first.status, 200, first.text)
  assert.notEqual(first.json.documentSha256, columnsHtml)
  const before = await snapshot(server.data)

  const second = await importFile(server, fixture('columns', 'docx'), { title: 'Taken' })
  assert.equal(second.status, 409, second.text)
  noPaths(server, second)
  assert.equal(second.json.code, 'EEXISTS')
  assert.equal(second.json.name, 'Taken')
  assert.equal(second.json.replaceable, true)
  assert.equal(second.json.suggestedTitle, 'Taken copy')
  assert.equal(second.json.suggestedName, 'Taken_copy')
  assert.match(second.json.message, /'Taken' already exists/)
  assert.deepEqual(await snapshot(server.data), before, 'nothing was written')

  // Replace: the held import is saved over the document, without the file being sent again.
  const replaced = await finishHeld(server, second.json.held, { replace: '1' })
  assert.equal(replaced.status, 200, replaced.text)
  assert.equal(replaced.json.name, 'Taken')
  assert.equal(replaced.json.documentSha256, columnsHtml, 'the folder now holds the second file')
  assert.equal(sha256(await fs.readFile(path.join(server.data, 'Taken', 'document.html'))), columnsHtml)

  // A held import is finished once.
  const again = await finishHeld(server, second.json.held, { replace: '1' })
  assert.equal(again.status, 410, again.text)
  assert.equal(again.json.code, 'EIMPORTGONE')

  // A copy: the suggested title, and the document of the taken name stays as it is.
  const third = await importFile(server, fixture('captions', 'docx'), { title: 'Taken' })
  assert.equal(third.status, 409)
  assert.equal(third.json.suggestedTitle, 'Taken copy')
  const kept = await snapshot(path.join(server.data, 'Taken'))
  const copy = await finishHeld(server, third.json.held, { title: third.json.suggestedTitle })
  assert.equal(copy.status, 200, copy.text)
  assert.equal(copy.json.name, 'Taken_copy')
  assert.equal(copy.json.title, 'Taken copy')
  assert.deepEqual(await snapshot(path.join(server.data, 'Taken')), kept)

  // The next copy's suggestion skips the copy now there.
  const fourth = await importFile(server, fixture('captions', 'docx'), { title: 'Taken' })
  assert.equal(fourth.json.suggestedTitle, 'Taken copy 2')
  // A title given for the copy that is taken too is asked about again.
  const taken = await finishHeld(server, fourth.json.held, { title: 'Taken copy' })
  assert.equal(taken.status, 409, taken.text)
  assert.equal(taken.json.name, 'Taken_copy')
  assert.equal(taken.json.suggestedTitle, 'Taken copy copy')
})

test('a folder of that name that is not a document is never replaced, even when Replace is asked', async (t) => {
  const server = await startServer(t)
  await fs.mkdir(path.join(server.data, 'Captions_fixture'))
  await fs.writeFile(path.join(server.data, 'Captions_fixture', 'notes.txt'), 'the writer\'s own file')
  const before = await snapshot(server.data)
  const answer = await importFile(server, fixture('captions', 'docx'), { replace: '1' })
  assert.equal(answer.status, 409, answer.text)
  noPaths(server, answer)
  assert.equal(answer.json.code, 'ENOTDOCUMENT')
  assert.equal(answer.json.replaceable, false)
  const forced = await finishHeld(server, answer.json.held, { replace: '1' })
  assert.equal(forced.status, 409, forced.text)
  assert.deepEqual(await snapshot(server.data), before)
})

test('two imports of one name at once: one is saved, the other asks', async (t) => {
  const server = await startServer(t)
  const [a, b] = await Promise.all([
    importFile(server, fixture('captions', 'docx'), { title: 'At once' }),
    importFile(server, fixture('columns', 'docx'), { title: 'At once' }),
  ])
  assert.deepEqual([a.status, b.status].sort(), [200, 409], `${a.text}\n${b.text}`)
})

test('imports run one at a time: two sent at once never run LibreOffice side by side', async (t) => {
  // A stand-in for soffice that takes a second and writes down when it starts and ends.
  const bin = await tempDir('slow-soffice')
  t.after(() => fs.rm(bin, { recursive: true, force: true }))
  const log = path.join(bin, 'runs.log')
  const soffice = path.join(bin, 'soffice')
  await fs.writeFile(soffice, `#!/bin/sh\necho start >> '${log}'\nsleep 1\necho end >> '${log}'\nexit 3\n`, { mode: 0o755 })
  const server = await startServer(t, { env: { SOFFICE: soffice } })
  const answers = await Promise.all([importFile(server, fixture('captions', 'doc')), importFile(server, fixture('columns', 'doc'))])
  assert.deepEqual(answers.map((a) => a.status), [422, 422], answers.map((a) => a.text).join('\n'))
  assert.deepEqual((await fs.readFile(log, 'utf8')).trim().split('\n'), ['start', 'end', 'start', 'end'])
})

test('no more than two imports wait for an answer: the oldest is dropped', async (t) => {
  const server = await startServer(t)
  assert.equal((await importFile(server, fixture('captions', 'docx'))).status, 200)
  const waiting = []
  for (let i = 0; i < 3; i += 1) waiting.push((await importFile(server, fixture('captions', 'docx'))).json.held)
  assert.equal((await finishHeld(server, waiting[0], { title: 'One' })).status, 410)
  assert.equal((await finishHeld(server, waiting[1], { title: 'Two' })).status, 200)
  assert.equal((await finishHeld(server, waiting[2], { title: 'Three' })).status, 200)
})

test('refused with a reason, and nothing written: not a document, empty, too large, a bad name', async (t) => {
  const server = await startServer(t)
  const notes = path.join(server.root, 'notes.docx')
  await fs.writeFile(notes, 'plain text, named as a Word file')

  const wrong = await importFile(server, notes)
  assert.equal(wrong.status, 415, wrong.text)
  assert.equal(wrong.json.code, 'EIMPORTTYPE')
  assert.equal(wrong.json.message, 'notes.docx is not a Word (.docx, .doc) or OpenDocument (.odt) text document.')

  const empty = await send(server.port, 'POST', '/api/documents/import?file=empty.docx', Buffer.alloc(0))
  assert.equal(empty.status, 400, empty.text)
  assert.equal(empty.json.code, 'EIMPORTEMPTY')

  // One byte more than the largest file taken. The whole file is read, so the client gets the answer.
  const large = await send(server.port, 'POST', '/api/documents/import?file=large.docx', Buffer.alloc(64 * MB + 1))
  assert.equal(large.status, 413, large.text)
  assert.equal(large.json.code, 'EIMPORTSIZE')
  assert.equal(large.json.message, 'large.docx is larger than 64 MB, the largest file this server imports.')

  for (const title of ['.hidden', 'x'.repeat(300)]) {
    const named = await importFile(server, fixture('captions', 'docx'), { title })
    assert.equal(named.status, 400, named.text)
    assert.equal(named.json.code, 'ENAME')
    assert.match(named.json.message, /^The import is refused: '.*' cannot be a document name/)
  }
  for (const answer of [wrong, empty, large]) noPaths(server, answer)
  assert.deepEqual(await fs.readdir(server.data), [])
  assert.deepEqual(await fs.readdir(server.tmp), [], 'no temporary file is left')
})

test('without LibreOffice a .doc is refused with the reason, and a .docx or .odt says what was estimated', async (t) => {
  const server = await startServer(t, { env: { SOFFICE: path.join(os.tmpdir(), 'no-such-folder', 'soffice') } })
  const doc = await importFile(server, fixture('captions', 'doc'))
  assert.equal(doc.status, 422, doc.text)
  noPaths(server, doc)
  assert.equal(doc.json.code, 'ENOSOFFICE')
  assert.equal(
    doc.json.message,
    'captions.doc is a .doc file, which this server reads with LibreOffice, and LibreOffice is not installed on it. Save the file as .docx or .odt and import that.',
  )
  assert.deepEqual(await fs.readdir(server.data), [])

  // Without LibreOffice to lay out the page, the margins are estimated, and the report says so as
  // the command line's does.
  const odt = await importFile(server, fixture('headers-footers', 'odt'))
  assert.equal(odt.status, 200, odt.text)
  const estimated = odt.json.report.find((entry) => entry.key === 'bandsNotMeasured')
  assert.ok(estimated, JSON.stringify(odt.json.report))
  assert.match(estimated.message, /not laid out by LibreOffice: the margins are estimated/)
})

test('a LibreOffice that fails is reported by its exit code, its output going to the server\'s log, never its folders', async (t) => {
  // A stand-in for soffice that fails and prints what it was given, which names the temporary folder
  // the importer made for it, under the server's TMPDIR.
  const bin = await tempDir('soffice')
  t.after(() => fs.rm(bin, { recursive: true, force: true }))
  const soffice = path.join(bin, 'soffice')
  await fs.writeFile(soffice, '#!/bin/sh\necho "cannot convert $*" >&2\nexit 3\n', { mode: 0o755 })
  const server = await startServer(t, { env: { SOFFICE: soffice } })
  const answer = await importFile(server, fixture('captions', 'doc'))
  assert.equal(answer.status, 422, answer.text)
  assert.equal(answer.json.code, 'EIMPORTFAILED')
  assert.equal(answer.json.message, "captions.doc could not be imported: LibreOffice stopped with code 3. Its output is in the storage server's log.")
  assert.match(server.log(), /cannot convert .*--convert-to docx/, 'the output is in the server\'s log')
  noPaths(server, answer)
  assert.deepEqual(await fs.readdir(server.data), [])
  assert.deepEqual(await fs.readdir(server.tmp), [], 'its temporary folder is removed')
})

test('a .doc is imported through LibreOffice, and its temporary files go', { skip: !hasSoffice && 'LibreOffice (soffice) is not installed' }, async (t) => {
  const server = await startServer(t)
  const answer = await importFile(server, fixture('captions', 'doc'))
  assert.equal(answer.status, 200, answer.text)
  assert.equal(answer.json.format, 'doc')
  assert.equal(answer.json.name, 'Captions_fixture')
  assert.ok(await fs.stat(path.join(server.data, 'Captions_fixture', 'document.html')))
  assert.deepEqual(await fs.readdir(server.tmp), [], 'LibreOffice\'s folder is removed')
})

test('a server without the importer beside it says so, and still saves', async (t) => {
  const server = await startServer(t, { tools: false })
  const answer = await importFile(server, fixture('captions', 'docx'))
  assert.equal(answer.status, 501, answer.text)
  noPaths(server, answer)
  assert.equal(answer.json.code, 'EIMPORTER')
  const saved = await send(
    server.port,
    'POST',
    '/api/documents/save',
    Buffer.from(JSON.stringify({ filename: 'still-saves', title: 'still-saves', html: '<p>x</p>' })),
    { 'Content-Type': 'application/json' },
  )
  assert.equal(saved.status, 200, saved.text)
})
