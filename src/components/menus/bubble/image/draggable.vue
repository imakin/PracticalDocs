<template>
  <menus-button
    ico="image-draggable"
    :text="t('bubbleMenu.image.draggable')"
    :menu-active="isDraggable"
    @menu-click="toggleDraggable"
  />
</template>

<script setup>
import { getSelectionNode } from '@/utils/selection'

const editor = inject('editor')

const isDraggable = computed(() => {
  const image = editor.value ? getSelectionNode(editor.value) : null
  return !!image?.attrs?.draggable
})

const toggleDraggable = () => {
  const image = editor.value ? getSelectionNode(editor.value) : null
  if (image) {
    editor.value?.commands.updateAttributes(image.type, {
      draggable: !image.attrs.draggable,
    })
  }
}
</script>
