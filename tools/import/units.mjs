/**
 * Lengths as the source formats write them, turned into what the editor stores.
 *
 * The editor keeps paper and margins in centimetres, pictures and table columns in CSS pixels, and
 * text sizes and spacing in points. Word writes twentieths of a point (twips), half points, English
 * Metric Units and eighths of a point; OpenDocument writes CSS-like lengths with a unit.
 */
export const round = (value, places = 2) => {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

export const twipsToPt = (twips) => twips / 20
export const twipsToCm = (twips) => (twips / 1440) * 2.54
export const twipsToPx = (twips) => twips / 15
export const halfPointsToPt = (half) => half / 2
export const emuToPx = (emu) => emu / 9525
export const ptToPx = (pt) => (pt * 4) / 3
export const cmToPx = (cm) => (cm / 2.54) * 96

const PT_PER = {
  pt: 1,
  px: 0.75,
  in: 72,
  cm: 72 / 2.54,
  mm: 72 / 25.4,
  pc: 12,
}

/** An OpenDocument length (`2.5cm`, `0.1965in`, `12pt`) in points, or null. */
export const lengthToPt = (value) => {
  const match = String(value ?? '')
    .trim()
    .match(/^(-?[\d.]+)\s*(pt|px|in|cm|mm|pc)?$/i)
  if (!match) return null
  const number = Number.parseFloat(match[1])
  if (!Number.isFinite(number)) return null
  return number * PT_PER[(match[2] || 'pt').toLowerCase()]
}

export const lengthToCm = (value) => {
  const pt = lengthToPt(value)
  return pt === null ? null : (pt / 72) * 2.54
}

export const lengthToPx = (value) => {
  const pt = lengthToPt(value)
  return pt === null ? null : ptToPx(pt)
}

/** A colour as `#rrggbb`, or null for none and automatic. */
export const hexColour = (value) => {
  const text = String(value ?? '').trim()
  if (!text || /^auto$/i.test(text) || /^transparent$/i.test(text)) return null
  const bare = text.replace(/^#/, '')
  return /^[0-9a-f]{6}$/i.test(bare) ? `#${bare.toLowerCase()}` : null
}

// Word's highlight colours, by the names `w:highlight` uses.
export const HIGHLIGHT = {
  yellow: '#ffff00',
  green: '#00ff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  blue: '#0000ff',
  red: '#ff0000',
  darkBlue: '#000080',
  darkCyan: '#008080',
  darkGreen: '#008000',
  darkMagenta: '#800080',
  darkRed: '#800000',
  darkYellow: '#808000',
  darkGray: '#808080',
  lightGray: '#c0c0c0',
  black: '#000000',
  white: '#ffffff',
}

// The paper sizes the editor offers by name (src/options/config/dicts.js), in centimetres.
const PAPER = [
  { label: 'A4', width: 21, height: 29.7 },
  { label: 'A3', width: 29.7, height: 42 },
  { label: 'A5', width: 14.8, height: 21 },
  { label: 'B5', width: 17.6, height: 25 },
]

/**
 * The paper as the editor stores it: portrait order, with the orientation beside it, and the preset
 * name when the size is one the editor offers. Within a millimetre, because Word stores A4 as
 * 11906 x 16838 twips, which is 21.0 x 29.7 cm only after rounding.
 */
export const paperSize = (width, height) => {
  const landscape = width > height
  const portrait = landscape ? { width: height, height: width } : { width, height }
  const size = { width: round(portrait.width), height: round(portrait.height) }
  const preset = PAPER.find(
    (paper) =>
      Math.abs(paper.width - size.width) <= 0.1 && Math.abs(paper.height - size.height) <= 0.1,
  )
  return {
    // A size no preset has is labelled as the page settings panel labels one typed in by hand.
    size: preset ? { label: preset.label, width: preset.width, height: preset.height } : { label: 'Custom', ...size },
    orientation: landscape ? 'landscape' : 'portrait',
  }
}
