<template>
  <!--
    This component carries the Open & Load dialog and nothing else. It had a toolbar button of its
    own, next to Save to JSON, and both were dropped: opening and saving are reached from the one
    status control at the top right, which already offered Open Document and New Document. The
    dialog is teleported to the editor container, so a component that renders only this leaves no
    gap in the toolbar.
  -->
  <modal
    :visible="loadDialogVisible"
    header="Open & Load Document"
    width="680px"
    :confirm-btn="null"
    cancel-btn="Close"
    @confirm="closeLoadDialog"
    @close="closeLoadDialog"
  >
    <t-tabs v-model="activeTab">
      <t-tab-panel value="server" label="From Server (practicaldocs-server)">
        <div style="margin-top: 16px;">
          <div style="display: flex; gap: 8px; margin-bottom: 12px;">
            <t-input v-model="searchQuery" placeholder="Search filename or title..." clearable />
            <t-button theme="default" variant="outline" @click="fetchServerDocuments">
              Refresh List
            </t-button>
          </div>

          <div v-if="loadingServerDocs" style="padding: 24px; text-align: center;">
            <t-loading text="Loading server document list..." size="small" />
          </div>

          <div v-else-if="filteredDocuments.length === 0" style="padding: 24px; text-align: center; color: var(--pdoc-text-color-muted, #999);">
            No documents stored on the server yet.
          </div>

          <t-list v-else stripe size="small" style="max-height: 320px; overflow-y: auto;">
            <t-list-item v-for="doc in filteredDocuments" :key="doc.id">
              <template #content>
                <div style="display: flex; flex-direction: column;">
                  <strong style="font-size: 14px;">{{ doc.title || doc.filename }}</strong>
                  <span style="font-size: 12px; color: var(--pdoc-text-color-muted, #888);">
                    Folder: <code>{{ doc.filename }}</code> &bull; Saved: {{ formatDate(doc.savedAt) }}
                  </span>
                </div>
              </template>
              <template #action>
                <div style="display: flex; gap: 8px;">
                  <t-button theme="primary" size="small" @click="loadDocumentFromServer(doc)">
                    Open Document
                  </t-button>
                  <t-button theme="danger" variant="text" size="small" @click="deleteDocumentFromServer(doc)">
                    Delete
                  </t-button>
                </div>
              </template>
            </t-list-item>
          </t-list>
        </div>
      </t-tab-panel>

      <t-tab-panel value="local" label="From Local File (.json / .umodoc)">
        <div style="padding: 24px; text-align: center;">
          <p style="margin-bottom: 16px; color: var(--pdoc-text-color-muted, #666);">
            Select a document file <code>.practicaldocs.json</code> from your computer to open.
          </p>
          <t-button theme="primary" size="large" @click="fileInput?.click()">
            Choose Document File...
          </t-button>
        </div>
      </t-tab-panel>
    </t-tabs>

    <input
      ref="fileInput"
      type="file"
      accept=".json,application/json,.umodoc"
      hidden
      data-testid="open-json-input"
      @change="openSelectedFile"
    />
  </modal>
</template>

<script setup>
import { useDocumentDialogs } from '@/composables/document-dialogs'
import { serverBaseUrl } from '@/utils/document-assets'
import { loadServerDocument } from '@/utils/load-from-server'

const openDocumentFile = inject('openDocumentFile')
const pageOptions = inject('page')
const container = inject('container')
const fileInput = ref(null)

const { loadDialogVisible, closeLoadDialog } = useDocumentDialogs()
let activeTab = $ref('server')
let searchQuery = $ref('')
let loadingServerDocs = $ref(false)
let serverDocuments = $ref([])

// The same rule the save compares image urls with, so a document opened and saved on one server is
// recognised as staying there.
const getServerBaseUrl = () =>
  serverBaseUrl(
    localStorage.getItem('practicaldocs:server-url') ||
      'http://localhost:3001/api/documents/save',
  )

const formatDate = (isoString) => {
  if (!isoString) return '-'
  try {
    return new Date(isoString).toLocaleString('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
  } catch {
    return isoString
  }
}

const filteredDocuments = computed(() => {
  if (!searchQuery) return serverDocuments
  const q = searchQuery.toLowerCase()
  return serverDocuments.filter(
    (d) =>
      (d.title && d.title.toLowerCase().includes(q)) ||
      (d.filename && d.filename.toLowerCase().includes(q)),
  )
})

const fetchServerDocuments = async () => {
  loadingServerDocs = true
  try {
    const baseUrl = getServerBaseUrl()
    const response = await fetch(`${baseUrl}/api/documents/list`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    if (data.success && Array.isArray(data.documents)) {
      serverDocuments = data.documents
    } else {
      serverDocuments = []
    }
  } catch (err) {
    console.error('Failed to list server documents:', err)
    serverDocuments = []
  } finally {
    loadingServerDocs = false
  }
}

// The list is fetched when the dialog opens rather than by whoever opens it, so every caller
// gets a current list without having to know to ask for one.
watch(loadDialogVisible, (visible) => {
  if (visible) {
    fetchServerDocuments()
  }
})

const loadDocumentFromServer = async (doc) => {
  try {
    const baseUrl = getServerBaseUrl()
    const name = doc.filename || doc.id
    const { snapshot, checksum } = await loadServerDocument(baseUrl, name, pageOptions.value)
    // The sha256 of the server's document.html, for the toolbar to show a piece of.
    await openDocumentFile(snapshot, { checksum })
    closeLoadDialog()
  } catch (err) {
    console.error('Failed to load document from server:', err)
    useMessage('error', {
      attach: container,
      content: `Failed to load the document: ${err.message}`,
      placement: 'bottom',
    })
  }
}

const deleteDocumentFromServer = async (doc) => {
  try {
    const baseUrl = getServerBaseUrl()
    const response = await fetch(`${baseUrl}/api/documents/${encodeURIComponent(doc.filename || doc.id)}`, {
      method: 'DELETE',
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    await fetchServerDocuments()
  } catch (err) {
    console.error('Failed to delete document:', err)
  }
}

const openSelectedFile = async (event) => {
  const input = event.target
  const file = input.files?.[0]
  if (file) {
    await openDocumentFile(file)
    closeLoadDialog()
  }
  input.value = ''
}
</script>
