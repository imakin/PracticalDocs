<template>
  <menus-button
    v-if="canShowCrop"
    ico="cutting"
    :text="buttonText"
    :menu-active="isCropping"
    @menu-click="toggleCrop"
  />
</template>

<script setup>
import { getSelectionNode } from '@/utils/selection'

const editor = inject('editor')

// A block picture and a picture inside a sentence crop alike.
const IMAGE_NODE_NAMES = ['image', 'inlineImage']

const image = computed(() => {
  if (!editor.value) {
    return null
  }
  const node = getSelectionNode(editor.value)
  return IMAGE_NODE_NAMES.includes(node?.type?.name) ? node : null
})

const selectedPos = computed(() => {
  const selection = editor.value?.state?.selection
  return IMAGE_NODE_NAMES.includes(selection?.node?.type?.name)
    ? selection.from
    : null
})

const isCropping = computed(
  () => selectedPos.value === editor.value?.storage?.image?.cropper?.activePos,
)

const canShowCrop = computed(
  () => !!image.value && image.value.attrs?.type?.startsWith?.('image'),
)

const buttonText = computed(() =>
  isCropping.value
    ? t('bubbleMenu.image.applyCrop')
    : t('bubbleMenu.image.crop'),
)

const toggleCrop = () => {
  editor.value?.commands.toggleImageCrop()
}
</script>
