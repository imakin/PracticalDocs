import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getHeadlineLevel,
  getHierarchicalIndexes,
  getLinearIndexes,
} from '@tiptap/extension-table-of-contents'

import { headingNumbering } from '../../src/extensions/table-of-contents.js'

/**
 * A rebuild of the heading store gives each entry the level and number upstream's rules give it.
 * Upstream works them out by searching every entry before; `headingNumbering` keeps the latest entry
 * at each level instead. Each sequence of heading levels here is numbered both ways and must agree
 * entry by entry: the outlines a writer makes, odd ones (a chapter starting at level 3, levels
 * skipped, going up past where it started), and thousands of random ones, with the odd values a
 * level can hold.
 */
const upstream = (levels, getIndex) => {
  let anchors = []
  return levels.map((originalLevel) => {
    const headline = { node: { attrs: { level: originalLevel } } }
    const level = getHeadlineLevel(headline, anchors)
    const itemIndex = getIndex(headline, anchors, level)
    anchors = [...anchors, { originalLevel, level, itemIndex }]
    return { level, itemIndex }
  })
}
const linear = (levels, options) => {
  const number = headingNumbering(options)
  return levels.map((level) => number(level))
}

const OUTLINES = [
  [],
  [1],
  [1, 2, 2, 3, 3, 2, 1, 2],
  [3, 3, 1, 2, 4, 6, 2, 1],
  [2, 1, 1, 3, 2, 5, 4, 3, 2, 1],
  [1, 6, 1, 6, 6, 5, 2],
]

test('the outlines a writer makes, numbered hierarchically, as upstream numbers them', () => {
  for (const levels of OUTLINES) {
    assert.deepEqual(linear(levels, { getIndex: getHierarchicalIndexes }), upstream(levels, getHierarchicalIndexes), JSON.stringify(levels))
  }
})

test('numbered linearly, as upstream numbers them', () => {
  for (const levels of OUTLINES) {
    assert.deepEqual(linear(levels, {}), upstream(levels, getLinearIndexes), JSON.stringify(levels))
    assert.deepEqual(linear(levels, { getIndex: getLinearIndexes }), upstream(levels, getLinearIndexes), JSON.stringify(levels))
  }
})

test('thousands of random outlines, odd levels included, agree entry by entry', () => {
  // A small generator of its own, so a failure can be run again.
  let seed = 20261202
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const ODD = [0, 7, null, undefined, 1.5]
  for (let run = 0; run < 3000; run += 1) {
    const length = 1 + Math.floor(random() * 40)
    const levels = Array.from({ length }, () =>
      random() < 0.05 ? ODD[Math.floor(random() * ODD.length)] : 1 + Math.floor(random() * 6),
    )
    assert.deepEqual(linear(levels, { getIndex: getHierarchicalIndexes }), upstream(levels, getHierarchicalIndexes), JSON.stringify(levels))
    assert.deepEqual(linear(levels, {}), upstream(levels, getLinearIndexes), JSON.stringify(levels))
  }
})

test('other rules are left to the upstream code', () => {
  assert.equal(headingNumbering({ getLevel: () => 1 }), null)
  assert.equal(headingNumbering({ getIndex: () => 1 }), null)
  assert.notEqual(headingNumbering({ getLevel: getHeadlineLevel, getIndex: getHierarchicalIndexes }), null)
})
