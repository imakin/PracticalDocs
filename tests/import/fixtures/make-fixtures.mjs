#!/usr/bin/env node
/**
 * Makes the import fixtures: one small document per feature the importer maps, as .docx, .odt and
 * .doc, in this folder.
 *
 * The .docx files are written here from hand-written WordprocessingML, so what each one holds is in
 * plain sight below. LibreOffice then saves each as .odt and as .doc, which is how those two are
 * made: by a real producer of them. LibreOffice runs with a profile of its own in a temporary
 * folder, never the user's.
 *
 *   node tests/import/fixtures/make-fixtures.mjs [--soffice PATH] [--only NAME,NAME]
 *
 * --only makes just the named fixtures, and leaves the others' files as they are.
 *
 * The fixtures are committed, so the tests do not run this. Run it again after changing a fixture
 * and commit what it writes.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

import { strToU8, zipSync } from 'fflate'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const SOFFICE = args.includes('--soffice') ? args[args.indexOf('--soffice') + 1] : 'soffice'
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null

// ---------------------------------------------------------------------------------------------
// Pictures.
// ---------------------------------------------------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes) => {
  let c = 0xffffffff
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** A PNG of one colour with a lighter square in the middle, so a test can tell it is drawn. */
export const png = (width, height, [r, g, b]) => {
  const rows = []
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3)
    for (let x = 0; x < width; x += 1) {
      const inner = x > width / 4 && x < (width * 3) / 4 && y > height / 4 && y < (height * 3) / 4
      row[1 + x * 3] = inner ? 240 : r
      row[2 + x * 3] = inner ? 240 : g
      row[3 + x * 3] = inner ? 240 : b
    }
    rows.push(row)
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// A 48 x 32 JPEG, green with a light square, made once with Python's PIL and kept here so making the
// fixtures needs nothing but LibreOffice.
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAgADADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzyiive/2Rf+Zn/wC3T/2tXlU4c8uU+HwtD6xVVO9rnglFfe1FdP1TzPY/sL+/+H/BPgmive/2uv8AmWP+3v8A9o14JXNUhyS5Tx8VQ+r1XTvewV73+yL/AMzP/wBun/tavBKKKc+SXMGFr/V6qqWvY+9qK+CaK6frfkex/bv9z8f+Ae9/tdf8yx/29/8AtGvBKKK5qk+eXMePiq/1iq6lrXP/2Q==',
  'base64',
)

// An EMF drawing, made by LibreOffice from this SVG when the fixtures are made.
const EMF_SOURCE = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><rect width="120" height="80" fill="#2a7ab0"/><circle cx="60" cy="40" r="25" fill="#f2c14e"/></svg>`

const soffice = (target, outDir, files) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pdoc-fixtures-lo-'))
  try {
    execFileSync(
      SOFFICE,
      [
        `-env:UserInstallation=file://${profile}`,
        '--headless',
        '--norestore',
        '--convert-to',
        target,
        '--outdir',
        outDir,
        ...files,
      ],
      { stdio: 'pipe', timeout: 300000 },
    )
  } finally {
    fs.rmSync(profile, { recursive: true, force: true })
  }
}

const makeEmf = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdoc-fixtures-emf-'))
  try {
    fs.writeFileSync(path.join(dir, 'drawing.svg'), EMF_SOURCE)
    soffice('emf', dir, [path.join(dir, 'drawing.svg')])
    return fs.readFileSync(path.join(dir, 'drawing.emf'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------------------------
// WordprocessingML.
// ---------------------------------------------------------------------------------------------

const NS = [
  'xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:w10="urn:schemas-microsoft-com:office:word"',
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"',
  'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'mc:Ignorable="w14 wp14"',
].join(' ')

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const r = (text, rPr = '') =>
  `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
const p = (content = '', pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${content}</w:p>`
const ps = (id) => `<w:pStyle w:val="${id}"/>`
const numPr = (numId, ilvl = 0) => `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`
const field = (instr, result, rPr = '') =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${esc(instr)} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r(result, rPr)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`
const pageBreakRun = '<w:r><w:br w:type="page"/></w:r>'
const footnoteRef = (id) => `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`
const endnoteRef = (id) => `<w:r><w:rPr><w:rStyle w:val="EndnoteReference"/></w:rPr><w:endnoteReference w:id="${id}"/></w:r>`

const EMU_PER_PX = 9525
const graphic = (rid, cx, cy, id, name) =>
  `<wp:docPr id="${id}" name="${name}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`
const inlinePicture = (rid, widthPx, heightPx, id) => {
  const cx = widthPx * EMU_PER_PX
  const cy = heightPx * EMU_PER_PX
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${graphic(rid, cx, cy, id, `Picture ${id}`)}</wp:inline></w:drawing></w:r>`
}
const anchoredPicture = (rid, widthPx, heightPx, id) => {
  const cx = widthPx * EMU_PER_PX
  const cy = heightPx * EMU_PER_PX
  return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="2" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>1800000</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/>${graphic(rid, cx, cy, id, `Picture ${id}`)}</wp:anchor></w:drawing></w:r>`
}
const textBox = (id, text) => {
  const cx = 1800000
  const cy = 600000
  return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="3" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="${id}" name="Text Box ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="6350"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></wps:spPr><wps:txbx><w:txbxContent>${p(r(text))}</w:txbxContent></wps:txbx><wps:bodyPr rot="0" vert="horz" wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="t"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype><v:shape id="TextBox${id}" o:spid="_x0000_s${id}" type="#_x0000_t202" style="position:absolute;margin-left:0;margin-top:0;width:141.75pt;height:47.25pt;z-index:3" fillcolor="white" strokeweight=".5pt"><v:textbox><w:txbxContent>${p(r(text))}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>`
}
const shape = (id) => {
  const cx = 900000
  const cy = 600000
  return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="4" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>3000000</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${id}" name="Oval ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></wps:spPr><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:oval id="Oval${id}" o:spid="_x0000_s${id + 100}" style="position:absolute;margin-left:236pt;margin-top:0;width:70.85pt;height:47.25pt;z-index:4" fillcolor="#4472c4"/></w:pict></mc:Fallback></mc:AlternateContent></w:r>`
}

const sectPr = ({
  w = 11906,
  h = 16838,
  orient = null,
  top = 1440,
  right = 1440,
  bottom = 1440,
  left = 1440,
  type = null,
  pgNumFmt = null,
  pgNumStart = null,
  cols = 1,
  footer = null,
  header = null,
} = {}) =>
  `<w:sectPr>${header ? `<w:headerReference w:type="default" r:id="${header}"/>` : ''}${footer ? `<w:footerReference w:type="default" r:id="${footer}"/>` : ''}${type ? `<w:type w:val="${type}"/>` : ''}<w:pgSz w:w="${w}" w:h="${h}"${orient ? ` w:orient="${orient}"` : ''}/><w:pgMar w:top="${top}" w:right="${right}" w:bottom="${bottom}" w:left="${left}" w:header="708" w:footer="708" w:gutter="0"/>${pgNumFmt || pgNumStart ? `<w:pgNumType${pgNumFmt ? ` w:fmt="${pgNumFmt}"` : ''}${pgNumStart ? ` w:start="${pgNumStart}"` : ''}/>` : ''}<w:cols w:space="708"${cols > 1 ? ` w:num="${cols}"` : ''}/></w:sectPr>`

const STYLES = ({ numberedHeadings = false } = {}) => `${XML}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/><w:ind w:firstLine="720"/><w:jc w:val="both"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/>${numberedHeadings ? numPr(1, 0) : ''}<w:spacing w:before="240" w:after="120"/><w:ind w:firstLine="0"/><w:jc w:val="left"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/>${numberedHeadings ? numPr(1, 1) : ''}<w:spacing w:before="200" w:after="100"/><w:ind w:firstLine="0"/><w:jc w:val="left"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="2F5496"/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/>${numberedHeadings ? numPr(1, 2) : ''}<w:spacing w:before="160" w:after="80"/><w:ind w:firstLine="0"/><w:jc w:val="left"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:i/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:ind w:firstLine="0"/><w:jc w:val="left"/><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="200"/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr><w:rPr><w:i/><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720" w:firstLine="0"/><w:jc w:val="left"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720" w:right="720" w:firstLine="0"/></w:pPr><w:rPr><w:i/><w:color w:val="555555"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading7"><w:name w:val="heading 7"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:ind w:firstLine="0"/><w:outlineLvl w:val="6"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Heading1"/><w:next w:val="Normal"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr><w:outlineLvl w:val="9"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:firstLine="0"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="EndnoteText"><w:name w:val="endnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:firstLine="0"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:firstLine="0"/></w:pPr></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="EndnoteReference"><w:name w:val="endnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>
</w:styles>`

const lvl = (ilvl, fmt, text, { start = 1, style = null, font = null, left = 720 * (ilvl + 1) } = {}) =>
  `<w:lvl w:ilvl="${ilvl}"><w:start w:val="${start}"/><w:numFmt w:val="${fmt}"/>${style ? `<w:pStyle w:val="${style}"/>` : ''}<w:lvlText w:val="${esc(text)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr>${font ? `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr>` : ''}</w:lvl>`

const NUMBERING = `${XML}<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>${lvl(0, 'decimal', '%1', { style: 'Heading1', left: 432 })}${lvl(1, 'decimal', '%1.%2', { style: 'Heading2', left: 576 })}${lvl(2, 'decimal', '%1.%2.%3', { style: 'Heading3', left: 720 })}</w:abstractNum>
<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, 'bullet', '•', { font: 'Symbol' })}${lvl(1, 'bullet', 'o', { font: 'Courier New' })}${lvl(2, 'bullet', '▪', { font: 'Wingdings' })}</w:abstractNum>
<w:abstractNum w:abstractNumId="3"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, 'decimal', '%1.')}${lvl(1, 'lowerLetter', '%2.')}${lvl(2, 'lowerRoman', '%3.')}</w:abstractNum>
<w:abstractNum w:abstractNumId="4"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, 'lowerLetter', '%1)')}</w:abstractNum>
<w:abstractNum w:abstractNumId="5"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, 'upperRoman', '%1.')}</w:abstractNum>
<w:abstractNum w:abstractNumId="6"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, 'decimal', '%1.')}</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
<w:num w:numId="3"><w:abstractNumId w:val="3"/></w:num>
<w:num w:numId="4"><w:abstractNumId w:val="4"/></w:num>
<w:num w:numId="5"><w:abstractNumId w:val="5"/></w:num>
<w:num w:numId="6"><w:abstractNumId w:val="6"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num>
<w:num w:numId="7"><w:abstractNumId w:val="6"/></w:num>
<w:num w:numId="8"><w:abstractNumId w:val="6"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>
</w:numbering>`

const notesPart = (kind, notes) => {
  const tag = kind === 'footnote' ? 'footnotes' : 'endnotes'
  const style = kind === 'footnote' ? 'FootnoteText' : 'EndnoteText'
  const refStyle = kind === 'footnote' ? 'FootnoteReference' : 'EndnoteReference'
  const ref = kind === 'footnote' ? '<w:footnoteRef/>' : '<w:endnoteRef/>'
  return `${XML}<w:${tag} ${NS}><w:${kind} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:${kind}><w:${kind} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:${kind}>${notes
    .map(
      ([id, content]) =>
        `<w:${kind} w:id="${id}"><w:p><w:pPr>${ps(style)}</w:pPr><w:r><w:rPr><w:rStyle w:val="${refStyle}"/></w:rPr>${ref}</w:r>${r(' ')}${content}</w:p></w:${kind}>`,
    )
    .join('')}</w:${tag}>`
}

const pageNumberFooter = (align = 'center') =>
  `${XML}<w:ftr ${NS}>${p(field('PAGE', '1'), `${ps('Footer')}<w:jc w:val="${align}"/>`)}</w:ftr>`
const textHeader = (text) => `${XML}<w:hdr ${NS}>${p(r(text), ps('Header'))}</w:hdr>`

/**
 * One .docx. `body` is the inside of w:body without its final sectPr; `parts` adds media, notes,
 * headers and footers, each given its relationship id.
 */
const docx = ({
  title,
  body,
  final = sectPr(),
  numberedHeadings = false,
  footnotes = [],
  endnotes = [],
  comments = [],
  media = [],
  headers = [],
  footers = [],
  links = [],
  charts = [],
  diagrams = [],
  settings = '',
  background = null,
  numbering = NUMBERING,
}) => {
  const files = {}
  const types = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Default Extension="png" ContentType="image/png"/>',
    '<Default Extension="jpeg" ContentType="image/jpeg"/>',
    '<Default Extension="emf" ContentType="image/x-emf"/>',
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
    '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>',
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
  ]
  const rels = [
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>',
    '<Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>',
  ]
  files['word/styles.xml'] = STYLES({ numberedHeadings })
  files['word/numbering.xml'] = numbering
  files['word/settings.xml'] = `${XML}<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr><w:endnotePr><w:endnote w:id="-1"/><w:endnote w:id="0"/></w:endnotePr>${settings}</w:settings>`
  files['docProps/core.xml'] = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`
  if (footnotes.length) {
    files['word/footnotes.xml'] = notesPart('footnote', footnotes)
    types.push('<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>')
    rels.push('<Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>')
  }
  if (endnotes.length) {
    files['word/endnotes.xml'] = notesPart('endnote', endnotes)
    types.push('<Override PartName="/word/endnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml"/>')
    rels.push('<Relationship Id="rIdEndnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes" Target="endnotes.xml"/>')
  }
  if (comments.length) {
    files['word/comments.xml'] = `${XML}<w:comments ${NS}>${comments
      .map(([id, text]) => `<w:comment w:id="${id}" w:author="Reviewer" w:date="2026-01-01T00:00:00Z" w:initials="R">${p(r(text))}</w:comment>`)
      .join('')}</w:comments>`
    types.push('<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>')
    rels.push('<Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>')
  }
  for (const { id, name, bytes } of media) {
    files[`word/media/${name}`] = bytes
    rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`)
  }
  for (const { id, name, xml, rels: own = [] } of headers) {
    files[`word/${name}`] = xml
    // A header's pictures are named by relationships of its own.
    if (own.length) {
      files[`word/_rels/${name}.rels`] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${own
        .map((rel) => `<Relationship Id="${rel.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${rel.type}" Target="${rel.target}"/>`)
        .join('')}</Relationships>`
    }
    types.push(`<Override PartName="/word/${name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`)
    rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="${name}"/>`)
  }
  for (const { id, name, xml } of footers) {
    files[`word/${name}`] = xml
    types.push(`<Override PartName="/word/${name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>`)
    rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="${name}"/>`)
  }
  for (const { id, name, xml } of charts) {
    files[`word/charts/${name}`] = xml
    types.push(`<Override PartName="/word/charts/${name}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`)
    rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/${name}"/>`)
  }
  // A SmartArt diagram's parts: data, layout, style, colours, and the drawing Word keeps of it.
  for (const { part, id, type, contentType, xml } of diagrams) {
    files[`word/diagrams/${part}`] = xml
    types.push(`<Override PartName="/word/diagrams/${part}" ContentType="${contentType}"/>`)
    rels.push(`<Relationship Id="${id}" Type="${type}" Target="diagrams/${part}"/>`)
  }
  for (const { id, url } of links) {
    rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(url)}" TargetMode="External"/>`)
  }
  files['[Content_Types].xml'] = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types.join('')}</Types>`
  files['_rels/.rels'] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`
  files['word/_rels/document.xml.rels'] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`
  files['word/document.xml'] = `${XML}<w:document ${NS}>${background ? `<w:background w:color="${background}"/>` : ''}<w:body>${body}${final}</w:body></w:document>`
  const entries = Object.fromEntries(
    Object.entries(files).map(([name, content]) => [
      name,
      [typeof content === 'string' ? strToU8(content) : new Uint8Array(content), { mtime: new Date('2026-01-01T00:00:00Z') }],
    ]),
  )
  return zipSync(entries, { level: 6 })
}

// ---------------------------------------------------------------------------------------------
// The fixtures. Each test names what it expects from the text written here.
// ---------------------------------------------------------------------------------------------

const RED = png(60, 40, [200, 40, 40])
const BLUE = png(80, 50, [40, 70, 200])
const GREEN_JPEG = JPEG

const table = (grid, rows, tblPr = '<w:tblStyle w:val="TableGrid"/>') =>
  `<w:tbl><w:tblPr>${tblPr}<w:tblW w:w="0" w:type="auto"/><w:tblLook w:val="04A0"/></w:tblPr><w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`
const tr = (cells, trPr = '') => `<w:tr>${trPr ? `<w:trPr>${trPr}</w:trPr>` : ''}${cells.join('')}</w:tr>`
const tc = (width, content, tcPr = '') =>
  `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${tcPr}</w:tcPr>${content || p()}</w:tc>`

// Thesis numbering, as an Indonesian thesis made in Word has it: BAB I, 1.1, 1.1.1, each level its
// own style tied to the list.
const THESIS_NUMBERING = `${XML}<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>${lvl(0, 'upperRoman', 'BAB %1', { style: 'Heading1', left: 0 })}<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:isLgl/><w:pStyle w:val="Heading2"/><w:lvlText w:val="%1.%2"/><w:lvlJc w:val="left"/></w:lvl><w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:isLgl/><w:pStyle w:val="Heading3"/><w:lvlText w:val="%1.%2.%3"/><w:lvlJc w:val="left"/></w:lvl></w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`
const bookmark = (name, content, id) => `<w:bookmarkStart w:id="${id}" w:name="${name}"/>${content}<w:bookmarkEnd w:id="${id}"/>`
const caption = (label, seq, title, ref, id) =>
  p(bookmark(ref, `${r(`${label} `)}${field('STYLEREF 1 \\s', String(seq[0]))}${r('.')}${field(`SEQ ${label} \\* ARABIC \\s 1`, String(seq[1]))}`, id) + r(`: ${title}`), ps('Caption'))
const m = (inner) => `<m:oMath>${inner}</m:oMath>`
const mr = (text) => `<m:r><m:t>${esc(text)}</m:t></m:r>`
const BAR_CHART = `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Hasil per tahun</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${[
  ['2025', [4, 7, 5], '4472C4'],
  ['2026', [6, 3, 8], 'ED7D31'],
]
  .map(
    ([name, values, colour], i) =>
      `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>Sheet1!$${'BC'[i]}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${name}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="${colour}"/></a:solidFill></c:spPr><c:cat><c:strRef><c:f>Sheet1!$A$2:$A$4</c:f><c:strCache><c:ptCount val="3"/>${['Alfa', 'Beta', 'Gama'].map((c, k) => `<c:pt idx="${k}"><c:v>${c}</c:v></c:pt>`).join('')}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>Sheet1!$${'BC'[i]}$2:$${'BC'[i]}$4</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="3"/>${values.map((v, k) => `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val></c:ser>`,
  )
  .join('')}<c:axId val="1001"/><c:axId val="1002"/></c:barChart><c:catAx><c:axId val="1001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="1002"/></c:catAx><c:valAx><c:axId val="1002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:crossAx val="1001"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/></c:legend><c:plotVisOnly val="1"/></c:chart></c:chartSpace>`
const chartRun = (rid, widthPx, heightPx, id) => {
  const cx = widthPx * EMU_PER_PX
  const cy = heightPx * EMU_PER_PX
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="Chart ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
}
const croppedPicture = (rid, widthPx, heightPx, id) =>
  inlinePicture(rid, widthPx, heightPx, id).replace('<a:stretch>', '<a:srcRect l="25000" t="0" r="25000" b="0"/><a:stretch>')
const vmlOval = (id) =>
  `<w:r><w:pict><v:oval id="VmlOval${id}" o:spid="_x0000_s${id + 300}" style="width:60pt;height:40pt" fillcolor="#70ad47" strokecolor="#2f5496"/></w:pict></w:r>`
const watermarkHeader = (text) =>
  `${XML}<w:hdr ${NS}><w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:pict><v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e"><v:path textpathok="t" o:connecttype="custom"/><v:textpath on="t" fitshape="t"/></v:shapetype><v:shape id="PowerPlusWaterMarkObject1" o:spid="_x0000_s2049" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:412pt;height:137pt;rotation:315;z-index:-251657216" fillcolor="silver" stroked="f"><v:fill opacity=".5"/><v:textpath style="font-family:&quot;Calibri&quot;;font-size:1pt" string="${text}"/></v:shape></w:pict></w:r></w:p></w:hdr>`
const pagesFooter = (template, align = 'center') => {
  const parts = template.split(/(\{number\}|\{total\})/).filter(Boolean)
  const runs = parts.map((part) => (part === '{number}' ? field('PAGE', '1') : part === '{total}' ? field('NUMPAGES', '3') : r(part))).join('')
  return `${XML}<w:ftr ${NS}>${p(runs, `${ps('Footer')}<w:jc w:val="${align}"/>`)}</w:ftr>`
}

// A SmartArt diagram, a process of three steps: its data model, a layout, a style and colours, and the
// drawing Word keeps of it (word/diagrams/drawing1.xml), which is what LibreOffice reads and draws.
const DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram'
const DSP = 'http://schemas.microsoft.com/office/drawing/2008/diagram'
const DML = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const SMART_STEPS = ['Rencana', 'Uji', 'Rilis']
const SMART = { box: 1371600, gap: 457200, height: 914400 }
SMART.width = SMART.box * SMART_STEPS.length + SMART.gap * (SMART_STEPS.length - 1)
const uuid = (group, n) => `{${String(group).repeat(8)}-0000-0000-0000-${String(n).padStart(12, '0')}}`
const smartArtParts = () => {
  const points = [
    `<dgm:pt modelId="${uuid(0, 0)}" type="doc"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="id-ID"/></a:p></dgm:t></dgm:pt>`,
    ...SMART_STEPS.map((text, i) => `<dgm:pt modelId="${uuid(0, i + 1)}"><dgm:prSet phldrT="[Text]"/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="id-ID"/><a:t>${text}</a:t></a:r></a:p></dgm:t></dgm:pt>`),
  ]
  const links = SMART_STEPS.map((_, i) => `<dgm:cxn modelId="${uuid(1, i + 1)}" srcId="${uuid(0, 0)}" destId="${uuid(0, i + 1)}" srcOrd="${i}" destOrd="0"/>`)
  const data = `${XML}<dgm:dataModel xmlns:dgm="${DGM}" xmlns:a="${DML}" xmlns:r="${REL}"><dgm:ptLst>${points.join('')}</dgm:ptLst><dgm:cxnLst>${links.join('')}</dgm:cxnLst><dgm:bg/><dgm:whole/><dgm:extLst><a:ext uri="http://schemas.microsoft.com/office/drawing/2008/diagram"><dsp:dataModelExt xmlns:dsp="${DSP}" relId="rIdDgmDrawing" minVer="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:ext></dgm:extLst></dgm:dataModel>`
  const xfrm = (x, y, cx, cy) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`
  const step = (text, i) => {
    const x = i * (SMART.box + SMART.gap)
    return `<dsp:sp modelId="${uuid(2, i + 1)}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>${xfrm(x, 0, SMART.box, SMART.height)}<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></dsp:spPr><dsp:txBody><a:bodyPr spcFirstLastPara="0" vert="horz" wrap="square" lIns="68580" tIns="68580" rIns="68580" bIns="68580" numCol="1" spcCol="1270" anchor="ctr" anchorCtr="0"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="id-ID" sz="1800" kern="1200"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>${text}</a:t></a:r></a:p></dsp:txBody><dsp:txXfrm>${xfrm(x, 0, SMART.box, SMART.height).replace('<a:xfrm>', '').replace('</a:xfrm>', '')}</dsp:txXfrm></dsp:sp>`
  }
  const arrow = (i) => {
    const x = i * (SMART.box + SMART.gap) + SMART.box + SMART.gap / 5
    return `<dsp:sp modelId="${uuid(3, i + 1)}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>${xfrm(x, SMART.height / 2 - 114300, (SMART.gap * 3) / 5, 228600)}<a:prstGeom prst="rightArrow"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="A5A5A5"/></a:solidFill><a:ln><a:noFill/></a:ln></dsp:spPr></dsp:sp>`
  }
  const shapes = SMART_STEPS.flatMap((text, i) => (i < SMART_STEPS.length - 1 ? [step(text, i), arrow(i)] : [step(text, i)]))
  const drawing = `${XML}<dsp:drawing xmlns:dgm="${DGM}" xmlns:dsp="${DSP}" xmlns:a="${DML}"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>${shapes.join('')}</dsp:spTree></dsp:drawing>`
  const layout = `${XML}<dgm:layoutDef xmlns:dgm="${DGM}" xmlns:a="${DML}" uniqueId="urn:microsoft.com/office/officeart/2005/8/layout/process1"><dgm:title val=""/><dgm:desc val=""/><dgm:catLst><dgm:cat type="process" pri="1000"/></dgm:catLst><dgm:layoutNode name="Name0"><dgm:alg type="lin"/><dgm:shape xmlns:r="${REL}" r:blip=""><dgm:adjLst/></dgm:shape><dgm:presOf/><dgm:forEach name="Name1" axis="ch" ptType="node"><dgm:layoutNode name="node"><dgm:alg type="tx"/><dgm:shape xmlns:r="${REL}" type="roundRect" r:blip=""><dgm:adjLst/></dgm:shape><dgm:presOf axis="desOrSelf" ptType="node"/></dgm:layoutNode></dgm:forEach></dgm:layoutNode></dgm:layoutDef>`
  const style = `${XML}<dgm:styleDef xmlns:dgm="${DGM}" xmlns:a="${DML}" uniqueId="urn:microsoft.com/office/officeart/2005/8/quickstyle/simple1"><dgm:title val=""/><dgm:desc val=""/><dgm:catLst><dgm:cat type="simple" pri="10100"/></dgm:catLst><dgm:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></dgm:scene3d><dgm:styleLbl name="node1"><dgm:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></dgm:scene3d><dgm:sp3d/><dgm:txPr/><dgm:style><a:lnRef idx="2"><a:scrgbClr r="0" g="0" b="0"/></a:lnRef><a:fillRef idx="1"><a:scrgbClr r="0" g="0" b="0"/></a:fillRef><a:effectRef idx="0"><a:scrgbClr r="0" g="0" b="0"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></dgm:style></dgm:styleLbl></dgm:styleDef>`
  const colours = `${XML}<dgm:colorsDef xmlns:dgm="${DGM}" xmlns:a="${DML}" uniqueId="urn:microsoft.com/office/officeart/2005/8/colors/accent1_2"><dgm:title val=""/><dgm:desc val=""/><dgm:catLst><dgm:cat type="accent1" pri="11200"/></dgm:catLst><dgm:styleLbl name="node1"><dgm:fillClrLst meth="repeat"><a:schemeClr val="accent1"/></dgm:fillClrLst><dgm:linClrLst meth="repeat"><a:schemeClr val="lt1"/></dgm:linClrLst><dgm:effectClrLst/><dgm:txLinClrLst/><dgm:txFillClrLst meth="repeat"><a:schemeClr val="lt1"/></dgm:txFillClrLst><dgm:txEffectClrLst/></dgm:styleLbl></dgm:colorsDef>`
  const OOXML = 'application/vnd.openxmlformats-officedocument.drawingml'
  return [
    { part: 'data1.xml', id: 'rIdDgmData', type: `${REL}/diagramData`, contentType: `${OOXML}.diagramData+xml`, xml: data },
    { part: 'layout1.xml', id: 'rIdDgmLayout', type: `${REL}/diagramLayout`, contentType: `${OOXML}.diagramLayout+xml`, xml: layout },
    { part: 'quickStyle1.xml', id: 'rIdDgmStyle', type: `${REL}/diagramQuickStyle`, contentType: `${OOXML}.diagramStyle+xml`, xml: style },
    { part: 'colors1.xml', id: 'rIdDgmColors', type: `${REL}/diagramColors`, contentType: `${OOXML}.diagramColors+xml`, xml: colours },
    { part: 'drawing1.xml', id: 'rIdDgmDrawing', type: 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing', contentType: 'application/vnd.ms-office.drawingml.diagramDrawing+xml', xml: drawing },
  ]
}
const smartArtRun = (id) =>
  `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${SMART.width}" cy="${SMART.height}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="Diagram ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="${DGM}"><dgm:relIds xmlns:dgm="${DGM}" r:dm="rIdDgmData" r:lo="rIdDgmLayout" r:qs="rIdDgmStyle" r:cs="rIdDgmColors"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`

const KOP_LINE = '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>'

const FIXTURES = {
  headings: () =>
    docx({
      title: 'Headings fixture',
      numberedHeadings: true,
      body: [
        p(r('A Study of Headings'), ps('Title')),
        p(r('Introduction'), ps('Heading1')),
        p(r('Text under the first chapter.')),
        p(r('Background'), ps('Heading2')),
        p(r('Text under a section.')),
        p(r('Details'), ps('Heading3')),
        p(r('A Fine Point'), ps('Heading4')),
        p(r('Method'), ps('Heading1')),
        p(r('Approach'), ps('Heading2')),
      ].join(''),
    }),

  paragraphs: () =>
    docx({
      title: 'Paragraphs fixture',
      body: [
        p(r('A body paragraph that follows the Normal style: justified, one and a half lines, first line indented.')),
        p(r('A centred paragraph.'), '<w:jc w:val="center"/>'),
        p(r('A right-aligned paragraph.'), '<w:jc w:val="right"/>'),
        p(r('A single-spaced paragraph with twelve points before it.'), '<w:spacing w:before="240" w:after="0" w:line="240" w:lineRule="auto"/>'),
        p(r('A paragraph with no first-line indent.'), '<w:ind w:firstLine="0"/>'),
        p(r('A paragraph indented from the left.'), '<w:ind w:left="1440" w:firstLine="0"/>'),
        p(`${r('Visible text. ')}${r('Hidden text.', '<w:vanish/>')}${r('More visible text.')}`),
        p(r('A quotation in its own style.'), ps('Quote')),
        p(),
        p(r('The paragraph after an empty one.')),
      ].join(''),
    }),

  'text-styles': () =>
    docx({
      title: 'Text styles fixture',
      links: [{ id: 'rIdLink1', url: 'https://example.com/page' }],
      body: [
        p(
          [
            r('Plain, '),
            r('bold', '<w:b/>'),
            r(', '),
            r('italic', '<w:i/>'),
            r(', '),
            r('underlined', '<w:u w:val="single"/>'),
            r(', '),
            r('struck', '<w:strike/>'),
            r(', E=mc'),
            r('2', '<w:vertAlign w:val="superscript"/>'),
            r(', H'),
            r('2', '<w:vertAlign w:val="subscript"/>'),
            r('O.'),
          ].join(''),
        ),
        p([r('Raised: x'), r('2', '<w:position w:val="6"/>'), r(', lowered: CO'), r('2', '<w:position w:val="-4"/>'), r('.')].join('')),
        p(r('Markup as text: a < b & c > d, <script>alert(1)</script>, <b>not bold</b>, "quoted", \'single\'.')),
        p(
          [
            r('Arial text', '<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>'),
            r(', '),
            r('sixteen points', '<w:sz w:val="32"/>'),
            r(', '),
            r('red text', '<w:color w:val="FF0000"/>'),
            r(', '),
            r('highlighted', '<w:highlight w:val="yellow"/>'),
            r(', '),
            r('spaced', '<w:spacing w:val="40"/>'),
            r(', '),
            r('small capitals', '<w:smallCaps/>'),
            r(', '),
            r('all caps', '<w:caps/>'),
            r('.'),
          ].join(''),
        ),
        p(
          [
            r('A link to '),
            `<w:hyperlink r:id="rIdLink1">${r('the example page', '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`,
            r(' and '),
            `<w:hyperlink w:anchor="_Toc1">${r('a place in this document', '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`,
            r('.'),
          ].join(''),
        ),
      ].join(''),
    }),

  lists: () =>
    docx({
      title: 'Lists fixture',
      body: [
        p(r('Bullets:')),
        p(r('Bullet one'), `${ps('ListParagraph')}${numPr(2, 0)}`),
        p(r('Bullet two'), `${ps('ListParagraph')}${numPr(2, 0)}`),
        p(r('Nested circle'), `${ps('ListParagraph')}${numPr(2, 1)}`),
        p(r('Nested square'), `${ps('ListParagraph')}${numPr(2, 2)}`),
        p(r('Bullet three'), `${ps('ListParagraph')}${numPr(2, 0)}`),
        p(r('Numbers:')),
        p(r('Number one'), `${ps('ListParagraph')}${numPr(3, 0)}`),
        p(r('Letter a'), `${ps('ListParagraph')}${numPr(3, 1)}`),
        p(r('Roman i'), `${ps('ListParagraph')}${numPr(3, 2)}`),
        p(r('Number two'), `${ps('ListParagraph')}${numPr(3, 0)}`),
        p(r('A paragraph between.')),
        p(r('Number three, continued'), `${ps('ListParagraph')}${numPr(3, 0)}`),
        p(r('Letters:')),
        p(r('Letter item'), `${ps('ListParagraph')}${numPr(4, 0)}`),
        p(r('Roman numerals:')),
        p(r('Roman item one'), `${ps('ListParagraph')}${numPr(5, 0)}`),
        p(r('Roman item two'), `${ps('ListParagraph')}${numPr(5, 0)}`),
        p(r('Starting at five:')),
        p(r('Item five'), `${ps('ListParagraph')}${numPr(6, 0)}`),
        p(r('Item six'), `${ps('ListParagraph')}${numPr(7, 0)}`),
        p(r('Counted again from one'), `${ps('ListParagraph')}${numPr(8, 0)}`),
      ].join(''),
    }),

  tables: () =>
    docx({
      title: 'Tables fixture',
      media: [{ id: 'rIdImg1', name: 'image1.png', bytes: RED }],
      body: [
        p(r('A table with a header row, a merged row and a merged column:')),
        table(
          [1500, 3000, 4500],
          [
            tr(
              [
                tc(1500, p(r('Name'), '<w:ind w:firstLine="0"/>'), '<w:shd w:val="clear" w:color="auto" w:fill="D9E2F3"/>'),
                tc(3000, p(r('Value'), '<w:ind w:firstLine="0"/>'), '<w:shd w:val="clear" w:color="auto" w:fill="D9E2F3"/>'),
                tc(4500, p(r('Note'), '<w:ind w:firstLine="0"/>'), '<w:shd w:val="clear" w:color="auto" w:fill="D9E2F3"/>'),
              ],
              '<w:tblHeader/>',
            ),
            tr([
              tc(1500, p(r('Alpha'))),
              tc(3000, p(r('One'))),
              tc(4500, p(r('Spans two rows')), '<w:vMerge w:val="restart"/>'),
            ]),
            tr([tc(1500, p(r('Beta'))), tc(3000, p(r('Two'))), tc(4500, p(), '<w:vMerge/>')]),
            tr([tc(4500, p(r('Spans two columns')), '<w:gridSpan w:val="2"/>'), tc(4500, p(r('Last')))]),
            tr([
              tc(1500, `${p(r('Listed one'), `${ps('ListParagraph')}${numPr(2, 0)}`)}${p(r('Listed two'), `${ps('ListParagraph')}${numPr(2, 0)}`)}`),
              tc(3000, p(inlinePicture('rIdImg1', 60, 40, 1), '<w:jc w:val="center"/>')),
              tc(4500, p(r('A red border'), ''), '<w:tcBorders><w:bottom w:val="double" w:sz="12" w:space="0" w:color="FF0000"/></w:tcBorders>'),
            ]),
          ],
        ),
        p(r('A table without borders:')),
        table([4500, 4500], [tr([tc(4500, p(r('Left cell'))), tc(4500, p(r('Right cell')))])], ''),
        p(),
      ].join(''),
    }),

  pictures: (emf) =>
    docx({
      title: 'Pictures fixture',
      media: [
        { id: 'rIdImg1', name: 'image1.png', bytes: RED },
        { id: 'rIdImg2', name: 'image2.jpeg', bytes: GREEN_JPEG },
        { id: 'rIdImg3', name: 'image3.png', bytes: BLUE },
        { id: 'rIdImg4', name: 'image4.emf', bytes: emf },
      ],
      body: [
        p(r('A centred picture follows.')),
        p(inlinePicture('rIdImg1', 120, 80, 1), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        p(`${anchoredPicture('rIdImg2', 96, 64, 2)}${r('A paragraph with a floating picture anchored to it.')}`),
        p(`${r('Text before ')}${inlinePicture('rIdImg3', 80, 50, 3)}${r(' text after.')}`),
        p(inlinePicture('rIdImg4', 120, 80, 4), '<w:jc w:val="right"/><w:ind w:firstLine="0"/>'),
        p(r('The end.')),
      ].join(''),
    }),

  footnotes: () =>
    docx({
      title: 'Footnotes fixture',
      footnotes: [
        ['1', r('The first note.')],
        ['2', `${r('A note with ')}${r('bold', '<w:b/>')}${r(' text.')}`],
        ['3', r('The third note.')],
      ],
      endnotes: [['1', r('An endnote.')]],
      body: [
        p(`${r('A sentence with a note.')}${footnoteRef(1)}${r(' Another one.')}${footnoteRef(2)}`),
        p(`${r('A third note here.')}${footnoteRef(3)}`),
        p(`${r('And an endnote.')}${endnoteRef(1)}`),
      ].join(''),
    }),

  captions: () =>
    docx({
      title: 'Captions fixture',
      media: [{ id: 'rIdImg1', name: 'image1.png', bytes: RED }],
      body: [
        p(inlinePicture('rIdImg1', 120, 80, 1), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        p(`${r('Figure ')}${field('SEQ Figure \\* ARABIC', '1')}${r(': A red square')}`, ps('Caption')),
        p(r('Text between.')),
        p(`${r('Table ')}${field('SEQ Table \\* ARABIC', '1')}${r(': Numbers')}`, ps('Caption')),
        table([4500, 4500], [tr([tc(4500, p(r('1'))), tc(4500, p(r('2')))])]),
        p(r('Text after the first table.')),
        table([4500, 4500], [tr([tc(4500, p(r('3'))), tc(4500, p(r('4')))])]),
        p(r('Measurements, below their table'), ps('Caption')),
        p(),
      ].join(''),
    }),

  'breaks-and-sections': () =>
    docx({
      title: 'Breaks and sections fixture',
      body: [
        p(r('Page one.')),
        p(pageBreakRun),
        p(r('Page two, after a page break.')),
        p(`${r('Before a break inside a paragraph.')}${pageBreakRun}${r('After it, on page four.')}`),
        p(r('A paragraph that starts its own page.'), '<w:pageBreakBefore/>'),
        p(r('The last paragraph of the portrait section.'), sectPr()),
        p(r('A landscape section with other margins and roman page numbers.')),
        p(r('Its last paragraph.'), sectPr({ w: 16838, h: 11906, orient: 'landscape', top: 1134, right: 1134, bottom: 1134, left: 1134, pgNumFmt: 'lowerRoman', pgNumStart: 1 })),
        p(r('A continuous section in two columns.')),
      ].join(''),
      final: sectPr({ type: 'continuous', cols: 2, w: 16838, h: 11906, orient: 'landscape', top: 1134, right: 1134, bottom: 1134, left: 1134 }),
    }),

  'page-setup': () =>
    docx({
      title: 'Page setup fixture',
      footers: [{ id: 'rIdFooter1', name: 'footer1.xml', xml: pageNumberFooter('center') }],
      headers: [{ id: 'rIdHeader1', name: 'header1.xml', xml: textHeader('Draft') }],
      body: p(r('A Letter page with one-inch margins, a page number centred in the footer and a header.')),
      final: sectPr({ w: 12240, h: 15840, top: 1440, right: 1440, bottom: 1440, left: 1440, footer: 'rIdFooter1', header: 'rIdHeader1' }),
    }),

  dropped: () =>
    docx({
      title: 'Dropped fixture',
      comments: [['0', 'A reviewer comment.']],
      body: [
        p(`${r('A text box is anchored here.')}${textBox(1, 'Text in a box')}`),
        p(`${r('A shape is anchored here.')}${shape(2)}`),
        p(`<w:commentRangeStart w:id="0"/>${r('Commented text.')}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>`),
        p(
          `${r('Kept ')}<w:ins w:id="10" w:author="Reviewer" w:date="2026-01-01T00:00:00Z">${r('inserted ')}</w:ins><w:del w:id="11" w:author="Reviewer" w:date="2026-01-01T00:00:00Z"><w:r><w:delText xml:space="preserve">deleted </w:delText></w:r></w:del>${r('text.')}`,
        ),
        p(`${r('An equation: ')}<m:oMath><m:r><m:t>x+y=z</m:t></m:r></m:oMath>${r('.')}`),
      ].join(''),
    }),

  'dropped-more': () =>
    docx({
      title: 'Dropped more fixture',
      footnotes: [['1', r('A note with a mark of its own.')]],
      body: [
        p(r('A paragraph with a border.'), '<w:pBdr><w:top w:val="single" w:sz="4" w:space="1" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="1" w:color="auto"/></w:pBdr>'),
        p(`${r('Name')}<w:r><w:tab/></w:r>${r('Value')}`, '<w:tabs><w:tab w:val="right" w:pos="9000"/></w:tabs><w:ind w:firstLine="0"/>'),
        p(`${r('Double underline', '<w:u w:val="double"/>')}${r(' and ')}${r('shadowed text', '<w:shadow/>')}${r('.')}`),
        p(r('A seventh-level heading'), ps('Heading7')),
        p(r('Drop capital'), '<w:framePr w:dropCap="drop" w:lines="3" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/>'),
        p(`${r('A note with its own mark')}<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:customMarkFollows="1" w:id="1"/><w:t>*</w:t></w:r>${r('.')}`),
        p(`${r('See ')}${field('REF _Ref1 \\h', 'the table')}${r(' for more.')}`),
        table(
          [3000, 3000],
          [tr([tc(3000, p(r('Centred table')), '<w:vAlign w:val="center"/>'), tc(3000, p(r('Cell')))])],
          '<w:tblStyle w:val="TableGrid"/><w:jc w:val="center"/>',
        ),
        p(),
      ].join(''),
      final: sectPr().replace('<w:cols ', '<w:pgBorders w:offsetFrom="page"><w:top w:val="single" w:sz="4" w:space="24" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="24" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="24" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="24" w:color="auto"/></w:pgBorders><w:cols '),
    }),

  numbering: () =>
    docx({
      title: 'Numbering fixture',
      numberedHeadings: true,
      numbering: THESIS_NUMBERING,
      links: [],
      body: [
        p(r('KATA PENGANTAR'), `${ps('Heading1')}${numPr(0, 0)}`),
        p(r('A chapter heading the source leaves unnumbered.')),
        p(bookmark('_RefChapter1', r('PENDAHULUAN'), 1), ps('Heading1')),
        p(r('Latar Belakang'), ps('Heading2')),
        p(r('Rumusan'), ps('Heading3')),
        p(inlinePicture('rIdImg1', 60, 40, 1), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        caption('Gambar', [1, 1], 'Diagram pertama', '_RefFig11', 2),
        p(inlinePicture('rIdImg1', 60, 40, 2), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        caption('Gambar', [1, 2], 'Diagram kedua', '_RefFig12', 3),
        p(`${r('Seperti pada ')}${field('REF _RefFig12 \\h', 'Gambar 1.2')}${r(' dan ')}<w:hyperlink w:anchor="_RefChapter1">${r('PENDAHULUAN')}</w:hyperlink>${r('.')}`),
        p(r('TINJAUAN PUSTAKA'), ps('Heading1')),
        p(r('Dasar Teori'), ps('Heading2')),
        p(r('Teori Kedua'), ps('Heading2')),
        p(inlinePicture('rIdImg1', 60, 40, 3), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        caption('Gambar', [2, 1], 'Diagram bab dua', '_RefFig21', 4),
        caption('Tabel', [2, 1], 'Data bab dua', '_RefTab21', 5),
        table([4500, 4500], [tr([tc(4500, p(r('x'))), tc(4500, p(r('y')))])]),
        p(`${r('Lihat ')}${field('REF _RefTab21 \\h', 'Tabel 2.1')}${r('.')}`),
      ].join(''),
      media: [{ id: 'rIdImg1', name: 'image1.png', bytes: RED }],
    }),

  equations: () =>
    docx({
      title: 'Equations fixture',
      body: [
        p(`${r('Inline: ')}${m(`${mr('E=m')}<m:sSup><m:e>${mr('c')}</m:e><m:sup>${mr('2')}</m:sup></m:sSup>`)}${r(' in a sentence.')}`),
        p(`<m:oMathPara>${m(`<m:f><m:num>${mr('a+b')}</m:num><m:den>${mr('2')}</m:den></m:f>${mr('=')}<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${mr('x')}</m:e></m:rad>`)}</m:oMathPara>`),
        p(`<m:oMathPara>${m(`<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${mr('i=1')}</m:sub><m:sup>${mr('n')}</m:sup><m:e><m:sSub><m:e>${mr('x')}</m:e><m:sub>${mr('i')}</m:sub></m:sSub></m:e></m:nary>`)}</m:oMathPara>`),
        p(`${r('Greek and functions: ')}${m(`<m:func><m:fName>${mr('sin')}</m:fName><m:e>${mr('θ')}</m:e></m:func>${mr('+')}<m:acc><m:accPr><m:chr m:val="̂"/></m:accPr><m:e>${mr('y')}</m:e></m:acc>${mr('≤α')}`)}${r('.')}`),
        p(`<m:oMathPara>${m(`<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e><m:m><m:mr><m:e>${mr('1')}</m:e><m:e>${mr('0')}</m:e></m:mr><m:mr><m:e>${mr('0')}</m:e><m:e>${mr('1')}</m:e></m:mr></m:m></m:e></m:d>`)}</m:oMathPara>`),
      ].join(''),
    }),

  'headers-footers': () =>
    docx({
      title: 'Headers and footers fixture',
      footers: [
        { id: 'rIdFooter1', name: 'footer1.xml', xml: pagesFooter('Halaman {number} dari {total}', 'center') },
        { id: 'rIdFooter2', name: 'footer2.xml', xml: `${XML}<w:ftr ${NS}>${p('', ps('Footer'))}</w:ftr>` },
        { id: 'rIdFooter3', name: 'footer3.xml', xml: pagesFooter('{number}', 'right') },
      ],
      headers: [{ id: 'rIdHeader1', name: 'header1.xml', xml: textHeader('Laporan Penelitian') }],
      body: [
        p(r('Title page, which shows no page number.')),
        p(pageBreakRun),
        p(r('Page two of the first section.')),
        p(r('The first section ends here.'), sectPr({ footer: 'rIdFooter1', header: 'rIdHeader1' }).replace('<w:footerReference', '<w:footerReference w:type="first" r:id="rIdFooter2"/><w:footerReference').replace('<w:pgSz', '<w:titlePg/><w:pgSz')),
        p(r('A second section numbered in roman numerals, on the right.')),
      ].join(''),
      final: sectPr({ footer: 'rIdFooter3', pgNumFmt: 'lowerRoman', pgNumStart: 1 }),
    }),

  drawings: () =>
    docx({
      title: 'Drawings fixture',
      media: [{ id: 'rIdImg1', name: 'image1.png', bytes: BLUE }],
      charts: [{ id: 'rIdChart1', name: 'chart1.xml', xml: BAR_CHART }],
      body: [
        p(`${r('A text box is anchored here.')}${textBox(1, 'Isi kotak teks')}`),
        p(`${r('A shape is anchored here.')}${shape(2)}`),
        p(chartRun('rIdChart1', 400, 240, 3), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        p(croppedPicture('rIdImg1', 80, 100, 4), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        p(`${r('A drawing in the old VML: ')}${vmlOval(5)}`),
        p(r('The end.')),
      ].join(''),
    }),

  // A display equation (m:oMathPara) in a paragraph that has words too: it stands on its own line.
  'equation-display': () =>
    docx({
      title: 'Display equation fixture',
      body: [
        p(`${r('Words before a display equation,')}<m:oMathPara><m:oMath>${mr('a+b=c')}</m:oMath></m:oMathPara>${r('and words after it.')}`),
        p(r('The end.')),
      ].join(''),
    }),

  // A kop header: a table whose cells have 1 cm of padding above and below one single-spaced line. Its
  // text fits the room under it with plenty to spare; the padding does not, and pushes the text down.
  'band-table-padding': () =>
    docx({
      title: 'Header table padding fixture',
      headers: [
        {
          id: 'rIdHeader1',
          name: 'header1.xml',
          xml: `${XML}<w:hdr ${NS}><w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblCellMar><w:top w:w="567" w:type="dxa"/><w:bottom w:w="567" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="9000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="pct"/></w:tcPr>${p(r('Kop surat universitas'), `${ps('Header')}${KOP_LINE}`)}</w:tc></w:tr></w:tbl>${p('', `${ps('Header')}${KOP_LINE}`)}</w:hdr>`,
        },
      ],
      body: [p(r('The text of a page under a kop header.')), p(r('The end.'))].join(''),
      final: sectPr({ top: 1701, header: 'rIdHeader1' }),
    }),

  // A title page whose own header is tall, and a usual header, a small table, that fits its margin.
  // The editor's margin is the usual pages': the first page's header must not push it.
  'band-first-page': () =>
    docx({
      title: 'First page header fixture',
      headers: [
        {
          id: 'rIdHeader1',
          name: 'header1.xml',
          xml: `${XML}<w:hdr ${NS}><w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid><w:gridCol w:w="9000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="pct"/></w:tcPr>${p(r('Running head'), `${ps('Header')}${KOP_LINE}`)}</w:tc></w:tr></w:tbl>${p('', `${ps('Header')}${KOP_LINE}`)}</w:hdr>`,
        },
        {
          id: 'rIdHeader2',
          name: 'header2.xml',
          xml: `${XML}<w:hdr ${NS}>${Array.from({ length: 8 }, (_, i) => p(r(`Title page header line ${i + 1}`), `${ps('Header')}${KOP_LINE}`)).join('')}</w:hdr>`,
        },
      ],
      body: [p(r('The first page, under its own tall header.')), p(r('The end.'))].join(''),
      final: sectPr({ header: 'rIdHeader1' }).replace(
        '<w:headerReference w:type="default" r:id="rIdHeader1"/>',
        '<w:headerReference w:type="default" r:id="rIdHeader1"/><w:headerReference w:type="first" r:id="rIdHeader2"/>',
      ).replace('<w:cols ', '<w:titlePg/><w:cols '),
    }),

  // A letterhead whose picture is anchored behind the text with nothing wrapped round it, as a page
  // background is: it takes no room, and the header's one line fits its margin.
  'band-picture-behind': () =>
    docx({
      title: 'Header picture behind the text fixture',
      media: [{ id: 'rIdImg1', name: 'image1.png', bytes: BLUE }],
      headers: [
        {
          id: 'rIdHeader1',
          name: 'header1.xml',
          rels: [{ id: 'rIdImg1', type: 'image', target: 'media/image1.png' }],
          xml: `${XML}<w:hdr ${NS}>${p(`${r('Kop surat')}<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${200 * EMU_PER_PX}" cy="${200 * EMU_PER_PX}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>${graphic('rIdImg1', 200 * EMU_PER_PX, 200 * EMU_PER_PX, 1, 'Background')}</wp:anchor></w:drawing></w:r>`, `${ps('Header')}${KOP_LINE}`)}</w:hdr>`,
        },
      ],
      body: [p(r('The text of a page under a letterhead background.')), p(r('The end.'))].join(''),
      final: sectPr({ header: 'rIdHeader1' }),
    }),

  // A thesis's cover: a title page with no header, and every other page under a kop header, a padded
  // table, that does not fit its room. The editor's margin is the usual pages': the kop header's.
  'band-first-page-empty': () =>
    docx({
      title: 'Empty cover header fixture',
      headers: [
        {
          id: 'rIdHeader1',
          name: 'header1.xml',
          xml: `${XML}<w:hdr ${NS}><w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblCellMar><w:top w:w="567" w:type="dxa"/><w:bottom w:w="567" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="9000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="pct"/></w:tcPr>${p(r('Kop surat universitas'), `${ps('Header')}${KOP_LINE}`)}</w:tc></w:tr></w:tbl>${p('', `${ps('Header')}${KOP_LINE}`)}</w:hdr>`,
        },
        { id: 'rIdHeader2', name: 'header2.xml', xml: `${XML}<w:hdr ${NS}>${p('', `${ps('Header')}${KOP_LINE}`)}</w:hdr>` },
      ],
      body: [p(r('The cover page, with no header.')), p(r('The end.'))].join(''),
      final: sectPr({ top: 1701, header: 'rIdHeader1' }).replace(
        '<w:headerReference w:type="default" r:id="rIdHeader1"/>',
        '<w:headerReference w:type="default" r:id="rIdHeader1"/><w:headerReference w:type="first" r:id="rIdHeader2"/>',
      ).replace('<w:cols ', '<w:titlePg/><w:cols '),
    }),

  'caption-under-table': () =>
    docx({
      title: 'Caption under a table fixture',
      body: [
        p(r('A table whose caption sits below it, in the generic Caption style, and no caption numbered.')),
        table([4500, 4500], [tr([tc(4500, p(r('5'))), tc(4500, p(r('6')))])]),
        p(r('Measured values'), ps('Caption')),
        p(r('The end.')),
      ].join(''),
    }),

  smartart: () =>
    docx({
      title: 'SmartArt fixture',
      diagrams: smartArtParts(),
      body: [
        p(r('A process drawn as SmartArt follows.')),
        p(smartArtRun(1), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        p(r('The end.')),
      ].join(''),
    }),

  columns: () =>
    docx({
      title: 'Columns fixture',
      body: [
        p(r('One column before the columns.'), sectPr({ type: null })),
        p(r('The first column, first paragraph.')),
        p(`${r('The first column ends here.')}<w:r><w:br w:type="column"/></w:r>${r('The second column starts here.')}`),
        p(r('The second column, last paragraph.'), sectPr({ type: 'continuous', cols: 2 })),
        p(r('One column again.')),
      ].join(''),
      final: sectPr({ type: 'continuous' }),
    }),

  // Two columns and no column break: ten lines, the first in 72 pt. By length they weigh the same;
  // by the height LibreOffice lays them out at, the large one fills most of a column on its own.
  'columns-balance': () =>
    docx({
      title: 'Columns balance fixture',
      body: [
        p(r('One column before the columns.'), sectPr({ type: null })),
        p(r('Judul', '<w:sz w:val="144"/>')),
        ...Array.from({ length: 8 }, (_, i) => p(r(`Baris ${i + 1}`))),
        p(r('Baris 9'), sectPr({ type: 'continuous', cols: 2 })),
        p(r('One column again.')),
      ].join(''),
      final: sectPr({ type: 'continuous' }),
    }),

  'page-extras': () =>
    docx({
      title: 'Page extras fixture',
      background: 'FFF2CC',
      settings: '<w:displayBackgroundShape/>',
      headers: [{ id: 'rIdHeader1', name: 'header1.xml', xml: watermarkHeader('DRAFT') }],
      body: p(r('A page with a colour, line numbers, a watermark and a border.')),
      final: sectPr({ header: 'rIdHeader1' }).replace('<w:cols ', '<w:pgBorders w:offsetFrom="page"><w:top w:val="single" w:sz="8" w:space="24" w:color="auto"/><w:left w:val="single" w:sz="8" w:space="24" w:color="auto"/><w:bottom w:val="single" w:sz="8" w:space="24" w:color="auto"/><w:right w:val="single" w:sz="8" w:space="24" w:color="auto"/></w:pgBorders><w:lnNumType w:countBy="1" w:restart="continuous"/><w:cols '),
    }),

  everything: (emf) =>
    docx({
      title: 'Everything fixture',
      numberedHeadings: true,
      media: [
        { id: 'rIdImg1', name: 'image1.png', bytes: RED },
        { id: 'rIdImg2', name: 'image2.emf', bytes: emf },
      ],
      footers: [{ id: 'rIdFooter1', name: 'footer1.xml', xml: pagesFooter('Halaman {number} dari {total}', 'center') }],
      charts: [{ id: 'rIdChart1', name: 'chart1.xml', xml: BAR_CHART }],
      footnotes: [['1', r('A footnote in the everything fixture.')]],
      body: [
        p(r('Everything At Once'), ps('Title')),
        `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>${p(r('Contents'), ps('TOCHeading'))}${p(`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r('1 Introduction')}<w:r><w:tab/></w:r>${r('1')}`, ps('TOC1'))}${p(`${r('2 Results')}<w:r><w:tab/></w:r>${r('2')}`, ps('TOC1'))}${p('<w:r><w:fldChar w:fldCharType="end"/></w:r>')}</w:sdtContent></w:sdt>`,
        p(r('Introduction'), ps('Heading1')),
        p(`${r('This paragraph has ')}${r('bold', '<w:b/>')}${r(' and ')}${r('italic', '<w:i/>')}${r(' words and a note.')}${footnoteRef(1)}`),
        p(`${r('A small picture ')}${inlinePicture('rIdImg1', 24, 16, 3)}${r(' sits inside this sentence.')}`),
        p(r('A quotation, italic and grey by its style.'), ps('Quote')),
        p(`${r('An equation in a sentence: ')}${m(`${mr('E=m')}<m:sSup><m:e>${mr('c')}</m:e><m:sup>${mr('2')}</m:sup></m:sSup>`)}${r('.')}`),
        p(`<m:oMathPara>${m(`<m:f><m:num>${mr('a+b')}</m:num><m:den>${mr('2')}</m:den></m:f>`)}</m:oMathPara>`),
        p(`${r('A text box is anchored here.')}${textBox(7, 'Isi kotak teks')}`),
        p(r('Scope'), ps('Heading2')),
        p(r('First point'), `${ps('ListParagraph')}${numPr(3, 0)}`),
        p(r('Second point'), `${ps('ListParagraph')}${numPr(3, 0)}`),
        p(r('A sub point'), `${ps('ListParagraph')}${numPr(3, 1)}`),
        p(r('A bullet'), `${ps('ListParagraph')}${numPr(2, 0)}`),
        p(`${r('Table ')}${field('SEQ Table \\* ARABIC', '1')}${r(': Measurements')}`, ps('Caption')),
        table(
          [3000, 3000, 3000],
          [
            tr([tc(3000, p(r('Item'))), tc(3000, p(r('Size'))), tc(3000, p(r('Weight')))], '<w:tblHeader/>'),
            tr([tc(6000, p(r('Merged across two')), '<w:gridSpan w:val="2"/>'), tc(3000, p(r('Ten')), '<w:vMerge w:val="restart"/>')]),
            tr([tc(3000, p(r('Small'))), tc(3000, p(r('Big'))), tc(3000, p(), '<w:vMerge/>')]),
          ],
        ),
        p(inlinePicture('rIdImg1', 120, 80, 1), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        p(bookmark('_RefFigure1', `${r('Figure ')}${field('SEQ Figure \\* ARABIC', '1')}`, 9) + r(': A red square'), ps('Caption')),
        p(`${r('As ')}${field('REF _RefFigure1 \\h', 'Figure 1')}${r(' shows.')}`),
        p(chartRun('rIdChart1', 360, 220, 8), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        p(inlinePicture('rIdImg2', 120, 80, 2), '<w:jc w:val="center"/><w:ind w:firstLine="0"/>'),
        p(`${r('Figure ')}${field('SEQ Figure \\* ARABIC', '2')}${r(': A drawing')}`, ps('Caption')),
        p(pageBreakRun),
        p(r('Results'), ps('Heading1')),
        p(r('The portrait section ends here.'), sectPr({ footer: 'rIdFooter1' })),
        p(r('Appendix in landscape'), ps('Heading1')),
        p(r('A landscape page.')),
      ].join(''),
      final: sectPr({ w: 16838, h: 11906, orient: 'landscape', top: 1134, right: 1134, bottom: 1134, left: 1134, footer: 'rIdFooter1' }),
    }),
}

// A page as LibreOffice makes one of its own, written by hand: header and footer spacing that comes
// on top of their height (no style:dynamic-spacing), as a .docx never makes it.
const ODF = {
  office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  fo: 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0',
  dc: 'http://purl.org/dc/elements/1.1/',
  meta: 'urn:oasis:names:tc:opendocument:xmlns:meta:1.0',
}
const odfRoot = (tag) =>
  `${XML}<office:${tag} ${Object.entries(ODF).map(([k, v]) => `xmlns:${k}="${v}"`).join(' ')} office:version="1.3">`
const nativePage = () =>
  zipSync(
    {
      mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0, mtime: new Date('2026-01-01T00:00:00Z') }],
      'META-INF/manifest.xml': [strToU8(`${XML}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>`), { mtime: new Date('2026-01-01T00:00:00Z') }],
      'meta.xml': [strToU8(`${odfRoot('document-meta')}<office:meta><dc:title>Native page fixture</dc:title></office:meta></office:document-meta>`), { mtime: new Date('2026-01-01T00:00:00Z') }],
      'styles.xml': [strToU8(`${odfRoot('document-styles')}<office:styles><style:default-style style:family="paragraph"><style:text-properties fo:font-size="12pt"/></style:default-style><style:style style:name="Standard" style:family="paragraph"/><style:style style:name="Footer" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center"/></style:style><style:style style:name="Heading_20_1" style:display-name="Heading 1" style:family="paragraph" style:parent-style-name="Standard" style:default-outline-level="1"><style:text-properties fo:font-size="16pt" fo:font-weight="bold"/></style:style></office:styles><office:automatic-styles><style:page-layout style:name="PL"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" style:print-orientation="portrait" fo:margin-top="2cm" fo:margin-bottom="3cm" fo:margin-left="2.5cm" fo:margin-right="2.5cm"/><style:header-style><style:header-footer-properties fo:min-height="0.5cm" fo:margin-bottom="0.3cm"/></style:header-style><style:footer-style><style:header-footer-properties fo:min-height="0.5cm" fo:margin-top="0.3cm"/></style:footer-style></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Standard" style:page-layout-name="PL"><style:header><text:p text:style-name="Standard">A header line</text:p></style:header><style:footer><text:p text:style-name="Footer"><text:page-number text:select-page="current">1</text:page-number></text:p></style:footer></style:master-page></office:master-styles></office:document-styles>`), { mtime: new Date('2026-01-01T00:00:00Z') }],
      'content.xml': [strToU8(`${odfRoot('document-content')}<office:body><office:text><text:h text:style-name="Heading_20_1" text:outline-level="1">A native page</text:h><text:p text:style-name="Standard">Its header and footer spacing comes on top of their height.</text:p></office:text></office:body></office:document-content>`), { mtime: new Date('2026-01-01T00:00:00Z') }],
    },
    { level: 6 },
  )

// ---------------------------------------------------------------------------------------------

const main = () => {
  const emf = makeEmf()
  const written = []
  for (const [name, make] of Object.entries(FIXTURES)) {
    if (ONLY && !ONLY.includes(name)) continue
    const file = path.join(HERE, `${name}.docx`)
    fs.writeFileSync(file, make(emf))
    written.push(file)
  }
  soffice('odt', HERE, written)
  soffice('doc:MS Word 97', HERE, written)
  if (!ONLY || ONLY.includes('native-page')) {
    fs.writeFileSync(path.join(HERE, 'native-page.odt'), nativePage())
    console.log(`native-page.odt  ${fs.statSync(path.join(HERE, 'native-page.odt')).size} bytes`)
  }
  for (const file of written) {
    const base = file.replace(/\.docx$/, '')
    for (const ext of ['.docx', '.odt', '.doc']) {
      const size = fs.statSync(`${base}${ext}`).size
      console.log(`${path.basename(base)}${ext}  ${size} bytes`)
    }
  }
}

main()
