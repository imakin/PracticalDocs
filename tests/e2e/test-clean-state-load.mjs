/**
 * A document opened in a browser that has never seen it - a private window, another computer - is
 * numbered with the profiles it was saved with, line break and all, not with whatever that browser
 * holds.
 *
 * Rewritten on 2026-11-06. It was written for the storage format before adr/0005 and built its
 * reference plan from the node attributes of a stored editor `snapshot`, which the server no longer
 * keeps, so it failed on the current server every time; and it did so only after saving a document
 * named `main` - a name a writer may well use - to a hard-coded address, which could be the writer's
 * own server. The intent is kept: a clean session takes the profiles from the server, and a chapter
 * template `BAB {number}\n` still puts the number on a line of its own.
 *
 * The clean session's own profiles are a default without the line break, as the original fixture
 * had, so a label with the break can only have come from the server. The headings are described the
 * way the editor describes them to the plan, with no template of their own; with no profiles at all
 * they get no label, which shows the label is the profiles' doing.
 *
 * The storage server must be the test's own, never the writer's: it writes one document, under a
 * name of its own, and deletes it. Its address comes from STORAGE_URL; per adr/0006 there is no
 * fallback.
 */
import http from 'node:http'

import { buildReferencePlan } from '../../src/utils/document-references.js'
import { composeDocumentHtml } from '../../src/utils/profile-stylesheet.js'

const required = (name) => {
  const value = process.env[name]
  if (!value) {
    console.error(`FAIL: ${name} is not set. Runtime endpoints are per-session configuration (adr/0006).`)
    process.exit(1)
  }
  return value
}
const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOCUMENT = 'pdoc-clean-state-probe'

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

const savedProfiles = [
  {
    id: 'profile-h1',
    name: 'Title 1 (H1)',
    enabled: true,
    style: 'roman-upper',
    template: 'BAB {number}\n',
    targetType: 'heading',
    level: 1,
    fontSize: '14pt',
    fontWeight: 'bold',
    lineHeight: '1.5',
    marginBottom: '4em',
  },
]
// What the fresh browser holds before the document arrives: the same profile, without the break.
const cleanSessionProfiles = [{ ...savedProfiles[0], template: 'BAB {number}' }]
const headings = [
  { targetType: 'heading', targetId: 'heading-rplnkkr3ou', level: 1, numberingProfileId: 'profile-h1', title: 'PENDAHULUAN' },
  { targetType: 'heading', targetId: 'heading-k60msbzzt6', level: 1, numberingProfileId: 'profile-h1', title: 'TINJAUAN PUSTAKA' },
]
const body = '<h1 class="pdoc-profile-h1" style="text-align: center;">PENDAHULUAN</h1><h1 class="pdoc-profile-h1" style="text-align: center;">TINJAUAN PUSTAKA</h1>'
const labels = (profiles) => buildReferencePlan(headings, { profiles }).targets.map((t) => t.label)

console.log('\nStep 1: the document is saved from the session that wrote it')
const saved = await request('POST', `${STORAGE}/api/documents/save`, {
  id: DOCUMENT,
  filename: DOCUMENT,
  title: DOCUMENT,
  html: composeDocumentHtml(body, savedProfiles),
  profiles: savedProfiles,
})
check('the server answered the save', saved.status === 200 && saved.json?.success === true, `HTTP ${saved.status}${saved.json?.success ? '' : ` ${saved.text.slice(0, 200)}`}`)

console.log('\nStep 2: what a clean session would number with, before the document arrives')
check('no profiles at all give no label', labels([]).every((label) => label === ''), JSON.stringify(labels([])))
check('the clean session\'s own default gives no line break', labels(cleanSessionProfiles)[0] === 'BAB I', JSON.stringify(labels(cleanSessionProfiles)))

console.log('\nStep 3: the clean session opens the document from the server')
const loaded = await request('GET', `${STORAGE}/api/documents/load?id=${DOCUMENT}`)
const doc = loaded.json?.document || {}
check('the server answered the load', loaded.status === 200 && loaded.json?.success === true, `HTTP ${loaded.status}`)
check('the profiles came with it', Array.isArray(doc.profiles) && doc.profiles.length === 1, `${doc.profiles?.length} profile(s)`)
check('the template kept its line break', doc.profiles?.[0]?.template === 'BAB {number}\n', JSON.stringify(doc.profiles?.[0]?.template))

// Opening puts the document's profiles in place of the session's (applyDocumentSnapshot); the plan
// is then built from them.
console.log('\nStep 4: the headings are numbered with the profiles that came from the server')
const fromServer = labels(doc.profiles || [])
check('the first chapter is BAB I on a line of its own', fromServer[0] === 'BAB I\n', JSON.stringify(fromServer[0]))
check('the second is BAB II, the same way', fromServer[1] === 'BAB II\n', JSON.stringify(fromServer[1]))
check(
  'and the stored file breaks the line too, with no editor at all',
  /content: "BAB " counter\([^)]*upper-roman\) "\\A ?"/.test(doc.html || ''),
  ((doc.html || '').match(/content:[^;]*;/) || [''])[0],
)

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- a clean session numbers the document with the profiles it was saved with.')
await finish(0)
