/**
 * What the Cross-reference dialog offers as a target.
 *
 * The reference plan keeps a record of every block that could carry a number - every heading, every
 * paragraph, every block image, every table, every citation - because the numbering has to see all of
 * them to count. The dialog listed that record as it was, so its Target list offered every paragraph
 * of the document, every table cell, the table itself under its id, and every empty line under its
 * id. A reference to most of them reads nothing a reader can use: a table carries no label of its own
 * (adr/0017), so a reference to one printed the missing-target text.
 *
 * What it offers:
 *
 * - **Every heading that is a section** - numbered or not. The writer chose this on 2026-12-01: a
 *   chapter whose numbering is off, such as a preface or the bibliography, is referred to by its
 *   title. A heading inside a table is a styled cell, not a section (adr/0023), and is not offered.
 *   The rule is `headingIsSection`, the one the contents and the numbering read.
 * - **Every block that carries a label** - a caption the writer gave the Figure or the Table profile,
 *   or any profile that numbers it. The number belongs on the caption, not on the image or the table
 *   (adr/0017), so the caption is what a reference to a figure or a table points at.
 * - **Every citation.**
 *
 * A target with neither a label nor any text has nothing to show in the list or in a reference, and
 * is left out whatever it is.
 */
// Relative, not the '@/' alias: this module is unit tested under plain Node, which has no alias.
import { headingIsSection } from './heading-scope.js'

const asText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

export const isOfferedReferenceTarget = (target, doc) => {
  const label = asText(target?.label)
  const title = asText(target?.title)
  if (!label && !title) {
    return false
  }
  switch (target.targetType) {
    case 'heading':
      return headingIsSection(doc, target.pos)
    case 'citation':
      return true
    case 'paragraph':
      return Boolean(label)
    default:
      // A figure and a table are containers: what carries their number is the caption.
      return false
  }
}

/**
 * How a target reads in the list: its label and its title, as one line. A heading's template may end
 * its label in a line break - `BAB {number}` and a newline puts the title under the number - and the
 * list showed that break as a space before the colon, `BAB I : Pendahuluan`.
 */
export const referenceTargetOptionLabel = (target) => {
  const label = asText(target?.label)
  const title = asText(target?.title)
  return label && title ? `${label}: ${title}` : title || label || String(target?.targetId ?? '')
}

export const offeredReferenceTargets = (targets, doc) =>
  (Array.isArray(targets) ? targets : [])
    .filter((target) => isOfferedReferenceTarget(target, doc))
    .map((target) => ({ ...target, optionLabel: referenceTargetOptionLabel(target) }))
