import assert from 'node:assert/strict'
import test from 'node:test'

import { Schema } from '@tiptap/pm/model'
import { schema as basic } from '@tiptap/pm/schema-basic'
import { EditorState } from '@tiptap/pm/state'

import { isInsideTable, sectionHeadings } from '../../src/utils/heading-scope.js'

/**
 * `isInsideTable` answers from a list of table ranges worked out once per document. It must give the
 * answer the ancestors of the position give - the rule it replaced - at every position of a document
 * with tables at the top, nested in other blocks, and nested in each other.
 */
// The table nodes under the names the editor gives them, with the content each one allows.
const schema = new Schema({
  nodes: basic.spec.nodes
    .addToEnd('table', { content: 'tableRow+', group: 'block', isolating: true, toDOM: () => ['table', ['tbody', 0]] })
    .addToEnd('tableRow', { content: '(tableCell | tableHeader)+', toDOM: () => ['tr', 0] })
    .addToEnd('tableCell', { content: 'block+', isolating: true, toDOM: () => ['td', 0] })
    .addToEnd('tableHeader', { content: 'block+', isolating: true, toDOM: () => ['th', 0] }),
  marks: basic.spec.marks,
})

const p = (text) => schema.node('paragraph', null, text ? [schema.text(text)] : [])
const h = (text) => schema.node('heading', { level: 2 }, [schema.text(text)])
const cell = (...blocks) => schema.node('tableCell', null, blocks)
const header = (...blocks) => schema.node('tableHeader', null, blocks)
const row = (...cells) => schema.node('tableRow', null, cells)
const table = (...rows) => schema.node('table', null, rows)

const doc = schema.node('doc', null, [
  h('One'),
  p('Before'),
  table(row(header(h('Head cell')), cell(p('Cell')))),
  schema.node('blockquote', null, [
    p('Quoted'),
    table(row(cell(h('Quoted cell'), table(row(cell(h('Inner cell'))))))),
    h('Quoted heading'),
  ]),
  table(row(cell(p('Right after another table')))),
  h('Two'),
  p(''),
])

const TABLE_NAMES = new Set(['table', 'tableRow', 'tableCell', 'tableHeader'])
const byAncestors = (target, pos) => {
  const resolved = target.resolve(pos)
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    if (TABLE_NAMES.has(resolved.node(depth).type.name)) {
      return true
    }
  }
  return false
}

test('every position answers as its ancestors do', () => {
  let inside = 0
  for (let pos = 0; pos <= doc.content.size; pos += 1) {
    const expected = byAncestors(doc, pos)
    assert.equal(isInsideTable(doc, pos), expected, `position ${pos}`)
    if (expected) inside += 1
  }
  // The document is not all one answer.
  assert.ok(inside > 0 && inside < doc.content.size)
})

test('positions outside the document, and no document, are not in a table', () => {
  assert.equal(isInsideTable(doc, -1), false)
  assert.equal(isInsideTable(doc, doc.content.size + 1), false)
  assert.equal(isInsideTable(doc, null), false)
  assert.equal(isInsideTable(doc, '3'), false)
  assert.equal(isInsideTable(null, 3), false)
})

test('a changed document is answered from its own tables', () => {
  const state = EditorState.create({ schema, doc })
  // Warm the answer for the first document, then put a table at its very start.
  assert.equal(isInsideTable(doc, 1), false)
  const next = state.apply(state.tr.insert(0, table(row(cell(p('New'))))))
  for (let pos = 0; pos <= next.doc.content.size; pos += 1) {
    assert.equal(isInsideTable(next.doc, pos), byAncestors(next.doc, pos), `position ${pos}`)
  }
  assert.equal(isInsideTable(next.doc, 1), true)
})

test('section headings leave out the headings in tables', () => {
  const content = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') content.push({ pos, textContent: node.textContent })
  })
  const editor = { storage: { tableOfContents: { content } }, state: { doc } }
  assert.deepEqual(
    sectionHeadings(editor).map((item) => item.textContent),
    ['One', 'Quoted heading', 'Two'],
  )
})
