/**
 * A code block is highlighted by one plugin, once.
 *
 * Tiptap's `extend()` copies every field of the extension it extends into the new one, and
 * `this.parent` is then the same field of that extension. The code block extends
 * `CodeBlockLowlight`, whose plugins are its parent's plus a highlighting plugin, and named no
 * plugins of its own, so that function ran twice - as itself and as its own parent - and the editor
 * had two highlighting plugins. Each walked the whole document twice after every transaction, looking
 * for code blocks whether there were any or not, and both drew the same highlighting, which the view
 * merged into one.
 *
 * Checked: a code block made with the fence shortcut and typed into is highlighted, and the editor has
 * one highlighting plugin (read from the editor, never driven through it); then, after a line typed
 * in the paragraph below the block, the code is still highlighted.
 *
 * Driven by the keyboard and the mouse: the fence typed key by key, the code typed, a click in the
 * paragraph below the block. Nothing is saved: the Server API URL is under `.invalid`. localStorage
 * is put back by the harness.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'code-highlight-once' })
const { evaluate, call, sessionId, click, key, check } = t

// Key by key, as a writer types: the fence shortcut is an input rule, which reads typed text.
const typeText = async (text) => {
  for (const char of text) {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char }, sessionId)
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char }, sessionId)
    await sleep(30)
  }
  await sleep(300)
}

const highlighting = () => evaluate(`(() => {
  const code = document.querySelector('.ProseMirror pre code')
  const pieces = code ? [...code.querySelectorAll('[class*="hljs-"]')].map((el) => el.className.trim()) : []
  return {
    block: !!code,
    pieces,
    plugins: window.__ed.view.state.plugins.map((p) => p.key).filter((k) => /^lowlight\\$/.test(k)).length,
  }
})()`)

console.log('\nCase A: a code block typed with the fence shortcut')
await click('the empty page', `document.querySelector('.ProseMirror p')`)
await typeText('```javascript ')
await typeText('const jumlah = tambah(1, 2)')
await key('Enter')
await typeText('return jumlah')
await sleep(1000)
let seen = await highlighting()
check('the fence made a code block', seen.block)
check('the code is highlighted', seen.pieces.some((name) => name.includes('hljs-keyword')), JSON.stringify(seen.pieces))
check('the editor has one highlighting plugin', seen.plugins === 1, `${seen.plugins}`)

console.log('\nCase B: after a line typed in a paragraph below the block')
// The empty paragraph the editor keeps after the last block.
await click('the paragraph below the code block', `(() => {
  const blocks = [...document.querySelector('.ProseMirror').children]
  const at = blocks.findIndex((el) => el.tagName === 'PRE' || el.querySelector('pre'))
  return blocks.slice(at + 1).find((el) => el.tagName === 'P')
})()`)
await typeText('Paragraf sesudah kode.')
await sleep(1000)
seen = await highlighting()
const paragraph = await evaluate(`[...document.querySelectorAll('.ProseMirror p')].some((p) => (p.textContent || '').includes('Paragraf sesudah kode.'))`)
check('the line went into a paragraph', paragraph)
check('the code is still highlighted', seen.pieces.some((name) => name.includes('hljs-keyword')), JSON.stringify(seen.pieces))

await t.done('the code block is highlighted by one plugin, once.')
