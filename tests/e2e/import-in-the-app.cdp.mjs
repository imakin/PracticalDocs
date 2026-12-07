/**
 * Import Document... in the save status popup, as the writer uses it: the button, the file chooser,
 * the progress while the server imports, the report of what was dropped, changed or estimated, the
 * imported document open on the page, its first Save going back to its own folder, and opening it
 * again. Then a name already taken (Cancel, Import as a Copy, Replace), files the server refuses (not
 * a document, too large), a .doc on a server without LibreOffice, a second server, and the classic
 * toolbar.
 *
 * Every step is a press of a real control, and the file chooser is answered with a file the way the
 * writer's choice answers it. What the report must say comes from the command line's --json for the
 * same file: the dialog shows what the importer reported, no more and no less.
 *
 * Endpoints come from CDP_URL, EDITOR_URL, STORAGE_URL, STORAGE_B_URL and STORAGE_DATA_DIR, the private
 * stack's (`node tests/stack.mjs run import-in-the-app`). One more throwaway server, without
 * LibreOffice, is this test's own. The documents are this test's own, removed before the run and on
 * every way out.
 */
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import WebSocket from 'ws'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const ED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CDP = required('CDP_URL').replace(/\/$/, '')
const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const STORAGE_B = required('STORAGE_B_URL').replace(/\/$/, '')
const DATA = path.resolve(required('STORAGE_DATA_DIR'))
const FIXTURES = path.join(ED, 'tests', 'import', 'fixtures')
const CLI = path.join(ED, 'tools', 'import', 'cli.mjs')
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
const hostOf = (url) => new URL(url).host

// The writer's documents live beside the server in the checkout; this test never writes there.
if (DATA === path.join(ED, 'storage-server', 'data')) {
  console.error('FAIL: STORAGE_DATA_DIR is the checkout\'s own storage folder. Run this on a private stack.')
  process.exit(1)
}
for (const url of [STORAGE, STORAGE_B]) {
  const health = await request('GET', `${url}/api/health`).catch(() => null)
  if (health?.status !== 200) {
    console.error(`FAIL: no storage server at ${url}.`)
    process.exit(1)
  }
}

// The documents this test makes, by the titles of the fixtures it imports.
const OWN = ['Everything_fixture', 'Everything_fixture_copy', 'Captions_fixture']
const removeOwnDocuments = () =>
  Promise.all(
    [STORAGE, STORAGE_B].flatMap((url) => OWN.map((name) => request('DELETE', `${url}/api/documents/${name}`).catch(() => null))),
  )
await removeOwnDocuments()
const listed = async (url) => JSON.parse((await request('GET', `${url}/api/documents/list`)).body).documents.map((d) => d.filename).sort()

// The files the file chooser is answered with, beside the fixtures: one that is not a document, and
// one a byte larger than the server takes.
const work = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'pdoc-import-in-the-app-'))
const NOTES = path.join(work, 'notes.docx')
fs.writeFileSync(NOTES, 'plain text, named as a Word file')
const LARGE = path.join(work, 'large.docx')
fs.writeFileSync(LARGE, Buffer.alloc(64 * 1024 * 1024 + 1))
const fixture = (name) => path.join(FIXTURES, name)

// What the importer reports for a file: the command line's --json, into a folder of the test's own.
const cliReport = (file) => {
  const data = fs.mkdtempSync(path.join(work, 'cli-'))
  const run = spawnSync(process.execPath, [CLI, file, '--data', data, '--json'], { encoding: 'utf8', timeout: 240000 })
  if (run.status !== 0) throw new Error(`the command line did not import ${file}: ${run.stderr}`)
  return JSON.parse(run.stdout)
}

// A throwaway server copy without LibreOffice, like the stack's own but with SOFFICE naming nothing.
const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
const startServerWithoutSoffice = async () => {
  const root = fs.mkdtempSync(path.join(work, 'nolo-'))
  const dir = path.join(root, 'server')
  fs.mkdirSync(dir)
  for (const f of fs.readdirSync(path.join(ED, 'storage-server'))) {
    if (f.endsWith('.js') || f === 'package.json') fs.copyFileSync(path.join(ED, 'storage-server', f), path.join(dir, f))
  }
  fs.symlinkSync(path.join(ED, 'tools'), path.join(root, 'tools'))
  const port = await freePort()
  const server = spawn(process.execPath, ['server.js'], {
    cwd: dir,
    env: { ...process.env, PORT: String(port), SOFFICE: path.join(root, 'no-such-program', 'soffice') },
    stdio: 'ignore',
  })
  const url = `http://127.0.0.1:${port}`
  for (let i = 0; i < 100; i += 1) {
    if ((await request('GET', `${url}/api/health`).catch(() => null))?.status === 200) break
    await sleep(100)
  }
  return { url, data: path.join(dir, 'data'), stop: () => server.kill() }
}

const t = await openEditor({ name: 'import-in-the-app', serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocuments)
t.atExit(() => fs.rmSync(work, { recursive: true, force: true }))
const { evaluate, click, clickAt, check, type, ctrl } = t

// The file chooser, answered with one file, from a session of the test's own on the same tab.
const chooser = await (async () => {
  const { webSocketDebuggerUrl } = JSON.parse((await request('GET', `${CDP}/json/version`)).body)
  const ws = new WebSocket(webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  let id = 0
  const pending = new Map()
  let wanted = null
  const answered = []
  let sessionId = null
  const call = (method, params = {}, session) =>
    new Promise((resolve, reject) => {
      const i = ++id
      const timer = setTimeout(() => {
        pending.delete(i)
        reject(new Error(`${method} timed out`))
      }, 30000)
      pending.set(i, (m) => {
        clearTimeout(timer)
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
      })
      ws.send(JSON.stringify({ id: i, method, params, sessionId: session }))
    })
  const answer = (params) => {
    const file = wanted
    wanted = null
    if (!file) {
      answered.push({ params, error: 'no file was waiting' })
      return
    }
    call('DOM.setFileInputFiles', { files: [file], backendNodeId: params.backendNodeId }, sessionId).then(
      () => answered.push({ params }),
      (e) => answered.push({ params, error: e.message }),
    )
  }
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw))
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Page.fileChooserOpened') {
      answer(msg.params)
    }
  })
  ;({ sessionId } = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true }))
  await call('Page.enable', {}, sessionId)
  await call('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId)
  t.atExit(() => ws.close())
  return {
    choose: async (file, open) => {
      wanted = file
      await open()
      for (let i = 0; i < 50 && answered.length === 0; i += 1) await sleep(100)
      wanted = null
      const result = answered.shift()
      return result && !result.error ? result.params : result ? { error: result.error } : null
    },
  }
})()

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const field = (label) =>
  `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith(${JSON.stringify(label)}))?.querySelector('input')`
const FILE_NAME = field('File Name')
const SERVER_URL = field('Server API URL')
const SECOND_URL = field('Second Server API URL')
// The open dialog with this header: the box that holds its header and its body, and the body's words.
const dialogBox = (header) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').trim() === ${JSON.stringify(header)})
  let box = head
  while (box && !box.querySelector('[class*="dialog__body"]')) box = box.parentElement
  return box
})()`
const dialogText = (header) =>
  evaluate(`((${dialogBox(header)})?.querySelector('[class*="dialog__body"]')?.textContent || '').replace(/\\s+/g, ' ').trim()`)
const dialogButton = (header, text) => `(() => {
  const box = ${dialogBox(header)}
  return box ? [...box.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)}) : null
})()`
const isOpen = (header) => evaluate(`!!(${dialogBox(header)})`)
const rowButton = (name) => `(() => {
  const named = (el) => [...el.querySelectorAll('code')].some((c) => c.textContent.trim() === ${JSON.stringify(name)})
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && named(el))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`
const until = async (test, { tries = 100, every = 200 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await test()) return true
    await sleep(every)
  }
  return false
}
const popupOpen = () =>
  evaluate(`!!(${button('Open Document...')})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`)
const openPopup = async () => {
  if (await popupOpen()) return
  await click('the save status button', STATUS)
  await until(popupOpen)
}
// A click left of the page, on nothing of the document: the popup grows downwards as the Server API
// URL lists grow, and a click on the right side can land in it.
const closePopup = async () => {
  if (!(await popupOpen())) return
  await clickAt(60, 600)
  if (!(await until(async () => !(await popupOpen()), { tries: 20 }))) throw new Error('the save status popup did not close')
  await sleep(300)
}
// A field of the popup, emptied and typed into as the writer does.
const typeInto = async (label, expression, text) => {
  await click(label, expression)
  await ctrl('a')
  await t.key('Backspace')
  if (text) await type(text)
  await sleep(300)
}
const fieldValue = (expression) => evaluate(`(${expression})?.value ?? null`)

// The editor asks before an opened document replaces one with unsaved changes, and the imported one
// is opened as any other: `answer` is the button pressed there, if it asks.
const CONFIRM = 'Replace the current document?'
const DIALOGS = ['Import Report', 'A Document with This Name Exists', 'The File Was Not Imported']
// The dialog the import ends in, once the server has answered; and whether the editor asked first.
// `leaving` is the dialog a button was just pressed in, read again only once it has closed.
const ending = async ({ answer = 'Open Document', progress = null, leaving = null } = {}) => {
  let asked = false
  let shown = ''
  if (leaving) await until(async () => !(await isOpen(leaving)), { tries: 50, every: 100 })
  for (let i = 0; i < 1200; i += 1) {
    if (progress && !shown) shown = await dialogText('Importing Document')
    if (await isOpen(CONFIRM)) {
      asked = true
      await click(`${answer} in the confirmation`, dialogButton(CONFIRM, answer))
      await sleep(300)
      continue
    }
    for (const header of DIALOGS) {
      if (await isOpen(header)) return { ended: header, text: await dialogText(header), asked, progress: shown }
    }
    await sleep(100)
  }
  return { ended: null, text: '', asked, progress: shown }
}
// Import Document..., and the file chooser answered with `file`; then what showed while the server
// worked, and the dialog the import ended in.
const importFile = async (file, options = {}) => {
  // The last import's dialogs closed first: one still fading out is not this import's.
  await until(async () => {
    for (const header of [...DIALOGS, 'Importing Document']) if (await isOpen(header)) return false
    return true
  }, { tries: 50, every: 100 })
  await openPopup()
  const chosen = await chooser.choose(file, () => click('Import Document...', button('Import Document...')))
  return { chosen, ...(await ending({ ...options, progress: true })) }
}
// A word typed at the end of a plain paragraph of the fixture, as the writer types: the document then
// has unsaved changes.
const typeIntoDocument = async (word) => {
  await click('the quotation paragraph', `[...document.querySelectorAll('.ProseMirror p')].find((p) => p.offsetParent && (p.textContent || '').startsWith('A quotation, italic and grey'))`)
  await t.key('End')
  await type(` ${word}`)
  await sleep(500)
}
// Each entry of the report's list as it reads, without the places listed under it.
const reportLines = () =>
  evaluate(`[...((${dialogBox('Import Report')})?.querySelectorAll('.pdoc-import-losses > li') || [])].map((li) => {
    const entry = li.cloneNode(true)
    entry.querySelector('ul')?.remove()
    return entry.textContent.replace(/\\s+/g, ' ').trim()
  })`)
const expectedLines = (json) =>
  json.report.map((e) => `${e.message}: ${e.count}${e.first && !(e.places?.length > 1) ? ` (at ${e.first})` : ''}`)
const pageText = () => evaluate(`(document.querySelector('.ProseMirror')?.textContent || '').replace(/\\s+/g, ' ')`)
const checksumPiece = () => evaluate(`(() => { const c = document.querySelector('[data-testid="document-checksum"]'); return c && c.offsetParent ? c.textContent.trim() : null })()`)
const pictures = () =>
  evaluate(`[...document.querySelectorAll('.ProseMirror img:not(.ProseMirror-separator)')].map((img) => ({ src: img.getAttribute('src') || '', loaded: img.complete && img.naturalWidth > 0 }))`)
const folderSha = (name) => sha256(fs.readFileSync(path.join(DATA, name, 'document.html')))
const savedAt = (name) => JSON.parse(fs.readFileSync(path.join(DATA, name, 'settings.json'), 'utf8')).savedAt
const messages = () =>
  evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean)`)

const everything = cliReport(fixture('everything.docx'))

// ---------------------------------------------------------------------------------------------
console.log('Case A: Import Document... imports a .docx, reports, opens it; Save writes back; it opens again')
await openPopup()
const order = await evaluate(`[...((${button('Open Document...')})?.parentElement?.querySelectorAll('button') || [])].map((b) => b.textContent.trim())`)
check('the popup offers Import Document... after Open Document...', JSON.stringify(order) === JSON.stringify(['Save', 'Open Document...', 'Import Document...', 'New Document']), JSON.stringify(order))
await closePopup()

const a = await importFile(fixture('everything.docx'))
check('the file chooser opened for Word and OpenDocument files', a.chosen && !a.chosen.error && a.chosen.mode === 'selectSingle', JSON.stringify(a.chosen))
const accept = await evaluate(`document.querySelector('[data-testid="import-document-input"]')?.getAttribute('accept') || ''`)
check('it offers .docx, .odt and .doc', ['.docx', '.odt', '.doc'].every((x) => accept.split(',').includes(x)), accept)
check('a progress dialog showed while the server worked', a.progress === `Importing everything.docx on ${hostOf(STORAGE)}... The server reads the file and lays out its pages. A .doc file, or one with drawings, takes longer.`, a.progress)
check('the import ended in its report', a.ended === 'Import Report', `${a.ended}: ${a.text}`)
check('the report names the file, the title, the folder and the server',
  a.text.includes(`everything.docx was imported as "Everything fixture", in the folder Everything_fixture on ${hostOf(STORAGE)}.`), a.text)
check('it says the document is open, and where Save writes', a.text.includes('It is open in the editor, and Save writes back to that folder.'), a.text)
check('it counts what was imported', a.text.includes('4 headings, 24 paragraphs, 1 table, 3 pictures, 2 equations, 1 chart, 1 text box, 1 footnote, 2 page breaks.'), a.text)
const linesA = await reportLines()
check('it lists what the importer dropped or changed, as the command line reports it', JSON.stringify(linesA) === JSON.stringify(expectedLines(everything)), `${JSON.stringify(linesA)} against ${JSON.stringify(expectedLines(everything))}`)
check('the document is in the folder on the server the editor saves to', (await listed(STORAGE)).includes('Everything_fixture'), JSON.stringify(await listed(STORAGE)))
await click('Close', dialogButton('Import Report', 'Close'))
await t.waitForLayout()

const textA = await pageText()
check('the page shows the imported document', ['Introduction', 'Scope', 'Results', 'Appendix in landscape'].every((h) => textA.includes(h)), textA.slice(0, 200))
const shaA = folderSha('Everything_fixture')
check('the status shows the checksum of the imported document.html', (await checksumPiece()) === shaA.slice(0, 8), `${await checksumPiece()} against ${shaA.slice(0, 8)}`)
const picsA = await pictures()
check('its pictures come from its folder on the server, and load',
  picsA.length > 0 && picsA.every((p) => p.loaded && p.src.startsWith(`${STORAGE}/api/documents/Everything_fixture/assets/`)), JSON.stringify(picsA))
await openPopup()
check('the File Name field holds its title', (await fieldValue(FILE_NAME)) === 'Everything fixture', await fieldValue(FILE_NAME))

const before = savedAt('Everything_fixture')
await sleep(1100)
await click('Save', button('Save'))
await until(async () => (await messages()).some((m) => /saved/i.test(m)))
const listAfterSave = await listed(STORAGE)
check('the first Save wrote back to the imported folder, and nowhere else',
  savedAt('Everything_fixture') !== before && JSON.stringify(listAfterSave) === JSON.stringify(['Everything_fixture']), `${before} -> ${savedAt('Everything_fixture')}; ${JSON.stringify(listAfterSave)}`)
const shaSaved = folderSha('Everything_fixture')

await openPopup()
await click('Open Document...', button('Open Document...'))
await until(() => evaluate(`!!(${rowButton('Everything_fixture')})`))
await click('the row of Everything_fixture', rowButton('Everything_fixture'))
await sleep(500)
if (await isOpen('Replace the current document?')) await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
await t.waitForLayout()
check('opened again, it shows the same text', (await pageText()) === textA)
check('and the checksum of what Save wrote', (await checksumPiece()) === shaSaved.slice(0, 8))
const picsAgain = await pictures()
check('and its pictures load', picsAgain.length === picsA.length && picsAgain.every((p) => p.loaded), JSON.stringify(picsAgain))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: a name already taken asks: Cancel, Import as a Copy, Replace')
const b1 = await importFile(fixture('everything.docx'))
check('the import asks what to do with the taken name', b1.ended === 'A Document with This Name Exists', `${b1.ended}: ${b1.text}`)
check('it names the document there', b1.text.includes("A document named 'Everything_fixture' already exists on this server."), b1.text)
check('it offers Replace and a copy', b1.text.includes('Replace it with everything.docx, or import the file as a copy under another title.'), b1.text)
check('the copy\'s title is suggested', (await fieldValue('document.querySelector(\'[data-testid="import-copy-title"] input\')')) === 'Everything fixture copy')
check('with the folder it would be saved in', b1.text.includes('Saved in the folder Everything_fixture_copy'), b1.text)
await click('Cancel', dialogButton('A Document with This Name Exists', 'Cancel'))
await sleep(500)
check('Cancel closes it and writes nothing', !(await isOpen('A Document with This Name Exists')) && folderSha('Everything_fixture') === shaSaved && JSON.stringify(await listed(STORAGE)) === JSON.stringify(['Everything_fixture']))

const b2 = await importFile(fixture('everything.docx'))
await typeInto('the copy\'s title', 'document.querySelector(\'[data-testid="import-copy-title"] input\')', 'Everything fixture copy')
await click('Import as a Copy', dialogButton('A Document with This Name Exists', 'Import as a Copy'))
const b2end = await ending({ leaving: 'A Document with This Name Exists' })
const b2text = b2end.text
check('Import as a Copy imports under the suggested title', b2.ended === 'A Document with This Name Exists' && b2end.ended === 'Import Report' && b2text.includes('was imported as "Everything fixture copy", in the folder Everything_fixture_copy'), b2text)
await click('Close', dialogButton('Import Report', 'Close'))
await openPopup()
check('the copy is open, under its own title', (await fieldValue(FILE_NAME)) === 'Everything fixture copy', await fieldValue(FILE_NAME))
await closePopup()
check('the document of the taken name is as it was', folderSha('Everything_fixture') === shaSaved)

// Replace, with a word typed into the open document first: the editor asks before the import
// replaces it on the page, and Cancel there keeps the page as it is.
await typeIntoDocument('typed-before-replace')
const b3 = await importFile(fixture('everything.docx'))
await click('Replace', dialogButton('A Document with This Name Exists', 'Replace'))
const b3end = await ending({ answer: 'Cancel', leaving: 'A Document with This Name Exists' })
check('Replace imports over the taken name', b3.ended === 'A Document with This Name Exists' && b3end.ended === 'Import Report' && b3end.text.includes('was imported as "Everything fixture", in the folder Everything_fixture'), `${b3end.ended}: ${b3end.text}`)
check('the editor asked before replacing the page, which had unsaved changes', b3end.asked)
check('the report says it was not opened, and how to open it', b3end.text.includes('It was not opened. Open it with Open Document...'), b3end.text)
check('the folder holds the import again, not what Save wrote', folderSha('Everything_fixture') === shaA && shaA !== shaSaved, `${folderSha('Everything_fixture').slice(0, 8)} ${shaA.slice(0, 8)} ${shaSaved.slice(0, 8)}`)
await click('Close', dialogButton('Import Report', 'Close'))
check('the page still holds what was typed', (await pageText()).includes('typed-before-replace'))
await openPopup()
await click('Open Document...', button('Open Document...'))
await until(() => evaluate(`!!(${rowButton('Everything_fixture')})`))
await click('the row of Everything_fixture', rowButton('Everything_fixture'))
await sleep(500)
if (await isOpen(CONFIRM)) await click('the confirmation', dialogButton(CONFIRM, 'Open Document'))
await t.waitForLayout()
check('opened, it is the import', (await checksumPiece()) === shaA.slice(0, 8) && !(await pageText()).includes('typed-before-replace'))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: files the server refuses say why, and nothing is written')
const listBefore = JSON.stringify(await listed(STORAGE))
const c1 = await importFile(NOTES)
check('a file that is not a document is refused', c1.ended === 'The File Was Not Imported' && c1.text.endsWith('notes.docx is not a Word (.docx, .doc) or OpenDocument (.odt) text document.'), `${c1.ended}: ${c1.text}`)
await click('Close', dialogButton('The File Was Not Imported', 'Close'))
const c2 = await importFile(LARGE)
check('a file larger than the server takes is refused', c2.ended === 'The File Was Not Imported' && c2.text.endsWith('large.docx is larger than 64 MB, the largest file this server imports.'), `${c2.ended}: ${c2.text}`)
await click('Close', dialogButton('The File Was Not Imported', 'Close'))
check('nothing was written', JSON.stringify(await listed(STORAGE)) === listBefore, JSON.stringify(await listed(STORAGE)))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: a server without LibreOffice refuses a .doc, and says what it estimated in an .odt')
const nolo = await startServerWithoutSoffice()
t.atExit(nolo.stop)
await openPopup()
await typeInto('the Server API URL field', SERVER_URL, `${nolo.url}/api/documents/save`)
await closePopup()
const d1 = await importFile(fixture('captions.doc'))
check('the .doc is refused with the reason', d1.ended === 'The File Was Not Imported' && d1.text.endsWith('captions.doc is a .doc file, which this server reads with LibreOffice, and LibreOffice is not installed on it. Save the file as .docx or .odt and import that.'), `${d1.ended}: ${d1.text}`)
await click('Close', dialogButton('The File Was Not Imported', 'Close'))
const d2 = await importFile(fixture('headers-footers.odt'))
check('the .odt is imported on that server', d2.ended === 'Import Report' && d2.text.includes(`on ${hostOf(nolo.url)}.`), `${d2.ended}: ${d2.text}`)
const linesD = await reportLines()
check('its report says the margins were estimated', linesD.some((l) => l.startsWith('headers and footers not laid out by LibreOffice: the margins are estimated from their text')), JSON.stringify(linesD))
await click('Close', dialogButton('Import Report', 'Close'))
check('nothing reached the stack\'s server', JSON.stringify(await listed(STORAGE)) === listBefore)
await openPopup()
await typeInto('the Server API URL field', SERVER_URL, `${STORAGE}/api/documents/save`)
await closePopup()

// ---------------------------------------------------------------------------------------------
console.log('\nCase E: with a second server, the import goes to the first; the first Save copies it to both')
await openPopup()
await typeInto('the Second Server API URL field', SECOND_URL, `${STORAGE_B}/api/documents/save`)
await closePopup()
const e1 = await importFile(fixture('captions.odt'))
check('it is imported on the first server', e1.ended === 'Import Report' && e1.text.includes(`in the folder Captions_fixture on ${hostOf(STORAGE)}.`), e1.text)
check('and not on the second', (await listed(STORAGE)).includes('Captions_fixture') && !(await listed(STORAGE_B)).includes('Captions_fixture'))
await click('Close', dialogButton('Import Report', 'Close'))
await t.waitForLayout()
await openPopup()
await click('Save', button('Save'))
await until(async () => (await listed(STORAGE_B)).includes('Captions_fixture'))
const onB = JSON.parse((await request('GET', `${STORAGE_B}/api/documents/load?id=Captions_fixture`)).body)
check('the first Save wrote it to the second server too, with its picture', onB.success && onB.assets.length === 1, JSON.stringify(onB.assets))
await openPopup()
await typeInto('the Second Server API URL field', SECOND_URL, '')
await closePopup()

// ---------------------------------------------------------------------------------------------
console.log('\nCase F: the classic toolbar has it too')
const toggle = `[...document.querySelectorAll('.pdoc-toolbar-actions button')].find((b) => b.offsetParent && b.querySelector('.pdoc-button-text'))`
await click('the toolbar mode button', toggle)
await click('Classic', `[...document.querySelectorAll('[class*="dropdown__item"]')].find((el) => el.offsetParent && (el.textContent || '').trim() === 'Classic')`)
await sleep(800)
const classic = await evaluate(`!!document.querySelector('.pdoc-classic-menu')`)
await openPopup()
check('in the classic toolbar the popup offers Import Document...', classic && (await evaluate(`!!(${button('Import Document...')})`)))
await closePopup()

await t.done('Import Document... imports, reports, opens and saves back; taken names, refusals, a server without LibreOffice, a second server and the classic toolbar behave')
