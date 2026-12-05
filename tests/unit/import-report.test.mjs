/**
 * What an import drops or changes is named in its report, every kind that occurs in the file and
 * nothing that does not (coord/import-design.md: nothing is dropped silently). One case per fixture
 * and format; where the formats differ, the reason is LibreOffice's, written beside it.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { ImportError, importDocument } from '../../tools/import/index.mjs'
import { MissingSofficeError, convertWithSoffice } from '../../tools/import/soffice.mjs'
import { FORMATS, fixture, imported, read, reportKeys, skipDoc } from '../import/helpers.mjs'

const EXPECTED = {
  headings: () => [],
  paragraphs: () => ['hiddenText', 'indentRounded', 'leftIndent'],
  'text-styles': () => ['internalLink', 'smallCaps'],
  lists: () => [],
  // The header cells have no first-line indent; Table Text has the indent most cells have.
  tables: () => ['indentRounded'],
  // An .odt keeps a PNG of the EMF drawing beside it, which a browser draws as it is.
  pictures: (format) => (format === 'odt' ? ['textWrap'] : ['metafile', 'textWrap']),
  footnotes: () => ['endnote'],
  captions: () => [],
  // LibreOffice splits the paragraph holding a page break and gives its second half no indent.
  'breaks-and-sections': (format) => (format === 'docx' ? ['columnsFlow'] : ['columnsFlow', 'indentRounded']),
  'page-setup': () => ['headerFooter'],
  dropped: () => ['comment', 'textWrap', 'trackedDeletion', 'trackedInsertion'],
  // LibreOffice loses the drop capital and the table's centring when it reads the .doc it wrote (its
  // .docx of it says jc left), so there is neither to report.
  'dropped-more': (format) =>
    [
      'cellAlignment', 'deepHeading', 'fieldsAsText', 'indentRounded', 'noteMark', 'pageDecoration',
      'paragraphBorder', 'tabStops', 'textEffects', 'underlineStyle',
    ].concat(format === 'doc' ? [] : ['dropCap', 'tableAlignment']),
  // A reference to "Gambar 1.2" shows the caption's separator too; LibreOffice's .odt and .doc show
  // the captions' chapter as its name.
  numbering: () => ['numberDiffers'],
  equations: () => [],
  'headers-footers': () => ['firstPageNumber', 'headerFooter'],
  drawings: () => ['textWrap'],
  columns: (format) => (format === 'docx' ? ['columnsFlow'] : ['columnsFlow', 'indentRounded']),
  'page-extras': () => ['pageDecoration'],
  // The Quote's left and right indents are dropped; the reference to "Figure 1" shows its ":".
  everything: (format) =>
    format === 'odt'
      ? ['leftIndent', 'numberDiffers', 'textWrap', 'tocEntries']
      : ['leftIndent', 'metafile', 'numberDiffers', 'textWrap', 'tocEntries'],
}

for (const format of FORMATS) {
  const skip = skipDoc(format)
  for (const [name, expected] of Object.entries(EXPECTED)) {
    test(`${format}: ${name} reports exactly what it drops or changes`, { skip }, async () => {
      const result = await imported(name, format)
      assert.deepEqual([...new Set(reportKeys(result))], expected(format).sort())
      for (const entry of result.report) {
        assert.ok(entry.message && entry.count >= 1, JSON.stringify(entry))
      }
    })
  }

  test(`${format}: what the dropped fixture drops is gone, and what the editor can hold is there`, { skip }, async () => {
    const result = await imported('dropped', format)
    const { all, text } = read(result)
    assert.deepEqual(all('p').map(text), [
      'A text box is anchored here.',
      'A shape is anchored here.',
      'Commented text.',
      'Kept inserted text.',
      'An equation: .',
    ])
    // The text box is the editor's, the shape a picture, the equation math.
    assert.ok(all('text-box').some((box) => text(box) === 'Text in a box'))
    assert.ok(all('img').some((img) => /drawing\d+\.png/.test(img.getAttribute('src'))))
    assert.ok(all('span').some((span) => span.getAttribute('data-type') === 'inline-math' && span.getAttribute('data-latex') === 'x+y=z'))
    assert.ok(!result.html.includes('A reviewer comment'))
    assert.ok(!result.html.includes('deleted'))
    // The comment's loss is reported where it was: at the paragraph it comments on.
    assert.equal(result.report.find((entry) => entry.key === 'comment')?.first, 'paragraph 3')
  })
}

test('without LibreOffice, an EMF picture is kept as it is and the report says a browser cannot show it', async () => {
  const result = await importDocument(fixture('pictures', 'docx'), { soffice: '/nonexistent/soffice' })
  assert.ok(reportKeys(result).includes('metafileKept'))
  assert.ok(!reportKeys(result).includes('metafile'))
  assert.ok(result.assets.some((asset) => asset.name === 'image4.emf' && asset.type === 'image/x-emf'))
})

test('without LibreOffice, a .doc is refused with a message that says what is missing', async () => {
  await assert.rejects(importDocument(fixture('lists', 'doc'), { soffice: '/nonexistent/soffice' }), (error) => {
    assert.ok(error instanceof MissingSofficeError)
    assert.match(error.message, /LibreOffice \(soffice\) is needed to import \.doc files/)
    return true
  })
})

test('a file that is not a text document is refused by what it holds, not by its name', async () => {
  await assert.rejects(importDocument(Buffer.from('plain text, not a document'), { filename: 'notes.docx' }), ImportError)
  // A zip that is neither a .docx nor an .odt.
  const { zipSync, strToU8 } = await import('fflate')
  await assert.rejects(importDocument(Buffer.from(zipSync({ 'a.txt': strToU8('x') })), { filename: 'a.odt' }), ImportError)
  // A .docx named .odt is still read as a .docx.
  const renamed = await importDocument(fixture('headings', 'docx'), { filename: 'headings.odt' })
  assert.equal(renamed.format, 'docx')
})

test('odt: the LibreOffice-native page reports its header text, and nothing else', async () => {
  const result = await imported('native-page', 'odt')
  assert.deepEqual(reportKeys(result), ['headerFooter'])
})

test('a LibreOffice that hangs is stopped at the time limit, with every process it started', async (t) => {
  // A stand-in for soffice: like the real one, it starts a child that does the work, and the child
  // hangs. Stopping the stand-in alone left the child holding the import's pipes until it ended.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdoc-import-hung-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const marker = `${41 + Math.random()}`.slice(0, 8)
  const stand = path.join(dir, 'soffice')
  await fs.writeFile(stand, `#!/bin/sh\nsleep ${marker} &\nwait\n`, { mode: 0o755 })
  const started = Date.now()
  await assert.rejects(
    convertWithSoffice([['a.doc', Buffer.from('x')]], 'docx', { soffice: stand, timeout: 700 }),
    /did not finish within 0\.7 s and was stopped/,
  )
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`)
  await new Promise((resolve) => setTimeout(resolve, 300))
  const left = spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).stdout.split('\n').filter((line) => line.trim() === `sleep ${marker}`)
  assert.deepEqual(left, [], 'the hung child is gone too')
})
