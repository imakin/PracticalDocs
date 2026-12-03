import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  listDocuments,
  readDocumentAsset,
  readDocumentFolder,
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
