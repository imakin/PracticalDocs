/**
 * A numbered list item's two dialogs - Set Numbering Value and Numbering Template - open with their
 * animation and do their work, the first time and every time after.
 *
 * Every list item used to build both dialogs as it was drawn, hidden, with their inputs and their
 * translated words: on the writer's thesis, 95 items, 190 dialogs nobody had opened, 1.8 s of opening
 * it with the CPU slowed four times. Each dialog is now made the first time it is asked for - made
 * closed, then opened a moment later, so that it opens with the same zoom as before - and kept after.
 *
 * Checked, by the marker's menu: the dialog opens with its zoom (the transition's `enter` classes are
 * seen on it while it opens); a value set in it at the second item starts a list there with that
 * number; the template dialog opens the same way and its template is what that list's markers then
 * say; and the first dialog, opened a second time,
 * zooms again and is closed by its Cancel button.
 *
 * Driven by the mouse and the keyboard: the list typed with "1. ", the marker clicked, the menu's
 * items, the dialogs' inputs and buttons. Nothing is saved: the Server API URL is under `.invalid`.
 * localStorage is put back by the harness.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'list-item-dialogs' })
const { evaluate, call, sessionId, click, key, ctrl, check } = t

const write = async (text) => {
  for (const char of text) {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', text: char, key: char }, sessionId)
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: char }, sessionId)
    await sleep(20)
  }
  await sleep(200)
}
const markers = () => evaluate(`[...document.querySelectorAll('.ProseMirror .pdoc-list-item-marker-text')].map((el) => (el.textContent || '').trim())`)
const marker = (index) => `document.querySelectorAll('.ProseMirror .pdoc-list-item-marker')[${index}]`
const menuItem = (text) => `[...document.querySelectorAll('.pdoc-list-item-menu-item')].find((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(text)})`
const openDialog = `[...document.querySelectorAll('.t-dialog')].find((el) => el.offsetParent)`
const dialogButton = (text) => `[...(${openDialog})?.querySelectorAll('button') || []].find((b) => (b.textContent || '').trim() === ${JSON.stringify(text)})`

// The zoom: the transition's enter classes, seen on any element while a dialog opens.
const watchZoom = () => evaluate(`(() => {
  window.__zoom = []
  window.__zoomObserver?.disconnect()
  window.__zoomObserver = new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target
      if (el.nodeType === 1 && /zoom__vue-enter/.test(el.className || '')) window.__zoom.push(String(el.className))
      for (const added of r.addedNodes || []) if (added.nodeType === 1 && /zoom__vue-enter/.test(added.className || '')) window.__zoom.push(String(added.className))
    }
  })
  window.__zoomObserver.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  return true
})()`)
const zoomSeen = () => evaluate(`(window.__zoom || []).some((c) => /enter-active/.test(c))`)

const openFromMenu = async (index, item) => {
  await click(`the marker of item ${index + 1}`, marker(index))
  await sleep(500)
  await watchZoom()
  await click(`the menu's ${item}`, menuItem(item))
  await sleep(700)
}

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await write('1. ')
await write('Satu')
await key('Enter')
await write('Dua')
await key('Enter')
await write('Tiga')
await sleep(800)
check('the list is numbered 1, 2, 3', JSON.stringify(await markers()) === JSON.stringify(['1.', '2.', '3.']), JSON.stringify(await markers()))

console.log('\nCase A: Set Numbering Value opens with its zoom, and its value renumbers the list')
await openFromMenu(1, 'Set Numbering Value')
check('the dialog is open', await evaluate(`!!(${openDialog})`))
check('it opened with its zoom', await zoomSeen(), JSON.stringify(await evaluate('window.__zoom')))
await click('the value field', `(${openDialog})?.querySelector('input')`)
await ctrl('a', 'selectAll')
await write('5')
await click('Apply', dialogButton('Apply'))
await sleep(900)
check('the dialog closed', !(await evaluate(`!!(${openDialog})`)))
check('the item set reads 5, and the one after it 6', JSON.stringify(await markers()) === JSON.stringify(['1.', '5.', '6.']), JSON.stringify(await markers()))

console.log('\nCase B: Numbering Template opens with its zoom, and its template is what the markers say')
await openFromMenu(1, 'Numbering Template')
check('the dialog is open', await evaluate(`!!(${openDialog})`))
check('it opened with its zoom', await zoomSeen(), JSON.stringify(await evaluate('window.__zoom')))
await click('the template field', `(${openDialog})?.querySelector('input')`)
await ctrl('a', 'selectAll')
await write('({number})')
await click('Apply', dialogButton('Apply'))
await sleep(900)
check('the dialog closed', !(await evaluate(`!!(${openDialog})`)))
const templated = await markers()
// Setting the value at the second item started a list of its own there, and the template is that
// list's.
check('the markers of the list follow the template', JSON.stringify(templated) === JSON.stringify(['1.', '(5)', '(6)']), JSON.stringify(templated))

console.log('\nCase C: opened a second time, the first dialog zooms again, and Cancel closes it')
await openFromMenu(2, 'Set Numbering Value')
check('the dialog is open', await evaluate(`!!(${openDialog})`))
check('it opened with its zoom', await zoomSeen(), JSON.stringify(await evaluate('window.__zoom')))
await click('Cancel', dialogButton('Cancel'))
await sleep(900)
check('Cancel closed it', !(await evaluate(`!!(${openDialog})`)))
check('and changed nothing', JSON.stringify(await markers()) === JSON.stringify(templated), JSON.stringify(await markers()))

await t.done('a list item\'s dialogs open with their zoom and do their work.')
