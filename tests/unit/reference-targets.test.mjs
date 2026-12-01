import assert from 'node:assert/strict'
import test from 'node:test'

import { Schema } from '@tiptap/pm/model'

import {
  isOfferedReferenceTarget,
  offeredReferenceTargets,
  referenceTargetOptionLabel,
} from '../../src/utils/reference-targets.js'

// Just enough of a document for the one rule that needs one: whether a heading sits in a table.
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    text: { group: 'inline' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*', attrs: { level: { default: 1 } } },
    table: { group: 'block', content: 'tableRow+' },
    tableRow: { content: 'tableCell+' },
    tableCell: { content: 'block+' },
  },
})
const p = (text) => schema.node('paragraph', null, text ? [schema.text(text)] : [])
const h = (text) => schema.node('heading', null, [schema.text(text)])
const doc = schema.node('doc', null, [
  h('Pendahuluan'),
  schema.node('table', null, [
    schema.node('tableRow', null, [
      schema.node('tableCell', null, [h('Judul kolom')]),
      schema.node('tableCell', null, [p('Isi')]),
    ]),
  ]),
  p('Paragraf'),
])
// Where each block starts, as the reference plan records it.
const positions = {}
doc.descendants((node, pos) => {
  if (node.isTextblock) positions[node.textContent] = pos
})

test('a section heading is offered, numbered or not', () => {
  const numbered = { targetType: 'heading', pos: positions.Pendahuluan, label: 'BAB I\n', title: 'Pendahuluan' }
  const unnumbered = { targetType: 'heading', pos: positions.Pendahuluan, label: '', title: 'Pendahuluan' }
  assert.equal(isOfferedReferenceTarget(numbered, doc), true)
  // The writer's choice, 2026-12-01: a chapter whose numbering is off is referred to by its title.
  assert.equal(isOfferedReferenceTarget(unnumbered, doc), true)
})

test('a heading inside a table is a styled cell, not a section, and is not offered', () => {
  const cell = { targetType: 'heading', pos: positions['Judul kolom'], label: '1.1', title: 'Judul kolom' }
  assert.equal(isOfferedReferenceTarget(cell, doc), false)
})

test('a paragraph is offered only when a profile labels it', () => {
  assert.equal(isOfferedReferenceTarget({ targetType: 'paragraph', pos: positions.Paragraf, label: '', title: 'Paragraf' }, doc), false)
  assert.equal(isOfferedReferenceTarget({ targetType: 'paragraph', pos: positions.Isi, label: '', title: 'Isi' }, doc), false)
  // A caption given the Figure profile, wherever it is - a figure in a table cell is still numbered.
  assert.equal(isOfferedReferenceTarget({ targetType: 'paragraph', pos: positions.Isi, label: 'Figure 1.1', title: 'Isi' }, doc), true)
})

test('a figure and a table themselves are not offered; their caption carries the number', () => {
  assert.equal(isOfferedReferenceTarget({ targetType: 'table', pos: 0, label: '', title: '', targetId: 'table-x' }, doc), false)
  assert.equal(isOfferedReferenceTarget({ targetType: 'figure', pos: 0, label: '', title: '', targetId: 'figure-x' }, doc), false)
})

test('a citation is offered', () => {
  assert.equal(isOfferedReferenceTarget({ targetType: 'citation', pos: 0, label: '[1]', title: 'Sumber' }, doc), true)
})

test('a target with nothing to show is not offered', () => {
  assert.equal(isOfferedReferenceTarget({ targetType: 'paragraph', pos: 0, label: '', title: '   ', targetId: 'paragraph-x' }, doc), false)
  assert.equal(isOfferedReferenceTarget({ targetType: 'citation', pos: 0, label: '', title: '' }, doc), false)
})

test('an option reads as one line, without the break a heading template ends in', () => {
  assert.equal(referenceTargetOptionLabel({ label: 'BAB I\n', title: 'Pendahuluan' }), 'BAB I: Pendahuluan')
  assert.equal(referenceTargetOptionLabel({ label: '', title: 'Daftar Pustaka' }), 'Daftar Pustaka')
  assert.equal(referenceTargetOptionLabel({ label: 'Figure 1.1', title: '' }), 'Figure 1.1')
})

test('the offered list keeps the order of the document and carries its option labels', () => {
  const offered = offeredReferenceTargets([
    { targetType: 'heading', pos: positions.Pendahuluan, label: 'BAB I\n', title: 'Pendahuluan', targetId: 'a' },
    { targetType: 'table', pos: 0, label: '', title: '', targetId: 'b' },
    { targetType: 'heading', pos: positions['Judul kolom'], label: '', title: 'Judul kolom', targetId: 'c' },
    { targetType: 'paragraph', pos: positions.Paragraf, label: '', title: 'Paragraf', targetId: 'd' },
    { targetType: 'citation', pos: 0, label: '[1]', title: 'Sumber', targetId: 'e' },
  ], doc)
  assert.deepEqual(offered.map((t) => [t.targetId, t.optionLabel]), [
    ['a', 'BAB I: Pendahuluan'],
    ['e', '[1]: Sumber'],
  ])
})
