import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildReferencePlan,
  TABLE_TEXT_PROFILE_ID,
} from '../../src/utils/document-references.js'

// The two paragraph profiles as they are built in, in their built-in order: Normal first.
const profiles = [
  { id: 'profile-paragraph', name: 'Normal (Text)', enabled: false, targetType: 'paragraph' },
  { id: TABLE_TEXT_PROFILE_ID, name: 'Table Text', enabled: false, targetType: 'paragraph' },
]
const profileOf = (descriptors, list = profiles) =>
  buildReferencePlan(descriptors, { profiles: list }).targets.map((target) => target.numberingProfileId)

test('a new paragraph in a table cell starts on Table Text', () => {
  assert.deepEqual(
    profileOf([{ pos: 3, targetType: 'paragraph', inTableCell: true }]),
    [TABLE_TEXT_PROFILE_ID],
  )
})

test('a new paragraph outside a table starts on Normal, wherever Table Text is in the list', () => {
  assert.deepEqual(profileOf([{ pos: 0, targetType: 'paragraph' }]), ['profile-paragraph'])
  assert.deepEqual(
    profileOf([{ pos: 0, targetType: 'paragraph' }], [...profiles].reverse()),
    ['profile-paragraph'],
  )
})

test('a paragraph in a cell that already names a profile keeps it', () => {
  // A cell written before Table Text existed is stored on Normal and stays there; the descriptor
  // does not even mark it as a new cell paragraph, but the named profile wins either way.
  assert.deepEqual(
    profileOf([
      { pos: 3, targetType: 'paragraph', numberingProfileId: 'profile-paragraph' },
      { pos: 9, targetType: 'paragraph', inTableCell: true, numberingProfileId: 'profile-paragraph' },
    ]),
    ['profile-paragraph', 'profile-paragraph'],
  )
})

test('without Table Text in the list, a new cell paragraph falls back to Normal', () => {
  assert.deepEqual(
    profileOf([{ pos: 3, targetType: 'paragraph', inTableCell: true }], [profiles[0]]),
    ['profile-paragraph'],
  )
})
