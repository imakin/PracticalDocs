import { CommandManager, getAttributes, isActive } from '@tiptap/core'
import { computed, getCurrentInstance, shallowRef } from 'vue'

import { paginationPluginKey } from '@/extensions/pagination'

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

/**
 * An object of every command, as Tiptap builds one, but each command's function made only when it is
 * first asked for: `wrap(command)` is what Tiptap would have stored under its name, and `extra` what
 * it spreads in after them (`chain`, `run`). Keys, `in` and spreading answer as for Tiptap's object.
 */
const lazyCommands = (rawCommands, wrap, extra = {}) => {
  const made = new Map()
  const value = (name) => {
    if (Object.hasOwn(extra, name)) return extra[name]
    if (!Object.hasOwn(rawCommands, name)) return undefined
    if (!made.has(name)) made.set(name, wrap(rawCommands[name]))
    return made.get(name)
  }
  const has = (name) =>
    typeof name === 'string' &&
    (Object.hasOwn(extra, name) || Object.hasOwn(rawCommands, name))
  // Anything that is not a command - `toString`, a symbol - is answered by a plain object, as it is
  // for Tiptap's.
  return new Proxy(
    {},
    {
      get: (target, name) => (has(name) ? value(name) : Reflect.get(target, name)),
      has: (target, name) => has(name) || Reflect.has(target, name),
      ownKeys: () => [
        ...new Set([...Object.keys(rawCommands), ...Object.keys(extra)]),
      ],
      getOwnPropertyDescriptor: (target, name) =>
        has(name)
          ? { value: value(name), writable: true, enumerable: true, configurable: true }
          : undefined,
    },
  )
}

/**
 * Tiptap's command manager, answering `can()` with the same code, without building every command
 * of the editor for every question.
 *
 * Tiptap's `can()` makes an object holding a function for every command of every extension, its
 * `chain()` another, and every command run in it builds the object a third time when it spreads its
 * props, whose `commands` getter makes them all again. The toolbar asks about forty questions after a
 * typed character, each touching one or two commands; making every command for each of them was most
 * of what the answers cost: about 45 ms of a character typed in the writer's thesis with the CPU
 * slowed four times. Here the same functions are made, by the same code, when they are first asked
 * for. Used for the toolbar's answers only; the editor's own commands are Tiptap's.
 */
class SettledCommandManager extends CommandManager {
  createChain(startTr, shouldDispatch = true) {
    const { rawCommands, editor, state } = this
    const { view } = editor
    const callbacks = []
    const hasStartTransaction = !!startTr
    const tr = startTr || state.tr
    const run = () => {
      if (
        !hasStartTransaction &&
        shouldDispatch &&
        !tr.getMeta('preventDispatch') &&
        !this.hasCustomState
      ) {
        view.dispatch(tr)
      }
      return callbacks.every((callback) => callback === true)
    }
    const chain = lazyCommands(
      rawCommands,
      (command) =>
        (...args) => {
          const props = this.buildProps(tr, shouldDispatch)
          const callback = command(...args)(props)
          callbacks.push(callback)
          return chain
        },
      { run },
    )
    return chain
  }

  createCan(startTr) {
    const { rawCommands, state } = this
    const tr = startTr || state.tr
    const props = this.buildProps(tr, false)
    return lazyCommands(
      rawCommands,
      (command) =>
        (...args) =>
          command(...args)({ ...props, dispatch: undefined }),
      { chain: () => this.createChain(tr, false) },
    )
  }

  buildProps(tr, shouldDispatch = true) {
    const props = super.buildProps(tr, shouldDispatch)
    // Tiptap's getter makes every command each time it is read, and each spread of the props reads it.
    Object.defineProperty(props, 'commands', {
      get: () =>
        lazyCommands(
          this.rawCommands,
          (command) =>
            (...args) =>
              command(...args)(props),
        ),
      enumerable: true,
      configurable: true,
    })
    return props
  }
}

/**
 * Whether going from one state to the next can change an answer.
 *
 * Every answer is worked out from the state: its document, its selection, its stored marks, and for
 * `can()`, the commands run against it, which may read a plugin's state - the history's, for one. The
 * pagination's state no answer reads: it is the engine's breaks and its count of refreshes. And a
 * transaction that changes none of the rest - the engine drawing a batch of breaks, a refresh asked
 * for, an empty one - leaves every answer as it was, since ProseMirror keeps a field's and a plugin's
 * state object when a transaction leaves it alone (`sameState` for the plugins that do not). Opening the writer's thesis makes 101 transactions,
 * and 94 are like that: each made every toolbar question be asked again, 1.3 s of the opening with the
 * CPU slowed four times, and 145 ms more with every layout after a pause in typing.
 */
const isPlain = (value) =>
  value !== null &&
  typeof value === 'object' &&
  (Array.isArray(value) ||
    Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null)

// The same object, or plain data holding the same values two levels down. Some plugins build their
// state afresh for every transaction - the suggestions of `@tiptap/extension-mention` do, down to a
// new `{ from: 0, to: 0 }` while nothing is suggested - and whatever reads it reads the same values.
const sameState = (a, b, depth = 2) => {
  if (Object.is(a, b)) return true
  if (depth === 0 || !isPlain(a) || !isPlain(b) || Array.isArray(a) !== Array.isArray(b)) {
    return false
  }
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameState(a[key], b[key], depth - 1))
  )
}

const changesAnswers = (before, after) => {
  if (before === after) return false
  if (
    before.doc !== after.doc ||
    before.selection !== after.selection ||
    before.storedMarks !== after.storedMarks ||
    before.plugins !== after.plugins
  ) {
    return true
  }
  return after.plugins.some(
    (plugin) =>
      plugin.key !== paginationPluginKey.key &&
      !sameState(before[plugin.key], after[plugin.key]),
  )
}

export const settleEditorReads = (editor) => {
  if (!editor || editor.__settledReads) return
  editor.__settledReads = true

  // Moved on by every transaction that can change an answer, after the view holds the new state.
  const moved = shallowRef(0)
  let settled = editor.view.state
  editor.on('transaction', () => {
    const now = editor.view.state
    if (changesAnswers(settled, now)) {
      moved.value += 1
    }
    settled = now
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
  const manager = new SettledCommandManager({ editor, state: editor.view.state })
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
