<template>
  <t-config-provider
    :key="options.editorKey"
    :global-config="{
      ...localeConfig[locale],
      classPrefix: 'pdoc',
    }"
  >
    <div
      :id="container.substr(1)"
      class="pdoc-editor-container"
      :class="{
        'toolbar-classic': isRecord($toolbar) && $toolbar.mode === 'classic',
        'toolbar-ribbon': isRecord($toolbar) && $toolbar.mode === 'ribbon',
        'preview-mode': page.preview?.enabled,
        'laser-pointer': page.preview?.enabled && page.preview?.laserPointer,
        'pdoc-editor-is-fullscreen': fullscreen,
        'pdoc-editor-is-typerwriter-runing': typeWriterIsRunning,
        'pdoc-skin-default': options.skin === 'default',
        'pdoc-skin-modern': options.skin === 'modern',
      }"
      :style="{
        height: options.height,
        zIndex: fullscreen ? options.fullscreenZIndex : 'unset',
      }"
    >
      <header class="pdoc-toolbar">
        <toolbar
          :key="toolbarKey"
          @menu-change="(event) => emits('changed:menu', event)"
        >
          <template
            v-for="item in options.toolbar?.menus"
            :key="item"
            #[`toolbar_${item}`]="slotProps"
          >
            <slot :name="`toolbar_${item}`" v-bind="slotProps" />
          </template>
        </toolbar>
      </header>
      <main class="pdoc-main">
        <container-page>
          <template #bubble_menu="slotProps">
            <slot name="bubble_menu" v-bind="slotProps" />
          </template>
        </container-page>
      </main>
      <footer class="pdoc-footer">
        <statusbar />
      </footer>
    </div>
  </t-config-provider>
</template>

<script setup>
import {
  isBoolean,
  isNumber,
  isRecord,
  isString,
} from '@tool-belt/type-predicates'
import { AllSelection } from '@tiptap/pm/state'
import domToImage from 'dom-to-image-more'
import { saveAs } from 'file-saver'
import enConfig from 'tdesign-vue-next/esm/locale/en_US'
import cnConfig from 'tdesign-vue-next/esm/locale/zh_CN'

import { REFERENCES_FIRST_PASS_META } from '@/extensions/document-references'
import { getTypewriterRunState } from '@/extensions/type-writer'
import { i18n } from '@/i18n'
import { propsOptions } from '@/options'
import { contentTransform } from '@/utils/content-transform'
import { consoleCopyright, version } from '@/utils/copyright'
import {
  createDocumentSnapshot,
  DocumentFileError,
  findBlobUrls,
  getDocumentFileName,
  parseDocumentFile,
  serializeDocumentSnapshot,
  validateDocumentSnapshot,
} from '@/utils/document-file'
import { sectionHeadings } from '@/utils/heading-scope'
import {
  addHistory,
  redoHistoryRecord,
  undoHistoryRecord,
} from '@/utils/history-record'
import { getOptions } from '@/utils/options'
import { defaultPageNumberSettings } from '@/utils/page-numbering'
import { ensureFontFamilyLoaded } from '@/utils/load-resource'
import { getSelectionNode, getSelectionText } from '@/utils/selection'
import { shortId } from '@/utils/short-id'
import { spellcheckKey } from '@/utils/spellcheck-mode'
import { getCurrentInstance } from 'vue'
const { toBlob, toJpeg, toPng } = domToImage

defineOptions({ name: 'PracticalDocs' })

// Props and Emits
const props = defineProps(propsOptions)
const emits = defineEmits([
  'beforeCreate',
  'created',
  'changed',
  'changed:selection',
  'changed:transaction',
  'changed:menu',
  'changed:toolbar',
  'changed:pageLayout',
  'changed:pageSize',
  'changed:pageOrientation',
  'changed:pageMargin',
  'changed:pageBackground',
  'changed:pageShowToc',
  'changed:pagePreview',
  'changed:pageZoom',
  'changed:pageWatermark',
  'changed:locale',
  'changed:theme',
  'changed:skin',
  'print',
  'focus',
  'blur',
  'paste',
  'drop',
  'delete',
  'saved',
  'destroy',
])
// 撤销重做的记录步骤
const historyRecords = ref({
  done: [], // 能撤销的记录数组
  undone: [], // 能重做的记录数组
  isUndoRedo: false, // 标记是否正在执行撤销/重做操作
  editorCount: 0,
})

const container = $ref(`#pdoc-editor-${shortId(4)}`)
const defaultOptions = inject('defaultOptions', {})
const options = ref(getOptions(props, defaultOptions))
const editor = ref(null)
const savedAt = ref(null)
// Whether the document has changes no save has written: set by the first change, cleared only by a
// save that succeeded and took every change with it, or by opening a document. The status button says
// "Unsaved" while it is set; autosave tries again while it is set; opening another document asks
// first, and leaving the page gets the browser's own question. `savedAt` cannot tell it, as it is the
// time of the last save.
const unsavedChanges = ref(false)
// The sha256 of the `document.html` this editor last read or wrote on the server, or null for a
// document that has no such file: a new one never saved, or one opened from a file on this computer.
// The toolbar shows a piece of it, asked for by the writer so it is plain which document is open.
const documentChecksum = ref(null)
const page = ref({})
const blockMenu = ref(false)
const imageViewer = ref({ visible: false, current: null })
const searchReplace = ref(false)
const printing = ref(false)
const fullscreen = ref(false)
const exportFile = ref({ pdf: false, image: false })
const uploadFileMap = ref(new Map())
// const bookmark = ref(false)
const destroyed = ref(false)
const typeWriterIsRunning = ref(false)
/**
 * Whether the page is spell checked: one value for the whole editor, which the page reads and the
 * status bar button switches. It is on until the writer turns it off, and their choice is kept in this
 * browser (`spellcheck-mode.js`), written only once they have made one. The host's
 * `enableSpellcheck` decides whether the button is there at all; where it is `false` the page is not
 * checked whatever is kept here, because the page reads both.
 *
 * Both used to read `enableSpellcheck` of the document state, but `useState('document')` returns a
 * ref of its own to every caller since it stopped persisting (`996ace0`). The button switched the
 * status bar's copy - and redrew itself as off - while the page went on reading the editor
 * component's, and stayed spell checked.
 */
const spellcheck = useStorage(spellcheckKey(options.value), true, undefined, {
  writeDefaults: false,
})

const $toolbar = useState('toolbar', options)
const $document = useState('document', options)
const $layout = useState('layout', options)

provide('container', container)
provide('options', options)
provide('editor', editor)
provide('savedAt', savedAt)
provide('unsavedChanges', unsavedChanges)
provide('documentChecksum', documentChecksum)
provide('page', page)
provide('blockMenu', blockMenu)
provide('imageViewer', imageViewer)
provide('searchReplace', searchReplace)
provide('printing', printing)
provide('fullscreen', fullscreen)
provide('exportFile', exportFile)
provide('uploadFileMap', uploadFileMap)
// provide('bookmark', bookmark)
provide('destroyed', destroyed)
provide('historyRecords', historyRecords)
provide('typeWriterIsRunning', typeWriterIsRunning)
provide('spellcheck', spellcheck)

watch(
  () => options.value.page,
  ({
    layouts,
    defaultBackground,
    defaultMargin,
    defaultOrientation,
    defaultLanguage,
    watermark,
    showBreakMarks,
    showBookmark,
    showLineNumber,
    showToc,
    pageNumber,
  }) => {
    page.value = {
      layout: $layout.value || layouts[0],
      size: options.value.dicts?.pageSizes.find((item) => item.default),
      margin: defaultMargin,
      background: defaultBackground,
      orientation: defaultOrientation,
      // What the exported document says it is written in. It reaches the PDF as `<html lang>`, which
      // is what a screen reader and an accessibility checker believe. It was hardcoded `zh-CN` for
      // every document this editor ever exported.
      language: defaultLanguage,
      watermark,
      showBreakMarks,
      showBookmark,
      showLineNumber,
      showToc,
      pageNumber: { ...defaultPageNumberSettings(), ...(pageNumber || {}) },
      zoomLevel: 100,
      autoWidth: false,
      preview: {
        enabled: false,
        scale: 1,
        zoom: 100,
      },
    }
    editor.value?.commands.showInvisibleCharacters(showBreakMarks)
  },
  { immediate: true, deep: true },
)
watch(
  () => options.value.document?.readOnly,
  (val) => {
    editor.value?.setEditable(!val)
  },
)

let toolbarKey = $ref(shortId())
let toolbarActive = ref(null)
provide('toolbarActive', toolbarActive)
watch(
  () => [options.value.document?.readOnly, editor.value?.isEditable],
  async () => {
    await nextTick()
    toolbarKey = shortId()
  },
)

// Lifecycle Hooks
onMounted(() => {
  const theme = useStorage('practicaldocs:theme', options.value.theme)
  const skin = useStorage('practicaldocs:skin', options.value.skin)
  setTheme(theme.value)
  setSkin(skin.value)
  window.addEventListener('beforeunload', handleBeforeUnload)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleBeforeUnload)
  clearAutoSaveTimer()
  destroy()
})

// Watchers
watch(
  () => props,
  () => setOptions(props),
  { deep: true },
)

watch(
  () => options.value.theme,
  (theme) => {
    setTheme(theme)
  },
)

watch(
  () => options.value.document,
  (val) => {
    $document.value = val
  },
)

watch(
  () => getTypewriterRunState(),
  (newValue) => {
    typeWriterIsRunning.value = newValue
    console.log('typeWriterIsRunning', typeWriterIsRunning)
  },
)

// 定时保存
// Every change is counted, so a save can tell whether the document changed while it was under way.
let changeCount = 0
let autoSaveTimer = null
let isSaving = $ref(false)
let applyingDocumentFile = $ref(false)
const shouldBlockUnload = () => isSaving || unsavedChanges.value
const handleBeforeUnload = (event) => {
  if (!shouldBlockUnload()) {
    return
  }
  event.preventDefault()
  event.returnValue = ''
}
const clearAutoSaveTimer = () => {
  if (autoSaveTimer !== null) {
    clearTimeout(autoSaveTimer)
    autoSaveTimer = null
  }
}
// 空文档判定：只由空段落/空标题构成，且没有任何文字
const BLANK_DOCUMENT_NODE_TYPES = new Set([
  'doc',
  'paragraph',
  'heading',
  'text',
  'hardBreak',
])
// Autosave writes to the storage backend under the currently loaded document title, so a blank
// editor would erase whatever is stored under that name. Treat a document as blank only when it
// holds no text at all and consists of nothing but empty paragraphs or headings; anything else
// (an image, a table, a code block) counts as content and is saved normally.
const isDocumentBlank = () => {
  const doc = editor.value?.state?.doc
  if (!doc) {
    return true
  }
  if (doc.textContent.trim().length > 0) {
    return false
  }
  let blank = true
  doc.descendants((node) => {
    if (!blank) {
      return false
    }
    if (!BLANK_DOCUMENT_NODE_TYPES.has(node.type.name)) {
      blank = false
      return false
    }
    return true
  })
  return blank
}
/**
 * Autosave writes the changes one interval after the first of them. It is started by a change, and
 * again by a save that leaves changes unwritten - one the server refused, or one the writer typed into
 * while it was under way - so a refused save is tried again on the next tick, one interval later, and
 * never in a loop. A blank document is not written, as that would erase whatever is stored under its
 * title; it stays unsaved, and the next change starts autosave again.
 *
 * It used to mark the document saved before it saved, so the next change could start it again. A save
 * the server refused then left nothing to try again, nothing to ask about before opening another
 * document, and nothing to warn about when the page was left.
 */
const scheduleAutoSave = () => {
  const { autoSave } = options.value.document
  if (!autoSave?.enabled || autoSaveTimer !== null) {
    return
  }
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    if (!unsavedChanges.value || isDocumentBlank()) {
      return
    }
    if (isSaving) {
      scheduleAutoSave()
      return
    }
    saveContent()
  }, autoSave.interval)
}
const markChanged = () => {
  changeCount += 1
  unsavedChanges.value = true
  scheduleAutoSave()
}
// Saved, or another document opened: nothing is left for autosave to write.
watch(unsavedChanges, (unsaved) => {
  if (!unsaved) {
    clearAutoSaveTimer()
  }
})
watch(
  () => ({
    title: options.value.document?.title,
    layout: page.value.layout,
    size: page.value.size,
    margin: page.value.margin,
    orientation: page.value.orientation,
    background: page.value.background,
    watermark: page.value.watermark,
    showBreakMarks: page.value.showBreakMarks,
    showLineNumber: page.value.showLineNumber,
    showBookmark: page.value.showBookmark,
    showToc: page.value.showToc,
    pageNumber: page.value.pageNumber,
  }),
  () => {
    if (!applyingDocumentFile) {
      markChanged()
    }
  },
  { deep: true },
)

watch(
  () => editor.value,
  () => {
    if (!editor.value) {
      return
    }
    editor.value.on('create', ({ editor }) => {
      destroyed.value = false
      emits('created', { editor })
    })
    editor.value.on('update', ({ editor, transaction }) => {
      emits('changed', { editor })
      // The references' first pass over a new editor numbers what it starts with: no change of the
      // writer's, and counted as one it made every new page ask before it was left.
      if (!transaction?.getMeta(REFERENCES_FIRST_PASS_META)) {
        markChanged()
      }
    })
    editor.value.on('selectionUpdate', ({ editor }) => {
      emits('changed:selection', { editor })
    })
    editor.value.on('transaction', ({ editor, transaction }) => {
      emits('changed:transaction', { editor, transaction })
    })
    editor.value.on('focus', ({ editor, event }) => {
      emits('focus', { editor, event })
    })
    editor.value.on('blur', ({ editor, event }) => {
      emits('blur', { editor, event })
    })
    editor.value.on('paste', ({ event, slice }) => {
      emits('paste', { event, slice })
    })
    editor.value.on('drop', ({ event, slice, moved }) => {
      emits('drop', { event, slice, moved })
    })
    editor.value.on(
      'delete',
      ({
        type,
        deletedRange,
        newRange,
        partial,
        node,
        mark,
        from,
        to,
        newFrom,
        newTo,
      }) => {
        emits('delete', {
          type,
          deletedRange,
          newRange,
          partial,
          node,
          mark,
          from,
          to,
          newFrom,
          newTo,
        })
      },
    )
    editor.value.on('destroy', () => {
      emits('destroy')
    })
  },
)

watch(
  () => $toolbar.value,
  (toolbar, oldToolbar) => {
    emits('changed:toolbar', { toolbar, oldToolbar })
  },
  { deep: true },
)

watch(
  () => page.value.layout,
  (pageLayout, oldPageLayout) => {
    if (pageLayout === oldPageLayout) {
      return
    }
    emits('changed:pageLayout', { pageLayout, oldPageLayout })
    addHistory(historyRecords, 'page', {
      proType: 'layout',
      newData: pageLayout,
      oldData: oldPageLayout,
    })
    if (pageLayout === 'web') {
      setSkin('default')
    }
    $layout.value = pageLayout
  },
)

watch(
  () => page.value.size,
  (pageSize, oldPageSize) => {
    emits('changed:pageSize', { pageSize, oldPageSize })
    addHistory(historyRecords, 'page', {
      proType: 'size',
      newData: pageSize,
      oldData: oldPageSize,
    })
  },
  { deep: true },
)

watch(
  () => page.value.margin,
  (pageMargin, oldPageMargin) => {
    emits('changed:pageMargin', { pageMargin, oldPageMargin })
    addHistory(historyRecords, 'page', {
      proType: 'margin',
      newData: pageMargin,
      oldData: oldPageMargin,
    })
  },
  { deep: true },
)

watch(
  () => page.value.background,
  (pageBackground, oldPageBackground) => {
    emits('changed:pageBackground', { pageBackground, oldPageBackground })
    addHistory(historyRecords, 'page', {
      proType: 'background',
      newData: pageBackground,
      oldData: oldPageBackground,
    })
  },
)

watch(
  () => page.value.orientation,
  (pageOrientation, oldPageOrientation) => {
    emits('changed:pageOrientation', { pageOrientation, oldPageOrientation })
    addHistory(historyRecords, 'page', {
      proType: 'orientation',
      newData: pageOrientation,
      oldData: oldPageOrientation,
    })
  },
)

watch(
  () => page.value.showToc,
  (showToc) => {
    emits('changed:pageShowToc', showToc)
  },
)

watch(
  () => page.value.zoomLevel,
  (zoomLevel, oldZoomLevel) => {
    emits('changed:pageZoom', { zoomLevel, oldZoomLevel })
    addHistory(historyRecords, 'page', {
      proType: 'zoomLevel',
      newData: zoomLevel,
      oldData: oldZoomLevel,
    })
  },
)

watch(
  () => page.value.preview?.enabled,
  (previewEnabled) => {
    emits('changed:pagePreview', previewEnabled)
    try {
      setTimeout(() => {
        const containerEl = document.querySelector(
          `${container} .pdoc-zoomable-container`,
        )
        containerEl.scrollTop = 0
      }, 200)
    } catch {}
  },
)

watch(
  () => page.value.watermark,
  (pageWatermark, oldPageWatermark) => {
    emits('changed:pageWatermark', { pageWatermark, oldPageWatermark })
    // 增加水印撤回
    addHistory(historyRecords, 'page', {
      proType: 'watermark',
      newData: pageWatermark,
      oldData: oldPageWatermark,
    })
  },
  { deep: true },
)

watch(
  () => printing.value,
  () => {
    emits('print')
  },
  { deep: true },
)

// i18n Setup
const { t, locale, mergeLocaleMessage } = useI18n()
const $locale = useStorage('practicaldocs:locale', options.value.locale)
locale.value = $locale.value
consoleCopyright()
const getLocaleMessage = (lang) => {
  const translations = options.value.translations?.[lang.replaceAll('-', '_')]
  if (isRecord(translations)) {
    return translations
  }
  return {}
}
mergeLocaleMessage(locale.value, getLocaleMessage(locale.value))
const { appContext } = getCurrentInstance()
if (appContext) {
  appContext.config.globalProperties.t = t
  appContext.config.globalProperties.l = l
}
watch(
  () => locale.value,
  (locale, oldLocale) => {
    emits('changed:locale', { locale, oldLocale })
  },
)

// Global Locale Config
const localeConfig = $ref({
  'zh-CN': cnConfig,
  'en-US': enConfig,
})

// Options Setup
const setOptions = (value) => {
  try {
    options.value = getOptions(value, defaultOptions)
    const $locale = useStorage('practicaldocs:locale', options.value.locale)
    if (!$locale.value) {
      $locale.value = options.value.locale
    }
  } catch {}
  return options.value
}

// Theme Setup
const setTheme = (theme) => {
  if (!isString(theme) || !['light', 'dark', 'auto'].includes(theme)) {
    throw new Error('"theme" must be one of "light", "dark" or "auto".')
  }
  if (theme !== 'auto') {
    document.querySelector('html')?.setAttribute('theme-mode', theme)

    const $theme = useStorage('practicaldocs:theme', options.value.theme)
    $theme.value = theme
    emits('changed:theme', theme)
    return
  }
  const darkScheme = '(prefers-color-scheme: dark)'
  const prefersDarkScheme = window.matchMedia(darkScheme).matches
  setTheme(prefersDarkScheme ? 'dark' : 'light')
  window.matchMedia(darkScheme).addEventListener('change', (e) => {
    setTheme(e.matches ? 'dark' : 'light')
  })
}

// Skin Setup
const setSkin = (skin) => {
  if (!isString(skin) || !['modern', 'default'].includes(skin)) {
    throw new Error('"skin" must be one of "modern" or "default".')
  }
  const $skin = useStorage('practicaldocs:skin', options.value.skin)
  $skin.value = skin
  options.value.skin = skin
  emits('changed:skin', skin)
}

// Toolbar and Page Setup Methods
const setToolbar = (params) => {
  if (!isRecord(params)) {
    throw new Error('params must be an object.')
  }
  if (params.mode) {
    if (!isString(params.mode)) {
      throw new Error('"params.mode" must be a string.')
    }
    if (!['classic', 'ribbon'].includes(params.mode)) {
      throw new Error('"params.mode" must be one of "classic" or "ribbon".')
    }
    $toolbar.value.mode = params.mode
  }
  if (isDefined(params.show)) {
    if (!isBoolean(params.show)) {
      throw new Error('"params.show" must be a boolean.')
    }
    $toolbar.value.show = params.show
  }
}

const setLayout = (layout) => {
  if (!options.value.page.layouts.includes(layout)) {
    throw new Error(
      `"params.layout" must be one of ${JSON.stringify(options.value.page.layouts)}.`,
    )
  }
  page.value.layout = layout
}

const setPage = (params) => {
  if (!isRecord(params)) {
    throw new Error('params must be an object.')
  }
  if (params.size) {
    if (!isString(params.size)) {
      throw new Error('"params.size" must be a string.')
    }
    const size = options.value.dicts?.pageSizes.find(
      (item) => item.label === params.size || l(item.label) === params.size,
    )
    if (!size) {
      throw new Error(
        `"params.size" must be one of ${options.value.dicts?.pageSizes.map((item) => l(item.label))}.`,
      )
    }
    page.value.size = size
  }
  if (params.orientation) {
    if (!isString(params.orientation)) {
      throw new Error('"params.orientation" must be a string.')
    }
    if (!['portrait', 'landscape'].includes(params.orientation)) {
      throw new Error(
        '"params.orientation" must be one of "portrait" or "landscape".',
      )
    }
    page.value.orientation = params.orientation
  }

  if (params.background) {
    if (!isString(params.background)) {
      throw new Error('"params.background" must be a string.')
    }
    page.value.background = params.background
  }

  if (params.layout) {
    if (!options.value.page.layouts.includes(params.layout)) {
      throw new Error(
        `"params.layout" must be one of ${JSON.stringify(options.value.page.layouts)}.`,
      )
    }
    page.value.layout = params.layout
  }

  if (params.margin) {
    const marginKeys = ['left', 'right', 'top', 'bottom']
    const copyMargin = { ...page.value.margin }
    for (const key of marginKeys) {
      if (params.margin[key] !== undefined) {
        if (!isNumber(params.margin[key])) {
          throw new Error(`"params.margin.${key}" must be a number.`)
        }
        copyMargin[key] = params.margin[key]
      }
    }
    page.value.margin = copyMargin
  }
}

const setWatermark = (params) => {
  if (!isRecord(params)) {
    throw new Error('params must be an object.')
  }
  page.value.watermark = {}

  if (isDefined(params.alpha)) {
    if (!isNumber(params.alpha)) {
      throw new Error('"params.alpha" must be a number.')
    }
    page.value.watermark.alpha = params.alpha
  }
  if (params.text) {
    if (!isString(params.text)) {
      throw new Error('"params.text" must be a string.')
    }
    if (params.text.length > 30) {
      throw new Error('"params.text" must be less than 30 characters.')
    }
    page.value.watermark.text = params.text
  }

  if (params.type) {
    if (!isString(params.type)) {
      throw new Error('"params.type" must be a string.')
    }
    if (!['compact', 'spacious'].includes(params.type)) {
      throw new Error('"params.type" must be one of "compact" or "spacious".')
    }
    page.value.watermark.type = params.type
  }
  if (params.fontColor) {
    if (!isString(params.fontColor)) {
      throw new Error('"params.fontColor" must be a string.')
    }
    page.value.watermark.fontColor = params.fontColor
  }
  if (params.fontSize) {
    if (!isNumber(params.fontSize)) {
      throw new Error('"params.fontSize" must be a number.')
    }
    page.value.watermark.fontSize = params.fontSize
  }
  if (params.fontFamily || params.fontFamily === null) {
    if (params.fontFamily !== null && !isString(params.fontFamily)) {
      throw new Error('"params.fontFamily" must be a string.')
    }
    page.value.watermark.fontFamily = params.fontFamily
  }
  if (params.fontWeight) {
    if (!isString(params.fontWeight)) {
      throw new Error('"params.fontWeight" must be a string.')
    }
    if (!['normal', 'bold', 'bolder'].includes(params.fontWeight)) {
      throw new Error(
        '"params.fontWeight" must be one of "normal", "bold" or "bolder".',
      )
    }
    page.value.watermark.fontWeight = params.fontWeight
  }
}

const setDocument = (params) => {
  if (!isRecord(params)) {
    throw new Error('params must be an object.')
  }
  Object.keys(params).forEach((key) => {
    options.value.document[key] = params[key]
    $document.value[key] = params[key]
  })
}

// Content Methods
const setContent = (
  content,
  options = {
    emitUpdate: true,
    focusPosition: 'start',
    focusOptions: { scrollIntoView: true },
  },
) => {
  if (!editor.value) {
    throw new Error('editor is not ready!')
  }
  const doc = contentTransform(content)
  try {
    editor.value
      .chain()
      .setContent(doc, { emitUpdate: options.emitUpdate })
      .focus(options.focusPosition, options.focusOptions)
      .run()
    // A markdown block's source is the truth and its rendering is derived from it (ADR 0012). The
    // rendering cannot drift while the document is open, because it is not typeable, but the file
    // can be edited by hand - ADR 0005 exists so that it can be - and then the stored rendering is
    // stale. Rebuild from the source on the way in. The command compares before it writes, so a
    // document that already agrees with itself is not marked as changed by opening it.
    editor.value.commands.rebuildMarkdownBlocks()
  } catch (error) {
    const isSelectionPositionError =
      error instanceof RangeError &&
      /outside of fragment|out of range/i.test(String(error.message || ''))

    if (!isSelectionPositionError) {
      throw error
    }
  }
}

// Content Methods
const insertContent = (
  content,
  options = {
    updateSelection: true,
    focusPosition: 'start',
    focusOptions: { scrollIntoView: true },
  },
) => {
  if (!editor.value) {
    throw new Error('editor is not ready!')
  }
  const doc = contentTransform(content)
  editor.value
    .chain()
    .insertContent(doc, { updateSelection: options.updateSelection })
    .focus(options.focusPosition, options.focusOptions)
    .run()
}

const startTypewriter = (content, options) => {
  if (!editor.value) {
    throw new Error('editor is not ready!')
  }
  if (typeof content !== 'object') {
    throw new Error('content is not object!')
  }
  setTimeout(() => {
    editor?.value?.commands.focus('end')
    editor?.value?.commands.startTypewriter(content, options)
  }, 100)
}

const stopTypewriter = () => {
  editor?.value?.commands.stopTypewriter()
}

const getTypewriterState = () => {
  return editor?.value?.commands.getTypewriterState()
}

const getContent = (format = 'html') => {
  if (!editor.value) {
    throw new Error('editor is not ready!')
  }
  if (format === 'html') {
    return editor.value.getHTML()
  }
  if (format === 'text') {
    return editor.value.getText()
  }
  if (format === 'json') {
    return editor.value.getJSON()
  }
  throw new Error('format must be html, text or json')
}

// Locale Methods
const setLocale = (lang, silent = true) => {
  if (!['zh-CN', 'en-US'].includes(lang)) {
    throw new Error('"params" must be one of "zh-CN" or "en-US".')
  }
  if (locale.value === lang) {
    return
  }
  if (silent) {
    $locale.value = lang
    location.reload()
    return
  }
  const dialog = useConfirm({
    attach: container,
    theme: 'warning',
    header: t('changeLocale.title'),
    body: t('changeLocale.message'),
    confirmBtn: {
      theme: 'warning',
      content: t('changeLocale.confirm'),
    },
    onConfirm() {
      dialog.destroy()
      setTimeout(() => setLocale(lang), 300)
    },
  })
}

const getLocale = () => locale.value
const getI18n = () => i18n

// Export Methods
const getImage = async (format = 'blob') => {
  const { zoomLevel } = page.value
  try {
    page.value.zoomLevel = 100
    const node = document.querySelector(`${container} .pdoc-page-content`)
    if (format === 'blob') {
      return await toBlob(node)
    }
    if (format === 'jpeg') {
      return await toJpeg(node)
    }
    if (format === 'png') {
      return await toPng(node)
    }
  } catch {
    throw new Error(t('export.image.error.message'))
  } finally {
    page.value.zoomLevel = zoomLevel
  }
}

// Editor Interaction Methods
const getText = () => getContent('text')
const getHTML = () => getContent('html')
const getJSON = () => getContent('json')
const getVanillaHTML = async () => {
  if (!editor.value) {
    throw new Error('editor is not ready!')
  }

  // 克隆页面内容
  const { readOnly } = options.value.document
  const { isEditable } = editor.value
  if (!readOnly) {
    options.value.document.readOnly = true
  }
  await nextTick()
  const pageNode = document
    .querySelector(`${container} .pdoc-page-content`)
    ?.cloneNode(true)
  if (!readOnly) {
    options.value.document.readOnly = false
  }

  const replaceIcons = (nodes, size = '1em') => {
    const iconsNode = document.querySelector('#pdoc-icons')
    nodes.forEach((el) => {
      const icons = el.querySelectorAll('.pdoc-icon')
      icons.forEach((svg) => {
        const iconId = svg.childNodes[0].getAttribute('xlink:href')
        svg.setAttribute('viewBox', '0 0 48 48')
        svg.setAttribute('fill', 'none')
        svg.setAttribute('width', size)
        svg.setAttribute('height', size)
        svg.innerHTML = iconsNode?.querySelector(iconId)?.innerHTML || ''
      })
    })
  }

  // 移除所有换行和回车标记
  const breakNodes = pageNode.querySelectorAll(
    '.tiptap-invisible-character, .ProseMirror-separator',
  )
  breakNodes.forEach((el) => el.remove())

  // 如果存在视频或音频节点，则替换视频标签
  const mediaNodes = pageNode.querySelectorAll(
    '.pdoc-node-video, .pdoc-node-audio',
  )
  mediaNodes.forEach((el) => {
    const mediaNode = el.querySelector('video, audio')
    if (mediaNode) el.querySelector('.plyr')?.replaceWith(mediaNode)
  })

  // 如果存在文件节点，替换文件节点图标
  const fileNodes = pageNode.querySelectorAll('.pdoc-node-file')
  replaceIcons(fileNodes)

  // 代码块处理
  const codeBlockNodes = pageNode.querySelectorAll('.pdoc-code-block')
  codeBlockNodes.forEach((el) => {
    const wordWrapButton = el.querySelector('.pdoc-word-wrap-button')
    if (wordWrapButton) {
      wordWrapButton.remove()
    }
    const buttonNodes = el.querySelectorAll('.pdoc-button-text')
    buttonNodes.forEach((item) => item.remove())
  })
  replaceIcons(codeBlockNodes, '16px')

  // 图表处理
  const chartNodes = pageNode.querySelectorAll('.pdoc-node-echarts')
  chartNodes.forEach((el) => {
    const chartNode = el.querySelector('.pdoc-node-echarts-body')
    if (chartNode) {
      chartNode.removeAttribute('_echarts_instance_')
      chartNode.innerHTML = ''
    }
  })

  // 公式样式
  const mathNodes = pageNode.querySelectorAll('.tiptap-mathematics-render')
  mathNodes.forEach((el) => {
    const katexEl = el.querySelector('.katex')
    if (katexEl) {
      katexEl.innerHTML = katexEl.querySelector('.katex-html')?.innerHTML || ''
    }
  })

  // 如果水印为空，则移除水印
  if (page.value.watermark.text === '') {
    const watermarkNode = pageNode.lastElementChild
    if (
      watermarkNode &&
      !watermarkNode?.classList?.contains('pdoc-page-node-footer')
    ) {
      watermarkNode.remove()
    }
  }

  // 移除菜单
  const menuNodes = pageNode.querySelector('.pdoc-block-menu-drag-handle')
  if (menuNodes) {
    menuNodes.remove()
  }

  // 移除所有 html 注释
  const htmlContent = pageNode.outerHTML.replace(/<!--[\s\S]*?-->/g, '')

  // 返回处理后的 html 内容
  return htmlContent
}

const focus = (position = 'start', options = { scrollIntoView: true }) =>
  editor.value?.commands.focus(position, options)

const blur = () => editor.value?.chain().blur().run()

const print = () => {
  if (
    options.value.disableExtensions.includes('print') ||
    editor.value?.isEmpty
  ) {
    return
  }
  if (!options.value?.readOnly) {
    printing.value = true
  }
}

const toggleFullscreen = (isFullscreen) => {
  if (isFullscreen !== undefined) {
    if (!isBoolean(isFullscreen)) {
      throw new Error('"isFullscreen" must be a boolean.')
    }
    fullscreen.value = isFullscreen
    return
  }
  fullscreen.value = !fullscreen.value
}

const reset = (silent) => {
  const resetLocalStorage = () => {
    const keys = Object.keys(localStorage)
    const storedKeys = keys.filter((key) => key.startsWith('practicaldocs:'))
    storedKeys.forEach((key) => localStorage.removeItem(key))
    location.reload()
  }
  if (silent) {
    resetLocalStorage()
    return
  }
  const dialog = useConfirm({
    attach: container,
    theme: 'warning',
    header: t('resetAll.title'),
    body: t('resetAll.message'),
    confirmBtn: {
      theme: 'warning',
      content: t('resetAll.reset'),
    },
    onConfirm() {
      dialog.destroy()
      resetLocalStorage()
    },
  })
}

const destroy = () => {
  editor.value?.unmount()
  removeAllHotkeys()
  destroyed.value = true
}

// Content Saving Methods
const getRefStorage = () => {
  if (!editor.value) return null
  return (
    editor.value.storage?.documentReferences ||
    editor.value.storage?.['document-references'] ||
    editor.value.extensionStorage?.documentReferences ||
    editor.value.extensionStorage?.['document-references'] ||
    null
  )
}

const saveContent = async (showMessage = true) => {
  if (options.value.document?.readOnly) {
    return
  }
  const changesAtStart = changeCount
  if (editor.value) {
    // 保存前先同步一份最新内容，避免 onSave 第三个参数读取到旧值
    $document.value.content = editor.value.getHTML()
  }
  const saveBack = {
    status: '', // 可选值：'success' | 'error'  // 状态描述文本（用于前端提示或日志）
    message: '', // 例如：'保存失败：网络异常'
    showMessage: true, // 是否展示message
  }
  try {
    isSaving = true
    useMessage(
      'loading',
      {
        attach: container,
        content: t('save.saving'),
        placement: 'bottom',
        closeBtn: true,
        duration: 0, // 需要手工关闭，不会自动关闭了
        offset: [0, -20],
      },
      getCurrentInstance(),
    )
    const refStorage = getRefStorage()
    const profiles = refStorage?.profiles || []
    if (profiles.length > 0) {
      try {
        localStorage.setItem('practicaldocs:profiles', JSON.stringify(profiles))
      } catch {}
    }
    const snapshot = getDocumentSnapshot()
    const currentDoc = {
      ...options.value?.document,
      ...$document.value,
      title: options.value?.document?.title || $document.value?.title || 'file-identifier',
    }
    const _saveBack = await options.value?.onSave?.(
      {
        html: editor.value?.getHTML(),
        json: editor.value?.getJSON(),
        text: editor.value?.getText(),
        snapshot,
        profiles,
      },
      page.value,
      currentDoc,
    )
    if (!_saveBack) {
      throw new Error('`onSave` callback must return a value.')
    }
    // 兼容老的保存回调
    if (typeof _saveBack === 'string') {
      if (_saveBack) {
        saveBack.status = 'success'
        saveBack.message = _saveBack
      } else {
        saveBack.status = 'error'
        saveBack.message = _saveBack
      }
    } else {
      for (const key in _saveBack) {
        saveBack[key] = _saveBack[key]
      }
      // 没有返回这个
      if (_saveBack['showMessage'] === undefined) {
        saveBack['showMessage'] = showMessage
      }
    }
    // Before the error check: a save can be an error and still have rewritten the file, when the
    // second server failed or images were missing. A save that names no checksum - to Local Storage,
    // or through a host's own onSave - leaves the one on screen as it was.
    if ('documentChecksum' in saveBack) {
      documentChecksum.value = saveBack.documentChecksum || null
    }
    MessagePlugin.closeAll()
    if (saveBack.status === 'error') {
      if (saveBack.showMessage) {
        useMessage('error', {
          attach: container,
          content: saveBack.message || t('save.failed'),
          placement: 'bottom',
          offset: [0, -20],
        })
      }
      return
    }
    emits('saved')
    // Only what this save took with it is written: a change made while it was under way is not.
    if (changeCount === changesAtStart) {
      unsavedChanges.value = false
    }
    if (saveBack.showMessage) {
      useMessage('success', {
        attach: container,
        content: saveBack.message || t('save.success'),
        placement: 'bottom',
        offset: [0, -20],
      })
    }
    // The moment of the save, read once. `useTimestamp` was here: it keeps its value current with an
    // animation-frame loop, and made here, outside any component's setup, nothing ever stopped it, so
    // every save added one more loop running sixty times a second for as long as the page was open.
    savedAt.value = Date.now()
  } catch (error) {
    MessagePlugin.closeAll()
    if (saveBack.showMessage) {
      useMessage('error', {
        attach: container,
        content: error?.message ? error.message : t('save.error'),
        placement: 'bottom',
        offset: [0, -20],
      })
    }
    console.error(error?.message)
  } finally {
    isSaving = false
    // Refused, or changed while it was under way: autosave tries again one interval later.
    if (unsavedChanges.value) {
      scheduleAutoSave()
    }
  }
}
const showDocumentFileMessage = (type, content) => {
  useMessage(type, {
    attach: container,
    content,
    placement: 'bottom',
    offset: [0, -20],
  })
}

const confirmDocumentFileAction = ({
  header,
  body,
  confirmText,
  theme = 'warning',
}) =>
  new Promise((resolve) => {
    let settled = false
    let dialog
    const finish = (result) => {
      if (settled) {
        return
      }
      settled = true
      dialog?.destroy()
      resolve(result)
    }
    dialog = useConfirm({
      attach: container,
      theme,
      header,
      body,
      confirmBtn: {
        theme,
        content: confirmText,
      },
      onConfirm: () => finish(true),
      onCancel: () => finish(false),
      onClose: () => finish(false),
    })
  })

const getDocumentSnapshot = (savedAt = new Date().toISOString()) => {
  if (!editor.value) {
    throw new Error('editor is not ready!')
  }
  const refStorage = getRefStorage()
  return createDocumentSnapshot({
    content: editor.value.getJSON(),
    document: options.value.document,
    page: page.value,
    profiles: refStorage?.profiles || [],
    // Markdown styling is its own group beside the profiles, not one of them. It has to travel with
    // the document or a file would open looking different from how it was saved.
    markdownStyles: refStorage?.markdownStyles || null,
    editorVersion: version,
    savedAt,
  })
}

const resetDocumentHistory = () => {
  if (editor.value) {
    const { state, view } = editor.value
    const historyPlugin = state.plugins.find(
      (plugin) => plugin.key === 'history$',
    )
    if (historyPlugin) {
      const historyState = historyPlugin.spec.state.init({}, state)
      view.dispatch(state.tr.setMeta(historyPlugin, { historyState }))
    }
  }
  historyRecords.value = {
    done: [],
    undone: [],
    isUndoRedo: false,
    editorCount: 0,
  }
}

const applyDocumentSnapshot = async (snapshot) => {
  const previousSnapshot = getDocumentSnapshot()
  applyingDocumentFile = true
  const apply = async (value) => {
    historyRecords.value.isUndoRedo = true
    if (value.profiles && Array.isArray(value.profiles) && value.profiles.length > 0) {
      value.profiles.forEach((p) => {
        if (p && p.fontFamily) ensureFontFamilyLoaded(p.fontFamily)
      })
      // Through the command, not by assigning to the storage: the profiles own a generated
      // stylesheet, and writing the array directly left that stylesheet holding the defaults from
      // when the editor was created. A document's own profiles then had no CSS rule at all, so its
      // blocks fell back to the browser's sizes - a heading on a 14pt profile rendered at 35px.
      if (editor.value?.commands.setNumberingConfig) {
        editor.value.commands.setNumberingConfig({
          profiles: value.profiles,
        })
      } else {
        const refStorage = getRefStorage()
        if (refStorage) {
          refStorage.profiles = value.profiles
        }
      }
      try {
        localStorage.setItem('practicaldocs:profiles', JSON.stringify(value.profiles))
      } catch {}
    }
    /**
     * The markdown styling is applied whether or not the document has profiles.
     *
     * It used to be handed over inside the branch above, which only runs when the document carries a
     * **non-empty** profile list - so a document styled through the Markdown Styles dialog and
     * nothing else opened with none of it. Markdown styling is its own group beside the profiles, as
     * everything else here already says; it has to be applied on its own terms.
     */
    if (value.markdownStyles && editor.value?.commands.setNumberingConfig) {
      editor.value.commands.setNumberingConfig({
        markdownStyles: value.markdownStyles,
      })
    }
    setContent(value.content, {
      emitUpdate: false,
      focusPosition: 'start',
      focusOptions: { scrollIntoView: false },
    })
    if (editor.value?.commands.syncDocumentReferences) {
      editor.value.commands.syncDocumentReferences()
    }
    setDocument({ title: value.document.title })
    page.value = {
      ...page.value,
      ...value.page,
      size: { ...value.page.size },
      margin: { ...value.page.margin },
      watermark: { ...value.page.watermark },
    }
    editor.value?.commands.showInvisibleCharacters(value.page.showBreakMarks)
    await nextTick()
  }

  try {
    try {
      await apply(snapshot)
    } catch (error) {
      await apply(previousSnapshot)
      resetDocumentHistory()
      throw error
    }

    resetDocumentHistory()
    $document.value.content = editor.value.getHTML()
    unsavedChanges.value = false
    savedAt.value = Date.parse(snapshot.savedAt)
  } finally {
    applyingDocumentFile = false
  }
}
const saveDocumentFile = async ({ skipBlobWarning = false } = {}) => {
  if (!editor.value) {
    return false
  }

  try {
    const snapshot = getDocumentSnapshot()
    const blobUrls = findBlobUrls(snapshot.content)
    if (blobUrls.length > 0 && !skipBlobWarning) {
      const confirmed = await confirmDocumentFileAction({
        header: t('documentFile.blobWarning.title'),
        body: t('documentFile.blobWarning.message', {
          count: blobUrls.length,
        }),
        confirmText: t('documentFile.blobWarning.confirm'),
      })
      if (!confirmed) {
        return false
      }
    }

    const blob = new Blob([serializeDocumentSnapshot(snapshot)], {
      type: 'application/json;charset=utf-8',
    })
    saveAs(
      blob,
      getDocumentFileName(snapshot.document.title, t('document.untitled')),
    )
    $document.value.content = editor.value.getHTML()
    unsavedChanges.value = false
    savedAt.value = Date.parse(snapshot.savedAt)
    emits('saved')
    showDocumentFileMessage('success', t('documentFile.saveSuccess'))
    return snapshot
  } catch (error) {
    console.error('Unable to save the document file.', error)
    showDocumentFileMessage('error', t('documentFile.saveError'))
    return false
  }
}

/**
 * `checksum` is the sha256 of the server's `document.html` when the document came from a server, and
 * nothing for a file opened from this computer, so the toolbar shows a piece of it only for the first.
 */
const openDocumentFile = async (
  source,
  { skipConfirmation = false, checksum = null } = {},
) => {
  if (!editor.value) {
    return false
  }

  try {
    const snapshot =
      typeof source === 'string'
        ? parseDocumentFile(source)
        : typeof source?.text === 'function'
          ? parseDocumentFile(await source.text())
          : validateDocumentSnapshot(source)

    // Content is stored as HTML now, which the editor parses itself. Only a document object can be
    // checked against the schema up front.
    if (typeof snapshot.content !== 'string') {
      editor.value.schema.nodeFromJSON(snapshot.content).check()
    }

    if (unsavedChanges.value && !skipConfirmation) {
      const confirmed = await confirmDocumentFileAction({
        header: t('documentFile.openConfirm.title'),
        body: t('documentFile.openConfirm.message'),
        confirmText: t('documentFile.openConfirm.confirm'),
      })
      if (!confirmed) {
        return false
      }
    }

    await applyDocumentSnapshot(snapshot)
    documentChecksum.value = typeof checksum === 'string' && checksum ? checksum : null
    showDocumentFileMessage('success', t('documentFile.openSuccess'))
    return snapshot
  } catch (error) {
    const errorKey =
      error instanceof DocumentFileError
        ? error.code
        : error instanceof SyntaxError || error instanceof RangeError
          ? 'invalidContent'
          : 'openError'
    console.error('Unable to open the document file.', error)
    showDocumentFileMessage('error', t(`documentFile.errors.${errorKey}`))
    return false
  }
}

const getAllBookmarks = () => {
  let bookmarkData
  editor.value?.commands.getAllBookmarks(function (_data) {
    bookmarkData = _data
  })
  return bookmarkData
}
const focusBookmark = (bookmarkName) => {
  return editor.value?.commands.focusBookmark(bookmarkName)
}
const setBookmark = (bookmarkName) => {
  return editor.value?.commands.setBookmark({ bookmarkName })
}
const deleteBookmark = (bookmarkName) => {
  if (!bookmarkName) {
    return false
  }
  const element = editor.value?.view.dom.querySelector(
    `bookmark[bookmarkName="${bookmarkName}"]`,
  )
  if (!element) {
    return false
  }
  const pos = editor.value?.view.posAtDOM(element, 0)
  const { tr } = editor.value?.view.state || {}
  if (!tr) {
    return false
  }
  const marks = editor.value?.view.state.doc.resolve(pos + 1)?.marks()
  if (marks !== null && marks.length > 0) {
    for (const mark of marks) {
      if (mark.type.name === 'bookmark') {
        editor.value?.view.dispatch(
          tr.removeMark(pos, pos + element.outerText.length, mark),
        )
      }
    }
  } else {
    editor.value?.view.dispatch(
      tr.removeMark(pos, pos + element.outerText.length),
    )
  }
  return true
}
// Content Excerpt Methods
const getContentExcerpt = (charLimit = 100, more = ' ...') => {
  const text = editor.value?.getText()
  if (text?.length === 0) {
    return ''
  }
  return text?.substring(0, charLimit) + more
}
/* 撤销 重做操作*/
const undoHistory = () => {
  undoHistoryRecord(historyRecords, function (record) {
    if (record?.type === 'editor') {
      editor?.value?.chain().focus().undo().run()
    } else if (record?.type === 'page' && record?.proType) {
      // 撤销
      if (page?.value && record.oldData !== undefined) {
        page.value[record.proType] = record.oldData
      }
    }
  })
}
const redoHistory = () => {
  redoHistoryRecord(historyRecords, function (record) {
    if (record?.type === 'editor') {
      editor?.value?.chain().focus().redo().run()
    } else if (record?.type === 'page' && record?.proType) {
      //  恢复
      if (page?.value && record.newData !== undefined) {
        page.value[record.proType] = record.newData
      }
    }
  })
}

// Hotkeys Setup
watch(
  () => editor.value,
  () => {
    const unsetFormatPainter = () => editor.value?.commands.unsetFormatPainter()
    const bindEscKey = () => {
      useHotkeys('esc', () => {
        if (page.value.preview) {
          page.value.preview.enabled = false
        }
        if (fullscreen.value) {
          fullscreen.value = false
        }
      })
    }
    const bindUndoRedoKey = () => {
      useHotkeys('ctrl+z, command+z', () => {
        undoHistory()
      })
      useHotkeys('ctrl+y, command+y', () => {
        redoHistory()
      })
    }
    editor.value?.on('focus', () => {
      useHotkeys('esc', unsetFormatPainter)
      useHotkeys('ctrl+s,command+s', () => {
        if (options?.value?.toolbar?.showSaveLabel) {
          saveContent()
          unsetFormatPainter()
        }
      })
      useHotkeys('ctrl+p,command+p', () => {
        print()
        unsetFormatPainter()
      })
      useHotkeys('ctrl+f, command+f', () => {
        searchReplace.value = true
      })
    })
    bindEscKey()
    bindUndoRedoKey()
    editor.value?.on('blur', () => {
      removeAllHotkeys()
      bindEscKey()
      bindUndoRedoKey()
    })
  },
)

// Methods Exposed to Descendants
provide('saveContent', saveContent)
provide('saveDocumentFile', saveDocumentFile)
provide('openDocumentFile', openDocumentFile)

provide('setTheme', setTheme)
provide('setSkin', setSkin)
provide('setLocale', setLocale)
provide('reset', reset)
provide('getVanillaHTML', getVanillaHTML)
provide('undoHistory', undoHistory)
provide('redoHistory', redoHistory)
// Exposing Methods
defineExpose({
  getOptions: () => options.value,
  setOptions,
  setToolbar,
  setLayout,
  setPage,
  setWatermark,
  setDocument,
  setContent,
  insertContent,
  startTypewriter,
  stopTypewriter,
  getTypewriterState,
  setLocale,
  setTheme,
  setSkin,
  getPage: () => page.value,
  getContent,
  getImage,
  getText,
  getHTML,
  getJSON,
  getVanillaHTML,
  saveContent,
  getDocumentSnapshot,
  saveDocumentFile,
  openDocumentFile,
  getContentExcerpt,
  getEditor: () => editor,
  useEditor: () => editor.value,
  getTableOfContents: () => sectionHeadings(editor.value),
  getSelectionText: () => (editor.value ? getSelectionText(editor.value) : ''),
  getSelectionNode: () =>
    editor.value ? getSelectionNode(editor.value) : null,
  deleteSelectionNode: () => editor.value?.commands.deleteSelectionNode(),
  setCurrentNodeSelection: () =>
    editor.value?.commands.setCurrentNodeSelection(),
  getLocale,
  getI18n,
  setReadOnly(readOnly = true) {
    if (options.value.document) {
      options.value.document.readOnly = readOnly
    }
  },
  print,
  focus,
  blur,
  toggleFullscreen,
  reset,
  destroy,
  focusBookmark,
  getAllBookmarks,
  setBookmark,
  deleteBookmark,
  useAlert(pramas) {
    return useAlert({ attach: container, ...pramas })
  },
  useConfirm(pramas) {
    return useConfirm({ attach: container, ...pramas })
  },
  useMessage(type, pramas) {
    return useMessage(type, { attach: container, ...pramas })
  },
})
</script>

<style lang="less">
@import '@/assets/styles/index.less';

.pdoc-editor-container {
  --td-brand-color: var(--pdoc-primary-color);
  --td-warning-color: var(--pdoc-warning-color);
  --td-error-color: var(--pdoc-error-color);
  --td-text-color-primary: var(--pdoc-text-color);
  --td-text-color-disabled: var(--pdoc-text-color-disabled);
  width: 100%;
  height: 100%;
  min-height: 200px;
  display: flex;
  flex-direction: column;
  color: var(--pdoc-text-color);
  font-family: var(--pdoc-font-family);
  position: relative !important;
  background-color: var(--pdoc-container-background);
  .pdoc-footer {
    background-color: var(--pdoc-color-white);
  }
  &.pdoc-skin-default {
    .pdoc-toolbar {
      border-bottom: solid 1px var(--pdoc-border-color);
      background-color: var(--pdoc-color-white);
    }
  }
  &.pdoc-skin-default {
    .pdoc-toolbar {
      background-color: var(--pdoc-color-white);
    }
  }
  .pdoc-main {
    flex: 1;
    background-color: var(--pdoc-container-background);
    overflow: hidden;
  }
  &.preview-mode {
    &.laser-pointer {
      .pdoc-main,
      .pdoc-main * {
        cursor: url('@/assets/images/laser-pointer.svg'), auto !important;
      }
    }
    .pdoc-toolbar {
      display: none;
    }
    .pdoc-page-container {
      padding: 45px 0;
    }
  }
  &.pdoc-editor-is-fullscreen {
    position: fixed !important;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
  }
  &.pdoc-editor-is-typerwriter-runing {
    pointer-events: none;
  }
}
</style>
