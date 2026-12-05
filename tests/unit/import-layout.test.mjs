/**
 * The importer's tables, pictures, captions, footnotes, page breaks, sections and page setup, from
 * the same fixtures as .docx, .odt and .doc (tests/import/fixtures, made by make-fixtures.mjs).
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import test from 'node:test'

import { unzipSync } from 'fflate'

import { FORMATS, fixture, imported, read, skipDoc } from '../import/helpers.mjs'

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
const near = (value, expected, within = 0.02) => Math.abs(value - expected) <= within

for (const format of FORMATS) {
  const skip = skipDoc(format)

  test(`${format}: a table keeps its header row, merged cells, widths, shading and borders`, { skip }, async () => {
    const result = await imported('tables', format)
    const { all, text, style } = read(result)
    const [table, plain] = all('table')
    const cells = all('td', table).concat(all('th', table))
    const cell = (words) => cells.find((c) => text(c) === words)
    assert.deepEqual(all('th', table).map(text), ['Name', 'Value', 'Note'])
    assert.equal(all('tr', table).length, 5)
    assert.equal(cell('Spans two rows').getAttribute('rowspan'), '2')
    assert.equal(cell('Spans two columns').getAttribute('colspan'), '2')
    assert.equal(cell('Spans two columns').getAttribute('colwidth'), '100,200')
    assert.deepEqual(all('col', table).map((c) => c.getAttribute('style')), ['width: 100px;', 'width: 200px;', 'width: 300px;'])
    assert.match(style(cell('Name')), /background-color: #d9e2f3/)
    assert.match(style(cell('Alpha')), /border-top: 0\.5pt solid #000000/)
    assert.match(style(cell('A red border')), /border-bottom: [\d.]+pt double #ff0000/)
    // A list and a picture inside cells stay inside them.
    const listed = cells.find((c) => all('ul', c).length)
    assert.deepEqual(all('li', listed).map(text), ['Listed one', 'Listed two'])
    assert.ok(cells.some((c) => all('img', c).length === 1))
    // A table with no borders in the source shows none, not the editor's default grid.
    assert.ok(all('td', plain).every((c) => /border-top: none/.test(style(c))))
    // A cell's own paragraphs follow Table Text; a list in a cell keeps its list's style.
    const own = all('p', table).filter((p) => p.parentNode.tagName !== 'li')
    assert.ok(own.length >= 10 && own.every((p) => p.getAttribute('class') === 'pdoc-profile-table-text'))
  })

  test(`${format}: pictures keep their bytes, size and alignment; one alone or floating is a block`, { skip }, async () => {
    const result = await imported('pictures', format)
    const { all, text, style } = read(result)
    const figures = all('figure')
    assert.equal(figures.length, 3)
    const img = (i) => all('img', figures[i])[0]
    const size = (i) => [Number(img(i).getAttribute('width')), Number(img(i).getAttribute('height'))]
    assert.ok(near(size(0)[0], 120, 0.5) && near(size(0)[1], 80, 0.5), JSON.stringify(size(0)))
    assert.ok(near(size(1)[0], 96, 0.5), JSON.stringify(size(1)), 'the floating picture is a block')
    assert.match(style(figures[0]), /justify-content: center/)
    assert.match(style(figures[2]), /justify-content: flex-end/)
    // Every picture's file is in the assets, under the name the HTML uses, with the source's bytes.
    for (const figure of [...figures, ...all('inline-img')]) {
      const src = all('img', figure)[0].getAttribute('src')
      const name = decodeURIComponent(src.replace('./assets/', ''))
      assert.ok(result.assets.some((asset) => asset.name === name), name)
    }
    // A .doc is not a zip; its pictures are the .docx fixture's, which LibreOffice saved it from.
    const source = unzipSync(fs.readFileSync(fixture('pictures', format === 'doc' ? 'docx' : format)))
    const media = Object.entries(source).filter(([name]) => /^(word\/media|Pictures)\/.+\.(png|jpe?g)$/i.test(name))
    const kept = new Set(result.assets.map((asset) => sha256(asset.bytes)))
    assert.ok(media.length >= 3, `${media.length} pictures in the source`)
    for (const [name, bytes] of media) assert.ok(kept.has(sha256(bytes)), `${name} is kept byte for byte`)
    // The EMF drawing is a PNG a browser can draw, cut to the picture, not a page.
    const drawing = result.assets.find((asset) => asset.name === decodeURIComponent(img(2).getAttribute('src').replace('./assets/', '')))
    assert.equal(drawing.type, 'image/png')
    assert.equal(drawing.bytes.subarray(1, 4).toString(), 'PNG')
    const width = drawing.bytes.readUInt32BE(16)
    const height = drawing.bytes.readUInt32BE(20)
    assert.ok(width >= 100 && width <= 130 && height >= 65 && height <= 90, `${width}x${height}`)
  })

  test(`${format}: a picture inside a sentence stays in its sentence, as the editor's inline picture`, { skip }, async () => {
    const result = await imported('pictures', format)
    const { all, text } = read(result)
    const sentence = all('p').find((p) => text(p).startsWith('Text before'))
    assert.equal(text(sentence), 'Text before text after.')
    const inline = all('inline-img', sentence)
    assert.equal(inline.length, 1)
    // The editor reads an inline picture's source and size from the <img> inside it.
    const inner = all('img', inline[0])[0]
    assert.ok(near(Number(inner.getAttribute('width')), 80, 0.5) && near(Number(inner.getAttribute('height')), 50, 0.5))
    assert.equal(inline[0].getAttribute('src'), inner.getAttribute('src'))
    assert.ok(result.assets.some((asset) => `./assets/${encodeURIComponent(asset.name)}` === inner.getAttribute('src')))
  })

  test(`${format}: captions become figure and table captions, numbered by the editor as the source numbers them`, { skip }, async () => {
    const result = await imported('captions', format)
    const { all, text } = read(result)
    const captions = all('p').filter((p) => /^pdoc-profile-(figure|table|s-caption-unnumbered)$/.test(p.getAttribute('class') || ''))
    assert.deepEqual(
      captions.map((p) => [p.getAttribute('class'), text(p)]),
      [
        // The label and the number leave the text: the profile draws them.
        ['pdoc-profile-figure', 'A red square'],
        ['pdoc-profile-table', 'Numbers'],
        // In the generic Caption style, with no field and no number: a caption of its own, unnumbered.
        ['pdoc-profile-s-caption-unnumbered', 'Measurements, below their table'],
      ],
    )
    assert.deepEqual(result.numbers.map((n) => [n.kind, n.source, n.editor]), [['figure', 'Figure 1:', 'Figure 1:'], ['table', 'Table 1:', 'Table 1:']])
    const profile = (id) => result.profiles.find((p) => p.id === id)
    assert.deepEqual([profile('profile-figure').enabled, profile('profile-figure').template], [true, 'Figure {number}:'])
    assert.deepEqual([profile('profile-table').enabled, profile('profile-table').template], [true, 'Table {number}:'])
  })

  test(`${format}: a caption in the generic style under a table, where no caption is numbered, is the table's`, { skip }, async () => {
    const result = await imported('caption-under-table', format)
    const { all, text } = read(result)
    const caption = all('p').find((p) => text(p) === 'Measured values')
    assert.equal(caption.getAttribute('class'), 'pdoc-profile-table')
    // Its profile numbers nothing, as the source numbers nothing.
    assert.equal(result.profiles.find((p) => p.id === 'profile-table').enabled, false)
    assert.deepEqual(result.numbers, [])
  })

  test(`${format}: footnotes and an endnote become the editor's footnotes, in order, with their text`, { skip }, async () => {
    const result = await imported('footnotes', format)
    const { all, text, inNotes } = read(result)
    const refs = all('a').filter((a) => a.getAttribute('class') === 'pdoc-node-footnote-ref')
    assert.deepEqual(refs.map(text), ['[1]', '[2]', '[3]', '[4]'])
    const list = all('ol').find((ol) => ol.getAttribute('class') === 'pdoc-node-footnotes')
    const items = all('li', list)
    assert.deepEqual(items.map(text), ['The first note.', 'A note with bold text.', 'The third note.', 'An endnote.'])
    // Each reference and its footnote share an id, and the reference's number is its place.
    refs.forEach((ref, i) => {
      assert.equal(ref.getAttribute('data-fn-id'), items[i].getAttribute('data-fn-id'))
      assert.equal(items[i].getAttribute('id'), `fn:${i + 1}`)
      assert.equal(ref.parentNode.getAttribute('id'), `fnref:${i + 1}`)
    })
    assert.ok(all('b', list).some((b) => text(b) === 'bold'), 'formatting inside a note is kept')
    assert.ok(all('p').filter((p) => !inNotes(p)).every((p) => !text(p).startsWith(' ')))
    assert.equal(list.parentNode.getAttribute('class'), 'pdoc-document', 'the list is the last block of the document')
  })

  test(`${format}: page breaks, a break inside a paragraph, and a landscape section`, { skip }, async () => {
    const result = await imported('breaks-and-sections', format)
    const { all, text } = read(result)
    const blocks = [...all('div').find((d) => d.getAttribute('class') === 'pdoc-document').childNodes].filter((n) => n.nodeType === 1)
    const shape = blocks
      .map((b) =>
        b.tagName !== 'div'
          ? text(b)
          : b.getAttribute('class') === 'pdoc-node-column-container'
            ? `COLUMNS ${all('div', b).filter((c) => c.getAttribute('class') === 'pdoc-node-column').map(text).join(' | ')}`
            : 'BREAK',
      )
      // LibreOffice keeps the paragraph that held the page break as an empty one.
      .filter((t) => t !== '')
    assert.deepEqual(shape, [
      'Page one.',
      'BREAK',
      'Page two, after a page break.',
      'Before a break inside a paragraph.',
      'BREAK',
      'After it, on page four.',
      'BREAK',
      'A paragraph that starts its own page.',
      'The last paragraph of the portrait section.',
      'BREAK',
      'A landscape section with other margins and roman page numbers.',
      'Its last paragraph.',
      // The continuous section in two columns is the editor's columns block; with no column break in
      // it, its one paragraph fills the first column.
      'COLUMNS A continuous section in two columns. | ',
    ])
    const breaks = all('div').filter((d) => d.getAttribute('class') === 'pdoc-page-break')
    assert.ok(breaks.every((b) => /^[a-z0-9]{4}$/.test(b.getAttribute('data-break-id'))))
    assert.equal(new Set(breaks.map((b) => b.getAttribute('data-break-id'))).size, breaks.length)
    const section = breaks[3]
    assert.equal(section.getAttribute('data-section-orientation'), 'landscape')
    assert.deepEqual(JSON.parse(section.getAttribute('data-section-margin')), { top: 2, right: 2, bottom: 2, left: 2 })
    assert.equal(section.getAttribute('data-section-format'), 'roman-lower')
    assert.equal(section.getAttribute('data-section-start-at'), '1')
    assert.equal(section.getAttribute('data-section-size'), null, 'the paper is still A4, turned')
    assert.ok(breaks.slice(0, 3).every((b) => !b.getAttribute('data-section-orientation')))
    assert.deepEqual(result.pageSettings.size, { label: 'A4', width: 21, height: 29.7 })
    assert.equal(result.pageSettings.orientation, 'portrait')
    assert.deepEqual(result.pageSettings.margin, { top: 2.54, right: 2.54, bottom: 2.54, left: 2.54 })
  })

  test(`${format}: page size, margins and a page number in the footer`, { skip }, async () => {
    const result = await imported('page-setup', format)
    assert.deepEqual(result.pageSettings.size, { label: 'Custom', width: 21.59, height: 27.94 })
    assert.equal(result.pageSettings.orientation, 'portrait')
    assert.deepEqual(result.pageSettings.margin, { top: 2.54, right: 2.54, bottom: 2.54, left: 2.54 })
    assert.equal(result.pageSettings.pageNumber.enabled, true)
    assert.equal(result.pageSettings.pageNumber.position, 'bottom-center')
    assert.equal(result.pageSettings.pageNumber.format, 'numeric')
  })
}

test('odt: a page whose header and footer spacing is not dynamic keeps it inside the margins', async () => {
  // LibreOffice's own pages put the space under a header on top of its height; it places this page's
  // text 2 + 0.5 + 0.3 cm from the top and 3 + 0.5 + 0.3 cm from the bottom.
  const result = await imported('native-page', 'odt')
  assert.deepEqual(result.pageSettings.margin, { top: 2.8, right: 2.5, bottom: 3.8, left: 2.5 })
  assert.equal(result.pageSettings.pageNumber.enabled, true)
  assert.equal(result.pageSettings.pageNumber.position, 'bottom-center')
})
