/**
 * The pages a document is laid out in do not depend on the way the zoom got where it is: at 100 per
 * cent after a trip to 120 per cent and back, and after opening the same document again, the page
 * breaks are those of the document opened fresh at 100 per cent.
 *
 * They are not, today. A solve starts from the breaks it already has, and from some of them it settles
 * on another layout that is also consistent: on the thesis copy, 120 per cent and back to 100 leaves 62
 * breaks moved and a sheet more than a fresh 100 per cent - which is the layout print agrees with
 * (`pagination-pdf-parity`) - and Open Document... of the same document keeps them; only a reload
 * brings the first layout back. Found while checking perf-layout 28 and 29, on 27 alone as with them.
 * This test is that fault's gate: red until it is fixed.
 *
 * Opening a document while the page is already zoomed is another way there: opened at 110 per cent the
 * thesis copy came out on 81 sheets instead of 96, with 990 lines outside their columns - the solve
 * gave up, as it did at 110 before perf-layout 28 and 29 - where 110 reached from 100 pages as 100.
 * Checked at 110. Recorded, not checked: whether the document opened at 120 per cent pages as 120
 * reached from 100 does.
 *
 * Driven by the mouse: Open Document... and the document's row, the status bar's zoom-in and zoom-out
 * buttons and its zoom level. The breaks, the sheets and the solve are read from the pagination
 * engine's storage.
 *
 * The document is the one named by PAGINATION_DOC, on the test's own storage server (as for
 * `pagination-pdf-parity`); the thesis copy shows the fault. Nothing is saved.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOCUMENT = required('PAGINATION_DOC')
const WIDE = { width: 1600, height: 1000 }

const t = await openEditor({ name: 'zoom-route', serverUrl: `${STORAGE}/api/documents/save`, ...WIDE })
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

// Opening while the page is at another zoom: the page is reloaded, zoomed, and the document opened.
const openAt = async (target) => {
  await t.reload()
  await until(`(${LEVEL})?.offsetParent`, { tries: 60 })
  await backTo100()
  await zoomTo(target)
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
const ROUTE = Number(process.env.ZOOM_ROUTE_VIA || 120)

console.log(`\n${DOCUMENT} opened on a reloaded page at 100 per cent`)
await openFresh()
const fresh = await read()
check('the document is paginated', fresh.at.length > 0 && fresh.stopped === 'settled', JSON.stringify({ breaks: fresh.at.length, sheets: fresh.sheets, stopped: fresh.stopped }))

console.log(`\nTo ${ROUTE} per cent and back to 100, by the zoom buttons`)
check(`the zoom reaches ${ROUTE} per cent`, (await zoomTo(ROUTE)) && (await level()) === ROUTE, `${await level()} per cent`)
const via = await read()
console.log(`  at ${ROUTE} per cent: ${movedBetween(via.at, fresh.at)} breaks differ from 100, ${via.sheets} sheets, ${via.outside} lines outside`)
check('back at 100 per cent', (await zoomTo(100)) && (await level()) === 100, `${await level()} per cent`)
const back = await read()
check('the same page breaks as the fresh 100 per cent', movedBetween(back.at, fresh.at) === 0,
  `${movedBetween(back.at, fresh.at)} of ${fresh.at.length} breaks moved`)
check('the same sheets', back.sheets === fresh.sheets, `${back.sheets} sheets against ${fresh.sheets}`)

console.log('\nOpen Document... of the same document, at 100 per cent')
const beforeOpen = await evaluate(SOLVE)
await click('the save status button', STATUS)
await until(button('Open Document...'))
await sleep(300)
await click('Open Document...', button('Open Document...'))
await until(rowButton(DOCUMENT), { tries: 60 })
await click(`the row of ${DOCUMENT}`, rowButton(DOCUMENT))
await sleep(900)
if (await until(REPLACE, { tries: 8 })) await click('the confirmation', REPLACE)
await settle(beforeOpen, { limit: 120 })
await t.waitForLayout({ still: 4, limit: 240 })
const reopened = await read()
check('opened again, the same page breaks as the fresh 100 per cent', movedBetween(reopened.at, fresh.at) === 0,
  `${movedBetween(reopened.at, fresh.at)} of ${fresh.at.length} breaks moved`)
check('and the same sheets', reopened.sheets === fresh.sheets, `${reopened.sheets} sheets against ${fresh.sheets}`)

console.log('\nOpened with the page already at 110 per cent')
await openAt(110)
const at110 = await read()
check('opened at 110 per cent, the solve did not give up', at110.stopped === 'settled', String(at110.stopped))
check('the same page breaks as the fresh 100 per cent', movedBetween(at110.at, fresh.at) === 0,
  `${movedBetween(at110.at, fresh.at)} of ${fresh.at.length} breaks moved`)
check('the same sheets', at110.sheets === fresh.sheets, `${at110.sheets} sheets against ${fresh.sheets}`)
check('no line outside its column', at110.outside === 0, `${at110.outside} lines; ${JSON.stringify(at110.first)}`)
await backTo100()

console.log(`\nRecorded: ${DOCUMENT} opened with the page already at ${ROUTE} per cent`)
await openAt(ROUTE)
const openedAt = await read()
const differs = movedBetween(openedAt.at, via.at)
console.log(`  opened at ${ROUTE}: ${differs === 0 ? 'the same breaks as' : `${differs} breaks differ from`} ${ROUTE} reached from 100 (${openedAt.sheets} sheets against ${via.sheets}); ${movedBetween(openedAt.at, fresh.at)} differ from the fresh 100; ${openedAt.outside} lines outside a column`)
await backTo100()

await t.done(`the page breaks do not depend on the way there: ${ROUTE} and back, opening again, and opening at 110 give the fresh layout.`)
