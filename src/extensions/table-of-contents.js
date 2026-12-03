import { Plugin } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import {
  getHeadlineLevel,
  getHierarchicalIndexes,
  getLinearIndexes,
  TableOfContents as UpstreamTableOfContents,
  TableOfContentsPlugin,
} from '@tiptap/extension-table-of-contents'

/**
 * The heading store, kept without walking the document on every keystroke.
 *
 * The upstream extension rebuilds `storage.content` after every transaction that changes the
 * document: it walks the whole document, and for every heading asks the view for its DOM node and
 * reads its `offsetTop` twice, works out levels and indexes by searching the list built so far, and
 * then dispatches a second, empty transaction. Measured on the writer's thesis - about 1300 headings,
 * 1255 of them table cells styled with a heading profile - that was **810 ms of the 1.8 s** one typed
 * character cost with the CPU slowed four times, 45 per cent of it, and the second transaction made
 * every toolbar button render a second time. Its plugin also walked the whole document after every
 * change to give new headings their ids.
 *
 * Most changes leave every heading as it was, and the rest mostly change the words of one. So:
 *
 * - **No heading touched** - typing in a paragraph, most of what a writer does. Nothing is rebuilt.
 *   The positions the store holds are carried through the change, which is all that is different
 *   about it; nothing else in an entry depends on text outside its own heading.
 * - **Words typed or deleted inside one heading** that has words before and after. That heading's
 *   entry takes its new words, and the store becomes a new list, at once, so everything that shows
 *   the contents follows the edit as quickly as it did. Its level, number and id cannot have changed:
 *   the upstream code works those out from the levels of the headings, and gives ids only to a heading
 *   that has words.
 * - **Anything else that touches a heading** - one added, removed, pasted, emptied, given words,
 *   given another level, turned into a paragraph or from one - is rebuilt by the upstream code,
 *   unchanged and at once, exactly as before.
 * - The ids are given out by the upstream plugin, unchanged, after a transaction of the third kind.
 *   The first two cannot leave a heading without an id or with a duplicate one.
 *
 * **A rebuild is linear.** When the store is rebuilt - on opening a document, and after a change of
 * the third kind - it is built as the upstream code builds it, with the same entries, read from the
 * same DOM, but each heading's level and number are worked out from the latest entry at each level
 * instead of by copying and searching the whole list built so far for every heading, and each
 * heading's DOM node is asked for once. On the writer's thesis, 1296 headings, that was about 0.3 s
 * of every rebuild with the CPU slowed four times. Most of the rest, on opening, is the first layout
 * of the new document, which reading the headings' `offsetTop` forces and the page needs anyway.
 *
 * **Scrolling rebuilds nothing.** The upstream extension also rebuilt the store on every scroll event
 * of the page: it walked every heading's DOM node again to work out which ones the page had scrolled
 * past (`isActive`, `isScrolledOver`), and handed out a new list, so the contents block and the
 * document map rebuilt themselves at the next transaction. Nothing in the editor reads those two flags
 * - the document map draws no active row - and on the writer's thesis, with the CPU slowed four times,
 * the rebuild was 110 ms of the first click after a scroll. The scroll position is still recorded
 * (`storage.scrollPosition`); the flags keep the values the last rebuild gave them.
 */

// A node the store lists.
const anchorTest = (types) => (node) => types.includes(node.type.name)

// True when any node between `from` and `to` of `doc`, or any node containing that range, passes
// `test`. One position of slack on either side, so an edit at the very edge of a heading counts as
// touching it: a needless rebuild is cheap, a missed one is a stale contents.
const rangeHas = (doc, from, to, test) => {
  const start = Math.max(0, Math.min(from, to) - 1)
  const end = Math.min(doc.content.size, Math.max(from, to) + 1)
  if (end <= start) return false
  let found = false
  doc.nodesBetween(start, end, (node) => {
    if (found) return false
    if (test(node)) {
      found = true
      return false
    }
    return true
  })
  return found
}

/**
 * True when a transaction changed, added or removed a node that passes `test`, or changed text,
 * marks or attributes inside one.
 *
 * Every step is read against the document it was applied to and the one it produced. A step with a
 * position of its own (an attribute or a node mark set on one node) is checked over the node it was
 * set on, as a step that rewrote the node's markup is checked over its range: the numbering sets its
 * attributes one by one, and a heading next to a block it sets, or inside a table it sets, counts as
 * touched as it did when the sync rewrote the block. A step with a range (text replaced, a mark added
 * or removed) is checked at its range; and every range its map says it changed is checked in both
 * documents, which is what catches a heading deleted, inserted or turned into a paragraph.
 */
export const transactionTouches = (transaction, test) =>
  transaction.steps.some((step, index) => {
    const before = transaction.docs[index]
    const after =
      index + 1 < transaction.docs.length
        ? transaction.docs[index + 1]
        : transaction.doc
    if (typeof step.pos === 'number') {
      const was = before.nodeAt(step.pos)
      const is = after.nodeAt(step.pos)
      if ((was && test(was)) || (is && test(is))) return true
      return rangeHas(before, step.pos, step.pos + (was?.nodeSize ?? 0), test)
    }
    if (typeof step.from === 'number' && typeof step.to === 'number') {
      if (rangeHas(before, step.from, step.to, test)) return true
    }
    let touched = false
    step.getMap().forEach((oldStart, oldEnd, newStart, newEnd) => {
      if (touched) return
      touched =
        rangeHas(before, oldStart, oldEnd, test) ||
        rangeHas(after, newStart, newEnd, test)
    })
    return touched
  })

/**
 * The heading a transaction only typed or deleted words in, as `{ pos, node }` in the document after
 * it, or null.
 *
 * One step, replacing text with text inside one node that passes `test`, which has words both before
 * and after. Anything more is left to the upstream rebuild.
 */
export const wordsInOneHeading = (transaction, test) => {
  if (transaction.steps.length !== 1) return null
  const [step] = transaction.steps
  if (!(step instanceof ReplaceStep) || step.structure) return null
  const { slice } = step
  if (slice.openStart !== 0 || slice.openEnd !== 0) return null
  let words = true
  slice.content.forEach((node) => {
    if (!node.isText) words = false
  })
  const [before] = transaction.docs
  const $from = before.resolve(step.from)
  const $to = before.resolve(step.to)
  const heading = $from.parent
  if (!words || heading !== $to.parent || !test(heading)) return null
  heading.content.cut($from.parentOffset, $to.parentOffset).forEach((node) => {
    if (!node.isText) words = false
  })
  if (!words || heading.textContent.length === 0) return null
  const pos = transaction.mapping.map($from.before())
  const node = transaction.doc.nodeAt(pos)
  if (!node || !test(node) || node.textContent.length === 0) return null
  return { pos, node }
}

/**
 * The level and number upstream's `getHeadlineLevel` and `getHierarchicalIndexes` (or
 * `getLinearIndexes`) give each entry in turn, answered from the latest entry at each level rather
 * than by searching every entry before it. The two upstream rules each look for the latest entry
 * before this one whose level (or original level) is at most some value; keeping the latest entry of
 * each value, and comparing the values exactly as the rules do, finds the same entry.
 *
 * `null` for rules other than these, which are then left to the upstream code.
 */
export const headingNumbering = ({ getLevel, getIndex } = {}) => {
  const hierarchical = getIndex === getHierarchicalIndexes
  const linear = getIndex === undefined || getIndex === getLinearIndexes
  if ((getLevel !== undefined && getLevel !== getHeadlineLevel) || (!hierarchical && !linear)) {
    return null
  }
  const latestByOriginalLevel = new Map()
  const latestByLevel = new Map()
  let previous = null
  let count = 0
  // The latest of the entries kept in `latest` whose key passes `test`.
  const latestWhere = (latest, test) => {
    let found = null
    for (const [key, entry] of latest) {
      if (test(key) && (found === null || entry.at > found.at)) {
        found = entry
      }
    }
    return found
  }
  return (originalLevel) => {
    // `getHeadlineLevel`.
    const highestHeadlineAbove = latestWhere(
      latestByOriginalLevel,
      (key) => key <= originalLevel,
    )
    const highestLevelAbove = highestHeadlineAbove?.level || 1
    let level
    if (originalLevel > (previous?.originalLevel || 1)) {
      level = (previous?.level || 1) + 1
    } else if (originalLevel < (previous?.originalLevel || 1)) {
      level = highestLevelAbove
    } else {
      level = previous?.level || 1
    }
    // `getHierarchicalIndexes`, or `getLinearIndexes`.
    let itemIndex
    if (hierarchical) {
      const indexLevel = level || originalLevel || 1
      const onLevelOrBelow = latestWhere(latestByLevel, (key) => key <= indexLevel)
      itemIndex =
        onLevelOrBelow?.level === indexLevel ? (onLevelOrBelow.itemIndex || 1) + 1 : 1
    } else {
      itemIndex = previous ? (previous.itemIndex || 1) + 1 : 1
    }
    const entry = { at: count, originalLevel, level, itemIndex }
    count += 1
    previous = entry
    latestByOriginalLevel.set(originalLevel, entry)
    latestByLevel.set(level, entry)
    return { level, itemIndex }
  }
}

/**
 * Upstream's `setTocData`, with the same result: the same entries in the same order, each with the
 * same DOM node and the same `isActive` and `isScrolledOver`, `storage.anchors` and
 * `storage.content` written in that order, `onUpdate` called twice as upstream calls it, and the
 * empty transaction dispatched at the end. Only the levels and numbers are worked out differently,
 * and each heading's DOM node is asked for once rather than twice; the `isScrolledOver` upstream
 * works out first for the first heading is always replaced by the second pass, so it is not read.
 *
 * False, having done nothing, when the extension's level or index rule is not upstream's own.
 */
const rebuildStore = (context) => {
  const { editor, storage, options } = context
  const number = headingNumbering(options)
  if (!number) {
    return false
  }
  if (editor.isDestroyed) {
    return true
  }
  const headlines = []
  editor.state.doc.descendants((node, pos) => {
    if (!options.anchorTypes?.includes(node.type.name)) {
      return
    }
    headlines.push({ node, pos })
  })
  const anchors = []
  const anchorEls = []
  const domAt = new Map()
  for (const { node, pos } of headlines) {
    if (node.textContent.length === 0) {
      continue
    }
    const dom = editor.view.domAtPos(pos + 1).node
    domAt.set(pos, dom)
    anchorEls.push(dom)
    const originalLevel = node.attrs.level
    const { level, itemIndex } = number(originalLevel)
    anchors.push({
      itemIndex,
      id: node.attrs['data-toc-id'],
      originalLevel,
      level,
      textContent: node.textContent,
      pos,
      editor,
      isActive: false,
      isScrolledOver: false,
      node,
      dom,
    })
  }
  // Which headings the page has scrolled past, empty ones included, as upstream reads it.
  let activeId = null
  const scrolledOverIds = new Set()
  for (const { node, pos } of headlines) {
    const dom = domAt.get(pos) ?? editor.view.domAtPos(pos + 1).node
    if (storage.scrollPosition >= dom.offsetTop) {
      activeId = node.attrs['data-toc-id']
      scrolledOverIds.add(activeId)
    }
  }
  const content = anchors.map((heading) => ({
    ...heading,
    isActive: heading.id === activeId,
    isScrolledOver: scrolledOverIds.has(heading.id),
  }))
  const onUpdate = options.onUpdate?.bind(context)
  if (onUpdate) {
    const isInitialCreation = storage.content.length === 0
    onUpdate(content, isInitialCreation)
    onUpdate(content, isInitialCreation)
  }
  storage.anchors = anchorEls
  storage.content = content
  editor.view.dispatch(editor.state.tr)
  return true
}

// The upstream `onTransaction` rebuild, in linear time where the rules allow.
const rebuildAfter = (context, props) => {
  const { transaction } = props
  if (!transaction.docChanged || transaction.getMeta('toc')) {
    return
  }
  if (!rebuildStore(context)) {
    context.parent?.(props)
  }
}

// Where the upstream extension listens for scrolling: its `scrollParent` option, a callback or an
// element, else the window.
const scrollParentOf = (options) =>
  typeof options.scrollParent === 'function'
    ? options.scrollParent()
    : options.scrollParent

export const TableOfContents = UpstreamTableOfContents.extend({
  onCreate() {
    this.parent?.()
    const scrollParent = scrollParentOf(this.options)
    if (!scrollParent) {
      return
    }
    // The upstream handler, put on by the call above, is taken off again and replaced by one that only
    // records where the page is. `onDestroy` takes off whichever handler the storage holds.
    scrollParent.removeEventListener('scroll', this.storage.scrollHandler)
    this.storage.scrollHandler = () => {
      const position =
        scrollParent instanceof HTMLElement
          ? scrollParent.scrollTop
          : scrollParent.scrollY
      this.storage.scrollPosition = position || 0
    }
    scrollParent.addEventListener('scroll', this.storage.scrollHandler, {
      passive: true,
    })
  },

  onTransaction(props) {
    const { transaction, appendedTransactions = [] } = props
    // The plugins' own transactions are applied with the writer's and arrive beside it, so the
    // positions are carried through all of them.
    const changes = [transaction, ...appendedTransactions].filter(
      (each) => each.docChanged,
    )
    if (changes.length === 0 || transaction.getMeta('toc')) {
      return
    }
    const touchesAnchor = anchorTest(this.options.anchorTypes)
    const touched = changes.some((each) =>
      transactionTouches(each, touchesAnchor),
    )
    const edited =
      touched && changes.length === 1
        ? wordsInOneHeading(transaction, touchesAnchor)
        : null
    if (touched && !edited) {
      // The rebuild, at once. It reads the root transaction only, as upstream's always did; a heading
      // changed by a plugin's transaction alone is rebuilt through its command.
      if (transaction.docChanged) {
        rebuildAfter(this, props)
      } else {
        this.editor.commands.updateTableOfContents()
      }
      return
    }
    // Carried through the change in place: nothing else in an entry depends on it.
    for (const item of this.storage.content || []) {
      if (typeof item.pos === 'number') {
        item.pos = changes.reduce(
          (pos, each) => each.mapping.map(pos),
          item.pos,
        )
      }
    }
    if (!edited) {
      return
    }
    const entry = (this.storage.content || []).find(
      (item) => item.pos === edited.pos,
    )
    if (!entry) {
      rebuildAfter(this, props)
      return
    }
    entry.textContent = edited.node.textContent
    entry.node = edited.node
    // A new list, so that everything watching the store for a new one shows the new words.
    this.storage.content = [...this.storage.content]
  },

  addCommands() {
    const upstream = this.parent?.() ?? {}
    return {
      ...upstream,
      updateTableOfContents:
        () =>
        (props) => {
          if (props.dispatch && !rebuildStore(this)) {
            return upstream.updateTableOfContents()(props)
          }
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    const touchesAnchor = anchorTest(this.options.anchorTypes)
    const upstream = TableOfContentsPlugin({
      getId: this.options.getId,
      anchorTypes: this.options.anchorTypes,
    })
    const giveIds = upstream.spec.appendTransaction
    return [
      new Plugin({
        ...upstream.spec,
        appendTransaction(transactions, oldState, newState) {
          const needIds = transactions.some(
            (transaction) =>
              transaction.docChanged &&
              transactionTouches(transaction, touchesAnchor) &&
              !wordsInOneHeading(transaction, touchesAnchor),
          )
          if (!needIds) {
            return null
          }
          return giveIds.call(this, transactions, oldState, newState)
        },
      }),
    ]
  },
})

export default TableOfContents
