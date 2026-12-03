/**
 * The break marks show the end of every paragraph and heading and every line break, whenever they
 * are shown, including for what was typed while they were hidden.
 *
 * The marks are kept only while they are shown, and built for the whole document when they are
 * turned on (`src/extensions/break-marks.js`); before, they were kept up to date all the time, hidden
 * or not. So what this checks is that a mark is where it belongs after each way of getting there:
 * turned on, typed into while on, turned off, typed into while off, turned on again.
 *
 * A mark is counted in the page: `.tiptap-invisible-character--paragraph` inside each paragraph and
 * heading, `--break` before each line break.
 *
 * Driven by the keyboard and the mouse: the lines typed, Shift+Enter for a line break, "# " for a
 * heading, and the Page tab's Line Breaks button. Nothing is saved: the Server API URL is under
 * `.invalid`. localStorage is put back by the harness.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'break-marks' })
const { evaluate, call, sessionId, click, key, check, byText } = t

const SHIFT = 8
const enter = () => key('Enter')
const lineBreak = () => key('Enter', { modifiers: SHIFT })
// Key by key, as a writer types: "# " is an input rule, which reads typed text.
const write = async (text) => {
  for (const char of text) {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char }, sessionId)
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char }, sessionId)
    await sleep(20)
  }
  await sleep(150)
}

const count = () => evaluate(`(() => {
  const root = document.querySelector('.ProseMirror')
  const blocks = [...root.querySelectorAll('p, h1, h2, h3, h4, h5, h6')].filter((el) => !el.closest('[contenteditable="false"]'))
  const marked = blocks.filter((el) => el.querySelector(':scope > .tiptap-invisible-character--paragraph'))
  return {
    blocks: blocks.length,
    marked: marked.length,
    paragraphMarks: root.querySelectorAll('.tiptap-invisible-character--paragraph').length,
    // A line break the writer typed, not the ones inside a chapter label drawn on two lines.
    breaks: [...root.querySelectorAll('br:not(.ProseMirror-trailingBreak)')].filter((el) => !el.closest('[contenteditable="false"]')).length,
    breakMarks: root.querySelectorAll('.tiptap-invisible-character--break').length,
  }
})()`)
const LINE_BREAKS = `[...document.querySelectorAll('.pdoc-toolbar-container button')].find((b) => b.offsetParent && (b.textContent || '').trim() === 'Line Breaks')`
const toggle = async () => {
  await click('the Page tab', byText('.pdoc-ribbon-tabs-item', 'Page'))
  await sleep(400)
  await click('the Line Breaks button', LINE_BREAKS)
  await sleep(600)
  await click('the Home tab', byText('.pdoc-ribbon-tabs-item', 'Home'))
  await sleep(400)
}
const lastLine = `[...document.querySelectorAll('.ProseMirror > p, .ProseMirror > h1')].pop()`
const atEnd = async () => {
  await click('the last line', lastLine)
  await key('End')
  await sleep(200)
}

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await write('Satu')
await enter()
await write('# Judul bagian')
await enter()
await write('Dua')
await lineBreak()
await write('Tiga')
await sleep(800)

console.log('\nCase A: hidden, there are no marks')
let seen = await count()
check('no paragraph mark is drawn', seen.paragraphMarks === 0, JSON.stringify(seen))
check('no line break mark is drawn', seen.breakMarks === 0, JSON.stringify(seen))

console.log('\nCase B: turned on, every paragraph, heading and line break is marked')
await toggle()
seen = await count()
check('the heading was made', await evaluate(`!!document.querySelector('.ProseMirror h1')`))
check('every paragraph and heading ends in a mark', seen.blocks > 0 && seen.marked === seen.blocks && seen.paragraphMarks === seen.blocks, JSON.stringify(seen))
check('every line break is marked', seen.breaks === 1 && seen.breakMarks === seen.breaks, JSON.stringify(seen))

console.log('\nCase C: typed into while on, the new paragraph and line break are marked')
await atEnd()
await enter()
await write('Empat')
await lineBreak()
await write('Lima')
await sleep(800)
seen = await count()
check('every paragraph and heading ends in a mark', seen.marked === seen.blocks && seen.paragraphMarks === seen.blocks, JSON.stringify(seen))
check('every line break is marked', seen.breaks === 2 && seen.breakMarks === seen.breaks, JSON.stringify(seen))

console.log('\nCase D: turned off, the marks go')
await toggle()
seen = await count()
check('no paragraph mark is drawn', seen.paragraphMarks === 0, JSON.stringify(seen))
check('no line break mark is drawn', seen.breakMarks === 0, JSON.stringify(seen))

console.log('\nCase E: typed into while off, and turned on again, what was typed is marked')
await atEnd()
await enter()
await write('Enam')
await lineBreak()
await write('Tujuh')
await enter()
await write('## Sub bagian')
await sleep(800)
await toggle()
seen = await count()
check('every paragraph and heading ends in a mark', seen.marked === seen.blocks && seen.paragraphMarks === seen.blocks, JSON.stringify(seen))
check('every line break is marked', seen.breaks === 3 && seen.breakMarks === seen.breaks, JSON.stringify(seen))

await t.done('the break marks are where they belong, however the document got there.')
