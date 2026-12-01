// Changing the case of a piece of text. Nothing clever.

// What a word is made of: letters, the marks written on them (an accent can be a character of its
// own, after its letter) and digits. "3rd" is one word, and so is "cafe" + U+0301 + "s".
const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u
// An apostrophe between two word characters is inside the word: "don't", "jum'at". One with no word
// character before it is a quote: the n of "rock 'n' roll" starts a word.
const APOSTROPHE = /['\u2019\u02BC]/u
const LETTER = /\p{L}/u

// Whether the character after `previous` (with `beforePrevious` before that) is inside a word.
const insideWord = (previous, beforePrevious) =>
  previous !== undefined &&
  (WORD_CHARACTER.test(previous) ||
    (APOSTROPHE.test(previous) && beforePrevious !== undefined && WORD_CHARACTER.test(beforePrevious)))

export const TEXT_CASES = {
  upper: (text) => String(text ?? '').toLocaleUpperCase(),
  lower: (text) => String(text ?? '').toLocaleLowerCase(),
  // First letter of each word up, everything else down. A hyphen or a space starts a new word; an
  // apostrophe inside a word, a digit and an accent mark do not. `before` is the text in front of
  // this piece, when the piece is only part of a line: a word that starts there goes on here.
  capitalize: (text, before = '') => {
    const characters = [...String(text ?? '').toLocaleLowerCase()]
    const context = [...String(before ?? '')].slice(-2)
    let beforePrevious = context.length === 2 ? context[0] : undefined
    let previous = context.length > 0 ? context[context.length - 1] : undefined
    let result = ''
    for (const character of characters) {
      const startsWord = LETTER.test(character) && !insideWord(previous, beforePrevious)
      result += startsWord ? character.toLocaleUpperCase() : character
      beforePrevious = previous
      previous = character
    }
    return result
  },
}

export const TEXT_CASE_MODES = Object.keys(TEXT_CASES)
