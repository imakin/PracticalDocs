import assert from 'node:assert/strict'
import test from 'node:test'

import { TEXT_CASES, TEXT_CASE_MODES } from '../../src/utils/text-case.js'

test('the three modes are the ones offered', () => {
  assert.deepEqual(TEXT_CASE_MODES, ['upper', 'lower', 'capitalize'])
})

test('upper makes everything upper case', () => {
  assert.equal(TEXT_CASES.upper('Evaluating CNN model'), 'EVALUATING CNN MODEL')
})

test('lower makes everything lower case', () => {
  assert.equal(TEXT_CASES.lower('Evaluating CNN Model'), 'evaluating cnn model')
})

test('capitalize puts the first letter of each word up and the rest down', () => {
  assert.equal(TEXT_CASES.capitalize('evaluating CNN model'), 'Evaluating Cnn Model')
  assert.equal(TEXT_CASES.capitalize('TRADE-OFF (edge)'), 'Trade-Off (Edge)')
})

test('capitalize does not start a word after an apostrophe inside one', () => {
  assert.equal(TEXT_CASES.capitalize("don't stop, it's mine"), "Don't Stop, It's Mine")
  assert.equal(TEXT_CASES.capitalize('won\u2019t'), 'Won\u2019t')
  assert.equal(TEXT_CASES.capitalize('can\u02BCt'), 'Can\u02BCt')
  assert.equal(TEXT_CASES.capitalize("jum'at qur'an"), "Jum'at Qur'an")
  assert.equal(TEXT_CASES.capitalize("O'BRIEN"), "O'brien")
})

test('capitalize does not start a word after a digit', () => {
  assert.equal(TEXT_CASES.capitalize('the 3rd time'), 'The 3rd Time')
  assert.equal(TEXT_CASES.capitalize('21ST CENTURY'), '21st Century')
  assert.equal(TEXT_CASES.capitalize('4G network, mp3'), '4g Network, Mp3')
})

test('capitalize does not start a word after a combining mark', () => {
  // "cafes" with the accent written as a mark of its own after the e, as text from some systems is.
  assert.equal(TEXT_CASES.capitalize('cafe\u0301s'), 'Cafe\u0301s')
})

test('a quote before a word is not inside it, and a hyphen still starts a word', () => {
  assert.equal(TEXT_CASES.capitalize(`'kutip' "dua" \u2018tiga\u2019`), `'Kutip' "Dua" \u2018Tiga\u2019`)
  assert.equal(TEXT_CASES.capitalize("rock 'n' roll"), "Rock 'N' Roll")
  assert.equal(TEXT_CASES.capitalize("the writers' room"), "The Writers' Room")
  assert.equal(TEXT_CASES.capitalize('di-PHK, anak-anak, di rumah, ke-2'), 'Di-Phk, Anak-Anak, Di Rumah, Ke-2')
})

test('capitalize reads the text before a run to know whether the run starts a word', () => {
  // A run is the part of a word in one mark: the rest of the word comes before it.
  assert.equal(TEXT_CASES.capitalize('karta', 'ja'), 'karta')
  assert.equal(TEXT_CASES.capitalize("'t", 'don'), "'t")
  assert.equal(TEXT_CASES.capitalize('t stop', "don'"), 't Stop')
  assert.equal(TEXT_CASES.capitalize('rd', '3'), 'rd')
  assert.equal(TEXT_CASES.capitalize('\u0301s', 'cafe'), '\u0301s')
  // A run that does start a word.
  assert.equal(TEXT_CASES.capitalize('world', 'hello '), 'World')
  assert.equal(TEXT_CASES.capitalize('n', "rock '"), 'N')
  assert.equal(TEXT_CASES.capitalize('off', 'trade-'), 'Off')
  // Upper and lower case have no words and pay no attention to it.
  assert.equal(TEXT_CASES.upper('karta', 'ja'), 'KARTA')
  assert.equal(TEXT_CASES.lower('KARTA', 'JA'), 'karta')
})

test('accented letters follow the same rules', () => {
  assert.equal(TEXT_CASES.upper('ábaco único'), 'ÁBACO ÚNICO')
  assert.equal(TEXT_CASES.capitalize('ÁBACO único'), 'Ábaco Único')
})

test('empty and missing input give an empty string rather than an error', () => {
  for (const mode of TEXT_CASE_MODES) {
    assert.equal(TEXT_CASES[mode](''), '')
    assert.equal(TEXT_CASES[mode](null), '')
    assert.equal(TEXT_CASES[mode](undefined), '')
  }
})

test('pressing the same button twice changes nothing the second time', () => {
  for (const mode of TEXT_CASE_MODES) {
    const once = TEXT_CASES[mode]('Evaluating CNN model compression')
    assert.equal(TEXT_CASES[mode](once), once, mode)
  }
})
