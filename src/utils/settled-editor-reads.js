import { CommandManager, getAttributes, isActive } from '@tiptap/core'
import { computed, getCurrentInstance, shallowRef } from 'vue'

/**
 * The toolbar redraws a button only when what the button shows has changed, and at once.
 *
 * `@tiptap/vue-3` makes `editor.state` reactive: two frames after every transaction, every component
 * that read it while rendering renders again. Every toolbar button reads it, through
 * `editor.isActive(...)`, `editor.getAttributes(...)` and `editor.can()...`, so every character typed
 * redrew the whole toolbar - measured on the writer's thesis, about 125 components per transaction,
 * each re-render translating its labels again: 870 ms after one character with the CPU slowed four
 * times, and 3.9 s after ten typed quickly. A character typed into a sentence changes none of those
 * answers.
 *
 * So a read made while a component renders goes through a computed of the same question, over the
 * view's state. Every transaction makes those computeds stale - at once, when the transaction has
 * been applied, not two frames later - and Vue redraws a component only if one of its answers is
 * different. Bold lights up in the same task as the click that put the caret in bold text, before the
 * next frame is painted; it used to wait two frames, and then for the whole toolbar to be redrawn.
 *
 * Reads made anywhere else - a command, a click handler, a watcher, a computed first read outside a
 * render - go to Tiptap unchanged, and subscribe to the reactive state exactly as before. So does a
 * question whose arguments cannot be told apart reliably (a function, an object that is not plain
 * data).
 */

const UNDEFINED = '\u0000undefined'

// A stable key for a question, or null when the arguments are not plain data.
const keyOf = (question) => {
  try {
    return JSON.stringify(question, (key, value) => {
      if (value === undefined) return UNDEFINED
      if (typeof value === 'function' || typeof value === 'symbol') {
        throw new TypeError('not plain data')
      }
      if (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) !== Object.prototype
      ) {
        throw new TypeError('not plain data')
      }
      return value
    })
  } catch {
    return null
  }
}

const shallowEqual = (a, b) => {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => Object.is(a[key], b[key]))
}

// A `can()` chain, replayed on a command manager of the given state.
const replay = (start, path) =>
  path.reduce((target, [name, args]) => target[name](...args), start)

export const settleEditorReads = (editor) => {
  if (!editor || editor.__settledReads) return
  editor.__settledReads = true

  // Moved on by every transaction, after the view holds the new state.
  const moved = shallowRef(0)
  editor.on('transaction', () => {
    moved.value += 1
  })

  const entries = new Map()
  const entryFor = (key, evaluate, equal) => {
    let entry = entries.get(key)
    if (entry) return entry
    entry = computed((previous) => {
      void moved.value
      const next = evaluate(editor.view.state)
      return previous !== undefined && equal(previous, next) ? previous : next
    })
    entries.set(key, entry)
    return entry
  }

  // Only ever called while a component renders, with a key; anything else goes to Tiptap itself.
  const read = (key, evaluate, equal = Object.is) =>
    entryFor(key, evaluate, equal).value

  const tiptapIsActive = editor.isActive.bind(editor)
  editor.isActive = (nameOrAttributes, attributesOrUndefined) => {
    const name = typeof nameOrAttributes === 'string' ? nameOrAttributes : null
    const attributes =
      typeof nameOrAttributes === 'string'
        ? attributesOrUndefined
        : nameOrAttributes
    const key = getCurrentInstance()
      ? keyOf(['isActive', name, attributes ?? null])
      : null
    if (key === null)
      return tiptapIsActive(nameOrAttributes, attributesOrUndefined)
    return read(key, (state) => isActive(state, name, attributes ?? {}))
  }

  const tiptapGetAttributes = editor.getAttributes.bind(editor)
  editor.getAttributes = (nameOrType) => {
    const key =
      getCurrentInstance() && typeof nameOrType === 'string'
        ? keyOf(['getAttributes', nameOrType])
        : null
    if (key === null) return tiptapGetAttributes(nameOrType)
    return read(key, (state) => getAttributes(state, nameOrType), shallowEqual)
  }

  // `can()` and `can().chain()...run()` are recorded call by call and answered at the end of the
  // chain, on a command manager that reads the given state instead of the reactive one. One manager,
  // made once: a new one collects the commands of every extension again, and doing that for every
  // question was 90 ms of every click in the thesis with the CPU slowed four times.
  const tiptapCan = editor.can.bind(editor)
  const manager = new CommandManager({ editor, state: editor.view.state })
  const canOn = (state, path) => {
    const before = manager.customState
    manager.customState = state
    try {
      return replay(manager.can(), path)
    } finally {
      manager.customState = before
    }
  }
  const answer = (path) => {
    const key = keyOf(['can', path])
    if (key === null) return replay(tiptapCan(), path)
    return read(key, (state) => canOn(state, path))
  }
  // Each call of a chain is recorded on its own copy of the path, so a chain kept and continued
  // twice records two chains.
  const chainRecorder = (path) =>
    new Proxy(
      {},
      {
        get(target, name) {
          if (typeof name !== 'string' || name === 'then') return undefined
          return (...args) => {
            const next = [...path, [name, args]]
            return name === 'run' ? answer(next) : chainRecorder(next)
          }
        },
      },
    )
  editor.can = () => {
    if (!getCurrentInstance()) return tiptapCan()
    return new Proxy(
      {},
      {
        get(target, name) {
          if (typeof name !== 'string' || name === 'then') return undefined
          return (...args) =>
            name === 'chain'
              ? chainRecorder([[name, args]])
              : answer([[name, args]])
        },
      },
    )
  }
}
