/**
 * Reads a .docx (WordprocessingML) into the import model (model.mjs).
 *
 * Only what the editor can keep is read; everything else is named in the report. Formatting is
 * resolved the way Word resolves it: document defaults, then the paragraph style and the styles it
 * is based on, then a character style, then what is set on the paragraph or run itself.
 */
import {
  attr,
  find,
  findAll,
  is,
  kid,
  kids,
  partText,
  partXml,
  textOf,
  unzip,
} from './xml.mjs'
import {
  EMPTY_PARA,
  EMPTY_RUN,
  LOSSES,
  Report,
  merge,
} from './model.mjs'
import { XMLSerializer } from '@xmldom/xmldom'

import { chartOptions } from './charts.mjs'
import { ommlToLatex } from './math.mjs'
import {
  HIGHLIGHT,
  cmToPx,
  emuToPx,
  halfPointsToPt,
  hexColour,
  lengthToPt,
  lengthToPx,
  paperSize,
  round,
  twipsToCm,
  twipsToPt,
  twipsToPx,
} from './units.mjs'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PR = 'http://schemas.openxmlformats.org/package/2006/relationships'
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const V = 'urn:schemas-microsoft-com:vml'
const O = 'urn:schemas-microsoft-com:office:office'
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const DC = 'http://purl.org/dc/elements/1.1/'

const GRAPHIC = {
  picture: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
  shape: 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
  group: 'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup',
  canvas: 'http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas',
  chart: 'http://schemas.openxmlformats.org/drawingml/2006/chart',
  diagram: 'http://schemas.openxmlformats.org/drawingml/2006/diagram',
}

const REL_TYPE = (name) => `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${name}`

const wAttr = (el, name) => attr(el, W, name)
const wVal = (el) => wAttr(el, 'val')
const num = (value) => {
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : null
}

// A toggle property: present means on, unless its value says off.
const toggle = (el) => {
  if (!el) return null
  const value = wVal(el)
  return !(value === '0' || value === 'false' || value === 'off')
}

// ---------------------------------------------------------------------------------------------
// The package: relationships and parts.
// ---------------------------------------------------------------------------------------------

const resolveTarget = (base, target) => {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').filter(Boolean)
  for (const piece of target.split('/')) {
    if (piece === '..') parts.pop()
    else if (piece !== '.') parts.push(piece)
  }
  return parts.join('/')
}

const relsFor = (parts, partName) => {
  const slash = partName.lastIndexOf('/')
  const dir = partName.slice(0, slash + 1)
  const file = partName.slice(slash + 1)
  const doc = partXml(parts, `${dir}_rels/${file}.rels`)
  const map = new Map()
  if (!doc) return map
  for (const rel of kids(doc.documentElement, PR, 'Relationship')) {
    const target = rel.getAttribute('Target') || ''
    const external = rel.getAttribute('TargetMode') === 'External'
    map.set(rel.getAttribute('Id'), {
      type: rel.getAttribute('Type'),
      target: external ? target : resolveTarget(dir, target),
      external,
    })
  }
  return map
}

const relOfType = (rels, type) => [...rels.values()].find((rel) => rel.type === REL_TYPE(type))

// ---------------------------------------------------------------------------------------------
// Formatting properties.
// ---------------------------------------------------------------------------------------------

const readFonts = (rFonts, theme) => {
  if (!rFonts) return null
  const named = wAttr(rFonts, 'ascii') || wAttr(rFonts, 'hAnsi') || wAttr(rFonts, 'cs')
  if (named) return named
  const themed = wAttr(rFonts, 'asciiTheme') || wAttr(rFonts, 'hAnsiTheme')
  if (themed) return themed.startsWith('major') ? theme.major : theme.minor
  return null
}

const readRunProps = (rPr, theme) => {
  const out = {}
  if (!rPr) return out
  const get = (name) => kid(rPr, W, name)
  out.bold = toggle(get('b'))
  out.italic = toggle(get('i'))
  const u = get('u')
  if (u) {
    const kind = wVal(u) || 'single'
    out.underline = !['none', '0', 'false'].includes(kind)
    // Only a single line is kept: the editor's underline has no style.
    if (out.underline && !['single', 'words'].includes(kind)) out.underlineStyle = kind
  }
  const strike = toggle(get('strike'))
  const dstrike = toggle(get('dstrike'))
  if (strike !== null || dstrike !== null) out.strike = Boolean(strike || dstrike)
  const vert = wVal(get('vertAlign'))
  if (vert) out.vertAlign = vert === 'superscript' ? 'super' : vert === 'subscript' ? 'sub' : null
  else {
    // Raised or lowered text, as LibreOffice writes the sub and superscript of an HTML page.
    const position = num(wVal(get('position')))
    if (position) out.vertAlign = position > 0 ? 'super' : 'sub'
  }
  for (const effect of ['shadow', 'outline', 'emboss', 'imprint']) {
    if (toggle(get(effect))) out.effect = effect
  }
  out.fontFamily = readFonts(get('rFonts'), theme)
  const sz = num(wVal(get('sz')))
  if (sz !== null) out.fontSize = halfPointsToPt(sz)
  const color = get('color')
  if (color) out.color = hexColour(wVal(color)) ?? 'auto'
  const highlight = wVal(get('highlight'))
  const shd = get('shd')
  if (highlight && highlight !== 'none') out.background = HIGHLIGHT[highlight] ?? null
  else if (shd && hexColour(wAttr(shd, 'fill'))) out.background = hexColour(wAttr(shd, 'fill'))
  const spacing = num(wVal(get('spacing')))
  if (spacing !== null) out.letterSpacing = twipsToPt(spacing)
  out.caps = toggle(get('caps'))
  out.smallCaps = toggle(get('smallCaps'))
  const hidden = toggle(get('vanish'))
  const specHidden = toggle(get('specVanish'))
  if (hidden !== null || specHidden !== null) out.hidden = Boolean(hidden || specHidden)
  for (const key of Object.keys(out)) if (out[key] === null) delete out[key]
  return out
}

const ALIGN = {
  left: 'left',
  start: 'left',
  center: 'center',
  right: 'right',
  end: 'right',
  both: 'justify',
  distribute: 'justify',
  thaiDistribute: 'justify',
  lowKashida: 'justify',
  mediumKashida: 'justify',
  highKashida: 'justify',
}

const readParaProps = (pPr) => {
  const para = {}
  const extra = {}
  if (!pPr) return { para, extra }
  const jc = wVal(kid(pPr, W, 'jc'))
  if (jc && ALIGN[jc]) para.align = ALIGN[jc]
  const spacing = kid(pPr, W, 'spacing')
  if (spacing) {
    const before = num(wAttr(spacing, 'before'))
    const after = num(wAttr(spacing, 'after'))
    const line = num(wAttr(spacing, 'line'))
    const rule = wAttr(spacing, 'lineRule') || 'auto'
    if (before !== null) para.marginTop = twipsToPt(before)
    if (after !== null) para.marginBottom = twipsToPt(after)
    if (line !== null) para.lineHeight = rule === 'auto' ? round(line / 240, 3) : { pt: twipsToPt(line) }
  }
  const ind = kid(pPr, W, 'ind')
  if (ind) {
    const firstLine = num(wAttr(ind, 'firstLine'))
    const hanging = num(wAttr(ind, 'hanging'))
    if (hanging !== null) para.indent = -twipsToPt(hanging)
    else if (firstLine !== null) para.indent = twipsToPt(firstLine)
    const left = num(wAttr(ind, 'left') ?? wAttr(ind, 'start'))
    const right = num(wAttr(ind, 'right') ?? wAttr(ind, 'end'))
    if (left !== null) extra.left = twipsToPt(left)
    if (right !== null) extra.right = twipsToPt(right)
  }
  if (kid(pPr, W, 'pBdr') || hexColour(wAttr(kid(pPr, W, 'shd'), 'fill'))) extra.decorated = true
  if (kids(kid(pPr, W, 'tabs'), W, 'tab').some((tab) => wVal(tab) !== 'clear')) extra.tabStops = true
  const frame = kid(pPr, W, 'framePr')
  if (frame && ['drop', 'margin'].includes(wAttr(frame, 'dropCap'))) extra.dropCap = true
  const pageBreakBefore = toggle(kid(pPr, W, 'pageBreakBefore'))
  if (pageBreakBefore !== null) extra.pageBreakBefore = pageBreakBefore
  const outline = num(wVal(kid(pPr, W, 'outlineLvl')))
  if (outline !== null) extra.outline = outline
  const numPr = kid(pPr, W, 'numPr')
  if (numPr) {
    extra.numPr = {
      numId: wVal(kid(numPr, W, 'numId')),
      ilvl: num(wVal(kid(numPr, W, 'ilvl'))),
    }
  }
  return { para, extra }
}

// ---------------------------------------------------------------------------------------------
// Styles.
// ---------------------------------------------------------------------------------------------

const readTheme = (parts, rels) => {
  const rel = relOfType(rels, 'theme')
  const doc = rel ? partXml(parts, rel.target) : null
  const fontOf = (name) => {
    const scheme = doc ? find(doc.documentElement, A, name) : null
    return scheme ? kid(scheme, A, 'latin')?.getAttribute('typeface') || null : null
  }
  return { major: fontOf('majorFont'), minor: fontOf('minorFont') }
}

const readStyles = (doc, theme) => {
  const styles = new Map()
  const defaults = { para: {}, run: {}, extra: {} }
  let defaultParagraph = null
  if (!doc) return { styles, defaults, defaultParagraph }
  const root = doc.documentElement
  const docDefaults = kid(root, W, 'docDefaults')
  if (docDefaults) {
    const pPr = kid(kid(docDefaults, W, 'pPrDefault'), W, 'pPr')
    const rPr = kid(kid(docDefaults, W, 'rPrDefault'), W, 'rPr')
    Object.assign(defaults, readParaProps(pPr))
    defaults.run = readRunProps(rPr, theme)
  }
  for (const style of kids(root, W, 'style')) {
    const id = wAttr(style, 'styleId')
    const type = wAttr(style, 'type')
    const { para, extra } = readParaProps(kid(style, W, 'pPr'))
    styles.set(id, {
      id,
      type,
      name: wVal(kid(style, W, 'name')) || id,
      basedOn: wVal(kid(style, W, 'basedOn')),
      para,
      extra,
      run: readRunProps(kid(style, W, 'rPr'), theme),
      table: kid(style, W, 'tblPr'),
    })
    if (type === 'paragraph' && toggleAttr(style, 'default')) {
      defaultParagraph = id
    }
  }
  return { styles, defaults, defaultParagraph }
}

const toggleAttr = (el, name) => {
  const value = wAttr(el, name)
  return value === '1' || value === 'true' || value === 'on'
}

/** A style with everything it inherits, cached. */
const styleResolver = ({ styles, defaults }) => {
  const cache = new Map()
  const chainOf = (id) => {
    const chain = []
    const seen = new Set()
    let current = id ? styles.get(id) : null
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      chain.unshift(current)
      current = current.basedOn ? styles.get(current.basedOn) : null
    }
    return chain
  }
  return (id) => {
    if (cache.has(id)) return cache.get(id)
    const chain = chainOf(id)
    let para = merge(EMPTY_PARA(), defaults.para)
    let run = merge(EMPTY_RUN(), defaults.run)
    let extra = { ...defaults.extra }
    for (const style of chain) {
      para = merge(para, style.para)
      run = merge(run, style.run)
      extra = merge(extra, style.extra)
    }
    const own = chain[chain.length - 1] || null
    const names = chain.map((style) => String(style.name).toLowerCase())
    const resolved = { id, own, chain, names, para, run, extra }
    cache.set(id, resolved)
    return resolved
  }
}

// ---------------------------------------------------------------------------------------------
// Numbering.
// ---------------------------------------------------------------------------------------------

const readNumbering = (doc, stylesInfo) => {
  const abstracts = new Map()
  const nums = new Map()
  if (!doc) return { abstracts, nums }
  const root = doc.documentElement
  const readLevel = (lvl) => ({
    ilvl: num(wAttr(lvl, 'ilvl')) ?? 0,
    start: num(wVal(kid(lvl, W, 'start'))) ?? 1,
    format: wVal(kid(lvl, W, 'numFmt')) || 'decimal',
    text: wVal(kid(lvl, W, 'lvlText')) ?? '',
    legal: toggle(kid(lvl, W, 'isLgl')) || false,
    style: wVal(kid(lvl, W, 'pStyle')),
  })
  for (const abstract of kids(root, W, 'abstractNum')) {
    const levels = []
    for (const lvl of kids(abstract, W, 'lvl')) {
      const level = readLevel(lvl)
      levels[level.ilvl] = level
    }
    abstracts.set(wAttr(abstract, 'abstractNumId'), {
      levels,
      styleLink: wVal(kid(abstract, W, 'numStyleLink')),
    })
  }
  for (const n of kids(root, W, 'num')) {
    const overrides = new Map()
    for (const override of kids(n, W, 'lvlOverride')) {
      const ilvl = num(wAttr(override, 'ilvl')) ?? 0
      const lvl = kid(override, W, 'lvl')
      overrides.set(ilvl, {
        start: num(wVal(kid(override, W, 'startOverride'))),
        level: lvl ? readLevel(lvl) : null,
      })
    }
    nums.set(wAttr(n, 'numId'), {
      abstractId: wVal(kid(n, W, 'abstractNumId')),
      overrides,
    })
  }
  // A list defined through a numbering style points at the style, whose own numPr names the list.
  for (const abstract of abstracts.values()) {
    if (!abstract.styleLink) continue
    const style = stylesInfo.styles.get(abstract.styleLink)
    const numId = style?.extra?.numPr?.numId
    const target = numId ? abstracts.get(nums.get(numId)?.abstractId) : null
    if (target && target !== abstract) abstract.levels = target.levels
  }
  return { abstracts, nums }
}

const ROMAN = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
]
const roman = (n) => {
  let out = ''
  let rest = n
  for (const [value, letters] of ROMAN) {
    while (rest >= value) {
      out += letters
      rest -= value
    }
  }
  return out
}
const letters = (n) => {
  let out = ''
  let rest = n
  while (rest > 0) {
    rest -= 1
    out = String.fromCharCode(97 + (rest % 26)) + out
    rest = Math.floor(rest / 26)
  }
  return out
}

export const formatNumber = (n, format) => {
  switch (format) {
    case 'lowerRoman':
      return roman(n)
    case 'upperRoman':
      return roman(n).toUpperCase()
    case 'lowerLetter':
      return letters(n)
    case 'upperLetter':
      return letters(n).toUpperCase()
    case 'decimalZero':
      return String(n).padStart(2, '0')
    case 'none':
      return ''
    default:
      return String(n)
  }
}

// The list types the editor draws (`list-style-type`), by Word's number format.
// The editor's names (src/components/menus/toolbar/base/ordered-list.vue): letters are `-latin`.
const LIST_TYPE = {
  decimal: 'decimal',
  decimalZero: 'decimal-leading-zero',
  lowerLetter: 'lower-latin',
  upperLetter: 'upper-latin',
  lowerRoman: 'lower-roman',
  upperRoman: 'upper-roman',
}

/**
 * A level's marker text as the editor's marker template (src/extensions/list-item/utils.js):
 * `%2.` under `1.` reads `a.` and is `{number}.`; `%1.%2.` reads `1.a.` and is the editor's own
 * default, `{parent}{number}.`, written as no template at all. Returns undefined for a pattern the
 * template cannot say, which then reads the editor's default way.
 */
export const markerTemplate = (text, ilvl) => {
  const own = `%${ilvl + 1}`
  const placeholders = String(text).match(/%[1-9]/g) || []
  if (!placeholders.includes(own)) return undefined
  if (placeholders.length === 1) {
    const template = String(text).replace(own, '{number}')
    return ilvl === 0 && template === '{number}.' ? null : template
  }
  const chain = Array.from({ length: ilvl + 1 }, (_, k) => `%${k + 1}.`).join('')
  if (text === chain || text === chain.slice(0, -1)) return null
  return undefined
}

const bulletType = (text) => {
  if (/^[o○◦]$/.test(text)) return 'circle'
  if (/^[▪■§]$/.test(text)) return 'square'
  return 'disc'
}

const numberingCounter = (numbering) => {
  const counters = new Map()
  const levelOf = (numId, ilvl) => {
    const n = numbering.nums.get(numId)
    if (!n) return null
    const abstract = numbering.abstracts.get(n.abstractId)
    const override = n.overrides.get(ilvl)
    const base = override?.level || abstract?.levels?.[ilvl]
    if (!base) return null
    return { ...base, start: override?.start ?? base.start }
  }
  // Every list of one definition (abstractNum) is one count, as Word and LibreOffice count it: a num
  // with a start override restarts that count where the num is first used, and the nums after it,
  // with or without an override, carry on from there.
  const keyOf = (numId) => `a${numbering.nums.get(numId)?.abstractId ?? `n${numId}`}`
  const restarted = new Set()
  return {
    levelOf,
    keyOf,
    /** Counts one item and returns its number, its marker text and its level's definition. */
    next(numId, ilvl) {
      const level = levelOf(numId, ilvl)
      if (!level) return null
      const key = keyOf(numId)
      const values = counters.get(key) || []
      const override = numbering.nums.get(numId)?.overrides.get(ilvl)
      const restart = override?.start !== null && override?.start !== undefined && !restarted.has(`${numId}:${ilvl}`)
      if (restart) restarted.add(`${numId}:${ilvl}`)
      values[ilvl] = restart
        ? override.start
        : values[ilvl] === undefined || values[ilvl] === null
          ? level.start
          : values[ilvl] + 1
      for (let deeper = ilvl + 1; deeper < 9; deeper += 1) values[deeper] = null
      counters.set(key, values)
      const text = level.text.replace(/%([1-9])/g, (_, k) => {
        const at = Number(k) - 1
        const each = levelOf(numId, at)
        const value = values[at] ?? each?.start ?? 1
        return formatNumber(value, level.legal ? 'decimal' : each?.format || 'decimal')
      })
      return { value: values[ilvl], text, level, key }
    },
  }
}

// ---------------------------------------------------------------------------------------------
// The document.
// ---------------------------------------------------------------------------------------------

const CONTENT_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
}
export const contentTypeOf = (name) =>
  CONTENT_TYPES[String(name).split('.').pop().toLowerCase()] || 'application/octet-stream'

const SEQ_TABLE = /^(table|tabel|tabla|tableau|tabelle|tabella)$/i

const PAGE_NUMBER_FORMAT = {
  decimal: 'numeric',
  upperRoman: 'roman-upper',
  lowerRoman: 'roman-lower',
  upperLetter: 'alpha-upper',
  lowerLetter: 'alpha-lower',
}

export const readDocx = (bytes) => {
  const parts = unzip(bytes)
  const report = new Report()
  const MAIN = 'word/document.xml'
  const rels = relsFor(parts, MAIN)
  const theme = readTheme(parts, rels)
  const stylesRel = relOfType(rels, 'styles')
  const stylesInfo = readStyles(stylesRel ? partXml(parts, stylesRel.target) : null, theme)
  const styleOf = styleResolver(stylesInfo)
  const numberingRel = relOfType(rels, 'numbering')
  const numbering = readNumbering(
    numberingRel ? partXml(parts, numberingRel.target) : null,
    stylesInfo,
  )
  const counter = numberingCounter(numbering)
  const normalId =
    stylesInfo.defaultParagraph ||
    [...stylesInfo.styles.values()].find((s) => s.type === 'paragraph' && s.name === 'Normal')?.id ||
    null

  const assets = new Map() // part name -> { name, type, bytes }
  const usedNames = new Set()
  const usedStyles = new Map() // key -> { name, para, run }
  const notes = new Map() // id -> { kind, blocks }
  const noteOrder = []

  let paragraphCount = 0
  const where = () => `paragraph ${paragraphCount}`

  const assetFor = (partName) => {
    if (assets.has(partName)) return assets.get(partName).name
    const bytesOf = parts[partName]
    if (!bytesOf) return null
    const base = partName.split('/').pop().replace(/[^a-zA-Z0-9._-]/g, '_') || 'image'
    let name = base
    for (let i = 2; usedNames.has(name.toLowerCase()); i += 1) {
      name = base.replace(/(\.[^.]*)?$/, `-${i}$1`)
    }
    usedNames.add(name.toLowerCase())
    assets.set(partName, { name, type: contentTypeOf(name), bytes: bytesOf })
    return name
  }

  // The context of the part being read: its relationships, and whether it is a note.
  const makeContext = (partName, inNote = false) => ({
    rels: relsFor(parts, partName),
    inNote,
    fields: [],
    tocDepth: null,
  })

  const styleKeyFor = (resolved, role, level, captionOf, inTable) => {
    if (role === 'heading') return `heading${level}`
    if (role === 'caption') return 'caption'
    const id = resolved.id
    if (!id || id === normalId) return inTable ? 'tableText' : 'normal'
    return `style:${resolved.own?.name || id}`
  }

  const rememberStyle = (key, resolved) => {
    if (usedStyles.has(key)) return
    usedStyles.set(key, { name: resolved.own?.name || 'Normal', para: resolved.para, run: resolved.run })
  }

  // -------------------------------------------------------------------------------------------
  // Pictures and drawings.
  // -------------------------------------------------------------------------------------------

  const pictureFromBlip = (blip, ctx, width, height) => {
    const embed = attr(blip, R, 'embed')
    const link = attr(blip, R, 'link')
    const rel = ctx.rels.get(embed || link)
    if (!rel || rel.external) {
      report.add('pictureMissing', LOSSES.pictureMissing, where())
      return null
    }
    const asset = assetFor(rel.target)
    if (!asset) {
      report.add('pictureMissing', LOSSES.pictureMissing, where())
      return null
    }
    return { kind: 'image', asset, width: round(width), height: round(height) }
  }

  // A drawing's element as text, for LibreOffice to draw (render.mjs).
  const serialize = (el) => new XMLSerializer().serializeToString(el)
  const emu = (el, name) => num(el?.getAttribute(name)) || 0

  /**
   * A w:drawing: a picture, a text box, a chart, or a drawing for LibreOffice to draw as a picture.
   * Floating ones are placed in the flow at their anchor; a text box keeps its offset from the column.
   */
  const readDrawing = (drawing, ctx) => {
    const holder = kid(drawing, WP, 'inline') || kid(drawing, WP, 'anchor')
    if (!holder) return null
    const extent = kid(holder, WP, 'extent')
    const cx = emu(extent, 'cx')
    const cy = emu(extent, 'cy')
    const width = emuToPx(cx)
    const height = emuToPx(cy)
    const floating = is(holder, WP, 'anchor')
    const wraps = floating && ['wrapSquare', 'wrapTight', 'wrapThrough', 'wrapTopAndBottom'].some((name) => kid(holder, WP, name))
    const graphic = kid(holder, A, 'graphic')
    const data = kid(graphic, A, 'graphicData')
    const uri = data?.getAttribute('uri')
    const effectEl = kid(holder, WP, 'effectExtent')
    const effect = { l: emu(effectEl, 'l'), t: emu(effectEl, 't'), r: emu(effectEl, 'r'), b: emu(effectEl, 'b') }
    const toRender = () => ({ kind: 'render', graphic: serialize(graphic), cx, cy, effect, width, height, floating })
    if (uri === GRAPHIC.picture) {
      const blip = find(data, A, 'blip')
      if (!blip) return null
      if (wraps) report.add('textWrap', LOSSES.textWrap, where())
      // A crop is in thousandths of a percent; LibreOffice writes a few of them, below zero, on every
      // picture it saves, which is no crop at all. A cropped or turned picture is drawn as shown.
      const crop = find(data, A, 'srcRect')
      const cropped = ['l', 't', 'r', 'b'].some((side) => Number(crop?.getAttribute(side) || 0) > 500)
      if (cropped || Number(find(data, A, 'xfrm')?.getAttribute('rot') || 0) || find(data, A, 'flipH')) return toRender()
      const picture = pictureFromBlip(blip, ctx, width, height)
      return picture && { ...picture, floating }
    }
    if (wraps) report.add('textWrap', LOSSES.textWrap, where())
    if (uri === GRAPHIC.shape) {
      const box = textBoxOf(find(data, GRAPHIC.shape, 'wsp'), holder, width, height, ctx)
      if (box) return box
    }
    if (uri === GRAPHIC.chart) {
      const chartEl = find(data, GRAPHIC.chart, 'chart')
      const rel = ctx.rels.get(attr(chartEl, R, 'id'))
      const options = rel ? chartOptions(partXml(parts, rel.target)) : null
      if (options) return { kind: 'chart', options, width, height, floating }
    }
    return toRender()
  }

  /**
   * A DrawingML text box, as the editor's text box: its paragraphs joined by line breaks, its size,
   * border, fill and writing direction. One holding a table or a picture is drawn as a picture.
   */
  const textBoxOf = (wsp, holder, width, height, ctx) => {
    const content = find(wsp, W, 'txbxContent')
    if (!content) return null
    if (findAll(content, W, 'tbl').length || findAll(content, W, 'drawing').length || findAll(content, W, 'pict').length) return null
    const spPr = kid(wsp, GRAPHIC.shape, 'spPr')
    const line = kid(spPr, A, 'ln')
    const lineColour = hexColour(find(kid(line, A, 'solidFill'), A, 'srgbClr')?.getAttribute('val'))
    const fill = kid(spPr, A, 'solidFill')
    const offsetEl = find(kid(holder, WP, 'positionH'), WP, 'posOffset')
    const vertical = find(wsp, GRAPHIC.shape, 'bodyPr')?.getAttribute('vert') || ''
    return {
      kind: 'textBox',
      width,
      height,
      left: Math.max(0, round(emuToPx(num(offsetEl ? textOf(offsetEl) : 0) || 0))),
      borderWidth: line && kid(line, A, 'noFill') ? 0 : round(emuToPx(num(line?.getAttribute('w')) || 9525), 1),
      borderColor: lineColour || '#000000',
      borderStyle: line && kid(line, A, 'noFill') ? 'none' : 'solid',
      background: kid(spPr, A, 'noFill') ? 'transparent' : hexColour(find(fill, A, 'srgbClr')?.getAttribute('val')) || 'transparent',
      vertical: /vert|eaVert/.test(vertical),
      runs: boxRuns(content, ctx),
    }
  }

  // The runs of a text box's paragraphs, a line break between each.
  const boxRuns = (content, ctx) => {
    const runs = []
    kids(content, W, 'p').forEach((p, i) => {
      if (i > 0) runs.push({ kind: 'br' })
      const pPr = kid(p, W, 'pPr')
      const resolved = styleOf(wVal(kid(pPr, W, 'pStyle')) || normalId)
      readInline(p, ctx, { toc: false, seq: null, bookmarks: [] }, merge(resolved.run, {}), runs)
    })
    return runs
  }

  const vmlSize = (shape) => {
    const style = shape?.getAttribute('style') || ''
    const size = (name) => {
      const match = style.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i'))
      return match ? lengthToPx(match[1].trim()) : null
    }
    return { width: size('width') || 0, height: size('height') || 0 }
  }

  // A VML w:pict: a picture, a text box, or a shape for LibreOffice to draw.
  const readPict = (pict, ctx) => {
    const imagedata = find(pict, V, 'imagedata')
    const shapeEl = kids(pict).find((el) => el.namespaceURI === V && el.localName !== 'shapetype') || null
    const { width, height } = vmlSize(shapeEl)
    const floating = /position\s*:\s*absolute/i.test(shapeEl?.getAttribute('style') || '')
    if (imagedata && !find(pict, V, 'textbox')) {
      const id = attr(imagedata, R, 'id') || attr(imagedata, O, 'relid')
      const rel = ctx.rels.get(id)
      if (!rel || rel.external) {
        report.add('pictureMissing', LOSSES.pictureMissing, where())
        return null
      }
      const asset = assetFor(rel.target)
      return asset ? { kind: 'image', asset, width: round(width), height: round(height), floating } : null
    }
    const textbox = find(pict, V, 'textbox')
    const content = textbox && find(textbox, W, 'txbxContent')
    if (content && !findAll(content, W, 'tbl').length && !findAll(content, W, 'drawing').length) {
      return {
        kind: 'textBox',
        width,
        height,
        left: 0,
        borderWidth: shapeEl?.getAttribute('stroked') === 'f' ? 0 : 1,
        borderColor: hexColour(shapeEl?.getAttribute('strokecolor')) || '#000000',
        borderStyle: shapeEl?.getAttribute('stroked') === 'f' ? 'none' : 'solid',
        background: hexColour(shapeEl?.getAttribute('fillcolor')) || 'transparent',
        vertical: false,
        runs: boxRuns(content, ctx),
      }
    }
    // Positioned at the page's corner for drawing; its size in EMU from its style.
    const vml = serialize(pict).replace(/(style="[^"]*?)margin-left:[^;"]*;?/g, '$1').replace(/(style="[^"]*?)margin-top:[^;"]*;?/g, '$1')
    return { kind: 'render', vml, cx: Math.round(width * 9525), cy: Math.round(height * 9525), width, height, floating }
  }

  // -------------------------------------------------------------------------------------------
  // Runs.
  // -------------------------------------------------------------------------------------------

  const inInstruction = (ctx) => ctx.fields.some((field) => field.phase === 'instr')
  const inToc = (ctx) => ctx.tocDepth !== null
  const currentLink = (ctx) => {
    for (let i = ctx.fields.length - 1; i >= 0; i -= 1) {
      if (ctx.fields[i].href) return ctx.fields[i].href
    }
    return null
  }

  // A field's instruction decides what its result means. Called when the result begins.
  const startResult = (field, ctx, state) => {
    field.phase = 'result'
    const instr = field.instr.trim()
    const word = instr.split(/\s+/)[0]?.toUpperCase() || ''
    field.kind = word
    if (word === 'TOC' && !inToc(ctx)) {
      ctx.tocDepth = ctx.fields.length
      state.toc = true
      report.add('tocEntries', LOSSES.tocEntries, where())
    } else if (word === 'HYPERLINK') {
      const local = /\\l\b/.test(instr)
      const target = instr.match(/"([^"]*)"/)?.[1] || ''
      if (local || !target) report.add('internalLink', LOSSES.internalLink, where())
      else field.href = target
    } else if (word === 'SEQ') {
      state.seq = instr.split(/\s+/)[1] || ''
    } else if (['STYLEREF', 'REF'].includes(word)) {
      // A caption's chapter number, or a cross-reference: what they become is decided once the
      // whole document is read (numbering.mjs).
    } else if (word && !inToc(ctx)) {
      // PAGEREF, NOTEREF, DATE, PAGE in the text...: what they showed, which no longer updates.
      report.add('fieldsAsText', LOSSES.fieldsAsText, where())
    }
    // Text a field shows carries the field with it, so captions and cross-references can find it.
    field.tag = { kind: word, instr }
  }

  // The innermost field whose result a run is part of, if it is one numbering cares about.
  const currentField = (ctx) => {
    for (let i = ctx.fields.length - 1; i >= 0; i -= 1) {
      const field = ctx.fields[i]
      if (field.phase === 'result' && ['SEQ', 'STYLEREF', 'REF'].includes(field.tag?.kind)) return field.tag
    }
    return null
  }

  const endField = (ctx) => {
    ctx.fields.pop()
    if (ctx.tocDepth !== null && ctx.fields.length < ctx.tocDepth) ctx.tocDepth = null
  }

  const pushText = (runs, text, style) => {
    if (!text) return
    const last = runs[runs.length - 1]
    if (last && last.kind === 'text' && sameStyle(last.style, style)) last.text += text
    else runs.push({ kind: 'text', text, style })
  }

  const readRun = (r, ctx, state, paraRunBase, runs, href) => {
    const rPr = kid(r, W, 'rPr')
    const rStyle = wVal(kid(rPr, W, 'rStyle'))
    let style = paraRunBase
    if (rStyle) {
      const charStyle = styleOf(rStyle)
      for (const each of charStyle.chain) style = merge(style, each.run)
    }
    style = merge(style, readRunProps(rPr, theme))
    const link = href || currentLink(ctx)
    const runStyle = { ...style, href: link || null }
    for (const child of kids(r)) {
      if (child.namespaceURI === W) {
        switch (child.localName) {
          case 'fldChar': {
            const type = wAttr(child, 'fldCharType')
            if (type === 'begin') ctx.fields.push({ instr: '', phase: 'instr' })
            else if (type === 'separate') {
              const field = ctx.fields[ctx.fields.length - 1]
              if (field) startResult(field, ctx, state)
            } else if (type === 'end') endField(ctx)
            continue
          }
          case 'instrText': {
            const field = ctx.fields[ctx.fields.length - 1]
            if (field && field.phase === 'instr') field.instr += textOf(child)
            continue
          }
          default:
            break
        }
      }
      if (inToc(ctx) || inInstruction(ctx)) continue
      if (child.namespaceURI === W) {
        switch (child.localName) {
          case 't': {
            if (style.hidden) {
              report.add('hiddenText', LOSSES.hiddenText, where())
              break
            }
            let text = textOf(child)
            if (style.caps) text = text.toUpperCase()
            if (style.smallCaps && text.trim()) report.add('smallCaps', LOSSES.smallCaps, where())
            if (style.underlineStyle && text.trim()) report.add('underlineStyle', LOSSES.underlineStyle, where())
            if (style.effect && text.trim()) report.add('textEffects', LOSSES.textEffects, where())
            pushText(runs, text, { ...runStyle, field: currentField(ctx) })
            break
          }
          case 'tab':
            if (!style.hidden) pushText(runs, '\t', runStyle)
            break
          case 'br': {
            const type = wAttr(child, 'type')
            if (type === 'page') runs.push({ kind: 'pageBreak' })
            else if (type === 'column') runs.push({ kind: 'columnBreak' })
            else if (!style.hidden) runs.push({ kind: 'br' })
            break
          }
          case 'cr':
            runs.push({ kind: 'br' })
            break
          case 'noBreakHyphen':
            pushText(runs, '‑', runStyle)
            break
          case 'softHyphen':
            pushText(runs, '­', runStyle)
            break
          case 'sym': {
            const code = Number.parseInt(wAttr(child, 'char') || '', 16)
            if (Number.isFinite(code)) {
              // Symbol fonts put their glyphs at F0xx; the character is the low byte.
              pushText(runs, String.fromCharCode(code >= 0xf000 ? code - 0xf000 : code), {
                ...runStyle,
                fontFamily: wAttr(child, 'font') || runStyle.fontFamily,
              })
            }
            break
          }
          case 'drawing': {
            const image = readDrawing(child, ctx)
            if (image) runs.push(image)
            break
          }
          case 'pict': {
            const image = readPict(child, ctx)
            if (image) runs.push(image)
            break
          }
          case 'object': {
            // An embedded object shows the picture Word keeps of it.
            const progId = find(child, O, 'OLEObject')?.getAttribute('ProgID') || ''
            const image = find(child, V, 'imagedata') ? readPict(child, ctx) : null
            if (/^Equation/i.test(progId)) report.add('equationPicture', LOSSES.equationPicture, where())
            else if (image) report.add('objectPicture', LOSSES.objectPicture, where())
            else report.add('object', LOSSES.object, where())
            if (image) runs.push(image)
            break
          }
          case 'footnoteReference':
          case 'endnoteReference': {
            if (ctx.inNote) break
            const kind = child.localName === 'footnoteReference' ? 'footnote' : 'endnote'
            const id = `${kind[0]}${wAttr(child, 'id')}`
            if (kind === 'endnote') report.add('endnote', LOSSES.endnote, where())
            if (toggleAttr(child, 'customMarkFollows')) report.add('noteMark', LOSSES.noteMark, where())
            if (!noteOrder.includes(id)) noteOrder.push(id)
            runs.push({ kind: 'note', id })
            break
          }
          default:
            break
        }
      } else if (is(child, MC, 'AlternateContent')) {
        const choice = kid(child, MC, 'Choice') || kid(child, MC, 'Fallback')
        if (choice) readRunContainer(choice, ctx, runs)
      }
    }
  }

  // The children of an AlternateContent choice are the run's own children, under the same rPr.
  const readRunContainer = (container, ctx, runs) => {
    for (const child of kids(container)) {
      if (is(child, W, 'drawing')) {
        const image = readDrawing(child, ctx)
        if (image) runs.push(image)
      } else if (is(child, W, 'pict')) {
        const image = readPict(child, ctx)
        if (image) runs.push(image)
      }
    }
  }

  // An equation, as LaTeX for the editor's math: on a line of its own (oMathPara), block math.
  const readMath = (math, runs) => {
    const display = math.localName === 'oMathPara'
    const parts = display ? kids(math, M, 'oMath') : [math]
    const converted = parts.map((each) => ommlToLatex(each))
    for (const each of converted) {
      if (each.unknown.length) report.add('equationPart', LOSSES.equationPart, `${where()} (${each.unknown.join(', ')})`)
    }
    const latex =
      converted.length > 1
        ? `\\begin{gathered}${converted.map((each) => each.latex).join(' \\\\ ')}\\end{gathered}`
        : converted[0]?.latex || ''
    if (latex) runs.push({ kind: 'math', latex, display })
  }

  // Everything inside a paragraph that is not the paragraph's properties.
  const readInline = (parent, ctx, state, base, runs, href = null) => {
    for (const child of kids(parent)) {
      if (child.namespaceURI === W) {
        switch (child.localName) {
          case 'r':
            readRun(child, ctx, state, base, runs, href)
            break
          case 'hyperlink': {
            const rel = ctx.rels.get(attr(child, R, 'id'))
            const anchor = wAttr(child, 'anchor')
            if (rel && rel.external) {
              readInline(child, ctx, state, base, runs, rel.target)
            } else if (anchor && !inToc(ctx)) {
              // A link to a bookmark: a cross-reference, when it points at a heading or a caption
              // and shows its words (numbering.mjs); otherwise its text.
              ctx.fields.push({ phase: 'result', tag: { kind: 'REF', target: anchor, instr: '', link: true } })
              readInline(child, ctx, state, base, runs, null)
              ctx.fields.pop()
            } else {
              readInline(child, ctx, state, base, runs, null)
            }
            break
          }
          case 'fldSimple': {
            const field = { instr: wAttr(child, 'instr') || '', phase: 'instr' }
            ctx.fields.push(field)
            startResult(field, ctx, state)
            readInline(child, ctx, state, base, runs, href)
            endField(ctx)
            break
          }
          case 'ins':
          case 'moveTo':
            if (!inToc(ctx)) report.add('trackedInsertion', LOSSES.trackedInsertion, where())
            readInline(child, ctx, state, base, runs, href)
            break
          case 'del':
          case 'moveFrom':
            if (!inToc(ctx)) report.add('trackedDeletion', LOSSES.trackedDeletion, where())
            break
          case 'smartTag':
          case 'customXml':
            readInline(child, ctx, state, base, runs, href)
            break
          case 'sdt':
            readInline(kid(child, W, 'sdtContent'), ctx, state, base, runs, href)
            break
          case 'commentRangeStart':
            if (!inToc(ctx)) report.add('comment', LOSSES.comment, where())
            break
          case 'bookmarkStart':
            if (state.bookmarks) state.bookmarks.push(wAttr(child, 'name'))
            break
          default:
            break
        }
      } else if (child.namespaceURI === M) {
        if ((child.localName === 'oMath' || child.localName === 'oMathPara') && !inToc(ctx)) {
          readMath(child, runs)
        }
      } else if (is(child, MC, 'AlternateContent')) {
        const choice = kid(child, MC, 'Choice') || kid(child, MC, 'Fallback')
        if (choice) readInline(choice, ctx, state, base, runs, href)
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Paragraphs.
  // -------------------------------------------------------------------------------------------

  const headingLevel = (resolved, extra) => {
    const outline = extra.outline ?? resolved.extra.outline
    if (outline !== undefined && outline !== null) {
      if (outline > 5 && outline <= 8) report.add('deepHeading', LOSSES.deepHeading, where())
      return outline >= 0 && outline <= 8 ? Math.min(outline + 1, 6) : null
    }
    const own = resolved.own ? String(resolved.own.name).toLowerCase() : ''
    const match = own.match(/^heading\s*([1-9])$/)
    if (match && Number(match[1]) > 6) report.add('deepHeading', LOSSES.deepHeading, where())
    return match ? Math.min(Number(match[1]), 6) : null
  }

  const isCaptionStyle = (resolved) => resolved.names.includes('caption')

  // The numbering a paragraph follows: its own, or its style's.
  const numberingOf = (resolved, extra) => {
    const own = extra.numPr
    const fromStyle = resolved.extra.numPr
    const numId = own?.numId ?? fromStyle?.numId
    if (!numId || numId === '0') return null
    let ilvl = own?.ilvl ?? fromStyle?.ilvl ?? null
    if (ilvl === null) {
      // A heading style tied to a multi-level list names its level by the style, not the number.
      const n = numbering.nums.get(numId)
      const levels = numbering.abstracts.get(n?.abstractId)?.levels || []
      const found = levels.find((level) => level && level.style === resolved.id)
      ilvl = found ? found.ilvl : 0
    }
    return { numId, ilvl }
  }

  /**
   * One w:p. Returns blocks: usually one paragraph, or a table of contents in its place, and a
   * section end when the paragraph closes a section.
   */
  const readParagraph = (p, ctx, inTable = false) => {
    paragraphCount += 1
    const pPr = kid(p, W, 'pPr')
    const styleId = wVal(kid(pPr, W, 'pStyle')) || normalId
    const resolved = styleOf(styleId)
    const { para: ownPara, extra } = readParaProps(pPr)
    const para = merge(resolved.para, ownPara)
    const runBase = merge(resolved.run, {})
    const state = { toc: false, seq: null, bookmarks: [] }
    const wasInToc = inToc(ctx)
    const runs = []
    readInline(p, ctx, state, runBase, runs)
    const blocks = []
    if (state.toc) blocks.push({ kind: 'toc' })
    const sectPr = kid(pPr, W, 'sectPr')
    // A paragraph wholly inside a table of contents is one of its entries.
    if (wasInToc && inToc(ctx)) {
      if (sectPr) blocks.push({ kind: 'sectionEnd', sectPr })
      return blocks
    }
    if (wasInToc && !runs.some((run) => run.kind === 'text' && run.text.trim())) {
      if (sectPr) blocks.push({ kind: 'sectionEnd', sectPr })
      return blocks
    }
    if (state.toc && !runs.some((run) => run.kind !== 'text' || run.text.trim())) {
      if (sectPr) blocks.push({ kind: 'sectionEnd', sectPr })
      return blocks
    }

    const level = ctx.inNote ? null : headingLevel(resolved, extra)
    const caption = !ctx.inNote && !level && isCaptionStyle(resolved)
    const role = level ? 'heading' : caption ? 'caption' : 'body'
    let captionOf = null
    if (caption) {
      if (state.seq) captionOf = SEQ_TABLE.test(state.seq) ? 'table' : 'figure'
      else if (resolved.names.some((name) => SEQ_TABLE.test(name))) captionOf = 'table'
    }

    let list = null
    let numberText = null
    let headingNumbering = null
    const numberingRef = ctx.inNote ? null : numberingOf(resolved, extra)
    if (numberingRef) {
      const counted = counter.next(numberingRef.numId, numberingRef.ilvl)
      if (counted && counted.level.format !== 'none') {
        if (role === 'body') {
          const ordered = counted.level.format !== 'bullet'
          const template = ordered ? markerTemplate(counted.level.text, numberingRef.ilvl) : null
          if (template === undefined) report.add('listMarker', LOSSES.listMarker, where())
          list = {
            key: counted.key,
            level: numberingRef.ilvl,
            ordered,
            type: ordered
              ? LIST_TYPE[counted.level.format] || 'decimal'
              : bulletType(counted.level.text),
            template: template ?? null,
            value: counted.value,
            marker: counted.text,
          }
        } else if (counted.text) {
          numberText = counted.text
          // The definition the number came from, for the heading's profile (numbering.mjs).
          headingNumbering = {
            level: counted.level,
            levels: Array.from({ length: 9 }, (_, k) => counter.levelOf(numberingRef.numId, k)),
            value: counted.value,
          }
        }
      }
    }

    if (role === 'body' && !list) {
      const left = extra.left ?? resolved.extra.left ?? 0
      const right = extra.right ?? resolved.extra.right ?? 0
      if (left > 0 || right > 0 || (para.indent ?? 0) < 0) {
        report.add('leftIndent', LOSSES.leftIndent, where())
      }
    }

    if ((extra.decorated ?? resolved.extra.decorated) && runs.length) report.add('paragraphBorder', LOSSES.paragraphBorder, where())
    if (extra.dropCap ?? resolved.extra.dropCap) report.add('dropCap', LOSSES.dropCap, where())
    if ((extra.tabStops ?? resolved.extra.tabStops) && runs.some((run) => run.kind === 'text' && run.text.includes('\t'))) {
      report.add('tabStops', LOSSES.tabStops, where())
    }
    const styleKey = ctx.inNote ? 'note' : styleKeyFor(resolved, role, level, captionOf, inTable)
    rememberStyle(styleKey, resolved)
    const pageBreakBefore = extra.pageBreakBefore ?? resolved.extra.pageBreakBefore ?? false
    if (pageBreakBefore && !ctx.inNote) blocks.push({ kind: 'pageBreak' })
    blocks.push({
      kind: 'paragraph',
      role,
      level,
      captionOf,
      styleKey,
      para,
      runs,
      list,
      numberText,
      headingNumbering,
      seq: state.seq,
      bookmarks: state.bookmarks,
      styleName: resolved.own?.name || null,
      source: paragraphCount,
    })
    if (sectPr) blocks.push({ kind: 'sectionEnd', sectPr })
    return blocks
  }

  // -------------------------------------------------------------------------------------------
  // Tables.
  // -------------------------------------------------------------------------------------------

  const BORDER_LINE = {
    single: 'solid',
    thick: 'solid',
    double: 'double',
    dotted: 'dotted',
    dashed: 'dashed',
    dashSmallGap: 'dashed',
    dotDash: 'dashed',
    dotDotDash: 'dashed',
    triple: 'double',
    thinThickSmallGap: 'double',
    thickThinSmallGap: 'double',
    nil: 'none',
    none: 'none',
  }

  const readBorder = (el) => {
    if (!el) return undefined
    const value = wVal(el) || 'single'
    const line = BORDER_LINE[value] || 'solid'
    if (line === 'none') return 'none'
    const size = num(wAttr(el, 'sz'))
    const width = size ? round(size / 8, 2) : 0.5
    const colour = hexColour(wAttr(el, 'color')) || '#000000'
    return `${width}pt ${line} ${colour}`
  }

  const readBorders = (el) => {
    const out = {}
    if (!el) return out
    const side = (...names) => {
      for (const name of names) {
        const found = kid(el, W, name)
        if (found) return readBorder(found)
      }
      return undefined
    }
    out.top = side('top')
    out.bottom = side('bottom')
    out.left = side('left', 'start')
    out.right = side('right', 'end')
    out.insideH = side('insideH')
    out.insideV = side('insideV')
    return out
  }

  const tableStyleBorders = (styleId) => {
    if (!styleId) return {}
    let borders = {}
    for (const style of styleOf(styleId).chain) {
      borders = merge(borders, readBorders(kid(style.table, W, 'tblBorders')))
    }
    return borders
  }

  const readTable = (tbl, ctx) => {
    const tblPr = kid(tbl, W, 'tblPr')
    const tableAlign = wVal(kid(tblPr, W, 'jc'))
    // An indent the size of a cell's padding only lines the text up with the margin, as LibreOffice
    // and older Word write every table; a real indent is larger.
    if (['center', 'right', 'end'].includes(tableAlign) || num(wAttr(kid(tblPr, W, 'tblInd'), 'w')) > 360) {
      report.add('tableAlignment', LOSSES.tableAlignment, where())
    }
    const borders = merge(
      tableStyleBorders(wVal(kid(tblPr, W, 'tblStyle'))),
      readBorders(kid(tblPr, W, 'tblBorders')),
    )
    const columns = kids(kid(tbl, W, 'tblGrid'), W, 'gridCol').map((col) =>
      round(twipsToPx(num(wAttr(col, 'w')) || 0), 0),
    )
    // First, every cell with the grid column it starts at.
    const rows = kids(tbl, W, 'tr').map((tr) => {
      const trPr = kid(tr, W, 'trPr')
      const header = toggle(kid(trPr, W, 'tblHeader')) || false
      let column = num(wVal(kid(trPr, W, 'gridBefore'))) || 0
      const cells = []
      const cellElements = []
      for (const child of kids(tr, W)) {
        if (child.localName === 'tc') cellElements.push(child)
        else if (child.localName === 'sdt') cellElements.push(...kids(kid(child, W, 'sdtContent'), W, 'tc'))
      }
      for (const tc of cellElements) {
        const tcPr = kid(tc, W, 'tcPr')
        const span = num(wVal(kid(tcPr, W, 'gridSpan'))) || 1
        const vMergeEl = kid(tcPr, W, 'vMerge')
        const vMerge = vMergeEl ? wVal(vMergeEl) || 'continue' : null
        const shd = kid(tcPr, W, 'shd')
        const vAlign = wVal(kid(tcPr, W, 'vAlign'))
        const direction = wVal(kid(tcPr, W, 'textDirection'))
        if (['center', 'bottom'].includes(vAlign) || (direction && !['lrTb', 'tb'].includes(direction))) {
          report.add('cellAlignment', LOSSES.cellAlignment, where())
        }
        cells.push({
          tc,
          column,
          colspan: span,
          vMerge,
          background: hexColour(wAttr(shd, 'fill')),
          own: readBorders(kid(tcPr, W, 'tcBorders')),
        })
        column += span
      }
      return { header, cells }
    })
    const columnCount = Math.max(columns.length, ...rows.map((row) => row.cells.reduce((n, c) => Math.max(n, c.column + c.colspan), 0)))
    const out = []
    rows.forEach((row, r) => {
      const cells = []
      for (const cell of row.cells) {
        if (cell.vMerge === 'continue') continue
        let rowspan = 1
        if (cell.vMerge === 'restart') {
          for (let below = r + 1; below < rows.length; below += 1) {
            const under = rows[below].cells.find((c) => c.column === cell.column)
            if (under && under.vMerge === 'continue') rowspan += 1
            else break
          }
        }
        const lastRow = r + rowspan - 1 === rows.length - 1
        const side = (name, outer, inner, isOuter) => {
          const value = cell.own[name] ?? (isOuter ? borders[outer] : borders[inner])
          return value ?? 'none'
        }
        const blocks = readBlocks(cell.tc, ctx, true)
        cells.push({
          colspan: cell.colspan,
          rowspan,
          background: cell.background,
          borders: {
            top: side('top', 'top', 'insideH', r === 0),
            bottom: side('bottom', 'bottom', 'insideH', lastRow),
            left: side('left', 'left', 'insideV', cell.column === 0),
            right: side('right', 'right', 'insideV', cell.column + cell.colspan >= columnCount),
          },
          widths: columns.slice(cell.column, cell.column + cell.colspan),
          blocks: blocks.length ? blocks : [emptyParagraph()],
        })
      }
      out.push({ header: row.header, cells })
    })
    return { kind: 'table', columns, rows: out }
  }

  const emptyParagraph = () => {
    const resolved = styleOf(normalId)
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

  // -------------------------------------------------------------------------------------------
  // Block containers: the body, a cell, a note.
  // -------------------------------------------------------------------------------------------

  const readBlocks = (parent, ctx, inTable = false) => {
    const blocks = []
    for (const child of kids(parent)) {
      if (child.namespaceURI === W) {
        switch (child.localName) {
          case 'p': {
            const made = readParagraph(child, ctx, inTable)
            // Its source, for LibreOffice to measure it should it fall in columns (index.mjs).
            const paragraphs = made.filter((block) => block.kind === 'paragraph')
            if (!inTable && !ctx.inNote && paragraphs.length === 1) paragraphs[0].sourceEl = child
            blocks.push(...made)
            break
          }
          case 'tbl':
            if (inToc(ctx)) break
            if (ctx.inNote) {
              report.add('noteContent', LOSSES.noteContent, where())
              for (const p of findAll(child, W, 'p')) blocks.push(...readParagraph(p, ctx, true))
            } else {
              const table = readTable(child, ctx)
              if (!inTable) table.sourceEl = child
              blocks.push(table)
            }
            break
          case 'sdt': {
            const gallery = find(kid(child, W, 'sdtPr'), W, 'docPartGallery')
            const content = kid(child, W, 'sdtContent')
            if (gallery && /table of contents/i.test(wVal(gallery) || '')) {
              blocks.push(...readTocBlock(content, ctx, inTable))
            } else {
              blocks.push(...readBlocks(content, ctx, inTable))
            }
            break
          }
          case 'customXml':
            blocks.push(...readBlocks(child, ctx, inTable))
            break
          default:
            break
        }
      } else if (is(child, MC, 'AlternateContent')) {
        const choice = kid(child, MC, 'Choice') || kid(child, MC, 'Fallback')
        if (choice) blocks.push(...readBlocks(choice, ctx, inTable))
      }
    }
    return blocks
  }

  // A content control Word marks as a table of contents: its title paragraphs stay, the entries
  // become the editor's own contents block.
  const readTocBlock = (content, ctx, inTable) => {
    const blocks = readBlocks(content, ctx, inTable)
    if (!blocks.some((block) => block.kind === 'toc')) {
      report.add('tocEntries', LOSSES.tocEntries, where())
      return [{ kind: 'toc' }]
    }
    return blocks
  }

  // -------------------------------------------------------------------------------------------
  // Sections, headers and footers.
  // -------------------------------------------------------------------------------------------

  // The header and footer parts a section uses, by kind: a section without its own reference uses
  // the one before it, as Word does.
  let inheritedBands = {}
  // Each section's header and footer, for index.mjs to measure (readSection).
  const growingBands = []
  const bandsOf = (sectPr) => {
    const bands = { ...inheritedBands }
    for (const kind of ['headerReference', 'footerReference']) {
      for (const ref of kids(sectPr, W, kind)) {
        const type = wAttr(ref, 'type') || 'default'
        const rel = rels.get(attr(ref, R, 'id'))
        bands[`${kind === 'headerReference' ? 'header' : 'footer'}:${type}`] = rel ? rel.target : null
      }
    }
    inheritedBands = bands
    return bands
  }

  /**
   * A band's height in cm, from its text: each paragraph's lines at its largest font size and its line
   * spacing, its spacing and its pictures, and each table row at least its set height. It stands in
   * where LibreOffice cannot lay the band out, and tells for a band of plain paragraphs whether it
   * may not fit. `complex` is a band holding a table, a picture of any kind or a frame, whose height
   * the text does not tell well enough: such a band is always laid out (readSection).
   */
  const estimateBand = (target, widthCm) => {
    const doc = target ? partXml(parts, target) : null
    if (!doc) return { cm: 0, complex: false }
    const root = doc.documentElement
    const complex =
      ['tbl', 'drawing', 'pict', 'object', 'framePr'].some((name) => findAll(root, W, name).length > 0) ||
      findAll(root, MC, 'AlternateContent').length > 0
    const paragraphPt = (p, widthPt) => {
      const pPr = kid(p, W, 'pPr')
      const style = styleOf(wVal(kid(pPr, W, 'pStyle')) || normalId)
      const para = merge(style.para, readParaProps(pPr).para)
      const runs = findAll(p, W, 'r')
      const size = Math.max(style.run.fontSize || 11, ...runs.map((r) => readRunProps(kid(r, W, 'rPr'), theme).fontSize || 0))
      const chars = runs.reduce((n, r) => n + findAll(r, W, 't').reduce((m, t) => m + textOf(t).length, 0), 0)
      const lines = Math.max(1, Math.ceil((chars * size * 0.5) / widthPt))
      const line = typeof para.lineHeight === 'number' ? size * 1.17 * para.lineHeight : Math.max(para.lineHeight?.pt ?? 0, size * 1.17)
      // A picture in the line, or anchored with the text wrapped round it, takes its height; one anchored
      // behind or over the text with nothing wrapped, a watermark say, takes none.
      const takesRoom = (holder) =>
        is(holder, WP, 'inline') || (!kid(holder, WP, 'wrapNone') && holder.getAttribute('behindDoc') !== '1')
      const drawn = [...findAll(p, WP, 'inline'), ...findAll(p, WP, 'anchor')]
        .filter(takesRoom)
        .map((holder) => (num(kid(holder, WP, 'extent')?.getAttribute('cy')) || 0) / 12700)
      // A VML picture's height is in its style: "height:56.7pt". One positioned absolutely floats, as a
      // watermark does, and takes none.
      const vml = [...findAll(p, V, 'shape'), ...findAll(p, V, 'rect'), ...findAll(p, V, 'oval')]
        .map((shape) => String(shape.getAttribute('style') || ''))
        .filter((style) => !/(?:^|;)\s*position:\s*absolute/.test(style))
        .map((style) => lengthToPt(style.match(/(?:^|;)\s*height:\s*([^;]+)/)?.[1]?.trim()) || 0)
      return Math.max(lines * line, ...drawn, ...vml) + (para.marginTop || 0) + (para.marginBottom || 0)
    }
    const blocksPt = (parent, widthPt) => {
      let total = 0
      for (const child of kids(parent)) {
        if (is(child, W, 'p')) total += paragraphPt(child, widthPt)
        else if (is(child, W, 'sdt')) total += blocksPt(kid(child, W, 'sdtContent'), widthPt)
        else if (is(child, W, 'tbl')) {
          // A cell's padding: its own, or the table's.
          const tableMar = kid(kid(child, W, 'tblPr'), W, 'tblCellMar')
          const padOf = (mar, side) => {
            const el = kid(mar, W, side)
            return el ? twipsToPt(num(wAttr(el, 'w')) || 0) : null
          }
          const padding = (tc) => {
            const own = kid(kid(tc, W, 'tcPr'), W, 'tcMar')
            return ['top', 'bottom'].reduce((sum, side) => sum + (padOf(own, side) ?? padOf(tableMar, side) ?? 0), 0)
          }
          for (const tr of kids(child, W, 'tr')) {
            const rowHeight = kid(kid(tr, W, 'trPr'), W, 'trHeight')
            const least = rowHeight ? twipsToPt(num(wAttr(rowHeight, 'val')) || 0) : 0
            const cells = kids(tr, W, 'tc')
            const content = Math.max(0, ...cells.map((tc) => blocksPt(tc, widthPt / Math.max(1, cells.length)) + padding(tc)))
            total += wAttr(rowHeight, 'hRule') === 'exact' ? least : Math.max(least, content)
          }
        }
      }
      return total
    }
    return { cm: (blocksPt(root, (widthCm / 2.54) * 72) / 72) * 2.54, complex }
  }

  const readSection = (sectPr, index = 0) => {
    const pgSz = kid(sectPr, W, 'pgSz')
    const pgMar = kid(sectPr, W, 'pgMar')
    const width = twipsToCm(num(wAttr(pgSz, 'w')) || 11906)
    const height = twipsToCm(num(wAttr(pgSz, 'h')) || 16838)
    const paper = paperSize(width, height)
    const margin = (name, fallback) => round(twipsToCm(Math.abs(num(wAttr(pgMar, name)) ?? fallback)))
    const pgNumType = kid(sectPr, W, 'pgNumType')
    const cols = num(wAttr(kid(sectPr, W, 'cols'), 'num')) || 1
    if (kid(sectPr, W, 'pgBorders')) report.add('pageDecoration', LOSSES.pageDecoration, null)
    if (kid(sectPr, W, 'lnNumType')) page.lineNumbers = true
    const bands = sectPr ? bandsOf(sectPr) : {}
    const numbers = pageNumbersOf(bands, Boolean(kid(sectPr, W, 'titlePg')))
    const marginOut = {
      top: margin('top', 1440),
      right: margin('right', 1440),
      bottom: margin('bottom', 1440),
      left: margin('left', 1440),
    }
    // Word puts a header at its distance from the page's edge, and the text below the margin or below
    // the header, whichever is lower; a footer likewise. A section whose band holds a table, a picture
    // or a frame, or whose band of plain paragraphs may not fit by its estimated height with a third to
    // spare, is laid out by LibreOffice in index.mjs, which moves the margin; one of plain paragraphs
    // that fits by that much is left as written, and costs no layout.
    const textWidth = width - marginOut.left - marginOut.right
    // Where each band reaches by estimate, in cm from its edge of the page, and whether it may not fit.
    const reach = {}
    let mayNotFit = false
    for (const [kind, side] of [['header', 'top'], ['footer', 'bottom']]) {
      const target = bands[`${kind}:default`]
      if (!target || !partXml(parts, target)) continue
      const distance = twipsToCm(Math.abs(num(wAttr(pgMar, kind)) ?? 708))
      const band = estimateBand(target, textWidth)
      reach[side] = round(distance + band.cm)
      if (band.complex || distance + band.cm * 1.33 + 0.2 > marginOut[side]) mayNotFit = true
    }
    if (sectPr && mayNotFit) {
      const sectXml = new XMLSerializer().serializeToString(sectPr)
      growingBands.push({ format: 'docx', sectXml, heightCm: height, margin: marginOut, key: sectXml, where: `section ${index + 1}`, estimate: reach })
    }
    return {
      type: wVal(kid(sectPr, W, 'type')) || 'nextPage',
      size: paper.size,
      orientation: paper.orientation,
      margin: marginOut,
      pageNumberFormat: PAGE_NUMBER_FORMAT[wAttr(pgNumType, 'fmt')] ?? null,
      pageNumberStart: num(wAttr(pgNumType, 'start')),
      columns: cols,
      columnSpace: twipsToPx(num(wAttr(kid(sectPr, W, 'cols'), 'space')) ?? 720),
      ...numbers,
    }
  }

  /**
   * A header or footer paragraph as the editor's page number template: its words, with the page
   * number as {number} and the page count as {total}. Tabs before the number say where Word's own
   * footers put it: one tab is the centre stop, two the right one.
   */
  const pageLine = (p) => {
    let out = ''
    let tabs = 0
    let page = false
    let other = false
    const fields = []
    const placeholder = (instr) => {
      const word = instr.trim().split(/\s+/)[0]?.toUpperCase()
      if (word === 'PAGE') {
        if (!page) tabs = (out.match(/\t/g) || []).length
        page = true
        return '{number}'
      }
      if (word === 'NUMPAGES' || word === 'SECTIONPAGES') return '{total}'
      return null
    }
    const walk = (el) => {
      for (const child of kids(el)) {
        if (is(child, W, 'fldChar')) {
          const type = wAttr(child, 'fldCharType')
          if (type === 'begin') fields.push({ instr: '', phase: 'instr' })
          else if (type === 'separate' && fields.length) {
            const field = fields[fields.length - 1]
            field.phase = 'result'
            field.placeholder = placeholder(field.instr)
            if (field.placeholder) out += field.placeholder
            else if (field.instr.trim()) other = true
          } else if (type === 'end') fields.pop()
        } else if (is(child, W, 'instrText')) {
          if (fields.length) fields[fields.length - 1].instr += textOf(child)
        } else if (is(child, W, 'fldSimple')) {
          const made = placeholder(wAttr(child, 'instr') || '')
          if (made) out += made
          else walk(child)
        } else if (is(child, W, 't')) {
          if (fields.some((field) => field.phase !== 'result' || field.placeholder)) continue
          out += textOf(child)
        } else if (is(child, W, 'tab') || is(child, W, 'ptab')) {
          if (!fields.some((field) => field.placeholder)) out += '\t'
        } else if (child.namespaceURI === W && ['r', 'hyperlink', 'ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple'].includes(child.localName)) {
          walk(child)
        } else if (child.namespaceURI === W && ['drawing', 'pict', 'object'].includes(child.localName)) {
          // A drawing left in a header once its watermark is taken out holds only a shape type.
          const inShapeType = (el) => {
            for (let up = el; up && up !== child; up = up.parentNode) if (up.localName === 'shapetype') return true
            return false
          }
          const drawn = child.localName === 'drawing' || findAll(child, V, '*').some((el) => !inShapeType(el))
          if (drawn) other = true
        }
      }
    }
    walk(p)
    return { template: out.replace(/\t+/g, ' ').replace(/\s+/g, ' ').trim(), page, tabs, other }
  }

  // A band's page number line, if it has one, and whether it holds anything else. Word's watermark
  // lives in the header, as a WordArt shape: it becomes the editor's watermark.
  const readBand = (partName, side) => {
    const doc = partName ? partXml(parts, partName) : null
    if (!doc) return { number: null, text: false }
    for (const shape of findAll(doc.documentElement, V, 'shape')) {
      const id = shape.getAttribute('id') || ''
      const path = find(shape, V, 'textpath')
      if (/WaterMark/i.test(id) && path?.getAttribute('string')) {
        page.watermark = {
          text: path.getAttribute('string'),
          fontColor: hexColour(shape.getAttribute('fillcolor')) || '#c0c0c0',
          fontFamily: (path.getAttribute('style') || '').match(/font-family:\s*"?([^";]+)"?/)?.[1] || null,
        }
        // With the drawing Word keeps beside it for newer readers, when it has one.
        let gone = shape
        for (let up = shape.parentNode; up && up.nodeType === 1; up = up.parentNode) {
          if (is(up, MC, 'AlternateContent')) gone = up
        }
        gone.parentNode.removeChild(gone)
      }
    }
    let number = null
    let text = false
    for (const p of findAll(doc.documentElement, W, 'p')) {
      const line = pageLine(p)
      if (line.page && !number) {
        const pPr = kid(p, W, 'pPr')
        const styleId = wVal(kid(pPr, W, 'pStyle'))
        let align = readParaProps(pPr).para.align || styleOf(styleId).para.align || null
        if (!align || align === 'left') align = line.tabs === 1 ? 'center' : line.tabs >= 2 ? 'right' : 'left'
        number = { position: `${side}-${align === 'justify' ? 'left' : align}`, template: line.template }
        if (line.other) text = true
      } else if (line.template || line.other) text = true
    }
    if (findAll(doc.documentElement, W, 'tbl').length) text = true
    return { number, text }
  }

  // A section's page numbers from its header and footer, for the editor's page number settings.
  const pageNumbersOf = (bands, titlePage) => {
    const usual = ['footer', 'header'].map((side) => ({ side, ...readBand(bands[`${side}:default`], side === 'footer' ? 'bottom' : 'top') }))
    const found = usual.find((band) => band.number)
    const out = {
      pageNumberPosition: found?.number.position || null,
      pageNumberTemplate: found?.number.template || null,
      pageNumberFirstPosition: null,
      headerFooterText: usual.some((band) => band.text),
    }
    if (titlePage && found) {
      const first = ['footer', 'header']
        .map((side) => readBand(bands[`${side}:first`], side === 'footer' ? 'bottom' : 'top'))
        .find((band) => band.number)
      if (first) out.pageNumberFirstPosition = first.number.position
      else report.add('firstPageNumber', LOSSES.firstPageNumber, null)
    }
    if (evenAndOdd && (bands['header:even'] || bands['footer:even'])) report.add('evenOddPages', LOSSES.evenOddPages, null)
    return out
  }
  const settingsPart = relOfType(rels, 'settings')
  const settingsDoc = settingsPart ? partXml(parts, settingsPart.target) : null
  const evenAndOdd = Boolean(find(settingsDoc?.documentElement, W, 'evenAndOddHeaders'))

  // -------------------------------------------------------------------------------------------
  // Read it all.
  // -------------------------------------------------------------------------------------------

  const doc = partXml(parts, MAIN)
  const body = kid(doc.documentElement, W, 'body')
  // The page's colour, line numbers and watermark: the editor's own page settings.
  const page = { background: null, lineNumbers: false, watermark: null }
  const background = hexColour(wAttr(kid(doc.documentElement, W, 'background'), 'color'))
  if (background && background !== '#ffffff') page.background = background
  const ctx = makeContext(MAIN)
  const raw = readBlocks(body, ctx)

  // Comments are counted from the comments part as well, for a document whose ranges were removed.
  const commentsRel = relOfType(rels, 'comments')
  if (commentsRel && !report.entries.has('comment')) {
    const comments = partXml(parts, commentsRel.target)
    if (comments && kids(comments.documentElement, W, 'comment').length) {
      report.add('comment', LOSSES.comment, null)
    }
  }

  // Sections: each sectPr closes one, and the body's own closes the last.
  const sectPrs = raw.filter((block) => block.kind === 'sectionEnd').map((block) => block.sectPr)
  const finalSectPr = kid(body, W, 'sectPr')
  if (finalSectPr) sectPrs.push(finalSectPr)
  const sections = sectPrs.map(readSection)
  if (!sections.length) sections.push(readSection(null))
  // Each section's blocks, then each section made what the editor has for it: a page break that
  // opens it, and a columns block for its text when it is set in columns.
  const groups = [{ section: sections[0], previous: null, blocks: [] }]
  let index = 0
  for (const block of splitColumnBreaks(raw)) {
    if (block.kind !== 'sectionEnd') {
      groups[groups.length - 1].blocks.push(block)
      continue
    }
    const previous = sections[index]
    index += 1
    const next = sections[index]
    if (!next) continue
    if (next.type === 'continuous') {
      const differs =
        JSON.stringify([next.size, next.orientation, next.margin]) !==
        JSON.stringify([previous.size, previous.orientation, previous.margin])
      if (differs) report.add('continuousSection', LOSSES.continuousSection, `section ${index + 1}`)
    }
    groups.push({ section: next, previous, blocks: [] })
  }
  const blocks = []
  groups.forEach((group, i) => {
    if (group.previous && group.section.type !== 'continuous') {
      blocks.push({ kind: 'section', section: group.section, previous: group.previous })
    }
    blocks.push(...inColumns(group.blocks, group.section, report, `section ${i + 1}`))
  })
  for (const section of sections) {
    if (section.headerFooterText) report.add('headerFooter', LOSSES.headerFooter, null)
  }

  // Notes, in the order the text refers to them.
  const readNotes = (relType, element, prefix) => {
    const rel = relOfType(rels, relType)
    const notesDoc = rel ? partXml(parts, rel.target) : null
    if (!notesDoc) return
    const noteCtx = makeContext(rel.target, true)
    noteCtx.rels = relsFor(parts, rel.target)
    for (const note of kids(notesDoc.documentElement, W, element)) {
      const type = wAttr(note, 'type')
      if (type && type !== 'normal') continue
      const id = `${prefix}${wAttr(note, 'id')}`
      if (!noteOrder.includes(id)) continue
      const noteBlocks = readBlocks(note, noteCtx).filter((block) => block.kind === 'paragraph')
      for (const block of noteBlocks) {
        if (block.runs.some((run) => run.kind === 'image')) {
          report.add('noteContent', LOSSES.noteContent, where())
          block.runs = block.runs.filter((run) => run.kind !== 'image')
        }
      }
      notes.set(id, { blocks: noteBlocks })
    }
  }
  readNotes('footnotes', 'footnote', 'f')
  readNotes('endnotes', 'endnote', 'e')

  const core = partXml(parts, 'docProps/core.xml')
  const title = core ? textOf(find(core.documentElement, DC, 'title')).trim() : ''

  const first = sections[0]
  const styles = Object.fromEntries(usedStyles)
  styles.normal = styles.normal || {
    name: 'Normal',
    para: styleOf(normalId).para,
    run: styleOf(normalId).run,
  }
  for (let level = 1; level <= 6; level += 1) {
    const key = `heading${level}`
    if (styles[key]) continue
    const found = [...stylesInfo.styles.values()].find(
      (style) => style.type === 'paragraph' && String(style.name).toLowerCase() === `heading ${level}`,
    )
    if (found) styles[key] = { name: found.name, para: styleOf(found.id).para, run: styleOf(found.id).run }
  }
  if (!styles.caption) {
    const found = [...stylesInfo.styles.values()].find(
      (style) => style.type === 'paragraph' && String(style.name).toLowerCase() === 'caption',
    )
    if (found) styles.caption = { name: found.name, para: styleOf(found.id).para, run: styleOf(found.id).run }
  }

  return {
    format: 'docx',
    package: { format: 'docx', parts },
    page,
    title,
    firstSection: first,
    growingBands,
    blocks,
    notes,
    noteOrder,
    styles,
    assets: [...assets.values()],
    report,
  }
}

/** A paragraph holding column breaks, split at them: the breaks become blocks of their own. */
export const splitColumnBreaks = (blocks) => {
  const out = []
  for (const block of blocks) {
    if (block.kind !== 'paragraph' || !block.runs.some((run) => run.kind === 'columnBreak')) {
      out.push(block)
      continue
    }
    let runs = []
    for (const run of block.runs) {
      if (run.kind === 'columnBreak') {
        // A part of a paragraph is not its source: it is not measured alone.
        if (runs.length) out.push({ ...block, runs, sourceEl: null })
        out.push({ kind: 'columnBreak' })
        runs = []
      } else runs.push(run)
    }
    if (runs.length) out.push({ ...block, runs, sourceEl: null })
  }
  return out
}

// How much of a column a block fills, near enough to share a section's text between its columns
// when LibreOffice cannot measure it.
export const weightOf = (block) => {
  if (block.kind === 'paragraph') {
    const text = block.runs.reduce((n, run) => n + (run.kind === 'text' ? run.text.length : run.kind === 'image' ? 400 : 20), 0)
    return Math.max(60, text)
  }
  if (block.kind === 'table') return block.rows.length * 120
  return 60
}

/**
 * Blocks shared out between `columns` columns: whole blocks only, never a paragraph, a list item or a
 * table cut in two, each cut where the heights before it come nearest an equal share. Each column
 * keeps at least one block while there are blocks enough; with fewer, they fill the first columns.
 */
export const shareOut = (blocks, columns, heights) => {
  const total = heights.reduce((sum, height) => sum + height, 0)
  const parts = []
  let at = 0
  let filled = 0
  for (let k = 1; k < columns; k += 1) {
    const target = (total * k) / columns
    // Leave a block for each column still to fill; with fewer blocks than columns, fill from the first.
    const lastCut = Math.max(Math.min(at + 1, blocks.length), blocks.length - (columns - k))
    let cut = at
    while (cut < lastCut && (cut === at || filled + heights[cut] / 2 < target)) {
      filled += heights[cut]
      cut += 1
    }
    parts.push(blocks.slice(at, cut))
    at = cut
  }
  parts.push(blocks.slice(at))
  return parts
}

/**
 * A section in columns as the editor's columns block: as many columns as the source, as wide as the
 * page's text width allows less the gaps between them, its text split at the source's column breaks.
 * Where there are too few breaks, what follows the last is shared out by estimated length, and the
 * block says so (`balance`): index.mjs shares it out again by the heights LibreOffice measures. The
 * editor's columns do not flow text from one into the next, which the report says for each section.
 */
export const inColumns = (blocks, section, report, where = null) => {
  const count = section.columns || 1
  if (count < 2) {
    if (blocks.some((block) => block.kind === 'columnBreak')) report.add('columnBreak', LOSSES.columnBreak, where)
    return blocks.filter((block) => block.kind !== 'columnBreak')
  }
  report.add('columnsFlow', LOSSES.columnsFlow, where)
  const parts = [[]]
  for (const block of blocks) {
    if (block.kind === 'columnBreak') {
      if (parts.length < count) parts.push([])
    } else parts[parts.length - 1].push(block)
  }
  let balance = null
  if (parts.length < count) {
    const open = count - parts.length + 1
    const last = parts.pop().filter(Boolean)
    parts.push(...shareOut(last, open, last.map(weightOf)))
    balance = { start: parts.length - open, open, blocks: last }
  }
  const paper = section.orientation === 'landscape' ? section.size.height : section.size.width
  const textWidth = cmToPx(paper - section.margin.left - section.margin.right)
  const gap = section.columnSpace ?? 48
  const width = Math.max(40, Math.floor((textWidth - gap * (count - 1)) / count))
  return [{ kind: 'columns', columns: parts.map((part) => part.filter(Boolean)), width, ...(balance ? { balance } : {}) }]
}

export const sameStyle = (a, b) => {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})])
  for (const key of keys) {
    if ((a?.[key] ?? null) !== (b?.[key] ?? null)) return false
  }
  return true
}
