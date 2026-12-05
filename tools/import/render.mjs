/**
 * Drawings the editor has no node for - shapes, WordArt, SmartArt, charts it cannot chart, cropped
 * or rotated pictures - drawn by LibreOffice as pictures, at their size.
 *
 * Each drawing is put alone on the one page of a copy of its own document: every part of the source
 * kept, so the drawing finds its pictures, chart data and diagram parts by their relationships; the
 * body replaced by the drawing, anchored at the page's corner; the page the drawing's size, with no
 * margins and no header or footer. LibreOffice exports that page as a PNG.
 */
import { strFromU8, strToU8, zipSync } from 'fflate'

import { MissingSofficeError, convertWithSoffice, cropToPicture, decodePng } from './soffice.mjs'

const EMU_PER_TWIP = 635

const xmlAttr = (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

/**
 * A .docx holding one drawing. `item` is { graphic, cx, cy, effect } for DrawingML (`graphic` the
 * serialized a:graphic), or { vml } for a VML w:pict, its size in EMU.
 */
const docxFor = (parts, mainText, item) => {
  const root = mainText.match(/<w:document\b[^>]*>/)?.[0] || '<w:document>'
  const effect = item.effect || { l: 0, t: 0, r: 0, b: 0 }
  const width = item.cx + effect.l + effect.r
  const height = item.cy + effect.t + effect.b
  let run
  if (item.graphic) {
    run = `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${effect.l}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${effect.t}</wp:posOffset></wp:positionV><wp:extent cx="${item.cx}" cy="${item.cy}"/><wp:effectExtent l="${effect.l}" t="${effect.t}" r="${effect.r}" b="${effect.b}"/><wp:wrapNone/><wp:docPr id="1" name="Drawing"/><wp:cNvGraphicFramePr/>${item.graphic}</wp:anchor></w:drawing></w:r>`
  } else {
    run = `<w:r>${item.vml}</w:r>`
  }
  const twips = (emu) => Math.max(144, Math.ceil(emu / EMU_PER_TWIP))
  const body = `<w:body><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>${run}</w:p><w:sectPr><w:pgSz w:w="${twips(width)}" w:h="${twips(height)}"/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body>`
  const files = { ...parts, 'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${root}${body}</w:document>`) }
  return zipSync(files, { level: 1 })
}

/** PNGs for DrawingML or VML drawings of a .docx, by item id; an empty map without LibreOffice. */
export const renderDocxDrawings = async (parts, items, options = {}) => {
  if (!items.length) return new Map()
  const mainText = strFromU8(parts['word/document.xml'])
  const inputs = items.map((item, i) => [`drawing${i}.docx`, docxFor(parts, mainText, item)])
  return collect(items, inputs, options)
}

/**
 * An .odt holding one drawing: `item.xml` the serialized drawing element (a draw:frame, a
 * draw:custom-shape, a draw:g...), its size in centimetres.
 */
const odtFor = (parts, item) => {
  // The drawing is anchored to the page, at its corner.
  const shape = item.xml
    .replace(/\s(text:anchor-type|svg:x|svg:y|text:anchor-page-number)="[^"]*"/g, '')
    .replace(/^<([\w:-]+)/, '<$1 text:anchor-type="page" text:anchor-page-number="1" svg:x="0cm" svg:y="0cm"')
  return odtPage(parts, `<text:p>${shape}</text:p>`, item.widthCm, item.heightCm)
}

/**
 * A copy of an .odt whose text is `body`, on pages of the given size with no margins and no header or
 * footer; `style` is added to its automatic styles.
 */
const odtPage = (parts, body, widthCm, heightCm, style = '') => {
  let content = strFromU8(parts['content.xml'])
  if (style) {
    // Added to the automatic styles there are, or as the first, before the body.
    if (/<office:automatic-styles\s*\/>/.test(content)) {
      content = content.replace(/<office:automatic-styles\s*\/>/, `<office:automatic-styles>${style}</office:automatic-styles>`)
    } else if (/<office:automatic-styles>/.test(content)) {
      content = content.replace(/<office:automatic-styles>/, `<office:automatic-styles>${style}`)
    } else {
      content = content.replace(/<office:body\b/, `<office:automatic-styles>${style}</office:automatic-styles><office:body`)
    }
  }
  const start = content.indexOf('<office:text')
  const open = content.indexOf('>', start) + 1
  const close = content.lastIndexOf('</office:text>')
  const newContent = `${content.slice(0, open)}${body}${content.slice(close)}`
  let styles = parts['styles.xml'] ? strFromU8(parts['styles.xml']) : ''
  styles = styles
    .replace(/<style:page-layout-properties\b[^>]*?(\/?)>/g, (_, slash) =>
      `<style:page-layout-properties fo:page-width="${widthCm}cm" fo:page-height="${heightCm}cm" fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm"${slash}>`,
    )
    // The headers and footers themselves, not their styles (style:header-style).
    .replace(/<style:(header|footer|header-left|footer-left|header-first|footer-first)(?=[\s>\/])[^>]*\/>/g, '')
    .replace(/<style:(header|footer|header-left|footer-left|header-first|footer-first)(?=[\s>])[^>]*>[\s\S]*?<\/style:\1>/g, '')
  const files = { ...parts, 'content.xml': strToU8(newContent) }
  if (styles) files['styles.xml'] = strToU8(styles)
  // The mimetype first and stored, as an OpenDocument package wants it.
  const { mimetype, ...rest } = files
  return zipSync({ ...(mimetype ? { mimetype: [mimetype, { level: 0 }] } : {}), ...rest }, { level: 1 })
}

/** PNGs for drawings of an .odt, by item id; an empty map without LibreOffice. */
export const renderOdtDrawings = async (parts, items, options = {}) => {
  if (!items.length) return new Map()
  const inputs = items.map((item, i) => [`drawing${i}.odt`, odtFor(parts, item)])
  return collect(items, inputs, options)
}

const collect = async (items, inputs, options) => {
  let converted
  try {
    converted = await convertWithSoffice(inputs, 'png', options)
  } catch (error) {
    if (error instanceof MissingSofficeError) return new Map()
    throw error
  }
  const out = new Map()
  items.forEach((item, i) => {
    const png = converted.get(inputs[i][0])
    // A drawing without a size of its own was drawn on a whole page: cut back to what it draws.
    if (png) out.set(item.id, item.cropToContent ? cropToPicture(png, null) : png)
  })
  return out
}

// ---------------------------------------------------------------------------------------------
// Heights, for sharing a section's text out between its columns.
// ---------------------------------------------------------------------------------------------

/*
 * Each block alone in a copy of its document, between two marker paragraphs filled black, on a page as
 * wide as its column, with no margins and no header or footer. LibreOffice lays it out and exports the
 * page as a PNG at 96 dpi; the block's height is the gap between the two black bands, its own spacing
 * before and after included. A block taller than the page, or one LibreOffice did not lay out, is not
 * measured.
 */
const PAGE_HEIGHT_TWIPS = 31680 // 22 inches, the tallest page Word makes
const DOCX_MARK =
  '<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="000000"/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="0" w:right="0" w:firstLine="0"/></w:pPr><w:r><w:t>M</w:t></w:r></w:p>'
const ODT_MARK_STYLE =
  '<style:style style:name="PdocMeasureMark" style:family="paragraph"><style:paragraph-properties fo:background-color="#000000" fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm" fo:text-indent="0cm"/></style:style>'
const ODT_MARK = '<text:p text:style-name="PdocMeasureMark">M</text:p>'

const docxMeasureFor = (parts, mainText, item) => {
  const root = mainText.match(/<w:document\b[^>]*>/)?.[0] || '<w:document>'
  const width = Math.max(144, Math.round(item.widthPx * 15))
  // The paragraph that closes a section carries its properties: measured alone, it closes nothing.
  const xml = item.xml.replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g, '').replace(/<w:sectPr\b[^>]*\/>/g, '')
  const body = `<w:body>${DOCX_MARK}${xml}${DOCX_MARK}<w:sectPr><w:pgSz w:w="${width}" w:h="${PAGE_HEIGHT_TWIPS}"/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body>`
  const files = { ...parts, 'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${root}${body}</w:document>`) }
  return zipSync(files, { level: 1 })
}

/*
 * A section's page as LibreOffice lays it out: a copy of the document whose body is a table of black
 * rows 1 pt high, more than fill a page, in the section's own page setup with its usual header and
 * footer (the first page's and the even pages' left out). Page 1's black rows are the body: their
 * first is the top margin and their last the bottom one, read to a fraction of a pixel from the
 * edges' shading; the last row that fits ends less than 1 pt above the true bottom. (Paragraphs do
 * not keep a line of 1 pt; a table row of an exact height does.)
 */
const DOCX_ROW =
  '<w:tr><w:trPr><w:trHeight w:val="20" w:hRule="exact"/><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="pct"/><w:shd w:val="clear" w:color="auto" w:fill="000000"/></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:ind w:left="0" w:right="0" w:firstLine="0"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr></w:p></w:tc></w:tr>'
const docxFiller = (rows) =>
  `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblInd w:w="0" w:type="dxa"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="9000"/></w:tblGrid>${DOCX_ROW.repeat(rows)}</w:tbl><w:p/>`

const docxPageFor = (parts, mainText, item) => {
  const root = mainText.match(/<w:document\b[^>]*>/)?.[0] || '<w:document>'
  const sectPr = item.sectXml
    .replace(/<w:(headerReference|footerReference)\b[^>]*w:type="(first|even)"[^>]*\/>/g, '')
    .replace(/<w:titlePg\b[^>]*\/>/g, '')
    .replace(/<w:cols\b[^>]*\/>|<w:cols\b[\s\S]*?<\/w:cols>/g, '')
    .replace(/<w:type\b[^>]*\/>/g, '')
  const filler = docxFiller(Math.ceil((item.heightCm / 0.03528) * 1.1))
  const files = { ...parts, 'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${root}<w:body>${filler}${sectPr}</w:body></w:document>`) }
  return zipSync(files, { level: 1 })
}

// Where page 1's body starts and ends, in cm from the top and from the bottom of the page. A row's
// darkness is read over the middle half of the page's width, and the body is the longest run of rows
// darker than 0.9: a page border's line spans the width too, but is no run that long. The run's edges
// are read to a fraction of a pixel from the shading of the rows beside it.
export const bodyOfPage = (png, heightCm) => {
  const image = decodePng(png)
  if (!image) return null
  const from = Math.floor(image.width / 4) * image.channels
  const to = Math.floor((image.width * 3) / 4) * image.channels
  const darkness = image.rows.map((row) => {
    let sum = 0
    for (let x = from; x < to; x += image.channels) sum += row[x] + row[x + 1] + row[x + 2]
    return 1 - sum / (((to - from) / image.channels) * 3 * 255)
  })
  let best = null
  for (let y = 0; y < darkness.length; y += 1) {
    if (darkness[y] <= 0.9) continue
    let end = y
    while (end + 1 < darkness.length && darkness[end + 1] > 0.9) end += 1
    if (!best || end - y > best.end - best.start) best = { start: y, end }
    y = end
  }
  if (!best || best.end - best.start < 10) return null
  const fraction = (d) => Math.max(0, Math.min(1, d ?? 0))
  const top = best.start - fraction(darkness[best.start - 1])
  const bottom = best.end + 1 + fraction(darkness[best.end + 1])
  const cmPerPx = heightCm / image.height
  return { top: top * cmPerPx, bottom: (image.height - bottom) * cmPerPx }
}

/**
 * How far a .docx section's header and footer push its text in, in cm at the top and the bottom,
 * by id, for `{ id, sectXml, heightCm }`: the page laid out with them, against the same page without
 * them. A band that fits gives the same page twice, and so 0. An empty map without LibreOffice.
 */
export const measureDocxPages = async (parts, items, options = {}) => {
  if (!items.length) return new Map()
  const mainText = strFromU8(parts['word/document.xml'])
  const bare = (xml) => xml.replace(/<w:(headerReference|footerReference)\b[^>]*\/>/g, '')
  const inputs = items.flatMap((item, i) => [
    [`page${i}.docx`, docxPageFor(parts, mainText, item)],
    [`bare${i}.docx`, docxPageFor(parts, mainText, { ...item, sectXml: bare(item.sectXml) })],
  ])
  let converted
  try {
    converted = await convertWithSoffice(inputs, 'png', options)
  } catch (error) {
    if (error instanceof MissingSofficeError) return new Map()
    throw error
  }
  const out = new Map()
  items.forEach((item, i) => {
    const page = converted.get(`page${i}.docx`)
    const bareOne = converted.get(`bare${i}.docx`)
    const banded = page ? bodyOfPage(page, item.heightCm) : null
    const plain = bareOne ? bodyOfPage(bareOne, item.heightCm) : null
    if (banded && plain) out.set(item.id, { top: banded.top - plain.top, bottom: banded.bottom - plain.bottom })
  })
  return out
}

/*
 * An .odt page style's page as LibreOffice lays it out, as for a .docx section: the text a table of
 * black rows 1 pt high in that page style (its table style names it), with its usual header and footer.
 */
const odtFillerStyles = (master) =>
  `<style:style style:name="PdocFillT" style:family="table" style:master-page-name="${xmlAttr(master)}"><style:table-properties table:align="margins" fo:margin-top="0cm" fo:margin-bottom="0cm"/></style:style>` +
  '<style:style style:name="PdocFillR" style:family="table-row"><style:table-row-properties style:row-height="0.0353cm" style:use-optimal-row-height="false"/></style:style>' +
  '<style:style style:name="PdocFillC" style:family="table-cell"><style:table-cell-properties fo:background-color="#000000" fo:padding="0cm" fo:border="none"/></style:style>' +
  '<style:style style:name="PdocFillP" style:family="paragraph"><style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:line-height="0.0353cm"/><style:text-properties fo:font-size="1pt"/></style:style>'
const ODT_FILL_NS = {
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
}
const FIRST_AND_LEFT_BANDS = [
  /<style:(header-first|footer-first|header-left|footer-left)(?=[\s>\/])[^>]*\/>/g,
  /<style:(header-first|footer-first|header-left|footer-left)(?=[\s>])[^>]*>[\s\S]*?<\/style:\1>/g,
]

const odtPageFor = (parts, item) => {
  let content = strFromU8(parts['content.xml'])
  // The namespaces the filler needs, on a hand-written document that declares fewer.
  content = content.replace(/<office:document-content\b[^>]*>/, (root) => {
    let out = root
    for (const [prefix, uri] of Object.entries(ODT_FILL_NS)) if (!new RegExp(`xmlns:${prefix}=`).test(out)) out = out.replace(/>$/, ` xmlns:${prefix}="${uri}">`)
    return out
  })
  const style = odtFillerStyles(item.master)
  if (/<office:automatic-styles\s*\/>/.test(content)) content = content.replace(/<office:automatic-styles\s*\/>/, `<office:automatic-styles>${style}</office:automatic-styles>`)
  else if (/<office:automatic-styles>/.test(content)) content = content.replace(/<office:automatic-styles>/, `<office:automatic-styles>${style}`)
  else content = content.replace(/<office:body\b/, `<office:automatic-styles>${style}</office:automatic-styles><office:body`)
  const rows = '<table:table-row table:style-name="PdocFillR"><table:table-cell table:style-name="PdocFillC"><text:p text:style-name="PdocFillP"/></table:table-cell></table:table-row>'.repeat(
    Math.ceil((item.heightCm / 0.0353) * 1.1),
  )
  const body = `<table:table table:name="PdocFill" table:style-name="PdocFillT"><table:table-column/>${rows}</table:table>`
  const start = content.indexOf('<office:text')
  const open = content.indexOf('>', start) + 1
  const close = content.lastIndexOf('</office:text>')
  content = `${content.slice(0, open)}${body}${content.slice(close)}`
  // The usual pages' bands: the first page's and the left pages' are left out, as for a .docx section.
  let styles = parts['styles.xml'] ? strFromU8(parts['styles.xml']) : ''
  for (const pattern of FIRST_AND_LEFT_BANDS) styles = styles.replace(pattern, '')
  const files = { ...parts, 'content.xml': strToU8(content) }
  if (styles) files['styles.xml'] = strToU8(styles)
  const { mimetype, ...rest } = files
  return zipSync({ ...(mimetype ? { mimetype: [mimetype, { level: 0 }] } : {}), ...rest }, { level: 1 })
}

/**
 * Where an .odt page style's text starts and ends, in cm from the top and from the bottom of the page,
 * by id, for `{ id, master, heightCm }`, as LibreOffice lays its page out with its headers and footers.
 * That counts all the page puts between its edge and its text: margin, band, spacing, and a border's
 * padding. An empty map without LibreOffice.
 */
export const measureOdtPages = async (parts, items, options = {}) => {
  if (!items.length) return new Map()
  const inputs = items.map((item, i) => [`page${i}.odt`, odtPageFor(parts, item)])
  let converted
  try {
    converted = await convertWithSoffice(inputs, 'png', options)
  } catch (error) {
    if (error instanceof MissingSofficeError) return new Map()
    throw error
  }
  const out = new Map()
  items.forEach((item, i) => {
    const page = converted.get(`page${i}.odt`)
    const body = page ? bodyOfPage(page, item.heightCm) : null
    if (body) out.set(item.id, body)
  })
  return out
}

// The rows between the first band of black rows and the last.
export const heightBetweenMarks = (png) => {
  const image = decodePng(png)
  if (!image) return null
  const dark = image.rows.map((row) => {
    let sum = 0
    for (let x = 0; x < row.length; x += image.channels) sum += row[x] + row[x + 1] + row[x + 2]
    return sum / ((row.length / image.channels) * 3) < 80
  })
  const first = dark.indexOf(true)
  const last = dark.lastIndexOf(true)
  if (first < 0) return null
  let firstEnd = first
  while (dark[firstEnd + 1]) firstEnd += 1
  let lastStart = last
  while (dark[lastStart - 1]) lastStart -= 1
  return lastStart > firstEnd ? lastStart - firstEnd - 1 : null
}

const measured = async (items, inputs, options) => {
  let converted
  try {
    converted = await convertWithSoffice(inputs, 'png', options)
  } catch (error) {
    if (error instanceof MissingSofficeError) return new Map()
    throw error
  }
  const out = new Map()
  items.forEach((item, i) => {
    const png = converted.get(inputs[i][0])
    const height = png ? heightBetweenMarks(png) : null
    if (height !== null) out.set(item.id, height)
  })
  return out
}

/** Heights in px of .docx blocks, `{ id, xml, widthPx }`, by id; an empty map without LibreOffice. */
export const measureDocxBlocks = async (parts, items, options = {}) => {
  if (!items.length) return new Map()
  const mainText = strFromU8(parts['word/document.xml'])
  return measured(items, items.map((item, i) => [`block${i}.docx`, docxMeasureFor(parts, mainText, item)]), options)
}

// A header's or footer's paragraphs follow styles written in styles.xml; measured in the text, they
// need those styles in content.xml.
const pageAutomaticStyles = (parts) => {
  const styles = parts['styles.xml'] ? strFromU8(parts['styles.xml']) : ''
  const automatic = styles.match(/<office:automatic-styles>([\s\S]*?)<\/office:automatic-styles>/)?.[1] || ''
  return (automatic.match(/<style:style\b[^>]*\/>|<style:style\b[\s\S]*?<\/style:style>|<text:list-style\b[\s\S]*?<\/text:list-style>/g) || []).join('')
}

/**
 * Heights in px of .odt blocks, `{ id, xml, widthPx }`, by id; an empty map without LibreOffice.
 * `fromPage` measures a header's or footer's text, whose styles are the page's.
 */
export const measureOdtBlocks = async (parts, items, options = {}, { fromPage = false } = {}) => {
  if (!items.length) return new Map()
  const cm = (px) => Math.round((px / 96) * 2.54 * 1000) / 1000
  const style = fromPage ? `${ODT_MARK_STYLE}${pageAutomaticStyles(parts)}` : ODT_MARK_STYLE
  const inputs = items.map((item, i) => [`block${i}.odt`, odtPage(parts, `${ODT_MARK}${item.xml}${ODT_MARK}`, cm(item.widthPx), 55.88, style)])
  return measured(items, inputs, options)
}

export { xmlAttr }
