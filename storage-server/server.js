import { randomUUID } from 'node:crypto'
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  isDocumentFolder,
  listDocuments,
  MAX_NAME,
  readDocumentAsset,
  readDocumentFolder,
  recoverDocuments,
  removeDocument,
  safeAssetName,
  writeDocument,
} from './documents.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const PORT = process.env.PORT || 3001
const DATA_DIR = path.join(__dirname, 'data')

// Ensure storage data directory exists
await fs.mkdir(DATA_DIR, { recursive: true })
// A save the server was stopped in the middle of is finished, or its files removed, before anything
// is read: see writeDocument in documents.js.
await recoverDocuments(DATA_DIR)

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res)
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload, null, 2))
}

function parseRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      // An empty body is not JSON. It used to be read as {}, a save that named no document, which
      // was then written over the document "file-identifier".
      try {
        resolve(JSON.parse(body))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

const CONTENT_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
}

const contentTypeFor = (name) =>
  CONTENT_TYPES[path.extname(String(name || '')).toLowerCase()] || 'application/octet-stream'

// Dots alone: "." is the folder itself and ".." the one above it.
const ONLY_DOTS = /^\.+$/
// A path separator on any system the server runs on, or the NUL that cuts a name short.
const SEPARATOR_OR_NUL = /[/\\\0]/

/**
 * The folder in data/ a request names, as `{ name }`, or why the name is refused, as `{ problem }`.
 * A document is a folder directly inside data/, so its name may not be empty, nor dots alone, nor
 * hold a path separator or a NUL: ".." used to be let through, and a save or a load of it reached
 * the folder above data/. Checked as sent, and again once cleaned, because the cleaning turns other
 * characters into underscores and then drops those at either end, so that "..~" came out as "..".
 * A name that cleans to nothing is refused too, where it used to stand for the document
 * "file-identifier". And the folder's name may not be longer than a file system takes for one name:
 * a save of a name of 256 characters failed part way, with a 500.
 */
function checkDocumentName(input) {
  if (input === null) return { problem: 'its URL encoding is not valid' }
  if (typeof input !== 'string') return { problem: 'a name must be text' }
  let str = input.trim()
  if (str === '测试文档') str = 'file-identifier'
  if (!str) return { problem: 'a name may not be empty' }
  if (ONLY_DOTS.test(str)) return { problem: 'a name may not be dots alone' }
  if (SEPARATOR_OR_NUL.test(str)) {
    return { problem: 'a name may not hold a path separator or a NUL' }
  }
  const cleaned = str
    .replaceAll(/[^a-zA-Z0-9_\-\.]/g, '_')
    .replaceAll(/_+/g, '_')
    .replaceAll(/^_+|_+$/g, '')
  if (!cleaned || ONLY_DOTS.test(cleaned)) {
    return { problem: 'a name needs a letter, a digit, "_" or "-"' }
  }
  if (cleaned.length > MAX_NAME) {
    return { problem: `a name may not be longer than ${MAX_NAME} characters` }
  }
  return { name: cleaned }
}

// A picture's name in the route that serves it: a file name in the document's assets folder, by the
// same rule, and no longer than a file system takes once it is cleaned as a save cleans it.
function checkPictureName(input) {
  if (input === null) return { problem: 'its URL encoding is not valid' }
  if (!input) return { problem: 'a name may not be empty' }
  if (ONLY_DOTS.test(input)) return { problem: 'a name may not be dots alone' }
  if (SEPARATOR_OR_NUL.test(input)) {
    return { problem: 'a name may not hold a path separator or a NUL' }
  }
  if (safeAssetName(input).length > MAX_NAME) {
    return { problem: `a name may not be longer than ${MAX_NAME} characters` }
  }
  return { name: input }
}

/**
 * Why a save's body is refused, or null. Checked before anything is written: the body is a JSON
 * object, its names and its HTML are text, it names a document, and its pictures are objects with
 * a name and data in text, the name no longer than a file system takes. A body of any other shape
 * used to fail part way through the save, with a 500, or be saved under a name nobody gave it: an
 * array was saved as the document "file-identifier", and a file name that was an object as
 * "object_Object".
 */
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const given = (value) => value !== undefined && value !== null
function saveBodyProblem(body) {
  if (!isObject(body)) return 'the body is not a JSON object'
  for (const field of ['filename', 'id', 'title', 'html']) {
    if (given(body[field]) && typeof body[field] !== 'string') return `"${field}" is not text`
  }
  // The name is the file name, else the id, else the title. A save that gave none of them was
  // written over the document "file-identifier". The editor always sends one.
  if (!(body.filename || body.id || body.title)) {
    return 'it names no document in "filename", "id" or "title"'
  }
  if (given(body.assets) && !Array.isArray(body.assets)) return '"assets" is not a list'
  for (const asset of body.assets ?? []) {
    if (!isObject(asset)) return 'a picture in "assets" is not an object'
    for (const field of ['name', 'type', 'data', 'sha256']) {
      const required = field === 'name'
      if ((required || given(asset[field])) && typeof asset[field] !== 'string') {
        return `a picture's "${field}" is not text`
      }
    }
    if (safeAssetName(asset.name).length > MAX_NAME) {
      return `a picture's name may not be longer than ${MAX_NAME} characters`
    }
  }
  return null
}

// A path segment as the editor encodes it (encodeURIComponent), or null for invalid encoding.
const decodeSegment = (segment) => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

// The URL parser resolves "." and ".." segments, with a dot written as %2e too, before a route sees
// the path, so that a request reached another route or another document than the one it named:
// DELETE /api/documents/kept/.. became a delete of /api/documents/, which the old cleaning took for
// the document "file-identifier". A request that names a folder that way is refused as it was sent.
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i
const hasDotSegment = (target) =>
  String(target).split(/[?#]/, 1)[0].split(/[/\\]/).some((segment) => DOT_SEGMENT.test(segment))

// A request refused, saying why. A name is shown as sent, cut short, since it can be of any length.
const refuse = (res, name, problem) => {
  const text = String(name ?? '')
  const shown = text.length > 80 ? `${text.slice(0, 80)}...` : text
  sendJson(res, 400, { success: false, message: `'${shown}' is refused: ${problem}.` })
}

// ---------------------------------------------------------------------------------------------
// Importing a Word (.docx, .doc) or OpenDocument (.odt) file as a document folder, with the code
// tools/import's command line runs: `importDocument` reads it, `nameAndTitle` names it as the
// editor's own save names a document of that title, and `saveToData` writes it with this server's
// own `writeDocument`, so the first Save of the opened document writes back to the same folder.
// ---------------------------------------------------------------------------------------------

// The importer sits beside this folder in the editor's checkout, and is loaded at the first import:
// a server copied somewhere without it still saves and opens documents, and says it cannot import.
const IMPORTER = path.join(__dirname, '..', 'tools', 'import')
// A thesis with its pictures is a few tens of megabytes; the whole file is held in memory.
const MAX_IMPORT_BYTES = 64 * 1024 * 1024
// An import whose name is taken is held while the writer chooses Replace or a copy, so the file is
// neither sent nor read again: for this long, and no more than this many at once.
const HOLD_MS = 10 * 60 * 1000
const MAX_HELD = 2

let importer = null
const loadImporter = async () => {
  if (!importer) {
    const [index, write, soffice] = await Promise.all(
      ['index.mjs', 'write.mjs', 'soffice.mjs'].map((file) => import(pathToFileURL(path.join(IMPORTER, file)).href)),
    )
    importer = { ...index, ...write, ...soffice }
  }
  return importer
}

// One import at a time. LibreOffice, which lays out pages and draws pictures for an import, takes a
// processor of its own, and two imports of one name must not both find it free.
let importQueue = Promise.resolve()
const oneImportAtATime = (work) => {
  const run = importQueue.then(work, work)
  importQueue = run.catch(() => {})
  return run
}

const held = new Map()
const holdImport = (entry) => {
  const now = Date.now()
  for (const [token, each] of held) if (each.until < now) held.delete(token)
  while (held.size >= MAX_HELD) held.delete(held.keys().next().value)
  const token = randomUUID()
  held.set(token, { ...entry, until: now + HOLD_MS })
  return token
}
const takeHeld = (token) => {
  const entry = held.get(token)
  held.delete(token)
  return entry && entry.until >= Date.now() ? entry : null
}

// The body as bytes, up to `limit`; past it the rest is read and dropped, so the client is answered
// once it has sent its file, where a browser reports a connection closed under an upload as a
// network failure, not as the refusal.
const readUpload = (req, limit) =>
  new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size <= limit) chunks.push(chunk)
      else chunks.length = 0
    })
    req.on('end', () => resolve(size > limit ? { size, tooLarge: true } : { size, bytes: Buffer.concat(chunks) }))
    req.on('error', reject)
  })

const megabytes = (bytes) => `${Math.round(bytes / (1024 * 1024))} MB`

// A message from the importer, without a path on this computer. LibreOffice's own output repeats the
// command it was given, with its temporary folder, and is cut short, so a path in it may be cut too:
// it goes to the server's log only. Any other absolute path left is taken out.
const withoutPaths = (text) =>
  String(text || '')
    .replace(/^(LibreOffice stopped with code [^:]*):[\s\S]*$/, "$1. Its output is in the storage server's log.")
    .replaceAll(/(?<![\w.])\/[^\s'"]+/g, '<path>')

// The first title not taken: "Thesis copy", "Thesis copy 2", ..., by the name the editor saves each
// under. A name is taken by anything in the data folder, a document or not.
const freeCopyTitle = async (title, storedFilename) => {
  for (let n = 1; n < 1000; n += 1) {
    const candidate = n === 1 ? `${title} copy` : `${title} copy ${n}`
    const taken = await fs.lstat(path.join(DATA_DIR, storedFilename(candidate))).then(
      () => true,
      () => false,
    )
    if (!taken) return candidate
  }
  return null
}

// The file's name as the client gave it, for messages and the title of a file with none of its own:
// its last part only, without control characters, and not endless.
const uploadName = (value) => {
  const last = String(value || '').split(/[/\\]/).pop().replaceAll(/[\u0000-\u001f\u007f]/g, '').trim()
  return last.slice(0, 200) || 'document'
}

const importAnswer = async (res, { result, name, title, file, replace }) => {
  const { storedFilename } = importer
  const documents = { isDocumentFolder, writeDocument }
  try {
    const saved = await importer.saveToData(DATA_DIR, name, { ...result, title }, { replace, documents })
    sendJson(res, 200, {
      success: true,
      name,
      filename: name,
      title,
      format: result.format,
      message: `${file} was imported as '${name}'.`,
      documentSha256: saved.documentSha256,
      counts: result.counts,
      // What the import dropped or changed, and what it estimated where LibreOffice was not there to
      // measure: the same entries the command line prints.
      report: result.report,
    })
  } catch (error) {
    if (!(error instanceof importer.SaveError)) throw error
    if (error.code === 'EEXISTS' || error.code === 'ENOTDOCUMENT') {
      const suggestedTitle = await freeCopyTitle(title, storedFilename)
      const token = holdImport({ result, name, title, file })
      sendJson(res, 409, {
        success: false,
        code: error.code,
        name,
        title,
        suggestedTitle,
        suggestedName: suggestedTitle && storedFilename(suggestedTitle),
        held: token,
        // A folder that is not a document is never replaced: only another name will do.
        replaceable: error.code === 'EEXISTS',
        message:
          error.code === 'EEXISTS'
            ? `A document named '${name}' already exists on this server.`
            : `'${name}' is taken by a folder in the data folder that is not a document; it is never replaced.`,
      })
      return
    }
    const problem =
      error.code === 'ENAME'
        ? `'${String(name).slice(0, 80)}' cannot be a document name: give a shorter title, or one that does not begin with a dot.`
        : error.code === 'ESYMLINK'
          ? `'${name}' is a link in the data folder, and an import never writes through a link.`
          : 'it could not be saved.'
    sendJson(res, 400, { success: false, code: error.code, message: `The import is refused: ${problem}` })
  }
}

const importRoute = async (req, res, url) => {
  const params = url.searchParams
  const token = params.get('held')
  const replace = params.get('replace') === '1' || params.get('replace') === 'true'
  const givenTitle = (params.get('title') || '').trim()

  if (token) {
    // The rest of an import held for its name: Replace, or a copy under another title.
    await readUpload(req, 0)
    const entry = takeHeld(token)
    if (!entry) {
      sendJson(res, 410, {
        success: false,
        code: 'EIMPORTGONE',
        message: 'This import is no longer waiting: it was answered already, or waited more than 10 minutes. Import the file again.',
      })
      return
    }
    await oneImportAtATime(async () => {
      const { nameAndTitle } = importer
      const { name, title } = givenTitle ? nameAndTitle({ title: givenTitle }) : entry
      await importAnswer(res, { ...entry, name, title, replace })
    })
    return
  }

  const file = uploadName(params.get('file'))
  const upload = await readUpload(req, MAX_IMPORT_BYTES)
  if (upload.tooLarge) {
    sendJson(res, 413, {
      success: false,
      code: 'EIMPORTSIZE',
      message: `${file} is larger than ${megabytes(MAX_IMPORT_BYTES)}, the largest file this server imports.`,
    })
    return
  }
  if (!upload.size) {
    sendJson(res, 400, { success: false, code: 'EIMPORTEMPTY', message: `The import is refused: ${file} is empty.` })
    return
  }

  try {
    await loadImporter()
  } catch (error) {
    console.error('The importer could not be loaded:', error)
    sendJson(res, 501, {
      success: false,
      code: 'EIMPORTER',
      message: 'This server cannot import documents: tools/import is not beside it, or its packages are not installed.',
    })
    return
  }

  await oneImportAtATime(async () => {
    const { ImportError, MissingSofficeError, importDocument, nameAndTitle } = importer
    let result
    try {
      result = await importDocument(upload.bytes, { filename: file, title: givenTitle })
    } catch (error) {
      if (error instanceof ImportError) {
        sendJson(res, 415, { success: false, code: 'EIMPORTTYPE', message: withoutPaths(error.message) })
      } else if (error instanceof MissingSofficeError) {
        sendJson(res, 422, {
          success: false,
          code: 'ENOSOFFICE',
          message: `${file} is a .doc file, which this server reads with LibreOffice, and LibreOffice is not installed on it. Save the file as .docx or .odt and import that.`,
        })
      } else {
        console.error(`Import of ${file} failed:`, error)
        sendJson(res, 422, {
          success: false,
          code: 'EIMPORTFAILED',
          message: `${file} could not be imported: ${withoutPaths(error.message)}`,
        })
      }
      return
    }
    let named
    try {
      named = nameAndTitle({ title: result.title, fallbackTitle: file.replace(/\.[^.]*$/, '') })
    } catch (error) {
      sendJson(res, 400, { success: false, code: 'ENAME', message: `The import is refused: ${error.message}` })
      return
    }
    await importAnswer(res, { result, ...named, file, replace })
  })
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res)

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  // Before the URL parser resolves it, and before any file is touched.
  if (hasDotSegment(req.url)) {
    refuse(res, String(req.url).split(/[?#]/, 1)[0], 'a path may not hold a "." or ".." segment')
    return
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const pathname = url.pathname

  try {
    // Health Check Endpoint
    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        status: 'ok',
        server: 'practicaldocs-server',
        time: new Date().toISOString(),
      })
      return
    }

    // Save Document (one folder, named by filename/id)
    if (req.method === 'POST' && pathname === '/api/documents/save') {
      let body
      try {
        body = await parseRequestBody(req)
      } catch {
        const message = 'The save is refused: its body is not JSON.'
        sendJson(res, 400, { success: false, message })
        return
      }
      const problem = saveBodyProblem(body)
      if (problem) {
        sendJson(res, 400, { success: false, message: `The save is refused: ${problem}.` })
        return
      }
      const rawTitle = (body.title && body.title.trim() && body.title.trim() !== '测试文档') ? body.title.trim() : 'file-identifier'
      const requested = body.filename || body.id || body.title
      const { name: filename, problem: nameProblem } = checkDocumentName(requested)
      if (nameProblem) {
        refuse(res, requested, nameProblem)
        return
      }
      const title = (rawTitle === 'file-identifier' && filename !== 'file-identifier') ? filename : rawTitle
      const docId = filename

      const documentPayload = {
        id: docId,
        filename,
        title,
        html: body.html || '',
        json: body.json || null,
        snapshot: body.snapshot || null,
        profiles: body.profiles || [],
        markdownStyles: body.markdownStyles || null,
        pageSettings: body.pageSettings || null,
        savedAt: new Date().toISOString(),
      }

      const { assets, missing, documentSha256 } = await writeDocument(
        DATA_DIR,
        filename,
        documentPayload,
        Array.isArray(body.assets) ? body.assets : [],
      )

      sendJson(res, 200, {
        success: true,
        id: docId,
        filename,
        title,
        message: `Document '${filename}' saved to practicaldocs-server successfully!`,
        savedAt: documentPayload.savedAt,
        // The sha256 of document.html as written, which the editor shows a piece of.
        documentSha256,
        assets,
        // Named so the client can resend them rather than leaving a document pointing at nothing.
        missingAssets: missing,
      })
      return
    }

    // Import a .docx, .odt or .doc file, sent as the request's body, as a document folder.
    if (req.method === 'POST' && pathname === '/api/documents/import') {
      await importRoute(req, res, url)
      return
    }

    // List Saved Documents
    if (req.method === 'GET' && (pathname === '/api/documents/list' || pathname === '/api/documents')) {
      sendJson(res, 200, { success: true, documents: await listDocuments(DATA_DIR) })
      return
    }

    // Serve one file out of a document's assets folder.
    if (req.method === 'GET' && /^\/api\/documents\/[^/]+\/assets\/[^/]+$/.test(pathname)) {
      const [, , , rawName, , rawAsset] = pathname.split('/')
      const folder = checkDocumentName(decodeSegment(rawName))
      const picture = checkPictureName(decodeSegment(rawAsset))
      if (folder.problem || picture.problem) {
        const [sent, problem] = folder.problem
          ? [decodeSegment(rawName) ?? rawName, folder.problem]
          : [decodeSegment(rawAsset) ?? rawAsset, picture.problem]
        refuse(res, sent, problem)
        return
      }
      const { name } = folder
      const assetName = picture.name
      const asset = await readDocumentAsset(DATA_DIR, name, assetName)
      if (!asset) {
        sendJson(res, 404, { success: false, message: `Asset '${assetName}' not found.` })
        return
      }
      setCorsHeaders(res)
      res.writeHead(200, {
        'Content-Type': asset.type || contentTypeFor(asset.name),
        'Content-Length': asset.data.length,
        // The folder is editable by hand, so the file may change without the name changing.
        'Cache-Control': 'no-cache',
      })
      res.end(asset.data)
      return
    }

    // Load Single Document by query param or pathname (/api/documents/load?id=... or /api/documents/:id)
    if (req.method === 'GET' && (pathname === '/api/documents/load' || pathname.startsWith('/api/documents/'))) {
      // The query's name is decoded already; the path's is as the editor encoded it.
      const fromQuery = url.searchParams.get('id') || url.searchParams.get('filename')
      const fromPath = pathname.replace('/api/documents/', '')
      if (!fromQuery && !fromPath) {
        sendJson(res, 400, { success: false, message: 'Filename or document ID is required.' })
        return
      }

      const targetName = fromQuery || decodeSegment(fromPath)
      const { name: safeName, problem } = checkDocumentName(targetName)
      if (problem) {
        refuse(res, targetName ?? fromPath, problem)
        return
      }
      try {
        const found = await readDocumentFolder(DATA_DIR, safeName)
        sendJson(res, 200, {
          success: true,
          document: found.document,
          assets: found.assets,
          documentSha256: found.documentSha256,
        })
      } catch {
        sendJson(res, 404, { success: false, message: `Document '${safeName}' not found on server.` })
      }
      return
    }

    // Delete Document
    if (req.method === 'DELETE' && pathname.startsWith('/api/documents/')) {
      const sent = pathname.replace('/api/documents/', '')
      const { name: docId, problem } = checkDocumentName(decodeSegment(sent))
      if (problem) {
        refuse(res, decodeSegment(sent) ?? sent, problem)
        return
      }
      const removed = await removeDocument(DATA_DIR, docId)
      sendJson(res, removed ? 200 : 404, {
        success: removed,
        message: removed
          ? `Document '${docId}' deleted successfully.`
          : `Document '${docId}' not found.`,
      })
      return
    }

    // Default 404 Route
    sendJson(res, 404, { success: false, message: 'Endpoint not found' })
  } catch (error) {
    // A name documents.js refused - its second guard, or the name of a file in the data folder: the
    // request's fault, not the server's. The message names the document, never a path.
    if (error?.code === 'EDOCUMENTNAME' || error?.code === 'EDOCUMENTFILE') {
      sendJson(res, 400, { success: false, message: error.message })
      return
    }
    // A file system error names the file, with the folder the server keeps its documents in, and
    // a client has no use for where that is on this computer: the detail goes to the server's own
    // log, and the answer gives the error's code alone.
    console.error(`Server error on ${req.method} ${pathname}:`, error)
    const code = typeof error?.code === 'string' ? error.code : 'EINTERNAL'
    sendJson(res, 500, {
      success: false,
      code,
      message: `The storage server could not complete the request (${code}).`,
    })
  }
})

server.listen(PORT, () => {
  console.log(`practicaldocs-server running on http://localhost:${PORT}`)
})
