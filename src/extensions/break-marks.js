import { Plugin } from '@tiptap/pm/state'
import { DecorationSet } from '@tiptap/pm/view'
import InvisibleCharacters, {
  HardBreakNode,
  InvisibleNode,
  ParagraphNode,
} from '@tiptap/extension-invisible-characters'

class HeadingNode extends InvisibleNode {
  constructor() {
    super({
      type: 'paragraph',
      predicate: (node) => ['heading'].includes(node.type.name),
    })
  }
}

/**
 * The break marks, kept only while they are shown.
 *
 * The upstream plugin keeps a mark for the end of every paragraph and heading and for every line
 * break whether the marks are shown or not, and brings them up to date after every transaction. On
 * opening the writer's thesis, with the marks hidden as they nearly always are, that was a mark for
 * each of 3580 places, built one by one, and then carried through every step of the transaction the
 * numbering appends: 1.1 s with the CPU slowed four times. So this is the upstream plugin - its key,
 * which its commands and `storage.visibility` read, and its decorations prop - with a state that holds
 * no marks while they are hidden and builds them for the whole document, with the same builders and
 * in the same way as upstream's own first build, when they are shown. While they are shown it is
 * upstream's state, unchanged.
 */
const BreakMarks = InvisibleCharacters.extend({
  addProseMirrorPlugins() {
    const [upstream] = this.parent?.() ?? []
    const { init, apply } = upstream?.spec?.state ?? {}
    if (!init || !apply) {
      return upstream ? [upstream] : []
    }
    const { options } = this
    // Upstream's `addDecorationsBetweenPositions`, over the whole document.
    const allMarks = (doc) =>
      options.builders
        .sort((a, b) => (a.priority > b.priority ? 1 : -1))
        .reduce(
          (marks, builder) =>
            builder.createDecoration(0, doc.content.size, doc, marks),
          DecorationSet.empty,
        )
    return [
      new Plugin({
        ...upstream.spec,
        state: {
          // Shown from the start, upstream's own first build; hidden, nothing yet. The stylesheet
          // upstream would inject is not asked for here (`injectCSS: false`).
          init: (config, state) =>
            options.visible
              ? init(config, state)
              : { visible: options.visible, decorations: DecorationSet.empty },
          apply: (tr, current, oldState, newState) => {
            const meta = tr.getMeta('setInvisibleCharactersVisible')
            const next = meta === undefined ? current : { ...current, visible: meta }
            if (!next.visible) {
              return next.decorations === DecorationSet.empty
                ? next
                : { ...next, decorations: DecorationSet.empty }
            }
            if (!current.visible) {
              return { ...next, decorations: allMarks(newState.doc) }
            }
            return apply(tr, current, oldState, newState)
          },
        },
      }),
    ]
  },
})

export default BreakMarks.configure({
  injectCSS: false,
  builders: [new HardBreakNode(), new ParagraphNode(), new HeadingNode()],
})
