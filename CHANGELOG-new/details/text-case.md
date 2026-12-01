# Change Case

## Goal

Three buttons in the selection bar. Press one, the selected text becomes upper case, lower case, or
capitalized. Nothing else.

## Behaviour

```
evaluating cnn model trade-off (edge)
  UPPERCASE   ->  EVALUATING CNN MODEL TRADE-OFF (EDGE)
  lowercase   ->  evaluating cnn model trade-off (edge)
  Capitalize  ->  Evaluating Cnn Model Trade-Off (Edge)
```

Capitalize puts the first letter of each word up and the rest down, which is what the word is normally
taken to mean. An earlier attempt left the rest of each word untouched so that acronyms survived; that
was cleverness the user had not asked for, and an application that guesses does the unexpected.

With nothing selected the command does nothing and reports it.

## Where a word starts

A word is letters, the accent marks written on them and digits. A letter starts a word when what
comes before it is none of those: a space, a hyphen, a bracket, a quote, the start of the line.

```
don't stop, it's the 3rd time  ->  Don't Stop, It's The 3rd Time
jum'at ke-2, qur'an            ->  Jum'at Ke-2, Qur'an
di-PHK, anak-anak              ->  Di-Phk, Anak-Anak
'kutip' rock 'n' roll          ->  'Kutip' Rock 'N' Roll
```

- An apostrophe between two word characters is inside the word: `don't`, `jum'at`, straight or curly
  (U+2019) or the letter apostrophe (U+02BC). One with no word character before it is a quote, and
  the letter after it starts a word: `'Kutip'`, `'N'`. So `O'BRIEN` becomes `O'brien`.
- A letter after a digit is in the same word: `3rd`, `21st`. So `4G` becomes `4g`, as `CNN` becomes
  `Cnn`.
- An accent written as a mark of its own after its letter (U+0301 after an `e`, as some systems write
  `e` with an acute) does not start a word after it.
- A hyphen still starts a word, as `Trade-Off` always has.
- Bold, a link or any other mark that starts or stops inside a word does not start a word there: the
  run is told the text before it in the same line, so `ja` + **`kar`** + `ta` becomes `Jakarta`, not
  `JaKarTa`. A line break, a picture, a formula or any other thing that is not text starts afresh,
  and so does each paragraph.
- The start of the selection is the start of a word, whatever is before it in the line. That is how
  it was, and it is unchanged.

Before 2026-12-01 every letter after anything that was not a letter started a word, and so did the
start of every run: `Don'T`, `3Rd`, `Jum'At`, `JaKarTa`.

## The one part that is not simple

The text is replaced run by run, back to front, rather than wholesale. Replacing a whole selection
would drop every mark inside it - bold, links, colour, font - and rewriting front to back would shift
the positions of the runs still to come. A bold word stays bold through all three changes.

## Tests

- `tests/unit/text-case.test.mjs`, 12 tests on the transforms themselves, among them where a word
  starts and the text before a run.
- `tests/e2e/text-case.cdp.mjs`, 22 checks, driven by the mouse and the keyboard: it types its own
  document, makes the bold runs with Ctrl+B, selects with Ctrl+A and clicks the buttons in the
  selection bar. It checks the text drawn, and that each bold run is still bold and still covers the
  same letters. On the code before 2026-12-01, 4 of its checks fail (`Don'T`, `3Rd`, `Jum'At`,
  `JaKarTa`).

```bash
npm run test:unit:text-case
npm run test:e2e:text-case
```
