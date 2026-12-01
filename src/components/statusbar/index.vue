<template>
  <div v-if="!page.preview?.enabled" class="pdoc-status-bar">
    <div class="pdoc-status-bar-left">
      <tooltip :content="page.showToc ? t('toc.hide') : t('toc.show')">
        <t-button
          class="pdoc-status-bar-button"
          :class="{ active: page.showToc }"
          variant="text"
          size="small"
          @click="page.showToc = !page.showToc"
        >
          <icon name="toc" color="red" />
        </t-button>
      </tooltip>
      <tooltip
        v-if="options.document?.enableSpellcheck"
        :content="
          $document?.enableSpellcheck
            ? t('spellcheck.disable')
            : t('spellcheck.enable')
        "
      >
        <t-button
          class="pdoc-status-bar-button"
          :class="{ active: $document.enableSpellcheck }"
          variant="text"
          size="small"
          @click="toggleSpellcheck"
        >
          <icon name="spellcheck" color="red" />
        </t-button>
      </tooltip>
      <tooltip :content="t('shortcut.title')">
        <t-button
          class="pdoc-status-bar-button"
          variant="text"
          size="small"
          @click="showShortcut = true"
        >
          <icon name="shortcut" />
        </t-button>
      </tooltip>
      <tooltip :content="t('resetAll.title')">
        <t-button
          class="pdoc-status-bar-button"
          variant="text"
          size="small"
          @click="reset(false)"
        >
          <icon name="clear-cache" />
        </t-button>
      </tooltip>
      <div class="pdoc-status-bar-split"></div>
      <t-dropdown
        :attach="container"
        :popup-props="{
          onVisibleChange(visible) {
            showLayoutSelect = visible
          },
        }"
        placement="top-left"
        trigger="click"
      >
        <t-button
          class="pdoc-status-bar-button auto-width"
          variant="text"
          size="small"
        >
          <icon :name="`layout-${page.layout}`" />
          {{ currentLayout.content }}
          <icon
            name="arrow-down"
            :style="{
              transform: `rotate(${showLayoutSelect ? '180deg' : 0})`,
            }"
          />
        </t-button>
        <t-dropdown-menu>
          <t-dropdown-item
            v-for="item in layouts"
            :key="item.value"
            :value="item.value"
            :active="item.value === page.layout"
            @click="page.layout = item.value"
          >
            <div class="pdoc-layout-dropdown-item">
              <icon :name="`layout-${item.value}`" size="16" />
              {{ item.content }}
            </div>
          </t-dropdown-item>
        </t-dropdown-menu>
      </t-dropdown>
      <div class="pdoc-status-bar-split"></div>
      <t-popup
        v-if="editor"
        v-model="showWordCount"
        trigger="click"
        placement="top-left"
      >
        <t-button
          class="pdoc-status-bar-button auto-width word-count"
          variant="text"
          size="small"
        >
          <span v-if="selectionCharacters > 0">
            {{ selectionCharacters }}/
          </span>
          <span class="pdoc-word-count">{{ totalCharacters }}</span>
          {{ t('wordCount.characters') }}
          <icon
            name="arrow-down"
            :style="{ transform: `rotate(${showWordCount ? '180deg' : 0})` }"
          />
        </t-button>
        <template #content>
          <div v-if="showWordCount" class="pdoc-word-count-detail">
            <div class="pdoc-word-count-title">{{ t('wordCount.title') }}</div>
            <ul>
              <li>
                {{ t('wordCount.input') }}
                <span>
                  {{ totalCharacters }}
                </span>
              </li>
              <li>
                {{ t('wordCount.selection') }}
                <span>{{ selectionCharacters }}</span>
              </li>
              <li v-if="options.document?.characterLimit > 0">
                {{ t('wordCount.limit') }}
                <span>
                  {{ options.document?.characterLimit }}
                </span>
              </li>
            </ul>
          </div>
        </template>
      </t-popup>
      <div class="pdoc-status-bar-split"></div>
      <!--
        How long the page took to lay out. It says it is working while the engine is scheduled, and
        the measurement once the answer has settled - a solve holds the main thread for its whole
        length, so anything announced when one starts could not be painted until it had finished.
      -->
      <!--
        A click on it opens the wait before the next layout: the writer sets it here, beside the
        number it changes, and never inside the page.
      -->
      <t-popup
        v-if="layoutWorking || layoutTook !== null"
        v-model="showLayoutDelay"
        :attach="container"
        trigger="click"
        placement="top-left"
      >
        <span
          class="pdoc-layout-timing"
          :class="{ working: layoutWorking }"
          role="button"
          tabindex="0"
        >
          <template v-if="layoutWorking">{{ t('layout.working') }}</template>
          <template v-else>{{ t('layout.took') }} {{ layoutTook }} ms</template>
        </span>
        <template #content>
          <div class="pdoc-layout-delay">
            <div class="pdoc-layout-delay-title">
              {{ t('layout.delay.title') }}
            </div>
            <t-input-number
              v-model="layoutDelaySeconds"
              class="pdoc-layout-delay-input"
              theme="row"
              size="small"
              align="center"
              :min="LAYOUT_DELAY_MIN / 1000"
              :max="LAYOUT_DELAY_MAX / 1000"
              :step="0.1"
              :decimal-places="1"
              :allow-input-over-limit="false"
              :suffix="t('layout.delay.seconds')"
            />
            <div class="pdoc-layout-delay-help">
              {{ t('layout.delay.help') }}
            </div>
          </div>
        </template>
      </t-popup>
      <div
        v-if="layoutWorking || layoutTook !== null"
        class="pdoc-status-bar-split"
      ></div>
      <!-- 请遵循开源协议，勿删除或隐藏版权信息！ -->
      <t-button
        class="pdoc-status-bar-button auto-width"
        variant="text"
        size="small"
        @click="about = !about"
      >
        <icon name="copyright" /> PracticalDocs {{ version }}
      </t-button>
    </div>
    <div class="pdoc-status-bar-right">
      <tooltip
        :content="`${fullscreen?.isFullscreen ? t('fullscreen.disable') : t('fullscreen.title')} (${getShortcut('Ctrl+F11')})`"
      >
        <t-button
          class="pdoc-status-bar-button"
          variant="text"
          size="small"
          @click="toggleFullscreen"
        >
          <icon :name="fullscreen ? 'full-screen-exit' : 'full-screen'" />
        </t-button>
      </tooltip>
      <tooltip
        :content="
          page.preview?.enabled ? t('preview.disable') : t('preview.title')
        "
      >
        <t-button
          class="pdoc-status-bar-button"
          :class="{ active: page.preview?.enabled }"
          variant="text"
          size="small"
          @click="togglePreview"
        >
          <icon name="preview" />
        </t-button>
      </tooltip>
      <div class="pdoc-status-bar-split"></div>
      <div v-if="page.layout === 'page'" class="pdoc-zoom-level-bar">
        <tooltip :content="`${t('zoom.zoomOut')} (${getShortcut('Ctrl-')})`">
          <t-button
            class="pdoc-status-bar-button"
            variant="text"
            size="small"
            :disabled="page.zoomLevel <= 20"
            @click="zoomOut"
          >
            <icon name="minus" />
          </t-button>
        </tooltip>
        <t-slider
          v-model="page.zoomLevel"
          class="pdoc-zoom-level-slider"
          :min="20"
          :max="500"
          :step="10"
          :tooltip-props="{
            showArrow: false,
            theme: 'light',
            popperOptions: {
              modifiers: [{ name: 'offset', options: { offset: [0, 2] } }],
            },
          }"
          :label="t('zoom.level') + '${value}%%'"
        />
        <tooltip :content="`${t('zoom.zoomIn')} (${getShortcut('Ctrl+')})`">
          <t-button
            class="pdoc-status-bar-button"
            variant="text"
            size="small"
            :disabled="!!(page.zoomLevel && page.zoomLevel >= 500)"
            @click="zoomIn"
          >
            <icon name="plus" />
          </t-button>
        </tooltip>
        <tooltip :content="`${t('zoom.autoWidth')} (${getShortcut('Ctrl0')})`">
          <t-button
            class="pdoc-status-bar-button pdoc-auto-width-button"
            :class="{ active: page.autoWidth }"
            variant="text"
            size="small"
            @click="autoWidth(true)"
          >
            <icon name="auto-width" />
          </t-button>
        </tooltip>
        <tooltip :content="`${t('zoom.reset')} (${getShortcut('Ctrl1')})`">
          <t-button
            class="pdoc-status-bar-button auto-width"
            variant="text"
            style="width: 80px"
            size="small"
            @click="zoomReset"
          >
            {{ page.zoomLevel }}%
          </t-button>
        </tooltip>
      </div>
      <t-dropdown
        :attach="container"
        :options="langs"
        placement="top-left"
        trigger="click"
        @click="changeLang"
      >
        <t-button
          class="pdoc-status-bar-button auto-width pdoc-lang-button"
          variant="text"
          size="small"
        >
          {{ lang }}
        </t-button>
      </t-dropdown>
    </div>
  </div>
  <div v-else class="pdoc-preview-bar">
    <div v-if="countdownValue !== ''" class="pdoc-preview-countdown">
      {{ countdownValue }}
    </div>
    <statusbar-countdown
      :visible="countdownSetting"
      @visible-change="(visible) => (countdownSetting = visible)"
      @countdown-change="countdownChange"
      @exit-preivew="exitPreview"
      @close="countdownSetting = false"
    >
      <tooltip :content="t('preview.countdown.title')">
        <div class="item" :class="{ active: countdownSetting }">
          <icon name="time" />
        </div>
      </tooltip>
    </statusbar-countdown>
    <tooltip :content="t('preview.laserPointer')">
      <div
        class="item"
        :class="{ active: page.preview?.laserPointer }"
        @click="
          page.preview &&
          (page.preview.laserPointer = !page.preview.laserPointer)
        "
      >
        <icon name="laser-pointer" />
      </div>
    </tooltip>
    <tooltip
      v-if="page.layout === 'page'"
      :content="`${t('zoom.zoomOut')} (${getShortcut('Ctrl-')})`"
    >
      <div class="item" @click="zoomOut">
        <icon name="minus" />
      </div>
    </tooltip>
    <tooltip
      v-if="page.layout === 'page'"
      :content="`${t('zoom.autoWidth')} (${getShortcut('Ctrl0')})`"
    >
      <div
        class="item"
        :class="{ active: page.autoWidth }"
        @click="autoWidth(true)"
      >
        <icon name="auto-width" />
      </div>
    </tooltip>
    <tooltip
      v-if="page.layout === 'page'"
      :content="`${t('zoom.zoomIn')} (${getShortcut('Ctrl+')})`"
    >
      <div class="item" @click="zoomIn">
        <icon name="plus" />
      </div>
    </tooltip>
    <tooltip :content="`${t('preview.disable')} (${getShortcut('Esc')})`">
      <div class="item" @click="togglePreview">
        <icon name="exit" />
      </div>
    </tooltip>
  </div>
  <statusbar-about :visible="about" @close="about = false" />
  <t-drawer
    v-model:visible="showShortcut"
    :attach="container"
    size="320px"
    :footer="false"
    :close-btn="true"
    destroy-on-close
    show-in-attached-element
  >
    <template #header>
      <div class="pdoc-shortcuts-drawer-header">
        <icon name="shortcut" />
        {{ t('shortcut.title') }}
      </div>
    </template>
    <statusbar-shortcuts />
  </t-drawer>
</template>

<script setup>
import { version } from '@/utils/copyright'
import {
  clampLayoutDelay,
  LAYOUT_DELAY_DEFAULT,
  LAYOUT_DELAY_KEY,
  LAYOUT_DELAY_MAX,
  LAYOUT_DELAY_MIN,
} from '@/utils/layout-delay'
import { getShortcut } from '@/utils/shortcut'

const { locale } = useI18n()
const container = inject('container')
const editor = inject('editor')
const page = inject('page')
const options = inject('options')
const $document = useState('document', options)

// How long laying the page out took, as the engine reports it.
let layoutWorking = $ref(false)
let layoutTook = $ref(null)
const onLayoutStart = () => {
  layoutWorking = true
}
const onLayoutEnd = (ms) => {
  layoutWorking = false
  layoutTook = ms
}
watch(
  () => editor.value,
  (instance, previous) => {
    previous?.off?.('layoutStart', onLayoutStart)
    previous?.off?.('layoutEnd', onLayoutEnd)
    instance?.on?.('layoutStart', onLayoutStart)
    instance?.on?.('layoutEnd', onLayoutEnd)
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  editor.value?.off?.('layoutStart', onLayoutStart)
  editor.value?.off?.('layoutEnd', onLayoutEnd)
})

// The wait before the next layout, in this browser. Stored in milliseconds, shown in seconds; the
// engine reads the stored value each time it schedules a layout (`src/utils/layout-delay.js`).
const showLayoutDelay = $ref(false)
const layoutDelay = useStorage(LAYOUT_DELAY_KEY, LAYOUT_DELAY_DEFAULT)
const layoutDelaySeconds = computed({
  get: () => clampLayoutDelay(layoutDelay.value) / 1000,
  set: (seconds) => {
    // The field passes nothing while it is emptied to type a new number; the stored wait stays.
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
      return
    }
    layoutDelay.value = clampLayoutDelay(seconds * 1000)
  },
})

// 快捷键抽屉
const showShortcut = $ref(false)

const reset = inject('reset')

// 字数统计
const showWordCount = $ref(false)
let totalCharacters = $ref(0)
let selectionCharacters = $ref(0)
const updateTotalCharacters = () => {
  if (!editor.value) {
    totalCharacters = 0
    return
  }
  const count = editor.value.storage?.characterCount?.characters?.()
  totalCharacters = typeof count === 'number' ? count : 0
}
const updateSelectionCharacters = () => {
  if (!editor.value) {
    selectionCharacters = 0
    return
  }
  const { selection } = editor.value.state
  const text = editor.value.state.doc.textBetween(
    selection.from,
    selection.to,
    '',
  )
  selectionCharacters = text.length
}
const updateTotalCharactersDebounced = useDebounceFn(updateTotalCharacters, 200)
const updateSelectionCharactersDebounced = useDebounceFn(
  updateSelectionCharacters,
  120,
)
const handleEditorCreate = () => {
  updateTotalCharacters()
  updateSelectionCharacters()
}
watch(
  () => editor.value,
  (nextEditor, prevEditor) => {
    if (prevEditor) {
      prevEditor.off('update', updateTotalCharactersDebounced)
      prevEditor.off('selectionUpdate', updateSelectionCharactersDebounced)
      prevEditor.off('create', handleEditorCreate)
    }
    if (nextEditor) {
      nextEditor.on('update', updateTotalCharactersDebounced)
      nextEditor.on('selectionUpdate', updateSelectionCharactersDebounced)
      nextEditor.on('create', handleEditorCreate)
      updateTotalCharacters()
      updateSelectionCharacters()
    }
  },
  { immediate: true },
)

// About PracticalDocs
const about = $ref(false)

// 页面布局
const showLayoutSelect = $ref(false)
const layouts = computed(() => {
  return options.value.page.layouts.map((item) => {
    return { content: t(`layout.${item}`), value: item }
  })
})
const currentLayout = computed(() => {
  return layouts.value.find((item) => item.value === page.value.layout)
})
watch(
  () => page.value.layout,
  () => {
    zoomReset()
  },
)

// 页面全屏
const fullscreen = inject('fullscreen')
const toggleFullscreen = () => {
  fullscreen.value = !fullscreen.value
}

let documentFullscreen = $ref(null)
onMounted(() => {
  documentFullscreen = useFullscreen(document.querySelector(container))
})

// 演示模式
const togglePreview = () => {
  page.value.showToc = false
  page.value.preview = page.value.preview || {}
  page.value.preview.enabled = !page.value.preview.enabled

  const zoomableContainer = document.querySelector(
    `${container} .pdoc-zoomable-container`,
  )
  if (zoomableContainer && page.value.preview.enabled) {
    zoomableContainer.scrollTop = 0
  }
}
const exitPreview = () => {
  if (page.value.preview.enabled) {
    page.value.preview = page.value.preview || {}
    page.value.preview.enabled = false
  }
}

watch(
  () => page.value.preview?.enabled,
  (enabled) => {
    if (enabled) {
      page.value.preview.isEditable = editor.value.isEditable
      editor.value.setEditable(false)
    } else {
      editor.value.setEditable(page.value.preview.isEditable)
    }
  },
)

// 演示模式倒计时
const countdownSetting = $ref(false)
let countdownValue = $ref('')
const countdownChange = (value) => {
  countdownValue = value
}

watch(
  () => page.value.preview?.enabled,
  async (enabled) => {
    if (enabled) {
      try {
        await documentFullscreen?.enter?.()
      } catch {}
      if (page.value.layout === 'page') {
        autoWidth(false, 10)
      }
    } else {
      try {
        await documentFullscreen?.exit?.()
      } catch {}
      zoomReset()
    }
  },
)
watch(
  () => documentFullscreen?.isFullscreen,
  (isFullscreen) => {
    if (!isFullscreen) {
      exitPreview()
    }
  },
)

// 页面缩放
const zoomIn = () => {
  if (page.value?.zoomLevel && page.value.zoomLevel < 500) {
    page.value.zoomLevel += 10
    page.value.autoWidth = false
  }
}
const zoomOut = () => {
  if (page.value?.zoomLevel && page.value.zoomLevel > 20) {
    page.value.zoomLevel -= 10
    page.value.autoWidth = false
  }
}
const zoomReset = () => {
  page.value.zoomLevel = 100
  page.value.autoWidth = false
}

// 最佳宽度
const autoWidth = (auto = true, padding = 50) => {
  if (auto && page.value.autoWidth) {
    zoomReset()
    return
  }
  try {
    const editorEl = document.querySelector(
      `${container} .pdoc-zoomable-container`,
    )
    const pageEl = editorEl?.querySelector('.pdoc-zoomable-content')
    // A page as wide as the area has the floating column beside it at the column's full width
    // (`.pdoc-main-floating-room` in container/page.vue), so it is fitted to what is left then, not
    // to the area as it is at this zoom.
    const roomEl = document.querySelector(
      `${container} .pdoc-main-floating-room`,
    )
    const roomToCome = roomEl
      ? parseFloat(getComputedStyle(roomEl).maxWidth) - roomEl.offsetWidth
      : 0
    const editorWidth =
      (editorEl?.clientWidth || 0) -
      (Number.isFinite(roomToCome) ? Math.max(0, roomToCome) : 0)
    const pageWidth = pageEl?.clientWidth || 0
    page.value.zoomLevel = Math.floor(
      Number((editorWidth - padding * 2) / pageWidth) * 100,
    )

    page.value.autoWidth = true
  } catch (e) {
    page.value.autoWidth = false
    useMessage('error', {
      attach: container,
      content: t('zoom.autoWidthError'),
    })
    console.warn('Page auto width calculation error', e)
  }
}

watch(
  () => page.value.showToc,
  () => {
    if (page.value.autoWidth) {
      autoWidth()
    }
  },
)

// 多语言
const langs = [
  { content: '🇨🇳 简体中文', value: 'zh-CN' },
  { content: '🇱🇷 English', value: 'en-US' },
]
const setLocale = inject('setLocale')

const lang = computed(
  () => langs.find((item) => item.value === locale.value)?.content,
)
const changeLang = (dropdownItem) => {
  const { value } = dropdownItem
  if (lang.value === value) {
    return
  }
  setLocale(value, false)
}

const toggleSpellcheck = () => {
  if ($document.value) {
    $document.value.enableSpellcheck = !$document.value.enableSpellcheck
  }
}

// 快捷键
watch(
  () => editor.value,
  () => {
    editor.value?.on('focus', () => {
      useHotkeys('ctrl+f11, command+f11', toggleFullscreen)
      useHotkeys('ctrl+0,command+0', autoWidth)
      useHotkeys('ctrl+-,command+-', zoomOut)
      useHotkeys('ctrl+=,command+=', zoomIn)
      useHotkeys('ctrl+1,command+1', zoomReset)
    })
  },
  { immediate: true },
)
</script>

<style lang="less" scoped>
.pdoc-status-bar {
  padding: 6px;
  display: flex;
  justify-content: space-between;
  font-size: var(--pdoc-font-size-small);
  border-top: solid 1px var(--pdoc-border-color);

  @media screen and (max-width: 640px) {
    overflow-x: auto;
    &::-webkit-scrollbar {
      display: none;
    }
  }
  .pdoc-status-bar-split {
    height: 16px;
    width: 1px;
    background-color: var(--pdoc-border-color);
    margin: 0 10px;
  }
  .pdoc-status-bar-button {
    --td-comp-size-xs: 18px;
    --td-comp-paddingLR-l: 8px;
    --td-radius-default: 2px;
    font-size: 14px;
    margin: 0 4px;
    color: var(--pdoc-text-color);
    &:not(.auto-width) {
      width: var(--td-comp-size-xs);
    }
    &.auto-width {
      --td-comp-paddingLR-s: 0;
      width: auto;
      :deep(.pdoc-button__text) {
        display: flex;
        align-items: center;
        gap: 3px;
        font-size: 12px;
        .pdoc-icon {
          font-size: 14px;
        }
      }
    }
    &.word-count {
      padding-left: 2px;
      padding-right: 0;
      :deep(.pdoc-button__text) {
        display: flex;
        align-items: center;
        .pdoc-icon {
          margin-left: 3px;
          transform: rotate(180deg);
        }
      }
    }
    :deep(.pdoc-button__text) {
      padding: 0 5px;
    }
    &.active {
      background-color: var(--pdoc-button-hover-background);
      border-color: var(--pdoc-button-hover-background);
      color: var(--pdoc-primary-color);
    }
  }
  &-left {
    display: flex;
    align-items: center;
  }

  &-right {
    display: flex;
    align-items: center;
    .pdoc-zoom-level-bar {
      width: 240px;
      display: flex;
    }
    @media screen and (max-width: 720px) {
      .pdoc-zoom-level-bar {
        width: auto;
      }
      .pdoc-zoom-level-slider,
      .pdoc-lang-button {
        display: none !important;
      }
    }
  }
}
.pdoc-layout-dropdown-item {
  display: flex;
  align-items: center;
  gap: 5px;
}
.pdoc-preview-bar {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  bottom: 30px;
  border-radius: var(--pdoc-radius-medium);
  padding: 8px;
  overflow: hidden;
  user-select: none;
  display: flex;
  background: var(--pdoc-color-white);
  box-shadow:
    var(--td-shadow-2), var(--td-shadow-inset-top),
    var(--td-shadow-inset-right), var(--td-shadow-inset-bottom),
    var(--td-shadow-inset-left);
  gap: 5px;
  .pdoc-preview-countdown {
    display: flex;
    align-items: center;
    padding: 0 12px;
    background-color: var(--pdoc-button-hover-background);
    border-radius: var(--pdoc-radius-medium);
    font-size: 14px;
    color: var(--pdoc-text-color-light);
  }
  .item {
    padding: 6px;
    border-radius: 8px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    position: relative;
    z-index: 1;
    font-size: 12px;
    width: 22px;
    height: 22px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--pdoc-text-color-light);
    border-radius: var(--pdoc-radius-medium);
    cursor: pointer;
    &:hover {
      background-color: var(--pdoc-button-hover-background);
      color: var(--pdoc-text-color);
    }
    &.active {
      background-color: var(--pdoc-button-hover-background);
      color: var(--pdoc-primary-color);
    }
    :deep(.pdoc-icon) {
      font-size: 20px;
    }
  }
}
</style>

<style lang="less">
.pdoc-shortcuts-drawer-header {
  display: flex;
  align-items: center;
  font-weight: 400;
  color: var(--pdoc-text-color);
  .pdoc-icon {
    font-size: 20px;
    margin-right: 6px;
  }
}
.pdoc-drawer__close-btn {
  margin-right: 3px;
}

.pdoc-layout-timing {
  padding: 0 8px;
  font-size: 12px;
  color: var(--pdoc-text-color-light);
  white-space: nowrap;
  cursor: pointer;
  border-radius: 3px;
  &:hover {
    background-color: var(--td-bg-color-container-hover);
  }
  // No spinner and no colour change on the working state: this sits in a bar the writer reads at a
  // glance, and a measurement that draws attention to itself would be a second thing to ignore.
  &.working {
    font-style: italic;
  }
}

.pdoc-layout-delay {
  padding: 10px 12px;
  width: 200px;
  font-size: 12px;
  color: var(--pdoc-text-color);
  &-title {
    margin-bottom: 8px;
  }
  &-help {
    margin-top: 8px;
    line-height: 1.5;
    color: var(--pdoc-text-color-light);
    word-break: normal;
    overflow-wrap: break-word;
  }
}

.pdoc-word-count {
  margin-right: 0.25em;
  &-detail {
    padding: 10px 0 8px;
    width: 160px;
    font-size: 12px;
    color: var(--pdoc-text-color-light);
    ul {
      padding: 0;
      margin: 0;
    }
    li {
      list-style: none;
      cursor: default;
      padding: 0 12px;
      display: flex;
      justify-content: space-between;
      line-height: 28px;
      color: var(--pdoc-text-color);
      &:hover {
        background-color: var(--td-bg-color-container-hover);
      }
    }
  }
  &-title {
    padding: 0 12px;
    margin-bottom: 3px;
  }
}
</style>
