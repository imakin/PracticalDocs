/**
 * At 80, 90, 110, 120 and 130 per cent zoom, and at the zoom the auto-width button picks, a document
 * pages exactly as at 100 per cent: the same page breaks, the same sheets, and no line outside its sheet's
 * column.
 *
 * Print is the referee, and at 100 per cent the screen pages as print does (`pagination-pdf-parity`).
 * The zoom scales the canvas and nothing else, so it must not move a break. It did: at 80 and 90 per
 * cent the layout took every line to be taller than it is and broke a line or two early, and at 110 it
 * gave up part way, leaving the rest of the document running through the margins (perf-layout 28, the
 * line height measured outside the zoom; 29, a shift between blocks started below the block's first
 * line).
 *
 * Each zoom is reached from a page reloaded and the document opened at 100 per cent: the layout a solve
 * settles on depends on the breaks it starts from (`zoom-route`), so one zoom after another would not
 * say what each zoom does. At 120 and 130 per cent a line was taken to overflow its column within a
 * screen pixel that print fits (perf-layout 30, the decision's tolerance in screen pixels).
 *
 * Driven by the mouse: Open Document... and the document's row, the status bar's zoom-out and zoom-in
 * buttons, its auto-width button and its zoom level, which puts the zoom back to 100. The window is
 * resized once, to 1366x768, as a person resizes it, for a second auto width. The breaks, the sheets
 * and the solve are read from the pagination engine's storage, and every text line is measured against
 * the sheet guides as drawn.
 *
 * The document is the one named by PAGINATION_DOC, on the test's own storage server (as for
 * `pagination-pdf-parity`); the thesis copy shows every fault above. Nothing is saved.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOCUMENT = required('PAGINATION_DOC')
const WIDE = { width: 1600, height: 1000 }
const NARROW = { width: 1366, height: 768 }

const t = await openEditor({ name: 'zoom-pages-like-100', serverUrl: `${STORAGE}/api/documents/save`, ...WIDE })
const { evaluate, click, check, call, sessionId } = t

// ---------------------------------------------------------------------------------------------
// Controls, found by the words or icons on them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const STATUS = `document.querySelector('[data-testid="document-status"]')`
const rowButton = (name) => `(() => {
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && [...el.querySelectorAll('code')].some((c) => c.textContent.trim() === ${JSON.stringify(`${DOCUMENT}.enc`)}))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`
const REPLACE = `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes('Replace the current document?'))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === 'Open Document')
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
const BAR = `document.querySelector('.pdoc-zoom-level-bar')`
const iconButton = (name) => `[...(${BAR})?.querySelectorAll('button') || []].find((b) => [...b.querySelectorAll('use')].some((u) => (u.getAttribute('href') || u.getAttribute('xlink:href') || '').endsWith(${JSON.stringify(`-${name}`)})))`
const ZOOM_OUT = iconButton('minus')
const ZOOM_IN = iconButton('plus')
const AUTO = `document.querySelector('.pdoc-zoom-level-bar .pdoc-auto-width-button')`
const LEVEL = `[...(${BAR})?.querySelectorAll('button') || []].find((b) => /^\\d+%$/.test(b.textContent.trim()))`

const until = async (expression, { tries = 40, every = 250 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const level = () => evaluate(`Number(((${LEVEL})?.textContent || '').trim().replace('%', ''))`)
const autoOn = () => evaluate(`!!(${AUTO})?.classList.contains('active')`)

// The layout after a change, once it stands: a solve newer than `before`, then three seconds without
// another. The engine waits before it solves and solves again to confirm (adr 0027).
const SOLVE = `JSON.stringify(window.__ed?.storage?.pagination?.solve ?? null)`
const settle = async (before, { limit = 90 } = {}) => {
  let last = await evaluate(SOLVE)
  let moved = last !== before
  let still = 0
  for (let i = 0; i < limit && !(moved && still >= 3); i += 1) {
    await sleep(1000)
    const now = await evaluate(SOLVE)
    if (now !== before) moved = true
    still = now === last ? still + 1 : 0
    last = now
  }
  return moved && still >= 3
}
// The page as the engine laid it out: its breaks, its sheets, how its last solve ended, and every
// text line not inside the column of the sheet it is drawn on.
const READ = `(() => {
  const st = window.__ed.storage.pagination
  const columns = [...document.querySelectorAll('.pdoc-page-content > .pdoc-page-sheet')].map((sheet) => {
    const box = sheet.getBoundingClientRect()
    const top = sheet.querySelector('.pdoc-page-sheet-guide.top')?.getBoundingClientRect()
    const bottom = sheet.querySelector('.pdoc-page-sheet-guide.bottom')?.getBoundingClientRect()
    return { top: box.top, bottom: box.bottom, colTop: top ? top.top : box.top, colBottom: bottom ? bottom.top : box.bottom }
  })
  let outside = 0
  const first = []
  const walk = document.createTreeWalker(document.querySelector('.ProseMirror'), NodeFilter.SHOW_TEXT, null)
  const range = document.createRange()
  let node
  while ((node = walk.nextNode())) {
    if (!node.textContent.trim() || node.parentElement.closest('.pdoc-page-number, .katex-mathml')) continue
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      if (r.height <= 0) continue
      const i = columns.findIndex((c) => r.top >= c.top - 1 && r.top < c.bottom)
      const c = columns[i]
      if (!c || r.top < c.colTop - 1 || r.bottom > c.colBottom + 1) {
        outside += 1
        if (first.length < 3) first.push({ sheet: i + 1, text: node.textContent.trim().slice(0, 24) })
      }
    }
  }
  return { at: st.solve?.at || [], stopped: st.solve?.stopped || null, sheets: st.sheets.length, outside, first }
})()`
const read = () => evaluate(READ)
const movedBetween = (a, b) => a.filter((pos, i) => pos !== b[i]).length + Math.abs(a.length - b.length)

// ---------------------------------------------------------------------------------------------
// The document opened on a reloaded page at 100 per cent.
// ---------------------------------------------------------------------------------------------
const press = async (label, expression) => {
  const before = await evaluate(SOLVE)
  await click(label, expression)
  return before
}
const backTo100 = async () => {
  if ((await level()) !== 100 || (await autoOn())) {
    const before = await press('the zoom level, which puts it back to 100', LEVEL)
    await settle(before, { limit: 20 })
  }
}
const openFresh = async () => {
  await t.reload()
  await until(`(${LEVEL})?.offsetParent`, { tries: 60 })
  await backTo100()
  await click('the save status button', STATUS)
  await until(button('Open Document...'))
  await sleep(300)
  await click('Open Document...', button('Open Document...'))
  if (!(await until(rowButton(DOCUMENT), { tries: 60 }))) throw new Error(`${DOCUMENT} is not on the test's server`)
  await click(`the row of ${DOCUMENT}`, rowButton(DOCUMENT))
  await sleep(900)
  if (await until(REPLACE, { tries: 8 })) await click('the confirmation', REPLACE)
  await until(`(document.querySelector('.ProseMirror')?.textContent || '').trim().length > 20`, { tries: 240 })
  await sleep(1500)
  await t.waitForLayout({ still: 4, limit: 240 })
}
const zoomTo = async (target) => {
  let settled = false
  for (let i = 0; i < 20; i += 1) {
    const now = await level()
    if (now === target) break
    const before = await press(now > target ? 'zoom out' : 'zoom in', now > target ? ZOOM_OUT : ZOOM_IN)
    await sleep(300)
    if ((await level()) === target) settled = await settle(before)
  }
  return settled
}
const resize = async ({ width, height }) => {
  await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId)
  await sleep(1500)
}
t.atExit(() => resize(WIDE).catch(() => {}))

console.log(`\n100 per cent, ${DOCUMENT} opened on a reloaded page`)
await openFresh()
const reference = await read()
check('the document is paginated', reference.at.length > 0 && reference.stopped === 'settled', JSON.stringify({ breaks: reference.at.length, sheets: reference.sheets, stopped: reference.stopped }))
check('no line outside its column at 100 per cent', reference.outside === 0, JSON.stringify(reference.first))

const ZOOMS = [
  { label: '80 per cent', go: () => zoomTo(80), want: 80 },
  { label: '90 per cent', go: () => zoomTo(90), want: 90 },
  { label: '110 per cent', go: () => zoomTo(110), want: 110 },
  { label: '120 per cent', go: () => zoomTo(120), want: 120 },
  { label: '130 per cent', go: () => zoomTo(130), want: 130 },
  { label: 'auto width in a 1600x1000 window', go: async () => settle(await press('auto width', AUTO)) },
  { label: 'auto width in a 1366x768 window', size: NARROW, go: async () => settle(await press('auto width', AUTO)) },
]
for (const zoom of ZOOMS) {
  console.log(`\n${zoom.label}, from 100 per cent on a reloaded page`)
  await resize(WIDE)
  await openFresh()
  const fresh = await read()
  check('opened at 100 per cent, it pages as the first opening did', movedBetween(fresh.at, reference.at) === 0 && fresh.sheets === reference.sheets,
    `${movedBetween(fresh.at, reference.at)} breaks differ, ${fresh.sheets} sheets`)
  if (zoom.size) await resize(zoom.size)
  const settled = await zoom.go()
  const at = await level()
  check(`the zoom is ${zoom.want ? `${zoom.want} per cent` : 'auto width'}`, zoom.want ? at === zoom.want : (await autoOn()) && at !== 100, `${at} per cent`)
  const page = await read()
  check('the layout stood still', settled)
  check('the solve did not give up', page.stopped === 'settled', String(page.stopped))
  check('the same page breaks as at 100 per cent', movedBetween(page.at, reference.at) === 0,
    `${movedBetween(page.at, reference.at)} of ${reference.at.length} breaks moved, at ${at} per cent`)
  check('the same sheets', page.sheets === reference.sheets, `${page.sheets} sheets against ${reference.sheets}`)
  check('no line outside its column', page.outside === 0, `${page.outside} lines; ${JSON.stringify(page.first)}`)
  await backTo100()
}
await resize(WIDE)

await t.done(`at 80, 90, 110, 120, 130 per cent and auto width ${DOCUMENT} pages as at 100.`)
