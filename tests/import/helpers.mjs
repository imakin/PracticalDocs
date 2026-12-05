/**
 * What the import tests share: the fixtures, a reading of the HTML an import produced, and whether
 * LibreOffice is there for the .doc fixtures.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { DOMParser } from '@xmldom/xmldom'

import { importDocument } from '../../tools/import/index.mjs'

export const ED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const FIXTURES = path.join(ED, 'tests', 'import', 'fixtures')
export const fixture = (name, format) => path.join(FIXTURES, `${name}.${format}`)

// Looked up on the PATH rather than run: LibreOffice started without a profile of its own would
// make one in the user's home folder.
const onPath = (program) =>
  path.isAbsolute(program)
    ? fs.existsSync(program)
    : (process.env.PATH || '').split(path.delimiter).some((dir) => dir && fs.existsSync(path.join(dir, program)))
export const hasSoffice = onPath(process.env.SOFFICE || 'soffice')

export const FORMATS = ['docx', 'odt', 'doc']
/** A .doc is read through LibreOffice; without it, its tests are skipped and say why. */
export const skipDoc = (format) => (format === 'doc' && !hasSoffice ? 'LibreOffice (soffice) is not installed' : false)

const cache = new Map()
/** Each fixture is imported once per test file. */
export const imported = (name, format) => {
  const key = `${name}.${format}`
  if (!cache.has(key)) cache.set(key, importDocument(fixture(name, format)))
  return cache.get(key)
}

/** The blocks of an import's document.html, as a DOM to read. */
export const read = (result) => {
  const body = result.html.slice(result.html.indexOf('<div class="pdoc-document">'))
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${body}</body></html>`, 'text/html')
  const all = (tag, root = doc) => [...root.getElementsByTagName(tag)]
  const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim()
  const cls = (el) => (el?.getAttribute('class') || '').split(/\s+/)
  const style = (el) => el?.getAttribute('style') || ''
  const inNotes = (el) => {
    for (let node = el; node; node = node.parentNode) {
      if (node.tagName?.toLowerCase() === 'ol' && cls(node).includes('pdoc-node-footnotes')) return true
    }
    return false
  }
  return { doc, all, text, cls, style, inNotes }
}

export const reportKeys = (result) => result.report.map((entry) => entry.key).sort()
