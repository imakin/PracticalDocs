import { resolveAssets } from '@/utils/document-assets'
import { extractDocumentHtml } from '@/utils/profile-stylesheet'

/**
 * A document folder of a storage server, read as the snapshot the editor opens, with the sha256 of its
 * `document.html` for the toolbar to show a piece of. The Open dialog opens a document with this, and
 * Import Document... opens what it imported with it, so both open a folder the same way.
 *
 * `currentPage` is the page settings in effect, which fill what the stored ones leave out.
 */
export const loadServerDocument = async (baseUrl, name, currentPage) => {
  const response = await fetch(
    `${baseUrl}/api/documents/load?id=${encodeURIComponent(name)}`,
  )
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const data = await response.json()
  if (!data.success || !data.document) {
    throw new Error(data.message || 'Failed to load the document.')
  }
  const payload = data.document

  // Documents stored before this format carry a snapshot; the current one stores HTML and settings.
  // A stored document carries its own stylesheet. It must not reach the parser, or the CSS is
  // imported as document text.
  const content =
    payload.snapshot?.content ||
    payload.json ||
    (payload.html ? extractDocumentHtml(payload.html) : '') ||
    ''
  // Stored page settings can be incomplete, and older files carry none at all. Fill the gaps from
  // the settings already in effect rather than refusing to open the document.
  const storedPage = payload.pageSettings || payload.snapshot?.page || {}
  const current = JSON.parse(JSON.stringify(currentPage))
  const page = {
    ...current,
    ...storedPage,
    size: { ...current.size, ...(storedPage.size || {}) },
    margin: { ...current.margin, ...(storedPage.margin || {}) },
    watermark: { ...current.watermark, ...(storedPage.watermark || {}) },
  }
  const profiles =
    (Array.isArray(payload.profiles) && payload.profiles.length > 0
      ? payload.profiles
      : payload.snapshot?.profiles) || []

  const snapshot = {
    format: 'umodoc',
    formatVersion: 1,
    editorVersion: '11.0.4',
    savedAt: payload.savedAt || new Date().toISOString(),
    document: { title: payload.title || name },
    content,
    page,
    profiles,
    ...(payload.markdownStyles || payload.snapshot?.markdownStyles
      ? {
          markdownStyles:
            payload.markdownStyles || payload.snapshot.markdownStyles,
        }
      : {}),
  }
  // Media sits beside the document as ordinary files, referenced by a relative path. Point those at
  // the server this document just came from so the editor can fetch them.
  return {
    snapshot: resolveAssets(snapshot, baseUrl, payload.filename || name),
    // A server from before the field sends none, and then nothing is shown.
    checksum: data.documentSha256,
  }
}
