/**
 * Turns the import model (model.mjs) into what the editor stores: the blocks of `document.html`,
 * the profiles and the page settings.
 *
 * Every element written here is one the editor's schema parses and writes back unchanged (see
 * coord/import-design.md, section 1). A source style becomes a profile; on each block only what
 * differs from its profile is written.
 */
import { LOSSES, idMaker } from './model.mjs'
import { listNumber, planNumbering, renderMarker } from './numbering.mjs'
import { round } from './units.mjs'

const escapeText = (text) =>
  String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const escapeAttr = (text) => escapeText(text).replaceAll('"', '&quot;')

const slug = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const squash = (text) => String(text || '').replace(/\s+/g, ' ').trim()
const pt = (value) => `${round(value, 2)}pt`
const lineHeightCss = (value) =>
  value === null || value === undefined ? '' : typeof value === 'number' ? String(value) : pt(value.pt)

// ---------------------------------------------------------------------------------------------
// Profiles.
// ---------------------------------------------------------------------------------------------

// The built-in profiles, by the key the readers use. Ids, names, targets and templates are the
// editor's own (src/extensions/document-references/index.js, defaultProfiles).
const BUILT_IN = {
  normal: { id: 'profile-paragraph', name: 'Normal (Text)', targetType: 'paragraph', style: 'numeric', template: '' },
  tableText: { id: 'profile-table-text', name: 'Table Text', targetType: 'paragraph', style: 'numeric', template: '' },
  heading1: { id: 'profile-h1', name: 'Title 1 (H1)', targetType: 'heading', level: 1, style: 'roman-upper', template: 'BAB {number}\n' },
  heading2: { id: 'profile-h2', name: 'Title 2 (H2)', targetType: 'heading', level: 2, style: 'numeric', template: '{number}' },
  heading3: { id: 'profile-h3', name: 'Title 3 (H3)', targetType: 'heading', level: 3, style: 'numeric', template: '{number}' },
  heading4: { id: 'profile-h4', name: 'Title 4 (H4)', targetType: 'heading', level: 4, style: 'numeric', template: '{number}' },
  heading5: { id: 'profile-h5', name: 'Title 5 (H5)', targetType: 'heading', level: 5, style: 'numeric', template: '{number}' },
  heading6: { id: 'profile-h6', name: 'Title 6 (H6)', targetType: 'heading', level: 6, style: 'numeric', template: '{number}' },
  figure: { id: 'profile-figure', name: 'Figure', targetType: 'figure', style: 'numeric', template: 'Figure {h1}.{number}' },
  table: { id: 'profile-table', name: 'Table', targetType: 'table', style: 'numeric', template: 'Table {h1}.{number}' },
}

const profileValues = (style) => {
  const { para, run } = style
  const indent = para.indent && para.indent > 0 ? pt(para.indent) : 0
  return {
    // A profile names one font (the stylesheet quotes it): the first of the source's list.
    fontFamily: splitFonts(run.fontFamily)[0] || '',
    fontSize: run.fontSize ? pt(run.fontSize) : '',
    fontWeight: run.bold ? 'bold' : 'normal',
    lineHeight: lineHeightCss(para.lineHeight),
    marginTop: para.marginTop !== null && para.marginTop !== undefined ? pt(para.marginTop) : '',
    marginBottom: para.marginBottom !== null && para.marginBottom !== undefined ? pt(para.marginBottom) : '',
    indent,
    textAlign: para.align || 'left',
  }
}

/**
 * The profiles for the styles a document uses, keyed by the readers' style keys, numbered as
 * `plan` (numbering.mjs) says: a heading level or a caption kind the source numbers is switched on,
 * with the template and numeral style that reproduce the source's numbers.
 */
const NO_PLAN = { headings: {}, captions: {}, plainHeadings: new Set(), plainCaptions: false }
export const buildProfiles = (styles, plan = NO_PLAN) => {
  const byKey = new Map()
  const normal = styles.normal
  const fallbackHeading = (level) => ({
    name: `Heading ${level}`,
    para: normal.para,
    run: { ...normal.run, bold: true },
  })
  const add = (key, base, style, extra = {}) => {
    byKey.set(key, {
      id: base.id,
      name: base.name,
      enabled: false,
      style: base.style,
      template: base.template,
      targetType: base.targetType,
      ...(base.level ? { level: base.level } : {}),
      ...profileValues(style),
      ...extra,
      source: style,
    })
  }
  add('normal', BUILT_IN.normal, normal)
  add('tableText', BUILT_IN.tableText, styles.tableText || normal)
  // A heading the source leaves unnumbered, at a level it numbers, follows a profile of its own that
  // numbers nothing. Listed before the numbered one: the stylesheet keys heading counters by level,
  // and the later profile of a level is the one it counts with.
  for (const level of [...plan.plainHeadings].sort()) {
    const key = `heading${level}`
    add(`${key}:plain`, { ...BUILT_IN[key], id: `profile-h${level}-plain`, name: `Title ${level} (H${level}), unnumbered`, template: '' }, styles[key] || fallbackHeading(level))
  }
  for (let level = 1; level <= 6; level += 1) {
    const key = `heading${level}`
    const numbered = plan.headings[level]
    add(key, BUILT_IN[key], styles[key] || fallbackHeading(level), numbered ? { enabled: true, style: numbered.style, template: numbered.template } : {})
  }
  const caption = styles.caption || normal
  for (const kind of ['figure', 'table']) {
    const numbered = plan.captions[kind]
    add(`caption:${kind}`, BUILT_IN[kind], caption, numbered ? { enabled: true, style: numbered.style, template: numbered.template } : {})
  }
  if (plan.plainCaptions) {
    add('caption:plain', { id: 'profile-s-caption-unnumbered', name: 'Caption, unnumbered', targetType: 'paragraph', style: 'numeric', template: '' }, caption)
  }
  for (const [key, style] of Object.entries(styles)) {
    if (!key.startsWith('style:')) continue
    const id = `profile-s-${slug(key.slice(6)) || 'style'}`
    add(key, { id, name: style.name, targetType: 'paragraph', style: 'numeric', template: '' }, style)
  }
  if (styles.note) byKey.set('note', { id: null, source: styles.note, ...profileValues(styles.note) })
  return byKey
}

// ---------------------------------------------------------------------------------------------
// Text.
// ---------------------------------------------------------------------------------------------

/**
 * A run of text. A profile holds a font, a size and a weight (src/utils/profile-stylesheet.js), so
 * only those are left to it when the run's style has them; everything else a style gives - italic,
 * underline, strike, colour, highlight, spacing, raised or lowered text - is written on the run,
 * or it would be lost with the style.
 */
const runHtml = (run, profile, report, where) => {
  const base = profile.source.run
  const style = run.style
  let text = escapeText(run.text)
  const css = []
  if (style.fontFamily && style.fontFamily !== base.fontFamily) css.push(`font-family: ${fontList(style.fontFamily)}`)
  if (style.fontSize && style.fontSize !== base.fontSize) css.push(`font-size: ${pt(style.fontSize)}`)
  if (style.color && style.color !== 'auto' && style.color !== '#000000') css.push(`color: ${style.color}`)
  if (style.background) css.push(`background-color: ${style.background}`)
  if (style.letterSpacing) css.push(`letter-spacing: ${pt(style.letterSpacing)}`)
  if (css.length) text = `<span style="${escapeAttr(css.join('; '))}">${text}</span>`
  if (style.vertAlign === 'super') text = `<sup>${text}</sup>`
  if (style.vertAlign === 'sub') text = `<sub>${text}</sub>`
  if (style.strike) text = `<s>${text}</s>`
  if (style.underline) text = `<u>${text}</u>`
  if (style.italic) text = `<em>${text}</em>`
  if (style.bold && !base.bold) text = `<b>${text}</b>`
  // A profile's weight is the whole block's: text its style leaves unbold inside a bold one cannot say so.
  if (!style.bold && base.bold && run.text.trim()) report.add('unboldInBold', LOSSES.unboldInBold, where)
  if (style.href) text = `<a href="${escapeAttr(style.href)}">${text}</a>`
  return text
}

/**
 * A font as CSS: the source may name alternatives, as LibreOffice does in the .docx it makes from a
 * .doc ("Liberation Serif;Times New Roman"), and a browser takes a list of them in order.
 */
export const fontList = (family) =>
  splitFonts(family)
    .map((name) => `'${name.replaceAll("'", '')}'`)
    .join(', ')

export const splitFonts = (family) =>
  String(family || '')
    .split(/[;,]/)
    .map((name) => name.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean)

// ---------------------------------------------------------------------------------------------
// The writer.
// ---------------------------------------------------------------------------------------------

const TABLE_WORD = /^(table|tabel|tabla|tableau|tabelle|tabella)\b/i
const FIGURE_WORD = /^(figure|fig\.|gambar|image|picture|illustration|abbildung|grafik|chart|diagram)\b/i

// What a caption is of: its numbering field says, or its style; then its first word, as the
// source's language writes it; then a table beside it, above it (Word's way) or below it.
const captionOf = (block, next, prev) => {
  if (block.captionOf) return block.captionOf
  const words = block.runs.filter((run) => run.kind === 'text').map((run) => run.text).join('').trim()
  if (TABLE_WORD.test(words)) return 'table'
  if (FIGURE_WORD.test(words)) return 'figure'
  if (next?.kind === 'table' || prev?.kind === 'table') return 'table'
  return 'figure'
}

const ALIGN_TO_JUSTIFY = { left: 'flex-start', center: 'center', right: 'flex-end', justify: 'flex-start' }

/**
 * Table Text is the profile a cell's ordinary paragraphs follow. Its font is Normal's, as in the
 * source; its alignment, indent and spacing are what most of those paragraphs have, because a table
 * in a long document is usually set apart from the body text by hand, cell by cell.
 */
const tableTextStyle = (model) => {
  const paragraphs = []
  const walk = (blocks, inCell) => {
    for (const block of blocks) {
      if (block.kind === 'paragraph' && inCell && block.styleKey === 'tableText') paragraphs.push(block)
      else if (block.kind === 'table') {
        for (const row of block.rows) for (const cell of row.cells) walk(cell.blocks, true)
      }
    }
  }
  walk(model.blocks, false)
  const base = model.styles.tableText || model.styles.normal
  if (!paragraphs.length) return base
  const most = (key) => {
    const tally = new Map()
    for (const block of paragraphs) {
      const value = JSON.stringify(block.para[key] ?? null)
      tally.set(value, (tally.get(value) || 0) + 1)
    }
    return JSON.parse([...tally.entries()].sort((a, b) => b[1] - a[1])[0][0])
  }
  const para = { ...base.para }
  for (const key of ['align', 'indent', 'lineHeight', 'marginTop', 'marginBottom']) para[key] = most(key)
  return { ...base, para }
}

export const writeHtml = (model) => {
  const { plan, numbers } = planNumbering(model, captionOf)
  const profiles = buildProfiles({ ...model.styles, tableText: tableTextStyle(model) }, plan)
  const report = model.report
  const breakId = idMaker(4)
  const noteId = idMaker(10)
  const assetByName = new Map(model.assets.map((asset) => [asset.name, asset]))
  const noteNumbers = new Map()
  const noteIds = new Map()
  const counts = { headings: 0, paragraphs: 0, tables: 0, pictures: 0, equations: 0, charts: 0, textBoxes: 0, footnotes: 0, pageBreaks: 0 }

  const profileFor = (block, next, prev) => {
    if (block.styleKey === 'note') return profiles.get('note')
    if (block.role === 'caption') {
      const kind = block.captionKind || captionOf(block, next, prev)
      return profiles.get(plan.captions[kind] && !block.numbered ? 'caption:plain' : `caption:${kind}`)
    }
    if (block.role === 'heading' && plan.headings[block.level] && !block.numbered) {
      return profiles.get(`heading${block.level}:plain`)
    }
    return profiles.get(block.styleKey) || profiles.get('normal')
  }

  const paraCss = (para, profile) => {
    const base = profile.source.para
    const css = []
    if (para.align && para.align !== (base.align || 'left')) css.push(`text-align: ${para.align}`)
    if (lineHeightCss(para.lineHeight) !== lineHeightCss(base.lineHeight) && para.lineHeight !== null) {
      css.push(`line-height: ${lineHeightCss(para.lineHeight)}`)
    }
    if ((para.marginTop ?? null) !== (base.marginTop ?? null) && para.marginTop !== null) {
      css.push(`margin-top: ${pt(para.marginTop)}`)
    }
    if ((para.marginBottom ?? null) !== (base.marginBottom ?? null) && para.marginBottom !== null) {
      css.push(`margin-bottom: ${pt(para.marginBottom)}`)
    }
    const own = para.indent && para.indent > 0 ? para.indent : 0
    const inherited = base.indent && base.indent > 0 ? base.indent : 0
    if (own !== inherited) {
      // The editor keeps a block's own first-line indent as a level of 2em (src/extensions/indent.js).
      const size = profile.source.run.fontSize || 12
      const level = Math.round(own / size / 2)
      if (level > 0) css.push(`text-indent: ${level * 2}em`)
      // With no level of its own, a block takes its profile's indent, which is not the source's.
      const shown = level > 0 ? level * 2 * size : inherited
      if (shown !== own) report.add('indentRounded', LOSSES.indentRounded, `paragraph ${para.source ?? ''}`.trim())
    }
    return css.join('; ')
  }

  // A reference to a heading or a caption, as the editor's cross-reference: it shows the target's
  // label, its title or both, and follows the target's number.
  const crossReference = (run) =>
    `<a data-type="cross-reference" data-target-id="${escapeAttr(run.targetId)}" data-target-type="${run.targetType}" data-display-mode="${run.mode}" data-target-number="" data-target-text="" data-missing="false">${escapeText(run.text)}</a>`

  const noteRef = (id) => {
    if (!noteNumbers.has(id)) {
      noteNumbers.set(id, noteNumbers.size + 1)
      noteIds.set(id, noteId())
    }
    const n = noteNumbers.get(id)
    return `<sup id="fnref:${n}"><a class="pdoc-node-footnote-ref" data-fn-id="${noteIds.get(id)}" data-ref-num="${n}" href="#fn:${n}">[${n}]</a></sup>`
  }

  const figure = (run, align) => {
    const asset = assetByName.get(run.asset)
    counts.pictures += 1
    const size = [
      run.width ? ` width="${round(run.width, 2)}"` : '',
      run.height ? ` height="${round(run.height, 2)}"` : '',
    ].join('')
    const meta = asset
      ? ` type="${escapeAttr(asset.type)}" name="${escapeAttr(asset.name)}" size="${asset.bytes.length}" uploaded="true"`
      : ''
    const src = `./assets/${encodeURIComponent(run.asset)}`
    return `<figure data-type="image"${meta} style="justify-content: ${ALIGN_TO_JUSTIFY[align] || 'center'};"><img src="${escapeAttr(src)}"${size}><figcaption></figcaption></figure>`
  }

  /**
   * A picture in a line of text, as the editor's inline picture (`inlineImage`, src/extensions/image).
   * Its source and size are read from an <img> inside it, as the editor's parser reads them; the
   * attributes on the element itself are what the editor writes back.
   */
  const inlinePicture = (run) => {
    const asset = assetByName.get(run.asset)
    counts.pictures += 1
    const size = [
      run.width ? ` width="${round(run.width, 2)}"` : '',
      run.height ? ` height="${round(run.height, 2)}"` : '',
    ].join('')
    const meta = asset
      ? ` type="${escapeAttr(asset.type)}" name="${escapeAttr(asset.name)}" size="${asset.bytes.length}" uploaded="true"`
      : ''
    const src = escapeAttr(`./assets/${encodeURIComponent(run.asset)}`)
    return `<inline-img${meta} inline="true" src="${src}"${size}><img src="${src}"${size}></inline-img>`
  }

  /**
   * A text box, as the editor's: it floats where its anchor is, at the box's size, border and fill,
   * its paragraphs as lines of its one block of text.
   */
  const textBox = (box, profile) => {
    counts.textBoxes += 1
    let inner = ''
    for (const run of box.runs) {
      if (run.kind === 'text') inner += runHtml(run, profile, report, 'a text box')
      else if (run.kind === 'br') inner += '<br>'
      else if (run.kind === 'math') inner += `<span data-type="inline-math" data-latex="${escapeAttr(run.latex)}"></span>`
    }
    const attrs = [
      ['width', round(box.width, 0)],
      ['height', round(box.height, 0)],
      ['left', round(box.left || 0, 0)],
      ['top', 0],
      ['borderWidth', box.borderWidth],
      ['borderColor', box.borderColor],
      ['borderStyle', box.borderStyle],
      ['backgroundColor', box.background],
    ]
      .map(([name, value]) => ` ${name}="${escapeAttr(value)}"`)
      .join('')
    return `<text-box${attrs} style="writing-mode: ${box.vertical ? 'vertical-rl' : 'horizontal-tb'}">${inner}</text-box>`
  }

  const pageBreak = (attributes = '') => {
    counts.pageBreaks += 1
    return `<div class="pdoc-page-break" data-break-id="${breakId()}"${attributes}></div>`
  }

  // A paragraph, split around the pictures and page breaks inside it: the editor's picture is a
  // block, and so is its page break. The spaces at a split are the source's spacing around the
  // picture, not text, and would show as a space at the start of a line; they are left out.
  const paragraph = (block, next, { counted = true, trimStart = false, prev = null } = {}) => {
    const profile = profileFor(block, next, prev)
    const tag = block.role === 'heading' ? `h${block.level}` : 'p'
    const classAttr = `${block.referenceId ? ` data-reference-id="${block.referenceId}"` : ''}${profile.id ? ` class="pdoc-${slug(profile.id)}"` : ''}`
    let open = null
    const opening = () => {
      if (open === null) {
        const css = paraCss({ ...block.para, source: block.source }, profile)
        open = `<${tag}${classAttr}${css ? ` style="${escapeAttr(css)}"` : ''}>`
      }
      return open
    }

    const runs = [...block.runs]
    if (block.numberText) {
      const style = runs.find((run) => run.kind === 'text')?.style || { ...profile.source.run, href: null }
      runs.unshift({ kind: 'text', text: `${block.numberText} `, style: { ...style, href: null } })
    }
    // A picture in a line of text stays in it; one alone in its paragraph, or floating beside the
    // text, is a block of its own.
    // So is an equation: on a line of its own it is block math, in a sentence inline math.
    const hasWords = runs.some((run) => (run.kind === 'text' && run.text.trim()) || run.kind === 'note' || run.kind === 'xref')
    const segments = [{ kind: 'text', runs: [] }]
    for (const run of runs) {
      const ownBlock =
        (run.kind === 'image' && (run.floating || !hasWords)) ||
        (run.kind === 'math' && (run.display || !hasWords)) ||
        ['pageBreak', 'textBox', 'chart'].includes(run.kind)
      if (ownBlock) {
        segments.push(run, { kind: 'text', runs: [] })
      } else {
        segments[segments.length - 1].runs.push({ ...run })
      }
    }
    const texts = segments.filter((segment) => segment.kind === 'text')
    texts.forEach((segment, i) => {
      const textRuns = segment.runs.filter((run) => run.kind === 'text')
      if ((i > 0 || trimStart) && textRuns.length) textRuns[0].text = textRuns[0].text.replace(/^[ \t]+/, '')
      if (i < texts.length - 1 && textRuns.length) {
        const last = textRuns[textRuns.length - 1]
        last.text = last.text.replace(/[ \t]+$/, '')
      }
      segment.runs = segment.runs.filter((run) => run.kind !== 'text' || run.text !== '')
    })
    const onlyText = segments.length === 1

    const out = []
    for (const segment of segments) {
      if (segment.kind === 'image') {
        out.push(figure(segment, block.para.align))
      } else if (segment.kind === 'pageBreak') {
        out.push(pageBreak())
      } else if (segment.kind === 'textBox') {
        out.push(textBox(segment, profile))
      } else if (segment.kind === 'chart') {
        counts.charts += 1
        out.push(
          `<echarts mode="0" width="${round(segment.width, 0)}" height="${round(segment.height, 0)}" chart-options="${escapeAttr(JSON.stringify(segment.options))}"></echarts>`,
        )
      } else if (segment.kind === 'math') {
        counts.equations += 1
        out.push(`<div data-type="block-math" data-latex="${escapeAttr(segment.latex)}"></div>`)
      } else if (segment.runs.length || onlyText) {
        let inner = ''
        for (const run of segment.runs) {
          if (run.kind === 'text') inner += runHtml(run, profile, report, `paragraph ${block.source ?? ''}`.trim())
          else if (run.kind === 'br') inner += '<br>'
          else if (run.kind === 'note') inner += noteRef(run.id)
          else if (run.kind === 'xref') inner += crossReference(run)
          else if (run.kind === 'image') inner += inlinePicture(run)
          else if (run.kind === 'math') {
            counts.equations += 1
            inner += `<span data-type="inline-math" data-latex="${escapeAttr(run.latex)}"></span>`
          }
        }
        out.push(`${opening()}${inner}</${tag}>`)
        // A footnote's paragraph is counted with its footnote.
        if (counted && block.role === 'heading') counts.headings += 1
        else if (counted) counts.paragraphs += 1
      }
    }
    return out.join('')
  }

  const list = (items) => {
    let html = ''
    const stack = []
    const close = () => {
      const top = stack.pop()
      html += `</${top.tag}>`
    }
    for (const item of items) {
      const { level, ordered, type, key, value, template = null } = item.list
      while (stack.length && stack[stack.length - 1].level > level) close()
      const top = stack[stack.length - 1]
      // A count that does not follow on from the item before it is a list that restarts.
      if (
        top &&
        top.level === level &&
        (top.ordered !== ordered ||
          top.type !== type ||
          top.key !== key ||
          top.template !== template ||
          (ordered && value !== top.last + 1))
      ) {
        close()
      }
      if (!stack.length || stack[stack.length - 1].level < level) {
        const tag = ordered ? 'ol' : 'ul'
        const start = ordered && value !== 1 ? ` data-start="${value}"` : ''
        const marker = ordered && template !== null ? ` data-marker-template="${escapeAttr(template)}"` : ''
        html += `<${tag} data-type="${type}" style="list-style-type: ${type};"${start}${marker}>`
        stack.push({ tag, level, ordered, type, key, template, last: value - 1, start: value, items: 0, marker: '' })
      }
      const own = stack[stack.length - 1]
      own.last = value
      own.items += 1
      if (ordered) {
        // The marker the editor draws (getListItemContext): its list's start and the items before it in
        // that list, in the list's numerals and template, with the marker of the nearest numbered list
        // above as {parent}.
        const above = stack.slice(0, -1).reverse().find((entry) => entry.ordered)
        own.marker = renderMarker(own.template, above ? above.marker : '', listNumber(own.start + own.items - 1, own.type))
        if (typeof item.list.marker === 'string') {
          const shown = { kind: 'list', where: `paragraph ${item.source}`, source: squash(item.list.marker), editor: squash(own.marker) }
          numbers.push(shown)
          if (shown.source !== shown.editor) {
            report.add('numberDiffers', LOSSES.numberDiffers, `${shown.where}: the source shows "${shown.source}", the editor "${shown.editor}"`)
          }
        }
      }
      html += `<li>${paragraph(item, null)}</li>`
    }
    while (stack.length) close()
    return html
  }

  const table = (block) => {
    counts.tables += 1
    const width = block.columns.reduce((sum, w) => sum + w, 0)
    const cols = block.columns.map((w) => `<col style="width: ${w}px;">`).join('')
    const rows = block.rows
      .map((row) => {
        const cells = row.cells
          .map((cell) => {
            const tag = row.header ? 'th' : 'td'
            const css = []
            if (cell.background) css.push(`background-color: ${cell.background}`)
            for (const side of ['top', 'right', 'bottom', 'left']) {
              css.push(`border-${side}: ${cell.borders[side] === 'none' ? 'none' : cell.borders[side]}`)
            }
            const colwidth = cell.widths.length === cell.colspan ? ` colwidth="${cell.widths.join(',')}"` : ''
            return `<${tag} colspan="${cell.colspan}" rowspan="${cell.rowspan}"${colwidth} style="${escapeAttr(css.join('; '))}">${blocks(cell.blocks)}</${tag}>`
          })
          .join('')
        return `<tr>${cells}</tr>`
      })
      .join('')
    return `<table style="width: ${width}px;"><colgroup>${cols}</colgroup><tbody>${rows}</tbody></table>`
  }

  const sectionBreak = (block) => {
    const { section, previous } = block
    const attributes = []
    const json = (value) => escapeAttr(JSON.stringify(value))
    if (JSON.stringify(section.size) !== JSON.stringify(previous.size)) {
      attributes.push(` data-section-size="${json(section.size)}"`)
    }
    if (section.orientation !== previous.orientation) {
      attributes.push(` data-section-orientation="${section.orientation}"`)
    }
    if (JSON.stringify(section.margin) !== JSON.stringify(previous.margin)) {
      attributes.push(` data-section-margin="${json(section.margin)}"`)
    }
    // Page numbers: on or off from here, where, on the section's first page, and with what words.
    if (Boolean(section.pageNumberPosition) !== Boolean(previous.pageNumberPosition)) {
      attributes.push(` data-section-enabled="${Boolean(section.pageNumberPosition)}"`)
    }
    if (section.pageNumberPosition && section.pageNumberPosition !== previous.pageNumberPosition) {
      attributes.push(` data-section-position="${section.pageNumberPosition}"`)
    }
    if (section.pageNumberFirstPosition && section.pageNumberFirstPosition !== previous.pageNumberFirstPosition) {
      attributes.push(` data-section-first-page-position="${section.pageNumberFirstPosition}"`)
    }
    if (section.pageNumberTemplate && section.pageNumberTemplate !== (previous.pageNumberTemplate || '{number}')) {
      attributes.push(` data-section-template="${escapeAttr(section.pageNumberTemplate)}"`)
    }
    if (section.pageNumberFormat && section.pageNumberFormat !== (previous.pageNumberFormat || 'numeric')) {
      attributes.push(` data-section-format="${section.pageNumberFormat}"`)
    }
    if (section.pageNumberStart !== null && section.pageNumberStart !== undefined) {
      attributes.push(` data-section-start-at="${section.pageNumberStart}"`)
    }
    return pageBreak(attributes.join(''))
  }

  const blocks = (list_) => {
    let html = ''
    for (let i = 0; i < list_.length; i += 1) {
      const block = list_[i]
      if (block.kind === 'paragraph' && block.list) {
        let j = i
        while (j < list_.length && list_[j].kind === 'paragraph' && list_[j].list) j += 1
        html += list(list_.slice(i, j))
        i = j - 1
      } else if (block.kind === 'paragraph') {
        html += paragraph(block, list_[i + 1], { prev: list_[i - 1] })
      } else if (block.kind === 'table') {
        html += table(block)
      } else if (block.kind === 'pageBreak') {
        html += pageBreak()
      } else if (block.kind === 'section') {
        html += sectionBreak(block)
      } else if (block.kind === 'toc') {
        html += '<toc vnode="true"></toc>'
      } else if (block.kind === 'columns') {
        // The editor's columns: each holds blocks of its own, and none may be empty.
        html += `<div class="pdoc-node-column-container">${block.columns
          .map((column) => `<div class="pdoc-node-column" style="width: ${block.width}px;">${blocks(column) || '<p></p>'}</div>`)
          .join('')}</div>`
      }
    }
    return html
  }

  let html = blocks(model.blocks)
  if (noteNumbers.size) {
    const items = [...noteNumbers.entries()].map(([id, n]) => {
      const note = model.notes.get(id)
      const body = note && note.blocks.length
        ? note.blocks
            .map((block, i) =>
              paragraph({ ...block, role: 'body', styleKey: 'note', list: null }, null, {
                counted: false,
                // Word puts a space between a note's number and its text; the editor draws its own.
                trimStart: i === 0,
              }),
            )
            .join('')
        : '<p></p>'
      counts.footnotes += 1
      return `<li id="fn:${n}" data-fn-id="${noteIds.get(id)}">${body}</li>`
    })
    html += `<ol class="pdoc-node-footnotes">${items.join('')}</ol>`
  }

  const first = model.firstSection
  const page = model.page || {}
  const pageSettings = {
    layout: 'page',
    ...(page.background ? { background: page.background } : {}),
    ...(page.lineNumbers ? { showLineNumber: true } : {}),
    ...(page.watermark
      ? { watermark: { type: 'compact', alpha: 0.2, fontColor: page.watermark.fontColor, fontSize: 16, fontFamily: page.watermark.fontFamily || 'SimSun', fontWeight: 'normal', text: page.watermark.text } }
      : {}),
    size: first.size,
    orientation: first.orientation,
    margin: first.margin,
    pageNumber: {
      enabled: Boolean(first.pageNumberPosition),
      position: first.pageNumberPosition || 'bottom-center',
      firstPagePosition: first.pageNumberFirstPosition || null,
      format: first.pageNumberFormat || 'numeric',
      template: first.pageNumberTemplate || '{number}',
      startAt: first.pageNumberStart ?? 1,
    },
  }

  const profileList = [...profiles.values()]
    .filter((profile) => profile.id)
    .map(({ source, ...profile }) => profile)

  return { html, profiles: profileList, pageSettings, counts, numbers }
}
