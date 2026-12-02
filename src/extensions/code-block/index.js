import { textblockTypeInputRule } from '@tiptap/core'
import CodeBlock from '@tiptap/extension-code-block-lowlight'
import { DOMSerializer } from '@tiptap/pm/model'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import { common, createLowlight } from 'lowlight'

import { languageNameFor } from './language-name'
import NodeView from './node-view.vue'

/**
 * Whether the code block being drawn sits inside a markdown block's rendered half.
 *
 * Read from the view being drawn rather than from `editor.state`: on the first render the editor has
 * not been handed its view yet, and the view already holds the document it is drawing.
 */
const insideMarkdownBlock = ({ getPos, view, editor }) => {
  const pos = typeof getPos === 'function' ? getPos() : null
  const state = (view ?? editor?.view)?.state
  if (typeof pos !== 'number' || !state) {
    return false
  }
  const $pos = state.doc.resolve(pos)
  for (let { depth } = $pos; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.name === 'markdownBlock') {
      return true
    }
  }
  return false
}

const customCodeBlock = CodeBlock.extend({
  addAttributes() {
    const parent = this.parent?.() ?? {}
    return {
      ...parent,
      /**
       * The language, read from either of the two places HTML keeps it.
       *
       * The files this editor saves carry it twice, `<pre language="cpp">` and
       * `<code class="language-cpp">`, and the `pre` attribute is the one documents have always been
       * opened by, so it is read first and every saved document opens with the language it had.
       *
       * Everything else in the world writes only the class: markdown-it's fences, which become the
       * rendered half of a markdown block, code copied from a web page, a `document.html` written by
       * hand or by another tool. Reading that is the upstream attribute's `parseHTML`, which this
       * definition once replaced with nothing but a default - so all of them arrived as `plaintext`,
       * without highlighting.
       *
       * `rendered` stays on, against upstream's `false`, so a save still writes the `pre` attribute
       * and the stored markup is what it has always been.
       */
      language: {
        ...parent.language,
        default: 'plaintext',
        parseHTML: (element) =>
          element.getAttribute('language') ||
          parent.language?.parseHTML?.(element) ||
          null,
        rendered: true,
      },
      theme: {
        default: 'light',
      },
      textWrap: {
        default: true,
      },
    }
  },
  /**
   * Inside a markdown block, the code block is drawn as the plain `pre > code` the file stores.
   *
   * The ordinary node view carries a toolbar, a border, a padded box, a height limit and a colour
   * theme - chrome on a line of the page the writer did not write, and spacing they cannot set, in
   * the one place they have no way to reach it: the rendered half is a view of the markdown
   * (ADR 0012) and is not typeable, so the language picker, the theme and the delete button did
   * nothing that survived the next render anyway. How it looks is the Markdown Styles dialog's
   * `Code Block` section, and nothing else.
   *
   * Written from the node's own `toDOM`, so the screen, the export that copies it and the saved file
   * are one markup.
   */
  addNodeView() {
    const vueView = VueNodeViewRenderer(NodeView)
    return (props) => {
      if (!insideMarkdownBlock(props)) {
        return vueView(props)
      }
      const { node } = props
      return DOMSerializer.renderSpec(document, node.type.spec.toDOM(node))
    }
  },
  /**
   * The upstream plugins, once.
   *
   * Tiptap's `extend()` copies every field of the extension it extends into the new one, and
   * `this.parent` is then the same field of that extension. `CodeBlockLowlight`'s plugins are its
   * parent's plus a highlighting plugin, so a code block extended without naming this field ran that
   * function twice, as itself and as its own parent, and the editor had two highlighting plugins.
   * Each walks the whole document twice for every transaction, looking for code blocks, whether or not
   * there are any, and both drew the same highlighting. Named here, `this.parent` is upstream's own,
   * which runs once.
   */
  addProseMirrorPlugins() {
    return this.parent?.() ?? []
  },
  /**
   * The fence shortcuts, taking a language name the way it is usually written.
   *
   * Upstream's take only lower-case letters after the backticks, `[a-z]+`, so ```` ```c++ ````,
   * ```` ```C ````, ```` ```C# ```` and ```` ```python3 ```` followed by a space made no code block at
   * all, and a name they did take was stored as typed, `js` where the language picker lists
   * `javascript`. These take letters of either case, digits and `+ # . - _`, and store the name the
   * picker lists (`language-name.js`).
   */
  addInputRules() {
    const name = '([A-Za-z0-9_+#.-]+)?'
    return [/^```/, /^~~~/].map((fence) =>
      textblockTypeInputRule({
        find: new RegExp(`${fence.source}${name}[\\s\\n]$`),
        type: this.type,
        getAttributes: (match) => ({ language: languageNameFor(match[1]) }),
      }),
    )
  },
})

export default customCodeBlock.configure({
  lowlight: createLowlight(common),
  enableTabIndentation: true,
  tabSize: 2,
  defaultLanguage: 'plaintext',
})
