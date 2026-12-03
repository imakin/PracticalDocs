import Cropper from 'cropperjs'

export const DEFAULT_IMAGE_CROPPER_TEMPLATE = `
  <cropper-canvas>
    <cropper-image></cropper-image>
    <cropper-shade hidden></cropper-shade>
    <cropper-handle action="select" plain></cropper-handle>
    <cropper-selection initial-coverage="1" movable resizable outlined>
      <cropper-handle action="move" theme-color="rgba(255, 255, 255, 0.35)"></cropper-handle>
      <cropper-handle action="n-resize"></cropper-handle>
      <cropper-handle action="e-resize"></cropper-handle>
      <cropper-handle action="s-resize"></cropper-handle>
      <cropper-handle action="w-resize"></cropper-handle>
      <cropper-handle action="ne-resize"></cropper-handle>
      <cropper-handle action="nw-resize"></cropper-handle>
      <cropper-handle action="se-resize"></cropper-handle>
      <cropper-handle action="sw-resize"></cropper-handle>
    </cropper-selection>
  </cropper-canvas>
`

export class ImageCropper {
  constructor(template = DEFAULT_IMAGE_CROPPER_TEMPLATE) {
    this.template = template
    this.cropper = null
    this.image = null
    this.container = null
  }

  start({ image, container, template } = {}) {
    this.destroy()
    if (!image || !container) {
      return null
    }
    this.image = image
    this.container = container
    this.cropper = new Cropper(image, {
      container,
      template: template || this.template,
    })
    return this.cropper
  }

  destroy() {
    this.cropper?.destroy?.()
    this.cropper = null
    this.image = null
    this.container = null
  }

  getSelection() {
    return this.cropper?.getCropperSelection?.() || null
  }

  getSelectionSnapshot(selection = this.getSelection()) {
    if (!selection) {
      return null
    }
    return {
      x: Number(selection.x || 0),
      y: Number(selection.y || 0),
      width: Number(selection.width || 0),
      height: Number(selection.height || 0),
    }
  }

  isSelectionChanged(
    initialSelection,
    selection = this.getSelection(),
    threshold = 0.5,
  ) {
    const current = this.getSelectionSnapshot(selection)
    if (!current || !initialSelection) {
      return false
    }
    return (
      Math.abs(current.x - initialSelection.x) > threshold ||
      Math.abs(current.y - initialSelection.y) > threshold ||
      Math.abs(current.width - initialSelection.width) > threshold ||
      Math.abs(current.height - initialSelection.height) > threshold
    )
  }

  getExportSize(
    selection = this.getSelection(),
    { fallbackWidth = 0, fallbackImage = null } = {},
  ) {
    const renderedWidth =
      this.image?.getBoundingClientRect?.().width ||
      this.image?.clientWidth ||
      Number(fallbackWidth) ||
      0
    const naturalWidth = Number(
      this.image?.naturalWidth || fallbackImage?.naturalWidth || renderedWidth,
    )
    /**
     * The cropped picture in the pixels of the picture it is cut from, and never fewer than the box
     * has on screen: its height follows from its width and the box's proportions, rounded.
     *
     * A cropped picture is drawn at the box's width, with the height its own proportions give it, and
     * that height is what the document keeps. So the proportions must be the box's. They were not:
     * the size was taken from the picture's pixels, and cropperjs worked the height out again from the
     * width and cut it to whole pixels - a 473x295 box on a 320x200 picture shown at 553x345 became
     * 274x170 pixels, drawn 473x293. Rounding where cropperjs cut puts it within half a pixel of the
     * box, if the picture has at least as many pixels as the box shows; a picture shown larger than it
     * is is therefore cropped at the size it is shown at.
     */
    const scale =
      renderedWidth > 0 && naturalWidth > 0
        ? Math.max(1, naturalWidth / renderedWidth)
        : 1
    const boxWidth = Number(selection?.width || 0)
    const boxHeight = Number(selection?.height || 0)
    const width = Math.max(1, Math.round(boxWidth * scale))
    return {
      width,
      height: Math.max(
        1,
        Math.round(boxWidth > 0 ? (width * boxHeight) / boxWidth : boxHeight),
      ),
    }
  }

  async exportSelection(selection = this.getSelection(), options = {}) {
    if (!selection?.$toCanvas) {
      return null
    }
    const { width, height } =
      Number(options.width) > 0 && Number(options.height) > 0
        ? options
        : this.getExportSize(selection, options)
    // cropperjs takes the width and works the height out from the box's proportions, and a canvas
    // keeps whole pixels only, so 170.88 became 170. The canvas is given the rounded height before
    // anything is drawn on it; what cropperjs then draws is the box, scaled to the width.
    return selection.$toCanvas({
      width,
      beforeDraw: (context, canvas) => {
        canvas.height = height
      },
    })
  }
}
