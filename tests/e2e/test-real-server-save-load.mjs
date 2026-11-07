/**
 * A save over real HTTP lands on disk as the storage server's document folder, and a load gives back
 * what was saved.
 *
 * Rewritten on 2026-11-06. It was written for the storage format before adr/0005 - one `a.enc` file
 * beside the data folder and a stored editor `snapshot` - and checked both, so it failed on the
 * current server every time; and it did so only after saving a document named `a` to a hard-coded
 * address, which could be the writer's own server, and reading the repo's own `storage-server/data`,
 * which is the writer's data folder. The intent is kept: the file is physically there, and the
 * heading profile - a `BAB {number}\n` template, its size and spacing - survives the round trip.
 *
 * The folder holds `document.html`, `settings.json` and `checksums.txt`. This checks all three, that
 * `checksums.txt` and the `documentSha256` of both answers are the sha256 of `document.html` as it
 * is on disk, and that a delete takes the folder away.
 *
 * The storage server must be the test's own, never the writer's: it writes one document, under a
 * name of its own, and deletes it. Its address comes from STORAGE_URL and its data folder from
 * STORAGE_DATA_DIR; per adr/0006 there is no fallback.
 */
import crypto from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'

import { composeDocumentHtml, extractDocumentHtml } from '../../src/utils/profile-stylesheet.js'

const required = (name) => {
  const value = process.env[name]
  if (!value) {
    console.error(`FAIL: ${name} is not set. Runtime endpoints are per-session configuration (adr/0006).`)
    process.exit(1)
  }
  return value
}
const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DATA_DIR = path.resolve(required('STORAGE_DATA_DIR'))
const DOCUMENT = 'pdoc-real-server-probe'
const FOLDER = path.join(DATA_DIR, DOCUMENT)

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
// Whitespace between tags is the server's layout, not content.
const compact = (html) => String(html).replace(/>\s+/g, '>').replace(/\s+</g, '<').trim()

// `node:http` rather than `fetch`: fetch keeps its sockets alive, and `process.exit` over a handle
// that is still closing made a passing run exit 127 (journal 2026-09-12).
const request = (method, url, body = null) =>
  new Promise((resolve, reject) => {
    const req = http.request(url, { method, agent: false, headers: body ? { 'Content-Type': 'application/json' } : {} }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try {
          json = JSON.parse(text)
        } catch {}
        resolve({ status: res.statusCode, json, text })
      })
    })
    req.on('error', reject)
    if (body) req.write(JSON.stringify(body))
    req.end()
  })

const failures = []
const check = (label, ok, detail) => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!ok) failures.push(label)
}
const finish = async (code) => {
  await request('DELETE', `${STORAGE}/api/documents/${DOCUMENT}`).catch(() => {})
  process.exit(code)
}
process.on('unhandledRejection', async (e) => {
  console.error('\nRESULT: FAILED -- unexpected error')
  console.error(e?.stack || String(e))
  await finish(1)
})

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
// Left over from a run that was stopped before its own clean-up.
await request('DELETE', `${STORAGE}/api/documents/${DOCUMENT}`).catch(() => {})

const profiles = [
  {
    id: 'profile-h1',
    name: 'Title 1 (H1)',
    enabled: true,
    style: 'roman-upper',
    template: 'BAB {number}\n',
    targetType: 'heading',
    level: 1,
    fontSize: '24pt',
    fontWeight: 'bold',
    lineHeight: '1.5',
    marginBottom: '16pt',
  },
]
const pageSettings = {
  layout: 'page',
  size: { label: 'A4', width: 21, height: 29.7 },
  margin: { left: 3.18, right: 3.18, top: 2.54, bottom: 2.54 },
  orientation: 'portrait',
}
// What the editor sends: the blocks, with the profiles' stylesheet in front so the file renders on
// its own.
const body = '<h1 class="pdoc-profile-h1">PENDAHULUAN UTAMA</h1><p>Isi bab pertama.</p>'
const html = composeDocumentHtml(body, profiles)

console.log('\nStep 1: a save over HTTP')
const saved = await request('POST', `${STORAGE}/api/documents/save`, {
  id: DOCUMENT,
  filename: DOCUMENT,
  title: DOCUMENT,
  html,
  profiles,
  pageSettings,
})
check('the server answered the save', saved.status === 200 && saved.json?.success === true, `HTTP ${saved.status}${saved.json?.success ? '' : ` ${saved.text.slice(0, 200)}`}`)

console.log('\nStep 2: the folder on disk')
const files = ['document.html', 'settings.json', 'checksums.txt']
for (const name of files) {
  check(`${name} is on disk`, existsSync(path.join(FOLDER, name)), path.join(DOCUMENT, name))
}
const onDisk = await readFile(path.join(FOLDER, 'document.html')).catch(() => Buffer.alloc(0))
const settings = JSON.parse(await readFile(path.join(FOLDER, 'settings.json'), 'utf8').catch(() => '{}'))
const sums = await readFile(path.join(FOLDER, 'checksums.txt'), 'utf8').catch(() => '')
const fileSha = sha256(onDisk)
const sumFor = (name) => (sums.split('\n').find((line) => line.endsWith(`  ${name}`)) || '').split('  ')[0]
check('document.html is not empty', onDisk.length > 0, `${onDisk.length} bytes`)
check('checksums.txt holds the sha256 of document.html', sumFor('document.html') === fileSha, `${sumFor('document.html').slice(0, 12)} against ${fileSha.slice(0, 12)}`)
check(
  'and of settings.json',
  sumFor('settings.json') === sha256(await readFile(path.join(FOLDER, 'settings.json')).catch(() => Buffer.alloc(0))),
)
check('the save answered with that same sha256', saved.json?.documentSha256 === fileSha, String(saved.json?.documentSha256).slice(0, 12))
check('document.html holds the heading', onDisk.toString('utf8').includes('PENDAHULUAN UTAMA'))
check('settings.json holds the profile as it was sent', JSON.stringify(settings.profiles) === JSON.stringify(profiles), JSON.stringify(settings.profiles?.[0]?.template))

console.log('\nStep 3: a load over HTTP')
const loaded = await request('GET', `${STORAGE}/api/documents/load?id=${DOCUMENT}`)
const doc = loaded.json?.document || {}
check('the server answered the load', loaded.status === 200 && loaded.json?.success === true, `HTTP ${loaded.status}`)
check('the title came back', doc.title === DOCUMENT, JSON.stringify(doc.title))
check('the load answered with the sha256 of the file on disk', loaded.json?.documentSha256 === fileSha)
const profile = doc.profiles?.[0] || {}
check('the template kept its line break', profile.template === 'BAB {number}\n', JSON.stringify(profile.template))
check('the font size came back', profile.fontSize === '24pt', profile.fontSize)
check('the space below came back', profile.marginBottom === '16pt', profile.marginBottom)
check('the page settings came back', JSON.stringify(doc.pageSettings) === JSON.stringify(pageSettings), JSON.stringify(doc.pageSettings?.size))
check('the blocks came back as they were sent', compact(extractDocumentHtml(doc.html)) === compact(body), compact(extractDocumentHtml(doc.html)).slice(0, 90))

console.log('\nStep 4: a delete')
const removed = await request('DELETE', `${STORAGE}/api/documents/${DOCUMENT}`)
check('the server answered the delete', removed.status === 200, `HTTP ${removed.status}`)
check('the folder is gone from disk', !existsSync(FOLDER))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- a save lands on disk as a document folder, and a load gives it back.')
await finish(0)
