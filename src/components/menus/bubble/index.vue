<template>
  <bubble-menu
    v-if="editor"
    class="pdoc-editor-bubble-menu"
    :editor="editor"
    :options="bubbleOptions"
    :style="closed ? { display: 'none' } : undefined"
  >
    <menus-bubble-menus v-if="options?.document?.enableBubbleMenu">
      <template #bubble_menu="props">
        <slot name="bubble_menu" v-bind="props" />
      </template>
    </menus-bubble-menus>
  </bubble-menu>
</template>

<script setup>
import { NodeSelection } from '@tiptap/pm/state'
import { BubbleMenu } from '@tiptap/vue-3/menus'

const editor = inject('editor')
const options = inject('options')

const PICTURE_TYPES = ['image', 'inlineImage']
// The space between the bubble and what it is placed against, and kept inside a picture's edge.
const GAP = 8

// The selected picture's parts as drawn: its figure (the bubble's reference), the picture itself, and
// the bottom of its sheet's text area. Null when the selection is not a picture.
const selectedPicture = () => {
  const instance = editor.value
  const selection = instance?.state?.selection
  if (
    !(selection instanceof NodeSelection) ||
    !PICTURE_TYPES.includes(selection.node.type.name)
  ) {
    return null
  }
  const dom = instance.view.nodeDOM(selection.from)
  const figure = dom?.matches?.('[data-node-view-wrapper]')
    ? dom
    : dom?.querySelector?.('[data-node-view-wrapper]')
  const frame = figure?.querySelector('.pdoc-node-image-frame')
  if (!figure || !frame) {
    return null
  }
  const box = figure.getBoundingClientRect()
  const sheet = [
    ...document.querySelectorAll('.pdoc-page-content > .pdoc-page-sheet'),
  ].find((element) => {
    const rect = element.getBoundingClientRect()
    return box.top >= rect.top && box.top < rect.bottom
  })
  const guide = sheet?.querySelector('.pdoc-page-sheet-guide.bottom')
  return {
    box,
    frame: frame.getBoundingClientRect(),
    columnBottom: guide ? guide.getBoundingClientRect().top : null,
  }
}

/**
 * Where a picture's bubble goes, so that it does not cover the writer's text. Above the picture it
 * covered the line above, and a click meant for a word or an inline picture there pressed a button.
 *
 * - Over the picture's own top edge, when the picture is tall enough to hold it with a margin.
 * - Otherwise below the picture, when its sheet's text area has room for it.
 * - Only then above.
 *
 * The same for an inline picture. Any other bubble keeps the usual place, above with a gap. Floating UI
 * calls this with the picture's figure as the reference; the answer moves the bubble along the main axis
 * from where the placement (`top`, or `bottom` once flipped) would put it.
 */
const placeBubble = ({ placement, rects }) => {
  const picture = selectedPicture()
  if (!picture || picture.box.height <= 0) {
    return GAP
  }
  const { box, frame, columnBottom } = picture
  // Floating UI's units against the page's pixels, for a zoomed page.
  const scale = rects.reference.height / box.height
  const bubbleHeight = rects.floating.height
  const figureHeight = rects.reference.height
  const frameTop = (frame.top - box.top) * scale
  const frameHeight = frame.height * scale
  const roomBelow =
    columnBottom === null ? Infinity : (columnBottom - box.bottom) * scale
  let top
  if (frameHeight >= bubbleHeight + 2 * GAP) {
    top = frameTop + GAP
  } else if (roomBelow >= bubbleHeight + 2 * GAP) {
    top = figureHeight + GAP
  } else {
    top = -bubbleHeight - GAP
  }
  return placement.startsWith('bottom')
    ? { mainAxis: top - figureHeight }
    : { mainAxis: -bubbleHeight - top }
}

/**
 * Escape closes a selected picture's bubble (the image extension records which picture). The bubble
 * menu here has no way to be told to hide, and shows itself again on the next change to the document,
 * a layout pass among them, so it is kept out of sight while that picture stays selected. A click on
 * the picture, or any other selection, brings it back.
 */
const closedByEscape = (instance, selection) => {
  const record = instance.storage?.image
  if (!record || record.bubbleClosedAt === null || record.bubbleClosedAt === undefined) {
    return false
  }
  if (selection instanceof NodeSelection && selection.from === record.bubbleClosedAt) {
    return true
  }
  record.bubbleClosedAt = null
  return false
}

const closed = ref(false)
const syncClosed = () => {
  const instance = editor.value
  closed.value = !!instance && closedByEscape(instance, instance.state.selection)
}
watch(
  editor,
  (instance, previous) => {
    previous?.off('transaction', syncClosed)
    instance?.on('transaction', syncClosed)
  },
  { immediate: true },
)
onBeforeUnmount(() => editor.value?.off('transaction', syncClosed))

const bubbleOptions = {
  placement: 'top',
  offset: placeBubble,
  flip: {},
  shift: {},
}
</script>

<style lang="less">
.pdoc-editor-bubble-menu {
  max-width: 620px;
  z-index: 110;
  border-radius: var(--pdoc-radius);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  padding: 8px 10px !important;
  box-shadow: var(--pdoc-shadow);
  border: 1px solid var(--pdoc-border-color);
  background-color: var(--pdoc-color-white);

  &:empty {
    display: none;
  }

  .pdoc-menu-button.show-text .pdoc-button-content .pdoc-button-text {
    display: none !important;
  }

  .pdoc-menu-button.huge {
    height: var(--td-comp-size-xs);
    min-width: unset;

    .pdoc-button-content {
      min-width: unset !important;

      .pdoc-icon {
        font-size: 16px;
        margin-top: 0;
      }
    }
  }
}
</style>
