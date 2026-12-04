import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// `save-to-server.js` imports its neighbours through the editor's `@/` alias, which Vite resolves and
// plain Node does not. This maps `@/x` to `src/x.js` for this file, so the module under test is the
// real one, loaded unchanged.
const SRC = new URL('../../src/', import.meta.url).href
register(`data:text/javascript,${encodeURIComponent(`
  const SRC = ${JSON.stringify(SRC)}
  export async function resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) {
      const rest = specifier.slice(2)
      return next(SRC + (rest.endsWith('.js') ? rest : rest + '.js'), context)
    }
    return next(specifier, context)
  }
`)}`)

// Nothing here reaches a server. Every request is recorded and answered by the server the test sets
// up for that address, and an address nobody set up fails the way an unreachable one does. That covers
// the editor's own default, a localhost address that may be the writer's real server.
const requests = []
const servers = new Map()
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null
  requests.push({ url: String(url), method: init.method || 'GET', body })
  const server = servers.get(String(url))
  if (!server) {
    throw new TypeError('fetch failed')
  }
  return server(body)
}
const answering = (reply, status = 200) => () => new Response(JSON.stringify(reply), { status, headers: { 'content-type': 'application/json' } })

// The browser storage the toolbar's fields write to.
const store = new Map()
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
  clear: () => store.clear(),
}

const { saveDocumentToServer, storedFilename, SECOND_SERVER_URL_KEY } = await import('../../src/utils/save-to-server.js')

const FIRST = 'http://first.example/api/documents/save'
const SECOND = 'http://second.example/api/documents/save'
const DEFAULT = 'http://localhost:3001/api/documents/save'
const PAGE = { size: { label: 'A4', width: 21, height: 29.7 }, margin: { top: 4, bottom: 3, left: 4, right: 3 } }
const content = (html = '<p>Isi bab satu.</p>') => ({
  html,
  json: { type: 'doc', content: [] },
  snapshot: { document: { title: 'from-the-snapshot' } },
  profiles: [{ id: 'profile-h1', name: 'Title 1 (H1)', enabled: true, style: 'roman-upper', template: 'BAB {number}\n', targetType: 'heading', level: 1 }],
})
const fresh = ({ target = 'practicaldocs-server', first = FIRST, second = null } = {}) => {
  requests.length = 0
  servers.clear()
  store.clear()
  if (target !== null) store.set('practicaldocs:save-target', target)
  if (first !== null) store.set('practicaldocs:server-url', first)
  if (second !== null) store.set(SECOND_SERVER_URL_KEY, second)
}
const saved = (message = undefined, extra = {}) => answering({ success: true, ...(message ? { message } : {}), documentSha256: 'a'.repeat(64), ...extra })

test('a title is stored under a file name: one known suffix trimmed, anything but letters, digits, dot, dash and underscore made an underscore', () => {
  assert.equal(storedFilename('tesis8ag'), 'tesis8ag')
  assert.equal(storedFilename('tesis.enc'), 'tesis')
  assert.equal(storedFilename('Tesis.JSON'), 'Tesis')
  assert.equal(storedFilename('draft.practicaldocs'), 'draft')
  assert.equal(storedFilename('lama.umodoc'), 'lama')
  assert.equal(storedFilename('a.enc.enc'), 'a.enc', 'only one suffix goes')
  assert.equal(storedFilename('Bab 1: Pendahuluan'), 'Bab_1_Pendahuluan')
  assert.equal(storedFilename('  __x  y__  '), 'x_y')
  assert.equal(storedFilename('v1.2-final_b'), 'v1.2-final_b')
})

test('a title that leaves no name is stored as file-identifier', () => {
  assert.equal(storedFilename(''), 'file-identifier')
  assert.equal(storedFilename(null), 'file-identifier')
  assert.equal(storedFilename('***'), 'file-identifier')
  assert.equal(storedFilename('.enc'), 'file-identifier')
})

test('a save to one server posts the document there, under its file name, and returns the server message and checksum', async () => {
  fresh()
  servers.set(FIRST, saved("Document 'Bab_1' saved to practicaldocs-server successfully!"))
  const result = await saveDocumentToServer(content(), PAGE, { title: 'Bab 1' })
  assert.equal(requests.length, 1)
  const [request] = requests
  assert.equal(request.url, FIRST)
  assert.equal(request.method, 'POST')
  assert.equal(request.body.id, 'Bab_1')
  assert.equal(request.body.filename, 'Bab_1')
  assert.equal(request.body.title, 'Bab 1')
  assert.deepEqual(request.body.pageSettings, PAGE)
  assert.equal(request.body.profiles.length, 1)
  assert.match(request.body.html, /<style data-pdoc-profiles>/, 'the stored file carries its own stylesheet')
  assert.match(request.body.html, /Isi bab satu\./)
  assert.deepEqual(result, { status: 'success', message: "Document 'Bab_1' saved to practicaldocs-server successfully!", documentChecksum: 'a'.repeat(64) })
})

test('the title falls back to the snapshot\'s, then to file-identifier', async () => {
  fresh()
  servers.set(FIRST, saved())
  await saveDocumentToServer(content(), PAGE, { title: '   ' })
  assert.equal(requests[0].body.filename, 'from-the-snapshot')
  fresh()
  servers.set(FIRST, saved())
  const bare = { ...content(), snapshot: null }
  await saveDocumentToServer(bare, PAGE, {})
  assert.equal(requests[0].body.filename, 'file-identifier')
})

test('with no Server API URL stored, the save goes to the localhost default', async () => {
  fresh({ first: null })
  servers.set(DEFAULT, saved())
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.deepEqual(requests.map((r) => r.url), [DEFAULT])
  assert.equal(result.status, 'success')
})

test('every save keeps a copy in this browser, whatever the destination', async () => {
  fresh({ target: 'local-storage' })
  const result = await saveDocumentToServer(content('<p>Salinan lokal.</p>'), PAGE, { title: 'x' })
  assert.equal(result, 'Document saved to Local Storage successfully!')
  assert.equal(requests.length, 0, 'Local Storage sends nothing to any server')
  assert.equal(store.get('document.content'), '<p>Salinan lokal.</p>')
  assert.deepEqual(JSON.parse(store.get('document.json')), { type: 'doc', content: [] })
  assert.equal(JSON.parse(store.get('document.snapshot')).document.title, 'from-the-snapshot')
  assert.equal(JSON.parse(store.get('practicaldocs:profiles'))[0].id, 'profile-h1')
})

test('Google Drive is refused, and nothing is sent', async () => {
  fresh({ target: 'google-drive' })
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.status, 'error')
  assert.match(result.message, /coming soon/i)
  assert.equal(requests.length, 0)
})

test('with a second Server API URL, both servers get the document, and the message names both', async () => {
  fresh({ second: SECOND })
  servers.set(FIRST, saved())
  servers.set(SECOND, saved(undefined, { documentSha256: 'b'.repeat(64) }))
  const result = await saveDocumentToServer(content(), PAGE, { title: 'Bab 1' })
  assert.deepEqual(requests.map((r) => r.url), [FIRST, SECOND])
  assert.deepEqual(requests[0].body, requests[1].body, 'the same document goes to both')
  assert.equal(result.status, 'success')
  assert.equal(result.message, "Document 'Bab_1' saved to first.example and second.example.")
  assert.equal(result.documentChecksum, 'a'.repeat(64), 'the checksum shown is the first server\'s')
})

test('the same address twice is one server, saved to once', async () => {
  fresh({ second: `  ${FIRST}  ` })
  servers.set(FIRST, saved())
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(requests.length, 1)
  assert.equal(result.status, 'success')
})

test('a second server that fails makes the whole save an error, and says the first one has it', async () => {
  fresh({ second: SECOND })
  servers.set(FIRST, saved())
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.status, 'error')
  assert.match(result.message, /^Saved to the first server only\. Second server: Failed to save to server \(http:\/\/second\.example\/api\/documents\/save\): fetch failed$/)
  assert.equal(result.documentChecksum, 'a'.repeat(64))
})

test('a first server that fails makes the save an error even when the second one has it', async () => {
  fresh({ second: SECOND })
  servers.set(FIRST, answering({ message: 'down' }, 500))
  servers.set(SECOND, saved())
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.status, 'error')
  assert.equal(result.message, `First server: Failed to save to server (${FIRST}): HTTP 500. down. Saved to the second server only.`)
  assert.equal('documentChecksum' in result, false, 'no checksum when the first server wrote nothing')
})

test('a failed save names the address it tried', async () => {
  fresh({ first: 'http://127.0.0.1:9/api/documents/save' })
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.status, 'error')
  assert.equal(result.message, 'Failed to save to server (http://127.0.0.1:9/api/documents/save): fetch failed')
})

test('a server that stored the document but not every image says so, and keeps the checksum', async () => {
  fresh()
  servers.set(FIRST, saved(undefined, { missingAssets: ['gambar1.png', 'gambar2.png'] }))
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.status, 'error')
  assert.equal(result.message, 'Saved, but 2 image(s) could not be stored. Re-insert them and save again.')
  assert.equal(result.documentChecksum, 'a'.repeat(64))
})

test('a server that answers success: false is an error with its own message', async () => {
  fresh()
  servers.set(FIRST, answering({ success: false, message: 'Disk full' }))
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.deepEqual(result, { status: 'error', message: 'Disk full' })
})

test('a server from before the checksum field gives no checksum, not a stale one', async () => {
  fresh()
  servers.set(FIRST, answering({ success: true, message: 'ok' }))
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.status, 'success')
  assert.equal(result.documentChecksum, null)
})

test('a picture that only exists as a blob of this tab is refused before anything is sent', async () => {
  fresh()
  servers.set(FIRST, saved())
  const result = await saveDocumentToServer(content('<p><img src="blob:http://editor.example/4f7a"></p>'), PAGE, { title: 'x' })
  assert.equal(result.status, 'error')
  assert.equal(result.message, '1 media file(s) could not be prepared for saving. Re-insert them and try again.')
  assert.equal(requests.filter((r) => r.method === 'POST').length, 0)
})

// A refusal, answered the way the storage server answers one, or not.
const refusing = (status, body, type = 'application/json') => () =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } })

test('a refused save says what the server said about it', async () => {
  fresh()
  servers.set(FIRST, refusing(400, { success: false, message: 'The save is refused: its body is not JSON.' }))
  const result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.status, 'error')
  assert.equal(result.message, `Failed to save to server (${FIRST}): HTTP 400. The save is refused: its body is not JSON.`)
})

test('a server failure with a code says the code once', async () => {
  fresh()
  servers.set(FIRST, refusing(500, { code: 'EEXIST', message: 'The storage server could not complete the request (EEXIST).' }))
  let result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.message, `Failed to save to server (${FIRST}): HTTP 500. The storage server could not complete the request (EEXIST).`)
  fresh()
  servers.set(FIRST, refusing(500, { code: 'EIO', message: 'The disk did not answer' }))
  result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.message, `Failed to save to server (${FIRST}): HTTP 500. The disk did not answer (EIO).`)
  fresh()
  servers.set(FIRST, refusing(500, { code: 'EIO' }))
  result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.message, `Failed to save to server (${FIRST}): HTTP 500 (EIO)`)
})

test('a refusal whose answer is not JSON, or says nothing, gives the status alone', async () => {
  fresh()
  servers.set(FIRST, refusing(502, '<html><body>Bad Gateway</body></html>', 'text/html'))
  let result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.message, `Failed to save to server (${FIRST}): HTTP 502`)
  fresh()
  servers.set(FIRST, refusing(500, { success: false }))
  result = await saveDocumentToServer(content(), PAGE, { title: 'x' })
  assert.equal(result.message, `Failed to save to server (${FIRST}): HTTP 500`)
})
