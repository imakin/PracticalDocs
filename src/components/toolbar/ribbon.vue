<template>
  <div class="pdoc-ribbon-menu">
    <div v-if="menus.length > 1" class="pdoc-ribbon-tabs">
      <div
        v-for="item in menus"
        :key="item.value"
        class="pdoc-ribbon-tabs-item"
        :class="{ active: currentMenu === item.value }"
        @click="changeMenu(item.value)"
      >
        {{ item.label }}
      </div>
    </div>
    <toolbar-scrollable ref="scrollableRef" class="pdoc-scrollable-container">
      <div class="pdoc-ribbon-container">
        <!--
          Renders the Open & Load dialog only; its button, and Save to JSON, were dropped. It sits
          outside the Home tab's block: Open Document... in the save status popup opens it from
          whichever tab is shown, and inside that block it did not exist on any other tab. The dialog
          is teleported to the editor container, so it adds nothing to the ribbon.
        -->
        <menus-toolbar-base-open-json v-if="!disableMenu('open-json')" />
        <template v-if="currentMenu === 'base'">
          <div class="pdoc-virtual-group">
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-base-undo />
              <menus-toolbar-base-redo />
            </div>
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-base-format-painter />
              <menus-toolbar-base-clear-format />
            </div>
          </div>
          <div class="pdoc-virtual-group">
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-base-font-family />
              <menus-toolbar-base-font-size />
              <menus-toolbar-base-word-wrap />
            </div>
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-base-bold />
              <menus-toolbar-base-italic />
              <menus-toolbar-base-underline />
              <menus-toolbar-base-strike />
              <menus-toolbar-base-subscript />
              <menus-toolbar-base-superscript />
              <menus-toolbar-base-color />
              <menus-toolbar-base-background-color />
              <menus-toolbar-base-highlight v-if="!disableMenu('highlight')" />
              <menus-toolbar-base-letter-spacing />
            </div>
          </div>
          <div class="pdoc-virtual-group">
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-base-ordered-list />
              <menus-toolbar-base-bullet-list />
              <menus-toolbar-base-task-list v-if="!disableMenu('task-list')" />
              <menus-toolbar-base-indent />
              <menus-toolbar-base-outdent />
              <menus-toolbar-base-line-height
                v-if="!disableMenu('line-height')"
              />
              <menus-toolbar-base-margin v-if="!disableMenu('margin')" />
            </div>
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-base-align-left />
              <menus-toolbar-base-align-center />
              <menus-toolbar-base-align-right />
              <menus-toolbar-base-align-justify />
              <menus-toolbar-base-align-distributed />
              <menus-toolbar-base-code v-if="!disableMenu('code')" />
              <menus-toolbar-base-quote v-if="!disableMenu('quote')" />
              <menus-toolbar-base-select-all
                v-if="!disableMenu('select-all')"
              />
            </div>
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-base-heading />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-base-markdown v-if="!disableMenu('markdown')" />
            <menus-toolbar-base-markdown-block
              v-if="!disableMenu('markdown-block')"
            />
            <menus-toolbar-base-markdown-styles
              v-if="!disableMenu('markdown-styles')"
            />
            <menus-toolbar-base-render-markdown
              v-if="!disableMenu('render-markdown')"
            />
            <menus-toolbar-base-search-replace />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-base-print v-if="!disableMenu('print')" />
          </div>
          <div class="virtual-group is-slot">
            <slot name="toolbar_base" toolbar-mode="ribbon" />
          </div>
        </template>
        <template v-if="currentMenu === 'insert'">
          <div class="pdoc-virtual-group">
            <menus-toolbar-insert-link v-if="!disableMenu('link')" />
            <menus-toolbar-insert-image v-if="!disableMenu('image')" />
            <menus-toolbar-insert-video v-if="!disableMenu('video')" />
            <menus-toolbar-insert-audio v-if="!disableMenu('audio')" />
            <menus-toolbar-insert-file v-if="!disableMenu('file')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-insert-text-box v-if="!disableMenu('text-box')" />
            <menus-toolbar-insert-details v-if="!disableMenu('details')" />
            <menus-toolbar-insert-code-block
              v-if="!disableMenu('code-block')"
            />
            <menus-toolbar-insert-symbol v-if="!disableMenu('symbol')" />
            <menus-toolbar-insert-chinese-date
              v-if="!disableMenu('chinese-date')"
            />
            <menus-toolbar-insert-emoji v-if="!disableMenu('emoji')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-insert-tag v-if="!disableMenu('tag')" />
            <menus-toolbar-insert-columns v-if="!disableMenu('columns')" />
            <menus-toolbar-insert-callout v-if="!disableMenu('callout')" />
            <menus-toolbar-insert-mention v-if="!disableMenu('mention')" />
            <menus-toolbar-insert-option-box
              v-if="!disableMenu('option-box')"
            />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-insert-hard-break
              v-if="!disableMenu('hard-break')"
            />
            <menus-toolbar-insert-hr v-if="!disableMenu('hr')" />
            <menus-toolbar-insert-bookmark v-if="!disableMenu('bookmark')" />
            <menus-toolbar-insert-footnote v-if="!disableMenu('footnote')" />
            <menus-toolbar-insert-caption v-if="!disableMenu('caption')" />
            <menus-toolbar-insert-cross-reference
              v-if="!disableMenu('cross-reference')"
            />
            <menus-toolbar-insert-citation v-if="!disableMenu('citation')" />
            <menus-toolbar-insert-toc v-if="!disableMenu('toc')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-insert-template v-if="!disableMenu('template')" />
            <menus-toolbar-insert-web-page v-if="!disableMenu('web-page')" />
          </div>
          <div class="virtual-group is-slot">
            <slot name="toolbar_insert" toolbar-mode="ribbon" />
          </div>
        </template>
        <template v-if="currentMenu === 'table'">
          <div class="pdoc-virtual-group">
            <menus-toolbar-table-insert />
            <menus-toolbar-table-fix />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-table-cells-align />
            <menus-toolbar-table-cells-background />
            <menus-toolbar-table-cell-borders />
          </div>
          <div class="pdoc-virtual-group">
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-table-add-row-before />
              <menus-toolbar-table-add-row-after />
              <menus-toolbar-table-delete-row />
            </div>
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-table-add-column-before />
              <menus-toolbar-table-add-column-after />
              <menus-toolbar-table-delete-column />
            </div>
          </div>
          <div class="pdoc-virtual-group">
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-table-merge-cells />
            </div>
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-table-split-cell />
            </div>
          </div>
          <div class="pdoc-virtual-group">
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-table-toggle-header-row />
              <menus-toolbar-table-toggle-header-column />
            </div>
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-table-toggle-header-cell />
            </div>
          </div>
          <div class="pdoc-virtual-group">
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-table-next-cell />
            </div>
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-table-previous-cell />
            </div>
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-table-delete />
          </div>
          <div class="virtual-group is-slot">
            <slot name="toolbar_table" toolbar-mode="ribbon" />
          </div>
        </template>
        <template v-if="currentMenu === 'tools'">
          <div class="pdoc-virtual-group">
            <menus-toolbar-tools-signature v-if="!disableMenu('signature')" />
            <menus-toolbar-tools-stamp v-if="!disableMenu('stamp')" />
            <menus-toolbar-tools-qrcode v-if="!disableMenu('qrcode')" />
            <menus-toolbar-tools-barcode v-if="!disableMenu('barcode')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-tools-math v-if="!disableMenu('math')" />
            <menus-toolbar-tools-diagrams v-if="!disableMenu('diagrams')" />
            <menus-toolbar-tools-echarts v-if="!disableMenu('echarts')" />
            <!-- <menus-toolbar-tools-mind-map v-if="!disableMenu('mind-map')" /> -->
            <menus-toolbar-tools-mermaid v-if="!disableMenu('mermaid')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-tools-chinese-case
              v-if="!disableMenu('chinese-case')"
            />
          </div>
          <div class="pdoc-virtual-group is-slot">
            <slot name="toolbar_tools" toolbar-mode="ribbon" />
          </div>
        </template>
        <template v-if="currentMenu === 'page'">
          <div class="pdoc-virtual-group">
            <div class="pdoc-virtual-group-row">
              <menus-toolbar-page-margin />
              <div>
                <div class="pdoc-virtual-group-row">
                  <menus-toolbar-page-size v-if="page.layout === 'page'" />
                </div>
                <div class="pdoc-virtual-group-row">
                  <menus-toolbar-page-orientation
                    v-if="page.layout === 'page'"
                  />
                </div>
              </div>
            </div>
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-page-break />
            <menus-toolbar-page-break-marks />
            <menus-toolbar-page-line-number />
            <menus-toolbar-page-numbering />
            <menus-toolbar-page-watermark v-if="!disableMenu('watermark')" />
            <menus-toolbar-page-background v-if="!disableMenu('background')" />
          </div>
          <div class="virtual-group is-slot">
            <slot name="toolbar_page" toolbar-mode="ribbon" />
          </div>
        </template>
        <template v-if="currentMenu === 'view'">
          <div class="pdoc-virtual-group">
            <menus-toolbar-view-toc v-if="!disableMenu('toc')" />
            <menus-toolbar-view-fullscreen v-if="!disableMenu('fullscreen')" />
            <menus-toolbar-view-preview v-if="!disableMenu('preview')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-view-page v-if="!disableMenu('layout-page')" />
            <menus-toolbar-view-web v-if="!disableMenu('layout-web')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-view-zoom v-if="!disableMenu('zoom')" />
            <menus-toolbar-view-zoom-original
              v-if="!disableMenu('zoom-original')"
            />
            <menus-toolbar-view-zoom-auto v-if="!disableMenu('zoom-auto')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-view-skin v-if="!disableMenu('skin')" />
            <menus-toolbar-view-theme v-if="!disableMenu('theme')" />
            <menus-toolbar-view-locale v-if="!disableMenu('locale')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-view-reset v-if="!disableMenu('reset')" />
          </div>
          <div class="virtual-group is-slot">
            <slot name="toolbar_view" toolbar-mode="ribbon" />
          </div>
        </template>
        <template v-if="currentMenu === 'export'">
          <div class="pdoc-virtual-group">
            <menus-toolbar-export-image v-if="!disableMenu('export-image')" />
            <menus-toolbar-export-pdf v-if="!disableMenu('export-pdf')" />
            <menus-toolbar-export-pdf-bookmarks
              v-if="!disableMenu('export-pdf-bookmarks')"
            />
            <menus-toolbar-export-text v-if="!disableMenu('export-text')" />
          </div>
          <div class="pdoc-virtual-group">
            <menus-toolbar-export-share v-if="!disableMenu('share')" />
            <menus-toolbar-export-embed v-if="!disableMenu('embed')" />
          </div>
          <div class="virtual-group is-slot">
            <slot name="toolbar_export" toolbar-mode="ribbon" />
          </div>
        </template>
      </div>
    </toolbar-scrollable>
  </div>
</template>

<script setup>
const props = defineProps({
  menus: {
    type: Array,
    default: () => [],
  },
  currentMenu: {
    type: String,
    default: '',
  },
})
const emits = defineEmits(['menu-change'])

const options = inject('options')
const page = inject('page')
const disableMenu = (name) => {
  return options.value.disableExtensions.includes(name)
}

const scrollableRef = $ref(null)
const changeMenu = async (menu) => {
  emits('menu-change', menu)
  await nextTick()
  if (scrollableRef) {
    scrollableRef.update()
  }
}
</script>

<style lang="less" scoped>
.pdoc-ribbon-menu {
  width: 100%;
}
.pdoc-ribbon-tabs {
  padding: 10px 10px 0;
  display: flex;
  &-item {
    font-size: var(--pdoc-font-size-small);
    margin-right: 25px;
    cursor: pointer;
    display: flex;
    align-items: center;
    flex-direction: column;
    &:hover {
      font-weight: 600;
      &::after {
        display: block;
        content: '';
        height: 3px;
        width: 100%;
        margin-top: 5px;
        background-color: var(--pdoc-border-color);
      }
    }
    &.active {
      color: var(--pdoc-primary-color);
      font-weight: 600;
      &::after {
        display: block;
        content: '';
        height: 3px;
        width: 100%;
        margin-top: 5px;
        background-color: var(--pdoc-primary-color);
        transition: width 0.3s;
      }
      &:hover::after {
        width: 120%;
      }
    }
    @media screen and (max-width: 640px) {
      margin-right: 10px;
    }
  }
}
.pdoc-scrollable-container {
  width: 100%;
  padding: 10px;
  box-sizing: border-box;
}
.pdoc-ribbon-container {
  display: flex;
  height: 56px;
  flex-shrink: 0;
  .pdoc-virtual-group {
    padding: 0 20px;
    border-left: solid 1px var(--pdoc-border-color-light);
    flex-shrink: 0;
    &:empty {
      display: none;
    }
    &:first-child {
      padding-left: 0;
    }
    &:first-child,
    &.is-slot:empty {
      border-left: none;
    }
    &-row {
      display: flex;
      align-items: center;
      :deep(> *:not(:last-child)) {
        margin-right: 5px;
      }
      &:not(:last-child) {
        margin-bottom: 5px;
      }
    }
  }
}
</style>

<style lang="less">
.pdoc-skin-modern .pdoc-ribbon-tabs {
  padding: 14px 15px 0 !important;
}
</style>
