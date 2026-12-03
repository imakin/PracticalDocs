import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  listDocuments,
  readDocumentAsset,
  readDocumentFolder,
  recoverDocuments,
  removeDocument,
  safeAssetName,
  writeDocument,
} from '../../storage-server/documents.js'

// Every test works in a folder of its own under the system's temporary folder and removes it after.
// Never `storage-server/data`: that is where the writer's own documents live.
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
const withDataDir = (name, body) =>
  test(name, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-storage-test-'))
    try {
      await body(dir)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
const PNG_A = Buffer.from('a first picture')
const PNG_B = Buffer.from('a second picture')
const asset = (name, bytes) => ({ name, type: 'image/png', data: bytes ? bytes.toString('base64') : undefined })
const payload = (extra = {}) => ({
  id: 'bab-satu',
  filename: 'bab-satu',
  title: 'Bab Satu',
  savedAt: '2026-12-01T10:00:00.000Z',
  html: '<div class="pdoc-document"><h1>Pendahuluan</h1><p>Isi.</p></div>',
  pageSettings: { size: { label: 'A4' } },
  profiles: [{ id: 'profile-h1', template: 'BAB {number}\n' }],
  markdownStyles: { h1: { fontSize: '19pt' } },
  ...extra,
})
// checksums.txt as `sha256sum -c` reads it: one `<sha256>  <path>` line per file, itself left out.
const checksumLines = async (dir) =>
  (await fs.readFile(path.join(dir, 'checksums.txt'), 'utf8')).trim().split('\n').map((line) => {
    const [hash, file] = line.split('  ')
    return { hash, file }
  })

withDataDir('a save writes the folder: document.html, settings.json, checksums.txt and the pictures', async (data) => {
  const result = await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_A)])
  const folder = path.join(data, 'bab-satu')
  assert.deepEqual((await fs.readdir(folder)).sort(), ['assets', 'checksums.txt', 'document.html', 'settings.json'])
  assert.deepEqual(await fs.readdir(path.join(folder, 'assets')), ['gambar1.png'])
  assert.deepEqual(await fs.readFile(path.join(folder, 'assets', 'gambar1.png')), PNG_A)
  const html = await fs.readFile(path.join(folder, 'document.html'))
  // Laid out for a person to read (format-html.js): a block's text on its own line, indented.
  assert.match(html.toString(), /<h1>\s*Pendahuluan\s*<\/h1>/)
  assert.equal(result.documentSha256, sha(html), 'the checksum returned is of the bytes on disk')
  assert.deepEqual(result.missing, [])
  assert.deepEqual(result.assets, [{ name: 'gambar1.png', type: 'image/png', sha256: sha(PNG_A), length: PNG_A.length }])
})

withDataDir('settings.json keeps what the editor sent beside the document', async (data) => {
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_A)])
  const settings = JSON.parse(await fs.readFile(path.join(data, 'bab-satu', 'settings.json'), 'utf8'))
  assert.equal(settings.id, 'bab-satu')
  assert.equal(settings.title, 'Bab Satu')
  assert.equal(settings.savedAt, '2026-12-01T10:00:00.000Z')
  assert.deepEqual(settings.pageSettings, { size: { label: 'A4' } })
  assert.deepEqual(settings.profiles, [{ id: 'profile-h1', template: 'BAB {number}\n' }])
  assert.deepEqual(settings.markdownStyles, { h1: { fontSize: '19pt' } })
  assert.equal(settings.assets[0].name, 'gambar1.png')
})

withDataDir('checksums.txt names every file in the folder but itself, with its sha256, as sha256sum -c reads it', async (data) => {
  // Saved twice: on the first save there is no checksums.txt yet to leave out.
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_A), asset('gambar2.png', PNG_B)])
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_A), asset('gambar2.png', PNG_B)])
  const folder = path.join(data, 'bab-satu')
  const lines = await checksumLines(folder)
  assert.deepEqual(lines.map((l) => l.file), ['assets/gambar1.png', 'assets/gambar2.png', 'document.html', 'settings.json'])
  for (const { hash, file } of lines) {
    assert.equal(hash, sha(await fs.readFile(path.join(folder, file))), file)
  }
})

withDataDir('opening a folder gives back the document, and the checksum of document.html as it is on disk', async (data) => {
  await writeDocument(data, 'bab-satu', payload(), [])
  // A hand edit after the save: the checksum read on opening follows the file, not checksums.txt.
  const file = path.join(data, 'bab-satu', 'document.html')
  await fs.appendFile(file, '<p>ditambah tangan</p>\n')
  const opened = await readDocumentFolder(data, 'bab-satu')
  assert.equal(opened.documentSha256, sha(await fs.readFile(file)))
  assert.match(opened.document.html, /ditambah tangan/)
  assert.equal(opened.document.title, 'Bab Satu')
  assert.deepEqual(opened.document.profiles, [{ id: 'profile-h1', template: 'BAB {number}\n' }])
  assert.deepEqual(opened.document.markdownStyles, { h1: { fontSize: '19pt' } })
})

withDataDir('a folder with no settings opens under its own name', async (data) => {
  await fs.mkdir(path.join(data, 'tanpa-setelan'))
  await fs.writeFile(path.join(data, 'tanpa-setelan', 'document.html'), '<p>x</p>')
  const opened = await readDocumentFolder(data, 'tanpa-setelan')
  assert.equal(opened.document.id, 'tanpa-setelan')
  assert.equal(opened.document.title, 'tanpa-setelan')
  assert.deepEqual(opened.document.profiles, [])
})

withDataDir('a picture whose bytes did not change is not written again', async (data) => {
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_A)])
  const file = path.join(data, 'bab-satu', 'assets', 'gambar1.png')
  const longAgo = new Date('2020-01-01T00:00:00Z')
  await fs.utimes(file, longAgo, longAgo)
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_A)])
  assert.equal((await fs.stat(file)).mtime.getTime(), longAgo.getTime(), 'the same bytes leave the file alone')
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_B)])
  assert.deepEqual(await fs.readFile(file), PNG_B, 'new bytes replace it')
})

withDataDir('a picture named without its bytes is kept when the folder has it, and reported missing when it does not', async (data) => {
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_A)])
  const result = await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png'), asset('gambar9.png')])
  assert.deepEqual(await fs.readFile(path.join(data, 'bab-satu', 'assets', 'gambar1.png')), PNG_A)
  assert.deepEqual(result.assets.map((a) => [a.name, a.sha256]), [['gambar1.png', sha(PNG_A)]])
  assert.deepEqual(result.missing, ['gambar9.png'])
})

withDataDir('pictures the save does not name are deleted from the folder', async (data) => {
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_A), asset('gambar2.png', PNG_B)])
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar2.png')])
  assert.deepEqual(await fs.readdir(path.join(data, 'bab-satu', 'assets')), ['gambar2.png'])
  // So a save whose list of pictures is incomplete loses the ones left out: what the list holds is the
  // whole of what the folder keeps.
  await writeDocument(data, 'bab-satu', payload(), [])
  assert.deepEqual(await fs.readdir(path.join(data, 'bab-satu', 'assets')), [])
})

test('a picture name keeps only its own file name, in safe characters', () => {
  assert.equal(safeAssetName('gambar1.png'), 'gambar1.png')
  assert.equal(safeAssetName('../../rahasia.png'), 'rahasia.png')
  assert.equal(safeAssetName('folder/gambar 1 (baru).png'), 'gambar_1_baru_.png')
  assert.equal(safeAssetName('..hidden'), 'hidden')
  assert.equal(safeAssetName('__x.png'), 'x.png')
  assert.equal(safeAssetName(''), 'asset')
  assert.equal(safeAssetName(null, 'image'), 'image')
})

withDataDir('a picture cannot be written or read outside its document\'s assets folder', async (data) => {
  await writeDocument(data, 'bab-satu', payload(), [asset('../../escaped.png', PNG_A)])
  assert.deepEqual(await fs.readdir(path.join(data, 'bab-satu', 'assets')), ['escaped.png'])
  assert.deepEqual((await fs.readdir(data)).sort(), ['bab-satu'])
  const read = await readDocumentAsset(data, 'bab-satu', '../../bab-satu/settings.json')
  assert.equal(read, null, 'a path in the name reads from the assets folder, where there is no such file')
  const picture = await readDocumentAsset(data, 'bab-satu', 'escaped.png')
  assert.deepEqual(picture, { data: PNG_A, name: 'escaped.png' })
})

withDataDir('removing a document removes its folder; a folder that is not a document is left alone', async (data) => {
  await writeDocument(data, 'bab-satu', payload(), [asset('gambar1.png', PNG_A)])
  await fs.mkdir(path.join(data, 'bukan-dokumen'))
  await fs.writeFile(path.join(data, 'bukan-dokumen', 'catatan.txt'), 'x')
  assert.equal(await removeDocument(data, 'bab-satu'), true)
  assert.equal(await removeDocument(data, 'bukan-dokumen'), false)
  assert.equal(await removeDocument(data, 'tidak-ada'), false)
  assert.deepEqual(await fs.readdir(data), ['bukan-dokumen'])
})

withDataDir('the list holds every document folder, newest save first, and nothing else', async (data) => {
  await writeDocument(data, 'lama', payload({ id: 'lama', filename: 'lama', title: 'Lama', savedAt: '2026-01-01T00:00:00.000Z' }), [])
  await writeDocument(data, 'baru', payload({ id: 'baru', filename: 'baru', title: 'Baru', savedAt: '2026-11-30T00:00:00.000Z' }), [])
  await fs.mkdir(path.join(data, 'bukan-dokumen'))
  await fs.writeFile(path.join(data, 'berkas-lepas.txt'), 'x')
  const list = await listDocuments(data)
  assert.deepEqual(list.map((d) => [d.id, d.title]), [['baru', 'Baru'], ['lama', 'Lama']])
})

// A document several times the 512 KiB `fs.writeFile` writes at a time, so that a save of it takes many
// writes, and something read while it is saved can land between two of them.
const { formatHtml } = await import('../../storage-server/format-html.js')
const bigHtml = (word) =>
  `<div class="pdoc-document">${Array.from({ length: 12000 }, (_, i) => `<p>${word} ${i}: ${'kalimat panjang tentang penelitian ini '.repeat(8)}</p>`).join('')}</div>`
const OLD = bigHtml('lama')
const NEW = bigHtml('baru')

withDataDir('a load during a save gets the document as it was or as it is saved, whole', async (data) => {
  await writeDocument(data, 'tesis', payload({ html: OLD }), [])
  const whole = new Set([formatHtml(OLD), formatHtml(NEW)])
  // Saved again and again, and loaded all the while: a load may come before a save or after it, but it
  // must never come in the middle of one.
  const seen = { loads: 0, partial: 0, lengths: new Set() }
  for (let round = 0; round < 6; round += 1) {
    let saving = true
    const save = writeDocument(data, 'tesis', payload({ html: round % 2 ? OLD : NEW }), []).finally(() => {
      saving = false
    })
    while (saving) {
      const { document } = await readDocumentFolder(data, 'tesis')
      seen.loads += 1
      if (!whole.has(document.html)) {
        seen.partial += 1
        seen.lengths.add(document.html.length)
      }
    }
    await save
  }
  assert.ok(seen.loads > 0, 'loads were made during the saves')
  assert.equal(seen.partial, 0, `${seen.partial} of ${seen.loads} loads were neither document: ${[...seen.lengths].slice(0, 4).join(', ')} characters`)
})

withDataDir('document.html read straight from the folder during a save is the old file or the new one, whole', async (data) => {
  await writeDocument(data, 'tesis', payload({ html: OLD }), [])
  const file = path.join(data, 'tesis', 'document.html')
  const whole = new Set([formatHtml(OLD), formatHtml(NEW)])
  // As a person or another program would read it: not through the server, so nothing waits.
  const seen = { reads: 0, partial: 0 }
  for (let round = 0; round < 6; round += 1) {
    let saving = true
    const save = writeDocument(data, 'tesis', payload({ html: round % 2 ? OLD : NEW }), []).finally(() => {
      saving = false
    })
    while (saving) {
      const html = await fs.readFile(file, 'utf8')
      seen.reads += 1
      if (!whole.has(html)) seen.partial += 1
    }
    await save
  }
  assert.ok(seen.reads > 0, 'the file was read during the saves')
  assert.equal(seen.partial, 0, `${seen.partial} of ${seen.reads} reads were neither file`)
})

withDataDir('two saves of one document at once leave the files of one of them, and checksums that match them', async (data) => {
  await writeDocument(data, 'tesis', payload({ html: OLD }), [asset('gambar1.png', PNG_A)])
  await Promise.all([
    writeDocument(data, 'tesis', payload({ html: NEW, savedAt: '2026-12-02T01:00:00.000Z' }), [asset('gambar1.png', PNG_B)]),
    writeDocument(data, 'tesis', payload({ html: OLD, savedAt: '2026-12-02T02:00:00.000Z' }), [asset('gambar2.png', PNG_A)]),
  ])
  const folder = path.join(data, 'tesis')
  const html = await fs.readFile(path.join(folder, 'document.html'), 'utf8')
  const settings = JSON.parse(await fs.readFile(path.join(folder, 'settings.json'), 'utf8'))
  // In the order they were asked for: the second save's files, all of them.
  assert.equal(html, formatHtml(OLD))
  assert.equal(settings.savedAt, '2026-12-02T02:00:00.000Z')
  assert.deepEqual(settings.assets.map((a) => a.name), ['gambar2.png'])
  assert.deepEqual(await fs.readdir(path.join(folder, 'assets')), ['gambar2.png'])
  for (const { hash, file } of await checksumLines(folder)) {
    assert.equal(hash, sha(await fs.readFile(path.join(folder, file))), file)
  }
})

withDataDir('a save leaves no file of its own behind, and removes one a stopped save left', async (data) => {
  await writeDocument(data, 'tesis', payload(), [asset('gambar1.png', PNG_A)])
  const folder = path.join(data, 'tesis')
  // What a server stopped in the middle of writing leaves: a file beside the one it was replacing.
  await fs.writeFile(path.join(folder, '.document.html.writing-0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'), 'setengah')
  await fs.writeFile(path.join(folder, 'assets', '.gambar1.png.writing-0f1e2d3c-4b5a-4968-8778-695a4b3c2d1f'), 'setengah')
  await writeDocument(data, 'tesis', payload(), [asset('gambar1.png', PNG_A)])
  assert.deepEqual((await fs.readdir(folder)).sort(), ['assets', 'checksums.txt', 'document.html', 'settings.json'])
  assert.deepEqual(await fs.readdir(path.join(folder, 'assets')), ['gambar1.png'])
  assert.deepEqual((await checksumLines(folder)).map((l) => l.file), ['assets/gambar1.png', 'document.html', 'settings.json'])
})

// A server killed in the middle of a save, at every point where the save changes the disk.
//
// The save runs in a process of its own, whose file system calls are counted; before the chosen one
// - or half way through writing a file, for a write - it kills itself, as `kill -9` would. What it
// leaves is then opened the three ways the server opens a folder: a load, the next save, and the
// server starting. Each must find the folder as one whole save - the one before, or the one killed
// if its journal was whole - with checksums.txt matching it, and the save's own files gone.
//
// Flushing to the disk matters when the power goes, which a test cannot do, and a killed process
// loses nothing it wrote; so these tests do not wait for flushes. On a busy disk a flush took up to
// 800 ms, and with them the two tests below took 45 s.
const withoutFlushing = async (body) => {
  const handle = await fs.open(new URL(import.meta.url))
  const prototype = Object.getPrototypeOf(handle)
  await handle.close()
  const { sync } = prototype
  prototype.sync = async () => {}
  try {
    await body()
  } finally {
    prototype.sync = sync
  }
}
const DOCUMENTS = new URL('../../storage-server/documents.js', import.meta.url).href
const SAVE_AND_DIE = [
  "import fs from 'node:fs/promises'",
  "import path from 'node:path'",
  'const [documents, dataDir, mode, at, job] = process.argv.slice(1)',
  'const killAt = Number(at)',
  'const calls = []',
  '// Killed, or with mode "fail" the call fails, as on a full disk.',
  'const die = () => {',
  '  if (mode === "fail") throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" })',
  '  process.kill(process.pid, "SIGKILL")',
  '}',
  '// Counts a call that changes the disk; true when it is the one to die at.',
  'const point = (kind, file) => {',
  '  calls.push(kind + " " + path.relative(dataDir, String(file)).replace(/writing-[0-9a-f-]+/, "writing-<id>"))',
  '  return calls.length === killAt',
  '}',
  'for (const name of ["rename", "rm", "unlink", "mkdir", "writeFile", "appendFile", "copyFile", "truncate", "rmdir"]) {',
  '  const original = fs[name]',
  '  fs[name] = (...args) => {',
  '    if (point(name, args[0])) die()',
  '    return original(...args)',
  '  }',
  '}',
  'const open = fs.open',
  'const probe = await open(dataDir, "r")',
  'Object.getPrototypeOf(probe).sync = async () => {}',
  'await probe.close()',
  'fs.open = async (file, flags = "r", ...rest) => {',
  '  if (flags !== "r" && point("open", file)) die()',
  '  const handle = await open(file, flags, ...rest)',
  '  const writeFile = handle.writeFile.bind(handle)',
  '  handle.writeFile = async (data, options) => {',
  '    if (point("write", file)) {',
  '      if (mode === "half") {',
  '        const bytes = Buffer.from(data, typeof options === "string" ? options : options?.encoding)',
  '        await writeFile(bytes.subarray(0, bytes.length >> 1))',
  '      }',
  '      die()',
  '    }',
  '    return writeFile(data, options)',
  '  }',
  '  return handle',
  '}',
  'const { writeDocument, recoverDocuments } = await import(documents)',
  'const { name, payload, assets } = JSON.parse(job)',
  'try {',
  '  if (name) await writeDocument(dataDir, name, payload, assets)',
  '  else await recoverDocuments(dataDir)',
  '} catch (error) {',
  '  process.stdout.write(JSON.stringify({ failed: error.code }))',
  '  process.exit(3)',
  '}',
  'process.stdout.write(JSON.stringify(calls))',
].join('\n')

// Runs a save (or, with no name, the server's start) in its own process, killed at call `killAt`
// (counted from 1), or with mode 'fail' failing there; 0 runs it to the end and gives back every call
// it made.
const saveAndDie = (dataDir, job, killAt = 0, mode = 'before') =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--input-type=module', '-e', SAVE_AND_DIE, DOCUMENTS, dataDir, mode, String(killAt), JSON.stringify(job)],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.on('error', reject)
    child.on('exit', (code, signal) => {
      if (mode === 'fail') {
        if (code === 3 && JSON.parse(out).failed === 'ENOSPC') resolve(null)
        else reject(new Error(`call ${killAt} did not fail the save: ${code} ${signal} ${out}`))
      } else if (killAt && signal !== 'SIGKILL') reject(new Error(`call ${killAt} was not reached: ${code} ${signal}`))
      else if (!killAt && code !== 0) reject(new Error(`the save failed: ${code} ${signal}`))
      else resolve(killAt ? null : JSON.parse(out))
    })
  })

const PNG_C = Buffer.from('the first picture, redrawn')
const PNG_D = Buffer.from('a picture the second save adds')
const PNG_E = Buffer.from('a picture the third save adds')
// The save before (A) and the save killed (B): B changes a.png, adds c.png and drops b.png.
const GENERATIONS = {
  A: { title: 'Generasi A', pictures: { 'a.png': PNG_A, 'b.png': PNG_B } },
  B: { title: 'Generasi B', pictures: { 'a.png': PNG_C, 'c.png': PNG_D } },
  C: { title: 'Generasi C', pictures: {} },
}
const generation = (key, pictures = GENERATIONS[key].pictures) => ({
  name: 'tesis',
  payload: payload({ title: GENERATIONS[key].title, html: `<div class="pdoc-document"><p>${GENERATIONS[key].title}</p></div>` }),
  assets: Object.entries(pictures).map(([name, bytes]) => asset(name, bytes)),
})

// The folder's files a person sees, by their path in it; its hidden ones - a journal, a file being
// written - apart.
const filesOf = async (folder) => {
  const shown = []
  const hidden = []
  for (const entry of await fs.readdir(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    const relative = path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')
    ;(entry.name.startsWith('.') ? hidden : shown).push(relative)
  }
  return { shown: shown.sort(), hidden: hidden.sort() }
}

// Asserts the folder is the whole of one save, `key`, and that checksums.txt is of it.
const assertWhole = async (folder, key, pictures = GENERATIONS[key].pictures, where = '') => {
  const html = await fs.readFile(path.join(folder, 'document.html'), 'utf8')
  assert.match(html, new RegExp(GENERATIONS[key].title), `${where}: document.html is of save ${key}`)
  const settings = JSON.parse(await fs.readFile(path.join(folder, 'settings.json'), 'utf8'))
  assert.equal(settings.title, GENERATIONS[key].title, `${where}: settings.json is of the same save as document.html`)
  const { shown } = await filesOf(folder)
  const names = Object.keys(pictures).sort()
  assert.deepEqual(
    shown.filter((file) => file.startsWith('assets/')),
    names.map((name) => `assets/${name}`),
    `${where}: the pictures are those of save ${key}`,
  )
  for (const name of names) {
    assert.deepEqual(await fs.readFile(path.join(folder, 'assets', name)), pictures[name], `${where}: assets/${name}`)
  }
  assert.deepEqual(
    settings.assets.map((each) => [each.name, each.sha256]).sort(),
    names.map((name) => [name, sha(pictures[name])]),
    `${where}: settings.json lists those pictures`,
  )
  const lines = await checksumLines(folder)
  assert.deepEqual(lines.map((line) => line.file), shown.filter((file) => file !== 'checksums.txt'), `${where}: checksums.txt names every file`)
  for (const { hash, file } of lines) {
    assert.equal(hash, sha(await fs.readFile(path.join(folder, file))), `${where}: checksums.txt for ${file}`)
  }
}

const assertNoOwnFiles = async (folder, where) =>
  assert.deepEqual((await filesOf(folder)).hidden, [], `${where}: no journal and no file being written is left`)

// Every way of opening what a killed save left, each on a copy of it.
const openAfterKill = async (data, killed, expected, where) => {
  const copy = async (as) => {
    const into = path.join(data, as)
    await fs.cp(killed, path.join(into, 'tesis'), { recursive: true })
    return into
  }

  const loaded = await copy('load')
  const opened = await readDocumentFolder(loaded, 'tesis')
  assert.equal(opened.document.title, GENERATIONS[expected].title, `${where}, load: the title`)
  assert.match(opened.document.html, new RegExp(GENERATIONS[expected].title), `${where}, load: the text`)
  await assertWhole(path.join(loaded, 'tesis'), expected, undefined, `${where}, load`)

  const started = await copy('start')
  await recoverDocuments(started)
  await assertWhole(path.join(started, 'tesis'), expected, undefined, `${where}, start`)
  await assertNoOwnFiles(path.join(started, 'tesis'), `${where}, start`)

  // The next save keeps a.png, sent without its bytes, as the folder holds it.
  const saved = await copy('save')
  await writeDocument(saved, 'tesis', generation('C').payload, [asset('a.png'), asset('e.png', PNG_E)])
  const kept = { 'a.png': GENERATIONS[expected].pictures['a.png'], 'e.png': PNG_E }
  await assertWhole(path.join(saved, 'tesis'), 'C', kept, `${where}, next save`)
  await assertNoOwnFiles(path.join(saved, 'tesis'), `${where}, next save`)

  for (const as of ['load', 'start', 'save']) {
    await fs.rm(path.join(data, as), { recursive: true, force: true })
  }
}

withDataDir('a save killed at any point leaves the folder as one whole save, the one before or itself', (data) => withoutFlushing(async () => {
  const before = path.join(data, 'before')
  await writeDocument(before, 'tesis', generation('A').payload, generation('A').assets)
  await assertWhole(path.join(before, 'tesis'), 'A')

  const listed = path.join(data, 'listed')
  await fs.cp(before, listed, { recursive: true })
  const calls = await saveAndDie(listed, generation('B'))
  await assertWhole(path.join(listed, 'tesis'), 'B', undefined, 'not killed')
  // The save is the one it was until its journal is whole, and the next one after.
  const journalWritten = calls.indexOf('write tesis/.save-journal') + 1
  assert.ok(journalWritten > 0, `the save writes a journal: ${calls.join(', ')}`)
  assert.ok(calls.includes('rename tesis/assets/.a.png.writing-<id>'), 'the save writes the changed picture')
  assert.ok(calls.includes('rm tesis/assets/b.png'), 'the save drops the picture it no longer uses')

  let kills = 0
  for (let at = 1; at <= calls.length; at += 1) {
    for (const mode of calls[at - 1].startsWith('write ') ? ['before', 'half'] : ['before']) {
      const killed = path.join(data, 'killed')
      await fs.rm(killed, { recursive: true, force: true })
      await fs.cp(before, killed, { recursive: true })
      await saveAndDie(killed, generation('B'), at, mode)
      kills += 1
      const expected = at > journalWritten ? 'B' : 'A'
      await openAfterKill(data, path.join(killed, 'tesis'), expected, `killed ${mode} ${calls[at - 1]} (${at} of ${calls.length})`)
    }
  }
  assert.ok(kills >= calls.length, `killed at every call: ${kills}`)
}))

withDataDir('the server killed again while it finishes a save still leaves the whole save', (data) => withoutFlushing(async () => {
  const before = path.join(data, 'before')
  await writeDocument(before, 'tesis', generation('A').payload, generation('A').assets)
  const listed = path.join(data, 'listed')
  await fs.cp(before, listed, { recursive: true })
  const calls = await saveAndDie(listed, generation('B'))
  const firstRename = calls.findIndex((call) => call.startsWith('rename ')) + 1
  const lastRename = calls.findLastIndex((call) => call.startsWith('rename ')) + 1

  // Killed with its journal whole: before the first rename, and before the last.
  for (const at of [firstRename, lastRename]) {
    const killed = path.join(data, 'killed')
    await fs.rm(killed, { recursive: true, force: true })
    await fs.cp(before, killed, { recursive: true })
    await saveAndDie(killed, generation('B'), at)

    // Then the server starting, killed at every call it makes.
    const finishing = path.join(data, 'finishing')
    await fs.rm(finishing, { recursive: true, force: true })
    await fs.cp(killed, finishing, { recursive: true })
    const recovery = await saveAndDie(finishing, {})
    await assertWhole(path.join(finishing, 'tesis'), 'B', undefined, `start after a kill at ${calls[at - 1]}`)
    assert.ok(recovery.length > 0, 'the start finishes the save')
    for (let again = 1; again <= recovery.length; again += 1) {
      const twice = path.join(data, 'twice')
      await fs.rm(twice, { recursive: true, force: true })
      await fs.cp(killed, twice, { recursive: true })
      await saveAndDie(twice, {}, again)
      await openAfterKill(data, path.join(twice, 'tesis'), 'B', `killed at ${calls[at - 1]}, then at ${recovery[again - 1]} while starting`)
    }
  }
}))

withDataDir('a journal on the disk without all of its files, as a loss of power can leave one, is not finished', (data) => withoutFlushing(async () => {
  const before = path.join(data, 'before')
  await writeDocument(before, 'tesis', generation('A').payload, generation('A').assets)
  const listed = path.join(data, 'listed')
  await fs.cp(before, listed, { recursive: true })
  const calls = await saveAndDie(listed, generation('B'))
  const firstRename = calls.findIndex((call) => call.startsWith('rename ')) + 1

  // A save flushes its files and its journal together, so the journal can reach the disk and a file
  // it names not: cut short, or not there at all. Nothing was renamed yet.
  const losses = {
    'settings.json cut short': (folder, own) => fs.truncate(path.join(folder, own.find((file) => file.startsWith('.settings.json.'))), 10),
    'the changed picture not there': (folder, own) => fs.rm(path.join(folder, own.find((file) => file.startsWith('assets/.a.png.')))),
    'the journal cut short': (folder) => fs.truncate(path.join(folder, '.save-journal'), 40),
  }
  for (const [loss, make] of Object.entries(losses)) {
    const killed = path.join(data, 'killed')
    await fs.rm(killed, { recursive: true, force: true })
    await fs.cp(before, killed, { recursive: true })
    await saveAndDie(killed, generation('B'), firstRename)
    const folder = path.join(killed, 'tesis')
    const { hidden } = await filesOf(folder)
    assert.ok(hidden.includes('.save-journal'), hidden.join(', '))
    await make(folder, hidden)
    await openAfterKill(data, folder, 'A', loss)
  }
}))

withDataDir('a save that fails part way, as on a full disk, leaves the folder as it was, or finishes', (data) => withoutFlushing(async () => {
  const before = path.join(data, 'before')
  await writeDocument(before, 'tesis', generation('A').payload, generation('A').assets)
  const listed = path.join(data, 'listed')
  await fs.cp(before, listed, { recursive: true })
  const calls = await saveAndDie(listed, generation('B'))
  const journalWritten = calls.indexOf('write tesis/.save-journal') + 1
  for (let at = 1; at <= calls.length; at += 1) {
    const failed = path.join(data, 'failed')
    await fs.rm(failed, { recursive: true, force: true })
    await fs.cp(before, failed, { recursive: true })
    await saveAndDie(failed, generation('B'), at, 'fail')
    const folder = path.join(failed, 'tesis')
    const where = `failed at ${calls[at - 1]}`
    if (at <= journalWritten) {
      // Before its journal was whole: the folder as it was, at once, and nothing of the save left.
      await assertWhole(folder, 'A', undefined, where)
      await assertNoOwnFiles(folder, where)
    } else {
      await openAfterKill(data, folder, 'B', where)
    }
  }
}))

withDataDir('the server finishes a killed save when it starts, before it answers', async (data) => {
  // A copy of the server in a folder of its own, as tests/stack.mjs makes one: the server keeps its
  // documents in the data/ beside its server.js.
  const server = path.join(data, 'server')
  const here = new URL('../../storage-server/', import.meta.url)
  await fs.mkdir(path.join(server, 'data'), { recursive: true })
  for (const file of await fs.readdir(here)) {
    if (file.endsWith('.js') || file === 'package.json') {
      await fs.copyFile(new URL(file, here), path.join(server, file))
    }
  }
  const dataDir = path.join(server, 'data')
  await writeDocument(dataDir, 'tesis', generation('A').payload, generation('A').assets)
  const listed = path.join(data, 'listed')
  await fs.cp(dataDir, listed, { recursive: true })
  const all = await saveAndDie(listed, generation('B'))
  // Killed between the rename of document.html and that of settings.json: the gap this closes.
  const between = all.indexOf('rename tesis/.settings.json.writing-<id>')
  assert.ok(between > 0 && all[between - 1] === 'rename tesis/.document.html.writing-<id>', all.join(', '))
  await saveAndDie(dataDir, generation('B'), between + 1)
  assert.match(await fs.readFile(path.join(dataDir, 'tesis', 'document.html'), 'utf8'), /Generasi B/)
  assert.equal(JSON.parse(await fs.readFile(path.join(dataDir, 'tesis', 'settings.json'), 'utf8')).title, 'Generasi A', 'killed with the new text and the old settings')

  const started = spawn(process.execPath, ['server.js'], {
    cwd: server,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  try {
    await new Promise((resolve, reject) => {
      started.stdout.on('data', (chunk) => String(chunk).includes('running') && resolve())
      started.on('exit', (code) => reject(new Error(`the server stopped: ${code}`)))
    })
  } finally {
    started.kill()
  }
  await assertWhole(path.join(dataDir, 'tesis'), 'B', undefined, 'after the server started')
  await assertNoOwnFiles(path.join(dataDir, 'tesis'), 'after the server started')
})
