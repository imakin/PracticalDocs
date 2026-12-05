/**
 * Reads an .odt (OpenDocument text) into the import model (model.mjs).
 *
 * Formatting is resolved as ODF resolves it: the default style of a family, then the named styles a
 * style inherits from (`style:parent-style-name`), then the automatic style a paragraph or span
 * names. Lists are nested elements here rather than numbered paragraphs, so they are flattened into
 * the numbered paragraphs the writer groups again.
 */
import { attr, find, findAll, is, kid, kids, partXml, textOf, unzip } from './xml.mjs'
import { EMPTY_PARA, EMPTY_RUN, LOSSES, Report, merge } from './model.mjs'
import { XMLSerializer } from '@xmldom/xmldom'

import { contentTypeOf, formatNumber, inColumns, markerTemplate, sameStyle } from './docx.mjs'
import { odtChartOptions } from './charts.mjs'
import { mathmlToLatex } from './math.mjs'
import { cmToPx, hexColour, lengthToCm, lengthToPt, lengthToPx, paperSize, round } from './units.mjs'

const NS = {
  office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  draw: 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
  fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
  xlink: 'http://www.w3.org/1999/xlink',
  svg: 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0',
  dc: 'http://purl.org/dc/elements/1.1/',
  loext: 'urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0',
  math: 'http://www.w3.org/1998/Math/MathML',
  xml: 'http://www.w3.org/XML/1998/namespace',
}
const { office: OFFICE, style: STYLE, text: TEXT, table: TABLE, draw: DRAW, fo: FO } = NS

const a = (el, ns, name) => attr(el, ns, name)

// `Heading_20_1` is how ODF writes the name `Heading 1`.
const decodeName = (name) =>
  String(name || '').replace(/_([0-9a-f]{2})_/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))

const ALIGN = { start: 'left', left: 'left', center: 'center', end: 'right', right: 'right', justify: 'justify' }

const NUMBER_FORMAT = { 1: 'decimal', a: 'lowerLetter', A: 'upperLetter', i: 'lowerRoman', I: 'upperRoman' }
const SEQ_STYLE = { 1: 'numeric', i: 'roman-lower', I: 'roman-upper', a: 'alpha-lower', A: 'alpha-upper' }
const LIST_TYPE = { 1: 'decimal', a: 'lower-latin', A: 'upper-latin', i: 'lower-roman', I: 'upper-roman' }
const PAGE_NUMBER_FORMAT = { 1: 'numeric', i: 'roman-lower', I: 'roman-upper', a: 'alpha-lower', A: 'alpha-upper' }
const WEB_IMAGE = /\.(png|jpe?g|gif|svg|webp|bmp)$/i
const SEQ_TABLE = /^(table|tabel|tabla|tableau|tabelle|tabella)$/i

// Fields: kept as the text they showed.
const FIELDS = new Set([
  'reference-ref', 'sequence-ref', 'bookmark-ref', 'note-ref', 'page-number', 'page-count',
  'page-continuation', 'date', 'time', 'chapter', 'title', 'subject', 'author-name', 'author-initials',
  'file-name', 'user-defined', 'variable-get', 'user-field-get', 'expression', 'word-count',
  'paragraph-count', 'character-count', 'creation-date', 'modification-date', 'sender-firstname',
])

const bulletType = (text) => {
  if (/^[o○◦]$/.test(text)) return 'circle'
  if (/^[▪■§]$/.test(text)) return 'square'
  return 'disc'
}

// ---------------------------------------------------------------------------------------------
// Properties.
// ---------------------------------------------------------------------------------------------

const readParaProps = (props) => {
  const para = {}
  const extra = {}
  if (!props) return { para, extra }
  const align = a(props, FO, 'text-align')
  if (align && ALIGN[align]) para.align = ALIGN[align]
  const lineHeight = a(props, FO, 'line-height')
  if (lineHeight && lineHeight !== 'normal') {
    if (lineHeight.endsWith('%')) para.lineHeight = round(Number.parseFloat(lineHeight) / 100, 3)
    else if (lengthToPt(lineHeight) !== null) para.lineHeight = { pt: round(lengthToPt(lineHeight), 1) }
  } else if (lineHeight === 'normal') para.lineHeight = 1
  const atLeast = a(props, STYLE, 'line-height-at-least')
  if (atLeast && lengthToPt(atLeast) !== null) para.lineHeight = { pt: round(lengthToPt(atLeast), 1) }
  const top = lengthToPt(a(props, FO, 'margin-top'))
  const bottom = lengthToPt(a(props, FO, 'margin-bottom'))
  // To a tenth of a point: LibreOffice writes lengths in inches to four places, so 12pt comes back
  // as 11.988pt.
  if (top !== null) para.marginTop = round(top, 1)
  if (bottom !== null) para.marginBottom = round(bottom, 1)
  const indent = lengthToPt(a(props, FO, 'text-indent'))
  if (indent !== null) para.indent = round(indent, 1)
  const left = lengthToPt(a(props, FO, 'margin-left'))
  const right = lengthToPt(a(props, FO, 'margin-right'))
  if (left !== null) extra.left = left
  if (right !== null) extra.right = right
  const before = a(props, FO, 'break-before')
  const after = a(props, FO, 'break-after')
  if (before) extra.breakBefore = before
  if (after) extra.breakAfter = after
  const border = ['border', 'border-top', 'border-bottom', 'border-left', 'border-right'].some((side) => {
    const value = a(props, FO, side)
    return value && value !== 'none'
  })
  if (border || hexColour(a(props, FO, 'background-color'))) extra.decorated = true
  const dropCap = kid(props, STYLE, 'drop-cap')
  if (dropCap && Number(a(dropCap, STYLE, 'lines') || 1) > 1) extra.dropCap = true
  if (kids(kid(props, STYLE, 'tab-stops'), STYLE, 'tab-stop').length) extra.tabStops = true
  const pageNumber = a(props, STYLE, 'page-number')
  if (pageNumber && pageNumber !== 'auto' && Number.isFinite(Number(pageNumber))) {
    extra.pageNumberStart = Number(pageNumber)
  }
  return { para, extra }
}

const readTextProps = (props, fonts) => {
  const run = {}
  if (!props) return run
  const weight = a(props, FO, 'font-weight')
  if (weight) run.bold = weight === 'bold' || Number(weight) >= 600
  const fontStyle = a(props, FO, 'font-style')
  if (fontStyle) run.italic = fontStyle === 'italic' || fontStyle === 'oblique'
  const underline = a(props, STYLE, 'text-underline-style')
  if (underline) {
    run.underline = underline !== 'none'
    const type = a(props, STYLE, 'text-underline-type')
    if (run.underline && (underline !== 'solid' || type === 'double')) run.underlineStyle = underline
  }
  const shadow = a(props, FO, 'text-shadow')
  const relief = a(props, STYLE, 'font-relief')
  if ((shadow && shadow !== 'none') || a(props, STYLE, 'text-outline') === 'true' || (relief && relief !== 'none')) {
    run.effect = true
  }
  const strike = a(props, STYLE, 'text-line-through-style')
  if (strike) run.strike = strike !== 'none'
  const position = a(props, STYLE, 'text-position')
  if (position) {
    const first = position.split(/\s+/)[0]
    if (first === 'super' || (first.endsWith('%') && Number.parseFloat(first) > 0)) run.vertAlign = 'super'
    else if (first === 'sub' || (first.endsWith('%') && Number.parseFloat(first) < 0)) run.vertAlign = 'sub'
    else run.vertAlign = null
  }
  const fontName = a(props, STYLE, 'font-name')
  const family = a(props, FO, 'font-family')
  if (fontName) run.fontFamily = fonts.get(fontName) || fontName
  else if (family) run.fontFamily = family.replace(/^['"]|['"]$/g, '')
  const size = a(props, FO, 'font-size')
  if (size && !size.endsWith('%') && lengthToPt(size) !== null) run.fontSize = round(lengthToPt(size), 1)
  if (a(props, STYLE, 'use-window-font-color') === 'true') run.color = 'auto'
  const color = a(props, FO, 'color')
  if (color) run.color = hexColour(color) ?? 'auto'
  const background = a(props, FO, 'background-color')
  if (background) run.background = hexColour(background)
  const spacing = a(props, FO, 'letter-spacing')
  if (spacing && spacing !== 'normal') run.letterSpacing = round(lengthToPt(spacing) ?? 0, 1) || null
  const variant = a(props, FO, 'font-variant')
  if (variant) run.smallCaps = variant === 'small-caps'
  const transform = a(props, FO, 'text-transform')
  if (transform) run.caps = transform === 'uppercase'
  const display = a(props, TEXT, 'display')
  if (display) run.hidden = display === 'none'
  return run
}

// ---------------------------------------------------------------------------------------------
// The reader.
// ---------------------------------------------------------------------------------------------

export const readOdt = (bytes) => {
  const parts = unzip(bytes)
  const report = new Report()
  const content = partXml(parts, 'content.xml')
  const stylesDoc = partXml(parts, 'styles.xml')
  const meta = partXml(parts, 'meta.xml')
  if (!content) throw new Error('The .odt file has no content.xml.')

  // Fonts, by the name styles use for them.
  const fonts = new Map()
  for (const doc of [stylesDoc, content]) {
    for (const face of findAll(doc?.documentElement, STYLE, 'font-face')) {
      const family = a(face, NS.svg, 'font-family') || a(face, STYLE, 'name')
      fonts.set(a(face, STYLE, 'name'), family.replace(/^['"]|['"]$/g, ''))
    }
  }

  // Styles by family and name. Automatic styles of content.xml shadow nothing: their names differ.
  const styles = new Map()
  const defaults = new Map()
  const listStyles = new Map()
  const pageLayouts = new Map()
  const masterPages = new Map()
  let outlineStyle = null
  const readStyle = (el, place) => {
    const family = a(el, STYLE, 'family')
    const name = a(el, STYLE, 'name')
    const { para, extra } = readParaProps(kid(el, STYLE, 'paragraph-properties'))
    styles.set(`${family}:${name}`, {
      family,
      name,
      displayName: a(el, STYLE, 'display-name') || decodeName(name),
      parent: a(el, STYLE, 'parent-style-name'),
      masterPage: a(el, STYLE, 'master-page-name'),
      listStyle: a(el, STYLE, 'list-style-name'),
      outline: a(el, STYLE, 'default-outline-level'),
      para,
      extra,
      run: readTextProps(kid(el, STYLE, 'text-properties'), fonts),
      cell: kid(el, STYLE, 'table-cell-properties'),
      column: kid(el, STYLE, 'table-column-properties'),
      section: kid(el, STYLE, 'section-properties'),
      element: el,
      graphic: kid(el, STYLE, 'graphic-properties'),
      place,
    })
  }
  const readContainer = (container, place) => {
    for (const el of kids(container)) {
      if (is(el, STYLE, 'style')) readStyle(el, place)
      else if (is(el, STYLE, 'default-style')) {
        const { para, extra } = readParaProps(kid(el, STYLE, 'paragraph-properties'))
        defaults.set(a(el, STYLE, 'family'), {
          para,
          extra,
          run: readTextProps(kid(el, STYLE, 'text-properties'), fonts),
        })
      } else if (is(el, TEXT, 'list-style')) listStyles.set(a(el, STYLE, 'name'), el)
      else if (is(el, TEXT, 'outline-style')) outlineStyle = el
      else if (is(el, STYLE, 'page-layout')) pageLayouts.set(a(el, STYLE, 'name'), el)
    }
  }
  if (stylesDoc) {
    const root = stylesDoc.documentElement
    readContainer(kid(root, OFFICE, 'styles'), 'styles')
    readContainer(kid(root, OFFICE, 'automatic-styles'), 'styles-auto')
    for (const master of kids(kid(root, OFFICE, 'master-styles'), STYLE, 'master-page')) {
      masterPages.set(a(master, STYLE, 'name'), master)
    }
  }
  readContainer(kid(content.documentElement, OFFICE, 'automatic-styles'), 'content')

  const findTableStyle = (name) => styles.get(`table:${name}`)?.element || null
  const chainOf = (family, name) => {
    const chain = []
    const seen = new Set()
    let current = name ? styles.get(`${family}:${name}`) : null
    while (current && !seen.has(current.name)) {
      seen.add(current.name)
      chain.unshift(current)
      current = current.parent ? styles.get(`${family}:${current.parent}`) : null
    }
    return chain
  }
  const resolvedCache = new Map()
  const resolveParagraph = (name) => {
    const key = `paragraph:${name}`
    if (resolvedCache.has(key)) return resolvedCache.get(key)
    const base = defaults.get('paragraph') || { para: {}, run: {}, extra: {} }
    let para = merge(EMPTY_PARA(), base.para)
    let run = merge(EMPTY_RUN(), base.run)
    let extra = {}
    let listStyle = null
    let outline = null
    const chain = chainOf('paragraph', name)
    for (const style of chain) {
      para = merge(para, style.para)
      run = merge(run, style.run)
      extra = merge(extra, style.extra)
      if (style.listStyle !== null && style.listStyle !== undefined) listStyle = style.listStyle
      if (style.outline) outline = Number(style.outline)
    }
    // The named style a paragraph follows, past the automatic one LibreOffice makes for each change.
    const named = [...chain].reverse().find((style) => style.place !== 'content') || null
    const own = chain[chain.length - 1] || null
    const names = chain.map((style) => style.displayName.toLowerCase())
    const resolved = { name, own, named, chain, names, para, run, extra, listStyle, outline }
    resolvedCache.set(key, resolved)
    return resolved
  }
  const textStyleRun = (name) => {
    let run = {}
    for (const style of chainOf('text', name)) run = merge(run, style.run)
    return run
  }

  // The default paragraph style: Standard, as LibreOffice and Word both name it.
  const normalName = styles.has('paragraph:Standard') ? 'Standard' : null

  const assets = new Map()
  const usedNames = new Set()
  const usedStyles = new Map()
  const notes = new Map()
  const noteOrder = []
  let paragraphCount = 0
  const where = () => `paragraph ${paragraphCount}`

  const assetFor = (href) => {
    const partName = decodeURIComponent(String(href).replace(/^\.\//, ''))
    if (assets.has(partName)) return assets.get(partName).name
    const bytesOf = parts[partName]
    if (!bytesOf) return null
    const base = partName.split('/').pop().replace(/[^a-zA-Z0-9._-]/g, '_') || 'image'
    let name = base
    for (let i = 2; usedNames.has(name.toLowerCase()); i += 1) name = base.replace(/(\.[^.]*)?$/, `-${i}$1`)
    usedNames.add(name.toLowerCase())
    assets.set(partName, { name, type: contentTypeOf(name), bytes: bytesOf })
    return name
  }

  // -------------------------------------------------------------------------------------------
  // Frames: pictures, text boxes, formulas.
  // -------------------------------------------------------------------------------------------

  // A formula object as LaTeX, or null when the object is not a formula.
  const mathOf = (objectHref) => {
    const dir = decodeURIComponent(String(objectHref).replace(/^\.\//, '').replace(/\/$/, ''))
    const doc = partXml(parts, `${dir}/content.xml`)
    if (!doc || doc.documentElement.namespaceURI !== NS.math) return null
    return mathmlToLatex(doc.documentElement)
  }

  const serialize = (el) => new XMLSerializer().serializeToString(el)

  // A drawing for LibreOffice to draw as a picture, at its size or, without one, cut to what it draws.
  const renderJob = (el, floating) => {
    const widthCm = lengthToCm(a(el, NS.svg, 'width'))
    const heightCm = lengthToCm(a(el, NS.svg, 'height'))
    return {
      kind: 'render',
      xml: serialize(el),
      width: widthCm ? cmToPx(widthCm) : 0,
      height: heightCm ? cmToPx(heightCm) : 0,
      widthCm: widthCm || 21,
      heightCm: heightCm || 29.7,
      cropToContent: !widthCm || !heightCm,
      floating,
    }
  }

  // A graphic style's border and fill, for a text box.
  const boxLook = (el) => {
    const props = styles.get(`graphic:${a(el, DRAW, 'style-name')}`)?.graphic
    const border = a(props, FO, 'border')
    const stroke = a(props, DRAW, 'stroke')
    const fill = a(props, DRAW, 'fill')
    const borderWidth = border && border !== 'none' ? round(lengthToPx(border.split(/\s+/)[0]) || 1, 1) : stroke && stroke !== 'none' ? round(lengthToPx(a(props, NS.svg, 'stroke-width')) || 1, 1) : 0
    return {
      borderWidth,
      borderColor: hexColour((border || '').split(/\s+/).find((part) => part.startsWith('#'))) || hexColour(a(props, NS.svg, 'stroke-color')) || '#000000',
      borderStyle: borderWidth ? 'solid' : 'none',
      background: fill === 'none' ? 'transparent' : hexColour(a(props, FO, 'background-color')) || hexColour(a(props, DRAW, 'fill-color')) || 'transparent',
    }
  }

  // The lines of a text box: its paragraphs, a line break between each.
  const boxRuns = (container, style) => {
    const runs = []
    findAll(container, TEXT, 'p').forEach((p, i) => {
      if (i > 0) runs.push({ kind: 'br' })
      readInline(p, runs, { ...resolveParagraph(a(p, TEXT, 'style-name')).run, href: null }, { space: true }, { inNote: false, seq: null })
    })
    void style
    return runs
  }
  const holdsBlocks = (el) => findAll(el, TABLE, 'table').length > 0 || findAll(el, DRAW, 'frame').length > 0

  const textBoxRun = (el, container, floating) => ({
    kind: 'textBox',
    width: lengthToPx(a(el, NS.svg, 'width')) || 200,
    height: lengthToPx(a(el, NS.svg, 'height')) || 30,
    left: Math.max(0, round(lengthToPx(a(el, NS.svg, 'x')) || 0)),
    ...boxLook(el),
    vertical: false,
    runs: boxRuns(container),
    floating,
  })

  /**
   * A draw:frame: a formula, a text box, a picture, or an object shown by its replacement picture or
   * drawn by LibreOffice.
   */
  const readFrame = (frame, runs, style) => {
    const anchor = a(frame, TEXT, 'anchor-type')
    const floating = Boolean(anchor && anchor !== 'as-char')
    const wrap = a(styles.get(`graphic:${a(frame, DRAW, 'style-name')}`)?.graphic, STYLE, 'wrap')
    if (floating && wrap && !['none', 'run-through'].includes(wrap)) report.add('textWrap', LOSSES.textWrap, where())
    const width = lengthToPx(a(frame, NS.svg, 'width')) || 0
    const height = lengthToPx(a(frame, NS.svg, 'height')) || 0
    const object = kid(frame, DRAW, 'object') || kid(frame, DRAW, 'object-ole')
    if (object) {
      const math = mathOf(a(object, NS.xlink, 'href') || '')
      if (math) {
        if (math.unknown.length) report.add('equationPart', LOSSES.equationPart, `${where()} (${math.unknown.join(', ')})`)
        runs.push({ kind: 'math', latex: math.latex, display: false })
        return
      }
      // A chart, from the data it keeps, as the editor's chart.
      const objectDir = decodeURIComponent(String(a(object, NS.xlink, 'href') || '').replace(/^\.\//, '').replace(/\/$/, ''))
      const options = odtChartOptions(partXml(parts, `${objectDir}/content.xml`))
      if (options) {
        runs.push({ kind: 'chart', options, width, height, floating })
        return
      }
      // Another object: the picture kept of it, when a browser can show that one; otherwise
      // LibreOffice draws it.
      const replacement = kids(frame, DRAW, 'image').map((el) => a(el, NS.xlink, 'href')).find((href) => href && WEB_IMAGE.test(href))
      const asset = replacement ? assetFor(replacement) : null
      report.add('objectPicture', LOSSES.objectPicture, where())
      if (asset) runs.push({ kind: 'image', asset, width: round(width, 1), height: round(height, 1), floating })
      else runs.push(renderJob(frame, floating))
      return
    }
    const textBox = kid(frame, DRAW, 'text-box')
    if (textBox) {
      if (holdsBlocks(textBox)) runs.push(renderJob(frame, floating))
      else runs.push(textBoxRun(frame, textBox, floating))
      return
    }
    const images = kids(frame, DRAW, 'image')
    if (!images.length) {
      runs.push(renderJob(frame, floating))
      return
    }
    // LibreOffice keeps a picture it cannot show everywhere beside a PNG of it; the PNG is the one
    // a browser draws.
    const image = images.find((el) => WEB_IMAGE.test(a(el, NS.xlink, 'href') || '')) || images[0]
    const href = a(image, NS.xlink, 'href')
    const asset = href ? assetFor(href) : null
    if (!asset) {
      report.add('pictureMissing', LOSSES.pictureMissing, where())
      return
    }
    // A cropped picture is drawn as shown.
    const clip = a(styles.get(`graphic:${a(frame, DRAW, 'style-name')}`)?.graphic, FO, 'clip')
    if (clip && /rect\((?!0[a-z]*,? 0[a-z]*,? 0[a-z]*,? 0)/.test(clip)) {
      runs.push(renderJob(frame, floating))
      return
    }
    runs.push({ kind: 'image', asset, width: round(width, 1), height: round(height, 1), floating })
  }

  // A shape: one holding only text in a plain rectangle is a text box; anything else is drawn.
  const readShape = (shape, runs) => {
    const anchor = a(shape, TEXT, 'anchor-type')
    const floating = Boolean(anchor && anchor !== 'as-char')
    const wrap = a(styles.get(`graphic:${a(shape, DRAW, 'style-name')}`)?.graphic, STYLE, 'wrap')
    if (floating && wrap && !['none', 'run-through'].includes(wrap)) report.add('textWrap', LOSSES.textWrap, where())
    const geometry = kid(shape, DRAW, 'enhanced-geometry')
    const type = a(geometry, DRAW, 'type') || ''
    const hasText = findAll(shape, TEXT, 'p').some((p) => textOf(p).trim())
    if (shape.localName === 'custom-shape' && hasText && /^(ooxml-)?rect(angle)?$/.test(type) && !holdsBlocks(shape)) {
      runs.push(textBoxRun(shape, shape, floating))
      return
    }
    runs.push(renderJob(shape, floating))
  }

  // -------------------------------------------------------------------------------------------
  // Inline content.
  // -------------------------------------------------------------------------------------------

  const pushText = (runs, text, style) => {
    if (!text) return
    const last = runs[runs.length - 1]
    if (last && last.kind === 'text' && sameStyle(last.style, style)) last.text += text
    else runs.push({ kind: 'text', text, style })
  }

  // ODF collapses white space in text the way HTML does; a space that matters is a text:s.
  const addText = (runs, raw, style, state) => {
    let text = raw.replace(/[\t\r\n]/g, ' ').replace(/ {2,}/g, ' ')
    if (state.space && text.startsWith(' ')) text = text.slice(1)
    if (!text) return
    state.space = text.endsWith(' ')
    if (style.hidden) {
      report.add('hiddenText', LOSSES.hiddenText, where())
      return
    }
    if (style.caps) text = text.toUpperCase()
    if (style.smallCaps && text.trim()) report.add('smallCaps', LOSSES.smallCaps, where())
    if (style.underlineStyle && text.trim()) report.add('underlineStyle', LOSSES.underlineStyle, where())
    if (style.effect && text.trim()) report.add('textEffects', LOSSES.textEffects, where())
    pushText(runs, text, style)
  }

  const readInline = (el, runs, style, state, ctx) => {
    for (let node = el.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3 || node.nodeType === 4) {
        addText(runs, node.data, style, state)
        continue
      }
      if (node.nodeType !== 1) continue
      const ns = node.namespaceURI
      const name = node.localName
      if (ns === TEXT) {
        switch (name) {
          case 's': {
            const count = Number(a(node, TEXT, 'c') || 1)
            if (!style.hidden) pushText(runs, ' '.repeat(count), style)
            state.space = true
            break
          }
          case 'tab':
            if (!style.hidden) pushText(runs, '\t', style)
            state.space = false
            break
          case 'line-break':
            runs.push({ kind: 'br' })
            state.space = false
            break
          case 'soft-page-break':
            break
          case 'span': {
            const spanStyle = merge(style, textStyleRun(a(node, TEXT, 'style-name')))
            readInline(node, runs, { ...spanStyle, href: style.href }, state, ctx)
            break
          }
          case 'a': {
            const href = a(node, NS.xlink, 'href') || ''
            const external = href && !href.startsWith('#')
            const linkStyle = merge(style, textStyleRun(a(node, TEXT, 'style-name')))
            if (external) readInline(node, runs, { ...linkStyle, href }, state, ctx)
            else {
              // A link to a bookmark: a cross-reference when it points at a heading or a caption
              // (numbering.mjs); otherwise its text.
              const field = { kind: 'REF', instr: '', target: decodeURIComponent(href.slice(1)).split('|')[0], link: true }
              readInline(node, runs, { ...linkStyle, href: style.href, field }, state, ctx)
            }
            break
          }
          case 'note': {
            if (ctx.inNote) break
            const kind = a(node, TEXT, 'note-class') === 'endnote' ? 'endnote' : 'footnote'
            if (kind === 'endnote') report.add('endnote', LOSSES.endnote, where())
            if (a(kid(node, TEXT, 'note-citation'), TEXT, 'label')) report.add('noteMark', LOSSES.noteMark, where())
            const id = `${kind[0]}${noteOrder.length + 1}`
            noteOrder.push(id)
            const body = kid(node, TEXT, 'note-body')
            notes.set(id, { blocks: readNoteBody(body) })
            runs.push({ kind: 'note', id })
            state.space = false
            break
          }
          case 'sequence': {
            // A caption's number: its text carries the field, for numbering.mjs.
            const name_ = a(node, TEXT, 'name') || ''
            ctx.seq = name_
            const decl = sequenceDecls.get(name_)
            const refName = a(node, TEXT, 'ref-name')
            if (refName && state.bookmarks) state.bookmarks.push(refName)
            const field = {
              kind: 'SEQ',
              instr: '',
              style: SEQ_STYLE[a(node, STYLE, 'num-format') || '1'] || 'numeric',
              chapterLevel: decl?.level || 0,
              chapterSeparator: decl?.separator || '.',
            }
            readInline(node, runs, { ...style, field }, state, ctx)
            break
          }
          case 'chapter': {
            // A caption's chapter number (or name): numbering.mjs reads it as Word's STYLEREF.
            readInline(node, runs, { ...style, field: { kind: 'STYLEREF', instr: '' } }, state, ctx)
            break
          }
          case 'sequence-ref':
          case 'bookmark-ref':
          case 'reference-ref': {
            // A cross-reference: to a caption's sequence, a bookmark or a reference mark.
            const field = { kind: 'REF', instr: '', target: a(node, TEXT, 'ref-name'), format: a(node, TEXT, 'reference-format') }
            readInline(node, runs, { ...style, field }, state, ctx)
            break
          }
          case 'bookmark':
          case 'bookmark-start':
          case 'reference-mark':
          case 'reference-mark-start':
            if (state.bookmarks && a(node, TEXT, 'name')) state.bookmarks.push(a(node, TEXT, 'name'))
            break
          case 'bookmark-end':
          case 'reference-mark-end':
          case 'change':
          case 'change-start':
          case 'change-end':
          case 'toc-mark':
          case 'toc-mark-start':
          case 'toc-mark-end':
          case 'alphabetical-index-mark':
          case 'alphabetical-index-mark-start':
          case 'alphabetical-index-mark-end':
          case 'note-citation':
            break
          case 'hidden-text':
            report.add('hiddenText', LOSSES.hiddenText, where())
            break
          case 'ruby':
            readInline(kid(node, TEXT, 'ruby-base') || node, runs, style, state, ctx)
            break
          default:
            // Fields (page-number, reference-ref, date, chapter...) and meta: the text they show,
            // which no longer updates.
            if (FIELDS.has(name)) report.add('fieldsAsText', LOSSES.fieldsAsText, where())
            readInline(node, runs, style, state, ctx)
        }
      } else if (ns === OFFICE && name === 'annotation') {
        report.add('comment', LOSSES.comment, where())
      } else if (ns === DRAW) {
        if (name === 'frame') readFrame(node, runs, style)
        else if (name === 'a') readInline(node, runs, style, state, ctx)
        else readShape(node, runs)
      } else if (ns === NS.loext && name === 'style-ref') {
        readInline(node, runs, { ...style, field: { kind: 'STYLEREF', instr: '' } }, state, ctx)
      } else if (ns === NS.loext || ns === NS.text) {
        readInline(node, runs, style, state, ctx)
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Numbering: the outline (headings) and lists.
  // -------------------------------------------------------------------------------------------

  const levelStyleOf = (listStyleEl, level) => {
    if (!listStyleEl) return null
    for (const child of kids(listStyleEl)) {
      if (Number(a(child, TEXT, 'level')) === level + 1) return child
    }
    return null
  }

  const levelInfo = (levelEl) => {
    if (!levelEl) return null
    if (levelEl.localName === 'list-level-style-bullet' || levelEl.localName === 'list-level-style-image') {
      return { ordered: false, type: bulletType(a(levelEl, TEXT, 'bullet-char') || ''), start: 1 }
    }
    const format = a(levelEl, STYLE, 'num-format') ?? '1'
    return {
      ordered: true,
      format,
      type: LIST_TYPE[format] || 'decimal',
      start: Number(a(levelEl, TEXT, 'start-value') || 1),
      // Legal numbering, which shows the levels above in digits.
      legal: a(levelEl, NS.loext, 'is-legal') === 'true',
      prefix: a(levelEl, STYLE, 'num-prefix') || '',
      suffix: a(levelEl, STYLE, 'num-suffix') || '',
      display: Number(a(levelEl, TEXT, 'display-levels') || 1),
      pattern: a(levelEl, NS.loext, 'num-list-format'),
    }
  }

  const numberTextFor = (listStyleEl, counters, level) => {
    const info = levelInfo(levelStyleOf(listStyleEl, level))
    if (!info || !info.ordered || !info.format) return ''
    const shown = (k) => {
      const each = levelInfo(levelStyleOf(listStyleEl, k))
      const format = info.legal ? 'decimal' : NUMBER_FORMAT[each?.format] || 'decimal'
      return formatNumber(counters[k] ?? each?.start ?? 1, format)
    }
    if (info.pattern) return info.pattern.replace(/%(\d)%/g, (_, k) => shown(Number(k) - 1))
    const from = Math.max(0, level - info.display + 1)
    const numbers = []
    for (let k = from; k <= level; k += 1) numbers.push(shown(k))
    return `${info.prefix}${numbers.join('.')}${info.suffix}`
  }

  /**
   * A level of an ODF list or outline style in Word's terms, as numbering.mjs reads one: its numeral
   * format, its text with %1..%9 for the levels' numbers, its start.
   */
  const wordLevel = (listStyleEl, level) => {
    const info = levelInfo(levelStyleOf(listStyleEl, level))
    if (!info || !info.ordered || !info.format) return null
    const display = Math.min(info.display, level + 1)
    const text = info.pattern
      ? info.pattern.replace(/%(\d)%/g, '%$1')
      : `${info.prefix}${Array.from({ length: display }, (_, k) => `%${level - display + k + 2}`).join('.')}${info.suffix}`
    return { format: NUMBER_FORMAT[info.format] || 'decimal', text, start: info.start, legal: info.legal }
  }
  const numberingOf = (listStyleEl, level) => ({
    level: wordLevel(listStyleEl, level),
    levels: Array.from({ length: 9 }, (_, k) => wordLevel(listStyleEl, k)),
  })

  const outlineCounters = []
  const headingNumber = (h, level, resolved) => {
    // A heading whose style says no list ("") is not numbered by the outline either.
    if (!outlineStyle || a(h, TEXT, 'is-list-header') === 'true' || resolved?.listStyle === '') return null
    const own = kid(h, TEXT, 'number')
    const index = level - 1
    const info = levelInfo(levelStyleOf(outlineStyle, index))
    if (!info || !info.ordered || !info.format) return null
    const restart = a(h, TEXT, 'start-value')
    outlineCounters[index] =
      restart !== null ? Number(restart) : outlineCounters[index] === undefined || outlineCounters[index] === null ? info.start : outlineCounters[index] + 1
    for (let k = index + 1; k < 10; k += 1) outlineCounters[k] = null
    return {
      text: own ? textOf(own) : numberTextFor(outlineStyle, outlineCounters, index),
      ...numberingOf(outlineStyle, index),
    }
  }

  const sequenceDecls = new Map()
  // The page's colour and line numbers: the editor's own page settings.
  const page = { background: null, lineNumbers: false, watermark: null }

  // A list's count, by the list it continues.
  const listCounters = new Map()
  const lastListOfStyle = new Map()
  const listsById = new Map()
  let listSerial = 0

  // -------------------------------------------------------------------------------------------
  // Paragraphs and blocks.
  // -------------------------------------------------------------------------------------------

  const styleKeyFor = (resolved, role, level, inTable) => {
    if (role === 'heading') return `heading${level}`
    if (role === 'caption') return 'caption'
    const named = resolved.named?.name || null
    if (!named || named === normalName) return inTable ? 'tableText' : 'normal'
    return `style:${resolved.named.displayName}`
  }
  const rememberStyle = (key, resolved) => {
    if (usedStyles.has(key)) return
    const named = resolved.named ? resolveParagraph(resolved.named.name) : resolved
    usedStyles.set(key, { name: resolved.named?.displayName || 'Normal', para: named.para, run: named.run })
  }

  let currentMaster = null
  const sectionStarts = []

  const readParagraph = (el, ctx) => {
    if (!ctx.inNote) paragraphCount += 1
    const styleName = a(el, TEXT, 'style-name')
    const resolved = resolveParagraph(styleName)
    const blocks = []
    // A paragraph naming a master page starts a page of that kind.
    const master = [...resolved.chain].reverse().find((style) => style.masterPage)?.masterPage || null
    if (master && !ctx.inNote && !ctx.inTable) {
      if (currentMaster === null) currentMaster = master
      else blocks.push({ kind: 'sectionStart', master, pageNumberStart: resolved.extra.pageNumberStart ?? null })
    } else if (resolved.extra.breakBefore === 'page' && !ctx.inNote) blocks.push({ kind: 'pageBreak' })
    if (resolved.extra.breakBefore === 'column' && !ctx.inNote && !ctx.inTable) blocks.push({ kind: 'columnBreak' })
    if (currentMaster === null && !ctx.inNote) currentMaster = master || ''

    const runs = []
    const state = { space: true, bookmarks: [] }
    const inlineCtx = { inNote: ctx.inNote, seq: null }
    readInline(el, runs, { ...resolved.run, href: null }, state, inlineCtx)
    // Trailing white space at the end of a paragraph is not shown.
    const last = runs[runs.length - 1]
    if (last && last.kind === 'text' && !/\S/.test(last.text) && runs.length > 1) runs.pop()

    let level = null
    if (!ctx.inNote && is(el, TEXT, 'h')) {
      const outline = Number(a(el, TEXT, 'outline-level') || resolved.outline || 1)
      if (outline > 6) report.add('deepHeading', LOSSES.deepHeading, where())
      level = Math.min(outline, 6)
    }
    const caption = !ctx.inNote && !level && resolved.names.includes('caption')
    const role = level ? 'heading' : caption ? 'caption' : 'body'
    let captionOf = null
    if (caption && inlineCtx.seq) captionOf = SEQ_TABLE.test(inlineCtx.seq) ? 'table' : 'figure'
    else if (caption && resolved.names.some((name) => SEQ_TABLE.test(name))) captionOf = 'table'

    let numberText = null
    let headingNumbering = null
    if (level && !ctx.list) {
      const counted = headingNumber(el, level, resolved)
      if (counted?.text && counted.level) {
        numberText = counted.text
        headingNumbering = { level: counted.level, levels: counted.levels }
      }
    }
    if (level && ctx.list?.numberText && ctx.list.numbering?.level) {
      numberText = ctx.list.numberText
      headingNumbering = ctx.list.numbering
    }
    if (resolved.extra.decorated && runs.length) report.add('paragraphBorder', LOSSES.paragraphBorder, where())
    if (resolved.extra.dropCap) report.add('dropCap', LOSSES.dropCap, where())
    if (resolved.extra.tabStops && runs.some((run) => run.kind === 'text' && run.text.includes('\t'))) {
      report.add('tabStops', LOSSES.tabStops, where())
    }

    if (role === 'body' && !ctx.list) {
      if ((resolved.extra.left ?? 0) > 0 || (resolved.extra.right ?? 0) > 0 || (resolved.para.indent ?? 0) < 0) {
        report.add('leftIndent', LOSSES.leftIndent, where())
      }
    }

    const styleKey = ctx.inNote ? 'note' : styleKeyFor(resolved, role, level, ctx.inTable)
    rememberStyle(styleKey, resolved)
    blocks.push({
      kind: 'paragraph',
      role,
      level,
      captionOf,
      styleKey,
      para: resolved.para,
      runs,
      list: role === 'body' && ctx.list ? ctx.list.item : null,
      numberText,
      headingNumbering,
      seq: inlineCtx.seq,
      bookmarks: state.bookmarks,
      styleName: resolved.named?.displayName || null,
      source: paragraphCount,
    })
    if (resolved.extra.breakAfter === 'page' && !ctx.inNote) blocks.push({ kind: 'pageBreak' })
    if (resolved.extra.breakAfter === 'column' && !ctx.inNote && !ctx.inTable) blocks.push({ kind: 'columnBreak' })
    return blocks
  }

  const readList = (list, ctx, level, inherited) => {
    const styleName = a(list, TEXT, 'style-name') || inherited.styleName
    const listStyleEl = styleName ? listStyles.get(styleName) : null
    let key = inherited.key
    if (level === 0) {
      const continueList = a(list, TEXT, 'continue-list')
      const continueNumbering = a(list, TEXT, 'continue-numbering') === 'true'
      if (continueList && listsById.has(continueList)) key = listsById.get(continueList)
      else if (continueNumbering && lastListOfStyle.has(styleName)) key = lastListOfStyle.get(styleName)
      else {
        listSerial += 1
        key = `list${listSerial}`
        listCounters.set(key, [])
      }
      const id = a(list, NS.xml, 'id')
      if (id) listsById.set(id, key)
      if (styleName) lastListOfStyle.set(styleName, key)
    }
    const counters = listCounters.get(key) || []
    listCounters.set(key, counters)
    const blocks = []
    for (const item of kids(list)) {
      const header = is(item, TEXT, 'list-header')
      if (!is(item, TEXT, 'list-item') && !header) continue
      const info = levelInfo(levelStyleOf(listStyleEl, level))
      let listInfo = null
      let numberText = null
      if (!header) {
        const start = a(item, TEXT, 'start-value')
        counters[level] =
          start !== null ? Number(start) : counters[level] === undefined || counters[level] === null ? info?.start ?? 1 : counters[level] + 1
        for (let k = level + 1; k < 10; k += 1) counters[k] = null
        if (info && (info.ordered ? info.format : true)) {
          let template = null
          if (info.ordered) {
            // In Word's spelling, which markerTemplate reads: `%1%.%2%.` is `%1.%2.`.
            const spelled = info.pattern
              ? info.pattern.replace(/%(\d)%/g, '%$1')
              : `${info.prefix}${Array.from({ length: Math.min(info.display, level + 1) }, (_, k) => `%${level - Math.min(info.display, level + 1) + k + 2}`).join('.')}${info.suffix}`
            template = markerTemplate(spelled, level)
            if (template === undefined) report.add('listMarker', LOSSES.listMarker, where())
          }
          numberText = numberTextFor(listStyleEl, counters, level)
          listInfo = { key, level, ordered: info.ordered, type: info.type, template: template ?? null, value: counters[level], marker: info.ordered ? numberText : null }
        }
      }
      let first = true
      for (const child of kids(item)) {
        if (is(child, TEXT, 'list')) {
          blocks.push(...readList(child, ctx, level + 1, { key, styleName }))
        } else if (is(child, TEXT, 'p') || is(child, TEXT, 'h')) {
          // Only an item's first paragraph carries its number; the rest continue it.
          const listCtx = first && listInfo ? { item: listInfo, numberText, numbering: numberingOf(listStyleEl, level) } : null
          blocks.push(...readParagraph(child, { ...ctx, list: listCtx }))
          first = false
        } else if (is(child, TABLE, 'table')) {
          blocks.push(readTable(child, ctx))
          first = false
        }
      }
    }
    return blocks
  }

  // -------------------------------------------------------------------------------------------
  // Tables.
  // -------------------------------------------------------------------------------------------

  const borderOf = (value) => {
    if (!value || value === 'none') return 'none'
    const parts_ = value.trim().split(/\s+/)
    let width = 0.5
    let line = 'solid'
    let colour = '#000000'
    for (const piece of parts_) {
      if (/^(solid|double|dotted|dashed|none|hidden|groove|ridge|inset|outset)$/.test(piece)) {
        line = piece === 'hidden' ? 'none' : ['groove', 'ridge', 'inset', 'outset'].includes(piece) ? 'solid' : piece
      } else if (piece.startsWith('#')) colour = hexColour(piece) || colour
      else if (lengthToPt(piece) !== null) width = round(lengthToPt(piece), 2)
    }
    return line === 'none' ? 'none' : `${width}pt ${line} ${colour}`
  }

  const cellProps = (styleName) => {
    const style = styleName ? styles.get(`table-cell:${styleName}`) : null
    const props = style?.cell
    const vertical = a(props, STYLE, 'vertical-align')
    const writing = a(props, STYLE, 'writing-mode') || a(props, STYLE, 'direction')
    if (['middle', 'bottom'].includes(vertical) || (writing && /tb-|ttb/.test(writing))) {
      report.add('cellAlignment', LOSSES.cellAlignment, where())
    }
    const all = a(props, FO, 'border')
    const side = (name) => borderOf(a(props, FO, `border-${name}`) ?? all)
    return {
      background: hexColour(a(props, FO, 'background-color')),
      borders: { top: side('top'), right: side('right'), bottom: side('bottom'), left: side('left') },
    }
  }

  const readTable = (tableEl, ctx) => {
    const tableProps = styles.get(`table:${a(tableEl, TABLE, 'style-name')}`)
    const tableStyleEl = tableProps && kid(findTableStyle(tableProps.name), STYLE, 'table-properties')
    const align = a(tableStyleEl, TABLE, 'align')
    if (['center', 'right'].includes(align) || (align === 'margins' && (lengthToPt(a(tableStyleEl, FO, 'margin-left')) ?? 0) > 1)) {
      report.add('tableAlignment', LOSSES.tableAlignment, where())
    }
    const columns = []
    const collectColumns = (el) => {
      for (const child of kids(el)) {
        if (is(child, TABLE, 'table-column')) {
          const repeat = Number(a(child, TABLE, 'number-columns-repeated') || 1)
          const style = styles.get(`table-column:${a(child, TABLE, 'style-name')}`)
          const width = lengthToPx(a(style?.column, STYLE, 'column-width')) || 0
          for (let i = 0; i < Math.min(repeat, 1000); i += 1) columns.push(round(width, 0))
        } else if (['table-columns', 'table-header-columns', 'table-column-group'].includes(child.localName) && child.namespaceURI === TABLE) {
          collectColumns(child)
        }
      }
    }
    collectColumns(tableEl)
    const rows = []
    const collectRows = (el, header) => {
      for (const child of kids(el)) {
        if (is(child, TABLE, 'table-row')) {
          const repeat = Math.min(Number(a(child, TABLE, 'number-rows-repeated') || 1), 1000)
          for (let i = 0; i < repeat; i += 1) rows.push({ el: child, header })
        } else if (is(child, TABLE, 'table-header-rows')) collectRows(child, true)
        else if (['table-rows', 'table-row-group'].includes(child.localName) && child.namespaceURI === TABLE) {
          collectRows(child, header)
        }
      }
    }
    collectRows(tableEl, false)
    const out = rows.map(({ el, header }) => {
      const cells = []
      let column = 0
      for (const cellEl of kids(el)) {
        if (is(cellEl, TABLE, 'covered-table-cell')) {
          column += Number(a(cellEl, TABLE, 'number-columns-repeated') || 1)
          continue
        }
        if (!is(cellEl, TABLE, 'table-cell')) continue
        const repeat = Math.min(Number(a(cellEl, TABLE, 'number-columns-repeated') || 1), 1000)
        const colspan = Number(a(cellEl, TABLE, 'number-columns-spanned') || 1)
        const rowspan = Number(a(cellEl, TABLE, 'number-rows-spanned') || 1)
        const { background, borders } = cellProps(a(cellEl, TABLE, 'style-name'))
        for (let i = 0; i < repeat; i += 1) {
          const blocks = readBlocks(cellEl, { ...ctx, inTable: true })
          cells.push({
            colspan,
            rowspan,
            background,
            borders,
            widths: columns.slice(column, column + colspan),
            blocks: blocks.length ? blocks : [emptyParagraph()],
          })
          column += colspan
        }
      }
      return { header, cells }
    })
    return { kind: 'table', columns, rows: out }
  }

  const emptyParagraph = () => {
    const resolved = resolveParagraph(normalName)
    rememberStyle('tableText', resolved)
    return {
      kind: 'paragraph',
      role: 'body',
      level: null,
      captionOf: null,
      styleKey: 'tableText',
      para: resolved.para,
      runs: [],
      list: null,
      numberText: null,
      source: paragraphCount,
    }
  }

  const readNoteBody = (body) =>
    readBlocks(body, { inNote: true, inTable: false }).filter((block) => {
      if (block.kind === 'paragraph') {
        if (block.runs.some((run) => run.kind === 'image')) {
          report.add('noteContent', LOSSES.noteContent, where())
          block.runs = block.runs.filter((run) => run.kind !== 'image')
        }
        return true
      }
      report.add('noteContent', LOSSES.noteContent, where())
      return false
    })

  const readBlocks = (parent, ctx) => {
    const blocks = []
    for (const child of kids(parent)) {
      if (child.namespaceURI === TEXT) {
        switch (child.localName) {
          case 'p':
          case 'h': {
            const made = readParagraph(child, ctx)
            // Its source, for LibreOffice to measure it should it fall in columns (index.mjs).
            const paragraphs = made.filter((block) => block.kind === 'paragraph')
            if (!ctx.inTable && !ctx.inNote && paragraphs.length === 1) paragraphs[0].sourceEl = child
            blocks.push(...made)
            break
          }
          case 'list':
            blocks.push(...readList(child, ctx, 0, {}))
            break
          case 'section': {
            // A section in columns is the editor's columns block, as in a .docx.
            const style = styles.get(`section:${a(child, TEXT, 'style-name')}`)
            const columns = find(style?.section, STYLE, 'columns')
            const count = Number(a(columns, FO, 'column-count') || 1)
            const inner = readBlocks(child, ctx)
            if (count > 1 && !ctx.inTable && !ctx.inNote) {
              const page = sectionFor(currentMaster || 'Standard')
              const gap = lengthToPx(a(columns, FO, 'column-gap')) ?? 48
              blocks.push(...inColumns(inner, { ...page, columns: count, columnSpace: gap }, report, `section ${a(child, TEXT, 'name') || ''}`.trim()))
            } else blocks.push(...inner.filter((block) => block.kind !== 'columnBreak'))
            break
          }
          case 'table-of-content': {
            const title = find(child, TEXT, 'index-title')
            if (title) blocks.push(...readBlocks(title, ctx))
            report.add('tocEntries', LOSSES.tocEntries, where())
            blocks.push({ kind: 'toc' })
            break
          }
          case 'illustration-index':
          case 'table-index':
          case 'alphabetical-index':
          case 'bibliography':
          case 'object-index':
          case 'user-index':
            report.add('index', LOSSES.index, where())
            break
          case 'tracked-changes':
            for (const region of kids(child, TEXT, 'changed-region')) {
              if (kid(region, TEXT, 'insertion')) report.add('trackedInsertion', LOSSES.trackedInsertion, null)
              if (kid(region, TEXT, 'deletion')) report.add('trackedDeletion', LOSSES.trackedDeletion, null)
            }
            break
          default:
            break
        }
      } else if (is(child, TABLE, 'table')) {
        if (ctx.inNote) {
          for (const p of findAll(child, TEXT, 'p')) blocks.push(...readParagraph(p, ctx))
          report.add('noteContent', LOSSES.noteContent, where())
        } else {
          const table = readTable(child, ctx)
          if (!ctx.inTable) table.sourceEl = child
          blocks.push(table)
        }
      } else if (child.namespaceURI === DRAW) {
        // A drawing anchored to the page rather than to text.
        const runs = []
        if (child.localName === 'frame') readFrame(child, runs, { ...EMPTY_RUN(), href: null })
        else readShape(child, runs)
        if (runs.length) {
          const resolved = resolveParagraph(normalName)
          blocks.push({ kind: 'paragraph', role: 'body', level: null, captionOf: null, styleKey: 'normal', para: resolved.para, runs, list: null, numberText: null, source: paragraphCount })
        }
      }
    }
    return blocks
  }

  // -------------------------------------------------------------------------------------------
  // Pages.
  // -------------------------------------------------------------------------------------------

  /**
   * A master page's page numbers, for the editor's page number settings: the header or footer
   * paragraph holding the page number becomes the template, its words kept, the page number as
   * {number} and the page count as {total}.
   */
  const pageLine = (p) => {
    let out = ''
    let page = false
    let other = false
    const walk = (el) => {
      for (let node = el.firstChild; node; node = node.nextSibling) {
        if (node.nodeType === 3) out += node.data
        else if (node.nodeType !== 1) continue
        else if (is(node, TEXT, 'page-number')) {
          out += '{number}'
          page = true
        } else if (is(node, TEXT, 'page-count')) out += '{total}'
        else if (is(node, TEXT, 's')) out += ' '.repeat(Number(a(node, TEXT, 'c') || 1))
        else if (is(node, TEXT, 'tab')) out += ' '
        else if (node.namespaceURI === DRAW) other = true
        else walk(node)
      }
    }
    walk(p)
    return { template: out.replace(/\s+/g, ' ').trim(), page, other }
  }
  const readBand = (band, side) => {
    if (!band || a(band, STYLE, 'display') === 'false') return { number: null, text: false }
    // Word's watermark, as LibreOffice keeps it: a shape in the header. The editor's own watermark.
    for (const shape of findAll(band, DRAW, 'custom-shape')) {
      if (/WaterMark/i.test(a(shape, DRAW, 'name') || '')) {
        const text = findAll(shape, TEXT, 'p').map(textOf).join(' ').trim()
        if (text) page.watermark = { text, fontColor: '#c0c0c0', fontFamily: null }
        shape.parentNode.removeChild(shape)
      }
    }
    let number = null
    let text = false
    for (const p of [...findAll(band, TEXT, 'p'), ...findAll(band, TEXT, 'h')]) {
      const line = pageLine(p)
      if (line.page && !number) {
        const align = resolveParagraph(a(p, TEXT, 'style-name')).para.align || 'left'
        number = { position: `${side}-${align === 'justify' ? 'left' : align}`, template: line.template }
        if (line.other) text = true
      } else if (line.template || line.other) text = true
    }
    if (findAll(band, TABLE, 'table').length) text = true
    return { number, text }
  }
  const pageNumbersOf = (master) => {
    const usual = [['footer', 'bottom'], ['header', 'top']].map(([kind, side]) => readBand(kid(master, STYLE, kind), side))
    const found = usual.find((band) => band.number)
    const out = {
      pageNumberPosition: found?.number.position || null,
      pageNumberTemplate: found?.number.template || null,
      pageNumberFirstPosition: null,
      headerFooterText: usual.some((band) => band.text),
    }
    const firstBands = [['footer-first', 'bottom'], ['header-first', 'top']].filter(([kind]) => kid(master, STYLE, kind))
    if (found && firstBands.length) {
      const first = firstBands.map(([kind, side]) => readBand(kid(master, STYLE, kind), side)).find((band) => band.number)
      if (first) out.pageNumberFirstPosition = first.number.position
      else report.add('firstPageNumber', LOSSES.firstPageNumber, null)
    }
    if (kid(master, STYLE, 'header-left') || kid(master, STYLE, 'footer-left')) report.add('evenOddPages', LOSSES.evenOddPages, null)
    return out
  }

  // Headers and footers that grow with their text, for index.mjs to measure (see sectionFor).
  const growingBands = []
  // A band's text height in cm, near enough to stand in where LibreOffice cannot measure it: each
  // paragraph's lines at its font size and line spacing, its spacing and the pictures in it; each table
  // row as tall as its tallest cell and at least its set height; regions side by side as the tallest.
  const estimateBandText = (el, widthCm) => {
    const paragraphPt = (p, widthPt) => {
      const style = resolveParagraph(a(p, TEXT, 'style-name'))
      const size = style.run?.fontSize || 12
      const lines = Math.max(1, Math.ceil((textOf(p).length * size * 0.5) / widthPt))
      const lineHeight = style.para?.lineHeight
      const line = typeof lineHeight === 'number' ? size * 1.17 * lineHeight : Math.max(lineHeight?.pt ?? 0, size * 1.17)
      // A frame in the line, or anchored with the text wrapped round it, takes its height; one the text
      // runs through, a page background or a watermark say, takes none.
      const takesRoom = (frame) =>
        a(frame, TEXT, 'anchor-type') === 'as-char' || a(styles.get(`graphic:${a(frame, DRAW, 'style-name')}`)?.graphic, STYLE, 'wrap') !== 'run-through'
      const picture = Math.max(0, ...findAll(p, DRAW, 'frame').filter(takesRoom).map((frame) => ((lengthToCm(a(frame, NS.svg, 'height')) ?? 0) / 2.54) * 72))
      return Math.max(lines * line, picture) + (style.para?.marginTop || 0) + (style.para?.marginBottom || 0)
    }
    const rowsOf = (table) =>
      kids(table).flatMap((child) =>
        is(child, TABLE, 'table-row') ? [child] : ['table-header-rows', 'table-rows', 'table-row-group'].some((name) => is(child, TABLE, name)) ? rowsOf(child) : [],
      )
    const blocksPt = (parent, widthPt) => {
      let total = 0
      const regions = []
      for (const child of kids(parent)) {
        if (is(child, TEXT, 'p') || is(child, TEXT, 'h')) total += paragraphPt(child, widthPt)
        else if (is(child, TEXT, 'list') || is(child, TEXT, 'list-item') || is(child, TEXT, 'section')) total += blocksPt(child, widthPt)
        else if (child.namespaceURI === STYLE && /^region-/.test(child.localName)) regions.push(blocksPt(child, widthPt / 3))
        else if (is(child, TABLE, 'table')) {
          for (const row of rowsOf(child)) {
            const props = kid(styles.get(`table-row:${a(row, TABLE, 'style-name')}`)?.element, STYLE, 'table-row-properties')
            const exact = props && a(props, STYLE, 'use-optimal-row-height') === 'false' ? lengthToPt(a(props, STYLE, 'row-height')) : null
            const least = lengthToPt(a(props, STYLE, 'min-row-height')) || 0
            const cells = kids(row, TABLE, 'table-cell')
            // A cell's padding, from its style.
            const padding = (cell) => {
              const props = styles.get(`table-cell:${a(cell, TABLE, 'style-name')}`)?.cell
              return ['top', 'bottom'].reduce((sum, side) => sum + (lengthToPt(a(props, FO, `padding-${side}`) || a(props, FO, 'padding')) || 0), 0)
            }
            const content = Math.max(0, ...cells.map((cell) => blocksPt(cell, widthPt / Math.max(1, cells.length)) + padding(cell)))
            total += exact ?? Math.max(least, content)
          }
        }
      }
      return total + Math.max(0, ...regions)
    }
    return (blocksPt(el, (widthCm / 2.54) * 72) / 72) * 2.54
  }
  const sectionFor = (masterName) => {
    const master = masterPages.get(masterName) || masterPages.get('Standard') || [...masterPages.values()][0]
    const layout = master ? pageLayouts.get(a(master, STYLE, 'page-layout-name')) : null
    const props = kid(layout, STYLE, 'page-layout-properties')
    const width = lengthToCm(a(props, FO, 'page-width')) ?? 21
    const height = lengthToCm(a(props, FO, 'page-height')) ?? 29.7
    const paper = paperSize(width, height)
    // A page with a header or footer keeps them inside its margins in Word and outside in ODF: the
    // text starts below the header and the space after it. With dynamic spacing, as LibreOffice writes
    // a page it read from a .docx, that space is already part of the header's height; without it, as
    // LibreOffice's own pages are, it comes on top (fo:margin-bottom under a header, fo:margin-top
    // over a footer).
    // A band of a fixed height (svg:height) is that tall, its spacing included. One with only a least
    // height (fo:min-height) grows with its text, as LibreOffice lays it out: index.mjs measures its
    // text and adds what it takes beyond that least height (`growing`).
    const growing = []
    const band = (kind) => {
      const bandEl = master && kid(master, STYLE, kind)
      const used = bandEl && a(bandEl, STYLE, 'display') !== 'false'
      const bandProps = kid(kid(layout, STYLE, `${kind}-style`), STYLE, 'header-footer-properties')
      if (!used || !bandProps) return 0
      const fixed = lengthToCm(a(bandProps, NS.svg, 'height'))
      const height = fixed ?? lengthToCm(a(bandProps, FO, 'min-height')) ?? 0
      const dynamic = a(bandProps, STYLE, 'dynamic-spacing') === 'true'
      const spacing = lengthToCm(a(bandProps, FO, kind === 'header' ? 'margin-bottom' : 'margin-top')) ?? 0
      // A fixed height holds its spacing, as LibreOffice lays it out, and does not grow.
      if (fixed !== null) return fixed
      const pageWidth = lengthToCm(a(props, FO, 'page-width')) ?? 21
      const sides = ['margin-left', 'margin-right'].reduce((sum, name) => sum + (lengthToCm(a(props, FO, name)) ?? 2) + (lengthToCm(a(bandProps, FO, name)) ?? 0), 0)
      // A band holding a table, a picture or a frame is laid out with its page; one of plain paragraphs
      // is measured alone (index.mjs).
      const complex = findAll(bandEl, TABLE, 'table').length > 0 || [...bandEl.getElementsByTagName('*')].some((node) => node.namespaceURI === DRAW)
      growing.push({ format: 'odt', kind, el: bandEl, widthCm: pageWidth - sides, least: height, spacing, dynamic, key: `${masterName}:${kind}`, where: `page style ${masterName}`, estimate: estimateBandText(bandEl, pageWidth - sides), complex, master: masterName })
      return dynamic ? height : height + spacing
    }
    // A page's border and its padding put the text further in, on each side, as LibreOffice lays it
    // out. The editor draws no border (the report says so), but its text starts where LibreOffice's does.
    const inset = (name) => {
      const border = a(props, FO, `border-${name}`) || a(props, FO, 'border')
      const width = border && border !== 'none' ? lengthToCm(border.trim().split(/\s+/)[0]) ?? 0 : 0
      const padding = lengthToCm(a(props, FO, `padding-${name}`) || a(props, FO, 'padding')) ?? 0
      return width + padding
    }
    const extra = { top: band('header'), bottom: band('footer'), left: 0, right: 0 }
    const margin = (name) => round((lengthToCm(a(props, FO, `margin-${name}`)) ?? 2) + extra[name] + inset(name), 2)
    const columns = Number(a(find(props, STYLE, 'columns'), FO, 'column-count') || 1)
    const pageBorder = ['border', 'border-top', 'border-bottom', 'border-left', 'border-right'].some((side) => {
      const value = a(props, FO, side)
      return value && value !== 'none'
    })
    const pageColour = hexColour(a(props, FO, 'background-color'))
    if (pageBorder) report.add('pageDecoration', LOSSES.pageDecoration, null)
    if (pageColour && pageColour !== '#ffffff' && !page.background) page.background = pageColour
    const numbers = master ? pageNumbersOf(master) : { pageNumberPosition: null, headerFooterText: false }
    const marginOut = { top: margin('top'), right: margin('right'), bottom: margin('bottom'), left: margin('left') }
    // Its height, for a page LibreOffice lays out.
    for (const each of growing) growingBands.push({ ...each, margin: marginOut, side: each.kind === 'header' ? 'top' : 'bottom', heightCm: height })
    return {
      type: 'nextPage',
      size: paper.size,
      orientation: paper.orientation,
      margin: marginOut,
      pageNumberFormat: PAGE_NUMBER_FORMAT[a(props, STYLE, 'num-format')] ?? null,
      pageNumberStart: null,
      columns,
      ...numbers,
    }
  }

  // -------------------------------------------------------------------------------------------
  // Read it all.
  // -------------------------------------------------------------------------------------------

  const textEl = find(content.documentElement, OFFICE, 'text')
  for (const decl of findAll(textEl, TEXT, 'sequence-decl')) {
    sequenceDecls.set(a(decl, TEXT, 'name'), {
      level: Number(a(decl, TEXT, 'display-outline-level') || 0),
      separator: a(decl, TEXT, 'separator') || '.',
    })
  }
  const lineNumbers = find(stylesDoc?.documentElement, TEXT, 'linenumbering-configuration')
  // Lines are numbered unless the configuration says not: true is ODF's default.
  if (lineNumbers && a(lineNumbers, TEXT, 'number-lines') !== 'false') page.lineNumbers = true
  const raw = readBlocks(textEl, { inNote: false, inTable: false })

  const first = sectionFor(currentMaster || 'Standard')
  const sections = [first]
  const blocks = []
  let previous = first
  for (const block of raw) {
    if (block.kind !== 'sectionStart') {
      blocks.push(block)
      continue
    }
    const next = sectionFor(block.master)
    next.pageNumberStart = block.pageNumberStart
    sections.push(next)
    blocks.push({ kind: 'section', section: next, previous })
    previous = next
  }
  for (const section of sections) {
    if (section.columns > 1) report.add('columns', LOSSES.columns, null)
    if (section.headerFooterText) report.add('headerFooter', LOSSES.headerFooter, null)
  }

  const styleOfName = (name) => {
    const resolved = resolveParagraph(name)
    return { name: resolved.named?.displayName || decodeName(name), para: resolved.para, run: resolved.run }
  }
  const out = Object.fromEntries(usedStyles)
  out.normal = out.normal || styleOfName(normalName)
  for (let level = 1; level <= 6; level += 1) {
    const key = `heading${level}`
    if (!out[key] && styles.has(`paragraph:Heading_20_${level}`)) out[key] = styleOfName(`Heading_20_${level}`)
  }
  if (!out.caption && styles.has('paragraph:Caption')) out.caption = styleOfName('Caption')

  const title = meta ? textOf(find(meta.documentElement, NS.dc, 'title')).trim() : ''
  return {
    format: 'odt',
    package: { format: 'odt', parts },
    page,
    title,
    firstSection: first,
    growingBands,
    blocks,
    notes,
    noteOrder,
    styles: out,
    assets: [...assets.values()],
    report,
  }
}
