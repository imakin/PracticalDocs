/**
 * Imports a Word (.docx, .doc) or OpenDocument (.odt) file as a PracticalDocs document.
 *
 *   const result = await importDocument(bytes, { filename: 'thesis.docx' })
 *   // { format, title, html, pageSettings, profiles, assets, report, counts }
 *
 * Writes nothing: `write.mjs` saves the result through the storage server's own code. The design,
 * and what each source feature becomes, is in coord/import-design.md.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import { composeDocumentHtml } from '../../src/utils/profile-stylesheet.js'
import { XMLSerializer } from '@xmldom/xmldom'

import { contentTypeOf, readDocx, shareOut, weightOf } from './docx.mjs'
import { writeHtml } from './html.mjs'
import { LOSSES } from './model.mjs'
import { readOdt } from './odt.mjs'
import { measureDocxBlocks, measureDocxPages, measureOdtBlocks, measureOdtPages, renderDocxDrawings, renderOdtDrawings } from './render.mjs'
import { docToDocx, metafilesToPng } from './soffice.mjs'
import { sniffFormat } from './xml.mjs'

export class ImportError extends Error {}

const METAFILE = /\.(emf|wmf|tiff?)$/i

// Every run of a kind in the model, wherever it sits: paragraphs, cells, columns, notes, text boxes.
const runsOf = (model, kind) => {
  const out = []
  const visit = (runs) => {
    for (const run of runs) {
      if (run.kind === kind) out.push(run)
      if (run.runs) visit(run.runs)
    }
  }
  const walk = (blocks) => {
    for (const block of blocks) {
      if (block.kind === 'paragraph') visit(block.runs)
      else if (block.kind === 'table') {
        for (const row of block.rows) for (const cell of row.cells) walk(cell.blocks)
      } else if (block.kind === 'columns') {
        for (const column of block.columns) walk(column)
      }
    }
  }
  walk(model.blocks)
  for (const note of model.notes.values()) walk(note.blocks)
  return out
}
const pictureRuns = (model) => runsOf(model, 'image')

/**
 * Drawings the editor has no node for become pictures LibreOffice draws (render.mjs). Without
 * LibreOffice they are dropped, and the report says so.
 */
const renderDrawings = async (model, options) => {
  const jobs = runsOf(model, 'render')
  if (!jobs.length) return
  jobs.forEach((job, i) => {
    job.id = `drawing${i + 1}`
  })
  const rendered =
    model.package.format === 'odt'
      ? await renderOdtDrawings(model.package.parts, jobs, options)
      : await renderDocxDrawings(model.package.parts, jobs, options)
  const taken = new Set(model.assets.map((asset) => asset.name.toLowerCase()))
  for (const job of jobs) {
    const png = rendered.get(job.id)
    if (!png) {
      model.report.add('drawingDropped', LOSSES.drawingDropped, null)
      job.kind = 'dropped'
      continue
    }
    let name = `${job.id}.png`
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${job.id}-${n}.png`
    taken.add(name.toLowerCase())
    model.assets.push({ name, type: 'image/png', bytes: png })
    // Without a size of its own, the drawing is as large as LibreOffice drew it.
    const width = job.width || png.readUInt32BE(16)
    const height = job.height || png.readUInt32BE(20)
    Object.assign(job, { kind: 'image', asset: name, width, height })
  }
}

/**
 * A section in columns with too few column breaks has what follows the last shared out by estimated
 * length (inColumns, docx.mjs). Here it is shared out again by the heights LibreOffice lays each block
 * out at, in a column of its width: whole blocks only, as near an equal height per column as they
 * allow. A block LibreOffice did not measure counts at the measured blocks' height per unit of length.
 * When it measured none, the estimate stands, and the report says so.
 */
const balanceColumns = async (model, options) => {
  const pending = model.blocks.filter((block) => block.kind === 'columns' && block.balance)
  if (!pending.length) return
  const serializer = new XMLSerializer()
  const items = []
  pending.forEach((columns, c) => {
    columns.balance.blocks.forEach((block, b) => {
      if (block.sourceEl) items.push({ id: `${c}:${b}`, xml: serializer.serializeToString(block.sourceEl), widthPx: columns.width })
    })
  })
  const heights =
    model.package.format === 'odt'
      ? await measureOdtBlocks(model.package.parts, items, options)
      : await measureDocxBlocks(model.package.parts, items, options)
  pending.forEach((columns, c) => {
    const { blocks, start, open } = columns.balance
    const sizes = blocks.map((block, b) => heights.get(`${c}:${b}`))
    const known = blocks.map((block, b) => [weightOf(block), sizes[b]]).filter(([, height]) => height !== undefined)
    if (!known.length) {
      model.report.add('columnsEstimated', LOSSES.columnsEstimated, null)
      return
    }
    const perWeight = known.reduce((sum, [, height]) => sum + height, 0) / known.reduce((sum, [weight]) => sum + weight, 0)
    const shared = shareOut(blocks, open, blocks.map((block, b) => sizes[b] ?? weightOf(block) * perWeight))
    columns.columns.splice(start, open, ...shared)
    columns.balance.heights = blocks.map((block, b) => sizes[b] ?? null)
  })
}

/**
 * Headers and footers as LibreOffice lays them out.
 * - .odt: a band with only a least height grows with its text, and the page's text starts that much
 *   further in; with dynamic spacing the spacing shrinks as the text grows. A fixed height stands.
 *   The text is measured at the band's width, between marker lines.
 * - .docx: Word puts a band at its distance from the page's edge, and the text below the margin or
 *   below the band, whichever is further in. LibreOffice lays out the section's page with its header
 *   and footer and without them, and a margin moves by how much further in the text starts or ends
 *   with them, when that is more than 0.05 cm: a band that fits leaves the margin exactly as written.
 * Without LibreOffice the margins stand as the source writes them.
 */
const growBands = async (model, options) => {
  const bands = model.growingBands || []
  if (!bands.length) return
  if (model.package.format !== 'odt') {
    const items = []
    const seen = new Set()
    for (const band of bands) {
      if (seen.has(band.key)) continue
      seen.add(band.key)
      items.push({ id: band.key, sectXml: band.sectXml, heightCm: band.heightCm })
    }
    const pushes = await measureDocxPages(model.package.parts, items, options)
    for (const band of bands) {
      const push = pushes.get(band.key)
      if (!push) {
        // Not laid out: the margin goes as far in as the band reaches by estimate, and the report says so.
        model.report.add('bandsNotMeasured', LOSSES.bandsNotMeasured, band.where)
        for (const side of ['top', 'bottom']) {
          if ((band.estimate[side] ?? 0) > band.margin[side]) band.margin[side] = Math.round(band.estimate[side] * 100) / 100
        }
        continue
      }
      for (const side of ['top', 'bottom']) {
        if (push[side] > 0.05) band.margin[side] = Math.round((band.margin[side] + push[side]) * 100) / 100
      }
    }
    return
  }
  // A page style whose growing band holds a table, a picture or a frame: LibreOffice lays its page
  // out with its bands, and its margins are where the text starts and ends there.
  const laidOut = [...new Set(bands.filter((band) => band.complex).map((band) => band.master))]
  const pageOf = new Map(bands.map((band) => [band.master, band]))
  const pushes = await measureOdtPages(
    model.package.parts,
    laidOut.map((master) => ({ id: master, master, heightCm: pageOf.get(master).heightCm })),
    options,
  )
  const serializer = new XMLSerializer()
  const items = []
  const seen = new Set()
  for (const band of bands) {
    if (seen.has(band.key) || pushes.has(band.master)) continue
    seen.add(band.key)
    // A band split into left, centre and right regions is as tall as its tallest; counted whole here.
    const xml = [...band.el.childNodes]
      .filter((node) => node.nodeType === 1)
      .flatMap((node) => (/^region-/.test(node.localName) ? [...node.childNodes].filter((each) => each.nodeType === 1) : [node]))
      .map((node) => serializer.serializeToString(node))
      .join('')
    if (xml) items.push({ id: band.key, xml, widthPx: (band.widthCm / 2.54) * 96 })
  }
  const heights = await measureOdtBlocks(model.package.parts, items, options, { fromPage: true })
  const unmeasured = new Set()
  for (const band of bands) {
    const body = pushes.get(band.master)
    if (body) {
      band.margin[band.side] = Math.round(body[band.side] * 100) / 100
      continue
    }
    const px = heights.get(band.key)
    // Not measured: its text is estimated, and the report says so once for each page style.
    if (px === undefined && !unmeasured.has(band.where)) {
      unmeasured.add(band.where)
      model.report.add('bandsNotMeasured', LOSSES.bandsNotMeasured, band.where)
    }
    const text = px === undefined ? band.estimate : (px / 96) * 2.54
    const counted = band.dynamic ? band.least : band.least + band.spacing
    // Dynamic spacing shrinks as the text grows: the band is its least height or its text, the taller.
    const grown = band.dynamic ? Math.max(band.least, text) : Math.max(band.least, text) + band.spacing
    if (grown > counted) band.margin[band.side] = Math.round((band.margin[band.side] + grown - counted) * 100) / 100
  }
}

/**
 * EMF, WMF and TIFF are pictures a browser cannot draw. Each becomes a PNG of its own name, when
 * LibreOffice is there to draw it; otherwise it is kept, and the report says so.
 */
const convertPictures = async (model, options) => {
  const metafiles = model.assets.filter((asset) => METAFILE.test(asset.name))
  if (!metafiles.length) return
  const converted = await metafilesToPng(metafiles, options)
  const renamed = new Map()
  const taken = new Set(model.assets.map((asset) => asset.name.toLowerCase()))
  for (const asset of metafiles) {
    const png = converted.get(asset.name)
    if (!png) {
      model.report.add('metafileKept', LOSSES.metafileKept, asset.name)
      continue
    }
    let name = asset.name.replace(METAFILE, '.png')
    for (let i = 2; taken.has(name.toLowerCase()); i += 1) name = asset.name.replace(METAFILE, `-${i}.png`)
    taken.add(name.toLowerCase())
    renamed.set(asset.name, name)
    asset.name = name
    asset.type = contentTypeOf(name)
    asset.bytes = png
    model.report.add('metafile', LOSSES.metafile, name)
  }
  for (const run of pictureRuns(model)) {
    if (renamed.has(run.asset)) run.asset = renamed.get(run.asset)
  }
}

/**
 * @param {Uint8Array|Buffer|string} input  the file's bytes, or its path
 * @param {{ filename?: string, title?: string, soffice?: string }} options
 */
export const importDocument = async (input, options = {}) => {
  const bytes = typeof input === 'string' ? await fs.readFile(input) : Buffer.from(input)
  const filename = options.filename || (typeof input === 'string' ? path.basename(input) : 'document')
  const format = sniffFormat(bytes)
  if (!format) {
    throw new ImportError(`${filename} is not a Word (.docx, .doc) or OpenDocument (.odt) text document.`)
  }
  let model
  if (format === 'odt') model = readOdt(bytes)
  else if (format === 'docx') model = readDocx(bytes)
  else model = readDocx(await docToDocx(bytes, options))
  await convertPictures(model, options)
  await renderDrawings(model, options)
  await balanceColumns(model, options)
  await growBands(model, options)

  const { html, profiles, pageSettings, counts, numbers } = writeHtml(model)
  const title =
    (options.title || '').trim() || model.title || filename.replace(/\.[^.]*$/, '') || 'document'
  return {
    format,
    title,
    html: composeDocumentHtml(html, profiles),
    pageSettings,
    profiles,
    assets: model.assets.map(({ name, type, bytes: data }) => ({ name, type, bytes: Buffer.from(data) })),
    report: model.report.list(),
    counts,
    // Every heading and caption the editor numbers: the number it draws, and the source's.
    numbers,
  }
}
