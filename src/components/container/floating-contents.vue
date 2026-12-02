<template>
  <!--
    Asked for by the writer: a small contents beside the page, above the back-to-top button, so a long
    document can be crossed without scrolling back to its table of contents. It floats over the
    editor's own background, never over a sheet: where the grey beside the page is too narrow, the page
    area makes room for it (page.vue). The writer can hide it; whether it is shown is remembered by the
    browser.
  -->
  <div v-if="!page.preview?.enabled" class="pdoc-floating-contents">
    <div
      v-if="visible"
      class="pdoc-floating-contents-panel pdoc-scrollbar"
      role="navigation"
      :aria-label="t('toc.floatingTitle')"
    >
      <p v-if="entries.length === 0" class="pdoc-floating-contents-empty">
        {{ t('toc.floatingEmpty') }}
      </p>
      <div
        v-for="entry in entries"
        :key="entry.id"
        class="pdoc-floating-contents-row"
        :data-heading-id="entry.id"
        :style="{ '--pdoc-floating-contents-indent': entry.indent }"
        :title="[entry.label, entry.text].filter(Boolean).join(' ')"
        @click="goToHeading(entry)"
      >
        <span v-if="entry.label" class="pdoc-floating-contents-label">{{ entry.label }}</span>
        <span class="pdoc-floating-contents-text">{{ entry.text }}</span>
        <span v-if="entry.page" class="pdoc-floating-contents-page">{{ entry.page }}</span>
      </div>
    </div>
    <t-tooltip
      :content="visible ? t('toc.floatingHide') : t('toc.floatingShow')"
      theme="light"
      placement="left"
      :attach="container"
      :show-arrow="false"
      destroy-on-close
    >
      <button
        type="button"
        class="pdoc-floating-contents-toggle"
        :class="{ active: visible }"
        :aria-label="visible ? t('toc.floatingHide') : t('toc.floatingShow')"
        :aria-pressed="visible"
        @click="visible = !visible"
      >
        <icon name="toc" />
      </button>
    </t-tooltip>
  </div>
</template>

<script setup>
import { TextSelection } from '@tiptap/pm/state'

import { firstTextTop, pageOfElement } from '@/extensions/pagination'
import { sectionHeadings } from '@/utils/heading-scope'

const container = inject('container')
const editor = inject('editor')
const page = inject('page')

// Shown until the writer hides it, and remembered per browser like the other view choices.
const visible = useStorage('practicaldocs:floating-contents-visible', true)

// How far below the top edge of the scrolling area a heading's first line lands after a click, so
// it is not flush against the toolbar.
const SCROLL_GAP = 40
// One level of nesting, measured from the shallowest heading in the document rather than from H1,
// so a document whose chapters are H2 is not indented as a whole.
const INDENT_STEP = 12

let entries = $ref([])

const headingElement = (id) =>
  id ? editor.value?.view?.dom?.querySelector(`[data-toc-id="${CSS.escape(id)}"]`) || null : null

// The number the heading carries, read from the rendered decoration, as the contents block reads it
// (`src/extensions/toc/node-view.vue`), so the two cannot disagree.
const labelOf = (element) =>
  (element?.querySelector('.pdoc-heading-number')?.textContent || '').replace(/\s+/g, ' ').trim()

// The same rule as the contents block: the folio when the sheet shows one, the physical page when
// numbering is off or hidden there, nothing in web layout where there are no sheets.
const pageTextOf = (element) => {
  const sheet = pageOfElement(editor.value, element)
  if (!sheet) return ''
  return sheet.visible && sheet.text !== '' ? sheet.text : String(sheet.index)
}

/**
 * Rebuilt from the headings, the labels the numbering drew and the pages the engine solved. It is
 * asked after every change to the document, and most changes leave the headings as they were, so a
 * cheap key of what the heading store lists decides whether anything is measured at all; labels and
 * pages are read again only when the headings change, the engine announces new pages, the profiles
 * change, or the panel is opened.
 */
let headingsKey = ''
let entriesKey = ''
let timer = 0

const build = () => {
  timer = 0
  if (!visible.value) return
  const instance = editor.value
  if (!instance?.view?.dom) return
  const headings = sectionHeadings(instance)
  const shallowest = headings.reduce(
    (level, item) => Math.min(level, item.originalLevel || 1),
    Number.POSITIVE_INFINITY,
  )
  const next = headings.map((item) => {
    const element = headingElement(item.id)
    return {
      id: item.id,
      pos: item.pos,
      text: (item.textContent || '').replace(/\s+/g, ' ').trim(),
      label: labelOf(element),
      page: pageTextOf(element),
      indent: `${Math.max(0, (item.originalLevel || 1) - shallowest) * INDENT_STEP}px`,
    }
  })
  const key = JSON.stringify(next)
  if (key === entriesKey) return
  entriesKey = key
  entries = next
}

// Once per burst of announcements, after the current task. ProseMirror redraws the headings and
// their numbers synchronously when a transaction is applied, so they are in the DOM by then. A timer
// rather than an animation frame: a tab without frames - a background one - would never update.
const scheduleBuild = () => {
  if (timer) return
  timer = setTimeout(build, 0)
}

// On the editor's own `update` event rather than a Vue watch on the store: the heading store is
// rewritten synchronously by the TableOfContents extension's `onTransaction`, which runs before
// `update`, while `@tiptap/vue-3` tells Vue about storage only two animation frames later.
const checkHeadings = () => {
  const key = JSON.stringify(
    sectionHeadings(editor.value).map((item) => [item.id, item.textContent, item.originalLevel]),
  )
  if (key === headingsKey) return
  headingsKey = key
  scheduleBuild()
}

watch(visible, (shown) => {
  if (shown) {
    // Nothing was measured while it was hidden.
    entriesKey = ''
    scheduleBuild()
  }
})

let detach = null
watch(
  () => editor.value,
  (instance) => {
    detach?.()
    detach = null
    if (!instance?.on) return
    instance.on('update', checkHeadings)
    instance.on('paginationChanged', scheduleBuild)
    instance.on('profilesChanged', scheduleBuild)
    detach = () => {
      instance.off?.('update', checkHeadings)
      instance.off?.('paginationChanged', scheduleBuild)
      instance.off?.('profilesChanged', scheduleBuild)
    }
    headingsKey = ''
    checkHeadings()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  detach?.()
  detach = null
  if (timer) clearTimeout(timer)
  timer = 0
})

// The heading's position: the one the store gave, checked against the document, else found again by
// its id - a store that has not caught up with the last transaction must not move the cursor into
// some other block.
const headingPos = (doc, entry) => {
  if (doc.nodeAt(entry.pos)?.attrs?.['data-toc-id'] === entry.id) return entry.pos
  let found = null
  doc.descendants((node, pos) => {
    if (found !== null) return false
    if (node.attrs?.['data-toc-id'] === entry.id) found = pos
    return found === null
  })
  return found
}

/**
 * Bring the heading's first line to the top of the page area and put the cursor at its start, so
 * what the writer types next goes where they are looking. Measured from the rendered line, which
 * already carries the zoom, so no zoom arithmetic is needed.
 *
 * A jump, not the page area's smooth scroll: across a thesis the animation is only a delay, and it
 * does not run at all where the browser draws no frames.
 */
const goToHeading = (entry) => {
  const instance = editor.value
  const element = headingElement(entry.id)
  const scroller = document.querySelector(`${container} .pdoc-zoomable-container`)
  if (!instance || !element || !scroller) return
  const top =
    scroller.scrollTop + firstTextTop(element) - scroller.getBoundingClientRect().top - SCROLL_GAP
  scroller.scrollTo({ top: Math.max(0, Math.round(top)), behavior: 'instant' })

  const { state, view } = instance
  const pos = headingPos(state.doc, entry)
  if (pos === null) return
  view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(pos + 1))))
  view.focus()
}
</script>

<style lang="less">
.pdoc-floating-contents {
  // A column ending in the toggle, with the panel above it. Only the panel and the toggle take the
  // pointer; the rest of this box lies over the page and lets clicks through.
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  flex: 0 1 auto;
  min-height: 0;
  pointer-events: none;
}

.pdoc-floating-contents-panel {
  pointer-events: auto;
  box-sizing: border-box;
  // Set beside the room the page area makes for it (`.pdoc-main-page-area` in page.vue).
  width: var(--pdoc-floating-contents-width);
  max-height: 45vh;
  // Shrinks below that in a short window instead of running under the toolbar.
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px 0;
  background-color: var(--td-bg-color-container);
  border: 0.5px solid var(--td-component-border);
  border-radius: var(--td-radius-medium);
  box-shadow: var(--td-shadow-3);
  color: var(--pdoc-text-color);
  font-size: 12px;
  line-height: 1.5;
}

.pdoc-floating-contents-empty {
  margin: 0;
  padding: 4px 10px;
  color: var(--pdoc-text-color-light);
}

.pdoc-floating-contents-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  box-sizing: border-box;
  width: 100%;
  // The row's own padding plus the heading's depth, so the shallowest level keeps its distance from
  // the panel's edge.
  margin: 0;
  padding: 2px 10px 2px calc(10px + var(--pdoc-floating-contents-indent, 0px));
  cursor: pointer;
  white-space: nowrap;

  &:hover {
    background-color: var(--pdoc-button-hover-background);
  }

  .pdoc-floating-contents-label {
    flex: 0 0 auto;
    font-variant-numeric: tabular-nums;
  }

  .pdoc-floating-contents-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pdoc-floating-contents-page {
    flex: 0 0 auto;
    color: var(--pdoc-text-color-light);
    font-variant-numeric: tabular-nums;
  }
}

// The same box as the back-to-top button below it, small size.
.pdoc-floating-contents-toggle {
  pointer-events: auto;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: var(--td-comp-size-xxl);
  height: var(--td-comp-size-xxl);
  padding: 0;
  font-size: 20px;
  color: var(--td-text-color-primary);
  background-color: var(--td-bg-color-container);
  border: 0.5px solid var(--td-component-border);
  border-radius: var(--td-radius-medium);
  box-shadow: var(--td-shadow-3);
  cursor: pointer;
  opacity: 0.9;

  &:hover {
    opacity: 1;
    border: solid 1px var(--pdoc-primary-color);
  }

  &.active {
    color: var(--pdoc-primary-color);
  }
}
</style>
