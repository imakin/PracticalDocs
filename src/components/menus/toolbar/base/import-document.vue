<template>
  <!--
    Import Document...: a Word (.docx, .doc) or OpenDocument (.odt) file is sent to the storage server the
    editor saves to, which imports it as a document folder (POST /api/documents/import, with
    tools/import's own code). Then the folder is opened as Open Document... opens one, and a report
    says what the import dropped, changed or estimated. The button is Import Document... in the save
    status popup, beside Open Document...; this component holds the file chooser and the dialogs.
  -->
  <input
    ref="fileInput"
    type="file"
    :accept="ACCEPT"
    hidden
    data-testid="import-document-input"
    @change="fileChosen"
  />

  <modal
    :visible="stage === 'working'"
    header="Importing Document"
    width="480px"
    :footer="false"
    :close-btn="false"
    :close-on-esc-keydown="false"
    :close-on-overlay-click="false"
  >
    <div class="pdoc-import-working" data-testid="import-progress">
      <t-loading size="small" />
      <span>Importing {{ fileName }} on {{ serverHost }}...</span>
    </div>
    <p class="pdoc-import-note">
      The server reads the file and lays out its pages. A .doc file, or one with
      drawings, takes longer.
    </p>
  </modal>

  <modal
    :visible="stage === 'taken'"
    header="A Document with This Name Exists"
    width="540px"
    @close="cancel"
  >
    <div class="pdoc-import-taken" data-testid="import-taken">
      <p>{{ taken?.message }}</p>
      <p v-if="taken?.replaceable">
        Replace it with {{ fileName }}, or import the file as a copy under
        another title.
      </p>
      <p v-else>Import the file as a copy under another title.</p>
      <div class="pdoc-import-field">
        <div class="pdoc-import-label">Title of the copy:</div>
        <t-input
          v-model="copyTitle"
          size="small"
          data-testid="import-copy-title"
        />
        <div class="pdoc-import-hint">
          Saved in the folder <code>{{ copyName }}</code>
        </div>
      </div>
    </div>
    <template #footer>
      <div class="pdoc-import-buttons">
        <t-button theme="default" variant="outline" @click="cancel"
          >Cancel</t-button
        >
        <t-button
          theme="danger"
          variant="outline"
          :disabled="!taken?.replaceable"
          @click="replace"
        >
          Replace
        </t-button>
        <t-button
          theme="primary"
          :disabled="!copyTitle.trim()"
          @click="importCopy"
        >
          Import as a Copy
        </t-button>
      </div>
    </template>
  </modal>

  <modal
    :visible="stage === 'report'"
    header="Import Report"
    width="620px"
    :cancel-btn="null"
    confirm-btn="Close"
    @confirm="close"
    @close="close"
  >
    <div class="pdoc-import-report" data-testid="import-report">
      <p>
        {{ fileName }} was imported as "{{ result?.title }}", in the folder
        <code>{{ result?.name }}</code> on {{ serverHost }}.
      </p>
      <p v-if="opened">
        It is open in the editor, and Save writes back to that folder.
      </p>
      <p v-else>It was not opened. Open it with Open Document...</p>
      <p>{{ countsText }}</p>
      <template v-if="result?.report?.length">
        <div class="pdoc-import-label">Dropped, changed or estimated:</div>
        <ul class="pdoc-import-losses">
          <li
            v-for="entry in result.report"
            :key="entry.key"
            :data-key="entry.key"
          >
            {{ entry.message }}: {{ entry.count }}
            <template v-if="entry.first && !(entry.places?.length > 1)">
              (at {{ entry.first }})
            </template>
            <ul v-if="entry.places?.length > 1">
              <li v-for="place in entry.places.slice(0, PLACES)" :key="place">
                {{ place }}
              </li>
              <li v-if="entry.places.length > PLACES">
                and {{ entry.places.length - PLACES }} more
              </li>
            </ul>
          </li>
        </ul>
      </template>
      <p v-else>Nothing was dropped or changed.</p>
    </div>
  </modal>

  <modal
    :visible="stage === 'failed'"
    header="The File Was Not Imported"
    width="520px"
    :cancel-btn="null"
    confirm-btn="Close"
    @confirm="close"
    @close="close"
  >
    <p class="pdoc-import-failed" data-testid="import-failed">{{ failure }}</p>
  </modal>
</template>

<script setup>
import { serverBaseUrl } from '@/utils/document-assets'
import { loadServerDocument } from '@/utils/load-from-server'
import { storedFilename } from '@/utils/save-to-server'

const ACCEPT = [
  '.docx',
  '.odt',
  '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.oasis.opendocument.text',
  'application/msword',
].join(',')
// Places listed under one entry of the report; the command line's --json lists them all.
const PLACES = 20

const openDocumentFile = inject('openDocumentFile')
const pageOptions = inject('page')
const fileInput = ref(null)

// '', 'working', 'taken', 'report' or 'failed': one dialog at a time.
let stage = $ref('')
let fileName = $ref('')
let serverBase = $ref('')
let taken = $ref(null)
let copyTitle = $ref('')
let result = $ref(null)
let opened = $ref(false)
let failure = $ref('')

// The server Open Document... reads and Save writes to: the first Server API URL. A second server
// gets the document at its first Save, as every save writes to both.
const currentServerBase = () =>
  serverBaseUrl(
    localStorage.getItem('practicaldocs:server-url') ||
      'http://localhost:3001/api/documents/save',
  )
const serverHost = computed(() => {
  try {
    return new URL(serverBase).host
  } catch {
    return serverBase
  }
})
const copyName = computed(() => storedFilename(copyTitle))

const plural = (n, word, words = `${word}s`) => `${n} ${n === 1 ? word : words}`
const countsText = computed(() => {
  const c = result?.counts
  if (!c) return ''
  return `${[
    plural(c.headings, 'heading'),
    plural(c.paragraphs, 'paragraph'),
    plural(c.tables, 'table'),
    plural(c.pictures, 'picture'),
    plural(c.equations, 'equation'),
    plural(c.charts, 'chart'),
    plural(c.textBoxes, 'text box', 'text boxes'),
    plural(c.footnotes, 'footnote'),
    plural(c.pageBreaks, 'page break'),
  ].join(', ')}.`
})

/** Opens the file chooser; the toolbar's Import Document... button calls it. */
const choose = () => {
  if (stage === 'working') return
  fileInput.value.value = ''
  fileInput.value.click()
}
defineExpose({ choose })

const fail = (message) => {
  failure = message
  stage = 'failed'
}

const send = async (query, body = null) => {
  stage = 'working'
  let response
  let answer = null
  try {
    response = await fetch(`${serverBase}/api/documents/import?${query}`, {
      method: 'POST',
      headers: body ? { 'Content-Type': 'application/octet-stream' } : {},
      body,
    })
    answer = await response.json().catch(() => null)
  } catch (error) {
    // The address is in the message: the commonest failure is a URL this page cannot reach.
    fail(`The server at ${serverBase} could not be reached: ${error.message}`)
    return
  }
  if (response.status === 409 && answer?.held) {
    taken = answer
    copyTitle = answer.suggestedTitle || ''
    stage = 'taken'
    return
  }
  if (!response.ok || !answer?.success) {
    fail(answer?.message || `The server answered HTTP ${response.status}.`)
    return
  }
  result = answer
  stage = ''
  // Opened as Open Document... opens a folder: asking first when the open document has unsaved
  // changes, which the writer may decline.
  try {
    const { snapshot, checksum } = await loadServerDocument(
      serverBase,
      answer.name,
      pageOptions.value,
    )
    opened = Boolean(await openDocumentFile(snapshot, { checksum }))
  } catch (error) {
    console.error('Failed to open the imported document:', error)
    opened = false
  }
  stage = 'report'
}

const fileChosen = async (event) => {
  const chosen = event.target.files?.[0]
  event.target.value = ''
  if (!chosen) return
  fileName = chosen.name
  serverBase = currentServerBase()
  await send(`file=${encodeURIComponent(chosen.name)}`, chosen)
}

const replace = () => send(`held=${encodeURIComponent(taken.held)}&replace=1`)
const importCopy = () =>
  send(
    `held=${encodeURIComponent(taken.held)}&title=${encodeURIComponent(copyTitle.trim())}`,
  )
// The server drops a held import after a while, or when others are held.
const cancel = () => {
  taken = null
  stage = ''
}
const close = () => {
  stage = ''
}
</script>

<style lang="less" scoped>
.pdoc-import-working {
  display: flex;
  align-items: center;
  gap: 10px;
}
.pdoc-import-note,
.pdoc-import-hint {
  margin-top: 8px;
  color: var(--pdoc-text-color-muted, #666);
  font-size: 12px;
}
.pdoc-import-taken p,
.pdoc-import-report p {
  margin: 0 0 8px;
}
.pdoc-import-field {
  margin-top: 12px;
}
.pdoc-import-label {
  margin-bottom: 4px;
  font-weight: 600;
}
.pdoc-import-buttons {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.pdoc-import-losses {
  margin: 0;
  padding-left: 20px;
  max-height: 280px;
  overflow-y: auto;
  ul {
    padding-left: 16px;
  }
}
</style>
