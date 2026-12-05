/**
 * The import command line: it writes a document folder exactly as the storage server's own save
 * does, through a temporary data folder or a throwaway server of its own, never the writer's; it
 * refuses what it should refuse and leaves nothing behind when it does.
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

import { readDocumentFolder } from '../../storage-server/documents.js'
import { importDocument } from '../../tools/import/index.mjs'
import { SaveError, checkName, nameAndTitle, saveToServer, storedFilename } from '../../tools/import/write.mjs'
import { ED, fixture } from '../import/helpers.mjs'

const CLI = path.join(ED, 'tools', 'import', 'cli.mjs')
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 180000 })
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
const tempDir = (label) => fs.mkdtemp(path.join(os.tmpdir(), `pdoc-import-${label}-`))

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

test('imports into a data folder as the server saves: every checksum holds and nothing is left over', async (t) => {
  const data = await tempDir('data')
  t.after(() => fs.rm(data, { recursive: true, force: true }))
  const run = cli(fixture('everything', 'docx'), '--data', data)
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /Imported everything\.docx \(docx\) as "Everything_fixture", titled "Everything fixture"/)
  assert.match(run.stdout, /4 headings, 24 paragraphs, 1 table, 3 pictures, 2 equations, 1 chart, 1 text box, 1 footnote, 2 page breaks/)
  assert.match(run.stdout, /Dropped or changed:\n {2}- tables of contents replaced by the editor's own: 1/)

  const folder = path.join(data, 'Everything_fixture')
  const files = await snapshot(folder)
  assert.deepEqual(Object.keys(files).sort(), ['assets/image1.png', 'assets/image2.png', 'checksums.txt', 'document.html', 'settings.json'])
  const lines = (await fs.readFile(path.join(folder, 'checksums.txt'), 'utf8')).trim().split('\n')
  assert.equal(lines.length, 4)
  for (const line of lines) {
    const [hash, name] = line.split(/ {2}/)
    assert.equal(hash, files[name], `${name} matches checksums.txt`)
  }

  const { document, assets, documentSha256 } = await readDocumentFolder(data, 'Everything_fixture')
  assert.equal(documentSha256, files['document.html'])
  assert.equal(document.title, 'Everything fixture')
  assert.ok(document.html.startsWith('<style data-pdoc-profiles>'))
  assert.match(document.html, /<div class="pdoc-document">/)
  assert.match(document.html, /<h1 class="pdoc-profile-h1">\s*Introduction\s*<\/h1>/)
  assert.deepEqual(document.pageSettings.size, { label: 'A4', width: 21, height: 29.7 })
  assert.ok(document.profiles.some((profile) => profile.id === 'profile-paragraph'))
  assert.deepEqual(assets.map((asset) => [asset.name, asset.sha256]).sort(), [
    ['image1.png', files['assets/image1.png']],
    ['image2.png', files['assets/image2.png']],
  ])
})

test('without --data or --server, or with both, it stops with its usage and writes nothing', async (t) => {
  const data = await tempDir('usage')
  t.after(() => fs.rm(data, { recursive: true, force: true }))
  for (const args of [
    [fixture('headings', 'docx')],
    [fixture('headings', 'docx'), '--data', data, '--server', 'http://127.0.0.1:9'],
    [fixture('headings', 'docx'), fixture('lists', 'docx'), '--data', data],
    [fixture('headings', 'docx'), '--data'],
    [fixture('headings', 'docx'), '--data', data, '--colour'],
  ]) {
    const run = cli(...args)
    assert.equal(run.status, 2, `${args.join(' ')}: ${run.stderr}`)
    assert.match(run.stderr, /Usage:/)
  }
  assert.deepEqual(await fs.readdir(data), [])
})

test('an existing document is refused and left as it was, and replaced with --replace', async (t) => {
  const data = await tempDir('replace')
  t.after(() => fs.rm(data, { recursive: true, force: true }))
  assert.equal(cli(fixture('headings', 'docx'), '--data', data, '--name', 'same').status, 0)
  const before = await snapshot(data)
  const refused = cli(fixture('lists', 'docx'), '--data', data, '--name', 'same')
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /A document named "same" already exists .* Use --replace/)
  assert.deepEqual(await snapshot(data), before, 'not one byte changed')

  const replaced = cli(fixture('lists', 'docx'), '--data', data, '--name', 'same', '--replace')
  assert.equal(replaced.status, 0, replaced.stderr)
  const { document } = await readDocumentFolder(data, 'same')
  assert.match(document.html, /Bullet one/)
  assert.doesNotMatch(document.html, /Introduction/)
})

test('a folder that is not a document, a missing data folder, a missing file and a non-document are refused', async (t) => {
  const data = await tempDir('refuse')
  t.after(() => fs.rm(data, { recursive: true, force: true }))
  await fs.mkdir(path.join(data, 'notes'))
  await fs.writeFile(path.join(data, 'notes', 'keep.txt'), 'mine')
  const stranger = cli(fixture('headings', 'docx'), '--data', data, '--name', 'notes', '--replace')
  assert.equal(stranger.status, 1)
  assert.match(stranger.stderr, /is not a document folder/)
  assert.deepEqual(await fs.readdir(path.join(data, 'notes')), ['keep.txt'])

  assert.equal(cli(fixture('headings', 'docx'), '--data', path.join(data, 'missing')).status, 1)
  assert.equal(cli(path.join(data, 'missing.docx'), '--data', data).status, 1)
  const text = path.join(data, 'plain.docx')
  await fs.writeFile(text, 'not a document')
  const plain = cli(text, '--data', data)
  assert.equal(plain.status, 1)
  assert.match(plain.stderr, /is not a Word \(\.docx, \.doc\) or OpenDocument \(\.odt\) text document/)
  assert.deepEqual((await fs.readdir(data)).sort(), ['notes', 'plain.docx'])
  // A name of dots alone would be the folder above the data folder.
  assert.equal(cli(fixture('headings', 'docx'), '--data', data, '--name', '..').status, 1)
})

test('name and title agree as the editor\'s save makes them agree, so its first Save writes back here', async (t) => {
  const data = await tempDir('name')
  t.after(() => fs.rm(data, { recursive: true, force: true }))
  const settings = async (name) => JSON.parse(await fs.readFile(path.join(data, name, 'settings.json'), 'utf8'))
  // The file's own title names it.
  assert.equal(cli(fixture('headings', 'odt'), '--data', data).status, 0)
  assert.equal((await settings('Headings_fixture')).title, 'Headings fixture')
  // A title given names it.
  assert.equal(cli(fixture('headings', 'odt'), '--data', data, '--title', 'My Thesis (final)').status, 0)
  assert.equal((await settings('My_Thesis_final')).title, 'My Thesis (final)')
  // A name given is the title too.
  assert.equal(cli(fixture('headings', 'odt'), '--data', data, '--name', 'bab-1').status, 0)
  assert.equal((await settings('bab-1')).title, 'bab-1')
  // A name and a title that the editor would save apart are refused before anything is written.
  const before = await fs.readdir(data)
  const disagree = cli(fixture('headings', 'odt'), '--data', data, '--name', 'x', '--title', 'Not x')
  assert.equal(disagree.status, 2)
  assert.match(disagree.stderr, /The editor saves a document titled "Not x" as "Not_x", not "x"/)
  assert.deepEqual(await fs.readdir(data), before)
  // Every name made agrees with the editor's for its title.
  for (const name of await fs.readdir(data)) assert.equal(storedFilename((await settings(name)).title), name)
  assert.deepEqual(nameAndTitle({ name: 'a b', fallbackTitle: 'file' }), { name: 'a_b', title: 'a b' })
  assert.deepEqual(nameAndTitle({ fallbackTitle: 'thesis.enc' }), { name: 'thesis', title: 'thesis.enc' })
})

test('the naming rule is the editor\'s: the same as storedFilename in src/utils/save-to-server.js', async () => {
  // That module imports through the editor's @/ paths, which Node cannot follow, so its rule is read
  // from its text.
  const source = await fs.readFile(path.join(ED, 'src', 'utils', 'save-to-server.js'), 'utf8')
  const suffixes = source.match(/const TRIMMED_SUFFIXES = (\[[^\]]*\])/)
  const body = source.match(/export const storedFilename = \(title\) => \{\n([\s\S]*?)\n\}\n/)
  assert.ok(suffixes && body, 'storedFilename is still in save-to-server.js')
  const editorName = new Function('title', `const TRIMMED_SUFFIXES = ${suffixes[1]}\n${body[1]}`)
  for (const title of ['Laporan Uji Impor', 'thesis.enc', 'A.JSON', 'x.umodoc', '  spaced  ', '', 'naïve café', '..', 'a/b', '__x__']) {
    assert.equal(storedFilename(title), editorName(title), JSON.stringify(title))
  }
})

test('with --replace, a link planted in the data folder is refused and never written through', async (t) => {
  const data = await tempDir('link')
  const outside = await tempDir('outside')
  t.after(() => Promise.all([data, outside].map((dir) => fs.rm(dir, { recursive: true, force: true }))))
  // A document folder elsewhere, and a link to it inside the data folder.
  assert.equal(cli(fixture('headings', 'docx'), '--data', outside, '--name', 'target').status, 0)
  await fs.symlink(path.join(outside, 'target'), path.join(data, 'target'))
  const before = await snapshot(outside)
  const run = cli(fixture('lists', 'docx'), '--data', data, '--name', 'target', '--replace')
  assert.equal(run.status, 1)
  assert.match(run.stderr, /is a symbolic link; nothing was written/)
  assert.deepEqual(await snapshot(outside), before, 'the folder the link points at is unchanged')
  // The same for a link in place of a document's assets folder.
  assert.equal(cli(fixture('headings', 'docx'), '--data', data, '--name', 'own').status, 0)
  await fs.rm(path.join(data, 'own', 'assets'), { recursive: true })
  await fs.symlink(outside, path.join(data, 'own', 'assets'))
  assert.equal(cli(fixture('pictures', 'docx'), '--data', data, '--name', 'own', '--replace').status, 1)
  assert.deepEqual(await snapshot(outside), before)
})


test('the report lists each number that differs, each on a line of its own', async (t) => {
  const data = await tempDir('places')
  t.after(() => fs.rm(data, { recursive: true, force: true }))
  const run = cli(fixture('test-track/uji2', 'docx'), '--data', data)
  assert.equal(run.status, 0, run.stderr)
  const lines = run.stdout.split('\n')
  const at = lines.findIndex((line) => line.includes('numbers the editor draws differently from the source: 4'))
  assert.ok(at >= 0, run.stdout)
  const listed = lines.slice(at + 1, at + 5).map((line) => line.trim())
  assert.deepEqual(listed.map((line) => line.replace(/^paragraph \d+: /, '').replace(/ \(level 1 shown as .*\)$/, '')), [
    'the source shows "I.1", the editor "1.1"',
    'the source shows "I.2", the editor "1.2"',
    'the source shows "II.1", the editor "2.1"',
    'a reference to "Gambar 1" shows the caption\'s separator too: "Gambar 1:"',
  ])
})

test('--json prints the result, the report and where it was saved', async (t) => {
  const data = await tempDir('json')
  t.after(() => fs.rm(data, { recursive: true, force: true }))
  const run = cli(fixture('dropped', 'docx'), '--data', data, '--json')
  assert.equal(run.status, 0, run.stderr)
  const result = JSON.parse(run.stdout)
  assert.equal(result.format, 'docx')
  assert.equal(result.saved.name, 'Dropped_fixture')
  assert.equal(result.title, 'Dropped fixture')
  assert.deepEqual(result.report.map((entry) => entry.key).sort(), ['comment', 'textWrap', 'trackedDeletion', 'trackedInsertion'])
})

// A throwaway storage server: a copy of storage-server's files in a temporary folder with an empty
// data folder, as tests/stack.mjs makes one, on a port the system hands out.
const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })

// The server has started when it says it is running on its port. Another test's server may take
// that port between the probe and this one, and then this one exits: it is started again on another.
const startServer = async (dir) => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = await freePort()
    const server = spawn(process.execPath, ['server.js'], { cwd: dir, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] })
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
    if (started) return { server, port }
    server.kill()
  }
  throw new Error('the throwaway storage server did not start')
}

// A copy of storage-server's code in a temporary folder, with no documents yet.
const serverCopy = async (label) => {
  const dir = await tempDir(label)
  for (const name of await fs.readdir(path.join(ED, 'storage-server'))) {
    if (name.endsWith('.js') || name === 'package.json') {
      await fs.copyFile(path.join(ED, 'storage-server', name), path.join(dir, name))
    }
  }
  return dir
}

test('every name the importer gives is one the server saves under that same name', async (t) => {
  // Held to the server by what it does, not by its text, which changes: a save through a running
  // server under each name, and the folder it made is the name.
  const dir = await serverCopy('names')
  const { server, port } = await startServer(dir)
  t.after(async () => {
    server.kill()
    await fs.rm(dir, { recursive: true, force: true })
  })
  const result = await importDocument(fixture('headings', 'docx'))
  const titles = ['thesis', 'My Thesis (final)', 'bab-1.v2', '__x__', '', '   ', 'a//b', 'naïve café', '测试文档', 'Laporan Uji Impor', 'draft.enc', 'Bab 1: Pendahuluan', '..', '.hidden', '...', 'x'.repeat(256)]
  const given = []
  for (const title of titles) {
    const { name } = nameAndTitle({ title })
    try {
      checkName(name)
    } catch (error) {
      // Refused here, before anything is written or sent: names of dots, and one too long for a folder.
      assert.ok(error instanceof SaveError, JSON.stringify(title))
      continue
    }
    given.push(name)
    await saveToServer(`http://127.0.0.1:${port}`, name, result, { replace: true })
  }
  assert.equal(given.length, 12, 'the names of dots and the one too long are the only ones refused')
  const folders = (await fs.readdir(path.join(dir, 'data'), { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  assert.deepEqual(folders.sort(), [...new Set(given)].sort())
})

test('--server saves through a running server, which then serves the document and its pictures', async (t) => {
  const dir = await serverCopy('server')
  const { server, port } = await startServer(dir)
  t.after(async () => {
    server.kill()
    await fs.rm(dir, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${port}`
  // When a step fails, it says how: the command's exit, signal and error, or the request's cause and
  // whether this test's own server is still running.
  const how = (run) => `exit ${run.status}, signal ${run.signal}, ${run.error?.message || 'no error'}: ${run.stderr}`
  // Each request on a connection of its own. The command line runs synchronously between requests,
  // and on a busy machine for longer than the server keeps an idle connection open: a pooled one was
  // closed under the next request ("other side closed").
  const get = (url) =>
    new Promise((resolve, reject) => {
      http
        .get(url, { agent: false }, (response) => {
          const chunks = []
          response.on('data', (chunk) => chunks.push(chunk))
          response.on('end', () => resolve({ headers: response.headers, body: Buffer.concat(chunks) }))
        })
        .on('error', (error) =>
          reject(new Error(`${url}: ${error.message}; the server ${server.exitCode === null ? 'is running' : `exited with ${server.exitCode}`}`)),
        )
    })
  const json = async (url) => JSON.parse((await get(url)).body.toString('utf8'))

  const run = cli(fixture('pictures', 'docx'), '--server', `${base}/api/documents/save`, '--name', 'served')
  assert.equal(run.status, 0, how(run))
  assert.match(run.stdout, /as "served", titled "served", on http:\/\/127\.0\.0\.1/)
  const loaded = await json(`${base}/api/documents/load?id=served`)
  assert.equal(loaded.success, true)
  assert.match(loaded.document.html, /<figure data-type="image"/)
  const picture = await get(`${base}/api/documents/served/assets/image1.png`)
  assert.equal(picture.headers['content-type'], 'image/png')
  assert.ok(picture.body.length > 0)
  // The server wrote it into its own data folder, with checksums that hold.
  const folder = path.join(dir, 'data', 'served')
  const files = await snapshot(folder)
  for (const line of (await fs.readFile(path.join(folder, 'checksums.txt'), 'utf8')).trim().split('\n')) {
    const [hash, name] = line.split(/ {2}/)
    assert.equal(hash, files[name], name)
  }

  const again = cli(fixture('pictures', 'docx'), '--server', base, '--name', 'served')
  assert.equal(again.status, 1, how(again))
  assert.match(again.stderr, /already exists on http:\/\/127\.0\.0\.1/)
  const replace = cli(fixture('lists', 'docx'), '--server', base, '--name', 'served', '--replace')
  assert.equal(replace.status, 0, how(replace))
  const replaced = await json(`${base}/api/documents/load?id=served`)
  assert.match(replaced.document.html, /Bullet one/)

  const nobody = cli(fixture('lists', 'docx'), '--server', 'http://127.0.0.1:9', '--name', 'x')
  assert.equal(nobody.status, 1, how(nobody))
  assert.match(nobody.stderr, /did not answer/)

  // A name of dots, or one that starts with a dot, is refused here, before anything is sent: the
  // server's own rule let ".." through, to the folder above its data folder, before the editor's
  // 177a74b.
  const before = await snapshot(path.join(dir, 'data'))
  const beforeAbove = (await fs.readdir(dir)).sort()
  for (const bad of ['..', '.', '...', '.hidden']) {
    const refused = cli(fixture('lists', 'docx'), '--server', base, '--name', bad)
    assert.equal(refused.status, 1, `${bad}: ${how(refused)}`)
    assert.match(refused.stderr, /cannot be a document name/, bad)
  }
  assert.deepEqual(await snapshot(path.join(dir, 'data')), before)
  assert.deepEqual((await fs.readdir(dir)).sort(), beforeAbove, 'nothing was written beside the data folder')
})
