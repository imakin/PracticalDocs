import { DOMParser } from '@xmldom/xmldom'
import { strFromU8, unzipSync } from 'fflate'

/** The parts of a zip package by their path, as bytes. */
export const unzip = (bytes) => unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))

export const partText = (parts, name) => (parts[name] ? strFromU8(parts[name]) : null)

/** An XML part as a document, or null when the package does not have it. */
export const parseXml = (text) => {
  if (text === null || text === undefined) return null
  // A part that is not well-formed is an error of the file, not something to guess around.
  const errors = []
  const doc = new DOMParser({
    onError: (level, message) => {
      if (level !== 'warning') errors.push(message)
    },
  }).parseFromString(text, 'application/xml')
  if (errors.length) {
    throw new Error(`The file holds XML that cannot be read: ${errors[0]}`)
  }
  return doc
}

export const partXml = (parts, name) => parseXml(partText(parts, name))

const isElement = (node) => node && node.nodeType === 1

/** The child elements of `el`, all of them or those with this namespace and local name. */
export const kids = (el, ns, name) => {
  const out = []
  if (!el) return out
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (!isElement(node)) continue
    if (ns && node.namespaceURI !== ns) continue
    if (name && node.localName !== name) continue
    out.push(node)
  }
  return out
}

export const kid = (el, ns, name) => {
  if (!el) return null
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (isElement(node) && node.namespaceURI === ns && node.localName === name) return node
  }
  return null
}

/** The first descendant with this namespace and local name, in document order. */
export const find = (el, ns, name) => {
  if (!el) return null
  const list = el.getElementsByTagNameNS(ns, name)
  return list.length ? list.item(0) : null
}

export const findAll = (el, ns, name) => {
  if (!el) return []
  const list = el.getElementsByTagNameNS(ns, name)
  const out = []
  for (let i = 0; i < list.length; i += 1) out.push(list.item(i))
  return out
}

/** An attribute by namespace and local name, or null. */
export const attr = (el, ns, name) => {
  if (!el) return null
  return el.hasAttributeNS(ns, name) ? el.getAttributeNS(ns, name) : null
}

export const is = (el, ns, name) => isElement(el) && el.namespaceURI === ns && el.localName === name

export const textOf = (el) => (el ? el.textContent || '' : '')

/** Which format the bytes are, from their contents rather than a file name. */
export const sniffFormat = (bytes) => {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (b.length >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) {
    // A compound file is also what Excel and PowerPoint wrote, and what a password-protected .docx
    // is: only one holding a WordDocument stream is a Word document.
    const name = Buffer.from('WordDocument', 'utf16le')
    if (Buffer.from(b.buffer, b.byteOffset, b.length).includes(name)) return 'doc'
    return null
  }
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b) {
    let parts
    try {
      parts = unzip(b)
    } catch {
      return null
    }
    if (parts['word/document.xml']) return 'docx'
    const mimetype = parts.mimetype ? strFromU8(parts.mimetype).trim() : ''
    if (mimetype === 'application/vnd.oasis.opendocument.text') return 'odt'
    return null
  }
  return null
}
