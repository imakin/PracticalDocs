import { Extension, mergeAttributes, Node } from '@tiptap/core'
import { Fragment } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

import { t } from '@/composables/i18n'
import { transactionTouches } from '@/extensions/table-of-contents'
import {
  buildReferencePlan,
  getCrossReferenceText,
  getReferenceTargetOptionLabel,
  TABLE_TEXT_PROFILE_ID,
} from '@/utils/document-references'
import { isInsideTable } from '@/utils/heading-scope'
import {
  buildProfileStylesheet,
  classCarriesProfileId,
  profileClassName,
  profileIdFromClass,
} from '@/utils/profile-stylesheet'
import {
  defaultMarkdownStyles,
  withMarkdownStyleDefaults,
} from '@/utils/markdown-styles'
import { shortId } from '@/utils/short-id'

/**
 * The built-in profiles.
 *
 * A function rather than a constant: every caller gets its own copy, so nothing edits the defaults
 * by editing what it was handed. `withBuiltInProfiles` puts back any of these that a saved list does
 * not mention, which is what stops a profile added after a document was written from being invisible
 * in that document forever.
 */
const defaultProfiles = () => [
        {
          id: 'profile-paragraph',
          name: 'Normal (Text)',
          enabled: false,
          style: 'numeric',
          template: '',
          targetType: 'paragraph',
          fontFamily: '',
          fontSize: '12pt',
          fontWeight: 'normal',
          lineHeight: '1.5',
          marginBottom: '0.25em',
          indent: 1,
          textAlign: 'justify',
        },
        {
          // Text in a table cell is not body text. Under Normal a cell took its first-line indent and
          // its justification, which spread the words of a narrow cell apart and broke them. Chosen by
          // the writer (2026-12-01): a cell's paragraph starts on this profile instead - left aligned,
          // no indent, Normal's font and size - and it is changed in the Profiles dialog like any other.
          // Only a paragraph that follows no profile yet is given it, so a cell written before it
          // existed keeps the profile it has (`findProfile` in `src/utils/document-references.js`).
          id: TABLE_TEXT_PROFILE_ID,
          name: 'Table Text',
          enabled: false,
          style: 'numeric',
          template: '',
          targetType: 'paragraph',
          fontFamily: '',
          fontSize: '12pt',
          fontWeight: 'normal',
          lineHeight: '1.5',
          marginBottom: '0.25em',
          indent: 0,
          textAlign: 'left',
        },
        {
          id: 'profile-h1',
          name: 'Title 1 (H1)',
          enabled: true,
          style: 'roman-upper',
          template: 'BAB {number}\n',
          targetType: 'heading',
          level: 1,
          fontFamily: '',
          fontSize: '14pt',
          fontWeight: 'bold',
          lineHeight: '1.5',
          marginBottom: '4em',
          indent: 0,
          textAlign: 'center',
        },
        {
          id: 'profile-h2',
          name: 'Title 2 (H2)',
          enabled: true,
          style: 'numeric',
          template: '{number}',
          targetType: 'heading',
          level: 2,
          fontFamily: '',
          fontSize: '12pt',
          fontWeight: 'bold',
          lineHeight: '1.5',
          marginBottom: '0.25em',
          indent: 0,
          textAlign: 'left',
        },
        {
          id: 'profile-h3',
          name: 'Title 3 (H3)',
          enabled: true,
          style: 'numeric',
          template: '{number}',
          targetType: 'heading',
          level: 3,
          fontFamily: '',
          fontSize: '12pt',
          fontWeight: 'bold',
          lineHeight: '1.5',
          marginBottom: '0.25em',
          indent: 0,
          textAlign: 'left',
        },
        {
          id: 'profile-h4',
          name: 'Title 4 (H4)',
          enabled: false,
          style: 'numeric',
          template: '{number}',
          targetType: 'heading',
          level: 4,
          fontFamily: '',
          fontSize: '12pt',
          fontWeight: 'bold',
          lineHeight: '1.5',
          marginBottom: '0.25em',
          indent: 0,
          textAlign: 'left',
        },
        {
          id: 'profile-h5',
          name: 'Title 5 (H5)',
          enabled: false,
          style: 'numeric',
          template: '{number}',
          targetType: 'heading',
          level: 5,
          fontFamily: '',
          fontSize: '12pt',
          fontWeight: 'bold',
          lineHeight: '1.5',
          marginBottom: '0.25em',
          indent: 0,
          textAlign: 'left',
        },
        {
          id: 'profile-h6',
          name: 'Title 6 (H6)',
          enabled: false,
          style: 'numeric',
          template: '{number}',
          targetType: 'heading',
          level: 6,
          fontFamily: '',
          fontSize: '12pt',
          fontWeight: 'bold',
          lineHeight: '1.5',
          marginBottom: '0.25em',
          indent: 0,
          textAlign: 'left',
        },
        {
          // The page number is a block in the page margin, so it is styled like any other block: the
          // user edits this profile and the generated stylesheet does the rest. It is never numbered
          // and matches no node in the document; the engine puts its class on the element it draws.
          id: 'profile-page-number',
          name: 'Page Number',
          enabled: false,
          style: 'numeric',
          template: '',
          targetType: 'pageNumber',
          fontFamily: '',
          fontSize: '10.5pt',
          fontWeight: 'normal',
          lineHeight: '1.2',
          indent: 0,
        },
        {
          // Built-in, and offered rather than applied. Neither a table nor an image numbers itself:
          // the writer gives this profile to the caption they wrote, and that caption carries the
          // number. Both are English here because every built-in is; a document that already stores
          // its own version of this profile keeps it, name, template and all.
          id: 'profile-table',
          name: 'Table',
          enabled: true,
          style: 'numeric',
          template: 'Table {h1}.{number}',
          targetType: 'table',
        },
        {
          id: 'profile-figure',
          name: 'Figure',
          enabled: true,
          style: 'numeric',
          template: 'Figure {h1}.{number}',
          targetType: 'figure',
        },
        {
          // The contents is a block like any other, so it is styled like one. The two fields below
          // are its own: how far each heading level is indented, and the level indenting starts at.
          // They live here rather than on the node so that a document's contents is described in the
          // same place as everything else about how that document looks.
          id: 'profile-toc',
          name: 'Table of Contents',
          enabled: false,
          style: 'numeric',
          template: '',
          targetType: 'toc',
          fontFamily: '',
          fontSize: '',
          fontWeight: 'normal',
          lineHeight: '1.5',
          tocIndentFrom: 2,
          tocIndent: '2em',
        },
]

/**
 * A saved list, plus any built-in it does not mention. The user's own edits always win.
 *
 * Needed in two places, and it was in only one. `onCreate` merged, but opening a document called
 * `setNumberingConfig`, which replaced the list outright - so a built-in added after a document was
 * saved vanished the moment that document was opened, and the user went looking for it and found
 * nothing. Anything that replaces the profile list has to go through here.
 */
/**
 * How markdown looks: its own group, kept beside the profiles rather than inside them.
 *
 * The data lives here because this is the bag of settings that already round-trips through a saved
 * document and already owns the generated stylesheet. The rules about what a markdown setting *is*
 * live in `src/utils/markdown-styles.js`, which is where a new setting gets added. ADR 0012,
 * amendment 3.
 */
export const withBuiltInProfiles = (saved) => {
  if (!Array.isArray(saved) || saved.length === 0) {
    return defaultProfiles()
  }
  const present = new Set(saved.map((profile) => profile?.id))
  return [...saved, ...defaultProfiles().filter((profile) => !present.has(profile.id))]
}

const SYNC_META = 'documentReferencesSync'
// Set on the pass a new editor makes over the content it starts with. It numbers what is there and is
// no change of the writer's, so the editor does not count it as unsaved work.
export const REFERENCES_FIRST_PASS_META = 'documentReferencesFirstPass'

// The profiles own their stylesheet. It is scoped to this editor's own ProseMirror element, so two
// editors on one page cannot restyle each other, and it is generated by the same function that writes
// the stylesheet into a saved document - one source of rules, so the screen and the file cannot drift.
const PROFILE_STYLE_ATTR = 'data-pdoc-profile-styles'
let profileStyleSeq = 0

const profileStyleScope = (editor) => {
  let id = editor?.view?.dom?.getAttribute(PROFILE_STYLE_ATTR)
  if (!id) {
    profileStyleSeq += 1
    id = `pdoc-p${profileStyleSeq}`
    editor?.view?.dom?.setAttribute(PROFILE_STYLE_ATTR, id)
  }
  return `[${PROFILE_STYLE_ATTR}="${id}"]`
}

// `markdownStyles` belongs in every call. The markdown rules live in the same stylesheet, so a call
// without them rebuilds it without them: markdown styling vanished from the screen whenever a profile
// was added, edited or deleted, and a fresh editor never showed Block Math's default margins.
const syncProfileStylesheet = (editor, profiles, markdownStyles) => {
  if (typeof document === 'undefined' || !editor?.view?.dom) return
  const scope = profileStyleScope(editor)
  const id = editor.view.dom.getAttribute(PROFILE_STYLE_ATTR)
  let element = document.querySelector(`style[${PROFILE_STYLE_ATTR}="${id}"]`)
  if (!element) {
    element = document.createElement('style')
    element.setAttribute(PROFILE_STYLE_ATTR, id)
    document.head.appendChild(element)
  }
  const css = buildProfileStylesheet(profiles, {
    scope,
    numbering: false,
    markdownStyles,
  })
  if (element.textContent !== css) {
    element.textContent = css
  }
  // The profile list is a plain property on the extension storage, so nothing watching it can see a
  // change. Anything that renders the profiles - the block gallery in the toolbar, for one - needs
  // telling, or it keeps showing whatever was there when it mounted. Opening a document changed the
  // profiles and left that gallery listing the defaults.
  editor.emit?.('profilesChanged', profiles)
}

const removeProfileStylesheet = (editor) => {
  if (typeof document === 'undefined') return
  const id = editor?.view?.dom?.getAttribute(PROFILE_STYLE_ATTR)
  if (!id) return
  document.querySelector(`style[${PROFILE_STYLE_ATTR}="${id}"]`)?.remove()
}
const TARGET_NODE_TYPES = new Set(['heading', 'image', 'table', 'paragraph'])

const normalizeText = (value) =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim()

const getLabels = () => ({
  heading: t('references.labels.section'),
  figure: t('references.labels.figure'),
  table: t('references.labels.table'),
  missing: t('references.missing'),
})

const getTargetType = (node) => {
  if (node.type.name === 'heading') {
    return 'heading'
  }
  if (node.type.name === 'paragraph') {
    return 'paragraph'
  }
  if (node.type.name === 'image') {
    return 'figure'
  }
  if (node.type.name === 'table') {
    return 'table'
  }
  if (node.type.name === 'footnoteReference') {
    return 'citation'
  }
  return null
}

const getTargetTitle = (node, targetType) => {
  // A table has no caption of its own any more, and its text content is every cell in it, which is
  // not a title. A cross-reference to a table shows its label.
  if (targetType === 'table') {
    return ''
  }
  if (targetType === 'citation') {
    return normalizeText(node.attrs.caption)
  }
  return normalizeText(node.textContent)
}

const getTargetId = (node, targetType) =>
  targetType === 'citation' ? node.attrs['data-fn-id'] : node.attrs.referenceId

const collectTargetDescriptors = (doc) => {
  const descriptors = []
  doc.descendants((node, pos) => {
    // Nothing inside a markdown block takes part in numbering or in the per-block profile system.
    // It is styled by the one markdown profile instead (ADR 0012, amendment 2). Skipping the whole
    // subtree is what gives `numberingProfileId` a single owner: an earlier attempt corrected these
    // nodes after the plan had written them, and the two writers overwrote each other forever.
    //
    // A heading in here is still a heading, so the contents still lists it. It simply has no label
    // and consumes no number, which is what the user chose when asked.
    if (node.type.name === 'markdownBlock') {
      return false
    }
    const targetType = getTargetType(node)
    if (!targetType || (targetType === 'figure' && node.attrs.inline)) {
      return
    }
    descriptors.push({
      pos,
      targetType,
      // A heading inside a table is a styled cell, not a section: it takes no number and consumes
      // none. The table itself is still numbered, and so is a figure in one of its cells - only the
      // heading's claim to be a section is refused. See `src/utils/heading-scope.js`.
      inTable: targetType === 'heading' && isInsideTable(doc, pos),
      // A paragraph in a cell that follows no profile yet starts on Table Text rather than Normal.
      inTableCell:
        targetType === 'paragraph' &&
        !node.attrs.numberingProfileId &&
        isInsideTable(doc, pos),
      targetId: getTargetId(node, targetType),
      number: node.attrs.referenceNumber,
      label: node.attrs.referenceLabel,
      numberingProfileId: node.attrs.numberingProfileId,
      numberStyle: node.attrs.numberStyle,
      numberTemplate: node.attrs.numberTemplate,
      level: node.attrs.level,
      fontFamily: node.attrs.fontFamily,
      fontSize: node.attrs.fontSize,
      fontWeight: node.attrs.fontWeight,
      lineHeight: node.attrs.lineHeight,
      marginTop: node.attrs.margin?.top,
      marginBottom: node.attrs.margin?.bottom,
      indent: node.attrs.indent,
      textAlign: node.attrs.textAlign,
      title: getTargetTitle(node, targetType),
    })
  })
  return descriptors
}

const createPlan = (doc, storage = {}, labels = getLabels()) =>
  buildReferencePlan(collectTargetDescriptors(doc), {
    createId: () => shortId(10),
    labels,
    enabled: storage.numberingEnabled !== false,
    styles: storage.styles || {},
    templates: storage.templates || {},
    profiles: storage.profiles || [],
  })

const hasDifferentValue = (attrs, name, value) =>
  String(attrs[name] ?? '') !== String(value ?? '')

// Older documents carry the profile's font on an inner textStyle mark as well as on the block, and a
// mark beats the block's class. Clearing just those two attributes lets the profile's rule through
// while leaving colour, highlight and the rest of the mark alone.
// A font family round-trips through CSS with quotes ("Times New Roman") while a profile stores it
// bare, so a plain string comparison would read every migrated paragraph as a deliberate override.
const sameStyleValue = (a, b) =>
  String(a ?? '')
    .replace(/["']/g, '')
    .trim()
    .toLowerCase() ===
  String(b ?? '')
    .replace(/["']/g, '')
    .trim()
    .toLowerCase()

// Node attribute paired with the profile field it would repeat.
const PROFILE_STYLE_ATTRS = [
  ['fontSize', 'fontSize'],
  ['fontWeight', 'fontWeight'],
  ['fontFamily', 'fontFamily'],
  ['lineHeight', 'lineHeight'],
  ['indent', 'indent'],
  ['textAlign', 'textAlign'],
]

const clearProfileFontMarks = (tr, schema, pos, node, profile = null) => {
  const textStyleType = schema.marks.textStyle
  if (!textStyleType || !node.content) return false
  let touched = false
  node.content.forEach((child, offset) => {
    if (!child.isText) return
    const existing = child.marks.find((m) => m.type === textStyleType)
    if (!existing) return
    // With a profile this is a migration: only a value that repeats the profile is a leftover. A
    // value that differs is a run the user styled deliberately, and it stays. Without a profile the
    // caller is applying a profile to the block, which clears the font outright.
    const sizeIsLeftover =
      existing.attrs.fontSize &&
      (!profile || sameStyleValue(existing.attrs.fontSize, profile.fontSize))
    const familyIsLeftover =
      existing.attrs.fontFamily &&
      (!profile || sameStyleValue(existing.attrs.fontFamily, profile.fontFamily))
    if (!sizeIsLeftover && !familyIsLeftover) return
    const attrs = { ...existing.attrs }
    if (sizeIsLeftover) attrs.fontSize = null
    if (familyIsLeftover) attrs.fontFamily = null
    const from = pos + 1 + offset
    const to = from + child.nodeSize
    const stillCarries = Object.values(attrs).some((v) => v !== null && v !== undefined && v !== '')
    tr.removeMark(from, to, textStyleType)
    if (stillCarries) {
      tr.addMark(from, to, textStyleType.create(attrs))
    }
    touched = true
  })
  return touched
}

/**
 * What `tr.setNodeMarkup(pos, undefined, attrs)` would do to the node at `pos`, as attribute steps:
 * one for each attribute whose value would change, and nothing else.
 *
 * The sync rewrites many blocks at once - on opening the writer's thesis, 1759 headings, captions and
 * numbered paragraphs, whose numbers and labels the file does not store. `setNodeMarkup` replaces a
 * block's opening and closing tokens, which is a change of range, and every plugin that follows each
 * step's ranges through all the steps after it - Tiptap's UniqueID, the break marks, the highlighting
 * - did that for 1759 steps against 1759: 2.3 s of the opening with the CPU slowed four times. An
 * attribute step changes no range. The node comes out the same: its attributes are worked out by its
 * type from the same values, as `setNodeMarkup` works them out, and its content and marks are
 * untouched.
 *
 * Except the node the selection is on - a cross-reference clicked, which selects it - which is
 * written with `setNodeMarkup`, as it always was. Its replaced opening token is what ProseMirror reads
 * as the selected node going, so the selection becomes a cursor beside it, and undo and redo bring
 * back a cursor; an attribute step would leave the reference selected. One node, so nothing is lost.
 */
const setNodeAttributes = (tr, pos, attrs) => {
  if (tr.selection instanceof NodeSelection && tr.selection.from === pos) {
    tr.setNodeMarkup(pos, undefined, attrs)
    return
  }
  const node = tr.doc.nodeAt(pos)
  if (!node) {
    return
  }
  const next = node.type.create(attrs).attrs
  for (const name of Object.keys(next)) {
    if (next[name] !== node.attrs[name]) {
      tr.setNodeAttribute(pos, name, next[name])
    }
  }
}

const applyTargetUpdates = (tr, updates) => {
  let changed = false
  updates.forEach((update) => {
    const node = tr.doc.nodeAt(update.pos)
    if (!node) {
      return
    }
    const attrs = { ...node.attrs }
    let nodeChanged = false
    if (update.targetType === 'citation') {
      if (hasDifferentValue(attrs, 'data-fn-id', update.targetId)) {
        attrs['data-fn-id'] = update.targetId
        nodeChanged = true
        changed = true
      }
    } else {
      if (hasDifferentValue(attrs, 'referenceId', update.targetId)) {
        attrs.referenceId = update.targetId
        nodeChanged = true
        changed = true
      }
      if (hasDifferentValue(attrs, 'referenceNumber', update.number)) {
        attrs.referenceNumber = update.number
        nodeChanged = true
        changed = true
      }
      if (hasDifferentValue(attrs, 'referenceLabel', update.label)) {
        attrs.referenceLabel = update.label
        nodeChanged = true
        changed = true
      }
      if (update.clearProfile) {
        // Images are containers, not numbered blocks. Older documents carry a profile id that was
        // assigned automatically by node type; drop it so it stops consuming a figure number.
        if (attrs.numberingProfileId !== null && attrs.numberingProfileId !== undefined) {
          attrs.numberingProfileId = null
          nodeChanged = true
          changed = true
        }
      } else if (
        update.numberingProfileId &&
        hasDifferentValue(attrs, 'numberingProfileId', update.numberingProfileId)
      ) {
        attrs.numberingProfileId = update.numberingProfileId
        nodeChanged = true
        changed = true
      }
      if (update.profile) {
        if (
          update.profile.template &&
          hasDifferentValue(attrs, 'numberTemplate', update.profile.template)
        ) {
          // If existing node attribute has explicit newline \n, preserve it unless profile also defines newline or is forced
          const isCurrentMultiline = attrs.numberTemplate && attrs.numberTemplate.includes('\n')
          const isProfileMultiline = update.profile.template.includes('\n')
          if (!isCurrentMultiline || isProfileMultiline) {
            attrs.numberTemplate = update.profile.template
            nodeChanged = true
            changed = true
          }
        }
        if (
          update.profile.style &&
          hasDifferentValue(attrs, 'numberStyle', update.profile.style)
        ) {
          attrs.numberStyle = update.profile.style
          nodeChanged = true
          changed = true
        }
        // Profile styling is no longer copied into node attributes. The block carries the profile's
        // class and the generated stylesheet supplies font, spacing, indent and alignment, so a
        // profile change is a rule change rather than a walk over every node. What remains in these
        // attributes is a genuine per-block override, and inline style rightly beats the class.
        //
        // Migration for documents written by the old force-write: an attribute that merely repeats
        // its profile's value is not an override, it is a leftover, and leaving it would let the old
        // value keep beating the class forever. A value that differs is the user's, and is kept.
        for (const [attr, field] of PROFILE_STYLE_ATTRS) {
          if (attrs[attr] === null || attrs[attr] === undefined) continue
          if (!sameStyleValue(attrs[attr], update.profile[field])) continue
          attrs[attr] = null
          nodeChanged = true
          changed = true
        }
        const marginTop = attrs.margin?.top
        const marginBottom = attrs.margin?.bottom
        const topIsLeftover =
          marginTop == null || sameStyleValue(marginTop, update.profile.marginTop)
        const bottomIsLeftover =
          marginBottom == null || sameStyleValue(marginBottom, update.profile.marginBottom)
        if (attrs.margin && topIsLeftover && bottomIsLeftover) {
          attrs.margin = null
          nodeChanged = true
          changed = true
        }
        if (clearProfileFontMarks(tr, tr.doc.type.schema, update.pos, node, update.profile)) {
          changed = true
        }
      }
    }
    if (nodeChanged) {
      setNodeAttributes(tr, update.pos, attrs)
    }
  })
  return changed
}

/**
 * Every cross-reference is brought up to date with the target it points at.
 *
 * The labels are looked up once for the whole document. They were looked up once per reference, four
 * translations each: on the writer's thesis, 117 references, about 470 translations for every
 * character typed - 360 ms of the 1.8 s a keystroke cost with the CPU slowed four times.
 *
 * The targets the references point at are kept in `storage.referencedTargets`, so that a keystroke
 * can tell whether the block it changed is shown inside a reference (`plainTextOnly`).
 */
const applyCrossReferenceUpdates = (tr, targets, labels = getLabels(), storage = null) => {
  const targetMap = new Map(targets.map((target) => [target.targetId, target]))
  const references = []
  tr.doc.descendants((node, pos) => {
    if (node.type.name === 'crossReference') {
      references.push({ node, pos })
    }
  })
  if (storage) {
    storage.referencedTargets = new Set(
      references.map(({ node }) => node.attrs.targetId).filter(Boolean),
    )
    storage.referencedLabels = JSON.stringify(labels)
  }

  let changed = false
  for (const { node, pos } of references) {
    const target = targetMap.get(node.attrs.targetId)
    const displayMode = node.attrs.displayMode || 'label'
    const nextAttrs = {
      ...node.attrs,
      targetType: target?.targetType || node.attrs.targetType || '',
      targetNumber: target?.number || '',
      targetText: target?.title || '',
      referenceText: getCrossReferenceText(target, displayMode, labels),
      missing: !target,
    }
    const shouldUpdate = Object.keys(nextAttrs).some((name) =>
      hasDifferentValue(node.attrs, name, nextAttrs[name]),
    )
    if (shouldUpdate) {
      setNodeAttributes(tr, pos, nextAttrs)
      changed = true
    }
  }
  return changed
}

const TEXT_TARGETS = new Set(['heading', 'paragraph'])

// A template that writes the block's own words into its label makes every word typed a change of
// label.
const titleInTemplate = (template) => String(template ?? '').includes('{title}')

// Font marks the sync takes off a block when they only repeat its profile (`clearProfileFontMarks`).
const carriesFontMark = (node) =>
  node.marks.some(
    (mark) =>
      mark.type.name === 'textStyle' && (mark.attrs.fontSize || mark.attrs.fontFamily),
  )

/**
 * True when a transaction only typed or deleted words inside one heading or paragraph, in a way the
 * sync cannot answer differently from the last time it ran.
 *
 * The sync walks the whole document - every heading, paragraph, figure, table and reference - and
 * compares the numbering it works out with what each block carries. On the writer's thesis that was
 * about 280 ms of the 1.8 s one character cost with the CPU slowed four times, and for a character
 * typed into a sentence the answer is always the same, because nothing in it depends on the words of
 * a block except in three places, each checked here:
 *
 * - a cross-reference shows its target's words, so a block some reference points at is not plain
 *   text (`storage.referencedTargets`, recorded by every sync, with the labels it used);
 * - a label template with `{title}` puts the block's words into its label;
 * - typed text carrying a font mark may be text the sync would strip of a font its profile repeats.
 *
 * Everything else that changes a number - a block added, removed, split, joined, restyled, a
 * reference inserted or deleted, a mark - is a step of another kind or crosses a block's edge, and
 * the sync runs for it as it always did.
 */
const plainTextOnly = (transaction, storage) => {
  const referenced = storage.referencedTargets
  if (!referenced) return false
  // The words a reference shows for "missing", "Figure" and the rest follow the language; after the
  // language changed, the next keystroke brings every reference up to date, as it always did.
  if (storage.referencedLabels !== JSON.stringify(getLabels())) return false
  const templates = [
    ...(storage.profiles || []).map((profile) => profile?.template),
    ...Object.values(storage.templates || {}),
  ]
  if (templates.some(titleInTemplate)) return false
  return transaction.steps.every((step, index) => {
    if (!(step instanceof ReplaceStep) || step.structure) return false
    const { slice } = step
    if (slice.openStart !== 0 || slice.openEnd !== 0) return false
    let words = true
    slice.content.forEach((node) => {
      if (!node.isText || carriesFontMark(node)) words = false
    })
    if (!words) return false
    const doc = transaction.docs[index]
    const $from = doc.resolve(step.from)
    const $to = doc.resolve(step.to)
    const block = $from.parent
    if (block !== $to.parent || !TEXT_TARGETS.has(block.type.name)) return false
    block.content.cut($from.parentOffset, $to.parentOffset).forEach((node) => {
      if (!node.isText) words = false
    })
    if (!words) return false
    if (titleInTemplate(block.attrs.numberTemplate)) return false
    return !referenced.has(block.attrs.referenceId)
  })
}

const createSyncTransaction = (state, storage) => {
  const { tr } = state
  const labels = getLabels()
  const { targets, updates } = createPlan(state.doc, storage, labels)
  const targetsChanged = applyTargetUpdates(tr, updates)
  const referencesChanged = applyCrossReferenceUpdates(tr, targets, labels, storage)
  storage.targets = targets
  if (!targetsChanged && !referencesChanged) {
    return null
  }
  tr.setMeta(SYNC_META, true)
  tr.setMeta('addToHistory', false)
  return tr
}

export const findActiveTarget = (state) => {
  if (!state) return null
  const { selection } = state
  if (
    selection instanceof NodeSelection &&
    selection.node?.type?.name === 'image' &&
    !selection.node.attrs.inline
  ) {
    return {
      node: selection.node,
      pos: selection.from,
      targetType: 'figure',
    }
  }

  const { $from } = selection
  if (!$from) return null
  const { depth: maxDepth } = $from
  for (let depth = maxDepth; depth > 0; depth -= 1) {
    const node = $from.node(depth)
    if (node.type.name === 'image') {
      if (node.attrs.inline) {
        continue
      }
      return {
        node,
        pos: $from.before(depth),
        targetType: 'figure',
      }
    }
  }
  return null
}

export const getTargetCaption = (target) =>
  normalizeText(target?.node.textContent)

const escapeSelector = (value) => {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value)
  }
  return String(value).replaceAll('"', '\\"')
}

const focusTargetElement = (editor, targetId, targetType) => {
  const escapedId = escapeSelector(targetId)
  const selector =
    targetType === 'citation'
      ? `[data-fn-id="${escapedId}"]`
      : `[data-reference-id="${escapedId}"]`
  const element = editor.view.dom.querySelector(selector)
  if (!element) {
    return false
  }
  element.scrollIntoView({
    behavior: 'smooth',
    block: 'center',
    inline: 'nearest',
  })
  return true
}

/**
 * The profile list, read without going through a command.
 *
 * A command would dispatch a transaction for a read, which is a loop when the caller is reactive.
 * The storage key differs by how the extension was registered, hence the fallbacks.
 */
export const getNumberingProfileList = (editor) => {
  const storage =
    editor?.storage?.documentReferences ||
    editor?.storage?.['document-references'] ||
    editor?.extensionStorage?.documentReferences ||
    editor?.extensionStorage?.['document-references'] ||
    null
  return Array.isArray(storage?.profiles) ? storage.profiles : []
}

export const CrossReference = Node.create({
  name: 'crossReference',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      targetId: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-target-id') || '',
      },
      targetType: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-target-type') || '',
      },
      displayMode: {
        default: 'label',
        parseHTML: (element) =>
          element.getAttribute('data-display-mode') || 'label',
      },
      targetNumber: {
        default: '',
        parseHTML: (element) =>
          element.getAttribute('data-target-number') || '',
      },
      targetText: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-target-text') || '',
      },
      referenceText: {
        parseHTML: (element) => element.textContent || '',
        default: '',
      },
      missing: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-missing') === 'true',
      },
    }
  },

  parseHTML() {
    // Ahead of the Link mark, whose rule is `a[href]` and matches this anchor too. At equal priority
    // the mark won, and a reference read back out of markup came in as **plain text wearing a link**
    // - it kept its words and lost its wiring, so it never renumbered again. Measured on a round
    // trip through `getHTML`: `heading,text,paragraph,text,crossReference` went in and
    // `heading,text,paragraph,text,text` came back.
    return [{ tag: 'a[data-type="cross-reference"]', priority: 100 }]
  },

  renderHTML({ HTMLAttributes }) {
    const {
      targetId,
      targetType,
      displayMode,
      targetNumber,
      targetText,
      referenceText,
      missing,
    } = HTMLAttributes
    return [
      'a',
      mergeAttributes(this.options.HTMLAttributes, {
        class: 'pdoc-cross-reference',
        'data-type': 'cross-reference',
        'data-target-id': targetId,
        'data-target-type': targetType,
        'data-display-mode': displayMode,
        'data-target-number': targetNumber,
        'data-target-text': targetText,
        'data-missing': missing ? 'true' : 'false',
        href: `#reference-${targetId}`,
        contenteditable: 'false',
      }),
      referenceText || getLabels().missing,
    ]
  },
})

const documentReferencesKey = new PluginKey('documentReferences')

/**
 * The number or label drawn before each labelled heading and paragraph, as widgets.
 *
 * Kept in the plugin's state and moved along with each transaction, and built anew only after one
 * that touched a labelled block - its label, its first marks, whether it is empty - or made one. A
 * widget says nothing about any other block, so a transaction that touched none leaves every widget
 * as it was, only moved. Built from scratch for every view update, as it was, this walked the whole
 * document, every text node included, after every character typed and every click.
 */
const headingNumberDecorations = (doc) => {
  const decorations = []
  doc.descendants((node, pos) => {
    // Not tables. The widget would be anchored inside the table, where the only thing a
    // table accepts is a row, and the label is not the user's text to begin with.
    if (!['heading', 'paragraph'].includes(node.type.name)) {
      return
    }
    const displayLabel = node.attrs.referenceLabel
    if (!displayLabel) {
      return
    }
    const {firstChild} = node
    const marks = firstChild?.marks || []
    const markKey = marks
      .map((m) => m.type.name + JSON.stringify(m.attrs))
      .join('-')
    const hasNewline = displayLabel.includes('\n')
    /**
     * A label with a line break, such as `BAB I` above a chapter's title, is drawn as a
     * block on its own line, as the stored file draws it - except while the block is
     * empty.
     *
     * An element nobody can edit, drawn as a block, with nothing after it on the line but
     * the caret, is a place Chrome will not type into: it moves the caret into the next
     * block first. So typing into an empty chapter heading - `#` and a space, or the
     * Title 1 card on an empty line - put the words in the paragraph below it, and the
     * heading stayed empty. A label without a line break is inline and never had this,
     * which is why `##` worked.
     *
     * While the block is empty the label is drawn inline instead, ending in a line break,
     * which leaves the caret on the next line exactly where the block would. Measured
     * against the block: the same height and the same place for the label, centred, left
     * or right aligned and with a first-line indent. An empty block has no text, so no
     * mark can give its label another font, the one case where the two would differ.
     * Once it holds text the label is a block again, since the text after it gives the
     * caret its place; the key below tells the two apart, so the label is drawn anew.
     */
    const drawnAsBlock = hasNewline && node.content.size > 0

    decorations.push(
      Decoration.widget(
        pos + 1,
        () => {
          const number = document.createElement('span')
          const lines = displayLabel.split('\n')

          if (drawnAsBlock) {
            number.className =
              'pdoc-heading-number pdoc-heading-number-block'
            number.style.display = 'block'
            number.style.width = '100%'
            number.style.marginBottom = '0'
            number.style.lineHeight = 'inherit'
          } else {
            number.className = 'pdoc-heading-number'
            if (hasNewline) {
              // The gap an inline number keeps from its text would land on the caret's
              // line, after the closing line break.
              number.style.marginRight = '0'
            }
          }

          number.contentEditable = 'false'

          if (!hasNewline) {
            number.textContent = displayLabel
          } else {
            number.textContent = ''
            lines.forEach((lineText, idx) => {
              if (idx > 0) {
                number.appendChild(document.createElement('br'))
              }
              if (lineText) {
                const lineSpan = document.createElement('span')
                lineSpan.textContent = lineText
                number.appendChild(lineSpan)
              }
            })
            // Drawn inline, the label must end the line itself, as a block does: a
            // template whose last line is not empty would otherwise have the caret
            // continue on it.
            if (!drawnAsBlock && lines[lines.length - 1]) {
              number.appendChild(document.createElement('br'))
            }
          }

          for (const mark of marks) {
            if (mark.type.name === 'textStyle') {
              if (mark.attrs.fontFamily) {
                number.style.fontFamily = mark.attrs.fontFamily
              }
              if (mark.attrs.fontSize) {
                number.style.fontSize = mark.attrs.fontSize
              }
              if (mark.attrs.color) {
                number.style.color = mark.attrs.color
              }
              if (mark.attrs.lineHeight) {
                number.style.lineHeight = mark.attrs.lineHeight
              }
            }
            if (mark.type.name === 'bold') {
              number.style.fontWeight = 'bold'
            }
            if (mark.type.name === 'italic') {
              number.style.fontStyle = 'italic'
            }
          }

          return number
        },
        {
          key: `heading-number-${node.attrs.referenceId}-${node.attrs.numberingProfileId || ''}-${displayLabel}-${markKey}-${drawnAsBlock ? 'block' : 'inline'}`,
          side: -1,
        },
      ),
    )
  })
  return DecorationSet.create(doc, decorations)
}

const isLabelledBlock = (node) =>
  ['heading', 'paragraph'].includes(node.type.name) &&
  !!node.attrs.referenceLabel

export const DocumentReferences = Extension.create({
  name: 'documentReferences',

  addStorage() {
    return {
      targets: [],
      numberingEnabled: true,
      styles: {
        heading: 'numeric',
        figure: 'numeric',
        table: 'numeric',
      },
      templates: {
        heading: '{number}',
        figure: '{label} {number}',
        table: '{label} {number}',
      },
      profiles: defaultProfiles(),
      // Markdown styling is its own group, not a profile. See `src/utils/markdown-styles.js`.
      markdownStyles: defaultMarkdownStyles(),
    }
  },

  addGlobalAttributes() {
    return [
      {
        types: [...TARGET_NODE_TYPES],
        attributes: {
          referenceId: {
            default: null,
            parseHTML: (element) =>
              element.getAttribute('data-reference-id') || null,
            renderHTML: ({ referenceId }) =>
              referenceId
                ? {
                    'data-reference-id': referenceId,
                  }
                : {},
          },
          referenceNumber: {
            default: null,
            parseHTML: (element) =>
              element.getAttribute('data-reference-number') || null,
            // Derived from the profile and the node's position, recomputed on every sync, and in a
            // stored file rendered by the stylesheet's counters. Parsed for older documents, never
            // written back.
            renderHTML: () => ({}),
          },
          referenceLabel: {
            default: null,
            parseHTML: (element) =>
              element.getAttribute('data-reference-label') || null,
            renderHTML: () => ({}),
          },
          numberingProfileId: {
            default: null,
            // The class is the profile, so it is also how the profile is read back. The old data
            // attribute is still parsed, for documents written before this change.
            parseHTML: (element) =>
              profileIdFromClass(element.getAttribute('class')) ||
              element.getAttribute('data-numbering-profile-id') ||
              null,
            renderHTML: ({ numberingProfileId }) => {
              if (!numberingProfileId) return {}
              const attrs = { class: profileClassName(numberingProfileId) }
              // An id the class cannot round-trip keeps the attribute, or it would be lost on reload.
              if (!classCarriesProfileId(numberingProfileId)) {
                attrs['data-numbering-profile-id'] = numberingProfileId
              }
              return attrs
            },
          },
          numberStyle: {
            default: null,
            parseHTML: (element) =>
              element.getAttribute('data-number-style') || null,
            renderHTML: () => ({}),
          },
          fontSize: {
            default: null,
            parseHTML: (element) => element.style.fontSize || null,
            renderHTML: () => ({}),
          },
          fontWeight: {
            default: null,
            parseHTML: (element) => element.style.fontWeight || null,
            renderHTML: () => ({}),
          },
          numberTemplate: {
            default: null,
            parseHTML: (element) =>
              element.getAttribute('data-number-template') || null,
            renderHTML: () => ({}),
          },
          fontFamily: {
            default: null,
            parseHTML: (element) => element.style.fontFamily || null,
            renderHTML: () => ({}),
          },
          indent: {
            default: null,
            parseHTML: (element) => {
              if (element.style.textIndent) {
                const match = element.style.textIndent.match(/^([\d.]+)\s*em$/i)
                if (match) return Math.round(parseFloat(match[1]) / 2)
              }
              return null
            },
            renderHTML: () => ({}),
          },
          textAlign: {
            default: null,
            parseHTML: (element) => element.style.textAlign || null,
            renderHTML: () => ({}),
          },
          style: {
            default: null,
            parseHTML: (element) => element.getAttribute('style') || null,
            renderHTML: (attributes) => {
              const styles = []
              if (attributes.fontFamily) {
                styles.push(`font-family: ${attributes.fontFamily}`)
              }
              if (attributes.fontSize) {
                styles.push(`font-size: ${attributes.fontSize}`)
              }
              if (attributes.fontWeight) {
                styles.push(`font-weight: ${attributes.fontWeight}`)
              }
              if (attributes.lineHeight) {
                styles.push(`line-height: ${attributes.lineHeight}`)
              }
              if (attributes.indent && Number(attributes.indent) > 0) {
                styles.push(`text-indent: ${Number(attributes.indent) * 2}em`)
              }
              if (attributes.textAlign) {
                styles.push(`text-align: ${attributes.textAlign}`)
              }
              if (attributes.margin?.bottom) {
                styles.push(`margin-bottom: ${attributes.margin.bottom}`)
              }
              if (styles.length === 0) {
                return {}
              }
              return { style: styles.join('; ') }
            },
          },
        },
      },
    ]
  },

  onCreate() {
    try {
      const savedProfiles = typeof localStorage !== 'undefined' ? localStorage.getItem('practicaldocs:profiles') : null
      if (savedProfiles) {
        const parsed = JSON.parse(savedProfiles)
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.storage.profiles = withBuiltInProfiles(parsed)
        }
      }
    } catch {}
    // Unconditional: a fresh editor with no saved profiles still needs the defaults on screen.
    syncProfileStylesheet(this.editor, this.storage.profiles, this.storage.markdownStyles)
    setTimeout(() => {
      if (!this.editor.isDestroyed) {
        this.editor.commands.syncDocumentReferences({ firstPass: true })
      }
    }, 0)
  },

  onDestroy() {
    removeProfileStylesheet(this.editor)
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: documentReferencesKey,
        appendTransaction: (transactions, oldState, newState) => {
          if (transactions.some((tr) => tr.getMeta(SYNC_META))) {
            return null
          }
          const changes = transactions.filter((transaction) => transaction.docChanged)
          if (changes.length === 0) {
            return null
          }
          if (changes.every((transaction) => plainTextOnly(transaction, this.storage))) {
            return null
          }
          return createSyncTransaction(newState, this.storage)
        },
        state: {
          init: (_config, state) => headingNumberDecorations(state.doc),
          apply: (tr, decorations) => {
            if (!tr.docChanged) {
              return decorations
            }
            if (transactionTouches(tr, isLabelledBlock)) {
              return headingNumberDecorations(tr.doc)
            }
            return decorations.map(tr.mapping, tr.doc)
          },
        },
        props: {
          decorations: (state) => documentReferencesKey.getState(state),
          handleClickOn: (view, pos, node, nodePos, event) => {
            if (node.type.name !== 'crossReference') {
              return false
            }
            event.preventDefault()
            const { selection } = view.state
            if (
              selection instanceof NodeSelection &&
              selection.from === nodePos
            ) {
              return focusTargetElement(
                this.editor,
                node.attrs.targetId,
                node.attrs.targetType,
              )
            }
            this.editor.chain().setNodeSelection(nodePos).run()
            return true
          },
        },
      }),
    ]
  },

  addCommands() {
    return {
      // Pure reads. Every command dispatches its transaction unless it says otherwise - see
      // CommandManager in @tiptap/core - so a command that only reads still puts a transaction
      // through the view. Called from anything reactive, that is a loop: dispatch, state changes,
      // the reader runs again, dispatch. It hung the editor when the contents profile picker read
      // the list from a computed.
      getNumberingProfiles:
        (callback) =>
        ({ tr }) => {
          callback?.(this.storage.profiles)
          tr.setMeta('preventDispatch', true)
          return true
        },
      addNumberingProfile:
        (profile) =>
        ({ state, dispatch }) => {
          // Everything the dialog set is kept, and only the fields a profile cannot do without are
          // defaulted. Listing the style fields one by one silently dropped the two that were added
          // later, `indent` and `textAlign`, so a new profile could not turn indentation off or
          // choose its own alignment - it came out looking like the profile it was made to differ
          // from. An empty template is also a choice, meaning "number it but show nothing", so it
          // is no longer replaced by the default.
          const newProfile = {
            ...profile,
            id: profile.id || `profile-${shortId(8)}`,
            name: profile.name || 'New Profile',
            enabled: profile.enabled !== false,
            style: profile.style || 'numeric',
            template: profile.template ?? '{number}',
            targetType: profile.targetType || 'heading',
            // Only a heading has a level. A paragraph profile was being given `level: 1` as well,
            // which makes it compare equal to Title 1 wherever a card is matched by level - the
            // user's own `Normal-noindent` carries it.
            level: profile.targetType === 'heading' ? profile.level || 1 : undefined,
          }
          this.storage.profiles = [...this.storage.profiles, newProfile]
          syncProfileStylesheet(this.editor, this.storage.profiles, this.storage.markdownStyles)
          try {
            localStorage.setItem('practicaldocs:profiles', JSON.stringify(this.storage.profiles))
          } catch {}
          const tr = createSyncTransaction(state, this.storage)
          if (tr) dispatch?.(tr)
          return true
        },
      updateNumberingProfile:
        (id, updates) =>
        ({ state, dispatch }) => {
          let updatedProfile = null
          this.storage.profiles = this.storage.profiles.map((p) => {
            if (p.id === id) {
              updatedProfile = { ...p, ...updates }
              return updatedProfile
            }
            return p
          })
          syncProfileStylesheet(this.editor, this.storage.profiles, this.storage.markdownStyles)
          try {
            localStorage.setItem('practicaldocs:profiles', JSON.stringify(this.storage.profiles))
          } catch {}

          const { tr } = state
          if (updatedProfile) {
            state.doc.descendants((node, pos) => {
              // Only the blocks that follow this profile. Matching by node type and level as well
              // meant editing any profile moved every block of that type onto it: one edit to a
              // paragraph profile put every paragraph in the document under it, and the whole
              // document took that profile's font and alignment. A block that follows no profile
              // yet is left to the sync below, which gives it the default for its type.
              const isMatch = node.attrs?.numberingProfileId === id

              if (isMatch) {
                const nextAttrs = {
                  ...node.attrs,
                  numberingProfileId: id,
                }
                if (updatedProfile.template !== undefined) {
                  nextAttrs.numberTemplate = updatedProfile.template
                }
                if (updatedProfile.style !== undefined) {
                  nextAttrs.numberStyle = updatedProfile.style
                }
                // Styling comes from the profile's CSS rule now, so editing a profile does not
                // touch a single node. Nothing is copied into node attributes, and nothing is pushed
                // into textStyle marks either - a mark would beat the class and freeze the old font
                // into the text.
                tr.setNodeMarkup(pos, undefined, nextAttrs)
              }
            })
          }
          const planTr = createSyncTransaction(state, this.storage)
          if (planTr) {
            dispatch?.(planTr)
          } else {
            tr.setMeta(SYNC_META, true)
            tr.setMeta('addToHistory', false)
            dispatch?.(tr)
          }
          return true
        },
      deleteNumberingProfile:
        (id) =>
        ({ state, dispatch }) => {
          this.storage.profiles = this.storage.profiles.filter(
            (p) => p.id !== id,
          )
          syncProfileStylesheet(this.editor, this.storage.profiles, this.storage.markdownStyles)
          try {
            localStorage.setItem('practicaldocs:profiles', JSON.stringify(this.storage.profiles))
          } catch {}
          // The blocks that followed the deleted profile are released here, so they fall back to the
          // default for their type. Doing it at deletion keeps the sync free to treat a name it
          // cannot resolve as a list that is not ready, rather than as a profile that is gone.
          const { tr } = state
          let released = false
          state.doc.descendants((node, pos) => {
            if (node.attrs?.numberingProfileId !== id) return
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              numberingProfileId: null,
            })
            released = true
          })
          if (released) {
            dispatch?.(tr)
            return true
          }
          const syncTr = createSyncTransaction(state, this.storage)
          if (syncTr) dispatch?.(syncTr)
          return true
        },
      /**
       * Put every block the selection covers under a profile.
       *
       * **What a block is here**, because it is not obvious from the saved file: a block is a node of
       * one of the four types in `TARGET_NODE_TYPES` - `paragraph`, `heading`, `image`, `table` -
       * wherever it sits in the tree. It is **not** "a direct child of `.pdoc-document`". A paragraph
       * inside a table cell is a paragraph like any other, which is why a profile lands on it and why
       * the class comes out on the `<p>` in the saved file rather than on the cell.
       *
       * With a cursor and no selection, the nearest such node enclosing it. With anything selected,
       * **every** matching node the selection covers - which is what makes a table work: a cell
       * selection carries one range per cell, so the paragraphs in all of them are found together.
       * Before this, only the one node under `$from` was touched, so selecting a whole table and
       * choosing a profile styled a single cell.
       */
      applyNumberingProfile:
        (profileId) =>
        ({ state, dispatch }) => {
          const { selection } = state
          const { $from } = selection
          const profile = this.storage.profiles.find((p) => p.id === profileId)

          // Which node types a profile can sit on: the blocks a writer types into, and nothing
          // else. A figure and a table profile belong to the **caption** the writer wrote, not to
          // the image or the table itself - those are containers and are never numbered. Without
          // this list, dragging across a table and choosing a profile would also stamp it on the
          // table node, which is not a block anyone typed.
          const wanted = ['paragraph', 'heading']

          const found = []
          const seen = new Set()
          const collect = (node, pos) => {
            if (!wanted.includes(node.type.name) || seen.has(pos)) return
            seen.add(pos)
            found.push({ pos, node })
          }

          if (selection.empty) {
            for (let { depth } = $from; depth >= 0; depth -= 1) {
              const node = $from.node(depth)
              if (TARGET_NODE_TYPES.has(node.type.name)) {
                found.push({ pos: $from.before(depth), node })
                break
              }
            }
          } else {
            // `ranges` rather than from/to: a cell selection is several disjoint ranges, one per
            // cell, and reading only `from`/`to` would sweep everything between them as well.
            for (const range of selection.ranges) {
              state.doc.nodesBetween(range.$from.pos, range.$to.pos, collect)
            }
            // A whole node selected - an image, a table - is a range of one node that `nodesBetween`
            // reports, but only if its type is wanted. Fall back to the enclosing block so that
            // choosing a profile with something selected never silently does nothing.
            if (found.length === 0) {
              for (let { depth } = $from; depth >= 0; depth -= 1) {
                const node = $from.node(depth)
                if (TARGET_NODE_TYPES.has(node.type.name)) {
                  found.push({ pos: $from.before(depth), node })
                  break
                }
              }
            }
          }

          if (found.length === 0) {
            return false
          }
          const { tr } = state

          for (const { pos: targetPos, node: targetNode } of found) {
            const nextAttrs = {
              ...targetNode.attrs,
              numberingProfileId: profileId,
            }
            if (profile) {
              if (profile.template !== undefined && profile.template !== '') {
                nextAttrs.numberTemplate = profile.template
              }
              if (profile.style !== undefined && profile.style !== '') {
                nextAttrs.numberStyle = profile.style
              }
              // Applying a profile means "this block follows that profile", so any per-block
              // override the user had set is cleared and the profile's rule shows through. Writing
              // the profile's values in here would recreate the overrides this change exists to
              // remove.
              nextAttrs.lineHeight = null
              nextAttrs.fontSize = null
              nextAttrs.fontWeight = null
              nextAttrs.fontFamily = null
              nextAttrs.indent = null
              nextAttrs.textAlign = null
              nextAttrs.margin = null
            }
            // Mapped, because earlier writes in this same transaction may have moved later positions.
            const at = tr.mapping.map(targetPos)
            tr.setNodeMarkup(at, undefined, nextAttrs)
            if (profile) {
              clearProfileFontMarks(tr, state.schema, at, targetNode)
            }

            if (
              profile &&
              (profile.targetType === 'paragraph' || profile.fontWeight === 'normal')
            ) {
              const boldMarkType = state.schema.marks.bold
              if (boldMarkType && targetNode.nodeSize > 2) {
                tr.removeMark(at + 1, at + targetNode.nodeSize - 1, boldMarkType)
              }
            }
          }

          const labels = getLabels()
          const { targets, updates } = createPlan(tr.doc, this.storage, labels)
          applyTargetUpdates(tr, updates)
          applyCrossReferenceUpdates(tr, targets, labels, this.storage)
          this.storage.targets = targets
          tr.setMeta(SYNC_META, true)
          tr.setMeta('addToHistory', false)
          dispatch?.(tr)
          return true
        },
      toggleAutomaticNumbering:
        (enabled) =>
        ({ state, dispatch }) => {
          const nextState =
            typeof enabled === 'boolean'
              ? enabled
              : !this.storage.numberingEnabled
          this.storage.numberingEnabled = nextState
          const tr = createSyncTransaction(state, this.storage)
          if (tr) {
            dispatch?.(tr)
          } else {
            const emptyTr = state.tr.setMeta(SYNC_META, true)
            emptyTr.setMeta('addToHistory', false)
            dispatch?.(emptyTr)
          }
          return true
        },
      setNumberingConfig:
        (config = {}) =>
        ({ state, dispatch }) => {
          if (typeof config.enabled === 'boolean') {
            this.storage.numberingEnabled = config.enabled
          }
          if (config.styles) {
            this.storage.styles = { ...this.storage.styles, ...config.styles }
          }
          if (config.templates) {
            this.storage.templates = {
              ...this.storage.templates,
              ...config.templates,
            }
          }
          if (config.markdownStyles) {
            this.storage.markdownStyles = withMarkdownStyleDefaults(
              config.markdownStyles,
            )
            syncProfileStylesheet(
              this.editor,
              this.storage.profiles,
              this.storage.markdownStyles,
            )
          }
          if (Array.isArray(config.profiles)) {
            // Through the merge, not straight in. Opening a document used to replace the list
            // outright, so a built-in added after that document was saved disappeared the moment it
            // was opened - which is how the Table of Contents profile became impossible to find.
            this.storage.profiles = withBuiltInProfiles(config.profiles)
            syncProfileStylesheet(
              this.editor,
              this.storage.profiles,
              this.storage.markdownStyles,
            )
          }
          const tr = createSyncTransaction(state, this.storage)
          if (tr) {
            dispatch?.(tr)
          } else {
            const emptyTr = state.tr.setMeta(SYNC_META, true)
            emptyTr.setMeta('addToHistory', false)
            dispatch?.(emptyTr)
          }
          return true
        },
      getNumberingConfig:
        (callback) =>
        () => {
          callback?.({
            enabled: this.storage.numberingEnabled !== false,
            styles: { ...this.storage.styles },
            templates: { ...this.storage.templates },
            profiles: [...this.storage.profiles],
          })
          return true
        },
      syncDocumentReferences:
        ({ firstPass = false } = {}) =>
        ({ state, dispatch }) => {
          const tr = createSyncTransaction(state, this.storage)
          if (!tr) {
            return false
          }
          if (firstPass) {
            tr.setMeta(REFERENCES_FIRST_PASS_META, true)
          }
          dispatch?.(tr)
          return true
        },
      getReferenceTargets:
        (callback) =>
        ({ state }) => {
          const { targets } = createPlan(state.doc, this.storage)
          this.storage.targets = targets
          callback?.(
            targets.map((target) => ({
              ...target,
              optionLabel: getReferenceTargetOptionLabel(target),
            })),
          )
          return true
        },
      insertCrossReference:
        ({ targetId, displayMode = 'label' }) =>
        ({ commands, state }) => {
          const { targets } = createPlan(state.doc, this.storage)
          const target = targets.find((item) => item.targetId === targetId)
          if (!target) {
            return false
          }
          return commands.insertContent({
            type: 'crossReference',
            attrs: {
              targetId: target.targetId,
              targetType: target.targetType,
              displayMode,
              targetNumber: target.number,
              targetText: target.title,
              referenceText: getCrossReferenceText(
                target,
                displayMode,
                getLabels(),
              ),
              missing: false,
            },
          })
        },
      setReferenceCaption:
        (caption) =>
        ({ state, dispatch }) => {
          const target = findActiveTarget(state)
          if (!target) {
            return false
          }
          const normalizedCaption = normalizeText(caption)
          const { tr } = state
          const content = normalizedCaption
            ? Fragment.from(state.schema.text(normalizedCaption))
            : Fragment.empty
          const image = target.node.type.create(
            {
              ...target.node.attrs,
              showTitle: true,
            },
            content,
            target.node.marks,
          )
          tr.replaceWith(target.pos, target.pos + target.node.nodeSize, image)
          dispatch?.(tr)
          return true
        },
      getActiveReferenceCaption:
        (callback) =>
        ({ state, tr }) => {
          const target = findActiveTarget(state)
          tr.setMeta('preventDispatch', true)
          callback?.(
            target
              ? {
                  targetType: target.targetType,
                  caption: getTargetCaption(target),
                }
              : null,
          )
          return !!target
        },
      focusReferenceTarget:
        ({ targetId, targetType }) =>
        () =>
          focusTargetElement(this.editor, targetId, targetType),
    }
  },
})
