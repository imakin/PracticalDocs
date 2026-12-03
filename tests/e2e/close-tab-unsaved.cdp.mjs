/**
 * Closing the tab asks first while there is work to lose, and only then.
 *
 * The editor arms the browser's own "leave site?" question (`beforeunload`) while there are unsaved
 * changes or a save is under way, and disarms it otherwise. Here each tab is closed the way the browser
 * closes one, running the page's `beforeunload` (CDP's `Page.close`), and the question is answered
 * either way:
 *
 * - a page with nothing typed closes at once, without a question;
 * - with a sentence typed, closing asks; answered "stay", the tab and the sentence are still there;
 * - once Save has written it, closing no longer asks, and the tab closes;
 * - a save the server refused leaves the question armed: closing asks, and "leave" closes the tab, the
 *   server without the sentence;
 * - a save under way, with nothing else unsaved, asks too: "stay", and once the save has ended closing
 *   no longer asks.
 *
 * The harness answers every question on the tabs it opens with "leave", so the tabs closed here are the
 * test's own: opened, driven and closed on a CDP connection of its own, on the same browser and the same
 * stored settings (the Server API URL the harness pinned). Each is driven by the mouse and the keyboard
 * through CDP's input events: clicks, typing, the save popup's File Name and Save. Headless Chrome shows
 * no window: the question is seen as the `Page.javascriptDialogOpening` event and answered with
 * `Page.handleJavaScriptDialog`, which is what a hand on its buttons would do.
 *
 * The editor saves through a small proxy of the test's own in front of the storage server, which passes
 * every request on and can answer a save with HTTP 500 or hold one until the test lets it go.
 *
 * The storage server must be the test's own: the test writes one document to it under a name of its
 * own, removed before the run and on every way out.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import http from 'node:http'

import WebSocket from 'ws'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const CDP = required('CDP_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-close-tab-unsaved'
const S1 = 'Kalimat pertama, belum tersimpan saat tab ditutup.'
const S2 = 'Kalimat kedua, ditolak server sebelum tab ditutup.'
const S3 = 'Kalimat ketiga, disimpan sebelum penyimpanan yang ditahan.'

const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)
const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

// ---------------------------------------------------------------------------------------------
// The proxy: every request goes on to the storage server as it came; a save can be held, or refused.
// ---------------------------------------------------------------------------------------------
const held = []
let holdNextSave = false
let refusing = false
// Saves the server has answered, through the proxy, to the end of the answer.
let savesAnswered = 0
const proxy = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', async () => {
    const isSave = req.method === 'POST' && req.url.startsWith('/api/documents/save')
    if (holdNextSave && isSave) {
      holdNextSave = false
      await new Promise((resolve) => held.push(resolve))
    }
    if (refusing && isSave) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ success: false, message: 'The test refuses this save.' }))
      return
    }
    const target = new URL(req.url, `${STORAGE}/`)
    const onward = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host }, agent: false }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers)
      if (isSave) answer.on('end', () => { savesAnswered += 1 })
      answer.pipe(res)
    })
    onward.on('error', (error) => {
      res.writeHead(502, { 'Content-Type': 'text/plain' })
      res.end(String(error))
    })
    onward.end(Buffer.concat(chunks))
  })
})
await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve))
const PROXY = `http://127.0.0.1:${proxy.address().port}`

const t = await openEditor({ name: 'close-tab-unsaved', serverUrl: `${PROXY}/api/documents/save` })
t.atExit(() => {
  for (const release of held.splice(0)) release()
  proxy.closeAllConnections?.()
  proxy.close()
})
t.atExit(removeOwnDocument)
const { check } = t

// ---------------------------------------------------------------------------------------------
// The test's own CDP connection, and its own tabs on it.
// ---------------------------------------------------------------------------------------------
const { webSocketDebuggerUrl } = JSON.parse((await request('GET', `${CDP}/json/version`)).body)
const ws = new WebSocket(webSocketDebuggerUrl)
await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
let nextId = 0
const pending = new Map()
const events = []
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw))
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg)
    pending.delete(msg.id)
    return
  }
  events.push(msg)
})
const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const i = ++nextId
  const timer = setTimeout(() => { pending.delete(i); reject(new Error(`${method} timed out`)) }, 30000)
  pending.set(i, (m) => { clearTimeout(timer); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result) })
  ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }))
})
const ownTabs = new Set()
t.atExit(async () => {
  for (const targetId of ownTabs) await call('Target.closeTarget', { targetId }).catch(() => {})
  try { ws.close() } catch {}
})
const isOpen = async (targetId) => ((await call('Target.getTargets')).targetInfos || []).some((info) => info.targetId === targetId)

const until = async (test, { tries = 40, every = 300 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await test()) return true
    await sleep(every)
  }
  return false
}

/** A tab of the test's own on the editor, ready to be driven. */
const openOwnTab = async () => {
  const { targetId } = await call('Target.createTarget', { url: t.editorUrl })
  ownTabs.add(targetId)
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
  await call('Page.enable', {}, sessionId)
  await call('Runtime.enable', {}, sessionId)
  await call('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId)
  await call('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId)
  const evaluate = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails))
    return r.result.value
  }
  const ready = await until(() => evaluate(`!!document.querySelector('.ProseMirror p') && !!document.querySelector('[data-testid="document-status"]')`).catch(() => false), { tries: 100, every: 200 })
  if (!ready) throw new Error('the editor did not load in a tab of the test\'s own')
  await sleep(1500)
  const mouse = (type, x, y, clickCount = 1) =>
    call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : clickCount }, sessionId)
  const clickAt = async (x, y, clickCount = 1) => {
    await mouse('mouseMoved', x, y)
    await mouse('mousePressed', x, y, clickCount)
    await mouse('mouseReleased', x, y, clickCount)
  }
  // A click on the middle of what `expression` finds, once it is there and not covered.
  const click = async (label, expression, clickCount = 1) => {
    let spot = null
    for (let i = 0; i < 30 && !spot; i += 1) {
      spot = await evaluate(`(() => {
        const el = ${expression}
        if (!el || !el.offsetParent) return null
        el.scrollIntoView({ block: 'nearest', behavior: 'instant' })
        const r = el.getBoundingClientRect()
        const x = Math.round(r.left + r.width / 2)
        const y = Math.round(r.top + r.height / 2)
        const top = document.elementFromPoint(x, y)
        return top && (top === el || el.contains(top)) ? { x, y } : null
      })()`)
      if (!spot) await sleep(200)
    }
    if (!spot) throw new Error(`${label}: nothing clickable`)
    await clickAt(spot.x, spot.y, clickCount)
  }
  const type = (text) => call('Input.insertText', { text }, sessionId)
  return { targetId, sessionId, evaluate, click, clickAt, type }
}

// The tab closed the way the browser closes one; the question, if one came, answered `stay` or not.
const closeTab = async (tab, { stay }) => {
  const from = events.length
  call('Page.close', {}, tab.sessionId).catch(() => {})
  let question = null
  for (let i = 0; i < 40; i += 1) {
    question = events.slice(from).find((m) => m.method === 'Page.javascriptDialogOpening' && m.sessionId === tab.sessionId)
    if (question || !(await isOpen(tab.targetId))) break
    await sleep(100)
  }
  if (question) await call('Page.handleJavaScriptDialog', { accept: !stay }, tab.sessionId)
  // Kept open only by a question answered `stay`; otherwise it closes within a moment.
  const expected = Boolean(question && stay)
  await until(async () => (await isOpen(tab.targetId)) === expected, { tries: 20, every: 150 })
  const open = await isOpen(tab.targetId)
  if (!open) ownTabs.delete(tab.targetId)
  return { asked: question?.params?.type === 'beforeunload', open }
}

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `document.querySelector('[data-testid="document-status"]')`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const PARAGRAPH = `document.querySelector('.ProseMirror p')`
const status = (tab) => tab.evaluate(`((${STATUS})?.textContent || '').replace(/\\s+/g, ' ').trim()`)
const isUnsaved = (text) => /^Unsaved/.test(text)
const isSaved = (text) => /^Saved at \S/.test(text)
const stored = async () => {
  const r = await request('GET', `${STORAGE}/api/documents/load?id=${DOC}`)
  const doc = r.status === 200 ? JSON.parse(r.body).document : null
  return (doc?.html || '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}
// The popup's Save, under the test's file name.
const saveByPopup = async (tab) => {
  await tab.click('the save status button', STATUS)
  await until(() => tab.evaluate(`!!(${button('Open Document...')})?.checkVisibility({ visibilityProperty: true, opacityProperty: true })`))
  await sleep(300)
  await tab.click('the File Name field', FILE_NAME, 3)
  await tab.type(DOC)
  await sleep(300)
  await tab.click('Save', button('Save'))
  await sleep(300)
  await tab.clickAt(1500, 600)
}
const pressCtrlS = async (tab) => {
  const keyEvent = { modifiers: 2, key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, nativeVirtualKeyCode: 83 }
  await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...keyEvent }, tab.sessionId)
  await call('Input.dispatchKeyEvent', { type: 'keyUp', ...keyEvent }, tab.sessionId)
}

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a page with nothing typed closes without a question')

const a = await openOwnTab()
// A click first: a browser asks only on a page someone has used.
await a.click('the empty page', PARAGRAPH)
await sleep(800)
const closedA = await closeTab(a, { stay: true })
check('closing asks nothing', !closedA.asked, JSON.stringify(closedA))
check('and the tab is closed', !closedA.open, JSON.stringify(closedA))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: with a sentence typed closing asks; once it is saved, closing no longer asks')

const b = await openOwnTab()
await b.click('the empty page', PARAGRAPH)
await b.type(S1)
await sleep(600)
check('the status button says Unsaved', isUnsaved(await status(b)), JSON.stringify(await status(b)))
const stayB = await closeTab(b, { stay: true })
check('closing asks first', stayB.asked, JSON.stringify(stayB))
check('answered stay, the tab is still open', stayB.open, JSON.stringify(stayB))
check('with the sentence still on the page', stayB.open && (await b.evaluate(`document.querySelector('.ProseMirror').textContent`)).includes(S1))
await saveByPopup(b)
check('Save wrote the sentence to the server', await until(async () => (await stored()).includes(S1)), await stored())
check('the status button says Saved at', await until(async () => isSaved(await status(b))), JSON.stringify(await status(b)))
const closedB = await closeTab(b, { stay: true })
check('closing asks nothing', !closedB.asked, JSON.stringify(closedB))
check('and the tab is closed', !closedB.open, JSON.stringify(closedB))

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: after a save the server refused, closing still asks')

const c = await openOwnTab()
await c.click('the empty page', PARAGRAPH)
await c.type(S2)
await sleep(600)
refusing = true
await saveByPopup(c)
await sleep(2000)
check('the server does not hold the sentence', !(await stored()).includes(S2))
check('the status button says Unsaved', isUnsaved(await status(c)), JSON.stringify(await status(c)))
const closedC = await closeTab(c, { stay: false })
refusing = false
check('closing asks first', closedC.asked, JSON.stringify(closedC))
check('answered leave, the tab is closed', !closedC.open, JSON.stringify(closedC))
check('and the server still does not hold the sentence', !(await stored()).includes(S2))

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: a save under way, with nothing else unsaved, asks too')

const d = await openOwnTab()
await d.click('the empty page', PARAGRAPH)
await d.type(S3)
await sleep(600)
await saveByPopup(d)
check('Save wrote the sentence to the server', await until(async () => (await stored()).includes(S3)), await stored())
check('the status button says Saved at', await until(async () => isSaved(await status(d))), JSON.stringify(await status(d)))
// Ctrl+S again with nothing changed: a save under way, held on its way to the server.
holdNextSave = true
await d.click('the page', PARAGRAPH)
await pressCtrlS(d)
check('the save is under way, held', await until(async () => held.length === 1, { tries: 30, every: 200 }))
const stayD = await closeTab(d, { stay: true })
check('closing asks first', stayD.asked, JSON.stringify(stayD))
check('answered stay, the tab is still open', stayD.open, JSON.stringify(stayD))
// Let go: the server answers, and the editor takes its "Saving..." message away when it has the answer.
const answeredBefore = savesAnswered
held.shift()?.()
check('the held save is answered', await until(async () => savesAnswered > answeredBefore, { tries: 40, every: 250 }))
const SAVING = `[...document.querySelectorAll('.t-message')].some((m) => m.offsetParent && /saving/i.test(m.textContent || ''))`
check('the editor has finished the save', await until(async () => !(await d.evaluate(SAVING)), { tries: 40, every: 250 }))
check('the status button says Saved at', isSaved(await status(d)), JSON.stringify(await status(d)))
await sleep(500)
const closedD = await closeTab(d, { stay: true })
check('then closing asks nothing', !closedD.asked, JSON.stringify(closedD))
check('and the tab is closed', !closedD.open, JSON.stringify(closedD))

await t.done('closing the tab asks while there are unsaved changes or a save is under way, and closes at once otherwise.')
