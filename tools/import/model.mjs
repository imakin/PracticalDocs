/**
 * What both readers produce and the writer consumes: a document as blocks and runs.
 *
 *   document  { title, firstSection, pageNumber, styles, blocks, notes, assets, report }
 *   block     paragraph | table | section | toc
 *   paragraph { kind: 'paragraph', role: 'body' | 'heading' | 'caption', level, captionOf,
 *               styleKey, para, runs, list, numberText, source }
 *   run       { kind: 'text', text, style } | { kind: 'br' } | { kind: 'note', id }
 *             | { kind: 'math', latex, display } | { kind: 'xref', targetId, targetType, mode, text }
 *             | { kind: 'image', asset, width, height, floating } | { kind: 'pageBreak' }
 *   table     { kind: 'table', columns: [px], rows: [{ header, cells: [{ colspan, rowspan,
 *               background, borders, blocks }] }] }
 *   section   { kind: 'section', section } - the start of a section that opens a new page
 *   toc       { kind: 'toc' }
 *
 * `para` is a paragraph's effective formatting: { align, lineHeight, marginTop, marginBottom,
 * indent } with spacing in points and lineHeight a multiple (number) or points ({ pt }).
 * A run's `style` is { bold, italic, underline, strike, vertAlign, fontFamily, fontSize, color,
 * background, letterSpacing, href }.
 *
 * `styles` holds the source styles the writer turns into profiles, by key: `normal`, `heading1`..
 * `heading6`, `caption`, and one per other paragraph style in use. Each is { name, para, run }.
 */

/**
 * What an import dropped or changed, so nothing is lost without saying so. One entry per kind, with
 * how often it happened and where first.
 */
export class Report {
  constructor() {
    this.entries = new Map()
  }

  // Each kind of loss once, with how often, where first, and every place it was found (`places`).
  add(key, message, where = null) {
    const entry = this.entries.get(key)
    if (entry) {
      entry.count += 1
      if (where !== null) entry.places.push(where)
      return
    }
    this.entries.set(key, { key, message, count: 1, first: where, places: where === null ? [] : [where] })
  }

  list() {
    return [...this.entries.values()]
  }
}

// The kinds of loss, worded once. The key is what tests and the JSON output use.
export const LOSSES = {
  equationPart: 'parts of equations the converter has no rule for, kept as their text',
  equationPicture: 'equations from the old Equation Editor kept as the picture Word drew of them',
  textBox: 'text boxes dropped',
  shape: 'shapes and drawings dropped',
  chart: 'charts dropped',
  smartArt: 'SmartArt diagrams dropped',
  object: 'embedded objects dropped',
  comment: 'comments dropped: the editor has no comments',
  trackedInsertion: 'tracked insertions accepted',
  trackedDeletion: 'tracked deletions dropped (changes accepted)',
  headerFooter: 'header and footer content other than the page number line dropped; the editor\'s header and footer hold only the page number',
  firstPageNumber: 'no page number on a first page only: the editor numbers every page or none',
  evenOddPages: 'different headers and footers on even and odd pages dropped',
  continuousSection: 'layout changes at continuous section breaks dropped: an editor section starts on a new page',
  columns: 'multi-column layout dropped',
  columnsFlow: 'text in columns no longer flows from one column into the next; each column holds its own part',
  columnsEstimated: 'columns shared out by estimated length: LibreOffice could not measure their text',
  bandsNotMeasured: 'headers and footers not laid out by LibreOffice: the margins are estimated from their text',
  columnBreak: 'column breaks outside columns dropped',
  leftIndent: 'left, right and hanging indents outside lists dropped: the editor indents only a first line',
  endnote: 'endnotes listed with the footnotes and numbered with them: the editor has one list of notes',
  hiddenText: 'hidden text left out: nothing on an editor page is hidden',
  smallCaps: 'small capitals shown as ordinary letters: the editor has no small capitals',
  internalLink: 'links to places in the document kept as text: the editor links to its headings and captions only',
  metafile: 'EMF and WMF pictures converted to PNG',
  metafileKept: 'EMF and WMF pictures kept as they are; a browser cannot show them',
  pictureMissing: 'pictures whose file is missing from the document dropped',
  floatingPicture: 'floating pictures put on a line of their own, the text no longer around them',
  noteContent: 'tables and pictures inside footnotes kept as text',
  tocEntries: 'tables of contents replaced by the editor\'s own',
  index: 'indexes and lists of figures or tables dropped',
  listMarker: 'list markers the editor cannot spell drawn its own way',
  unboldInBold: 'text set not bold inside a bold style shown bold',
  textWrap: 'text no longer wraps round floating pictures and boxes; each sits at its anchor',
  objectPicture: 'embedded objects shown as the picture the document keeps of them',
  drawingDropped: 'drawings dropped: LibreOffice, which draws them as pictures, is not installed',
  numberDiffers: 'numbers the editor draws differently from the source',
  fieldsAsText: 'fields the editor has no node for kept as the text they showed (page references, dates): they no longer update',
  cellAlignment: "vertical alignment and text direction in table cells dropped: the editor's cells have neither",
  tableAlignment: 'table alignment and indent dropped; tables start at the left margin',
  paragraphBorder: 'paragraph borders and shading dropped: the editor has neither',
  dropCap: 'drop capitals shown as ordinary letters: the editor has none',
  tabStops: 'tab stop positions dropped; tabs are kept as tab characters',
  underlineStyle: 'double, dotted and wavy underlines shown as single ones: the editor has one underline',
  textEffects: 'shadow, outline, emboss and engrave effects dropped: the editor has none',
  pageDecoration: 'page borders dropped: the editor has none',
  deepHeading: 'heading levels 7 to 9 shown as level 6: the editor has six levels',
  noteMark: 'custom footnote marks shown as numbers: the editor numbers every footnote',
  indentRounded: 'first-line indents rounded to the editor\'s 2em steps',
}

export const EMPTY_PARA = () => ({
  align: null,
  lineHeight: null,
  marginTop: null,
  marginBottom: null,
  indent: null,
})

export const EMPTY_RUN = () => ({
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  vertAlign: null,
  fontFamily: null,
  fontSize: null,
  color: null,
  background: null,
  letterSpacing: null,
  caps: false,
  smallCaps: false,
  hidden: false,
})

/** Later properties win where they are set; unset ones (null, undefined) leave the earlier. */
export const merge = (base, over) => {
  const out = { ...base }
  for (const [key, value] of Object.entries(over || {})) {
    if (value !== null && value !== undefined) out[key] = value
  }
  return out
}

/** A short id the editor uses for footnotes and page breaks: lower-case letters and digits. */
export const idMaker = (length) => {
  let n = 0
  const used = new Set()
  return () => {
    for (;;) {
      n += 1
      const id = (n * 2654435761 >>> 0).toString(36).padStart(length, '0').slice(-length)
      if (!used.has(id)) {
        used.add(id)
        return id
      }
    }
  }
}
