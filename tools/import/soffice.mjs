/**
 * The one thing the importer cannot do in JavaScript: read the legacy binary .doc, and draw Word's
 * EMF and WMF pictures. LibreOffice does both, run headless.
 *
 * Every run gets a temporary folder of its own, removed afterwards, holding the input, the output and
 * a LibreOffice profile. The profile keeps the run apart from any LibreOffice the user has open, which
 * would otherwise take the job over, and keeps it out of the user's home folder.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import zlib from 'node:zlib'

export class MissingSofficeError extends Error {}

export const sofficeCommand = (explicit) => explicit || process.env.SOFFICE || 'soffice'

/**
 * Runs LibreOffice and waits for it, for no longer than `timeout`.
 *
 * `soffice` is a script that starts `oosplash`, which starts `soffice.bin` as its own child. Killing
 * the first alone left a hung `soffice.bin` running, holding the pipes the import waits on. So it runs
 * in a process group of its own, and a timeout kills the whole group.
 */
const run = (command, args, timeout) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    let output = ''
    let timedOut = false
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    const timer = setTimeout(() => {
      timedOut = true
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }, timeout)
    child.on('error', (error) => {
      clearTimeout(timer)
      if (error.code === 'ENOENT') {
        reject(new MissingSofficeError(`LibreOffice (${command}) is not installed or not on the PATH.`))
      } else reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (timedOut) reject(new Error(`LibreOffice did not finish within ${timeout / 1000} s and was stopped.`))
      else if (code === 0) resolve(output)
      else reject(new Error(`LibreOffice stopped with code ${code}: ${output.trim().slice(0, 400)}`))
    })
  })

/** Converts each input file, by name, into `target` (`docx`, `png`). Returns the output bytes by input name. */
export const convertWithSoffice = async (inputs, target, { soffice, timeout = 180000 } = {}) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'practicaldocs-import-'))
  try {
    const inDir = path.join(dir, 'in')
    const outDir = path.join(dir, 'out')
    await fs.mkdir(inDir)
    await fs.mkdir(outDir)
    const files = []
    for (const [name, bytes] of inputs) {
      const file = path.join(inDir, name)
      await fs.writeFile(file, bytes)
      files.push(file)
    }
    await run(
      sofficeCommand(soffice),
      [
        `-env:UserInstallation=${pathToFileURL(path.join(dir, 'profile')).href}`,
        '--headless',
        '--norestore',
        '--nologo',
        '--convert-to',
        target,
        '--outdir',
        outDir,
        ...files,
      ],
      timeout,
    )
    const out = new Map()
    const extension = target.split(':')[0]
    for (const [name] of inputs) {
      const converted = path.join(outDir, `${name.replace(/\.[^.]*$/, '')}.${extension}`)
      const bytes = await fs.readFile(converted).catch(() => null)
      if (bytes) out.set(name, bytes)
    }
    return out
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

export const docToDocx = async (bytes, options = {}) => {
  let converted
  try {
    converted = await convertWithSoffice([['source.doc', bytes]], 'docx:MS Word 2007 XML', options)
  } catch (error) {
    if (error instanceof MissingSofficeError) {
      throw new MissingSofficeError(
        `LibreOffice (soffice) is needed to import .doc files. ${error.message} Install LibreOffice, or name it with --soffice.`,
      )
    }
    throw error
  }
  const docx = converted.get('source.doc')
  if (!docx) throw new Error('LibreOffice could not read the .doc file.')
  return docx
}

// ---------------------------------------------------------------------------------------------
// Pictures: LibreOffice draws a metafile in the middle of a whole page, so the page is cut back to
// the picture.
// ---------------------------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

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

export const decodePng = (bytes) => {
  const buffer = Buffer.from(bytes)
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  let offset = 8
  let header = null
  const data = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const body = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      header = {
        width: body.readUInt32BE(0),
        height: body.readUInt32BE(4),
        depth: body[8],
        colourType: body[9],
        interlace: body[12],
      }
    } else if (type === 'IDAT') data.push(body)
    offset += 12 + length
  }
  // Only what LibreOffice writes: 8-bit RGB or RGBA, not interlaced.
  if (!header || header.depth !== 8 || header.interlace || ![2, 6].includes(header.colourType)) return null
  const channels = header.colourType === 6 ? 4 : 3
  const raw = zlib.inflateSync(Buffer.concat(data))
  const stride = header.width * channels
  const rows = []
  let previous = Buffer.alloc(stride)
  for (let y = 0; y < header.height; y += 1) {
    const start = y * (stride + 1)
    const filter = raw[start]
    const row = Buffer.from(raw.subarray(start + 1, start + 1 + stride))
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? row[x - channels] : 0
      const up = previous[x]
      const upLeft = x >= channels ? previous[x - channels] : 0
      let add = 0
      if (filter === 1) add = left
      else if (filter === 2) add = up
      else if (filter === 3) add = (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - upLeft)
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      }
      row[x] = (row[x] + add) & 0xff
    }
    rows.push(row)
    previous = row
  }
  return { ...header, channels, rows }
}

const encodePng = ({ width, height, colourType, rows }) => {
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
  header.set([8, colourType, 0, 0, 0], 8)
  const raw = Buffer.concat(rows.map((row) => Buffer.concat([Buffer.from([0]), row])))
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const PX_PER_MM = 96 / 25.4

/** A metafile's own size in pixels at 96 dpi, from its header, or null. */
export const metafileSize = (bytes) => {
  const b = Buffer.from(bytes)
  if (b.length >= 88 && b.readUInt32LE(0) === 1 && b.toString('ascii', 41, 44) === 'EMF') {
    // rclFrame: the picture's bounds in hundredths of a millimetre.
    const width = (b.readInt32LE(32) - b.readInt32LE(24)) / 100
    const height = (b.readInt32LE(36) - b.readInt32LE(28)) / 100
    return { width: width * PX_PER_MM, height: height * PX_PER_MM }
  }
  if (b.length >= 22 && b.readUInt32LE(0) === 0x9ac6cdd7) {
    // A placeable WMF: its bounds in units of which `inch` make an inch.
    const inch = b.readUInt16LE(14) || 1440
    const width = (b.readInt16LE(10) - b.readInt16LE(6)) / inch
    const height = (b.readInt16LE(12) - b.readInt16LE(8)) / inch
    return { width: Math.abs(width) * 96, height: Math.abs(height) * 96 }
  }
  return null
}

const isBlank = (row, x, channels) =>
  (channels === 4 && row[x * 4 + 3] === 0) ||
  (row[x * channels] >= 250 && row[x * channels + 1] >= 250 && row[x * channels + 2] >= 250)

/** The page LibreOffice drew, cut back to the picture on it. */
export const cropToPicture = (pngBytes, size) => {
  const image = decodePng(pngBytes)
  if (!image) return pngBytes
  let box = null
  if (size && size.width <= image.width && size.height <= image.height) {
    const width = Math.max(1, Math.round(size.width))
    const height = Math.max(1, Math.round(size.height))
    const left = Math.max(0, Math.round((image.width - width) / 2))
    const top = Math.max(0, Math.round((image.height - height) / 2))
    box = { left, top, width: Math.min(width, image.width - left), height: Math.min(height, image.height - top) }
  } else {
    // No size to go by, or the picture was shrunk to fit the page: what is drawn on it.
    let minX = image.width
    let minY = image.height
    let maxX = -1
    let maxY = -1
    image.rows.forEach((row, y) => {
      for (let x = 0; x < image.width; x += 1) {
        if (isBlank(row, x, image.channels)) continue
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    })
    if (maxX < 0) return pngBytes
    box = { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
  }
  const rows = image.rows
    .slice(box.top, box.top + box.height)
    .map((row) => row.subarray(box.left * image.channels, (box.left + box.width) * image.channels))
  return encodePng({ width: box.width, height: box.height, colourType: image.colourType, rows })
}

/** PNG bytes for each metafile, by its name; an empty map when LibreOffice is not there. */
export const metafilesToPng = async (files, options = {}) => {
  if (!files.length) return new Map()
  let converted
  try {
    converted = await convertWithSoffice(
      files.map(({ name, bytes }, i) => [`picture${i}.${name.split('.').pop().toLowerCase()}`, bytes]),
      'png',
      options,
    )
  } catch (error) {
    if (error instanceof MissingSofficeError) return new Map()
    throw error
  }
  const out = new Map()
  files.forEach(({ name, bytes }, i) => {
    const png = converted.get(`picture${i}.${name.split('.').pop().toLowerCase()}`)
    if (png) out.set(name, cropToPicture(png, metafileSize(bytes)))
  })
  return out
}
