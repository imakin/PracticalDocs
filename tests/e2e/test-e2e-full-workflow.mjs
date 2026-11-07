/**
 * A document styled the way a writer styles one - a chapter heading numbered `BAB {number}` on a line
 * of its own, a numbered sub-heading, centred text, a font on the text - keeps every bit of that
 * styling through a save to the storage server and a load back.
 *
 * Rewritten on 2026-11-06. It was written for the storage format before adr/0005 and checked
 * `main.enc`, `main.json` and the node attributes of a stored editor `snapshot`, none of which exist
 * any more, so it failed on the current server every time; and it did so only after saving a document
 * named `main` - a name a writer may well use - to a hard-coded address, which could be the writer's
 * own server, and reading the repo's own `storage-server/data`, the writer's data folder.
 *
 * The styling now travels in two places, and both are checked: the profiles in `settings.json`, and
 * the stylesheet the editor composes from them in front of the blocks of `document.html`, which is
 * what makes the stored file render with its numbering and spacing with no editor at all. The blocks
 * keep their own inline styling.
 *
 * The storage server must be the test's own, never the writer's: it writes one document, under a
 * name of its own, and deletes it. Its address comes from STORAGE_URL and its data folder from
 * STORAGE_DATA_DIR; per adr/0006 there is no fallback.
 */
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'

import {
  buildProfileStylesheet,
  composeDocumentHtml,
  DOCUMENT_SCOPE,
  extractDocumentHtml,
} from '../../src/utils/profile-stylesheet.js'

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
const DOCUMENT = 'pdoc-full-workflow-probe'

// Whitespace between tags is the server's layout, not content.
const compact = (html) => String(html).replace(/>\s+/g, '>').replace(/\s+</g, '<').trim()
const styleBlock = (html) => (String(html).match(/<style\b[^>]*>([\s\S]*?)<\/style>/i) || [])[1]?.trim() || ''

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

// The writer's document: the profiles of the original fixture, and the blocks as the editor writes
// them - each heading carrying its profile's class, the centring and the font as inline styling.
const profiles = [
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
  {
    id: 'profile-h2',
    name: 'Title 2 (H2)',
    enabled: true,
    style: 'numeric',
    template: '{number}',
    targetType: 'heading',
    level: 2,
    fontSize: '12pt',
    fontWeight: 'bold',
    lineHeight: '1.5',
    marginBottom: '0px',
  },
]
const pageSettings = {
  layout: 'page',
  size: { label: 'A4', width: 21, height: 29.7 },
  margin: { left: 3.18, right: 3.18, top: 2.54, bottom: 2.54 },
  orientation: 'portrait',
}
const body = [
  '<h1 class="pdoc-profile-h1" style="text-align: center;"><span style="font-family: &quot;Times New Roman&quot;; font-size: 14pt;">PENDAHULUAN</span></h1>',
  '<h2 class="pdoc-profile-h2"><span style="font-family: &quot;Times New Roman&quot;; font-size: 12pt;">Arsitektur Sistem Dan Perkakas Otomasi Penelitian</span></h2>',
  '<p style="line-height: 1.5; text-indent: 2em;">Paragraf pertama dengan indentasi baris pertama.</p>',
].join('')
const html = composeDocumentHtml(body, profiles)
const stylesheet = buildProfileStylesheet(profiles, { scope: DOCUMENT_SCOPE }).trim()

console.log('\n1. The document is saved to the storage server')
const saved = await request('POST', `${STORAGE}/api/documents/save`, {
  id: DOCUMENT,
  filename: DOCUMENT,
  title: DOCUMENT,
  html,
  profiles,
  pageSettings,
})
check('the server answered the save', saved.status === 200 && saved.json?.success === true, `HTTP ${saved.status}${saved.json?.success ? '' : ` ${saved.text.slice(0, 200)}`}`)

console.log('\n2. What is on disk')
const folder = path.join(DATA_DIR, DOCUMENT)
const onDisk = await readFile(path.join(folder, 'document.html'), 'utf8').catch(() => '')
const settings = JSON.parse(await readFile(path.join(folder, 'settings.json'), 'utf8').catch(() => '{}'))
check('document.html starts with the profiles\' stylesheet, unchanged', styleBlock(onDisk) === stylesheet, `${styleBlock(onDisk).length} characters against ${stylesheet.length}`)
check(
  'which puts BAB and the roman number on a line of their own',
  /content: "BAB " counter\([^)]*upper-roman\) "\\A ?"/.test(styleBlock(onDisk)),
  (styleBlock(onDisk).match(/content:[^;]*;/) || [''])[0],
)
// 1.1: the chapter's count, a dot, the sub-heading's - the label the original fixture carried.
check(
  'and numbers the sub-heading 1.1, under its chapter',
  /pdoc-profile-h2::before \{\s*content: counter\(pdoc-count-profile-h1\) "\." counter\(pdoc-count-profile-h2\);/.test(styleBlock(onDisk)),
  (styleBlock(onDisk).match(/pdoc-profile-h2::before \{\s*(content:[^;]*;)/) || [])[1],
)
check('the blocks on disk are the blocks that were sent', compact(extractDocumentHtml(onDisk)) === compact(body), compact(extractDocumentHtml(onDisk)).slice(0, 80))
check('settings.json holds both profiles exactly', JSON.stringify(settings.profiles) === JSON.stringify(profiles), `${settings.profiles?.length} profile(s)`)

console.log('\n3. The document is loaded back, as Open Document... does')
const loaded = await request('GET', `${STORAGE}/api/documents/load?id=${DOCUMENT}`)
const doc = loaded.json?.document || {}
check('the server answered the load', loaded.status === 200 && loaded.json?.success === true, `HTTP ${loaded.status}`)
check('the title came back', doc.title === DOCUMENT, JSON.stringify(doc.title))

console.log('\n4. Every bit of the styling came back')
const [h1, h2] = doc.profiles || []
check('the chapter template kept its line break', h1?.template === 'BAB {number}\n', JSON.stringify(h1?.template))
check('the chapter heading is still 14pt, bold, 1.5 lines, 4em below', h1?.fontSize === '14pt' && h1?.fontWeight === 'bold' && h1?.lineHeight === '1.5' && h1?.marginBottom === '4em', JSON.stringify(h1 && [h1.fontSize, h1.fontWeight, h1.lineHeight, h1.marginBottom]))
check('the sub-heading is still 12pt, bold, 1.5 lines, nothing below', h2?.fontSize === '12pt' && h2?.fontWeight === 'bold' && h2?.lineHeight === '1.5' && h2?.marginBottom === '0px', JSON.stringify(h2 && [h2.fontSize, h2.fontWeight, h2.lineHeight, h2.marginBottom]))
check('both profiles are exactly as saved', JSON.stringify(doc.profiles) === JSON.stringify(profiles))
const blocks = extractDocumentHtml(doc.html)
check('the chapter heading is still centred', /<h1 class="pdoc-profile-h1" style="text-align: center;">/.test(blocks))
check('the text still has its font', (blocks.match(/font-family: &quot;Times New Roman&quot;/g) || []).length === 2)
check('the paragraph keeps its line height and first-line indent', blocks.includes('style="line-height: 1.5; text-indent: 2em;"'))
check('the stylesheet came back with the document', styleBlock(doc.html) === stylesheet)
check('the page settings came back', JSON.stringify(doc.pageSettings) === JSON.stringify(pageSettings), JSON.stringify(doc.pageSettings?.margin))

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- a styled document keeps all of its styling through a save and a load.')
await finish(0)
