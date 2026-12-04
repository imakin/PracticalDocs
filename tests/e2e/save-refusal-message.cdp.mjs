/**
 * A save the server refuses says what the server said about it, after the status.
 *
 * The storage server answers a request it refuses with HTTP 400 and the reason in `message`, and a
 * failure of its own with HTTP 500, a `code` and a message that names no path. The editor showed only
 * "Failed to save to server (<url>): HTTP 400", and the writer never learnt why.
 *
 * Driven by the mouse and the keyboard: typing, and the save popup's File Name and Save. The server's
 * refusal is set in code, because no control makes a server refuse: the editor saves through a small
 * proxy of the test's own in front of the storage server, which passes every request on, or answers a
 * save itself with the status and body the case gives.
 *
 * - Case A: 400 with a reason. The message reads "...: HTTP 400. <the reason>", and the status button
 *   says Unsaved.
 * - Case B: 500 with a code that its message already holds. The code is not said twice.
 * - Case C: 500 with a code and a message without it. The code follows the message.
 * - Case D: 500 with a code and no message: "...: HTTP 500 (<code>)".
 * - Case E: 502 with a body that is not JSON: "...: HTTP 502", as before.
 * - Case F: the proxy passes saves on again, and Save saves.
 *
 * The storage server must be the test's own: the test writes one document to it under a name of its
 * own, removed before the run and on every way out.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import http from 'node:http'

import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-save-refusal-message'

const removeOwnDocument = () => request('DELETE', `${STORAGE}/api/documents/${DOC}`).catch(() => null)

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocument()

// ---------------------------------------------------------------------------------------------
// The proxy: every request goes on to the storage server as it came, unless a save is to be refused,
// and then the proxy answers it with the case's status and body.
// ---------------------------------------------------------------------------------------------
let refusal = null
const proxy = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    const isSave = req.method === 'POST' && req.url.startsWith('/api/documents/save')
    if (refusal && isSave) {
      res.writeHead(refusal.status, { 'Content-Type': refusal.type, 'Access-Control-Allow-Origin': '*' })
      res.end(refusal.body)
      return
    }
    const target = new URL(req.url, `${STORAGE}/`)
    const onward = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host }, agent: false }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers)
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
const SAVE_URL = `${PROXY}/api/documents/save`
const refuseWith = (status, body, type = 'application/json') => {
  refusal = { status, type, body: typeof body === 'string' ? body : JSON.stringify(body) }
}

const t = await openEditor({ name: 'save-refusal-message', serverUrl: SAVE_URL })
t.atExit(() => {
  proxy.closeAllConnections?.()
  proxy.close()
})
t.atExit(removeOwnDocument)
const { evaluate, click, clickAt, type, check } = t

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `document.querySelector('[data-testid="document-status"]')`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const until = async (expression, { tries = 40, every = 250 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const status = () => evaluate(`((${STATUS})?.textContent || '').replace(/\\s+/g, ' ').trim()`)
const messages = () =>
  evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean)`)
// The first message after a save that is not "Saving", read for ten seconds.
const messageAfter = async (before) => {
  for (let i = 0; i < 40; i += 1) {
    await sleep(250)
    const text = (await messages()).find((m) => !before.includes(m) && !/saving/i.test(m))
    if (text) return text
  }
  return ''
}
// Save with the popup's Save button; the File Name is the test's document.
const save = async () => {
  const before = await messages()
  await click('the save status button', STATUS)
  await until(button('Open Document...'))
  const field = await t.centreOf(FILE_NAME)
  await clickAt(field.x, field.y, { clickCount: 3 })
  await type(DOC)
  await sleep(200)
  await click('Save', button('Save'))
  const said = await messageAfter(before)
  await clickAt(1500, 600)
  await sleep(400)
  return said
}
const typeMore = async (words) => {
  await click('the end of the text', `[...document.querySelectorAll('.ProseMirror p')].pop()`)
  await t.key('End')
  await type(words)
  await sleep(300)
}
const failure = (rest) => `Failed to save to server (${SAVE_URL}): ${rest}`

// ---------------------------------------------------------------------------------------------
console.log('\nThe document saved once, through the proxy')
await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('Kalimat pertama.')
const first = await save()
check('the first save reaches the server', first.includes(DOC) && !/fail/i.test(first), first)

const cases = [
  ['A', '400 with a reason', 400, { success: false, message: 'The save is refused: its body is not JSON.' }, 'HTTP 400. The save is refused: its body is not JSON.'],
  ['B', '500 with a code its message holds', 500, { code: 'EEXIST', message: 'The storage server could not complete the request (EEXIST).' }, 'HTTP 500. The storage server could not complete the request (EEXIST).'],
  ['C', '500 with a code and a message without it', 500, { code: 'EIO', message: 'The disk did not answer' }, 'HTTP 500. The disk did not answer (EIO).'],
  ['D', '500 with a code and no message', 500, { code: 'ENOSPC' }, 'HTTP 500 (ENOSPC)'],
]
for (const [name, what, code, body, expected] of cases) {
  console.log(`\nCase ${name}: ${what}`)
  refuseWith(code, body)
  await typeMore(` Tambahan ${name}.`)
  const said = await save()
  check(`the message says what the server said: "${expected}"`, said === failure(expected), JSON.stringify(said))
  check('the status button says Unsaved', /^Unsaved/.test(await status()), JSON.stringify(await status()))
}

console.log('\nCase E: 502 with a body that is not JSON')
refuseWith(502, '<html><body><h1>Bad Gateway</h1></body></html>', 'text/html')
await typeMore(' Tambahan E.')
const saidE = await save()
check('the message gives the status alone, as before', saidE === failure('HTTP 502'), JSON.stringify(saidE))
check('the status button says Unsaved', /^Unsaved/.test(await status()), JSON.stringify(await status()))

console.log('\nCase F: the server takes saves again')
refusal = null
const saidF = await save()
check('Save saves', saidF.includes(DOC) && !/fail/i.test(saidF), saidF)
check('the status button says Saved', await (async () => {
  for (let i = 0; i < 20; i += 1) {
    if (/^Saved/.test(await status())) return true
    await sleep(250)
  }
  return false
})(), JSON.stringify(await status()))

await t.done('a refused save says what the server said about it, after the status, and leaves the document unsaved.')
