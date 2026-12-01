import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// `table-of-contents.js` imports through the editor's `@/` alias, which Vite resolves and plain Node
// does not. This maps `@/x` to `src/x.js` for this file, so the module under test is the real one.
const SRC = new URL('../../src/', import.meta.url).href
register(`data:text/javascript,${encodeURIComponent(`
  const SRC = ${JSON.stringify(SRC)}
  export async function resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) {
      const rest = specifier.slice(2)
      return next(SRC + (rest.endsWith('.js') ? rest : rest + '.js'), context)
    }
    return next(specifier, context)
  }
`)}`)

const { schema } = await import('@tiptap/pm/schema-basic')
const { EditorState } = await import('@tiptap/pm/state')
const { transactionTouches, wordsInOneHeading } = await import(
  '../../src/extensions/table-of-contents.js'
)

/**
 * The heading store is rebuilt only after a transaction that touched a heading, so this decides
 * whether the contents can go stale. A missed heading change is the failure that matters; a paragraph
 * edit counted as a heading change only costs a rebuild.
 */
const heading = (node) => node.type.name === 'heading'
const doc = schema.node('doc', null, [
  schema.node('paragraph', null, [schema.text('First paragraph')]),
  schema.node('heading', { level: 1 }, [schema.text('Chapter')]),
  schema.node('paragraph', null, [schema.text('Second paragraph')]),
])
const state = () => EditorState.create({ schema, doc })
// Positions: paragraph 0..17, heading 17..26, paragraph 26..44.
const PARAGRAPH_END = 16
const HEADING_TEXT = 20
const SECOND_PARAGRAPH = 30

test('typing in a paragraph touches no heading', () => {
  assert.equal(transactionTouches(state().tr.insertText('x', SECOND_PARAGRAPH), heading), false)
})

test('typing at the end of the paragraph right before a heading touches no heading', () => {
  assert.equal(transactionTouches(state().tr.insertText('x', PARAGRAPH_END), heading), false)
})

test('deleting words of a paragraph touches no heading', () => {
  assert.equal(transactionTouches(state().tr.delete(28, 34), heading), false)
})

test('a mark in a paragraph touches no heading', () => {
  assert.equal(
    transactionTouches(state().tr.addMark(28, 34, schema.marks.strong.create()), heading),
    false,
  )
})

test('typing in a heading touches it', () => {
  assert.equal(transactionTouches(state().tr.insertText('x', HEADING_TEXT), heading), true)
})

test('typing at the start of a heading touches it', () => {
  assert.equal(transactionTouches(state().tr.insertText('x', 18), heading), true)
})

test('a mark in a heading touches it', () => {
  assert.equal(
    transactionTouches(state().tr.addMark(18, 25, schema.marks.em.create()), heading),
    true,
  )
})

test('a heading deleted whole touches it', () => {
  assert.equal(transactionTouches(state().tr.delete(17, 26), heading), true)
})

test('a paragraph turned into a heading touches it', () => {
  const tr = state().tr.setNodeMarkup(26, schema.nodes.heading, { level: 2 })
  assert.equal(transactionTouches(tr, heading), true)
})

test('a heading turned into a paragraph touches it', () => {
  const tr = state().tr.setNodeMarkup(17, schema.nodes.paragraph)
  assert.equal(transactionTouches(tr, heading), true)
})

test('a heading attribute set on its own touches it', () => {
  const tr = state().tr.setNodeAttribute(17, 'level', 3)
  assert.equal(transactionTouches(tr, heading), true)
})

test('a heading inserted touches it', () => {
  const tr = state().tr.insert(
    44,
    schema.node('heading', { level: 2 }, [schema.text('New')]),
  )
  assert.equal(transactionTouches(tr, heading), true)
})

test('splitting a paragraph touches no heading', () => {
  assert.equal(transactionTouches(state().tr.split(SECOND_PARAGRAPH), heading), false)
})

test('joining a paragraph to the heading before it touches the heading', () => {
  assert.equal(transactionTouches(state().tr.join(26), heading), true)
})

/**
 * Words typed or deleted inside one heading update that heading's entry at once, without the upstream
 * rebuild. Anything that could change a level, a number or an id must not be mistaken for it.
 */
test('a letter typed in a heading is words in one heading, at its position', () => {
  const found = wordsInOneHeading(state().tr.insertText('x', HEADING_TEXT), heading)
  assert.equal(found?.pos, 17)
  assert.equal(found?.node.textContent, 'Chxapter')
})

test('a letter deleted from a heading is words in one heading', () => {
  const found = wordsInOneHeading(state().tr.delete(19, 20), heading)
  assert.equal(found?.node.textContent, 'Capter')
})

test('typing in a paragraph is not words in a heading', () => {
  assert.equal(wordsInOneHeading(state().tr.insertText('x', SECOND_PARAGRAPH), heading), null)
})

test('emptying a heading is not words in one heading: it leaves the contents', () => {
  assert.equal(wordsInOneHeading(state().tr.delete(18, 25), heading), null)
})

test('the first words of an empty heading are not words in one heading: it joins the contents', () => {
  const empty = schema.node('doc', null, [schema.node('heading', { level: 1 })])
  const tr = EditorState.create({ schema, doc: empty }).tr.insertText('A', 1)
  assert.equal(wordsInOneHeading(tr, heading), null)
})

test('a line break put into a heading is not words', () => {
  const tr = state().tr.insert(HEADING_TEXT, schema.nodes.hard_break.create())
  assert.equal(wordsInOneHeading(tr, heading), null)
})

test('two steps are left to the rebuild', () => {
  const tr = state().tr.insertText('x', HEADING_TEXT).insertText('y', HEADING_TEXT)
  assert.equal(wordsInOneHeading(tr, heading), null)
})

test('a new level is not words', () => {
  assert.equal(wordsInOneHeading(state().tr.setNodeAttribute(17, 'level', 2), heading), null)
})
