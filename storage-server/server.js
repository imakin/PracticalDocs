import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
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
