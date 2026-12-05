/**
 * A Word chart (DrawingML chart part) as options for the editor's chart node (ECharts, mode 0): its
 * title, series names, categories and the data the chart keeps cached. Bar, column, line, area, pie,
 * doughnut and scatter charts; any other kind returns null, and is drawn as a picture instead.
 */
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'

const kids = (el, name) => {
  const out = []
  for (let node = el?.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && node.namespaceURI === C && (!name || node.localName === name)) out.push(node)
  }
  return out
}
const kid = (el, name) => kids(el, name)[0] || null
const val = (el) => el?.getAttribute('val') ?? null

// The points a reference caches, in their order.
const points = (ref) => {
  const cache = kid(ref, 'strCache') || kid(ref, 'numCache') || kid(kid(ref, 'strRef'), 'strCache') || kid(kid(ref, 'numRef'), 'numCache') || kid(kid(ref, 'multiLvlStrRef'), 'multiLvlStrCache')
  const lit = kid(ref, 'strLit') || kid(ref, 'numLit')
  const source = cache || lit
  if (!source) return []
  const count = Number(val(kid(source, 'ptCount')) || 0)
  const out = new Array(count).fill(null)
  for (const pt of kids(source, 'pt')) out[Number(pt.getAttribute('idx'))] = kid(pt, 'v')?.textContent ?? null
  return out
}

const seriesName = (ser) => {
  const tx = kid(ser, 'tx')
  if (!tx) return ''
  return points(kid(tx, 'strRef'))[0] ?? kid(tx, 'v')?.textContent ?? ''
}

const seriesColour = (ser) => {
  const spPr = kid(ser, 'spPr')
  const fill = spPr && [...spPr.getElementsByTagNameNS(A, 'srgbClr')][0]
  return fill ? `#${fill.getAttribute('val').toLowerCase()}` : null
}

const titleOf = (chart) => {
  const title = kid(chart, 'title')
  if (!title) return ''
  return [...title.getElementsByTagNameNS(A, 't')].map((t) => t.textContent).join('')
}

const numbers = (list) => list.map((value) => (value === null || value === '' ? null : Number(value)))

export const chartOptions = (doc) => {
  if (!doc) return null
  const chart = kid(doc.documentElement, 'chart')
  const plot = kid(chart, 'plotArea')
  if (!plot) return null
  const types = kids(plot).filter((el) => /Chart$/.test(el.localName))
  if (!types.length) return null
  const supported = ['barChart', 'lineChart', 'areaChart', 'pieChart', 'doughnutChart', 'scatterChart']
  if (types.some((type) => !supported.includes(type.localName))) return null
  const title = titleOf(chart)
  const legend = kid(chart, 'legend') !== null
  const options = { tooltip: {}, ...(title ? { title: { text: title, left: 'center' } } : {}) }
  const series = []
  let categories = null
  let horizontal = false
  let axisType = 'category'
  for (const type of types) {
    const kind = type.localName
    const grouping = val(kid(type, 'grouping'))
    for (const ser of kids(type, 'ser')) {
      const name = seriesName(ser)
      const colour = seriesColour(ser)
      if (kind === 'pieChart' || kind === 'doughnutChart') {
        const cats = points(kid(ser, 'cat'))
        const values = numbers(points(kid(ser, 'val')))
        series.push({
          name,
          type: 'pie',
          radius: kind === 'doughnutChart' ? ['40%', '70%'] : '65%',
          data: values.map((value, i) => ({ name: cats[i] ?? String(i + 1), value })),
        })
        continue
      }
      if (kind === 'scatterChart') {
        const xs = numbers(points(kid(ser, 'xVal')))
        const ys = numbers(points(kid(ser, 'yVal')))
        axisType = 'value'
        series.push({ name, type: 'scatter', data: ys.map((y, i) => [xs[i] ?? i + 1, y]), ...(colour ? { itemStyle: { color: colour } } : {}) })
        continue
      }
      categories = categories || points(kid(ser, 'cat'))
      const values = numbers(points(kid(ser, 'val')))
      if (kind === 'barChart' && val(kid(type, 'barDir')) === 'bar') horizontal = true
      series.push({
        name,
        type: kind === 'barChart' ? 'bar' : 'line',
        data: values,
        ...(grouping === 'stacked' || grouping === 'percentStacked' ? { stack: 'total' } : {}),
        ...(kind === 'areaChart' ? { areaStyle: {} } : {}),
        ...(colour ? { itemStyle: { color: colour } } : {}),
      })
    }
  }
  if (!series.length) return null
  if (legend) options.legend = { data: series.flatMap((s) => (s.type === 'pie' ? s.data.map((d) => d.name) : [s.name])), bottom: 0 }
  if (series.every((s) => s.type === 'pie')) return { ...options, series }
  const category = { type: axisType, ...(axisType === 'category' ? { data: (categories || []).map((c) => c ?? '') } : {}) }
  const value = { type: 'value' }
  return { ...options, xAxis: horizontal ? value : category, yAxis: horizontal ? category : value, series }
}

// ---------------------------------------------------------------------------------------------
// An OpenDocument chart object: its own little table holds the data.
// ---------------------------------------------------------------------------------------------

const CH = 'urn:oasis:names:tc:opendocument:xmlns:chart:1.0'
const TB = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0'
const OF = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0'
const TX = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'
const STYLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0'

const all = (el, ns, name) => (el ? [...el.getElementsByTagNameNS(ns, name)] : [])
const first = (el, ns, name) => all(el, ns, name)[0] || null

// A cell range's column, as an index: "local-table.$B$2:.$B$4" is column 1.
const columnOf = (range) => {
  const match = String(range || '').match(/\.\$?([A-Z]+)\$?\d/)
  if (!match) return null
  return [...match[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
}

export const odtChartOptions = (doc) => {
  const chart = first(doc?.documentElement, CH, 'chart')
  if (!chart) return null
  const kind = (chart.getAttributeNS(CH, 'class') || '').replace('chart:', '')
  const types = { bar: 'bar', line: 'line', area: 'line', circle: 'pie', ring: 'pie', scatter: 'scatter' }
  if (!types[kind]) return null
  const table = first(chart, TB, 'table')
  const rowsOf = (el) => all(el, TB, 'table-row')
  const header = first(table, TB, 'table-header-rows')
  const body = first(table, TB, 'table-rows') || table
  const cellText = (cell) => all(cell, TX, 'p').map((p) => p.textContent).join(' ')
  const cellsOf = (row) => all(row, TB, 'table-cell')
  const headerRow = header ? cellsOf(rowsOf(header)[0]) : []
  const dataRows = rowsOf(body).filter((row) => !header || !header.contains?.(row)).map(cellsOf)
  const value = (cell) => (cell?.getAttributeNS(OF, 'value') !== null && cell?.hasAttributeNS(OF, 'value') ? Number(cell.getAttributeNS(OF, 'value')) : null)
  const categories = dataRows.map((cells) => cellText(cells[0]))
  const titleText = all(first(chart, CH, 'title'), TX, 'p').map((p) => p.textContent).join(' ')
  // A bar chart drawn sideways says so in its plot area's style.
  const plotArea = first(chart, CH, 'plot-area')
  const plotStyle = plotArea?.getAttributeNS(CH, 'style-name')
  const horizontal = all(doc.documentElement, STYLE_NS, 'style').some(
    (style) => style.getAttributeNS(STYLE_NS, 'name') === plotStyle && first(style, STYLE_NS, 'chart-properties')?.getAttributeNS(CH, 'vertical') === 'true',
  )
  const series = all(chart, CH, 'series').map((ser) => {
    const column = columnOf(ser.getAttributeNS(CH, 'values-cell-range-address'))
    const name = column !== null ? cellText(headerRow[column]) : ''
    const data = dataRows.map((cells) => value(cells[column]))
    if (types[kind] === 'pie') {
      return { name, type: 'pie', radius: kind === 'ring' ? ['40%', '70%'] : '65%', data: data.map((v, i) => ({ name: categories[i], value: v })) }
    }
    if (types[kind] === 'scatter') return { name, type: 'scatter', data: dataRows.map((cells) => [value(cells[0]), value(cells[column])]) }
    return { name, type: types[kind], data, ...(kind === 'area' ? { areaStyle: {} } : {}) }
  })
  if (!series.length) return null
  const options = { tooltip: {}, ...(titleText ? { title: { text: titleText, left: 'center' } } : {}) }
  if (first(chart, CH, 'legend')) options.legend = { data: series.flatMap((s) => (s.type === 'pie' ? s.data.map((d) => d.name) : [s.name])), bottom: 0 }
  if (series.every((s) => s.type === 'pie')) return { ...options, series }
  const category = kind === 'scatter' ? { type: 'value' } : { type: 'category', data: categories }
  return { ...options, xAxis: horizontal ? { type: 'value' } : category, yAxis: horizontal ? category : { type: 'value' }, series }
}
