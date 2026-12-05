/**
 * Numbers that follow edits: the source's heading, caption and cross-reference numbers become the
 * editor's own numbering, so the imported document numbers itself as one made in PracticalDocs does.
 *
 * - A heading level the source numbers switches on its profile, with a numeral style and a template
 *   that reproduce the source's numbers ("BAB {number}", "{number}."); the number leaves the text.
 * - A caption numbered by a SEQ field (or a text:sequence, or plain "Tabel 1:" text) gives the Figure
 *   or Table profile its template ("Gambar {h1}.{number}"); the number leaves the text.
 * - A REF field (or an ODF reference) to a heading or a caption becomes the editor's cross-reference.
 *
 * Then the editor's own numbering is worked out here, as src/utils/document-references.js does it,
 * and every number compared with the one the source shows. Each difference is reported.
 */
import { LOSSES } from './model.mjs'

// Word's numeral formats, as the editor's profile styles (src/utils/profile-stylesheet.js).
const PROFILE_STYLE = {
  decimal: 'numeric',
  upperRoman: 'roman-upper',
  lowerRoman: 'roman-lower',
  upperLetter: 'alpha-upper',
  lowerLetter: 'alpha-lower',
}
const SEQ_STYLE = { ARABIC: 'numeric', ROMAN: 'roman-upper', roman: 'roman-lower', ALPHABETIC: 'alpha-upper', alphabetic: 'alpha-lower' }

// The editor's numerals (formatSingleNumber, getNextHeadingNumber).
const roman = (n, upper) => {
  const table = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
  let out = ''
  let rest = n
  for (const [value, letters] of table) {
    while (rest >= value) {
      out += letters
      rest -= value
    }
  }
  return upper ? out.toUpperCase() : out
}
const alphabet = (n, upper) => {
  let out = ''
  let rest = n
  while (rest > 0) {
    rest -= 1
    out = String.fromCharCode(97 + (rest % 26)) + out
    rest = Math.floor(rest / 26)
  }
  return upper ? out.toUpperCase() : out
}
export const formatSingleNumber = (n, style = 'numeric') => {
  if (n < 1) return String(n)
  if (style === 'roman-upper') return roman(n, true)
  if (style === 'roman-lower') return roman(n, false)
  if (style === 'alpha-upper') return alphabet(n, true)
  if (style === 'alpha-lower') return alphabet(n, false)
  return String(n)
}

// A list item's number as the editor writes it (formatOrderedValue, src/extensions/list-item/utils.js).
const LIST_STYLE = { 'lower-roman': 'roman-lower', 'upper-roman': 'roman-upper', 'lower-latin': 'alpha-lower', 'upper-latin': 'alpha-upper' }
export const listNumber = (value, type) => {
  if (type === 'decimal-leading-zero') return value < 10 ? `0${value}` : String(value)
  return LIST_STYLE[type] ? formatSingleNumber(value, LIST_STYLE[type]) : String(value)
}

// A list item's marker as the editor renders its list's template (renderMarkerTemplate): a list with
// no template reads `{parent}{number}.`.
export const renderMarker = (template, parent, number) =>
  (typeof template === 'string' ? template : '{parent}{number}.').replace(/\{parent\}/g, parent).replace(/\{number\}/g, number)

const textOf = (runs) => runs.filter((run) => run.kind === 'text').map((run) => run.text).join('')
const squash = (text) => String(text || '').replace(/\s+/g, ' ').trim()

/**
 * A heading level's numbering as the editor can draw it: a template and a style, and whether that
 * reproduces the source exactly.
 *
 * `def` is a level of the source's list definition: { format, text ("BAB %1", "%1.%2."), legal },
 * and `defs` every level of it.
 */
export const headingTemplate = (def, defs, level) => {
  const own = `%${level}`
  const text = String(def.text || '')
  const notes = []
  if (level === 1) {
    const style = PROFILE_STYLE[def.format]
    if (!style) notes.push(`the numeral style ${def.format}`)
    if (/%[2-9]/.test(text)) notes.push('numbers of deeper levels in a level 1 number')
    return { style: style || 'numeric', template: text.replace(/%1/g, '{number}'), notes }
  }
  // Below level 1 the editor counts in digits, joined by dots: its {number} is "1.2.3". A pattern of
  // every level from the first, each followed by a dot or not, is exactly that.
  const chain = Array.from({ length: level }, (_, k) => `%${k + 1}`)
  const index = text.indexOf(chain.join('.'))
  for (let k = 1; k <= level; k += 1) {
    const each = defs[k - 1]
    if (text.includes(`%${k}`) && each && !def.legal && each.format !== 'decimal' && each.format !== 'decimalZero') {
      notes.push(`level ${k} shown as ${each.format}, which the editor shows in digits below level 1`)
    }
  }
  if (index >= 0) {
    const template = `${text.slice(0, index)}{number}${text.slice(index + chain.join('.').length)}`
    return { style: 'numeric', template, notes }
  }
  // Anything else names each level's own number, in digits.
  if (!text.includes(own)) notes.push('a number that does not show its own level')
  return { style: 'numeric', template: text.replace(/%([1-9])/g, (_, k) => `{h${k}}`), notes }
}

// A caption written as text: its label, a number - with a chapter number before it, or Roman - and
// what follows it.
const CAPTION_LABEL = /^(table|tabel|tabla|tableau|tabelle|tabella|figure|fig\.?|gambar|image|picture|illustration|abbildung|grafik|chart|diagram|grafik|bagan|skema|lampiran)\s*$/i
const CAPTION_NUMBER = /^(\D*?)(\d+)(?:([.\-\u2013])(\d+))?(?=$|\s|[:.\-\u2013\u2014])/
const CAPTION_ROMAN = /^(\D*?)([IVXLCDM]+|[ivxlcdm]+)(?=$|\s*[:.\-\u2013\u2014]|\s)/

const parseCaption = (block) => {
  const runs = block.runs
  const seqAt = runs.findIndex((run) => run.kind === 'text' && run.style?.field?.kind === 'SEQ')
  if (seqAt >= 0) {
    const seqField = runs[seqAt].style.field
    let end = seqAt
    while (end + 1 < runs.length && runs[end + 1].kind === 'text' && runs[end + 1].style?.field === seqField) end += 1
    const before = runs.slice(0, seqAt)
    const chapterAt = before.findIndex((run) => run.kind === 'text' && run.style?.field?.kind === 'STYLEREF')
    let label = textOf(before)
    let chapter = null
    let chapterSep = ''
    if (chapterAt >= 0) {
      const chapterField = before[chapterAt].style.field
      label = textOf(before.slice(0, chapterAt))
      chapter = textOf(before.filter((run) => run.style?.field === chapterField))
      chapterSep = textOf(before.slice(chapterAt).filter((run) => run.style?.field !== chapterField))
    }
    const number = textOf(runs.slice(seqAt, end + 1)).trim()
    const instr = seqField.instr || ''
    const switchStyle = instr.match(/\\\*\s*(ARABIC|ROMAN|roman|ALPHABETIC|alphabetic)/)?.[1]
    // ODF writes the chapter into the sequence's own number ("1.2") when it displays one.
    let shownChapter = chapter
    let shownNumber = number
    if (seqField.chapterLevel && !chapter) {
      const parts = number.split(seqField.chapterSeparator || '.')
      if (parts.length > 1) {
        shownChapter = parts.slice(0, -1).join(seqField.chapterSeparator || '.')
        shownNumber = parts[parts.length - 1]
        chapterSep = seqField.chapterSeparator || '.'
      }
    }
    const reset = /\\s\s*1\b/.test(instr) || Boolean(shownChapter)
    return {
      label,
      chapter: shownChapter,
      chapterSep,
      number: shownNumber,
      style: seqField.style || SEQ_STYLE[switchStyle] || 'numeric',
      reset,
      rest: runs.slice(end + 1),
      field: true,
    }
  }
  // A caption written as text: "Tabel 1: ...", "Gambar 2.3 ...", "Figure IV ...".
  const text = textOf(runs)
  const digits = text.match(CAPTION_NUMBER)
  const roman = digits ? null : text.match(CAPTION_ROMAN)
  const match = digits || roman
  if (!match || !CAPTION_LABEL.test(match[1].trim())) return null
  const label = match[1]
  const chapter = digits && digits[4] ? digits[2] : null
  const number = digits ? (digits[4] || digits[2]) : roman[2]
  return {
    label,
    chapter,
    chapterSep: chapter ? digits[3] : '',
    number,
    style: roman ? (number === number.toUpperCase() ? 'roman-upper' : 'roman-lower') : 'numeric',
    reset: Boolean(chapter),
    rest: cutText(runs, match[0].length),
    field: false,
  }
}

// The runs after the first `count` characters of text.
const cutText = (runs, count) => {
  const out = []
  let left = count
  for (const run of runs) {
    if (left <= 0 || run.kind !== 'text') {
      if (left <= 0) out.push(run)
      continue
    }
    if (run.text.length <= left) {
      left -= run.text.length
      continue
    }
    out.push({ ...run, text: run.text.slice(left) })
    left = 0
  }
  return out
}

// The separator after a caption's number, and the words after it.
const splitSeparator = (runs) => {
  const rest = runs.map((run) => ({ ...run }))
  const firstText = rest.find((run) => run.kind === 'text')
  let sep = ''
  if (firstText) {
    const match = firstText.text.match(/^\s*([:.\-–—])?\s*/)
    sep = match[1] || ''
    firstText.text = firstText.text.slice(match[0].length)
  }
  return { sep, rest: rest.filter((run) => run.kind !== 'text' || run.text !== '') }
}

const mostCommon = (values) => {
  const tally = new Map()
  for (const value of values) tally.set(value, (tally.get(value) || 0) + 1)
  return [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/**
 * Every paragraph, in document order, as the editor walks them; `inTable` for those in a cell, and
 * the blocks beside it in its own list.
 */
const walk = (blocks, visit, inTable = false) => {
  blocks.forEach((block, i) => {
    if (block.kind === 'paragraph') visit(block, inTable, blocks[i + 1], blocks[i - 1])
    else if (block.kind === 'table') {
      for (const row of block.rows) for (const cell of row.cells) walk(cell.blocks, visit, true)
    } else if (block.kind === 'columns') {
      for (const column of block.columns) walk(column, visit, inTable)
    }
  })
}

/**
 * Decides the numbering of a document read by either reader, in place: profiles' numbering in
 * `plan`, numbers out of the text, references linked; returns what the editor will number and how
 * it compares with the source.
 */
export const planNumbering = (model, captionKind) => {
  const report = model.report
  const plan = { headings: {}, captions: {}, plainHeadings: new Set(), plainCaptions: false }
  const paragraphs = []
  walk(model.blocks, (block, inTable, next, prev) => paragraphs.push({ block, inTable, next, prev }))

  // Headings, level by level.
  for (let level = 1; level <= 6; level += 1) {
    const at = paragraphs.filter(({ block, inTable }) => block.role === 'heading' && block.level === level && !inTable)
    const numbered = at.filter(({ block }) => block.headingNumbering)
    if (!numbered.length) continue
    const { level: def, levels } = numbered[0].block.headingNumbering
    // Why the editor's number may differ goes with each heading whose number does (below), so that the
    // report counts differences, and names each.
    const made = headingTemplate(def, levels, level)
    plan.headings[level] = made
    for (const { block } of at) {
      if (block.headingNumbering) {
        block.headingSource = block.numberText
        block.numberText = null
      } else plan.plainHeadings.add(level)
      block.numbered = Boolean(block.headingNumbering)
    }
  }

  // Captions: what each is of, and its parts.
  const captions = { figure: [], table: [] }
  paragraphs.forEach(({ block, next, prev }) => {
    if (block.role !== 'caption') return
    const kind = captionKind(block, next, prev)
    const parts = parseCaption(block)
    block.captionKind = kind
    if (!parts) {
      block.numbered = false
      return
    }
    const { sep, rest } = splitSeparator(parts.rest)
    const chapter = parts.chapter ? `{h1}${parts.chapterSep}` : parts.reset ? '{h1}.' : ''
    const template = `${parts.label}${chapter}{number}${sep}`
    captions[kind].push({ block, parts, template, rest, sep })
  })
  for (const kind of ['figure', 'table']) {
    const list = captions[kind]
    if (!list.length) continue
    const template = mostCommon(list.map((c) => c.template))
    const style = mostCommon(list.map((c) => c.parts.style))
    plan.captions[kind] = { template, style }
    for (const caption of list) {
      if (caption.template === template && caption.parts.style === style) {
        caption.block.runs = caption.rest
        caption.block.numbered = true
        caption.block.sourceNumber = `${caption.parts.label}${caption.parts.chapter ? `${caption.parts.chapter}${caption.parts.chapterSep}` : ''}${caption.parts.number}${caption.sep}`
      } else {
        // Another pattern than the rest of its kind: its number stays its text.
        caption.block.numbered = false
        report.add('numberDiffers', LOSSES.numberDiffers, `paragraph ${caption.block.source}: a caption numbered unlike the others of its kind`)
      }
    }
  }
  for (const { block } of paragraphs) {
    if (block.role === 'caption' && !block.numbered) plan.plainCaptions = true
  }

  // Ids for the blocks a reference may point at.
  let nextId = 0
  const byBookmark = new Map()
  for (const { block } of paragraphs) {
    for (const name of block.bookmarks || []) byBookmark.set(name, block)
  }
  const idOf = (block) => {
    if (!block.referenceId) {
      nextId += 1
      block.referenceId = `${block.role === 'heading' ? 'heading' : 'paragraph'}-imp${String(nextId).padStart(4, '0')}`
    }
    return block.referenceId
  }

  // The editor's numbering, worked out as it works it out, against what the source shows.
  const headingCounters = [0, 0, 0, 0, 0, 0]
  const captionCounters = new Map()
  const scopes = new Map()
  const numbers = []
  for (const { block, inTable } of paragraphs) {
    if (block.role === 'heading' && !inTable && block.numbered) {
      const made = plan.headings[block.level]
      const index = block.level - 1
      headingCounters[index] += 1
      for (let deeper = block.level; deeper < 6; deeper += 1) headingCounters[deeper] = 0
      const active = headingCounters.slice(0, block.level).filter((value) => value > 0)
      const number =
        block.level === 1 && made.style !== 'numeric' ? formatSingleNumber(active[0], made.style) : active.join('.')
      const label = made.template
        .replace(/\{h([1-6])\}/g, (_, k) => String(headingCounters[Number(k) - 1] || 0))
        .replaceAll('{number}', number)
      block.editorLabel = label
      numbers.push({ kind: 'heading', where: `paragraph ${block.source}`, source: squash(block.headingSource), editor: squash(label), why: made.notes })
    } else if (block.role === 'caption' && block.numbered) {
      const kind = block.captionKind
      const { template, style } = plan.captions[kind]
      const scope = /\{h1\}/.test(template) ? String(headingCounters[0]) : ''
      if (scopes.get(kind) !== scope) {
        scopes.set(kind, scope)
        captionCounters.set(kind, 0)
      }
      captionCounters.set(kind, captionCounters.get(kind) + 1)
      const label = template
        .replace(/\{h([1-6])\}/g, (_, k) => String(headingCounters[Number(k) - 1] || 0))
        .replaceAll('{number}', formatSingleNumber(captionCounters.get(kind), style))
      block.editorLabel = label
      numbers.push({ kind, where: `paragraph ${block.source}`, source: squash(block.sourceNumber), editor: squash(label) })
    }
  }
  for (const number of numbers) {
    if (number.source !== number.editor) {
      const why = number.why?.length ? ` (${number.why.join('; ')})` : ''
      report.add('numberDiffers', LOSSES.numberDiffers, `${number.where}: the source shows "${number.source}", the editor "${number.editor}"${why}`)
    }
    delete number.why
  }

  // References: a REF to a heading or a caption becomes the editor's cross-reference.
  const linkReferences = (block) => {
    const out = []
    for (let i = 0; i < block.runs.length; i += 1) {
      const run = block.runs[i]
      const field = run.kind === 'text' ? run.style?.field : null
      if (!field || field.kind !== 'REF') {
        out.push(run)
        continue
      }
      let end = i
      while (end + 1 < block.runs.length && block.runs[end + 1].style?.field === field) end += 1
      const shown = squash(textOf(block.runs.slice(i, end + 1)))
      const name = field.target || field.instr.split(/\s+/)[1]
      const target = byBookmark.get(name)
      const mode = target && referenceMode(target, shown, field, block)
      if (mode) {
        out.push({
          kind: 'xref',
          targetId: idOf(target),
          targetType: target.role === 'heading' ? 'heading' : 'paragraph',
          mode,
          text: shown,
          style: { ...run.style, field: null },
        })
      } else {
        report.add(field.link ? 'internalLink' : 'fieldsAsText', field.link ? LOSSES.internalLink : LOSSES.fieldsAsText, `paragraph ${block.source}`)
        out.push(...block.runs.slice(i, end + 1).map((each) => ({ ...each, style: { ...each.style, field: null } })))
      }
      i = end
    }
    block.runs = out
  }
  const referenceMode = (target, shown, field, block) => {
    const title = squash(textOf(target.runs))
    const label = squash(target.editorLabel || '')
    if (field.format === 'page') return null
    // A caption's label ends in its separator ("Gambar 1.2:"), which a reference to it shows too.
    const bare = (text) => text.replace(/\s*[:.\-\u2013\u2014]$/, '')
    if (label && (shown === label || shown === bare(label) || shown === bare(squash(target.sourceNumber || target.headingSource || '')))) {
      if (shown !== label && target.role === 'caption') {
        report.add('numberDiffers', LOSSES.numberDiffers, `paragraph ${block.source}: a reference to "${bare(label)}" shows the caption's separator too: "${label}"`)
      }
      return 'label'
    }
    if (title && shown === title) return 'title'
    if (label && title && shown.includes(title)) return 'label-title'
    if (target.role === 'heading' && /\\[rnw]\b/.test(field.instr || '')) return 'label'
    return null
  }
  for (const { block } of paragraphs) linkReferences(block)
  for (const note of model.notes.values()) for (const block of note.blocks) linkReferences(block)

  return { plan, numbers }
}
