<template>
  <iframe ref="iframeRef" class="pdoc-print-iframe" :srcdoc="iframeCode" />
  <modal
    :visible="askVisible"
    width="420px"
    :header="printing ? t('print.title') : t('export.pdf.title')"
    :confirm-btn="printing ? t('print.confirm') : t('export.pdf.confirm')"
    destroy-on-close
    @close="cancelPrint"
    @confirm="confirmPrint"
  >
    <div class="pdoc-print-dialog">
      <p class="pdoc-print-dialog-message">
        {{ printing ? t('print.message') : t('export.pdf.message') }}
      </p>
      <!--
        Browser zoom changes how text is laid out, and Chrome prints unzoomed, so a zoomed tab prints
        longer pages than it shows (`utils/browser-zoom.js`). Said every time, and said louder when the
        zoom can be seen.
      -->
      <p class="pdoc-print-dialog-message">{{ t('print.zoomAdvice') }}</p>
      <p v-if="zoomPercent" class="pdoc-print-dialog-warning">
        {{ t('print.zoomWarning', { zoom: zoomPercent }) }}
      </p>
      <!--
        The language the document is written in, not the language of this interface. It reaches the
        exported file as `<html lang>`, which is what a screen reader and an accessibility checker
        believe - and it was hardcoded to Chinese for every document this editor ever exported.
      -->
      <t-input
        v-model="draftLanguage"
        :label="t('print.language')"
        :placeholder="t('print.languagePlaceholder')"
      />
      <p class="pdoc-print-dialog-hint">{{ t('print.languageHint') }}</p>
    </div>
  </modal>
</template>

<script setup>
import { documentSections } from '@/extensions/page-break'
import { browserZoom } from '@/utils/browser-zoom'
import { sameGeometry, sheetSizeOf } from '@/utils/page-sections'

const container = inject('container')
const editor = inject('editor')
const printing = inject('printing')
const exportFile = inject('exportFile')
const page = inject('page')
const options = inject('options')

const iframeRef = $ref(null)
let iframeCode = $ref('')
const getStylesHtml = () => {
  return Array.from(document.querySelectorAll('link, style'))
    .map((item) => item.outerHTML)
    .join('')
}

const getPlyrSprite = () => {
  return document.querySelector('#sprite-plyr')?.innerHTML || ''
}

// The bottom margin becomes a real block, instead of invisible page padding.
//
// This is the same idea the product is built on: space you cannot see is space you cannot control.
// The engine already inserts a spacer at every page boundary, holding the leftover column space plus
// the bottom margin plus the sheet gap plus the next page's top margin. Print has no sheet gap and
// keeps its top margin as `@page` padding, so the band is the spacer minus those two, which is
// exactly the leftover plus the bottom margin - the strip a page number belongs in.
//
// `break-after: page` on the band makes the page end there rather than wherever Chrome would choose.
// That is a deliberate trade: the export follows the engine instead of judging it independently. It
// is what WYSIWYG means here, and it is why the parity test's page-start checks are no longer an
// independent verdict.
const CM_PER_PX = 2.54 / 96

// Every page's margins become real blocks, so `@page` needs no padding at all.
//
// The canvas already starts with `.pdoc-page-node-header` and ends with `.pdoc-page-node-footer`, each
// exactly one margin tall - real elements, not invisible space. What was missing was the pair in the
// middle of the document, and the engine's spacer already holds precisely that: the leftover column
// space, the ending page's bottom margin, the sheet gap, and the next page's top margin. Print has no
// gap, so the spacer splits into two blocks:
//
//   [ leftover + bottom margin ]  break-after: page   <- the page number lives here
//   [ top margin ]                                    <- opens the next page
/**
 * The geometry of each sheet, in cm, as the export needs it.
 *
 * The engine already solved which section each sheet belongs to, so this reads that answer rather
 * than working out a second one - two answers to one question is the drift ADR 0002 exists to
 * prevent. Before the engine has solved, or past the last sheet, everything falls back to the
 * document settings, which is what the whole document was drawn at before sections existed.
 */
const sheetGeometry = () => {
  const state = editor.value?.state
  const sections = state ? documentSections(state.doc, page.value) : []
  const storage =
    editor.value?.extensionStorage?.pagination ||
    editor.value?.storage?.pagination
  const owners = (storage?.sheets || []).map((sheet) => sheet.section ?? 0)
  const fallback = sections[0] ?? {
    size: page.value?.size,
    orientation: page.value?.orientation,
    margin: page.value?.margin,
  }
  // A sheet past the last one belongs to the last section, not to the first. The band that opens
  // the page after the final break asks for `sheet + 1`, and when a block such as the contents adds
  // a spacer of its own that index runs one past the end - so the last opening band was named for
  // section 0 while the paragraph under it sat in the last section. A change of page name is a
  // forced break: the document's final page split in two, the first half holding only bands.
  const owner = (sheet) => owners[Math.min(sheet, owners.length - 1)] ?? 0
  const at = (sheet) => sections[owner(sheet)] ?? fallback
  return {
    count: owners.length,
    mixed:
      sections.length > 1 &&
      sections.some((section) => !sameGeometry(section, sections[0])),
    sections,
    section: (sheet) => String(owner(sheet)),
    height: (sheet) => sheetSizeOf(at(sheet)).height,
    marginTop: (sheet) => Number(at(sheet)?.margin?.top) || 0,
    marginBottom: (sheet) => Number(at(sheet)?.margin?.bottom) || 0,
    // The paper a section is printed on, and the column of text on it. The column is the sheet less
    // that section's own left and right margins, which is exactly the width the same block has on
    // screen - and it has to be, because the page bands are placed from screen measurements and a
    // block that broke its lines differently in the two would put every band on the wrong page.
    paperOf: (index) => sheetSizeOf(sections[index] ?? fallback),
    marginLeftOf: (index) =>
      Number((sections[index] ?? fallback)?.margin?.left) || 0,
    marginRightOf: (index) =>
      Number((sections[index] ?? fallback)?.margin?.right) || 0,
  }
}

/**
 * A page break between two rows of a table, kept between those rows on its way to the export.
 *
 * The engine moves a table row that reaches the foot of a sheet to the next sheet whole, with its
 * spacer between that row and the one above it - in the table's body, where the browser gives it a
 * row of its own. The export takes the page as HTML and parses it again, and the HTML parser moves
 * anything that is not a row out of a table body, to just before the table ("foster parenting"). The
 * spacer then stood before the whole table, and the PDF moved the whole table to the next page:
 * measured, a table whose first two rows were drawn on sheet 1 was printed entirely on page 2.
 *
 * So the page is copied rather than serialised directly, and in the copy such a spacer is put in a
 * row of its own, which the parser leaves where it is. `splitTablesAtSpacers` takes it from there, or
 * `convertSpacersToMarginBands` removes it with the spacers. The live page is not touched.
 */
const SPACER_ROW = 'pdoc-page-spacer-row'
const TABLE_SECTIONS = ['TBODY', 'THEAD', 'TFOOT']

const pageHtmlWithTableSpacersInPlace = (page) => {
  const copy = page.cloneNode(true)
  for (const spacer of copy.querySelectorAll('.pdoc-page-spacer')) {
    if (!TABLE_SECTIONS.includes(spacer.parentElement?.tagName)) {
      continue
    }
    const row = document.createElement('tr')
    row.className = SPACER_ROW
    const cell = row.appendChild(document.createElement('td'))
    spacer.replaceWith(row)
    cell.appendChild(spacer)
  }
  return copy.outerHTML
}

/**
 * Where a page break falls between two rows of a table, the export prints two tables.
 *
 * A band between two blocks ends its page reliably, so the table is cut in two at the spacer's row:
 * the rows after it go into a second table with the same columns, and the spacer goes between the two
 * tables, where it becomes bands like any other. The second table is a copy of the first without its
 * identity - no id, no reference id - and it counts nothing, so a numbered table profile is not
 * counted twice.
 */
const splitTablesAtSpacers = (root) => {
  for (const row of root.querySelectorAll(`tr.${SPACER_ROW}`)) {
    const spacer = row.querySelector('.pdoc-page-spacer')
    const body = row.parentElement
    const table = body?.parentElement
    if (!spacer || table?.tagName !== 'TABLE') {
      row.remove()
      continue
    }
    const wrapper = table.parentElement?.classList.contains('tableWrapper')
      ? table.parentElement
      : table
    const tail = table.cloneNode(false)
    tail.removeAttribute('id')
    tail.removeAttribute('data-reference-id')
    tail.style.counterIncrement = 'none'
    for (const columns of table.querySelectorAll(':scope > colgroup')) {
      tail.appendChild(columns.cloneNode(true))
    }
    const tailBody = body.cloneNode(false)
    tail.appendChild(tailBody)
    while (row.nextSibling) {
      tailBody.appendChild(row.nextSibling)
    }
    while (body.nextSibling) {
      tail.appendChild(body.nextSibling)
    }
    row.remove()
    let tailOuter = tail
    if (wrapper !== table) {
      tailOuter = wrapper.cloneNode(false)
      tailOuter.removeAttribute('id')
      tailOuter.appendChild(tail)
    }
    wrapper.after(spacer)
    spacer.after(tailOuter)
  }
}

const convertSpacersToMarginBands = (root, numbersBySheet) => {
  // Per sheet, because a section can be drawn on different paper: the band closing sheet n is that
  // sheet's bottom margin plus whatever is left over, and the band opening sheet n+1 is sheet n+1's
  // top margin. With one geometry throughout - nearly every document - every lookup returns the same
  // number the document settings used to give.
  const geometry = sheetGeometry()
  // A manual page break carries its own `break-before: page`. Where the sections differ, the block
  // after the break also changes the page name, and a change of page name is itself a forced break -
  // so the break marker's own is dropped and the name change is left to do it. Both firing gives two
  // breaks a block apart and a blank sheet at every boundary.
  if (geometry.mixed) {
    for (const brk of root.querySelectorAll('.pdoc-page-break')) {
      brk.style.breakBefore = 'auto'
      brk.style.pageBreakBefore = 'auto'
    }
  }
  // Only documents that actually carry page numbers take this path. Everything else exports the way
  // it always has, with Chrome paginating freely, so the PDF parity test keeps being an independent
  // verdict on the engine rather than a tautology - it is what caught the page-break drift. The bands
  // exist because a number has to be drawn in the margin, and nothing else needs them.
  if (numbersBySheet.size === 0) {
    // Still strip the spacers. They are screen-only decorations sized with the sheet gap included;
    // leaving them in stacks their blank space on top of Chrome's own page breaks. Forgetting this
    // turned a 10-sheet document into a 14-page export.
    for (const spacer of root.querySelectorAll('.pdoc-page-spacer')) {
      spacer.remove()
    }
    // The rows that carried a spacer between two table rows, emptied now; Chrome keeps the table's
    // rows whole by itself here.
    for (const row of root.querySelectorAll(`tr.${SPACER_ROW}`)) {
      row.remove()
    }
    return
  }
  const marginTopAt = (sheet) => geometry.marginTop(sheet) / CM_PER_PX
  const marginBottomAt = (sheet) => geometry.marginBottom(sheet) / CM_PER_PX
  const gapPx = 16

  const addNumber = (host, entry, edge) => {
    if (!entry) return
    // A span, like the band that holds it. A page boundary usually falls inside a paragraph, so that
    // is where the band goes, and a `div` inside a `p` is nesting the parser is obliged to undo -
    // which tore the paragraph in half and left its remainder loose in the flow. Spans are phrasing
    // content and survive the round trip, so the paragraph is never split.
    const label = document.createElement('span')
    label.className = 'pdoc-page-number pdoc-profile-page-number'
    label.textContent = entry.text
    // Sit inside the margin strip rather than against the paper edge, mirroring what the engine does
    // on screen so the two agree.
    const inset =
      edge === 'top'
        ? marginTopAt(entry.sheet) * 0.35
        : marginBottomAt(entry.sheet) * 0.35
    label.style.cssText = [
      'display: block',
      'position: absolute',
      'left: 0',
      'right: 0',
      `${edge === 'top' ? 'top' : 'bottom'}: ${inset.toFixed(2)}px`,
      `text-align: ${entry.align === 'center' ? 'center' : entry.align}`,
    ].join(';')
    host.appendChild(label)
  }

  // A manual page break carries its own `break-before: page`. The engine also puts a spacer there, and
  // that spacer becomes a band that ends the page. Both firing gives two breaks at one point and an
  // extra blank page, which is exactly what the export did. The bands are authoritative here, so the
  // element's own break is turned off.
  for (const brk of root.querySelectorAll('.pdoc-page-break')) {
    brk.style.breakBefore = 'auto'
    brk.style.pageBreakBefore = 'auto'
  }

  splitTablesAtSpacers(root)
  const spacers = [...root.querySelectorAll('.pdoc-page-spacer')]
  spacers.forEach((spacerSpan, index) => {
    const screenHeight = Number.parseFloat(spacerSpan.style.height) || 0
    const closing = Math.max(
      marginBottomAt(index),
      screenHeight - gapPx - marginTopAt(index + 1),
    )
    // The engine's spacer is a <span>. A <div> inside a <span> is invalid nesting, and the export
    // serialises and re-parses this HTML twice, at which point the parser hoists the number out of
    // the span again. Measured: the number then vanishes from some bands and not others. So the band
    // is a real <div> that replaces the span rather than the span dressed up as one.
    // A band ends its page with `break-after: page`. Where the next sheet belongs to a different
    // section the page name changes there too, and a change of page name is itself a forced break -
    // both firing gives two breaks at one point and a blank sheet between every pair of sections.
    // The name change is the one that carries the new paper, so it is the one that is kept.
    const opensNewSection =
      geometry.mixed && geometry.section(index) !== geometry.section(index + 1)
    // The engine's spacer is a `span` and it stays one. It was once replaced by a `div`, to stop the
    // parser hoisting a `div` page number out of it - but a `div` where a page boundary falls, which
    // is usually mid-paragraph, splits the paragraph instead: measured, 2076, 1130 and 2076
    // characters left loose in the flow with no block of their own, no section name and no column.
    // The number is a span now too, so nothing here is invalid nesting and nothing is torn.
    const spacer = spacerSpan
    spacer.className = 'pdoc-page-band pdoc-page-band-closing'
    // The band closes this sheet, so it prints on this sheet's paper. Named here rather than left to
    // be carried from a neighbour: an element that names no page takes the canvas's name, and a page
    // name that changes and changes back is two forced breaks and two blank sheets.
    spacer.dataset.pdocSection = geometry.section(index)
    spacer.style.cssText = [
      `height: ${closing.toFixed(2)}px`,
      'box-sizing: border-box',
      'display: block',
      'position: relative',
      'width: 100%',
      `break-after: ${opensNewSection ? 'auto' : 'page'}`,
      `page-break-after: ${opensNewSection ? 'auto' : 'always'}`,
    ].join(';')
    spacer.textContent = ''
    // A number belongs to the page it is printed on, and which band holds it depends on where on that
    // page it sits: the closing band is the ending page's bottom margin, the opening band is the next
    // page's top margin. Putting every number in the closing band is what made the export ignore the
    // position and print them all at the foot of the page.
    const closingEntry = numbersBySheet.get(index)
    if (closingEntry?.edge === 'bottom') {
      addNumber(spacer, closingEntry, 'bottom')
    }

    const opening = document.createElement('span')
    opening.className = 'pdoc-page-band'
    // This one opens the next sheet, so it belongs to the next sheet's section.
    opening.dataset.pdocSection = geometry.section(index + 1)
    opening.style.cssText = [
      `height: ${marginTopAt(index + 1).toFixed(2)}px`,
      'box-sizing: border-box',
      'display: block',
      'position: relative',
      'width: 100%',
    ].join(';')
    const openingEntry = numbersBySheet.get(index + 1)
    if (openingEntry?.edge === 'top') {
      addNumber(opening, openingEntry, 'top')
    }
    spacer.after(opening)
  })

  // The last sheet has no spacer after it, so it gets a band of its own. Putting the number in the
  // canvas's existing footer does not work: the footer follows the text rather than sitting at the
  // foot of the page, so on a short last page the number floated mid-page. This band snaps to the
  // page boundary like every other, and the footer's own margin becomes redundant.
  // The first page's top margin is the canvas header, which is already a real block.
  const first = numbersBySheet.get(0)
  const header = root.querySelector('.pdoc-page-node-header')
  if (first?.edge === 'top' && header) {
    header.style.position = 'relative'
    header.style.overflow = 'visible'
    addNumber(header, first, 'top')
  }

  const last = numbersBySheet.get(spacers.length)
  const footer = root.querySelector('.pdoc-page-node-footer')
  if (last?.edge === 'bottom') {
    const band = document.createElement('span')
    band.className = 'pdoc-page-band pdoc-page-band-closing'
    band.dataset.last = 'true'
    band.dataset.pdocSection = geometry.section(spacers.length)
    band.style.cssText = [
      `height: ${marginBottomAt(spacers.length).toFixed(2)}px`,
      'box-sizing: border-box',
      'display: block',
      'position: relative',
      'width: 100%',
    ].join(';')
    addNumber(band, last, 'bottom')
    // Into the text flow, not before the footer. `.pdoc-page-content` is a flex container and the
    // footer is one of its flex items, so a band placed there is laid out by flex rather than after
    // the last line - measured at 96px from the top of the document, stretched to 5515px tall.
    const flow =
      root.querySelector('.ProseMirror') ||
      root.querySelector('.pdoc-page-node-content') ||
      root.querySelector('.pdoc-page-content')
    flow?.appendChild(band)
    if (footer) {
      footer.style.height = '0px'
    }
  }
}

// The padded canvas height is an on-screen decoration; print gets its height from the flow.
const stripScreenPagination = (htmlContent) => {
  const tempDiv = document.createElement('div')
  tempDiv.innerHTML = htmlContent

  // The engine drew these absolutely, in screen coordinates. Their text is what matters; the bands
  // below place it.
  const numbersBySheet = new Map()
  for (const element of tempDiv.querySelectorAll('.pdoc-page-number')) {
    const sheet = Number(element.dataset.sheet)
    if (Number.isFinite(sheet)) {
      numbersBySheet.set(sheet, {
        sheet,
        text: element.textContent || '',
        align: element.dataset.align || 'center',
        edge: element.dataset.edge || 'bottom',
      })
    }
    element.remove()
  }

  for (const sheet of tempDiv.querySelectorAll('.pdoc-page-content')) {
    sheet.style.removeProperty('--pdoc-page-total-height')
  }
  // The drawn sheets are screen decoration, placed in screen coordinates. Print draws its own paper.
  for (const sheet of tempDiv.querySelectorAll('.pdoc-page-sheet')) {
    sheet.remove()
  }
  convertSpacersToMarginBands(tempDiv, numbersBySheet)
  carrySectionNames(tempDiv)
  markSectionColumns(tempDiv)
  return tempDiv.innerHTML
}

/**
 * Mark the blocks that get a column of their own.
 *
 * The direct children of the flow, bands included: a band that sits at the top of the flow needs the
 * column's width and the column's left offset exactly as a paragraph does, while a band that sits
 * inside a paragraph inherits both from it and takes 100% of what it is given. Everything deeper is
 * inside a block that already has a column, and the header and the footer are not in the flow.
 */
const markSectionColumns = (root) => {
  const flow =
    root.querySelector('.ProseMirror') ||
    root.querySelector('.pdoc-page-node-content')
  if (!flow) {
    return
  }
  for (const element of flow.children) {
    if (element.hasAttribute('data-pdoc-section')) {
      element.classList.add('pdoc-print-column')
    }
  }
}

/**
 * Give every element in the flow the section it prints in.
 *
 * A named page is not inherited the way a colour is, but an element that names none takes the name
 * of the box that holds it - so the header and footer blocks took the canvas's name. After the last
 * block that is a change of page name, which is a forced break, and the export grew a blank sheet at
 * the end.
 *
 * Nothing is guessed: an element with no name of its own takes the name of the last element before
 * it that had one, which is the section it is sitting in.
 */
const carrySectionNames = (root) => {
  const canvas = root.querySelector('.pdoc-page-content')
  if (!canvas?.querySelector('[data-pdoc-section]')) {
    return
  }
  let current = null
  const visit = (element) => {
    for (const child of [...element.children]) {
      if (child.hasAttribute('data-pdoc-section')) {
        current = child.getAttribute('data-pdoc-section')
      } else if (child.querySelector('[data-pdoc-section]')) {
        // A container whose contents are named but which names nothing itself - a columns block,
        // whose inner blocks carry the section while the wrapper the node view draws does not. It
        // used to be walked through and left unnamed, so its own box sat on the default page while
        // everything around it sat on the section's: two changes of page name, one at each edge,
        // and each one a forced break. Measured on the writer's thesis: a blank page after every
        // page that ended in a columns block. The wrapper takes the section it is standing in
        // before its children are visited.
        if (current !== null) {
          child.setAttribute('data-pdoc-section', current)
        }
        visit(child)
      } else if (current !== null) {
        child.setAttribute('data-pdoc-section', current)
      }
    }
  }
  visit(canvas)
}

/**
 * Every formula pinned to the height it has on screen, for as long as it takes to copy the page.
 *
 * KaTeX builds a formula out of boxes that are taller than the box holding them - struts, raised and
 * lowered spans - and the wrapper clips them with `overflow: hidden`. On screen the wrapper's height
 * is all that matters, and it is what the engine measures a formula by. When Chrome cuts the flow
 * into pages it evidently takes the clipped innards into account too, so the printed content runs
 * taller than the screen's, the band that closes the page no longer fits, and - being unbreakable -
 * it moves whole to the next page, where its own `page-break-after` ends that page at once: **a page
 * carrying nothing but a page number.**
 *
 * Measured on a document of sixteen formulas over three sheets: four pages, the third holding only
 * the number 2. The same document with the formulas' innards removed printed three. With the boxes
 * pinned, three, with the formulas still in them.
 *
 * Pinned on the live DOM, because a height can only be read where the page is laid out, and undone
 * immediately: the writer's editor must look no different for having exported.
 */
const withPinnedFormulas = (root, read) => {
  const pinned = []
  for (const formula of root?.querySelectorAll('[data-type="block-math"]') ?? []) {
    pinned.push([formula, formula.style.height, formula.style.overflow])
    formula.style.height = `${formula.getBoundingClientRect().height}px`
    formula.style.overflow = 'hidden'
  }
  try {
    return read()
  } finally {
    for (const [formula, height, overflow] of pinned) {
      formula.style.height = height
      formula.style.overflow = overflow
    }
  }
}

const getContentHtml = () => {
  const page = document.querySelector(`${container} .pdoc-page-content`)
  const originalContent = withPinnedFormulas(page, () =>
    page ? pageHtmlWithTableSpacersInPlace(page) : '',
  )
  return prepareEchartsForPrint(stripScreenPagination(originalContent))
}
// 因echart依赖于组件动态展示，打印时效果无法通过html实现，所以通过转成图片方式解决
const prepareEchartsForPrint = (htmlContent) => {
  // 创建一个临时DOM容器用于处理HTML内容
  const tempDiv = document.createElement('div')
  tempDiv.innerHTML = htmlContent

  // 找到所有需要转换的ECharts实例
  const charts = tempDiv.querySelectorAll('.pdoc-node-echarts-body')
  for (const chartElement of charts) {
    const chartInstance = echarts.getInstanceByDom(chartElement)
    if (chartInstance) {
      // 使用getDataURL方法获取图表的base64图片数据
      const imgData = chartInstance.getDataURL({
        type: 'png', // 可以是'png'或'jpeg'
        pixelRatio: 2, // 提高分辨率，默认是1//分辨率太高会慢
        backgroundColor: '#fff', // 背景颜色，默认是透明
      })

      // 创建一个新的img元素并设置其src属性为图表的base64图片数据
      const imgElement = document.createElement('img')
      imgElement.src = imgData
      imgElement.style.width = '100%' // 确保图片宽度适合容器，根据实际情况调整

      // 替换原图表元素为img元素
      if (chartElement && chartElement.parentNode) {
        chartElement.parentNode.replaceChild(imgElement, chartElement)
      }
    }
  }
  return tempDiv.innerHTML
}

const defaultLineHeight = $computed(
  () => options.value.dicts?.lineHeights.find((item) => item.default)?.value,
)

/**
 * How a document whose sections are not all drawn the same way is laid out for print.
 *
 * **The paper changes in the PDF now.** What blocked it was never Chrome: a named `@page` rule per
 * section plus a `page` property on its blocks starts a new sheet wherever the name changes, which
 * `adr/0021` had already measured. What defeated it was the canvas. On screen every sheet is drawn
 * on one canvas as wide as the widest, and a landscape section makes that canvas 29.7cm - printed
 * onto a 21cm page, **everything** came out at 21/29.7, the text column included. Measured on a real
 * thesis: a 14.6cm column printed at 10.3cm.
 *
 * `experiments/0003` separated the two claims that were joined together in `adr/0021`, because the
 * design depends on which one does the work. Chrome does **not** scale a document to its narrowest
 * page: it shrinks only when an element overflows the page it is printed on. Four documents printed
 * over CDP and measured with poppler - the one modelling the old export came back at 0.707, the one
 * whose only change is that nothing is wider than its own paper came back at 1.000 on every page,
 * and a third put the widest section first and measured identically, so the initial containing block
 * is not an obstacle either.
 *
 * So the rule this builds to is one line: **no element may be wider than the page it prints on.**
 *
 * - The canvas crosses every page, so it is cut to the **narrowest** sheet in the document. It is a
 *   backdrop; nothing measures it.
 * - Each block is given its own section's column - its paper less that section's own left and right
 *   margins - and offset by that section's left margin from the page edge. The column is the width
 *   the block already has on screen, deliberately: the page bands are placed from screen
 *   measurements, so a block that broke its lines differently in print would put every band on the
 *   wrong page. A block wider than the canvas overflows it and prints correctly regardless, which is
 *   what variant B measured.
 * - `.pdoc-editor` is a float, and Chrome ignores a named page's size for anything inside one. It is
 *   not a float here, and its own left and right padding - the first section's margins - is off,
 *   because each block now carries its own.
 * - The canvas's `overflow: hidden` would clip the sections wider than it, so it is visible.
 */
const getSectionPageRules = (hasPageNumbers) => {
  const geometry = sheetGeometry()
  if (!geometry.mixed) {
    return ''
  }
  const { sections } = geometry
  // The narrowest sheet, because the canvas crosses all of them and may overflow none.
  const narrowest = sections.reduce(
    (least, _section, index) => Math.min(least, geometry.paperOf(index).width),
    Number.POSITIVE_INFINITY,
  )
  // A named page is only worth having when a section prints on different paper. Its purpose is to
  // hand Chrome a different `@page` size for that section; it does that by forcing a page break
  // wherever the name changes - and Blink does not carry a name from a flex container to its
  // items, so `page: auto` on a list item's content or a markdown block's inner box falls to the
  // default page. Every such box is then a change of name, and a change of name is a forced break.
  //
  // Measured on the writer's thesis, fourteen sections that differ only in their margins, all on
  // A4: 56 pages for 53 sheets, two of them blank, each holding nothing but a closing band that had
  // been pushed off its page. With the names withheld, 53 for 53. With every box named explicitly
  // instead, still 55 - so the names are not repaired, they are withheld, and only issued when the
  // paper actually differs. The margin rules below never depended on them.
  const paperOf = (index) => geometry.paperOf(index)
  const samePaper = (a, b) =>
    Math.abs(a.width - b.width) < 0.01 && Math.abs(a.height - b.height) < 0.01
  const paperDiffers = sections.some(
    (_section, index) => !samePaper(paperOf(index), paperOf(0)),
  )
  const pageRule = (index) => {
    if (!paperDiffers) {
      return ''
    }
    const paper = paperOf(index)
    // With page numbers the margins are real blocks in the flow, so the page needs no padding of its
    // own. Without them nothing has to be drawn in the margin and the padding is what keeps Chrome's
    // free pagination inside the section's margins.
    const padding = hasPageNumbers
      ? '0'
      : `${sections[index].margin.top}cm 0 ${sections[index].margin.bottom}cm`
    return `@page pdoc-s${index} {
        size: ${paper.width}cm ${paper.height}cm;
        padding: ${padding};
        margin: 0;
      }
      [data-pdoc-section='${index}'] { page: pdoc-s${index}; }`
  }
  const perSection = sections
    .map((section, index) => {
      const paper = paperOf(index)
      const left = geometry.marginLeftOf(index)
      const right = geometry.marginRightOf(index)
      const column = Math.round((paper.width - left - right) * 1000) / 1000
      return `${pageRule(index)}
      .pdoc-print-column[data-pdoc-section='${index}'] {
        --pdoc-section-left: 0px;
        --pdoc-section-right: 0px;
        box-sizing: border-box;
        margin-left: ${left}cm !important;
        margin-right: 0 !important;
        width: ${column}cm !important;
      }
      /* A band takes the column, not the paper. It was the paper once, and that was right while every
         band sat at the top of the flow - but a page boundary usually falls inside a paragraph, so
         that is where its band lives, and a paper-wide box starting at the column's left edge hangs
         off the right of the page by the left margin. Measured: a uniform shrink to 0.865, which is
         21 / (21 + 3.18) exactly. The page number is drawn across the text column instead, which is
         where a reader looks for it.
         The :not() matters: a band at the top of the flow is a column in its own right and takes the
         rule above, and this rule is written later, so without it a paper-wide 100% would win and
         put the overflow back. */
      .pdoc-page-band[data-pdoc-section='${index}']:not(.pdoc-print-column) {
        margin-right: 0 !important;
        width: 100% !important;
      }`
    })
    .join('\n      ')
  return `
      .pdoc-page-content {
        width: ${narrowest}cm !important;
        overflow: visible !important;
      }
      .pdoc-editor {
        float: none !important;
        width: auto !important;
        padding-left: 0 !important;
        padding-right: 0 !important;
      }
      /* **The page name may change at a section boundary and nowhere else**, because a change of
         page name is a forced break. Everything the document is wrapped in - the root, the body, the
         canvas, the editor - carries no name of its own, and an unnamed box takes the default page,
         so the flow kept crossing from the default page to a named one and back. Measured: four
         blank sheets in a six sheet document, and the landscape section's second page printed
         **portrait**, because the default page's paper is what that content landed on. The opening
         section's name is given to all of them, so the first change of name in the document is the
         first real boundary. The footer closes the last section and carrySectionNames names it. (No
         backtick may appear in here: this whole block sits inside a template literal.) Withheld
         with the rest of the names when every section prints on the same paper. */
      ${
        paperDiffers
          ? `html,
      body,
      .pdoc-editor-container,
      .pdoc-page-content,
      .pdoc-page-node-content,
      .pdoc-editor,
      .pdoc-page-node-header {
        page: pdoc-s0;
      }`
          : ''
      }
      ${perSection}`
}

/**
 * Where each printed page ends, in pixels down the flow.
 *
 * The running total of the sheet heights the engine solved. A constant page height was enough while
 * every sheet was the same; a section can now be drawn on different paper. Empty when the engine has
 * not solved, in which case the script falls back to the constant.
 */
const printPageBottoms = () => {
  const geometry = sheetGeometry()
  const bottoms = []
  let total = 0
  for (let sheet = 0; sheet < geometry.count; sheet += 1) {
    total += geometry.height(sheet) / CM_PER_PX
    bottoms.push(Math.round(total * 100) / 100)
  }
  return bottoms
}

const getIframeCode = () => {
  const { orientation, size, margin, background } = page.value
  const hasPageNumbers =
    page.value.pageNumber?.enabled === true &&
    document.querySelector(
      `${container} .pdoc-page-content > .pdoc-page-number`,
    ) !== null
  const sectionRules = getSectionPageRules(hasPageNumbers)
  /* eslint-disable */
  return `
    <!DOCTYPE html>
    <html lang="${page.value.language || 'en-US'}" theme-mode="${options.value.theme}">
    <head>
      <title>${options.value.document?.title}</title>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      ${getStylesHtml()}
      <style>
      html{
        margin: 0;
        padding: 0;
        overflow: visible;
      }
      body{
        margin: 0;
        padding: 0;
        background-color: ${background};
        -webkit-print-color-adjust: exact;
      }
      .pdoc-editor-container{
        background-color: ${background} !important;
      }
      .pdoc-page-content{
        transform: scale(1) !important;
        overflow: hidden;
        /* The page numbers are absolutely positioned against this box. */
        position: relative;
      }
      @page {
        size: ${orientation === 'portrait' ? size?.width : size?.height}cm ${orientation === 'portrait' ? size?.height : size?.width}cm;
        /* With page numbers the margins are real blocks in the flow, so the page needs no padding of
           its own: invisible space is space nothing can be placed in. Without them nothing has to be
           drawn in the margin, and the old padding keeps Chrome paginating freely. */
        padding: ${hasPageNumbers ? '0' : `${margin?.top}cm 0 ${margin?.bottom}cm`};
        margin: 0;
        background-color: ${background};
      }
      ${sectionRules}
      ${hasPageNumbers ? '' : '@page:first { padding-top: 0; }'}
      @page:last {
        ${hasPageNumbers ? '' : 'padding-bottom: 0;'}
        page-break-after: avoid;
      }
      .pdoc-page-band {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      </style>
    </head>
    <body class="is-print">
      <div id="sprite-plyr" style="display: none;">
      ${getPlyrSprite()}
      </div>
      <div class="pdoc-editor-container" style="line-height: ${defaultLineHeight};" aria-expanded="false">
        <div class="tiptap pdoc-editor" translate="no">
          ${getContentHtml()}
        </div>
      </div>
      <script>
        // A page's closing band has to end exactly on the page boundary. Its height is computed from
        // screen measurements, and text renders a fraction differently here, so half a pixel of drift
        // is enough to push the whole band onto the next page - which is what an early attempt did.
        // Rather than predict the discrepancy, each band measures itself once the document has laid
        // out and snaps to the boundary. Bands are adjusted in order, because moving one moves the
        // rest.
        const snapPageBands = () => {
          // Where each page ends, in pixels down the flow. A constant page height was enough while
          // every sheet was the same; a section can now be drawn on different paper, so the
          // boundaries are the running total of the real heights. With one geometry throughout this
          // is still (index + 1) * pageHeight, exactly as before.
          const pageBottoms = ${JSON.stringify(printPageBottoms())}
          const pageHeight = ${orientation === 'portrait' ? size?.height : size?.width} / 2.54 * 96
          if (!(pageHeight > 0)) return
          const bands = Array.from(document.querySelectorAll('.pdoc-page-band-closing'))
          const origin = document.querySelector('.pdoc-page-content')?.getBoundingClientRect().top ?? 0
          bands.forEach((band, index) => {
            band.style.height = '0px'
            const top = band.getBoundingClientRect().top - origin
            // The last band has no break-after rule to end the page for it, so landing exactly on
            // the boundary lets a fraction of a pixel spill it onto a page of its own. One pixel
            // short is invisible and cannot overflow. (No backticks in here: this whole script sits
            // inside a template literal, and a backtick would end it.)
            const target =
              (pageBottoms[index] ?? (index + 1) * pageHeight) -
              (band.dataset.last ? 1 : 0)
            // No minimum height. Measured: clamping to the bottom margin was what broke this - where
            // the text ran 4.48px long, the clamp pushed the band past the page boundary and Chrome
            // moved the whole band, and its page number, onto the next page. Landing exactly on the
            // boundary is the whole point; a bottom margin a few pixels short is invisible, a page
            // number on the wrong page is not.
            band.style.height = Math.max(0, target - top) + 'px'
          })
        }
        document.addEventListener("DOMContentLoaded", () => {
          snapPageBands()
          // Web fonts land after the first layout and change the line heights under the bands.
          if (document.fonts && document.fonts.ready) {
            document.fonts.ready.then(() => snapPageBands())
          }
        })
        // The last word before the pages are actually cut. Everything above is a guess at when layout
        // has settled; this is the moment it has to be true.
        window.addEventListener('beforeprint', () => snapPageBands())
        document.addEventListener("DOMContentLoaded", (event) => {
          const observer = new MutationObserver(mutations => {
            mutations.forEach(mutation => {
              if (mutation.removedNodes) {
                Array.from(mutation.removedNodes).forEach(node => {
                  if (node?.classList?.contains('pdoc-page-watermark')) {
                    location.reload();
                  }
                });
              }
            });
          });
        });
      <\/script>
    </body>
    </html>`
  /* eslint-enable */
}

let askVisible = $ref(false)
let draftLanguage = $ref('en-US')
// The browser's zoom in per cent when it is known not to be 100, otherwise null.
let zoomPercent = $ref(null)

/**
 * Ask before printing, and let the writer say what the document is written in.
 *
 * This was a plain confirm with a message in it. The language field is the reason it is a dialog of
 * its own now: it is the one thing about the exported file that the editor cannot know and the
 * writer can, and it is easiest to answer at the moment they are exporting.
 */
const printPage = () => {
  editor.value?.commands.blur()
  draftLanguage = page.value.language || 'en-US'
  const zoom = browserZoom()
  zoomPercent = zoom && zoom !== 1 ? Math.round(zoom * 100) : null
  // Built when the dialog opens, not only when it is confirmed. The export document is what the
  // pagination and bookmark tests read to see what would be printed, and they must not have to press
  // a button that opens Chrome's print preview to get it. It is built again on confirm, because by
  // then the writer may have changed the language.
  iframeCode = getIframeCode()
  askVisible = true
}

const closeAsk = () => {
  askVisible = false
  printing.value = false
  exportFile.value.pdf = false
}

const cancelPrint = () => {
  closeAsk()
}

const confirmPrint = () => {
  const next = String(draftLanguage || '').trim() || 'en-US'
  // Remembered on the page settings, so it is saved with the document and the next export does not
  // ask again from scratch.
  if (page.value.language !== next) {
    page.value.language = next
  }
  // Built after the language is set, because the language is in it.
  iframeCode = getIframeCode()
  askVisible = false
  setTimeout(() => {
    if (iframeRef && iframeRef.contentWindow) {
      iframeRef.contentWindow.print()
    }
    printing.value = false
    exportFile.value.pdf = false
  }, 400)
}

watch(
  () => [printing.value, exportFile.value.pdf],
  (value) => {
    if (!value[0] && !value[1]) {
      return
    }
    printPage()
  },
)
</script>

<style lang="less" scoped>
.pdoc-print-dialog {
  .pdoc-print-dialog-message {
    margin: 0 0 16px;
    line-height: 1.6;
  }

  .pdoc-print-dialog-warning {
    margin: 0 0 16px;
    line-height: 1.6;
    color: var(--td-warning-color, #e37318);
    font-weight: 600;
  }

  .pdoc-print-dialog-hint {
    margin: 8px 0 0;
    font-size: 12px;
    line-height: 1.6;
    color: var(--pdoc-text-color-light, #8c8c8c);
  }
}

.pdoc-print-iframe {
  position: absolute;
  width: 0;
  height: 0;
  border: none;
  overflow: auto;
}
</style>
