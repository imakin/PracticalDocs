/**
 * The importer's text: headings, paragraphs, text styles and lists, from the same fixtures as .docx,
 * .odt and .doc (tests/import/fixtures, made by make-fixtures.mjs). Each check names what the
 * fixture holds, so a failure reads as what was lost.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { FORMATS, imported, read, skipDoc } from '../import/helpers.mjs'

for (const format of FORMATS) {
  const skip = skipDoc(format)

  test(`${format}: headings keep their levels, and their numbers become the editor's own`, { skip }, async () => {
    const result = await imported('headings', format)
    const { all, text, cls } = read(result)
    const order = all('*').filter((el) => /^h[1-6]$/.test(el.tagName)).map((h) => [h.tagName, text(h)])
    // The number leaves the text: the editor draws it from the heading's profile.
    assert.deepEqual(order, [
      ['h1', 'Introduction'],
      ['h2', 'Background'],
      ['h3', 'Details'],
      ['h4', 'A Fine Point'],
      ['h1', 'Method'],
      ['h2', 'Approach'],
    ])
    assert.deepEqual(
      result.numbers.map((n) => [n.source, n.editor]),
      [['1', '1'], ['1.1', '1.1'], ['1.1.1', '1.1.1'], ['2', '2'], ['2.1', '2.1']],
    )
    assert.ok(all('h2').every((h) => cls(h).includes('pdoc-profile-h2')))
    const title = all('p').find((p) => text(p) === 'A Study of Headings')
    assert.ok(title, 'the title is a paragraph')
    assert.deepEqual(cls(title), ['pdoc-profile-s-title'])
  })

  test(`${format}: the levels the source numbers switch their profiles on, with its numbering`, { skip }, async () => {
    const result = await imported('headings', format)
    const profile = (id) => result.profiles.find((p) => p.id === id)
    for (const id of ['profile-h1', 'profile-h2', 'profile-h3']) {
      assert.deepEqual([profile(id).enabled, profile(id).style, profile(id).template], [true, 'numeric', '{number}'], id)
    }
    // Heading 4 is not numbered in the source, nor in the editor; nor are captions it does not have.
    for (const id of ['profile-h4', 'profile-figure', 'profile-table']) assert.equal(profile(id).enabled, false, id)
  })

  test(`${format}: a heading style's colour reaches its text, which its profile cannot hold`, { skip }, async () => {
    const result = await imported('headings', format)
    const { all, style } = read(result)
    for (const h2 of all('h2')) {
      const spans = all('span', h2)
      assert.ok(spans.length && spans.every((span) => /color: #2f5496/.test(style(span))), h2.toString())
    }
    assert.ok(all('h1').every((h1) => !all('span', h1).length), 'Heading 1 has no colour, and gets no span')
  })

  test(`${format}: paragraphs keep their alignment, spacing and text, and Normal becomes the paragraph profile`, { skip }, async () => {
    const result = await imported('paragraphs', format)
    const { all, text, style, cls } = read(result)
    const p = (words) => all('p').find((el) => text(el).startsWith(words))
    assert.equal(style(p('A body paragraph')), '', 'a Normal paragraph carries nothing of its own')
    assert.deepEqual(cls(p('A body paragraph')), ['pdoc-profile-paragraph'])
    assert.match(style(p('A centred paragraph')), /text-align: center/)
    assert.match(style(p('A right-aligned paragraph')), /text-align: right/)
    const single = style(p('A single-spaced paragraph'))
    assert.match(single, /line-height: 1(;|$)/)
    assert.match(single, /margin-top: 12pt/)
    assert.match(single, /margin-bottom: 0pt/)
    assert.equal(text(p('Visible text.')), 'Visible text. More visible text.', 'hidden text is left out')
    assert.deepEqual(cls(p('A quotation')), ['pdoc-profile-s-quote'], 'a style of its own becomes a profile')
    // Its italic and grey are the style's; a profile holds neither, so they are on the text.
    const quote = p('A quotation')
    assert.equal(all('em', quote).length, 1)
    assert.match(style(all('span', quote)[0]), /color: #555555/)
    assert.equal(text(all('em', quote)[0]), 'A quotation in its own style.')
    // The empty paragraph between two others stays: it is the source's, visible and deletable.
    const index = all('p').findIndex((el) => text(el).startsWith('The paragraph after an empty one'))
    assert.equal(text(all('p')[index - 1]), '')

    const normal = result.profiles.find((profile) => profile.id === 'profile-paragraph')
    assert.equal(normal.fontFamily, 'Times New Roman')
    assert.equal(normal.fontSize, '12pt')
    assert.equal(normal.lineHeight, '1.5')
    assert.equal(normal.marginBottom, '6pt')
    assert.equal(normal.indent, '36pt')
    assert.equal(normal.textAlign, 'justify')
  })

  test(`${format}: text styles become marks, and spans only where they differ from the paragraph`, { skip }, async () => {
    const result = await imported('text-styles', format)
    const { all, text, style } = read(result)
    const tagged = (tag, words) => all(tag).some((el) => text(el) === words)
    assert.ok(tagged('b', 'bold'))
    assert.ok(tagged('em', 'italic'))
    assert.ok(tagged('u', 'underlined'))
    assert.ok(tagged('s', 'struck'))
    assert.ok(tagged('sup', '2') && tagged('sub', '2'))
    const span = (words) => all('span').find((el) => text(el) === words)
    assert.match(style(span('Arial text')), /font-family: 'Arial'/)
    assert.match(style(span('sixteen points')), /font-size: 16pt/)
    assert.match(style(span('red text')), /color: #ff0000/)
    assert.match(style(span('highlighted')), /background-color: #ffff00/)
    assert.match(style(span('spaced')), /letter-spacing: 2(\.0+)?pt/)
    assert.ok(all('p').some((p) => text(p).includes('ALL CAPS')), 'all caps is the text as shown')
    const link = all('a').find((a) => text(a) === 'the example page')
    assert.equal(link?.getAttribute('href'), 'https://example.com/page')
    assert.ok(!all('a').some((a) => text(a) === 'a place in this document'), 'a link inside the document is plain text')
    assert.equal(all('span').filter((el) => /font-family|font-size/.test(style(el))).length, 2, 'no span repeats the paragraph font')
    // Raised and lowered text written as a position, not as super- and subscript.
    const raised = all('p').find((el) => text(el).startsWith('Raised:'))
    assert.deepEqual([all('sup', raised).map(text), all('sub', raised).map(text)], [['2'], ['2']])
  })

  test(`${format}: characters that are markup arrive as text, and make no markup`, { skip }, async () => {
    const result = await imported('text-styles', format)
    const { all, text } = read(result)
    const shown = 'Markup as text: a < b & c > d, <script>alert(1)</script>, <b>not bold</b>, "quoted", \'single\'.'
    const paragraph = all('p').find((el) => text(el).startsWith('Markup as text'))
    assert.equal(text(paragraph), shown)
    assert.equal(all('script').length, 0)
    assert.ok(!all('b').some((b) => text(b) === 'not bold'))
    assert.ok(result.html.includes('a &lt; b &amp; c &gt; d, &lt;script&gt;alert(1)&lt;/script&gt;, &lt;b&gt;not bold&lt;/b&gt;'))
  })

  test(`${format}: a font is one the browser can find: a CSS list on the text, one name in a profile`, { skip }, async () => {
    for (const name of ['text-styles', 'everything']) {
      const result = await imported(name, format)
      const { all, style } = read(result)
      for (const profile of result.profiles) assert.doesNotMatch(profile.fontFamily, /[;,]/, profile.id)
      for (const span of all('span').filter((el) => /font-family/.test(style(el)))) {
        assert.match(style(span), /font-family: '[^';,]+'(, '[^';,]+')*(;|$)/, style(span))
      }
    }
  })

  test(`${format}: lists keep their kind, numerals, markers, nesting and count`, { skip }, async () => {
    const result = await imported('lists', format)
    const { all, text } = read(result)
    const lists = all('*')
      .filter((el) => el.tagName === 'ol' || el.tagName === 'ul')
      .map((list) => ({
        tag: list.tagName,
        type: list.getAttribute('data-type'),
        start: list.getAttribute('data-start'),
        template: list.getAttribute('data-marker-template'),
        items: [...list.childNodes].filter((n) => n.tagName === 'li').map(text),
        nested: list.parentNode.tagName === 'ol' || list.parentNode.tagName === 'ul',
      }))
    assert.deepEqual(lists, [
      { tag: 'ul', type: 'disc', start: null, template: null, items: ['Bullet one', 'Bullet two', 'Bullet three'], nested: false },
      { tag: 'ul', type: 'circle', start: null, template: null, items: ['Nested circle'], nested: true },
      { tag: 'ul', type: 'square', start: null, template: null, items: ['Nested square'], nested: true },
      { tag: 'ol', type: 'decimal', start: null, template: null, items: ['Number one', 'Number two'], nested: false },
      { tag: 'ol', type: 'lower-latin', start: null, template: '{number}.', items: ['Letter a'], nested: true },
      { tag: 'ol', type: 'lower-roman', start: null, template: '{number}.', items: ['Roman i'], nested: true },
      { tag: 'ol', type: 'decimal', start: '3', template: null, items: ['Number three, continued'], nested: false },
      { tag: 'ol', type: 'lower-latin', start: null, template: '{number})', items: ['Letter item'], nested: false },
      { tag: 'ol', type: 'upper-roman', start: null, template: null, items: ['Roman item one', 'Roman item two'], nested: false },
      // Item six is in a second num of the same definition, as LibreOffice writes a list that carries
      // on: Word and LibreOffice count both as one list. In the .doc LibreOffice writes them as two
      // lists, and reads them back so: its own text export of lists.doc reads "5." and "1.".
      ...(format === 'doc'
        ? [
            { tag: 'ol', type: 'decimal', start: '5', template: null, items: ['Item five'], nested: false },
            { tag: 'ol', type: 'decimal', start: null, template: null, items: ['Item six'], nested: false },
          ]
        : [{ tag: 'ol', type: 'decimal', start: '5', template: null, items: ['Item five', 'Item six'], nested: false }]),
      // A third num of the same definition restarts the count at one, right after it: a list of its own.
      { tag: 'ol', type: 'decimal', start: null, template: null, items: ['Counted again from one'], nested: false },
    ])
    // Every numbered item's marker as the editor will draw it is the one the source shows, as
    // LibreOffice's own text export of each file reads them.
    const markers = result.numbers.filter((n) => n.kind === 'list')
    assert.deepEqual(markers.map((n) => n.source), markers.map((n) => n.editor))
    assert.deepEqual(
      markers.map((n) => n.editor),
      ['1.', 'a.', 'i.', '2.', '3.', 'a)', 'I.', 'II.', '5.', format === 'doc' ? '1.' : '6.', '1.'],
    )
  })
}
