/**
 * Saves an import as a document folder, in one of two ways, both the storage server's own:
 *
 * - `saveToData`: `writeDocument` from `storage-server/documents.js`, called as the server's save
 *   handler calls it, so `document.html`, `settings.json`, `checksums.txt` and the journal are written
 *   by the server's code. Safe for a folder no running server is saving at the same moment: the
 *   server keeps saves of one document in order within its own process only.
 * - `saveToServer`: a POST to a running server's `/api/documents/save`, the request the editor's own
 *   save sends, so that server puts it in order with every other save of the document.
 *
 * Neither has a default place to write to.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import { isDocumentFolder, writeDocument } from '../../storage-server/documents.js'

/**
 * A save refused, with nothing written. `code` says why, for a caller that words it in its own terms
 * (the storage server's import route, which never shows a client where its data folder is):
 * ENAME, ENODATA, ESYMLINK, ENOTDOCUMENT, EEXISTS, ESERVER.
 */
export class SaveError extends Error {
  constructor(message, code = 'ESAVE') {
    super(message)
    this.code = code
  }
}

const MAX_NAME = 255

/**
 * The name the editor's own save gives a document with this title (`storedFilename` in
 * src/utils/save-to-server.js, which Node cannot import for its `@/` paths), copied here and held to
 * the editor's by a test. The save popup's File Name field shows a document's title, and Save writes
 * to this name: an import whose name is not this name is saved, the first time, as another document.
 */
const TRIMMED_SUFFIXES = ['.enc', '.json', '.practicaldocs', '.umodoc']
export const storedFilename = (title) => {
  let base = String(title || '').trim()
  for (const suffix of TRIMMED_SUFFIXES) {
    if (base.toLowerCase().endsWith(suffix)) {
      base = base.slice(0, -suffix.length)
      break
    }
  }
  const cleaned = base
    .replaceAll(/[^a-zA-Z0-9_\-.]/g, '_')
    .replaceAll(/_+/g, '_')
    .replaceAll(/^_+|_+$/g, '')
  return cleaned || 'file-identifier'
}

/**
 * The document's name and title, made to agree as the editor's save makes them agree.
 *
 * - A title, given or the file's own: the name is the editor's name for it.
 * - A name alone: the title is that name, which the editor names the same.
 * - Both: they must agree, or the first Save would write another document.
 */
export const nameAndTitle = ({ name, title, fallbackTitle }) => {
  const given = String(name || '').trim()
  const titled = String(title || '').trim()
  if (given && titled && storedFilename(titled) !== storedFilename(given)) {
    throw new SaveError(
      `The editor saves a document titled "${titled}" as "${storedFilename(titled)}", not "${storedFilename(given)}". Give one of --name and --title, or two that agree.`,
      'ENAME',
    )
  }
  const finalTitle = titled || given || String(fallbackTitle || '').trim() || 'document'
  return { name: storedFilename(finalTitle), title: finalTitle }
}

// A name of dots alone is a folder above the data folder, and one that starts with a dot is hidden
// and looks like the server's own unfinished files: neither is a document's name.
export const checkName = (name) => {
  if (/^\./.test(name) || !name) throw new SaveError(`"${name}" cannot be a document name.`, 'ENAME')
  // The longest name a file system takes for one folder; the storage server refuses a longer one.
  if (Buffer.byteLength(name) > MAX_NAME) {
    throw new SaveError(
      `"${name.slice(0, 40)}..." is longer than ${MAX_NAME} bytes, the longest folder name a file system takes. Give a shorter --title or --name.`,
      'ENAME',
    )
  }
}

const payloadFor = (name, result) => ({
  id: name,
  filename: name,
  title: result.title,
  savedAt: new Date().toISOString(),
  pageSettings: result.pageSettings,
  profiles: result.profiles,
  markdownStyles: null,
  html: result.html,
})

const assetsFor = (result) =>
  result.assets.map(({ name, type, bytes }) => ({ name, type, data: Buffer.from(bytes).toString('base64') }))

/**
 * `documents` is the storage server's own module, for the server to pass its loaded copy: a save and
 * an import of one document are then put in order by one queue (`writeDocument` keeps saves of a
 * document in order within the module that runs them).
 */
export const saveToData = async (
  dataDir,
  name,
  result,
  { replace = false, documents = { isDocumentFolder, writeDocument } } = {},
) => {
  checkName(name)
  const stat = await fs.stat(dataDir).catch(() => null)
  if (!stat?.isDirectory()) throw new SaveError(`The data folder ${dataDir} does not exist.`, 'ENODATA')
  const folder = path.join(dataDir, name)
  // A link planted in the data folder leads out of it; it is never written through.
  for (const each of [folder, path.join(folder, 'assets')]) {
    const link = await fs.lstat(each).catch(() => null)
    if (link?.isSymbolicLink()) throw new SaveError(`${each} is a symbolic link; nothing was written.`, 'ESYMLINK')
  }
  const exists = await fs.stat(folder).then(
    () => true,
    () => false,
  )
  if (exists && !(await documents.isDocumentFolder(dataDir, name))) {
    throw new SaveError(`${folder} exists and is not a document folder; nothing was written.`, 'ENOTDOCUMENT')
  }
  if (exists && !replace) {
    throw new SaveError(`A document named "${name}" already exists in ${dataDir}. Use --replace to replace it.`, 'EEXISTS')
  }
  const saved = await documents.writeDocument(dataDir, name, payloadFor(name, result), assetsFor(result))
  return { name, folder, documentSha256: saved.documentSha256 }
}

/** The server a URL points at: its base, with or without `/api/documents/save` after it. */
export const serverBase = (url) => String(url || '').replace(/\/api\/documents\/save\/?$/, '').replace(/\/+$/, '')

export const saveToServer = async (url, name, result, { replace = false } = {}) => {
  checkName(name)
  const base = serverBase(url)
  let listing
  try {
    const response = await fetch(`${base}/api/documents/list`)
    listing = await response.json()
  } catch (error) {
    throw new SaveError(`The server at ${base} did not answer: ${error.message}`, 'ESERVER')
  }
  const exists = (listing?.documents || []).some((doc) => doc.filename === name || doc.id === name)
  if (exists && !replace) {
    throw new SaveError(`A document named "${name}" already exists on ${base}. Use --replace to replace it.`, 'EEXISTS')
  }
  const payload = payloadFor(name, result)
  const response = await fetch(`${base}/api/documents/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: name,
      filename: name,
      title: payload.title,
      html: payload.html,
      pageSettings: payload.pageSettings,
      profiles: payload.profiles,
      markdownStyles: null,
      assets: assetsFor(result),
    }),
  })
  const answer = await response.json().catch(() => ({}))
  if (!response.ok || !answer.success) {
    throw new SaveError(`The server did not save the document: ${answer.message || response.status}`, 'ESERVER')
  }
  return { name: answer.filename, url: base, documentSha256: answer.documentSha256 }
}
