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

// A file being written, beside the one it will replace. Leftovers - a save stopped before its journal
// was whole - are removed by the next save and when the server starts, and left out of the checksums.
// Its name keeps only the start of the file's: the journal names the file it becomes, and the
// whole name with ".writing-" and an id came to 46 characters more than the file's, past what a
// file system takes in one name for a picture named with 210.
const WRITING = /^\..+\.writing-[0-9a-f-]+$/
const temporaryFor = (file) =>
  path.join(
    path.dirname(file),
    `.${path.basename(file).slice(0, 100)}.writing-${crypto.randomUUID()}`,
  )

// The longest name a file system takes for one file or folder: 255 bytes on ext4, xfs, btrfs
// and APFS, 255 characters on NTFS. Every name this server writes is in plain ASCII, one byte a
// character.
export const MAX_NAME = 255

// What a save is about to change in its folder, written before it changes anything. See writeDocument.
const JOURNAL = '.save-journal'

// A folder's list of names flushed to the disk, as a file's bytes are by its handle's `sync()`. Not
// every system lets a folder be opened (Windows does not); there it is left to the system.
const syncFolder = async (dir) => {
  let handle
  try {
    handle = await fs.open(dir, 'r')
    await handle.sync()
  } catch {
    // What the system will flush in its own time.
  } finally {
    await handle?.close()
  }
}

const removeLeftovers = async (dir) => {
  for (const entry of await fs.readdir(dir).catch(() => [])) {
    if (WRITING.test(entry)) {
      await fs.rm(path.join(dir, entry), { force: true })
    }
  }
}

// A path the journal names, as a path inside the document's folder, or null for one that is not.
const inside = (dir, relative) => {
  if (typeof relative !== 'string') return null
  const base = path.resolve(dir)
  const full = path.resolve(base, relative)
  return full.startsWith(base + path.sep) ? full : null
}

// Whether every file the journal names is still under its own name, or already in place, with the
// bytes the journal gives for it. A save flushes its files and its journal together, so a computer
// that lost power can leave a journal on the disk without all of its files; nothing was renamed
// before they all were, and the folder is the save before it.
const canFinish = async (dir, journal) => {
  if (!journal || !Array.isArray(journal.renames) || !Array.isArray(journal.remove)) return false
  for (const entry of journal.renames) {
    const temporary = inside(dir, entry?.from)
    const target = inside(dir, entry?.to)
    if (!temporary || !target || !WRITING.test(path.basename(temporary))) return false
    const bytes =
      (await fs.readFile(temporary).catch(() => null)) ??
      (await fs.readFile(target).catch(() => null))
    if (!bytes || sha256(bytes) !== entry.sha256) return false
  }
  return journal.remove.every((entry) => inside(dir, entry))
}

// The renames and the removals, and only then the journal deleted: a server stopped part way through
// leaves the journal to finish it. None of it is flushed. The file systems a computer runs on - ext4,
// xfs, btrfs, NTFS, APFS - put changes to a folder's names on the disk in the order they were made,
// so after a loss of power the journal is still there for any rename that is not; and a journal
// whose renames all were finishes again without changing anything.
const finishSave = async (dir, journal) => {
  for (const { from, to } of journal.renames) {
    try {
      await fs.rename(inside(dir, from), inside(dir, to))
    } catch (error) {
      // Renamed already, by the save this journal records, before it was stopped.
      if (error.code !== 'ENOENT') throw error
    }
  }
  for (const entry of journal.remove) {
    await fs.rm(inside(dir, entry), { force: true })
  }
  await fs.rm(path.join(dir, JOURNAL), { force: true })
}

// Finishes the save a journal left in the folder records. Called, one at a time with the document's
// saves and loads, before any load, any save, and when the server starts.
const finishJournal = async (dir) => {
  const file = path.join(dir, JOURNAL)
  let journal = null
  try {
    journal = JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return
  }
  if (await canFinish(dir, journal)) {
    await finishSave(dir, journal)
    return
  }
  // A journal cut short, or whose files are not as it gives them: not all on the disk, as a loss of
  // power leaves them before anything is renamed - or changed by hand since. The folder is left as it
  // is; the save's own files are leftovers.
  await fs.rm(file, { force: true })
}

// For a reader that does not wait for the document's saves: a journal in the folder is finished
// first, behind the save that may be writing it.
const finishJournalQueued = async (dir) => {
  if (
    await fs.access(path.join(dir, JOURNAL)).then(
      () => true,
      () => false,
    )
  ) {
    await oneAtATime(dir, () => finishJournal(dir))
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

/**
 * Whether a name can be a document's: the name of a folder directly inside the data folder,
 * never the data folder itself nor a folder outside it. The server refuses such a name before it
 * reaches this file (server.js); this is the second guard, so that no name brings anything here
 * outside the data folder. Dots alone are refused as well: on Windows a name of dots alone is
 * cut down to nothing, and "..." is the data folder itself there.
 */
export const isDocumentName = (dataDir, name) => {
  if (typeof name !== 'string' || !name || name.includes('\0') || /^\.+$/.test(name)) return false
  if (Buffer.byteLength(name) > MAX_NAME) return false
  const base = path.resolve(dataDir)
  return path.dirname(path.resolve(base, name)) === base
}

export const documentDir = (dataDir, name) => {
  if (!isDocumentName(dataDir, name)) {
    throw Object.assign(new Error(`'${String(name)}' is not a document's name.`), {
      code: 'EDOCUMENTNAME',
    })
  }
  return path.resolve(dataDir, name)
}

// Work on one document's folder, queued with its other saves and loads. A name documentDir refuses
// fails the work as any other failure would, as a rejection, and nothing is queued or touched.
const inDocumentFolder = (dataDir, name, work) => {
  let dir
  try {
    dir = documentDir(dataDir, name)
  } catch (error) {
    return Promise.reject(error)
  }
  return oneAtATime(dir, () => work(dir))
}

export const isDocumentFolder = async (dataDir, name) => {
  try {
    return (await fs.stat(path.join(documentDir(dataDir, name), DOCUMENT_FILE))).isFile()
  } catch {
    return false
  }
}

/**
 * `checksums.txt` as the folder will be once a save is done: every file in it but itself and the
 * save's own, with the sha256 of the bytes the save writes for a file it replaces, and without the
 * pictures it drops. Written with the save's other files, so it changes with them.
 */
const checksumsFor = async (dir, replaced, dropped) => {
  const hashes = new Map()
  const walk = async (current, prefix) => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (entry.name === CHECKSUM_FILE || entry.name === JOURNAL || WRITING.test(entry.name)) {
        continue
      }
      const full = path.join(current, entry.name)
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        await walk(full, relative)
      } else if (!replaced.has(relative) && !dropped.has(relative)) {
        hashes.set(relative, sha256(await fs.readFile(full)))
      }
    }
  }
  await walk(dir, '')
  for (const [relative, hash] of replaced) {
    hashes.set(relative, hash)
  }
  // In the order of a walk through the folder, each folder's names sorted.
  const order = (a, b) => {
    const x = a.split('/')
    const y = b.split('/')
    let i = 0
    while (i < x.length && x[i] === y[i]) i += 1
    return (x[i] ?? '').localeCompare(y[i] ?? '')
  }
  const lines = [...hashes.keys()].sort(order).map((relative) => `${hashes.get(relative)}  ${relative}`)
  // sha256sum format, so it can be checked with the standard tool and not only by this application
  return `${lines.join('\n')}\n`
}

/**
 * @param {Array<{name: string, type: string, sha256?: string, data?: string}>} assets
 *   `data` is base64 and may be omitted when the folder already holds that file unchanged.
 *
 * A save is one change to its folder: a server stopped at any point of it - killed, or on a computer
 * that lost power - leaves the folder as the save before it or as this one, never some files of each.
 * Each file used to be replaced whole but one after another, so a server stopped between two of them
 * left the new text with the old `settings.json`, or a new picture beside the old text, and a
 * `checksums.txt` that no longer matched; the next save then took the folder as it found it.
 *
 * So a save first writes every file it changes - the pictures that changed, `document.html`,
 * `settings.json`, `checksums.txt` - under a name of its own beside it (`.document.html.writing-<id>`),
 * then its journal, `.save-journal`: each of those files with the name it is to take and its sha256,
 * and the pictures nothing uses any more. All of it is flushed to the disk. Only then are the files
 * renamed into place and the pictures removed, and the journal deleted. Stopped before the journal is
 * whole, the save has changed nothing a reader opens, and its files are leftovers; stopped after, the
 * journal finishes it before the next load or save of the document, or when the server starts
 * (`recoverDocuments`). The folder keeps the plain files of adr/0005, under their own names.
 */
export const writeDocument = (dataDir, name, payload, assets = []) =>
  inDocumentFolder(dataDir, name, async (dir) => {
    // A file of that name in the data folder, put there by hand, is not a document's folder, and a
    // save cannot make it one: refused before anything is written.
    const found = await fs.stat(dir).catch(() => null)
    if (found && !found.isDirectory()) {
      throw Object.assign(new Error(`'${name}' is a file in the data folder, not a document.`), {
        code: 'EDOCUMENTFILE',
      })
    }
    const assetsDir = path.join(dir, ASSETS_DIR)
    await fs.mkdir(assetsDir, { recursive: true })
    await finishJournal(dir)
    await removeLeftovers(dir)
    await removeLeftovers(assetsDir)

    // The pictures this save changes, by the file each replaces. A picture is compared with what the
    // folder holds, or with what this save gives an earlier picture whose name makes the same safe one.
    const changed = new Map()
    const currentOf = async (file) => {
      const bytes = changed.get(file) ?? (await fs.readFile(file).catch(() => null))
      return bytes && { sha256: sha256(bytes), length: bytes.length }
    }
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
        if ((await currentOf(target))?.sha256 !== sha256(bytes)) {
          changed.set(target, bytes)
        }
        written.push({ name: filename, type: asset.type, sha256: sha256(bytes), length: bytes.length })
        continue
      }
      const current = await currentOf(target)
      if (current) {
        written.push({
          name: filename,
          type: asset.type,
          sha256: current.sha256,
          length: current.length,
        })
      } else {
        missing.push(filename)
      }
    }

    // Laid out so a person can read and edit it; only the gaps between blocks are touched.
    const html = Buffer.from(formatHtml(payload.html), 'utf8')
    const settings = Buffer.from(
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
    const relative = (file) => path.relative(dir, file).split(path.sep).join('/')
    const files = new Map([
      ...changed,
      [path.join(dir, DOCUMENT_FILE), html],
      [path.join(dir, SETTINGS_FILE), settings],
    ])
    // Images the document no longer uses are dropped, or the folder grows forever.
    const remove = (await fs.readdir(assetsDir).catch(() => []))
      .filter((entry) => !keep.has(entry) && !WRITING.test(entry))
      .map((entry) => `${ASSETS_DIR}/${entry}`)
    const replaced = new Map([...files].map(([file, bytes]) => [relative(file), sha256(bytes)]))
    files.set(
      path.join(dir, CHECKSUM_FILE),
      Buffer.from(await checksumsFor(dir, replaced, new Set(remove)), 'utf8'),
    )

    const journal = { renames: [], remove }
    const handles = []
    const own = []
    let whole = false
    try {
      for (const [file, bytes] of files) {
        const temporary = temporaryFor(file)
        own.push(temporary)
        const handle = await fs.open(temporary, 'wx')
        handles.push(handle)
        await handle.writeFile(bytes)
        journal.renames.push({ from: relative(temporary), to: relative(file), sha256: sha256(bytes) })
      }
      own.push(path.join(dir, JOURNAL))
      const handle = await fs.open(path.join(dir, JOURNAL), 'w')
      handles.push(handle)
      await handle.writeFile(`${JSON.stringify(journal, null, 2)}\n`, 'utf8')
      whole = true
      // Flushed together: a flush waits for the file system to commit - measured here at 5 to 800 ms
      // while other programs wrote - and flushes asked for at once share a commit. The journal may
      // reach the disk before a file it names; it is then not finished (canFinish).
      await Promise.all([
        ...handles.map((each) => each.sync()),
        syncFolder(dir),
        changed.size ? syncFolder(assetsDir) : null,
      ])
    } catch (error) {
      // A save that failed before its journal was whole - a full disk - takes its files away again and
      // leaves the folder as it was. One whose journal is whole is finished by what comes next, if its
      // files are on the disk as the journal gives them.
      if (!whole) {
        await Promise.all(handles.splice(0).map((each) => each.close()))
        await Promise.all(own.map((file) => fs.rm(file, { force: true })))
      }
      throw error
    } finally {
      await Promise.all(handles.map((each) => each.close()))
    }
    await finishSave(dir, journal)
    return { assets: written, missing, documentSha256: sha256(html) }
  })

export const readDocumentFolder = (dataDir, name) =>
  inDocumentFolder(dataDir, name, async (dir) => {
    await finishJournal(dir)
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
  const dir = documentDir(dataDir, name)
  await finishJournalQueued(dir)
  const file = path.join(dir, ASSETS_DIR, safeAssetName(assetName))
  try {
    return { data: await fs.readFile(file), name: safeAssetName(assetName) }
  } catch {
    return null
  }
}

export const removeDocument = (dataDir, name) =>
  inDocumentFolder(dataDir, name, async (dir) => {
    if (!(await isDocumentFolder(dataDir, name))) {
      return false
    }
    await fs.rm(dir, { recursive: true, force: true })
    return true
  })

export const listDocuments = async (dataDir) => {
  const documents = []
  for (const entry of await fs.readdir(dataDir, { withFileTypes: true })) {
    // A folder made by hand under a name no request could open, such as "...", is left out.
    if (!entry.isDirectory() || !isDocumentName(dataDir, entry.name)) {
      continue
    }
    // A document's first save, stopped part way, has no document.html until its journal is finished.
    await finishJournalQueued(documentDir(dataDir, entry.name))
    if (!(await isDocumentFolder(dataDir, entry.name))) {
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

/**
 * Run when the server starts, before it answers anything: in every document's folder, finishes the
 * save a journal records, and removes the files of a save stopped before it wrote its journal - left
 * by a server that was killed, or by a computer that lost power.
 */
export const recoverDocuments = async (dataDir) => {
  for (const entry of await fs.readdir(dataDir, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !isDocumentName(dataDir, entry.name)) {
      continue
    }
    const dir = documentDir(dataDir, entry.name)
    await oneAtATime(dir, async () => {
      await finishJournal(dir)
      await removeLeftovers(dir)
      await removeLeftovers(path.join(dir, ASSETS_DIR))
    })
  }
}
