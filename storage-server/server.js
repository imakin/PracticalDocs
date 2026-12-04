import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  listDocuments,
  readDocumentAsset,
  readDocumentFolder,
  recoverDocuments,
  removeDocument,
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
      try {
        resolve(body ? JSON.parse(body) : {})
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
 * The folder in data/ a request names, or null for a name that is refused. A document is a
 * folder directly inside data/, so its name may not be empty, nor dots alone, nor hold a path
 * separator or a NUL: ".." used to be let through, and a save or a load of it reached the folder
 * above data/. Checked as sent, and again once cleaned, because the cleaning turns other
 * characters into underscores and then drops those at either end, so that "..~" came out as
 * "..". A name that cleans to nothing is refused too, where it used to stand for the document
 * "file-identifier".
 */
function documentName(input) {
  let str = String(input ?? '').trim()
  if (str === '测试文档') str = 'file-identifier'
  if (!str || ONLY_DOTS.test(str) || SEPARATOR_OR_NUL.test(str)) return null
  const cleaned = str
    .replaceAll(/[^a-zA-Z0-9_\-\.]/g, '_')
    .replaceAll(/_+/g, '_')
    .replaceAll(/^_+|_+$/g, '')
  return cleaned && !ONLY_DOTS.test(cleaned) ? cleaned : null
}

// A picture's name in the route that serves it: a file name in the document's assets folder, by the
// same rule.
const isPictureName = (name) =>
  Boolean(name) && !ONLY_DOTS.test(name) && !SEPARATOR_OR_NUL.test(name)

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

const REFUSED = 'a name may not be empty or dots alone, nor hold a path separator or a NUL'
const refuseName = (res, name) =>
  sendJson(res, 400, { success: false, message: `'${name ?? ''}' is refused: ${REFUSED}.` })

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res)

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  // Before the URL parser resolves it, and before any file is touched.
  if (hasDotSegment(req.url)) {
    refuseName(res, String(req.url).split(/[?#]/, 1)[0])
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

    // Save Document (Encrypted Multi-file by filename/id)
    if (req.method === 'POST' && pathname === '/api/documents/save') {
      const body = await parseRequestBody(req)
      const rawTitle = (body.title && body.title.trim() && body.title.trim() !== '测试文档') ? body.title.trim() : 'file-identifier'
      const requested = body.filename || body.id || rawTitle
      const filename = documentName(requested)
      if (!filename) {
        refuseName(res, requested)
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
      const name = documentName(decodeSegment(rawName))
      const assetName = decodeSegment(rawAsset)
      if (!name || !isPictureName(assetName)) {
        refuseName(res, name ? assetName : decodeSegment(rawName))
        return
      }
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
      const safeName = documentName(targetName)
      if (!safeName) {
        refuseName(res, targetName ?? fromPath)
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
      const requested = decodeSegment(pathname.replace('/api/documents/', ''))
      const docId = documentName(requested)
      if (!docId) {
        refuseName(res, requested)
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
    // A name documents.js refused, its second guard: the request's fault, not the server's.
    if (error?.code === 'EDOCUMENTNAME') {
      sendJson(res, 400, { success: false, message: error.message })
      return
    }
    console.error('Server error:', error)
    sendJson(res, 500, { success: false, message: error.message || 'Internal Server Error' })
  }
})

server.listen(PORT, () => {
  console.log(`practicaldocs-server running on http://localhost:${PORT}`)
})
