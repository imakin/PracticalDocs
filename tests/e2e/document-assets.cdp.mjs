/**
 * Images must survive the browser session.
 *
 * This is the failure that shipped unnoticed: media was stored as `blob:` URLs, which are handles to
 * one tab's memory. The document recorded a name and a size and not one byte of the image, and
 * everything looked fine until the tab closed.
 *
 * So the check has to cross a session boundary. The document is saved in one tab, that tab is closed,
 * and a second tab loads it and fetches the bytes back. Asserting inside the tab that uploaded the
 * image would pass on a blob URL and prove nothing.
 *
 * The storage server must be the test's own, never the writer's: the test writes two documents to it
 * and deletes them at the end. The editor is pointed at it before the first tab opens - Server API
 * URL set to STORAGE_URL, the second Server API URL emptied, Save Destination the server. It used to
 * save wherever the browser's own setting said, while it read the result back from STORAGE_URL, and
 * every address fell back to a built-in default, the CDP one included, so a run with nothing set
 * opened its tabs in whatever Chrome answered there. Everything in localStorage is put back at the end.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL, and the storage server's data folder, read
 * for the last step, from STORAGE_DATA_DIR. Per adr/0006 there is no fallback.
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import WebSocket from 'ws'

const required = (name) => {
  const value = process.env[name]
  if (!value) {
    console.error(`FAIL: ${name} is not set. Runtime endpoints are per-session configuration (adr/0006).`)
    process.exit(1)
  }
  return value
}
const CDP = required('CDP_URL').replace(/\/$/, '')
const EDITOR_URL = required('EDITOR_URL')
const STORAGE_URL = required('STORAGE_URL').replace(/\/$/, '')
const DATA_DIR = required('STORAGE_DATA_DIR')
const SAVE_URL = `${STORAGE_URL}/api/documents/save`
const DOCUMENT = 'asset-roundtrip-probe'
const RESCUE_DOC = `${DOCUMENT}-rescue`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Every later write to a tab's localStorage dropped. A tab writes its document back as it closes, and
// that must not land on the settings this test chose, or after the originals are put back.
const FREEZE = `(() => {
  localStorage.setItem = () => {}
  localStorage.removeItem = () => {}
  localStorage.clear = () => {}
  return true })()`
const SNAPSHOT = `(() => {
  const o = {}
  for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }
  return o })()`
// Through the prototype, because the tab doing it is frozen.
const RESTORE = (saved) => `(() => {
  const si = Storage.prototype.setItem
  Storage.prototype.clear.call(localStorage)
  for (const [k, v] of Object.entries(${JSON.stringify(saved)})) si.call(localStorage, k, v)
  return true })()`

// A real PNG the editor will render, plus bytes that are not ASCII so a lossy path would show up.
const PNG = Buffer.from(
  // a real 16x16 RGBA PNG, generated with correct chunk lengths and CRCs so the browser can decode it
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAB7ElEQVR4nBXS0RRAIQAE0YcQQgghhBBCCCEsQgghhBBCCCFksG/6vufM13zfJ4dPjp+cPjl/cvnk+sntk4V3fOATX/jGD37x7wtyCHIMcgpyDnIJcg1yC7Lwjg984gvf+MFveIEohyjHKKco5yiXKNcotygL7/jAJ77wjR/8xhdIckhyTHJKck5ySXJNckuy8I4PfOIL3/jBb3qBLIcsxyynLOcslyzXLLcsC+/4wCe+8I0f/OYXKHIocixyKnIucilyLXIrsvCOD3ziC9/4wW95gSqHKscqpyrnKpcq1yq3Kgvv+MAnvvCNH/zWF2hyaHJscmpybnJpcm1ya7Lwjg984gvf+MFvewHxgfhAfCA+EB+ID8QH4gO84wOf+MI3fvCrF+h80Pmg80Hng84HnQ86H3Q+wDs+8IkvfOMHv/0FBh8MPhh8MPhg8MHgg8EHgw/wjg984gvf+MHveIHJB5MPJh9MPph8MPlg8sHkA7zjA5/4wjd+8DtfYPHB4oPFB4sPFh8sPlh8sPgA7/jAJ77wjR/8rhfYfLD5YPPB5oPNB5sPNh9sPsA7PvCJL3zjB7/7BQ4fHD44fHD44PDB4YPDB4cP8I4PfOIL3/jB73mByweXDy4fXD64fHD54PLB5QO84wOf+MI3fvCL/05Lbx/BFbi+AAAAAElFTkSuQmCC',
  'base64',
)
const PNG_SHA = crypto.createHash('sha256').update(PNG).digest('hex')

const probe = await fetch(`${CDP}/json/version`).catch(() => null)
if (!probe || !probe.ok) {
  console.error(`FAIL: no CDP endpoint at ${CDP}.`)
  process.exit(1)
}
const { webSocketDebuggerUrl } = await probe.json()
const ws = new WebSocket(webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 })
const pending = new Map()
await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (!msg.id || !pending.has(msg.id)) return
  const { resolve, reject } = pending.get(msg.id)
  pending.delete(msg.id)
  if (msg.error) reject(new Error(JSON.stringify(msg.error)))
  else resolve(msg.result)
})
let nextId = 0
const call = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    nextId += 1
    pending.set(nextId, { resolve, reject })
    ws.send(JSON.stringify({ id: nextId, method, params, ...(sessionId ? { sessionId } : {}) }))
  })

const openTabs = []
const runners = new Map()
// The tab that holds localStorage as it was found and puts it back; see `openKeeper`.
let keeper = null
let storedBefore = null
const failures = []
const check = (label, ok, detail) => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!ok) failures.push(label)
}
let finishing = false
const finish = async (code) => {
  if (finishing) return
  finishing = true
  for (const id of openTabs) {
    await runners.get(id)?.(FREEZE).catch(() => {})
    await call('Target.closeTarget', { targetId: id }).catch(() => {})
  }
  if (keeper) {
    if (storedBefore) await keeper.run(RESTORE(storedBefore)).catch(() => {})
    await call('Target.closeTarget', { targetId: keeper.targetId }).catch(() => {})
  }
  for (const name of [DOCUMENT, RESCUE_DOC]) {
    await fetch(`${STORAGE_URL}/api/documents/${name}`, { method: 'DELETE' }).catch(() => {})
  }
  ws.close()
  process.exit(code)
}
let bailing = false
const bail = async (e) => {
  if (bailing) return
  bailing = true
  console.error('\nRESULT: FAILED -- unexpected error')
  console.error(e?.stack || String(e))
  await finish(1)
}
process.on('uncaughtException', bail)
process.on('unhandledRejection', bail)

const newTab = async () => {
  const { targetId } = await call('Target.createTarget', { url: EDITOR_URL })
  openTabs.push(targetId)
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
  await call('Page.enable', {}, sessionId)
  await call('Runtime.enable', {}, sessionId)
  const run = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'evaluate failed')
    return r.result.value
  }
  runners.set(targetId, run)
  for (let i = 0; i < 150; i += 1) {
    if (await run(`!!document.querySelector('.ProseMirror')`)) break
    await sleep(200)
  }
  await sleep(2000)
  await run(`(() => {
    let el = document.querySelector('.ProseMirror')
    while (el && !el.__vueParentComponent) el = el.parentElement
    let inst = el.__vueParentComponent
    while (inst) { const p = inst.provides || {}; if (p.editor?.value?.state) { window.__p = p; window.__ed = p.editor.value; break } inst = inst.parent }
    return !!window.__ed })()`)
  return { targetId, run }
}
const closeTab = async (tab) => {
  await tab.run(FREEZE).catch(() => {})
  await call('Target.closeTarget', { targetId: tab.targetId }).catch(() => {})
  if (openTabs.includes(tab.targetId)) openTabs.splice(openTabs.indexOf(tab.targetId), 1)
  runners.delete(tab.targetId)
}

// localStorage belongs to the editor's origin, so the tab that keeps it is an editor tab. It reads all
// of it, points the editor at the test's own storage server, alone, and is frozen at once, so it writes
// nothing else until the end, when it puts back what it read. The tabs the test works in open after
// it, and so they save where the test reads.
const openKeeper = async () => {
  const tab = await newTab()
  openTabs.splice(openTabs.indexOf(tab.targetId), 1)
  runners.delete(tab.targetId)
  keeper = tab
  storedBefore = await tab.run(SNAPSHOT)
  await tab.run(`(() => {
    localStorage.removeItem('practicaldocs:server-url-2')
    localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(SAVE_URL)})
    localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
    return true })()`)
  await tab.run(FREEZE)
}

await openKeeper()
// Left over from a run that was stopped before its own clean-up.
for (const name of [DOCUMENT, RESCUE_DOC]) {
  await fetch(`${STORAGE_URL}/api/documents/${name}`, { method: 'DELETE' }).catch(() => {})
}

// ---------------------------------------------------------------------------
console.log('\nStep 1: insert an image through the upload path and save it')
const first = await newTab()

const saved = await first.run(`(async () => {
  const p = window.__p, ed = window.__ed
  const bytes = Uint8Array.from(atob(${JSON.stringify(PNG.toString('base64'))}), (c) => c.charCodeAt(0))
  const file = new File([bytes], 'uji.png', { type: 'image/png' })
  const uploaded = await p.options.value.onFileUpload(file)
  ed.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'dokumen uji aset' }] }] })
  await new Promise((r) => setTimeout(r, 400))
  ed.commands.focus('end')
  ed.commands.setImage({ src: uploaded.url, width: 120 })
  await new Promise((r) => setTimeout(r, 1200))
  p.options.value.document.title = ${JSON.stringify(DOCUMENT)}
  await new Promise((r) => setTimeout(r, 300))
  await p.saveContent(false)
  await new Promise((r) => setTimeout(r, 2500))
  let src = null
  ed.state.doc.descendants((n) => { if (n.type.name === 'image' && !src) src = n.attrs.src })
  return { uploadedUrl: uploaded.url, srcInDocument: src }
})()`)
check('the upload path hands back a usable source', !!saved.uploadedUrl, saved.uploadedUrl?.slice(0, 24))

await closeTab(first)

// ---------------------------------------------------------------------------
console.log('\nStep 2: what actually reached the server')
const stored = await (await fetch(`${STORAGE_URL}/api/documents/load?id=${DOCUMENT}`)).json()
check('the document was stored', stored.success === true)
check(
  'the stored document carries the image in its asset table',
  Array.isArray(stored.assets) && stored.assets.some((a) => a.sha256 === PNG_SHA),
  `assets: ${JSON.stringify((stored.assets || []).map((a) => ({ name: a.name, length: a.length })))}`,
)
const storedJson = JSON.stringify(stored.document)
check('no blob url was written to storage', storedJson.includes('blob:') === false)
check('the media source is stored as a relative path', storedJson.includes('./assets/uji.png'))

// ---------------------------------------------------------------------------
console.log('\nStep 3: a different browser session loads it and fetches the bytes back')
const second = await newTab()
// The Open dialog has no button of its own any more; it is reached through the status control.
const statusClicked = await second.run(`(() => {
    const status = document.querySelector('[data-testid="document-status"]')
    if (!status) return 'NO_STATUS_BUTTON'
    status.click()
    return 'CLICKED'
  })()`)
if (statusClicked !== 'CLICKED') throw new Error(`could not reach the status control: ${statusClicked}`)
await sleep(700)
const openEntry = await second.run(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open Document...')
    if (!btn) return 'NO_OPEN_ENTRY'
    btn.click()
    return 'CLICKED'
  })()`)
if (openEntry !== 'CLICKED') throw new Error(`could not reach Open Document: ${openEntry}`)
await sleep(2000)
const opened = await second.run(`(() => {
  const modal = [...document.querySelectorAll('.t-dialog')].find(d => d.textContent.includes('Open & Load Document'))
  if (!modal) return 'MODAL_NOT_OPEN'
  const btns = [...modal.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Open Document')
  const labels = btns.map(b => { let n = b; for (let i = 0; i < 6 && n; i++) { const m = (n.textContent || '').match(/File:\\s*(\\S+?)\\.enc/); if (m) return m[1]; n = n.parentElement } return '?' })
  const i = labels.indexOf(${JSON.stringify(DOCUMENT)})
  if (i < 0) return 'NOT_LISTED'
  btns[i].click(); return 'OPENED' })()`)
check('the saved document can be reopened', opened === 'OPENED', opened)
await sleep(1500)
await second.run(`(() => { const d = [...document.querySelectorAll('.t-dialog')].find(x => x.offsetParent !== null && x.textContent.includes('Replace the current document')); if (d) { const ok = [...d.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open Document'); if (ok) ok.click() } return 1 })()`)
await sleep(4000)

const reloaded = await second.run(`(async () => {
  let src = null
  window.__ed.state.doc.descendants((n) => { if (n.type.name === 'image' && !src) src = n.attrs.src })
  if (!src) return { src: null }
  const img = document.querySelector('.ProseMirror img')
  const shape = {
    src,
    resolvedAgainstPage: new URL(src, location.href).href,
    renderedWidth: img ? img.naturalWidth : 0,
    renderedHeight: img ? img.naturalHeight : 0,
  }
  try {
    const response = await fetch(src)
    const bytes = new Uint8Array(await response.arrayBuffer())
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    return { ...shape, status: response.status, contentType: response.headers.get('content-type'), base64: btoa(binary) }
  } catch (error) {
    return { ...shape, status: 0, fetchError: String(error) }
  }
})()`)

check('the reopened document still has an image node', !!reloaded.src, String(reloaded.src).slice(0, 60))
check('its source is no longer a blob url', !String(reloaded.src || '').startsWith('blob:'))
check('the bytes are served back', reloaded.status === 200,
  `status ${reloaded.status}${reloaded.fetchError ? `, ${reloaded.fetchError}` : ''}, src ${reloaded.src}`)
check(
  'the bytes are byte-identical to what was uploaded',
  reloaded.base64 === PNG.toString('base64'),
  `${Buffer.from(reloaded.base64 || '', 'base64').length} bytes back, ${PNG.length} in`,
)
check(
  'the browser can actually decode the image',
  reloaded.renderedWidth > 0 && reloaded.renderedHeight > 0,
  `${reloaded.renderedWidth}x${reloaded.renderedHeight}`,
)

await closeTab(second)

// ---------------------------------------------------------------------------
// Documents written before media was stored carry blob URLs from an older session. While that tab is
// still open the bytes are still readable, so a save should rescue them rather than write another
// dead reference.
console.log('\nStep 4: an image that predates the asset pipeline is rescued on save')
const third = await newTab()
const rescued = await third.run(`(async () => {
  const p = window.__p, ed = window.__ed
  const bytes = Uint8Array.from(atob(${JSON.stringify(PNG.toString('base64'))}), (c) => c.charCodeAt(0))
  // deliberately not through onFileUpload: this is what an older session left behind
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
  ed.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'dokumen lama' }] }] })
  await new Promise((r) => setTimeout(r, 400))
  ed.commands.focus('end')
  ed.commands.setImage({ src: url, width: 120 })
  await new Promise((r) => setTimeout(r, 1200))
  p.options.value.document.title = ${JSON.stringify(RESCUE_DOC)}
  await new Promise((r) => setTimeout(r, 300))
  await p.saveContent(false)
  await new Promise((r) => setTimeout(r, 2500))
  return { url }
})()`)
check('a legacy blob source was present before saving', rescued.url.startsWith('blob:'))

const rescuedDoc = await (await fetch(`${STORAGE_URL}/api/documents/load?id=${RESCUE_DOC}`)).json()
check(
  'its bytes were rescued into the folder',
  Array.isArray(rescuedDoc.assets) && rescuedDoc.assets.some((a) => a.sha256 === PNG_SHA),
  `assets: ${JSON.stringify((rescuedDoc.assets || []).map((a) => a.length))}`,
)
check('no blob url survived the rescue', JSON.stringify(rescuedDoc.document).includes('blob:') === false)

await closeTab(third)
await fetch(`${STORAGE_URL}/api/documents/${RESCUE_DOC}`, { method: 'DELETE' }).catch(() => {})

// ---------------------------------------------------------------------------
// The point of storing a document as a folder of plain files: it is readable without this editor.
console.log('\nStep 5: the stored document opens on its own, straight from disk')
const documentFile = pathToFileURL(path.join(path.resolve(DATA_DIR), DOCUMENT, 'document.html')).href
const direct = await call('Target.createTarget', { url: documentFile })
openTabs.push(direct.targetId)
const directSession = (await call('Target.attachToTarget', { targetId: direct.targetId, flatten: true })).sessionId
await call('Runtime.enable', {}, directSession)
await sleep(2500)
const onDisk = await call('Runtime.evaluate', {
  expression: `(() => {
    const img = document.querySelector('img')
    return {
      src: img ? img.getAttribute('src') : null,
      loaded: img ? img.complete && img.naturalWidth > 0 : false,
      size: img ? img.naturalWidth + 'x' + img.naturalHeight : null,
      hasText: document.body.textContent.trim().length > 0,
    }
  })()`,
  returnByValue: true,
}, directSession).then((r) => r.result.value)
check('the document file carries its text', onDisk.hasText === true)
check('it references media by a real relative path', onDisk.src === './assets/uji.png', String(onDisk.src))
check('a browser renders the image with no server involved', onDisk.loaded === true, onDisk.size)

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- the image survived the browser session byte for byte.')
await finish(0)
