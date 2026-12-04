import { mergeAttributes } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state'
import { VueNodeViewRenderer } from '@tiptap/vue-3'

import NodeView from './node-view.vue'

const IMAGE_NODE_NAMES = ['image', 'inlineImage']
const PIXEL_DIMENSION_REGEX = /^\d+(\.\d+)?px$/i
const NUMBER_DIMENSION_REGEX = /^\d+(\.\d+)?$/
const IMAGE_PARSE_CACHE = new WeakMap()

const createInitialImageAttrs = (attrs = {}) => {
  if (attrs.initialAttrs) {
    return attrs
  }
  const snapshot = { ...attrs }
  delete snapshot.initialAttrs
  return {
    ...attrs,
    initialAttrs: JSON.stringify(snapshot),
  }
}

const parseInitialImageAttrs = (value) => {
  if (!value) {
    return null
  }
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

// What Reset All puts back, compared to decide whether the snapshot says anything the picture does
// not already say.
const RESET_COMPARED_ATTRS = [
  'src',
  'width',
  'height',
  'angle',
  'flipX',
  'flipY',
  'left',
  'top',
  'draggable',
  'rotatable',
  'equalProportion',
]

const sameResetValue = (a, b) => {
  const empty = (value) => value === null || value === undefined || value === ''
  if (empty(a) || empty(b)) {
    return empty(a) && empty(b)
  }
  const numberA = Number(a)
  const numberB = Number(b)
  if (Number.isFinite(numberA) && Number.isFinite(numberB)) {
    return Math.abs(numberA - numberB) < 0.01
  }
  return String(a) === String(b)
}

/**
 * Reset All's snapshot, as the saved document carries it.
 *
 * It was never written, so a document opened again had no snapshot: Reset All was not offered, and
 * the next click took a new one of the picture as it then was, cropped or resized. It is written only
 * when the picture has changed since, so a picture never touched carries nothing extra. The picture
 * it names is saved with the document (`collectAssets`), and the save folds its address like any
 * other.
 */
const renderInitialImageAttrs = (attributes) => {
  const snapshot = parseInitialImageAttrs(attributes?.initialAttrs)
  if (!snapshot) {
    return {}
  }
  const changed = RESET_COMPARED_ATTRS.some(
    (name) => !sameResetValue(snapshot[name], attributes[name]),
  )
  return changed ? { 'data-initial-attrs': attributes.initialAttrs } : {}
}

const parseDimensionValue = (rawValue) => {
  if (!rawValue) {
    return null
  }
  const normalizedValue = String(rawValue).trim()
  if (PIXEL_DIMENSION_REGEX.test(normalizedValue)) {
    return Number.parseFloat(normalizedValue)
  }
  if (NUMBER_DIMENSION_REGEX.test(normalizedValue)) {
    return Number.parseFloat(normalizedValue)
  }
  return null
}

const getParsedImageElement = (element) => {
  if (!(element instanceof HTMLElement)) {
    return {
      sourceElement: null,
      attrs: {},
      dimensions: {},
    }
  }
  const cached = IMAGE_PARSE_CACHE.get(element)
  if (cached) {
    return cached
  }
  // An inline picture is saved as `<inline-img src="..." width="...">`, its source on the element
  // itself (InlineImage's renderHTML). Read only from an <img> inside, it lost its source and size
  // when the document was opened again, and showed as a picture that never loads.
  const sourceElement =
    element.tagName.toLowerCase() === 'img'
      ? element
      : element.querySelector('img') ||
        (element.tagName.toLowerCase() === 'inline-img' ? element : null)
  const parsed = {
    sourceElement,
    attrs: {
      src: sourceElement?.getAttribute('src') ?? null,
      alt: sourceElement?.getAttribute('alt') ?? null,
      title: sourceElement?.getAttribute('title') ?? null,
    },
    dimensions: {
      width: parseDimensionValue(
        sourceElement?.style?.width || sourceElement?.getAttribute('width'),
      ),
      height: parseDimensionValue(
        sourceElement?.style?.height || sourceElement?.getAttribute('height'),
      ),
    },
  }
  IMAGE_PARSE_CACHE.set(element, parsed)
  if (sourceElement && sourceElement !== element) {
    IMAGE_PARSE_CACHE.set(sourceElement, parsed)
  }
  return parsed
}

const getImageAttribute = (element, name) =>
  getParsedImageElement(element).attrs[name] ?? null

const parseDimension = (element, name) =>
  getParsedImageElement(element).dimensions[name] ?? null

const hasImageSource = (element) =>
  String(getImageAttribute(element, 'src') || '').trim() !== ''

const isProseMirrorClipboardArtifact = (element) =>
  element instanceof HTMLElement &&
  (element.classList.contains('ProseMirror-separator') ||
    element.classList.contains('ProseMirror-trailingBreak'))

const shouldParseImageElement = (element) =>
  !isProseMirrorClipboardArtifact(element) && hasImageSource(element)

const shouldParseImageFigure = (element) =>
  element instanceof HTMLElement && shouldParseImageElement(element)

const wrapImageElementAsFigure = (element) => {
  const doc = element?.ownerDocument
  if (!doc || !(element instanceof HTMLElement)) {
    return
  }
  if (!shouldParseImageElement(element)) {
    return
  }
  if (element.closest('figure[data-type="image"], inline-img')) {
    return
  }
  const figure = doc.createElement('figure')
  figure.setAttribute('data-type', 'image')
  figure.appendChild(element.cloneNode(true))
  figure.appendChild(doc.createElement('figcaption'))
  element.replaceWith(figure)
}

const normalizePastedHtmlImages = (html) => {
  if (!html || typeof DOMParser === 'undefined') {
    return html
  }
  const parser = new DOMParser()
  const doc = parser.parseFromString(html, 'text/html')
  doc
    .querySelectorAll('.ProseMirror-separator, br.ProseMirror-trailingBreak')
    .forEach((element) => element.remove())
  doc.querySelectorAll('img').forEach(wrapImageElementAsFigure)
  return doc.body?.innerHTML || html
}

const createImageAttributes = () => ({
  vnode: { default: true },
  type: { default: 'image' },
  name: { default: null },
  size: { default: null },
  id: { default: null },
  src: {
    default: null,
    parseHTML: (element) => getImageAttribute(element, 'src'),
  },
  config: { default: null },
  content: { default: null },
  alt: {
    default: null,
    parseHTML: (element) => getImageAttribute(element, 'alt'),
  },
  title: {
    default: null,
    parseHTML: (element) => getImageAttribute(element, 'title'),
  },
  width: {
    default: null,
    parseHTML: (element) => parseDimension(element, 'width'),
  },
  height: {
    default: null,
    parseHTML: (element) => parseDimension(element, 'height'),
  },
  left: { default: 0 },
  top: { default: 0 },
  angle: { default: null },
  draggable: { default: false },
  rotatable: { default: false },
  equalProportion: { default: true },
  flipX: { default: false },
  flipY: { default: false },
  uploaded: { default: false },
  error: { default: false },
  previewType: { default: 'image' },
  showTitle: { default: false },
  inline: { default: false },
  initialAttrs: {
    default: null,
    parseHTML: (element) => element.getAttribute('data-initial-attrs'),
    renderHTML: renderInitialImageAttrs,
  },
})

const createInitialImageContent = (attrs, inline) => {
  if (inline) {
    return undefined
  }
  const text = [attrs.alt, attrs.title, attrs.name].find((value) =>
    String(value || '').trim(),
  )
  if (!text) {
    return undefined
  }
  return [{ type: 'text', text }]
}

const createInsertImageCommand =
  (typeName, inline) =>
  (options, replace = false) =>
  ({ commands, editor }) => {
    const attrs = createInitialImageAttrs({ ...options, inline })
    const initialContent = createInitialImageContent(attrs, inline)
    const content = {
      type: typeName,
      attrs,
      ...(initialContent ? { content: initialContent } : {}),
    }
    if (replace) {
      return commands.insertContent(content)
    }
    return commands.insertContentAt(editor.state.selection.anchor, content)
  }

const isMatchedImageType = (currentType, typeName) =>
  Array.isArray(typeName)
    ? typeName.includes(currentType)
    : currentType === typeName

const getSelectedImagePosition = (selection, typeName) => {
  if (isMatchedImageType(selection?.node?.type?.name, typeName)) {
    return selection.from
  }
  const currentNode = getSelectedAncestorNode(selection?.$from, typeName)
  return currentNode?.pos ?? null
}

const getSelectedAncestorNode = ($pos, typeName) => {
  if (!$pos) {
    return null
  }
  const { depth: maxDepth } = $pos
  for (let depth = maxDepth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (isMatchedImageType(node?.type?.name, typeName)) {
      return {
        node,
        pos: $pos.before(depth),
      }
    }
  }
  return null
}

const getSelectedImageNode = (selection) => {
  if (isMatchedImageType(selection?.node?.type?.name, IMAGE_NODE_NAMES)) {
    return {
      node: selection.node,
      pos: selection.from,
    }
  }
  return getSelectedAncestorNode(selection?.$from, IMAGE_NODE_NAMES)
}

/**
 * A selected picture stays selected when one of its attributes changes.
 *
 * Flip, Rotate, keep proportion, the alignment buttons, Image Floating, and the picture's own view when
 * it records its size, all change an attribute by putting a new copy of the picture in its place
 * (`setNodeMarkup`). The selection is carried across that only as a position: for a block picture it
 * fell into the caption, for an inline one beside it. The picture bubble went away, and each further
 * action needed another click on the picture.
 *
 * So when a picture was selected before a change and the change did not set a selection of its own,
 * the picture still standing at that place is selected again. A change that deleted the picture, or
 * that moved the caret on purpose (Title focusing the caption), is left alone.
 */
const keepPictureSelected = () =>
  new Plugin({
    key: new PluginKey('image-keep-selection'),
    appendTransaction(transactions, oldState, newState) {
      const before = oldState.selection
      if (
        !(before instanceof NodeSelection) ||
        !IMAGE_NODE_NAMES.includes(before.node.type.name) ||
        newState.selection instanceof NodeSelection ||
        !transactions.some((tr) => tr.docChanged) ||
        transactions.some((tr) => tr.selectionSet)
      ) {
        return null
      }
      const pos = transactions.reduce(
        (at, tr) => tr.mapping.map(at, -1),
        before.from,
      )
      const node = newState.doc.nodeAt(pos)
      if (node?.type !== before.node.type) {
        return null
      }
      return newState.tr
        .setSelection(NodeSelection.create(newState.doc, pos))
        .setMeta('addToHistory', false)
    },
  })

const getResetImageAttrs = (node) => {
  const initialAttrs = parseInitialImageAttrs(node?.attrs?.initialAttrs)
  if (!initialAttrs) {
    return null
  }
  return {
    ...initialAttrs,
    initialAttrs: node.attrs.initialAttrs,
  }
}

const BaseImage = Image.extend({
  atom: true,
  selectable: true,
  addStorage() {
    return {
      cropper: {
        activePos: null,
      },
      // The position of the picture whose bubble Escape closed, kept by the block picture's storage
      // for either kind; the bubble stays closed for it until the selection moves (menus/bubble).
      bubbleClosedAt: null,
    }
  },
  addAttributes() {
    return createImageAttributes()
  },
  parseHTML() {
    return [
      {
        tag: 'img',
        getAttrs: (element) =>
          shouldParseImageElement(element) ? null : false,
      },
    ]
  },
  addCommands() {
    return {
      resetImageToInitial:
        () =>
        ({ state, dispatch }) => {
          const currentImage = getSelectedImageNode(state.selection)
          if (!currentImage) {
            return false
          }
          const nextAttrs = getResetImageAttrs(currentImage.node)
          if (!nextAttrs) {
            return false
          }
          if (dispatch) {
            const nextNode = currentImage.node.type.create(
              nextAttrs,
              currentImage.node.content,
              currentImage.node.marks,
            )
            const tr = state.tr.replaceWith(
              currentImage.pos,
              currentImage.pos + currentImage.node.nodeSize,
              nextNode,
            )
            tr.setSelection(NodeSelection.create(tr.doc, currentImage.pos))
            dispatch(tr)
          }
          return true
        },
    }
  },
})

export const BlockImage = BaseImage.extend({
  atom: false,
  content: 'inline*',
  defining: true,
  isolating: true,
  addKeyboardShortcuts() {
    return {
      // Escape closes a selected picture's bubble, for either kind, and leaves the document and the
      // selection as they are. A crop running takes Escape first (the node view) and ends the crop.
      Escape: ({ editor }) => {
        const { selection } = editor.state
        if (
          !(selection instanceof NodeSelection) ||
          !IMAGE_NODE_NAMES.includes(selection.node.type.name)
        ) {
          return false
        }
        editor.storage.image.bubbleClosedAt = selection.from
        // A transaction of no change, for the bubble to see the record (menus/bubble/index.vue).
        editor.view.dispatch(editor.state.tr.setMeta('pictureBubble', 'closed'))
        return true
      },
      Backspace: ({ editor }) => {
        const { selection } = editor.state
        if (!selection.empty) {
          return false
        }
        const currentImage = getSelectedAncestorNode(selection.$from, this.name)
        if (!currentImage || currentImage.node.content.size > 0) {
          return false
        }
        if (selection.from !== currentImage.pos + 1) {
          return false
        }
        return editor
          .chain()
          .deleteRange({
            from: currentImage.pos,
            to: currentImage.pos + currentImage.node.nodeSize,
          })
          .run()
      },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'figure[data-type="image"]',
        getAttrs: (element) =>
          shouldParseImageFigure(element.querySelector('img')) ? null : false,
        contentElement: (element) =>
          element.querySelector('figcaption, .pdoc-node-image-alt-content') ||
          element.ownerDocument.createElement('figcaption'),
      },
      {
        tag: 'img',
        getAttrs: (element) =>
          shouldParseImageElement(element) ? null : false,
      },
    ]
  },
  renderHTML({ HTMLAttributes }) {
    const { src, alt, title, width, height, ...figureAttributes } =
      HTMLAttributes
    return [
      'figure',
      mergeAttributes(figureAttributes, { 'data-type': 'image' }),
      [
        'img',
        mergeAttributes(this.options.HTMLAttributes, {
          src,
          alt,
          title,
          width,
          height,
        }),
      ],
      ['figcaption', 0],
    ]
  },
  addNodeView() {
    return VueNodeViewRenderer(NodeView)
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('image-paste-normalize'),
        props: {
          transformPastedHTML: (html) => normalizePastedHtmlImages(html),
        },
      }),
      // Here only, not on the inline picture as well: one plugin keeps either kind selected.
      keepPictureSelected(),
    ]
  },
  addCommands() {
    return {
      ...this.parent?.(),
      setImage: createInsertImageCommand(this.name, false),
      toggleImageCrop:
        () =>
        ({ state, tr, dispatch }) => {
          // Either kind of picture: an inline one is cropped as a block one is.
          const pos = getSelectedImagePosition(
            state.selection,
            IMAGE_NODE_NAMES,
          )
          if (typeof pos !== 'number') {
            return false
          }
          if (dispatch) {
            dispatch(
              tr.setMeta('imageCrop', {
                action: 'toggle',
                pos,
              }),
            )
          }
          return true
        },
    }
  },
})

export const InlineImage = BaseImage.extend({
  name: 'inlineImage',
  inline: true,
  group: 'inline',
  addAttributes() {
    return {
      ...this.parent?.(),
      inline: { default: true },
      // Keep proportion is on, as for a block picture, so the resize dots keep the picture's shape
      // unless the writer turns it off. A picture saved with it off is read back with it off.
      //
      // No width or height of its own: a new inline picture takes its natural size when it has
      // loaded (the node view). It used to be 150x80 whatever its shape. A picture saved with a
      // size, 150x80 included, is read back at that size.
    }
  },
  parseHTML() {
    return [{ tag: 'inline-img' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['inline-img', mergeAttributes(HTMLAttributes)]
  },
  addNodeView() {
    return VueNodeViewRenderer(NodeView)
  },
  addCommands() {
    return {
      ...this.parent?.(),
      setInlineImage: createInsertImageCommand(this.name, true),
    }
  },
})
