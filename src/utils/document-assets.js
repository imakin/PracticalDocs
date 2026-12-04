/**
 * Media lives beside the document as ordinary files. See AGENT/adr/0005-plain-document-folders.md.
 *
 * A document references an image as `./assets/gambar1.1.png`, which is a real relative path: opening
 * `document.html` straight from its folder in a browser renders it. The editor talks to the storage
 * server over HTTP, so the path is expanded to a URL on load and folded back on save.
 */
const MEDIA_ATTRIBUTES = ['src', 'poster', 'url']
export const ASSETS_PREFIX = './assets/'

// A picture's Reset All snapshot: its attributes as they were, a JSON string, in the editor's JSON
// as `initialAttrs` and in the saved HTML as `data-initial-attrs`. It names the picture it started as,
// which after a crop is no longer the picture shown.
const SNAPSHOT_ATTRIBUTE = 'initialAttrs'
const SNAPSHOT_HTML = /\sdata-initial-attrs="([^"]*)"/g

const parseSnapshot = (text) => {
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

const decodeHtmlAttribute = (text) =>
  text
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&nbsp;', '\u00a0')
    .replaceAll('&amp;', '&')

const htmlSnapshots = (html) =>
  typeof html === 'string'
    ? [...html.matchAll(SNAPSHOT_HTML)]
        .map((match) => parseSnapshot(decodeHtmlAttribute(match[1])))
        .filter(Boolean)
    : []

// Bytes of everything uploaded this session, so a save can carry what the folder does not yet hold.
const uploaded = new Map()

// A blob url ends at a quote, a space or a backslash, and at `&`: inside an HTML attribute the quotes
// around it are written `&quot;`. No blob url holds an `&`.
const BLOB_URL = /blob:[^"'\s\\&]+/g

const toHex = (buffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')

export const hashBytes = async (bytes) =>
  toHex(await crypto.subtle.digest('SHA-256', bytes))

/** Keeps a name usable as a filename without making it unrecognisable to a person. */
export const safeAssetName = (input, fallback = 'asset') => {
  const base = String(input || '')
    .split(/[\\/]/)
    .pop()
    .replaceAll(/[^a-zA-Z0-9._-]/g, '_')
    .replaceAll(/_+/g, '_')
    .replace(/^[._]+/, '')
  return base || fallback
}

export const assetPath = (name) => `${ASSETS_PREFIX}${encodeURIComponent(name)}`

export const parseAssetPath = (value) => {
  const match = String(value || '').match(/^\.?\/?assets\/([^/?#]+)$/)
  return match ? decodeURIComponent(match[1]) : null
}

export const assetUrl = (baseUrl, documentId, name) =>
  `${baseUrl}/api/documents/${encodeURIComponent(documentId)}/assets/${encodeURIComponent(name)}`

/**
 * The server a Server API URL points at, as the part before `/api/documents/save`.
 *
 * One rule for both directions: the Open dialog builds image urls on this base, and a save compares
 * those urls against it. Two derivations would let a document opened and saved on the same server
 * look as if it had moved.
 */
export const serverBaseUrl = (saveUrl) =>
  String(saveUrl || '').replace(/\/api\/documents\/save\/?$/, '')

// The same server written two ways - a trailing slash, a host in capitals - is the same server.
const normaliseBase = (base) => {
  try {
    const url = new URL(base)
    return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    return String(base || '').replace(/\/+$/, '')
  }
}

// The server and the document the url belongs to are both part of the answer, not just the
// filename. A save under a second name, or to a second server, has to know that the bytes it is
// pointing at live in a folder it is not writing.
const parseAssetUrl = (value) => {
  const text = String(value || '')
  const match = text.match(/\/api\/documents\/([^/]+)\/assets\/([^/?#]+)$/)
  return match
    ? {
        base: text.slice(0, match.index),
        documentId: decodeURIComponent(match[1]),
        name: decodeURIComponent(match[2]),
      }
    : null
}

/** Reads an uploaded file once and remembers it under the object URL the editor will carry. */
export const registerUpload = async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const url = URL.createObjectURL(file)
  uploaded.set(url, {
    sha256: await hashBytes(bytes),
    bytes,
    name: safeAssetName(file.name, `asset-${Date.now()}`),
    type: file.type || 'application/octet-stream',
  })
  return { url, name: file.name, type: file.type, size: file.size }
}

export const forgetUploads = () => uploaded.clear()

const toBase64 = (bytes) => {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/**
 * Bytes for a blob URL this session never registered.
 *
 * Documents written before media was stored carry blob URLs from an older session. While that tab is
 * still open the object is still readable, so a save can rescue the image instead of writing another
 * dead reference. If the object is gone the fetch fails and the guard reports it.
 */
const rescueBlob = async (url) => {
  try {
    const response = await fetch(url)
    if (!response.ok) {
      return null
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length === 0) {
      return null
    }
    const type = response.headers.get('content-type') || 'application/octet-stream'
    const extension = type.split('/')[1]?.split(';')[0] || 'bin'
    return {
      sha256: await hashBytes(bytes),
      bytes,
      name: `rescued-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${extension}`,
      type,
    }
  } catch {
    return null
  }
}

const eachString = (value, visit) => {
  if (typeof value === 'string') {
    visit(value)
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item) => eachString(item, visit))
    return
  }
  if (value && typeof value === 'object') {
    Object.values(value).forEach((item) => eachString(item, visit))
  }
}

const mapStrings = (value, transform) => {
  if (typeof value === 'string') {
    return transform(value)
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapStrings(item, transform))
  }
  if (!value || typeof value !== 'object') {
    return value
  }
  const next = {}
  for (const [key, item] of Object.entries(value)) {
    next[key] = mapStrings(item, transform)
  }
  return next
}

const describeSource = (value) => {
  const raw = String(value || '')
  if (!raw) {
    return null
  }
  const relative = parseAssetPath(raw)
  if (relative) {
    return { name: relative, bytes: null }
  }
  const held = uploaded.get(raw)
  if (held) {
    return { name: held.name, type: held.type, bytes: held.bytes, sha256: held.sha256 }
  }
  const fromUrl = parseAssetUrl(raw)
  return fromUrl
    ? {
        name: fromUrl.name,
        bytes: null,
        url: raw,
        base: fromUrl.base,
        documentId: fromUrl.documentId,
      }
    : null
}

/**
 * Bytes for an image the page is only holding a url to.
 *
 * `uploaded` is per page load, so after a reload the images of an opened document are urls into
 * that document's folder and nothing in the page has their bytes. Saving under a second name then
 * sent the names alone, and the server could only look in the new folder, where they were not:
 * the image was lost. Fetching the url it is already displaying costs one request and is the only
 * copy available.
 */
const fetchAssetBytes = async (url) => {
  try {
    const response = await fetch(url)
    if (!response.ok) {
      return null
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length === 0) {
      return null
    }
    return {
      bytes,
      type: response.headers.get('content-type') || 'application/octet-stream',
      sha256: await hashBytes(bytes),
    }
  } catch {
    return null
  }
}

const collectMediaSources = (payload) => {
  const sources = new Set()
  const fromAttributes = (value) => {
    if (Array.isArray(value)) {
      value.forEach(fromAttributes)
      return
    }
    if (!value || typeof value !== 'object') {
      return
    }
    for (const [key, item] of Object.entries(value)) {
      if (MEDIA_ATTRIBUTES.includes(key) && typeof item === 'string') {
        sources.add(item)
      } else if (key === SNAPSHOT_ATTRIBUTE && typeof item === 'string') {
        fromAttributes(parseSnapshot(item))
      } else {
        fromAttributes(item)
      }
    }
  }
  fromAttributes(payload.json)
  fromAttributes(payload.snapshot)
  for (const snapshot of htmlSnapshots(payload.html)) {
    fromAttributes(snapshot)
  }
  for (const match of String(payload.html || '').matchAll(
    /\s(?:src|poster|url)="([^"]*)"/g,
  )) {
    sources.add(match[1])
  }
  return [...sources]
}

const collectBlobUrls = (payload) => {
  const urls = new Set()
  const scan = (text) => {
    for (const match of text.matchAll(BLOB_URL)) {
      urls.add(match[0])
    }
  }
  eachString(payload.json, scan)
  eachString(payload.snapshot, scan)
  eachString(payload.html, scan)
  return [...urls]
}

/**
 * A Reset All snapshot whose picture is a blob nothing can read any more is dropped from the save.
 *
 * Such a picture cannot be saved, and a snapshot naming it stopped the whole save: "media file(s)
 * could not be prepared". Losing the snapshot costs Reset All for that one picture, which is told to
 * the console, not to the writer, since there is nothing the writer can do about it. Called after the
 * blobs still readable have been rescued into `uploaded`.
 */
const isDeadBlob = (value) =>
  typeof value === 'string' && value.startsWith('blob:') && !uploaded.has(value)

const deadSnapshotPicture = (snapshot) =>
  snapshot && MEDIA_ATTRIBUTES.map((key) => snapshot[key]).find(isDeadBlob)

const warnDroppedSnapshot = (picture) =>
  console.warn(
    `Reset All's snapshot of a picture was left out of the save: the picture it started as (${picture}) can no longer be read. That picture can no longer be reset to it.`,
  )

const dropDeadSnapshots = (payload) => {
  const dropped = new Set()
  const fromValue = (value) => {
    if (Array.isArray(value)) {
      return value.map(fromValue)
    }
    if (!value || typeof value !== 'object') {
      return value
    }
    const next = {}
    for (const [key, item] of Object.entries(value)) {
      if (key === SNAPSHOT_ATTRIBUTE && typeof item === 'string') {
        const dead = deadSnapshotPicture(parseSnapshot(item))
        if (dead) {
          dropped.add(dead)
          next[key] = null
          continue
        }
      }
      next[key] = fromValue(item)
    }
    return next
  }
  const html =
    typeof payload.html === 'string'
      ? payload.html.replace(SNAPSHOT_HTML, (whole, value) => {
          const dead = deadSnapshotPicture(
            parseSnapshot(decodeHtmlAttribute(value)),
          )
          if (!dead) {
            return whole
          }
          dropped.add(dead)
          return ''
        })
      : payload.html
  dropped.forEach(warnDroppedSnapshot)
  return {
    ...payload,
    json: fromValue(payload.json),
    snapshot: fromValue(payload.snapshot),
    html,
  }
}

/**
 * Folds every media source back to `./assets/<name>` and lists what the save has to carry.
 *
 * Bytes are attached for sources this session holds, and for an image whose only copy is in another
 * folder - that one is fetched, because a folder cannot be written from a file that is not in it. An
 * image already in the folder being written is named alone, so an unchanged one still survives
 * autosave without travelling.
 *
 * "The folder being written" is a server **and** a document. Comparing the document alone sent a
 * document opened from one server and saved under the same name to another with names and no
 * bytes: the second server looked in its own folder, found none of them, and the writer was told
 * fifteen images could not be stored. Bytes are left behind only when the url is certainly on the
 * server being written to and in the folder being written; anything less certain carries them,
 * because an image sent twice costs a request and an image not sent is lost.
 *
 * @param payload the document about to be saved
 * @param destination `{ documentId, serverUrl }`: the folder and the Server API URL being saved to
 */
export const collectAssets = async (payload, destination = {}) => {
  const { documentId = null, serverUrl = null } = destination || {}
  const destinationBase = serverUrl ? normaliseBase(serverBaseUrl(serverUrl)) : null
  const alreadyThere = (found) =>
    destinationBase !== null &&
    found.documentId === documentId &&
    normaliseBase(found.base) === destinationBase

  for (const url of collectBlobUrls(payload)) {
    if (uploaded.has(url)) {
      continue
    }
    const rescued = await rescueBlob(url)
    if (rescued) {
      uploaded.set(url, rescued)
    }
  }
  const saving = dropDeadSnapshots(payload)

  const assets = new Map()
  const replacements = new Map()
  const takenBy = new Map()
  // One picture's bytes are stored once, under the first name they came with, however many sources
  // name them: a picture and its Reset All snapshot are often the same picture under two addresses.
  const nameOfBytes = new Map()

  for (const source of collectMediaSources(saving)) {
    const found = describeSource(source)
    if (!found) {
      continue
    }
    // The folder being written to is not certainly the one holding these bytes, so they are carried.
    if (!found.bytes && found.url && !alreadyThere(found)) {
      const fetched = await fetchAssetBytes(found.url)
      if (fetched) {
        found.bytes = fetched.bytes
        found.type = found.type || fetched.type
        found.sha256 = found.sha256 || fetched.sha256
      }
    }
    if (found.sha256 && nameOfBytes.has(found.sha256)) {
      replacements.set(source, assetPath(nameOfBytes.get(found.sha256)))
      continue
    }
    // Two different images can arrive under one name; the second gets a suffix so neither is lost.
    let name = safeAssetName(found.name)
    const identity = found.sha256 || name
    if (takenBy.has(name) && takenBy.get(name) !== identity) {
      const dot = name.lastIndexOf('.')
      const stem = dot > 0 ? name.slice(0, dot) : name
      const extension = dot > 0 ? name.slice(dot) : ''
      let attempt = 2
      while (takenBy.has(`${stem}-${attempt}${extension}`)) {
        attempt += 1
      }
      name = `${stem}-${attempt}${extension}`
    }
    takenBy.set(name, identity)
    if (found.sha256) {
      nameOfBytes.set(found.sha256, name)
    }

    const existing = assets.get(name)
    if (!existing) {
      assets.set(name, {
        name,
        type: found.type,
        sha256: found.sha256,
        data: found.bytes ? toBase64(found.bytes) : undefined,
      })
    } else if (found.bytes && !existing.data) {
      existing.data = toBase64(found.bytes)
    }
    replacements.set(source, assetPath(name))
  }

  const fold = (text) => {
    let next = text
    for (const [source, target] of replacements) {
      if (next.includes(source)) {
        next = next.split(source).join(target)
      }
    }
    return next
  }

  return {
    json: mapStrings(saving.json, fold),
    snapshot: mapStrings(saving.snapshot, fold),
    html: typeof saving.html === 'string' ? fold(saving.html) : saving.html,
    assets: [...assets.values()],
  }
}

/** Expands relative asset paths into URLs this editor can fetch from the server it loaded from. */
export const resolveAssets = (value, baseUrl, documentId) =>
  mapStrings(value, (text) =>
    // An asset name never holds `&` (`safeAssetName`), and inside an HTML attribute a JSON string's
    // closing quote is `&quot;`: the name stops there.
    text.replace(/\.?\/?assets\/([^"'?#\s\\)&]+)/g, (whole, name) =>
      whole.startsWith('./assets/') || whole.startsWith('assets/') || whole.startsWith('/assets/')
        ? assetUrl(baseUrl, documentId, decodeURIComponent(name))
        : whole,
    ),
  )

/** A blob url reaching a save means the asset pipeline failed and bytes are about to be lost. */
export const findUnresolvedMedia = (payload) => {
  const found = new Set()
  const scan = (text) => {
    for (const match of text.matchAll(BLOB_URL)) {
      found.add(match[0])
    }
  }
  eachString(payload.json, scan)
  eachString(payload.snapshot, scan)
  eachString(payload.html, scan)
  return [...found]
}
