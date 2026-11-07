/**
 * Render Markdown turns the block under the caret, or the whole document, into formatted content,
 * and one undo brings the source back.
 *
 * Endpoints come from EDITOR_URL and CDP_URL; per adr/0006 there is no fallback. It used to fall back
 * to a built-in debugging address and, when nothing answered there, start a Chrome of its own on it.
 * It saves no document, but the editor's autosave would save the one it builds to whatever Server API
 * URL the browser holds; that is pointed at an address under `.invalid`, which never resolves, and
 * everything in localStorage is put back at the end.
 */
import assert from 'node:assert/strict'

import WebSocket from 'ws'

const required = (name) => {
  const value = process.env[name]
  if (!value) {
    console.error(`FAIL: ${name} is not set. Runtime endpoints are per-session configuration (adr/0006).`)
    process.exit(1)
  }
  return value
}
const cdpUrl = required('CDP_URL').replace(/\/$/, '')
const editorUrl = required('EDITOR_URL')
const NOWHERE = 'http://render-markdown.invalid/api/documents/save'

const sleep = (duration) =>
  new Promise((resolve) => setTimeout(resolve, duration))

const versionResponse = await fetch(`${cdpUrl}/json/version`).catch(() => null)
if (!versionResponse?.ok) {
  console.error(`FAIL: no CDP endpoint at ${cdpUrl}.`)
  process.exit(1)
}
const { webSocketDebuggerUrl } = await versionResponse.json()
if (!webSocketDebuggerUrl) {
  throw new Error(
    `CDP endpoint ${cdpUrl} did not return a browser WebSocket URL.`,
  )
}

const browser = new WebSocket(webSocketDebuggerUrl)
const pending = new Map()
let nextId = 0

const opened = new Promise((resolve, reject) => {
  browser.once('open', resolve)
  browser.once('error', reject)
})

browser.on('message', (data) => {
  const message = JSON.parse(String(data))
  if (!message.id || !pending.has(message.id)) {
    return
  }

  const { resolve, reject } = pending.get(message.id)
  pending.delete(message.id)
  if (message.error) {
    reject(new Error(message.error.message))
    return
  }
  resolve(message.result)
})

browser.on('close', () => {
  for (const { reject } of pending.values()) {
    reject(new Error('The CDP browser connection closed unexpectedly.'))
  }
  pending.clear()
})

const call = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    nextId += 1
    pending.set(nextId, { resolve, reject })
    browser.send(
      JSON.stringify({
        id: nextId,
        method,
        params,
        ...(sessionId ? { sessionId } : {}),
      }),
    )
  })

await opened

let targetId
let isNewTargetCreated = false
// Puts localStorage back as it was found; set once it has been read.
let restoreStorage = null

try {
  ;({ targetId } = await call('Target.createTarget', { url: editorUrl }))

  const { sessionId } = await call('Target.attachToTarget', {
    targetId,
    flatten: true,
  })

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await call(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      sessionId,
    )
    if (exceptionDetails) {
      throw new Error(exceptionDetails.text)
    }
    return result.value
  }

  const waitForEditor = async () => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const ready = await evaluate(
        "!window.__pdocOldPage && !!document.querySelector('.ProseMirror')",
      ).catch(() => false)
      if (ready) {
        return true
      }
      await sleep(100)
    }
    return false
  }
  let editorReady = await waitForEditor()
  if (editorReady) {
    // The whole of localStorage, read before anything is changed and put back at the end, frozen
    // first so the dying page cannot write over the restore. Then saves are pointed nowhere, alone.
    const storedBefore = await evaluate(`(() => {
      const o = {}
      for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); o[k] = localStorage.getItem(k) }
      return o
    })()`)
    restoreStorage = () => evaluate(`(() => {
      const si = Storage.prototype.setItem
      localStorage.setItem = () => {}
      localStorage.removeItem = () => {}
      localStorage.clear = () => {}
      Storage.prototype.clear.call(localStorage)
      for (const [k, v] of Object.entries(${JSON.stringify(storedBefore)})) si.call(localStorage, k, v)
      return true
    })()`)
    await evaluate(`(() => {
      localStorage.removeItem('practicaldocs:server-url-2')
      localStorage.setItem('practicaldocs:server-url', ${JSON.stringify(NOWHERE)})
      localStorage.setItem('practicaldocs:save-target', 'practicaldocs-server')
      window.__pdocOldPage = true
      return true
    })()`)
    await call('Page.reload', {}, sessionId)
    editorReady = await waitForEditor()
  }
  if (!editorReady) {
    const pageState = await evaluate(`({
      url: location.href,
      title: document.title,
      body: document.body?.innerText.slice(0, 500),
    })`)
    throw new Error(
      `The editor did not load at ${editorUrl}: ${JSON.stringify(pageState)}`,
    )
  }

  const dispatchShortcut = async (key, code, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) {
      await call(
        'Input.dispatchKeyEvent',
        {
          type,
          key,
          code,
          modifiers: 2,
          windowsVirtualKeyCode,
        },
        sessionId,
      )
    }
  }

  const setRawMarkdown = async (value) => {
    const source = JSON.stringify(value)
    await evaluate("document.querySelector('.ProseMirror').focus()")
    await dispatchShortcut('a', 'KeyA', 65)
    await evaluate(`(() => {
      const editor = document.querySelector('.ProseMirror')
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', ${source})
      editor.dispatchEvent(new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData,
      }))
    })()`)

    // Keep fixture setup and menu execution in separate history groups.
    await sleep(700)
  }

  const clickRenderMenu = async () => {
    const clicked = await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find(
        (item) => item.textContent.trim() === 'Render Markdown',
      )
      button?.click()
      return !!button
    })()`)
    assert.equal(
      clicked,
      true,
      'The Render Markdown toolbar button was not found.',
    )
    await sleep(100)
  }

  const clickVisibleText = async (text) => {
    const clicked = await evaluate(`(() => {
      const element = [...document.querySelectorAll('body *')]
        .filter((item) =>
          item.textContent.trim() === ${JSON.stringify(text)} &&
          item.getClientRects().length > 0
        )
        .sort((left, right) => left.childElementCount - right.childElementCount)[0]
      const clickable = element?.closest(
        'button, li, [role="menuitem"], .t-dropdown__item',
      ) || element
      clickable?.click()
      return !!clickable
    })()`)
    assert.equal(clicked, true, `The visible "${text}" control was not found.`)
    await sleep(150)
  }

  await setRawMarkdown('# Current block\n\nUntouched block')
  const pasted = await evaluate(
    "document.querySelector('.ProseMirror').innerHTML",
  )
  assert.match(
    pasted,
    /# Current block/,
    'The fixture was not pasted as raw text.',
  )

  await evaluate(`(() => {
    const block = document.querySelector('.ProseMirror p')
    const selection = window.getSelection()
    const range = document.createRange()
    range.setStart(block.firstChild, 2)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
    block.closest('.ProseMirror').focus()
  })()`)
  await clickRenderMenu()
  await clickVisibleText('Current Block')

  const currentBlock = await evaluate(`(() => {
    const editor = document.querySelector('.ProseMirror')
    const h1 = editor.querySelector('h1')
    const clone = h1?.cloneNode(true)
    clone?.querySelectorAll('.pdoc-heading-number').forEach((n) => n.remove())
    return {
      heading: clone?.textContent?.trim() || '',
      text: editor.innerText,
    }
  })()`)
  assert.equal(currentBlock.heading, 'Current block')
  assert.match(currentBlock.text, /Untouched block/)

  await dispatchShortcut('z', 'KeyZ', 90)
  await sleep(100)
  const undo = await evaluate(
    "document.querySelector('.ProseMirror').innerText",
  )
  assert.match(undo, /# Current block/, 'Current Block render was not undone.')

  await setRawMarkdown('# First heading\n\n## Second heading')
  await clickRenderMenu()
  await clickVisibleText('Entire Document')
  await clickVisibleText('Render')

  const entireDocument = await evaluate(`(() => {
    const editor = document.querySelector('.ProseMirror')
    const getCleanText = (sel) => {
      const el = editor.querySelector(sel)
      if (!el) return ''
      const clone = el.cloneNode(true)
      clone.querySelectorAll('.pdoc-heading-number').forEach((n) => n.remove())
      return clone.textContent.trim()
    }
    return {
      h1: getCleanText('h1'),
      h2: getCleanText('h2'),
    }
  })()`)
  assert.deepEqual(entireDocument, {
    h1: 'First heading',
    h2: 'Second heading',
  })

  console.log(
    JSON.stringify({
      currentBlock,
      undo,
      entireDocument,
    }),
  )
} finally {
  // Close the tab, not just the connection. `browser.close()` alone drops the WebSocket and leaves
  // the page running, so every run leaves one more editor behind - and a dozen of those is enough
  // load that a newly opened editor stops mounting at all.
  if (restoreStorage) {
    await restoreStorage().catch(() => {})
  }
  if (targetId) {
    await call('Target.closeTarget', { targetId }).catch(() => {})
  }
  browser.close()
}
