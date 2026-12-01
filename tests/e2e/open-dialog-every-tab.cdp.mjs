/**
 * Open Document... in the save status popup opens the Open & Load dialog from every toolbar tab.
 *
 * The dialog's markup was rendered inside the Home tab's block of the ribbon, and of the classic
 * toolbar, so it existed only while Home was shown. On Insert, Table, Tools, Page, View or Export the
 * button did nothing. Worse, the press was remembered: going back to Home later brought the dialog up
 * on its own. The dialog now sits outside the tab blocks. It is teleported to the editor container, so
 * the ribbon looks exactly as it did.
 *
 * Driven by the mouse: the ribbon tabs, the status button, Open Document..., the dialog's Close button,
 * the Toolbar menu's Classic, the classic menu picker, the dialog's From Local File tab and Choose
 * Document File..., the Server API URL typed into the popup, Save, and a document's Open Document in
 * the server list. The file chooser is answered by the test with a document file of its own, written to
 * a temporary folder and removed at the end. The save goes to the test's own storage server
 * (`STORAGE_URL`), never the writer's. localStorage is put back by the harness.
 *
 * The one document the test saves is `pdoc-open-dialog-every-tab`, and nothing else is ever saved:
 * before the Server API URL is typed, the File Name field in the popup is read, and if it holds any
 * other name nothing is saved and the server list is not tried. On the old code the file never
 * opened, the name stayed `file-identifier`, and the save went out under that name, which the
 * writer's own data folder holds. The document is deleted before the run, and again on every way out
 * (the end, a failed check, a throw, Ctrl+C, a kill from `timeout`), after the harness has closed the
 * test's tabs, so no autosave can write it back.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { createDocumentSnapshot, serializeDocumentSnapshot } from '../../src/utils/document-file.js'
import { openEditor, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
// The title of the test's document file, and so the only name it may be saved under.
const NAME = 'pdoc-open-dialog-every-tab'

// Deletes the test's document from the storage server and says whether it is gone from the list.
// Synchronous, in a child process, so it also runs in the 'exit' handler, which cannot wait.
const GONE = `
  const [storage, name] = process.argv.slice(1)
  const gone = async () => {
    const removed = await fetch(storage + '/api/documents/' + name, { method: 'DELETE', signal: AbortSignal.timeout(10000) })
    if (removed.status !== 200 && removed.status !== 404) return false
    const list = await fetch(storage + '/api/documents', { signal: AbortSignal.timeout(10000) })
    return !(await list.json()).documents.some((d) => d.id === name || d.filename === name)
  }
  gone().then((yes) => process.exit(yes ? 0 : 1), () => process.exit(1))
`
const removeStored = () => {
  try {
    execFileSync(process.execPath, ['-e', GONE, STORAGE, NAME], { stdio: 'ignore', timeout: 25000 })
    return true
  } catch {
    return false
  }
}

// The document file the From Local File path opens.
const FILE_TEXT = 'Dokumen dari berkas lokal.'
const localDir = await mkdtemp(path.join(tmpdir(), 'pdoc-open-dialog-every-tab-'))
// Every way out of the harness ends in process.exit, after the test's tabs are closed.
process.on('exit', () => {
  rmSync(localDir, { recursive: true, force: true })
  if (!removeStored()) {
    console.error(`FAIL: ${NAME} could not be deleted from ${STORAGE}`)
    process.exitCode = 1
  }
})
if (!removeStored()) {
  console.error(`RESULT: FAILED -- ${NAME} was on ${STORAGE} before the run and could not be deleted`)
  process.exit(1)
}
const localFile = path.join(localDir, `${NAME}.json`)
await writeFile(localFile, serializeDocumentSnapshot(createDocumentSnapshot({
  content: `<p>${FILE_TEXT}</p>`,
  document: { title: NAME },
  page: {
    layout: 'page',
    size: { label: 'A4', width: 21, height: 29.7 },
    margin: { left: 3.18, right: 3.18, top: 2.54, bottom: 2.54 },
    orientation: 'portrait',
    background: '#ffffff',
    watermark: { type: 'compact', alpha: 0.2, fontColor: '#000000', fontSize: 16, fontFamily: 'SimSun', fontWeight: 'normal', text: '' },
    showBreakMarks: false,
    showLineNumber: false,
    showBookmark: false,
    showToc: false,
    zoomLevel: 100,
    preview: { enabled: false },
  },
  editorVersion: 'test',
})))

const t = await openEditor({ name: 'open-dialog-every-tab' })
const { check } = t

const STATUS = `document.querySelector('[data-testid="document-status"]')`
const tab = (label) => `[...document.querySelectorAll('.pdoc-ribbon-tabs-item')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(label)})`
const button = (text) => `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const OPEN = `[...document.querySelectorAll('.pdoc-document-button-container button')].find((el) => el.offsetParent && el.textContent.trim() === 'Open Document...')`
const HEADER = `[...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && el.textContent.includes('Open & Load Document'))`
// A button of the dialog that carries this header.
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
// Asked only while there are changes nobody saved.
const REPLACE = dialogButton('Replace the current document?', 'Open Document')
const shown = async (expression, tries = 50) => {
  for (let i = 0; i < tries; i += 1) {
    if (await t.evaluate(`!!(${expression})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)) return true
    await sleep(200)
  }
  return false
}
const gone = async (expression) => {
  for (let i = 0; i < 25; i += 1) {
    if (!(await t.evaluate(`!!(${expression})`))) return true
    await sleep(200)
  }
  return false
}
// Presses Open Document... in the popup and says whether the dialog came up.
const pressOpen = async () => {
  await t.click('the save status button', STATUS)
  if (!(await shown(OPEN))) throw new Error('the save status popup did not open')
  await sleep(300)
  await t.click('Open Document...', OPEN)
  const opened = await shown(HEADER, 15)
  if (!opened && (await t.evaluate(`!!(${OPEN})`))) {
    // Nothing came up and the popup is still open: close it the way it was opened.
    await t.click('the save status button', STATUS)
    await sleep(500)
  }
  return opened
}
const closeDialog = async () => {
  await t.click('the dialog\'s Close button', dialogButton('Open & Load Document', 'Close'))
  return gone(HEADER)
}
const pageText = () => t.evaluate(`[...document.querySelectorAll('.ProseMirror p')].map((p) => p.textContent).join(' | ')`)

// ---------------------------------------------------------------------------------------------
console.log('\nFrom every tab of the ribbon')
const labels = await t.evaluate(`[...document.querySelectorAll('.pdoc-ribbon-tabs-item')].map((el) => el.textContent.trim())`)
check('the ribbon has its seven tabs', labels.length === 7, JSON.stringify(labels))
for (const label of labels) {
  await t.click(`the ${label} tab`, tab(label))
  await sleep(500)
  const opened = await pressOpen()
  check(`on ${label}, Open Document... opens the dialog`, opened)
  if (opened) check(`  and its Close button closes it`, await closeDialog())
  check(`  and the dialog's markup is not in the ribbon`,
    await t.evaluate(`!document.querySelector('.pdoc-ribbon-container [data-testid="open-json-input"], .pdoc-ribbon-container [class*="dialog"]')`))
}

console.log('\nGoing back to Home brings up nothing nobody asked for')
await t.click('the Insert tab', tab('Insert'))
await sleep(500)
if (await pressOpen()) await closeDialog()
await t.click('the Home tab', tab('Home'))
await sleep(1500)
check('no dialog is open on Home', !(await t.evaluate(`!!(${HEADER})`)))
if (await t.evaluate(`!!(${HEADER})`)) await closeDialog()

// ---------------------------------------------------------------------------------------------
console.log('\nFrom a document file, with the Table tab shown')
await t.call('DOM.enable', {}, t.sessionId)
await t.call('Page.setInterceptFileChooserDialog', { enabled: true }, t.sessionId)
await t.click('the Table tab', tab('Table'))
await sleep(500)
const openedOnTable = await pressOpen()
check('on Table, Open Document... opens the dialog for a file', openedOnTable)
const LOCAL_TAB = `[...document.querySelectorAll('.pdoc-tabs__nav-item')].find((el) => el.offsetParent && (el.textContent || '').includes('From Local File'))`
if (openedOnTable) {
  await shown(LOCAL_TAB)
  await t.click('the From Local File tab', LOCAL_TAB)
  await shown(button('Choose Document File...'))
  await t.click('Choose Document File...', button('Choose Document File...'))
  // The chooser is intercepted; it is answered by putting the file on the dialog's own file input.
  const { root } = await t.call('DOM.getDocument', { depth: 0 }, t.sessionId)
  const { nodeId } = await t.call('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-testid="open-json-input"]' }, t.sessionId)
  await t.call('DOM.setFileInputFiles', { files: [localFile], nodeId }, t.sessionId)
  await sleep(1200)
  if (await shown(REPLACE, 5)) await t.click('the confirmation', REPLACE)
  await sleep(2500)
  check('the file\'s document is on the page', (await pageText()).includes(FILE_TEXT), JSON.stringify(await pageText()))
  check('and the dialog closed', await gone(HEADER))
}

// ---------------------------------------------------------------------------------------------
console.log('\nFrom the server list, with the View tab shown')
await t.click('the save status button', STATUS)
await shown(OPEN)
// The name the save would go out under, read from the popup's File Name field before the Server API
// URL points anywhere real. Any name but the test's own and nothing is saved.
const NAME_FIELD = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && el.textContent.includes('File Name'))?.querySelector('input')`
const savingAs = await t.evaluate(`(${NAME_FIELD})?.value ?? null`)
const ownName = savingAs === NAME
check(`the document would be saved as ${NAME}, the name of the test's own file`, ownName, JSON.stringify(savingAs))
if (ownName) {
  // The Server API URL typed into the popup, the way the writer sets it.
  const FIELD = `[...document.querySelectorAll('.pdoc-server-url-field input')].find((el) => el.offsetParent && /documents\\/save/.test(el.value || el.placeholder || ''))`
  await t.click('the Server API URL field', FIELD, { clickCount: 3 })
  await t.type(`${STORAGE}/api/documents/save`)
  await sleep(400)
  await t.click('Save', `[...document.querySelectorAll('.pdoc-document-button-container button')].find((el) => el.offsetParent && el.textContent.trim() === 'Save')`)
  await sleep(2500)
  // A change after the save, so opening the stored document visibly replaces it.
  const firstParagraph = `document.querySelector('.ProseMirror p')`
  await t.click('the first paragraph', firstParagraph)
  await t.key('End')
  await t.type(' Diubah sesudah disimpan.')
  await sleep(800)
  check('the change after the save is on the page', (await pageText()).includes('Diubah'), JSON.stringify(await pageText()))
} else {
  console.log('  Not saved, so the server list is not tried.')
  await t.click('the save status button, to close the popup', STATUS)
  await sleep(500)
}
await t.click('the View tab', tab('View'))
await sleep(500)
const openedOnView = await pressOpen()
check('on View, Open Document... opens the dialog for the server list', openedOnView)
const SERVER_TAB = `[...document.querySelectorAll('.pdoc-tabs__nav-item')].find((el) => el.offsetParent && (el.textContent || '').includes('From Server'))`
const ROW_OPEN = `[...document.querySelectorAll('.pdoc-list-item')].filter((el) => el.offsetParent && el.textContent.includes('pdoc-open-dialog-every-tab')).map((el) => [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document')).find(Boolean)`
if (openedOnView) await t.click('the From Server tab', SERVER_TAB)
const listed = ownName && openedOnView && (await shown(ROW_OPEN))
if (ownName && openedOnView) {
  check('the server list shows the saved document', listed,
    JSON.stringify(await t.evaluate(`[...document.querySelectorAll('.pdoc-list-item')].map((el) => el.textContent.trim().slice(0, 60))`)))
}
if (openedOnView && !listed) await closeDialog()
if (listed) {
  await t.click('the document\'s Open Document', ROW_OPEN)
  await sleep(1200)
  if (await shown(REPLACE, 5)) await t.click('the confirmation', REPLACE)
  await sleep(2500)
  const text = await pageText()
  check('the stored document is on the page, without the later change', text.includes(FILE_TEXT) && !text.includes('Diubah'), JSON.stringify(text))
  check('and the dialog closed', await gone(HEADER))
}
await t.shoot('open-dialog-every-tab.png')

// ---------------------------------------------------------------------------------------------
console.log('\nFrom the classic toolbar, with another menu shown')
await t.click('the Toolbar menu', button('Toolbar'))
const CLASSIC = `[...document.querySelectorAll('.pdoc-dropdown__item, [class*="dropdown__item"]')].find((el) => el.offsetParent && el.textContent.trim() === 'Classic')`
await shown(CLASSIC)
await t.click('Classic', CLASSIC)
await sleep(1200)
const PICKER = `document.querySelector('.pdoc-classic-menu .pdoc-select, .pdoc-classic-menu [class*="select__wrap"], .pdoc-classic-menu [class*="input"]')`
await t.click('the classic menu picker', PICKER)
const INSERT_OPTION = `[...document.querySelectorAll('[class*="select-option"]')].find((el) => el.offsetParent && el.textContent.trim() === 'Insert')`
await shown(INSERT_OPTION)
await t.click('Insert in the picker', INSERT_OPTION)
await sleep(800)
const picked = await t.evaluate(`(document.querySelector('.pdoc-classic-menu input')?.value || '').trim()`)
check('the classic toolbar shows the Insert menu', picked === 'Insert', JSON.stringify(picked))
const classicOpened = await pressOpen()
check('on the classic Insert menu, Open Document... opens the dialog', classicOpened)
if (classicOpened) check('  and its Close button closes it', await closeDialog())

await t.done('Open Document... opens the dialog from every tab, in both toolbars, and the dialog still opens files and stored documents.')
