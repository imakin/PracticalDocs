/**
 * The on-screen page breaks must be the ones Export to PDF produces.
 *
 * This is the check the geometry test cannot make. That one proves text never lands in the margin or
 * gap band, which is a necessary condition and not a sufficient one: the engine can satisfy it while
 * still breaking pages one line away from where the export does, and the difference accumulates down
 * the document. That is exactly the bug this test was written for.
 *
 * It renders the export document through the same path the application uses, converts it to PDF, and
 * compares the first line of every PDF page against the first line of the corresponding on-screen
 * sheet. The page number printed on a PDF page is left out of that page's lines, so a document that
 * numbers its pages at the top is not read as starting every page with its folio. The screen is read
 * only once the layout has stood still for six seconds, not after a fixed wait that a large document's
 * opening could outlast, and each line is given to the sheet the engine drew around it, not to the one
 * an equal step per page would put it on: a landscape section's sheets are shorter. A sheet's first
 * line begins at its leftmost text, as printed (a formula's hidden MathML copy is not printed text).
 * Two starts are read more loosely, because the PDF lays them out differently, not because they break
 * differently: a sheet that starts with a table, whose cells the PDF prints side by side, is compared
 * with the PDF page's first line only; and a sheet that starts with a picture, whose own text (a
 * chart's labels) the PDF may print first, passes when its first line begins one of the PDF page's
 * lines and every line before that is as short as a label or a legend (45 letters and digits at most). A caption right above a table is compared on
 * its own, without the table's cells. Every other sheet is compared as strictly as before.
 *
 * The document comes from a storage server of the test's own, never the writer's, with a copy of the
 * document on it: the Open dialog and every save the editor makes - autosave among them, which an
 * opened document can trigger - go to the browser's Server API URL, so before anything is opened it is
 * pointed at STORAGE_URL, alone (the second Server API URL emptied), and everything in localStorage
 * is put back at the end. It used to open from whatever server the browser held, and every address
 * and the document fell back to built-in defaults.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL, the document's name from PAGINATION_DOC.
 * Per adr/0006 there is no fallback.
 *
 * Needs poppler-utils (pdfinfo, pdftotext).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'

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
const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
// The document is the writer's to choose, and it must be on the test's own storage server.
const DOCUMENT = required('PAGINATION_DOC')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const normalise = (text) => String(text).replace(/[^a-z0-9]/gi, '').toLowerCase()

// Both tools have to be poppler's. `which` only says a file of that name exists, not which
// build it is, and another one can sit ahead of poppler on PATH -- measured with xpdf's
// pdftotext, which has no `-bbox` and brought the run down with a usage dump three checks in.
// The version banner is what tells them apart, and it is read rather than the exit status
// because the two builds disagree about that too.
for (const tool of ['pdfinfo', 'pdftotext']) {
  const probe = spawnSync(tool, ['-v'], { encoding: 'utf8' })
  if (probe.error) {
    console.error(
      `FAIL: ${tool} not found. Install poppler-utils to run this test.`,
    )
    process.exit(1)
  }
  const banner = `${probe.stdout ?? ''}${probe.stderr ?? ''}`
  if (!/poppler/i.test(banner)) {
    console.error(
      `FAIL: ${tool} is not poppler's -- "${/^.*/.exec(banner.trim())[0] || 'no version banner'}". Put poppler ahead of it on PATH.`,
    )
    process.exit(1)
  }
}

// CDP's HTTP endpoints are read with `node:http` rather than `fetch`. fetch keeps its sockets
// alive after the body has been read, and on Windows `process.exit` over a handle that is still
// closing trips a libuv assertion -- UV_HANDLE_CLOSING in src/win/async.c -- so a run that passed
// every check exited 127 and read as a failure to anything looking at the code. `agent: false`
// leaves nothing behind to close.
const getJson = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, { agent: false }, (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          body += chunk
        })
        res.on('end', () => {
          if (res.statusCode !== 200) {
            reject(new Error(`${url} answered ${res.statusCode}`))
            return
          }
          try {
            resolve(JSON.parse(body))
          } catch (err) {
            reject(err)
          }
        })
      })
      .on('error', reject)
  })

const probe = await getJson(`${CDP}/json/version`).catch(() => null)
if (!probe) {
  console.error(`FAIL: no CDP endpoint at ${CDP}.`)
  process.exit(1)
}
const { webSocketDebuggerUrl } = probe
const ws = new WebSocket(webSocketDebuggerUrl, { maxPayload: 512 * 1024 * 1024 })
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

const workDir = await mkdtemp(path.join(tmpdir(), 'pdoc-pagination-parity-'))
const editorTarget = await call('Target.createTarget', { url: EDITOR_URL })
const editorSession = (await call('Target.attachToTarget', { targetId: editorTarget.targetId, flatten: true })).sessionId
// The whole of localStorage, put back as it was found; a list of keys would miss some.
let storedBefore = null
let printTargetId = null

const evaluate = async (expression, sessionId = editorSession) => {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'evaluate failed')
  return r.result.value
}
const finish = async (code) => {
  if (storedBefore) {
    // Frozen before it is put back: the page keeps running and would write again over the restore.
    await evaluate(`(() => {
      const si = Storage.prototype.setItem
      localStorage.setItem = () => {}
      localStorage.removeItem = () => {}
      localStorage.clear = () => {}
      Storage.prototype.clear.call(localStorage)
      const saved = ${JSON.stringify(storedBefore)}
      for (const [k, v] of Object.entries(saved)) si.call(localStorage, k, v)
      return true
    })()`).catch(() => {})
  }
  if (printTargetId) await call('Target.closeTarget', { targetId: printTargetId }).catch(() => {})
  await call('Target.closeTarget', { targetId: editorTarget.targetId }).catch(() => {})
  await rm(workDir, { recursive: true, force: true }).catch(() => {})
  ws.close()
  process.exit(code)
}
let bailing = false
process.on('uncaughtException', async (e) => { if (bailing) return; bailing = true; console.error('\nRESULT: FAILED -- unexpected error'); console.error(e?.stack || String(e)); await finish(1) })
process.on('unhandledRejection', async (e) => { if (bailing) return; bailing = true; console.error('\nRESULT: FAILED -- unexpected error'); console.error(e?.stack || String(e)); await finish(1) })

await call('Page.enable', {}, editorSession)
await call('Runtime.enable', {}, editorSession)
// Waits for the editor of the page now loaded: a reload leaves the old page answering for a moment,
// so the old one is marked and not taken for the new one.
const waitForEditor = async () => {
  for (let i = 0; i < 150; i += 1) {
    if (await evaluate(`!window.__pdocOldPage && !!document.querySelector('.ProseMirror')`).catch(() => false)) break
    await sleep(200)
  }
  await sleep(2000)
}
await waitForEditor()
storedBefore = await evaluate(`(() => {
  const o = {}
  for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }
  return o
})()`)
// The Open dialog reads the test's own server, and any save the editor makes goes there, alone.
await evaluate(`(() => {
  localStorage.removeItem('practicaldocs:server-url-2')
  localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(`${STORAGE}/api/documents/save`)})
  localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
  window.__pdocOldPage = true
  return true
})()`)
await call('Page.reload', {}, editorSession)
await waitForEditor()

// The Open dialog has no button of its own any more; it is reached through the status control.
const statusClicked = await evaluate(`(() => {
    const status = document.querySelector('[data-testid="document-status"]')
    if (!status) return 'NO_STATUS_BUTTON'
    status.click()
    return 'CLICKED'
  })()`)
if (statusClicked !== 'CLICKED') throw new Error(`could not reach the status control: ${statusClicked}`)
await sleep(700)
const openEntry = await evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open Document...')
    if (!btn) return 'NO_OPEN_ENTRY'
    btn.click()
    return 'CLICKED'
  })()`)
if (openEntry !== 'CLICKED') throw new Error(`could not reach Open Document: ${openEntry}`)
await sleep(2000)
const opened = await evaluate(`(() => {
  const modal = [...document.querySelectorAll('.t-dialog')].find(d => d.textContent.includes('Open & Load Document'))
  if (!modal) return 'MODAL_NOT_OPEN'
  const btns = [...modal.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Open Document')
  const labels = btns.map(b => { let n = b; for (let i = 0; i < 6 && n; i++) { const m = (n.textContent || '').match(/File:\\s*(\\S+?)\\.enc/); if (m) return m[1]; n = n.parentElement } return '?' })
  const i = labels.indexOf(${JSON.stringify(DOCUMENT)})
  if (i < 0) return 'DOCUMENT_NOT_ON_SERVER'
  btns[i].click(); return 'OPENED'
})()`)
if (opened !== 'OPENED') { console.error(`FAIL: could not open ${DOCUMENT}: ${opened}`); await finish(1) }
await sleep(1500)
await evaluate(`(() => { const d = [...document.querySelectorAll('.t-dialog')].find(x => x.offsetParent !== null && x.textContent.includes('Replace the current document')); if (d) { const ok = [...d.querySelectorAll('button')].find(b => b.textContent.trim() === 'Open Document'); if (ok) ok.click() } return 1 })()`)

// Wait until the layout has stopped moving: the same breaks and the same number of sheets for six seconds
// running, with the status bar not laying out. A fixed wait raced the layout on a large document: at 7 s
// a thesis was read at whatever stage of opening it had reached, and the stage moved whenever the
// editor became faster or slower.
const layoutNow = () => evaluate(`(() => {
  let el = document.querySelector('.ProseMirror')
  while (el && !el.__vueParentComponent) el = el.parentElement
  let inst = el?.__vueParentComponent
  while (inst) {
    const p = inst.provides || {}
    if (p.editor?.value?.state) {
      const ed = p.editor.value
      const st = ed.extensionStorage?.pagination || ed.storage?.pagination
      const working = !!document.querySelector('.pdoc-layout-timing.working')
      return working ? null : JSON.stringify(st?.solve?.at || null) + '|' + document.querySelectorAll('.pdoc-page-content > .pdoc-page-sheet').length
    }
    inst = inst.parent
  }
  return null
})()`)
let stillFor = 0
let lastLayout = null
for (let i = 0; i < 180 && stillFor < 6; i += 1) {
  await sleep(1000)
  const now = await layoutNow()
  stillFor = now !== null && now === lastLayout ? stillFor + 1 : 0
  lastLayout = now
}
if (stillFor < 6) { console.error('FAIL: the layout did not stand still within 3 minutes'); await finish(1) }

// first line of each on-screen sheet
const screenRead = await evaluate(`(() => {
  const pc = document.querySelector('.pdoc-page-content')
  const pm = document.querySelector('.ProseMirror')
  // The sheets as the engine drew them. A sheet is not always one page height below the one before:
  // a section in landscape is shorter and wider, so a model of equal steps put every line after the
  // first landscape sheet on the wrong sheet.
  const drawnSheets = [...pc.querySelectorAll(':scope > .pdoc-page-sheet')].map((s) => s.getBoundingClientRect())
  const sheetOf = (top) => drawnSheets.findIndex((s) => top >= s.top - 1 && top < s.bottom)
  const origin = pc.getBoundingClientRect().top

  // Text as it is printed: a formula's hidden MathML copy, which carries the TeX source, is not.
  const printed = { acceptNode: (t) => t.parentElement?.closest('.katex-mathml') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT }
  const boxes = []
  const walk = document.createTreeWalker(pm, NodeFilter.SHOW_TEXT, printed)
  let n
  while ((n = walk.nextNode())) {
    if (!n.textContent || !n.textContent.trim()) continue
    const r = document.createRange(); r.selectNodeContents(n)
    for (const c of r.getClientRects()) if (c.height > 0 && c.width > 0) boxes.push({ top: c.top - origin, clientTop: c.top, bottom: c.bottom, left: c.left, node: n })
  }
  boxes.sort((a, b) => a.top - b.top || a.left - b.left)
  const charTop = (node, i) => { const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1); const q = r.getClientRects(); return q.length ? q[0].top : null }
  const textFrom = (node, offset) => {
    let out = node.textContent.slice(offset)
    const w = document.createTreeWalker(pm, NodeFilter.SHOW_TEXT, printed)
    // Text that follows into a table is not taken: the PDF prints its cells side by side, so a caption
    // above a table is compared on its own.
    const inTable = !!node.parentElement?.closest('table')
    let seen = false, cur
    while ((cur = w.nextNode())) {
      if (cur === node) { seen = true; continue }
      if (!seen) continue
      if (!inTable && cur.parentElement?.closest('table')) break
      out += cur.textContent
      if (out.length > 120) break
    }
    return out.replace(/\\s+/g, ' ').trim().slice(0, 100)
  }
  const sheets = []
  const starts = []
  let current = -1
  for (const first of boxes) {
    const idx = sheetOf(first.clientTop)
    if (idx < 0 || idx === current) continue
    current = idx
    // The sheet's first line, begun at its leftmost box: an inline code span or a formula on that line
    // sits a little higher than the words beside it, and the topmost box alone began the line part
    // way through.
    const middle = (x) => (x.clientTop + x.bottom) / 2
    const b = boxes.filter((x) => sheetOf(x.clientTop) === idx && middle(x) >= first.clientTop && middle(x) <= first.bottom)
      .reduce((leftmost, x) => (x.left < leftmost.left ? x : leftmost), first)
    // What the sheet starts with: a table is printed with its cells side by side, and a picture can
    // carry text of its own (a chart's labels) that the PDF has and the page's text does not.
    const top = [...pm.children].find((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && sheetOf(r.top) === idx })
    starts[idx] = !top ? 'text' : (top.matches('table, .tableWrapper') || top.querySelector(':scope > table')) ? 'table' : (top.matches('figure, img, [data-type="image"]') || top.querySelector(':scope > img, :scope > figure')) ? 'picture' : 'text'
    let lo = 0, hi = b.node.length - 1, ans = 0
    while (lo <= hi) { const mid = (lo + hi) >> 1; const t = charTop(b.node, mid)
      if (t === null) { lo = mid + 1; continue }
      if (t >= b.clientTop - 0.5) { ans = mid; hi = mid - 1 } else lo = mid + 1 }
    sheets[idx] = textFrom(b.node, ans)
  }
  // The page number drawn on each sheet, so the PDF side can tell it from the sheet's first line.
  const drawn = [...pc.querySelectorAll(':scope > .pdoc-page-sheet')].map((s) => s.getBoundingClientRect())
  const folios = []
  for (const f of pc.querySelectorAll(':scope > .pdoc-page-number')) {
    const r = f.getBoundingClientRect()
    const at = drawn.findIndex((s) => r.top >= s.top - 1 && r.bottom <= s.bottom + 1)
    if (at >= 0) folios[at] = f.textContent.trim()
  }
  return { sheets: sheets.map((x) => x || ''), starts: drawn.map((_, i) => starts[i] || 'text'), folios: drawn.map((_, i) => folios[i] || '') }
})()`)
const screen = screenRead.sheets

// the export document, rendered exactly the way the application builds it
const srcdoc = await evaluate(`(async () => {
  let el = document.querySelector('.ProseMirror')
  while (el && !el.__vueParentComponent) el = el.parentElement
  let inst = el.__vueParentComponent, provides = null
  while (inst) { const p = inst.provides || {}; if (p.editor?.value?.state) { provides = p; break } inst = inst.parent }
  if (!provides || !provides.exportFile) return ''
  provides.exportFile.value.pdf = true
  await new Promise(r => setTimeout(r, 2500))
  const iframe = document.querySelector('.pdoc-print-iframe')
  const code = iframe ? iframe.getAttribute('srcdoc') || '' : ''
  const dialog = [...document.querySelectorAll('.t-dialog')].find(d => d.offsetParent !== null)
  if (dialog) { const cancel = [...dialog.querySelectorAll('button')].find(b => /cancel|batal/i.test(b.textContent)); if (cancel) cancel.click() }
  provides.exportFile.value.pdf = false
  await new Promise(r => setTimeout(r, 400))
  return code
})()`)
if (!srcdoc) { console.error('FAIL: could not capture the export document'); await finish(1) }

const printTarget = await call('Target.createTarget', { url: 'about:blank' })
printTargetId = printTarget.targetId
const printSession = (await call('Target.attachToTarget', { targetId: printTargetId, flatten: true })).sessionId
await call('Page.enable', {}, printSession)
const frameId = (await call('Page.getFrameTree', {}, printSession)).frameTree.frame.id
await call('Page.setDocumentContent', { frameId, html: srcdoc }, printSession)
await sleep(3000)
const pdf = await call('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 }, printSession)
const pdfPath = path.join(workDir, 'export.pdf')
await writeFile(pdfPath, Buffer.from(pdf.data, 'base64'))

const pageCount = Number(execFileSync('pdfinfo', [pdfPath]).toString().match(/Pages:\s+(\d+)/)[1])
const pdfPageStarts = []
for (let p = 1; p <= pageCount; p += 1) {
  // The page's own number is printed on it too, at the top of a page that numbers itself there; it is
  // the folio, not the page's first line. A line that is exactly the number drawn on that sheet on
  // screen is left out.
  const folio = normalise(screenRead.folios[p - 1] || '')
  const lines = execFileSync('pdftotext', ['-f', String(p), '-l', String(p), '-layout', pdfPath, '-'])
    .toString().split('\n').map((l) => l.trim()).filter(Boolean)
    .filter((l) => !folio || normalise(l) !== folio)
  // Join lines until there is enough text to compare: a page can open with a very short line.
  let joined = ''
  for (const line of lines) { joined += line + ' '; if (normalise(joined).length >= 60) break }
  pdfPageStarts.push({ first: lines[0] || '', compare: joined.trim(), lines })
}

const failures = []
const check = (label, ok, detail) => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` -- ${detail}` : ''}`)
  if (!ok) failures.push(label)
}

console.log(`\nDocument under test: ${DOCUMENT}`)
console.log(`  on-screen sheets: ${screen.length}, exported PDF pages: ${pageCount}\n`)
check('the sheet count matches the exported page count', screen.length === pageCount, `${screen.length} sheets vs ${pageCount} pages`)

for (let i = 0; i < Math.max(screen.length, pageCount); i += 1) {
  const onScreen = normalise(screen[i] || '')
  const inPdf = normalise(pdfPageStarts[i]?.compare || '')
  const width = Math.min(onScreen.length, inPdf.length, 45)
  let ok = width >= 10 && onScreen.slice(0, width) === inPdf.slice(0, width)
  const kind = screenRead.starts[i]
  if (!ok && kind === 'table') {
    // Cells side by side in the PDF, one after another on screen: the PDF's first line is the start
    // of the screen's.
    const firstLine = normalise(pdfPageStarts[i]?.first || '')
    ok = firstLine.length >= 6 && onScreen.startsWith(firstLine.slice(0, 45))
  }
  if (!ok && kind === 'picture') {
    // A picture first: its own text (a chart's labels and legend) may come before the page's first line
    // in the PDF. The screen's first line has to begin one of the PDF page's lines, and every line before
    // that one has to be short, as a label or a legend is (45 letters and digits at most): a full line
    // of body text, 60 to 100, there means the page really starts earlier.
    const want = onScreen.slice(0, 30)
    const lines = pdfPageStarts[i]?.lines || []
    const at = lines.findIndex((l) => {
      const line = normalise(l)
      return line.length >= 8 && (want.startsWith(line.slice(0, 30)) || line.startsWith(want))
    })
    ok = want.length >= 10 && at >= 0 && lines.slice(0, at).every((l) => normalise(l).length <= 45)
  }
  check(`page ${i + 1} starts at the same line on screen and in the PDF`, ok)
  if (!ok) {
    console.log(`          screen (${screenRead.starts[i]}): ${(screen[i] || '(missing)').slice(0, 72)}`)
    console.log(`          pdf   : ${(pdfPageStarts[i]?.first || '(missing)').slice(0, 72)}`)
    if (screenRead.starts[i] !== 'text') console.log(`          pdf lines: ${(pdfPageStarts[i]?.lines || []).slice(0, 40).map((l) => l.replace(/\\s+/g, ' ').slice(0, 50)).join(' | ')}`)
  }
}

if (failures.length) {
  console.log(`\nRESULT: FAILED -- ${failures.length} check(s) failed:`)
  failures.forEach((f) => console.log(`  - ${f}`))
  await finish(1)
}
console.log('\nRESULT: PASSED -- every on-screen sheet begins where the exported PDF page begins.')
await finish(0)
