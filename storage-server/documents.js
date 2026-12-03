import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { formatHtml } from './format-html.js'

/**
 * A document is a folder of ordinary files. See AGENT/adr/0005-plain-document-folders.md.
 *
 *   data/tesis4/
 *     document.html     the document, and the source of truth
 *     settings.json     page settings, profiles, markdown styles, title, savedAt
 *     assets/           the original image bytes under their original names
 *     checksums.txt     sha256 per file, in sha256sum format
 *
 * The sha256 of `document.html` - the same line `checksums.txt` holds for it, and what `sha256sum
 * document.html` prints - is returned by a save and by a load as `documentSha256`, so the editor can
 * show which file it has open.
 *
 * `document.html` references an image as `./assets/gambar1.1.png`, which is a real relative path:
 * opening the file straight from the folder in a browser renders it. Nothing here is encoded,
 * encrypted or renamed, so every part of a document can be read and edited with ordinary tools.
 */
export const DOCUMENT_FILE = 'document.html'
export const SETTINGS_FILE = 'settings.json'
export const CHECKSUM_FILE = 'checksums.txt'
export const ASSETS_DIR = 'assets'

export const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex')

/**
 * Saves and loads of one document, one at a time.
 *
 * A save writes several files, one after another, and a load reads several. Without this, a load
 * that arrived while a save was writing read whatever was on disk at that moment: measured on a copy
 * of the writer's thesis, of 128 loads made while it was being saved, 24 came back empty and 2 cut
 * off after the first 512 KiB, and the editor opens a document cut off like that as if it were whole.
 * Queued behind the save, a load reads the document as that save left it, every file from the same
 * save; and two saves of one document - two tabs, each autosaving - no longer write over each other
 * file by file. Keyed by the document's folder, in this process: the server is one process.
 */
const queues = new Map()
const oneAtATime = (key, work) => {
  const previous = queues.get(key) ?? Promise.resolve()
  const result = previous.then(work, work)
  const settled = result.then(
    () => {},
    () => {},
  )
  queues.set(key, settled)
  settled.then(() => {
    if (queues.get(key) === settled) {
      queues.delete(key)
    }
  })
  return result
}

// A file being written, beside the one it will replace. Leftovers - a save cut short by the server
// stopping - are removed by the next save and left out of the checksums.
const WRITING = /^\..+\.writing-[0-9a-f-]+$/

/**
 * Writes a file whole or not at all: to a name of its own in the same folder, then renamed over the
 * old one. Renaming within a folder replaces the file in one step, so anything that opens it - a
 * load, a person, another program - finds the old file or the new one, never one half written; and a
 * server stopped part way through leaves the old file, where writing in place left it cut off.
 */
export const writeFileWhole = async (file, data, encoding) => {
  const temporary = path.join(
    path.dirname(file),
    `.${path.basename(file)}.writing-${crypto.randomUUID()}`,
  )
  try {
    await fs.writeFile(temporary, data, encoding)
    await fs.rename(temporary, file)
  } catch (error) {
    await fs.rm(temporary, { force: true })
    throw error
  }
}

const removeLeftovers = async (dir) => {
  for (const entry of await fs.readdir(dir).catch(() => [])) {
    if (WRITING.test(entry)) {
      await fs.rm(path.join(dir, entry), { force: true })
    }
  }
}

/** Keeps a name usable as a filename without turning it into something a person cannot recognise. */
export const safeAssetName = (input, fallback = 'asset') => {
  const base = path
    .basename(String(input || ''))
    .replaceAll(/[^a-zA-Z0-9._-]/g, '_')
    .replaceAll(/_+/g, '_')
    .replace(/^[._]+/, '')
  return base || fallback
}

const readJson = async (file, fallback = null) => {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

export const documentDir = (dataDir, name) => path.join(dataDir, name)

export const isDocumentFolder = async (dataDir, name) => {
  try {
    return (await fs.stat(path.join(documentDir(dataDir, name), DOCUMENT_FILE))).isFile()
  } catch {
    return false
  }
}

const writeChecksums = async (dir) => {
  const lines = []
  const walk = async (current, prefix) => {
    for (const entry of (await fs.readdir(current, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (entry.name === CHECKSUM_FILE || WRITING.test(entry.name)) {
        continue
      }
      const full = path.join(current, entry.name)
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        await walk(full, relative)
      } else {
        lines.push(`${sha256(await fs.readFile(full))}  ${relative}`)
      }
    }
  }
  await walk(dir, '')
  // sha256sum format, so it can be checked with the standard tool and not only by this application
  await writeFileWhole(path.join(dir, CHECKSUM_FILE), `${lines.join('\n')}\n`, 'utf8')
}

/**
 * @param {Array<{name: string, type: string, sha256?: string, data?: string}>} assets
 *   `data` is base64 and may be omitted when the folder already holds that file unchanged.
 *
 * Each file is written whole (`writeFileWhole`), in an order that leaves the folder usable wherever a
 * save stops: the pictures first, so the new `document.html` never points at one not there yet; then
 * `document.html` and `settings.json`; then the pictures nothing uses any more are removed, so the old
 * `document.html` never points at one already gone; then `checksums.txt`, over what is there.
 */
export const writeDocument = (dataDir, name, payload, assets = []) =>
  oneAtATime(documentDir(dataDir, name), async () => {
    const dir = documentDir(dataDir, name)
    const assetsDir = path.join(dir, ASSETS_DIR)
    await fs.mkdir(assetsDir, { recursive: true })
    await removeLeftovers(dir)
    await removeLeftovers(assetsDir)

    const written = []
    const missing = []
    const keep = new Set()
    for (const asset of assets) {
      const filename = safeAssetName(asset.name)
      keep.add(filename)
      const target = path.join(assetsDir, filename)
      if (asset.data) {
        const bytes = Buffer.from(asset.data, 'base64')
        // Only rewrite when the bytes actually differ, so an unchanged image survives autosave untouched.
        let current = null
        try {
          current = await fs.readFile(target)
        } catch {}
        if (!current || sha256(current) !== sha256(bytes)) {
          await writeFileWhole(target, bytes)
        }
        written.push({ name: filename, type: asset.type, sha256: sha256(bytes), length: bytes.length })
        continue
      }
      try {
        const current = await fs.readFile(target)
        written.push({
          name: filename,
          type: asset.type,
          sha256: sha256(current),
          length: current.length,
        })
      } catch {
        missing.push(filename)
      }
    }

    // Laid out so a person can read and edit it; only the gaps between blocks are touched.
    const html = Buffer.from(formatHtml(payload.html), 'utf8')
    await writeFileWhole(path.join(dir, DOCUMENT_FILE), html)
    await writeFileWhole(
      path.join(dir, SETTINGS_FILE),
      `${JSON.stringify(
        {
          id: payload.id,
          filename: payload.filename,
          title: payload.title,
          savedAt: payload.savedAt,
          pageSettings: payload.pageSettings || null,
          profiles: payload.profiles || [],
          // Markdown styling is its own group beside the profiles, and it has to be kept or a document
          // opens looking different from the way it was saved. It was never written here, so the
          // Markdown Styles dialog changed the page and lost the change on the next save.
          markdownStyles: payload.markdownStyles || null,
          assets: written,
        },
        null,
        2,
      )}\n`,
      'utf8',
    )

    // Images the document no longer uses are dropped, or the folder grows forever.
    for (const entry of await fs.readdir(assetsDir).catch(() => [])) {
      if (!keep.has(entry)) {
        await fs.rm(path.join(assetsDir, entry), { force: true })
      }
    }

    await writeChecksums(dir)
    return { assets: written, missing, documentSha256: sha256(html) }
  })

export const readDocumentFolder = (dataDir, name) =>
  oneAtATime(documentDir(dataDir, name), async () => {
    const dir = documentDir(dataDir, name)
    // Hashed as the bytes on disk, before any decoding, so it matches `checksums.txt` - and a file
    // edited by hand since the last save shows a different one.
    const bytes = await fs.readFile(path.join(dir, DOCUMENT_FILE))
    const html = bytes.toString('utf8')
    const settings = (await readJson(path.join(dir, SETTINGS_FILE), {})) || {}
    return {
      documentSha256: sha256(bytes),
      document: {
        id: settings.id || name,
        filename: settings.filename || name,
        title: settings.title || name,
        html,
        pageSettings: settings.pageSettings || null,
        profiles: settings.profiles || [],
        markdownStyles: settings.markdownStyles || null,
        savedAt: settings.savedAt || new Date().toISOString(),
      },
      assets: settings.assets || [],
    }
  })

export const readDocumentAsset = async (dataDir, name, assetName) => {
  const file = path.join(documentDir(dataDir, name), ASSETS_DIR, safeAssetName(assetName))
  try {
    return { data: await fs.readFile(file), name: safeAssetName(assetName) }
  } catch {
    return null
  }
}

export const removeDocument = (dataDir, name) =>
  oneAtATime(documentDir(dataDir, name), async () => {
    if (!(await isDocumentFolder(dataDir, name))) {
      return false
    }
    await fs.rm(documentDir(dataDir, name), { recursive: true, force: true })
    return true
  })

export const listDocuments = async (dataDir) => {
  const documents = []
  for (const entry of await fs.readdir(dataDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !(await isDocumentFolder(dataDir, entry.name))) {
      continue
    }
    const settings =
      (await readJson(path.join(documentDir(dataDir, entry.name), SETTINGS_FILE), {})) || {}
    documents.push({
      id: settings.filename || entry.name,
      filename: settings.filename || entry.name,
      title: settings.title || entry.name,
      savedAt: settings.savedAt || new Date().toISOString(),
    })
  }
  documents.sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt))
  return documents
}
