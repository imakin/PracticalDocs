<template>
  <menus-button
    v-if="options.document?.enableMarkdown"
    :text="t('base.markdown.text')"
    ico="markdown"
    :tooltip="
      markdownMode ? t('base.markdown.disable') : t('base.markdown.enable')
    "
    :menu-active="markdownMode"
    huge
    @menu-click="toggleMarkdownMode"
  />
</template>

<script setup>
import { markdownModeKey } from '@/utils/markdown-mode'

const container = inject('container')
const destroyed = inject('destroyed')
const options = inject('options')
// Kept in this browser, so that it outlives the reload switching asks for (`src/utils/markdown-mode.js`).
const markdownMode = useStorage(markdownModeKey(options.value), true)

const toggleMarkdownMode = () => {
  const dialog = useConfirm({
    attach: container,
    theme: 'warning',
    header: markdownMode.value
      ? t('base.markdown.disable')
      : t('base.markdown.enable'),
    body: t('base.markdown.message'),
    confirmBtn: {
      theme: 'warning',
      content: t('base.markdown.toggle'),
    },
    async onConfirm() {
      markdownMode.value = !markdownMode.value
      dialog.destroy()
      await nextTick()
      window.location.reload()
    },
  })
}
</script>
