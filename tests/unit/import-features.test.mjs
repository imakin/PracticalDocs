/**
 * What round 3 of the importer keeps that the first version dropped or froze, each in the editor's
 * own form: numbering and cross-references, equations, headers and footers, text boxes, drawings and
 * charts, columns, page colour, line numbers and watermark; and test-track's own documents.
 * Each in .docx, .odt and .doc; where the formats differ, the reason is LibreOffice's, beside it.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { importDocument } from '../../tools/import/index.mjs'
import { decodePng } from '../../tools/import/soffice.mjs'
import { FIXTURES, FORMATS, fixture, imported, read, reportKeys, skipDoc } from '../import/helpers.mjs'

const png = (asset) => [asset.bytes.readUInt32BE(16), asset.bytes.readUInt32BE(20)]
const assetOf = (result, src) => result.assets.find((asset) => `./assets/${encodeURIComponent(asset.name)}` === src)

for (const format of FORMATS) {
  const skip = skipDoc(format)

  test(`${format}: a thesis's numbering becomes the editor's: BAB I, 1.1, Gambar 1.1, an unnumbered chapter`, { skip }, async () => {
    const result = await imported('numbering', format)
    const { all, text, cls } = read(result)
    const headings = all('*').filter((el) => /^h[1-3]$/.test(el.tagName)).map((h) => [h.tagName, text(h), cls(h)[0]])
    assert.deepEqual(headings, [
      ['h1', 'KATA PENGANTAR', 'pdoc-profile-h1-plain'],
      ['h1', 'PENDAHULUAN', 'pdoc-profile-h1'],
      ['h2', 'Latar Belakang', 'pdoc-profile-h2'],
      ['h3', 'Rumusan', 'pdoc-profile-h3'],
      ['h1', 'TINJAUAN PUSTAKA', 'pdoc-profile-h1'],
      ['h2', 'Dasar Teori', 'pdoc-profile-h2'],
      ['h2', 'Teori Kedua', 'pdoc-profile-h2'],
    ])
    // What the editor draws, which is what Word shows.
    assert.deepEqual(result.numbers.map((n) => n.editor), [
      'BAB I', '1.1', '1.1.1', 'Gambar 1.1:', 'Gambar 1.2:', 'BAB II', '2.1', '2.2', 'Gambar 2.1:', 'Tabel 2.1:',
    ])
    if (format === 'docx') {
      assert.ok(result.numbers.every((n) => n.source === n.editor), JSON.stringify(result.numbers))
    } else {
      // LibreOffice shows the captions' chapter field as the chapter's name in the .odt and the
      // .doc it made ("Gambar PENDAHULUAN.1"), and its .doc loses the restart per chapter: the
      // differences are the captions', each reported.
      assert.ok(result.numbers.filter((n) => n.kind === 'heading').every((n) => n.source === n.editor), JSON.stringify(result.numbers))
      assert.ok(result.numbers.filter((n) => n.kind !== 'heading').every((n) => n.source !== n.editor))
      assert.ok(reportKeys(result).includes('numberDiffers'))
    }
    // Every number that differs is in the report, the first with both numbers, and so is each of the
    // two references that shows a caption's separator ("Gambar 1.2:", "Tabel 2.1:").
    const differs = result.report.find((entry) => entry.key === 'numberDiffers')
    const differing = result.numbers.filter((n) => n.source !== n.editor)
    assert.equal(differs.count, differing.length + 2)
    if (differing.length) {
      assert.equal(differs.first, `${differing[0].where}: the source shows "${differing[0].source}", the editor "${differing[0].editor}"`)
    }
    const profile = (id) => result.profiles.find((p) => p.id === id)
    assert.deepEqual([profile('profile-h1').style, profile('profile-h1').template], ['roman-upper', 'BAB {number}'])
    assert.deepEqual([profile('profile-h2').template, profile('profile-h3').template], ['{number}', '{number}'])
    assert.equal(profile('profile-h1-plain').enabled, false)
    assert.equal(profile('profile-figure').template, 'Gambar {h1}.{number}:')
    assert.equal(profile('profile-table').template, 'Tabel {h1}.{number}:')
    // The captions' own words stay; the numbers are the profile's.
    const captions = all('p').filter((p) => /^pdoc-profile-(figure|table)$/.test(p.getAttribute('class') || '')).map(text)
    assert.deepEqual(captions, ['Diagram pertama', 'Diagram kedua', 'Diagram bab dua', 'Data bab dua'])
  })

  test(`${format}: references to captions and headings become the editor's cross-references`, { skip }, async () => {
    const result = await imported('numbering', format)
    const { all } = read(result)
    const refs = all('a').filter((a) => a.getAttribute('data-type') === 'cross-reference')
    assert.deepEqual(
      refs.map((a) => [a.getAttribute('data-display-mode'), a.getAttribute('data-target-type')]),
      [['label', 'paragraph'], ['title', 'heading'], ['label', 'paragraph']],
    )
    // Each points at a block that carries its id: the second figure's caption, the chapter, the table's.
    const byId = (id) => all('*').find((el) => el.getAttribute('data-reference-id') === id)
    const targets = refs.map((a) => byId(a.getAttribute('data-target-id')))
    assert.deepEqual(
      targets.map((el) => [el?.tagName, (el?.textContent || '').replace(/\s+/g, ' ').trim()]),
      [['p', 'Diagram kedua'], ['h1', 'PENDAHULUAN'], ['p', 'Data bab dua']],
    )
  })

  test(`${format}: equations become the editor's math, as LaTeX`, { skip }, async () => {
    const result = await imported('equations', format)
    const { all } = read(result)
    const math = all('*')
      .filter((el) => /-math$/.test(el.getAttribute('data-type') || ''))
      .map((el) => [el.getAttribute('data-type'), el.getAttribute('data-latex')])
    const expected = {
      docx: [
        ['inline-math', 'E=m{c}^{2}'],
        ['block-math', '\\frac{a+b}{2}=\\sqrt{x}'],
        ['block-math', '\\sum_{i=1}^{n} {x}_{i}'],
        ['inline-math', '\\sin {\\theta}+\\hat{y}\\le\\alpha'],
        ['block-math', '\\left[\\begin{matrix}1 & 0 \\\\ 0 & 1\\end{matrix}\\right]'],
      ],
      // LibreOffice's own formulas, as MathML.
      odt: [
        ['inline-math', 'E=m{c}^{2}'],
        ['block-math', '\\frac{a+b}{2}=\\sqrt{x}'],
        ['block-math', '\\sum_{i=1}^{n}{x}_{i}'],
        ['inline-math', '\\sin \\theta+\\hat{y}\\le\\alpha'],
        ['block-math', '[\\begin{matrix}1 & 0 \\\\ 0 & 1\\end{matrix}]'],
      ],
      // LibreOffice writes "E=mc" as plain text, and loses the hat, in the .doc it makes.
      doc: [
        ['inline-math', '{\\text{E=mc}}^{2}'],
        ['block-math', '\\frac{a+b}{2}=\\sqrt{x}'],
        ['block-math', '\\sum_{i=1}^{n} {x}_{i}'],
        ['inline-math', '\\sin \\theta+y\\le\\alpha'],
        ['block-math', '\\left[\\begin{matrix}1 & 0 \\\\ 0 & 1\\end{matrix}\\right]'],
      ],
    }
    assert.deepEqual(math, expected[format])
    assert.ok(!reportKeys(result).includes('equationPart'), 'every construct had a rule')
  })

  test(`${format}: a display equation in a paragraph with words stands on its own line`, { skip }, async () => {
    const result = await imported('equation-display', format)
    const { all, text } = read(result)
    const math = all('*').filter((el) => /-math$/.test(el.getAttribute('data-type') || ''))
    if (format === 'docx') {
      // Word draws an m:oMathPara on a line of its own, between the words before and after it.
      assert.deepEqual(math.map((el) => [el.getAttribute('data-type'), el.getAttribute('data-latex')]), [['block-math', 'a+b=c']])
      assert.deepEqual(all('p').map(text), ['Words before a display equation,', 'and words after it.', 'The end.'])
    } else {
      // LibreOffice reads it as a formula in the line of its paragraph, which it centres, and the
      // .odt and .doc it makes hold it so.
      assert.deepEqual(math.map((el) => [el.getAttribute('data-type'), el.getAttribute('data-latex')]), [['inline-math', 'a+b=c']])
    }
  })

  test(`${format}: headers and footers become the editor's page numbers, words and all`, { skip }, async () => {
    const result = await imported('headers-footers', format)
    const { all } = read(result)
    const number = result.pageSettings.pageNumber
    assert.deepEqual([number.enabled, number.position, number.template, number.format], [true, 'bottom-center', 'Halaman {number} dari {total}', 'numeric'])
    const section = all('div').find((d) => d.getAttribute('data-section-format'))
    assert.deepEqual(
      ['position', 'template', 'format', 'start-at'].map((name) => section.getAttribute(`data-section-${name}`)),
      ['bottom-right', '{number}', 'roman-lower', '1'],
    )
    // A header and a footer within Word's margins: the text starts where it does in the .docx. In the
    // .odt LibreOffice made, each band has a least height and dynamic spacing, which shrinks as its
    // one line of text takes the room, so the margins stay as they are.
    assert.deepEqual(result.pageSettings.margin, { top: 2.54, right: 2.54, bottom: 2.54, left: 2.54 })
    // The title page shows no number, and the header holds words: neither has an editor feature.
    assert.ok(reportKeys(result).includes('firstPageNumber'))
    assert.ok(reportKeys(result).includes('headerFooter'))
  })

  test(`${format}: text boxes, shapes, charts and cropped pictures keep their look`, { skip }, async () => {
    const result = await imported('drawings', format)
    const { all, text } = read(result)
    const boxes = all('text-box')
    assert.ok(boxes.some((box) => text(box) === 'Isi kotak teks'), 'the text box is the editor\'s, with its words')
    // The chart is the editor's chart, from the data the source keeps.
    const chart = all('echarts')[0]
    assert.ok(chart, 'a chart node')
    const options = JSON.parse(chart.getAttribute('chart-options'))
    assert.equal(options.title.text, 'Hasil per tahun')
    assert.deepEqual(options.xAxis.data, ['Alfa', 'Beta', 'Gama'])
    assert.deepEqual(options.series.map((s) => [s.name, s.type, s.data]), [['2025', 'bar', [4, 7, 5]], ['2026', 'bar', [6, 3, 8]]])
    // The shape, the cropped picture and the old VML oval are pictures LibreOffice drew, at their size.
    const drawn = [...all('figure'), ...all('inline-img')]
      .map((el) => all('img', el)[0] || el)
      .map((img) => assetOf(result, img.getAttribute('src')))
      .filter((asset) => asset && /^drawing\d+\.png$/.test(asset.name))
    const sizes = drawn.map(png)
    assert.ok(sizes.some(([w, h]) => Math.abs(w - 94) <= 3 && Math.abs(h - 63) <= 3), `the oval shape: ${JSON.stringify(sizes)}`)
    assert.ok(sizes.some(([w, h]) => Math.abs(w - 80) <= 3 && Math.abs(h - 100) <= 3), `the cropped picture: ${JSON.stringify(sizes)}`)
    assert.ok(sizes.some(([w, h]) => Math.abs(w - 80) <= 3 && Math.abs(h - 53) <= 3), `the VML oval: ${JSON.stringify(sizes)}`)
  })

  test(`${format}: a SmartArt diagram is a picture LibreOffice drew, at its size, boxes, arrows and all`, { skip }, async () => {
    const result = await imported('smartart', format)
    const { all } = read(result)
    const figures = all('figure')
    assert.equal(figures.length, 1)
    const asset = assetOf(result, all('img', figures[0])[0].getAttribute('src'))
    assert.match(asset.name, /^drawing\d+\.png$/)
    // Three steps of 144 by 96 px with gaps of 48 px between them: 528 by 96 px.
    const [width, height] = png(asset)
    assert.ok(Math.abs(width - 528) <= 3 && Math.abs(height - 96) <= 3, `${width} x ${height}`)
    // Drawn, not blank: the three blue steps (#4472c4) and the two grey arrows (#a5a5a5) between them.
    const image = decodePng(asset.bytes)
    const near = (row, x, [r, g, b]) =>
      Math.abs(row[x] - r) < 24 && Math.abs(row[x + 1] - g) < 24 && Math.abs(row[x + 2] - b) < 24
    let blue = 0
    let grey = 0
    for (const row of image.rows) {
      for (let x = 0; x < row.length; x += image.channels) {
        if (near(row, x, [0x44, 0x72, 0xc4])) blue += 1
        else if (near(row, x, [0xa5, 0xa5, 0xa5])) grey += 1
      }
    }
    assert.ok(blue > 30000, `blue pixels: ${blue}`)
    assert.ok(grey > 300, `grey pixels: ${grey}`)
    assert.deepEqual(reportKeys(result), [])
  })

  test(`${format}: a section in two columns is the editor's columns block, split at its column break`, { skip }, async () => {
    const result = await imported('columns', format)
    const { all, text } = read(result)
    const columns = all('div').filter((d) => d.getAttribute('class') === 'pdoc-node-column')
    assert.deepEqual(columns.map((c) => all('p', c).map(text).filter(Boolean)), [
      ['The first column, first paragraph.', 'The first column ends here.'],
      ['The second column starts here.', 'The second column, last paragraph.'],
    ])
    assert.ok(columns.every((c) => /width: \d+px/.test(c.getAttribute('style'))))
    assert.ok(reportKeys(result).includes('columnsFlow'))
  })

  test(`${format}: a section in two columns with no column break is shared out by the heights LibreOffice measures`, { skip }, async () => {
    const result = await imported('columns-balance', format)
    const { all, text } = read(result)
    const columns = all('div').filter((d) => d.getAttribute('class') === 'pdoc-node-column')
    // The 72 pt line is as tall as five ordinary ones: it and two lines fill the first column as the
    // other seven fill the second, as LibreOffice's own layout of the source has them. By length,
    // the ten lines would go five and five.
    assert.deepEqual(columns.map((c) => all('p', c).map(text).filter(Boolean)), [
      ['Judul', 'Baris 1', 'Baris 2'],
      ['Baris 3', 'Baris 4', 'Baris 5', 'Baris 6', 'Baris 7', 'Baris 8', 'Baris 9'],
    ])
    // The report names the section whose columns do not flow.
    const flow = result.report.find((entry) => entry.key === 'columnsFlow')
    assert.equal(flow.count, 1)
    assert.match(flow.places[0], /^section \S+/)
    assert.ok(!reportKeys(result).includes('columnsEstimated'))
  })

  test(`${format}: the page's colour, line numbers and watermark are the editor's page settings`, { skip }, async () => {
    const result = await imported('page-extras', format)
    // LibreOffice's .doc loses the page colour.
    if (format !== 'doc') assert.equal(result.pageSettings.background, '#fff2cc')
    assert.equal(result.pageSettings.showLineNumber, true)
    assert.equal(result.pageSettings.watermark.text, 'DRAFT')
    assert.deepEqual(reportKeys(result), ['pageDecoration'], 'only the page border is lost')
    // The text starts where LibreOffice lays it, 2.54 cm in on every side. In the .odt LibreOffice made,
    // the page border's padding holds what Word's border offset did, and the header holds a watermark
    // shape, so its page is laid out: the border's line must not be read as the text.
    const margin = result.pageSettings.margin
    assert.ok(['top', 'right', 'bottom', 'left'].every((side) => Math.abs(margin[side] - 2.54) <= 0.03), JSON.stringify(margin))
  })
}

// Test-track's second set (round 3): uji2, a flat ODT that LibreOffice saved as .odt, .docx and .doc.
for (const format of FORMATS) {
  test(`test-track uji2.${format}: a footer that grows with its text, level 2 numbers, and the report's count`, { skip: skipDoc(format) }, async () => {
    const result = await imported('test-track/uji2', format)
    // The footer has no fixed height and one line of text: the page's text starts above it as
    // LibreOffice lays it out, 2.89 cm from the foot in the .docx and .doc it measured.
    assert.ok(Math.abs(result.pageSettings.margin.bottom - 2.89) <= 0.02, `${result.pageSettings.margin.bottom}`)
    // Level 2 shows level 1's Roman numeral in the source; the editor draws level 2 in digits only.
    const headings = result.numbers.filter((n) => n.kind === 'heading').map((n) => [n.source, n.editor])
    assert.deepEqual(headings, [['BAB I', 'BAB I'], ['I.1', '1.1'], ['I.2', '1.2'], ['BAB II', 'BAB II'], ['II.1', '2.1']])
    // The report counts the differences it names, and names each: the three headings with both
    // numbers and why, and the reference that shows the caption's separator.
    const differs = result.report.find((entry) => entry.key === 'numberDiffers')
    assert.equal(differs.count, 4)
    assert.equal(differs.places.length, differs.count)
    const why = '(level 1 shown as upperRoman, which the editor shows in digits below level 1)'
    assert.deepEqual(differs.places.slice(0, 3).map((place) => place.replace(/^paragraph \d+: /, '')), [
      `the source shows "I.1", the editor "1.1" ${why}`,
      `the source shows "I.2", the editor "1.2" ${why}`,
      `the source shows "II.1", the editor "2.1" ${why}`,
    ])
    assert.match(differs.places[3], /^paragraph \d+: a reference to "Gambar 1" shows the caption's separator too: "Gambar 1:"$/)
  })
}

// Test-track's third set: headers and footers, against LibreOffice's own layout of each file (its
// PDF), in cm. A fixed height holds its spacing; a band that grows is as tall as its text; a .docx
// band that does not fit inside the margin pushes the text in.
const BANDS = {
  'v1-kepala-tumbuh': { top: 4.46, bottom: 2 },
  'v3-kepala-dinamis-tinggi': { top: 4.77, bottom: 2 },
  // The .docx holds no fixed height: its four lines grow the footer, as LibreOffice lays that file out.
  'v4-kaki-tetap': { top: 2.5, bottom: 3.2, docxBottom: 3.93 },
  'v6-kepala-sempit': { top: 4.85, bottom: 2 },
  'v7-kepala-logo': { top: 4.89, bottom: 2 },
  'v9-kaki-tetap-pas': { top: 2.5, bottom: 3.2 },
  'v10-kepala-tetap': { top: 4.0, bottom: 2 },
  // .docx headers that do not fit their room, whose height their text does not tell: a logo as a
  // DrawingML or a VML picture, a table row at least 2.5 cm high, an anchored logo. Each is laid out.
  'd0-dml-logo': { top: 3.34, bottom: 2, only: 'docx' },
  'd1-vml-logo': { top: 3.34, bottom: 2, only: 'docx' },
  'd2-table-row': { top: 4.24, bottom: 2, only: 'docx' },
  'd3-anchor-logo': { top: 3.24, bottom: 2, only: 'docx' },
  // A kop header: a table with a logo and two lines, in both formats.
  'o5-kop-logo-dua-baris': { top: 5.0, bottom: 2 },
  // A header table whose row has a set height and little text.
  'o2-baris-tinggi': { top: 5.3, bottom: 2 },
  // A kop table whose cells are padded.
  'o3-tabel-padding': { top: 4.1, bottom: 2 },
  // d0..d2 with a page border, whose line must not be read as the text.
  'd0-dml-logo-bingkai': { top: 3.34, bottom: 2, only: 'docx' },
  'd1-vml-logo-bingkai': { top: 3.34, bottom: 2, only: 'docx' },
  'd2-table-row-bingkai': { top: 4.24, bottom: 2, only: 'docx' },
}
for (const format of ['odt', 'docx']) {
  test(`test-track's headers and footers (${format}): the margins are LibreOffice's`, async () => {
    const got = {}
    const want = {}
    for (const [name, margins] of Object.entries(BANDS).filter(([, each]) => !each.only || each.only === format)) {
      const { top, bottom } = (await imported(`test-track/bands/${name}`, format)).pageSettings.margin
      got[name] = [top, bottom]
      want[name] = [margins.top, format === 'docx' && margins.docxBottom ? margins.docxBottom : margins.bottom]
    }
    for (const name of Object.keys(got)) {
      const near = got[name].every((value, i) => Math.abs(value - want[name][i]) <= 0.03 + 1e-9)
      assert.ok(near, `${name}: ${JSON.stringify(got[name])}, LibreOffice ${JSON.stringify(want[name])}`)
    }
  })
}

for (const format of FORMATS) {
  test(`${format}: a kop header, a table whose padding does not fit, moves the text down, as LibreOffice lays it out`, { skip: skipDoc(format) }, async () => {
    // One single-spaced line in a table whose cells have 1 cm of padding above and below: its text
    // fits the 3 cm margin with plenty to spare, its padding does not. A band holding a table is laid
    // out whatever its text says. Test-track's ruler puts the text 4.20 cm down (4.221 for the first
    // row, which sits 0.017 below the margin).
    const result = await imported('band-table-padding', format)
    // Within a pixel of the layout LibreOffice exports, 0.026 cm, and float error.
    assert.ok(Math.abs(result.pageSettings.margin.top - 4.2) <= 0.03 + 1e-9, `${result.pageSettings.margin.top}`)
    assert.ok(!reportKeys(result).includes('bandsNotMeasured'))
  })

  test(`${format}: a letterhead picture behind the text takes no room, and the margin stays as written`, { skip: skipDoc(format) }, async () => {
    // A picture anchored behind the text with nothing wrapped round it, as a page background is, over a
    // one-line header that fits: test-track's ruler lays the text where the margin says, 2.54 cm.
    const result = await imported('band-picture-behind', format)
    assert.ok(Math.abs(result.pageSettings.margin.top - 2.54) <= 0.03, `${result.pageSettings.margin.top}`)
  })

  test(`${format}: a title page's own tall header does not set the margin of the usual pages`, { skip: skipDoc(format) }, async () => {
    // The usual header, a small table, is laid out with its page and fits the 2.54 cm margin; the
    // title page's eight-line header would push the text to 5.15 cm. The editor's margin is the usual
    // pages', so the page is laid out with the usual header, in the .docx and in the .odt alike.
    const result = await imported('band-first-page', format)
    assert.ok(Math.abs(result.pageSettings.margin.top - 2.54) <= 0.03, `${result.pageSettings.margin.top}`)
  })

  test(`${format}: a cover page with no header does not keep the usual pages' kop header from pushing the text down`, { skip: skipDoc(format) }, async () => {
    // A thesis's cover: the title page's header is empty, and the usual pages' kop header, a padded
    // table, does not fit its 3 cm margin. The editor's margin is the usual pages': test-track's ruler
    // lays their text 4.20 cm down (4.221 for the first row, 0.017 below the margin).
    const result = await imported('band-first-page-empty', format)
    assert.ok(Math.abs(result.pageSettings.margin.top - 4.2) <= 0.03 + 1e-9, `${result.pageSettings.margin.top}`)
  })

  test(`${format}: a footer taller than its room in the landscape section moves the text up, as LibreOffice lays it out`, { skip: skipDoc(format) }, async () => {
    const result = await imported('everything', format)
    const { all } = read(result)
    const landscape = all('div').find((d) => d.getAttribute('data-section-orientation') === 'landscape')
    const margin = JSON.parse(landscape.getAttribute('data-section-margin'))
    // Its footer sits 1.25 cm from the foot with a line of 0.9 cm, past the 2 cm margin. In the .docx
    // the text runs down to the footer, Word's rule; in the .odt LibreOffice made, 0.25 cm above it.
    // LibreOffice's PDF of each puts the footer's line at the same place, 18.83 cm down the sheet.
    const want = format === 'odt' ? 2.41 : 2.16
    assert.ok(Math.abs(margin.bottom - want) <= 0.03, `${margin.bottom}`)
    assert.equal(margin.top, 2)
  })
}

test('without LibreOffice, a header that may not fit is estimated from its text, and the report names its section', async () => {
  const docx = await importDocument(fixture('test-track/bands/v3-kepala-dinamis-tinggi', 'docx'), { soffice: '/nonexistent/soffice' })
  // LibreOffice lays the text out at 4.77 cm; the source's margin is 3.3.
  assert.ok(Math.abs(docx.pageSettings.margin.top - 4.77) <= 0.1, `${docx.pageSettings.margin.top}`)
  assert.deepEqual(docx.report.find((entry) => entry.key === 'bandsNotMeasured')?.places, ['section 1'])
  // A header whose height is a picture's, a VML logo's, or a table row's least height, is estimated
  // from those.
  for (const [name, top] of [['d0-dml-logo', 3.34], ['d1-vml-logo', 3.34], ['d2-table-row', 4.24]]) {
    const each = await importDocument(fixture(`test-track/bands/${name}`, 'docx'), { soffice: '/nonexistent/soffice' })
    assert.ok(Math.abs(each.pageSettings.margin.top - top) <= 0.1, `${name}: ${each.pageSettings.margin.top}`)
    assert.deepEqual(each.report.find((entry) => entry.key === 'bandsNotMeasured')?.places, ['section 1'])
  }
  // A kop table: each row is as tall as its tallest cell (LibreOffice: 5.00 cm); a row of a set height
  // is at least that tall (5.30 cm); a cell's padding counts (4.10 cm). In both formats.
  for (const format of ['odt', 'docx']) {
    for (const [name, top, near] of [['o5-kop-logo-dua-baris', 5.0, 0.1], ['o2-baris-tinggi', 5.3, 0.1], ['o3-tabel-padding', 4.1, 0.1]]) {
      const each = await importDocument(fixture(`test-track/bands/${name}`, format), { soffice: '/nonexistent/soffice' })
      assert.ok(Math.abs(each.pageSettings.margin.top - top) <= near, `${name} ${format}: ${each.pageSettings.margin.top}`)
      assert.ok(reportKeys(each).includes('bandsNotMeasured'), `${name} ${format}`)
    }
  }
  // An .odt header holding a picture is estimated from it too (LibreOffice: 4.89 cm).
  const logo = await importDocument(fixture('test-track/bands/v7-kepala-logo', 'odt'), { soffice: '/nonexistent/soffice' })
  assert.ok(Math.abs(logo.pageSettings.margin.top - 4.89) <= 0.1, `v7 odt: ${logo.pageSettings.margin.top}`)
  // A watermark floats behind the text and takes no room: page-extras' header fits its margin. So does
  // a letterhead picture behind the text, in either format.
  const watermark = await importDocument(fixture('page-extras', 'docx'), { soffice: '/nonexistent/soffice' })
  assert.equal(watermark.pageSettings.margin.top, 2.54)
  for (const format of ['docx', 'odt']) {
    const behind = await importDocument(fixture('band-picture-behind', format), { soffice: '/nonexistent/soffice' })
    assert.equal(behind.pageSettings.margin.top, 2.54, format)
  }
  const odt = await importDocument(fixture('test-track/bands/v1-kepala-tumbuh', 'odt'), { soffice: '/nonexistent/soffice' })
  assert.ok(Math.abs(odt.pageSettings.margin.top - 4.46) <= 0.1, `${odt.pageSettings.margin.top}`)
  assert.deepEqual(odt.report.find((entry) => entry.key === 'bandsNotMeasured')?.places, ['page style Standard'])
})

test('a .docx whose header and footer fit inside their margins is not laid out, and keeps them as written', async () => {
  // uji2's one-line footer reaches well inside its 2.89 cm margin by estimate, with a third to spare:
  // no page layout is needed, so without LibreOffice nothing is left unmeasured, and the margins are
  // the source's.
  const result = await importDocument(fixture('test-track/uji2', 'docx'), { soffice: '/nonexistent/soffice' })
  assert.ok(!reportKeys(result).includes('bandsNotMeasured'))
  assert.deepEqual([result.pageSettings.margin.top, result.pageSettings.margin.bottom], [3, 2.89])
})

test('without LibreOffice, columns are shared out by estimated length, and the report says so', async () => {
  const result = await importDocument(fixture('columns-balance', 'docx'), { soffice: '/nonexistent/soffice' })
  const { all, text } = read(result)
  const columns = all('div').filter((d) => d.getAttribute('class') === 'pdoc-node-column')
  assert.deepEqual(columns.map((c) => all('p', c).map(text).length), [5, 5])
  assert.ok(reportKeys(result).includes('columnsEstimated'))
})

// Test-track's documents, made apart from these fixtures (tests/import/fixtures/test-track).
for (const [name, format] of [['uji', 'docx'], ['uji', 'odt'], ['uji', 'doc'], ['uji-html', 'docx'], ['uji-html', 'odt']]) {
  const skip = skipDoc(format)
  const file = `test-track/${name}`
  test(`test-track ${name}.${format}: its captions, pictures, page and styles`, { skip }, async () => {
    const result = await imported(file, format)
    const { all, text } = read(result)
    void FIXTURES
    if (name === 'uji') {
      // "Tabel 1:" and "Gambar 1:" written as text become the editor's numbering.
      const captions = result.numbers.filter((n) => n.kind !== 'list')
      assert.deepEqual(captions.map((n) => [n.kind, n.source, n.editor]), [['table', 'Tabel 1:', 'Tabel 1:'], ['figure', 'Gambar 1:', 'Gambar 1:']])
      // Each numbered list item's marker, as the editor will draw it, is the source's. LibreOffice
      // reads the .doc's list that carries on from 4 as two lists, "4." and "4.", and so does its
      // own text export.
      const markers = result.numbers.filter((n) => n.kind === 'list')
      assert.deepEqual(markers.map((n) => n.source), markers.map((n) => n.editor))
      assert.deepEqual(markers.map((n) => n.editor), ['1.', '2.', 'a)', 'b)', '3.', '4.', format === 'doc' ? '4.' : '5.'])
      // The small picture stays in its sentence.
      const sentence = all('p').find((p) => text(p).startsWith('Gambar kecil di dalam baris'))
      assert.equal(all('inline-img', sentence).length, 1)
      // Letter paper; its header and footer spacing inside the margins as LibreOffice places the text.
      assert.deepEqual(result.pageSettings.size, { label: 'Custom', width: 21.59, height: 27.94 })
      const expected = format === 'odt' ? { top: 2.8, right: 1.5, bottom: 3.8, left: 3.5 } : { top: 2.79, right: 1.5, bottom: 3.79, left: 3.5 }
      assert.deepEqual(result.pageSettings.margin, expected)
      // The custom style's italic and grey reach its text.
      const quote = all('p').find((p) => text(p) === 'Kutipan dengan gaya sendiri.')
      assert.equal(all('em', quote).length, 1)
      assert.ok(all('span', quote).some((span) => /color: #555555/.test(span.getAttribute('style'))))
      // The list that starts at 4 carries on to 5; LibreOffice reads its .doc as "4., 4.", two lists.
      const lists = all('ol').filter((ol) => ol.getAttribute('data-start') === '4')
      assert.deepEqual(lists.map((ol) => all('li', ol).length), format === 'doc' ? [1, 1] : [2])
    }
    // A profile names one font a browser can find.
    for (const profile of result.profiles) assert.doesNotMatch(profile.fontFamily, /[;,]/, profile.id)
    // The special characters arrive as text.
    if (name === 'uji') assert.ok(all('p').some((p) => text(p).includes('<script>alert(1)</script>')))
    assert.equal(all('script').length, 0)
  })
}
