/**
 * The save status popup says "Saved at" once.
 *
 * Its second row is a label, "Saved at:", followed by the time of the last save. The time was written
 * with the same words the status button uses on its own, "Saved at {time}", so after a save the row
 * read "Saved at: Saved at 2 seconds ago", and the same again each time the popup was opened and the
 * time drawn anew. The row now gives the label once and the time after it: "Saved at: 2 seconds ago".
 * The status button, which has no label, still says "Saved at 2 seconds ago".
 *
 * Driven by the mouse: the status button, the Local Storage radio and Save. Saving to Local Storage
 * writes only to this browser's localStorage, which the harness puts back at the end; the Server API
 * URL points at an address that never resolves while the test runs. The checks read the row as drawn.
 *
 * Endpoints come from EDITOR_URL and CDP_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, sleep } from './lib/harness.mjs'

const t = await openEditor({ name: 'save-status-saved-at' })
const { check } = t

const STATUS = `document.querySelector('[data-testid="document-status"]')`
const POPUP = `[...document.querySelectorAll('.pdoc-document-status-container')].find((el) => el.offsetParent)`
// The popup's second row, as drawn.
const savedRow = () => t.evaluate(`(() => {
  const box = ${POPUP}
  return box ? box.children[1]?.textContent.replace(/\\s+/g, ' ').trim() ?? null : null
})()`)
const buttonText = () => t.evaluate(`(${STATUS})?.textContent.replace(/\\s+/g, ' ').trim() ?? null`)
const count = (text, words) => (String(text ?? '').match(new RegExp(words, 'g')) || []).length
// The popup zooms in, and a click before it has finished does nothing.
const shown = async (expression) => {
  for (let i = 0; i < 50; i += 1) {
    if (await t.evaluate(`!!(${expression})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)) return true
    await sleep(200)
  }
  return false
}
const openPopup = async () => {
  await t.click('the save status button', STATUS)
  if (!(await shown(POPUP))) throw new Error('the save status popup did not open')
  await sleep(400)
}
const closePopup = async () => {
  await t.click('the save status button', STATUS)
  await sleep(600)
}

console.log('\nBefore the first save')
await openPopup()
const unsaved = await savedRow()
check('the row says the document is unsaved, after the label', unsaved === 'Saved at: Unsaved', JSON.stringify(unsaved))

console.log('\nAfter a save')
await t.click('the Local Storage radio', `[...document.querySelectorAll('.pdoc-save-target-group label')].find((el) => el.textContent.trim() === 'Local Storage')`)
await sleep(400)
await t.click('the Save button', `[...document.querySelectorAll('.pdoc-document-button-container button')].find((el) => el.textContent.trim() === 'Save')`)
await sleep(1500)
const button = await buttonText()
check('the status button says "Saved at" once', count(button, 'Saved at') === 1, JSON.stringify(button))
await openPopup()
const afterSave = await savedRow()
check('the row says "Saved at" once', count(afterSave, 'Saved at') === 1, JSON.stringify(afterSave))
// What follows the label is the time alone: not "Unsaved", and not the label's words again.
const time = (afterSave ?? '').startsWith('Saved at: ') ? afterSave.slice('Saved at: '.length) : null
check('the row is the label and then the time alone', Boolean(time) && !/saved/i.test(time), JSON.stringify(afterSave))
await t.shoot('save-status-saved-at.png')

console.log('\nAfter the time is drawn anew')
await closePopup()
// Long enough for the time since the save to read differently.
await sleep(8000)
await openPopup()
const later = await savedRow()
check('the time was drawn anew', later !== afterSave, `${JSON.stringify(afterSave)} then ${JSON.stringify(later)}`)
check('the row still says "Saved at" once', count(later, 'Saved at') === 1, JSON.stringify(later))
await closePopup()

await t.done('the save status popup says "Saved at" once, after a save and when the time is drawn anew.')
