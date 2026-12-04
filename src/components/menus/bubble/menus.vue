<template>
  <template v-if="is('link') && attrs('link').href">
    <menus-bubble-link-open />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-toolbar-insert-link ico="edit" :text="t('insert.link.edit')" />
    <menus-bubble-link-copy />
    <menus-bubble-link-unlink />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-bubble-node-delete />
  </template>
  <template
    v-else-if="
      ((is('image') && !attrs('image').error) ||
        (is('inlineImage') && !attrs('inlineImage').error)) &&
      isNodeSelection()
    "
  >
    <menus-toolbar-base-align-left />
    <menus-toolbar-base-align-center />
    <menus-toolbar-base-align-right />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-bubble-image-proportion />
    <menus-bubble-image-draggable />
    <menus-bubble-image-title v-if="is('image')" />
    <menus-bubble-image-crop />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-bubble-image-flip />
    <menus-bubble-image-rotate />
    <menus-bubble-image-reset />
    <menus-bubble-image-reset-all />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-bubble-image-preview
      v-if="
        attrs('image')?.type?.startsWith('image') ||
        attrs('inlineImage')?.type?.startsWith('image')
      "
    />
    <menus-bubble-image-edit />
    <menus-bubble-image-open />
    <menus-bubble-node-duplicate
      v-if="is('image') && attrs('image').draggable"
    />
    <!--
      To File puts a file block where the picture was, so it is offered for a block picture only: in
      place of an inline picture it would split the sentence. It read the block picture's attributes
      for both kinds, and an inline picture has none, so a click on one threw here and left it with no
      bubble at all.
    -->
    <menus-bubble-node-tofile
      v-if="
        is('image') &&
        attrs('image').type?.startsWith('image') &&
        attrs('image').previewType !== null
      "
    />
    <menus-bubble-image-convert />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-bubble-node-delete />
  </template>
  <template
    v-else-if="is('video') || is('audio') || is('file') || is('iframe')"
  >
    <menus-toolbar-base-align-left />
    <menus-toolbar-base-align-center />
    <menus-toolbar-base-align-right />
    <template v-if="is('file')">
      <menus-bubble-file-width />
    </template>
    <div class="pdoc-bubble-menu-divider"></div>
    <template v-if="is('iframe')">
      <menus-bubble-webpage-clickable />
      <menus-toolbar-insert-web-page
        v-if="!disable('web-page')"
        ico="edit"
        :page-type="attrs('iframe')?.type"
        :page-url="attrs('iframe')?.src"
      />
      <menus-bubble-webpage-open />
      <div class="pdoc-bubble-menu-divider"></div>
    </template>
    <menus-bubble-file-download
      v-if="is('file') || is('video') || is('audio')"
    />
    <menus-bubble-node-tofile v-if="is('video') || is('audio')" />
    <menus-bubble-node-delete />
  </template>
  <template v-else-if="is('table')">
    <menus-toolbar-table-cells-align />
    <menus-toolbar-table-cells-background />
    <!-- <menus-toolbar-table-border-color  /> -->
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-toolbar-table-add-row-before />
    <menus-toolbar-table-add-row-after />
    <menus-toolbar-table-add-column-before />
    <menus-toolbar-table-add-column-after />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-toolbar-table-delete-row />
    <menus-toolbar-table-delete-column />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-toolbar-table-merge-cells />
    <menus-toolbar-table-split-cell />
  </template>
  <template v-else-if="is('tag')">
    <menus-bubble-tag-input />
    <menus-bubble-tag-builtin />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-bubble-tag-color />
    <menus-bubble-tag-background />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-bubble-tag-delete />
  </template>
  <template v-else-if="is('echarts')">
    <menus-toolbar-base-align-left />
    <menus-toolbar-base-align-center />
    <menus-toolbar-base-align-right />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-toolbar-tools-echarts ico="setting" />
    <menus-bubble-node-delete />
  </template>
  <template v-else-if="is('optionBox')">
    <menus-toolbar-base-font-size :select="false" />
    <menus-toolbar-base-bold />
    <menus-toolbar-base-italic />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-toolbar-base-color />
    <menus-toolbar-base-background-color />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-toolbar-insert-option-box edit />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-bubble-node-delete />
  </template>
  <template v-else-if="is('blockMath') || is('inlineMath')">
    <menus-bubble-math />
    <menus-bubble-node-delete />
  </template>
  <template v-else-if="is('toc')">
    <!-- A document map has no text to select, so the only place its settings can be reached is the
         block itself. -->
    <menus-bubble-toc />
  </template>
  <template
    v-else-if="
      is('pageBreak') ||
      is('horizontalRule') ||
      is('codeBlock') ||
      attrs('image').error ||
      attrs('inlineImage').error
    "
  >
    <menus-bubble-node-delete
      v-if="attrs('image').error || attrs('inlineImage').error"
    />
  </template>
  <template v-else>
    <menus-toolbar-base-font-size :select="false" />
    <div
      v-if="!disable('font-size-increase') || !disable('font-size-decrease')"
      class="pdoc-bubble-menu-divider"
    ></div>
    <menus-toolbar-base-bold />
    <menus-toolbar-base-italic />
    <menus-toolbar-base-underline />
    <menus-toolbar-base-strike />
    <menus-toolbar-base-uppercase />
    <menus-toolbar-base-lowercase />
    <menus-toolbar-base-capitalize />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-toolbar-base-align-dropdown />
    <menus-toolbar-insert-link v-if="!disable('link')" />
    <div class="pdoc-bubble-menu-divider"></div>
    <menus-toolbar-base-color />
    <template v-if="!is('textBox')">
      <menus-toolbar-base-background-color />
      <menus-toolbar-base-highlight v-if="!disable('highlight')" />
    </template>
    <template v-else>
      <menus-bubble-text-box-border />
      <menus-bubble-text-box-background />
      <menus-bubble-text-box-writing-mode />
      <div class="pdoc-bubble-menu-divider"></div>
      <menus-bubble-node-delete />
    </template>
  </template>
  <template v-if="editor?.state?.selection">
    <slot
      name="bubble_menu"
      :node-type="getCurrentNode('name')"
      :node-attrs="getCurrentNode('attrs')"
    />
  </template>
</template>

<script setup>
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'

const editor = inject('editor')
const options = inject('options')

const disable = (name) => {
  return options.value.disableExtensions.includes(name)
}
const is = (type) => {
  const editorIns = editor.value
  if (!editorIns) return false

  if (type === 'table') {
    const { selection } = editorIns.state
    return selection instanceof CellSelection
  }

  return editorIns.isActive(type)
}
const isNodeSelection = () =>
  editor.value?.state.selection instanceof NodeSelection
const attrs = (type) => {
  return editor.value.getAttributes(type)
}

const getCurrentNode = (type) => {
  const { state } = editor.value
  const { selection } = state
  const { $from } = selection
  const currentNode = selection.node || $from.parent
  if (type === 'name') {
    return currentNode.type.name
  }
  if (type === 'attrs') {
    return currentNode.type.attrs
  }
}
</script>

<style lang="less">
.pdoc-bubble-menu-divider {
  width: 1px;
  border-right: solid 1px var(--pdoc-border-color-light);
  height: 16px;
  margin: 0 5px 0 0;
  &:last-child:is(.pdoc-bubble-menu-divider) {
    display: none;
  }
}
</style>
