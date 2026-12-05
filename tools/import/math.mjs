/**
 * Equations as LaTeX, for the editor's inline and block math (@tiptap/extension-mathematics, drawn by
 * KaTeX): Word's Office Math (OMML) and OpenDocument's MathML.
 *
 * Each converter returns { latex, unknown }: `unknown` names any construct it had no rule for, which
 * is then kept as its text and reported.
 */
const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const MML = 'http://www.w3.org/1998/Math/MathML'

// Characters KaTeX knows by a command, by the character Word and MathML write.
const SYMBOLS = {
  'α': '\\alpha', 'β': '\\beta', 'γ': '\\gamma', 'δ': '\\delta', 'ε': '\\epsilon', 'ϵ': '\\epsilon',
  'ζ': '\\zeta', 'η': '\\eta', 'θ': '\\theta', 'ϑ': '\\vartheta', 'ι': '\\iota', 'κ': '\\kappa',
  'λ': '\\lambda', 'μ': '\\mu', 'ν': '\\nu', 'ξ': '\\xi', 'π': '\\pi', 'ϖ': '\\varpi', 'ρ': '\\rho',
  'ϱ': '\\varrho', 'σ': '\\sigma', 'ς': '\\varsigma', 'τ': '\\tau', 'υ': '\\upsilon', 'φ': '\\phi',
  'ϕ': '\\phi', 'χ': '\\chi', 'ψ': '\\psi', 'ω': '\\omega', 'Γ': '\\Gamma', 'Δ': '\\Delta',
  'Θ': '\\Theta', 'Λ': '\\Lambda', 'Ξ': '\\Xi', 'Π': '\\Pi', 'Σ': '\\Sigma', 'Υ': '\\Upsilon',
  'Φ': '\\Phi', 'Ψ': '\\Psi', 'Ω': '\\Omega',
  '±': '\\pm', '∓': '\\mp', '×': '\\times', '÷': '\\div', '⋅': '\\cdot', '·': '\\cdot', '∗': '\\ast',
  '≤': '\\le', '≥': '\\ge', '≠': '\\ne', '≈': '\\approx', '≡': '\\equiv', '∼': '\\sim', '≅': '\\cong',
  '∝': '\\propto', '≪': '\\ll', '≫': '\\gg', '∈': '\\in', '∉': '\\notin', '∋': '\\ni', '⊂': '\\subset',
  '⊃': '\\supset', '⊆': '\\subseteq', '⊇': '\\supseteq', '∪': '\\cup', '∩': '\\cap', '∅': '\\emptyset',
  '∀': '\\forall', '∃': '\\exists', '¬': '\\neg', '∧': '\\wedge', '∨': '\\vee', '→': '\\to',
  '←': '\\leftarrow', '↔': '\\leftrightarrow', '⇒': '\\Rightarrow', '⇐': '\\Leftarrow', '⇔': '\\Leftrightarrow',
  '↦': '\\mapsto', '∞': '\\infty', '∂': '\\partial', '∇': '\\nabla', '′': "'", '″': "''", '…': '\\ldots',
  '⋯': '\\cdots', '⋮': '\\vdots', '⋱': '\\ddots', '∠': '\\angle', '⊥': '\\perp', '∥': '\\parallel',
  '°': '^{\\circ}', '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∬': '\\iint',
  '∭': '\\iiint', '∮': '\\oint', '⋃': '\\bigcup', '⋂': '\\bigcap', '√': '\\surd', 'ℏ': '\\hbar',
  'ℓ': '\\ell', 'ℝ': '\\mathbb{R}', 'ℕ': '\\mathbb{N}', 'ℤ': '\\mathbb{Z}', 'ℚ': '\\mathbb{Q}', 'ℂ': '\\mathbb{C}',
  '⁡': '', '⁢': '', '⁣': ',', '​': '',
}
const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'dim', 'ker', 'deg', 'gcd', 'arg', 'Pr'])
const ACCENTS = { '̂': '\\hat', '^': '\\hat', '̃': '\\tilde', '~': '\\tilde', '̄': '\\bar', '¯': '\\bar', '̇': '\\dot', '̈': '\\ddot', '⃗': '\\vec', '→': '\\vec', '̌': '\\check', '̆': '\\breve', '́': '\\acute', '̀': '\\grave' }
const NARY = { '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint', '⋃': '\\bigcup', '⋂': '\\bigcap', '⋁': '\\bigvee', '⋀': '\\bigwedge' }
const DELIMITERS = { '(': '(', ')': ')', '[': '[', ']': ']', '{': '\\{', '}': '\\}', '|': '|', '‖': '\\|', '⟨': '\\langle', '⟩': '\\rangle', '〈': '\\langle', '〉': '\\rangle', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil', '': '.' }

/** Text as LaTeX: commands for symbols, braces and the rest escaped. */
const escapeText = (text) => {
  let out = ''
  for (const ch of String(text)) {
    if (SYMBOLS[ch] !== undefined) out += SYMBOLS[ch] ? `${SYMBOLS[ch]} ` : ''
    else if ('#$%&_{}'.includes(ch)) out += `\\${ch}`
    else if (ch === '\\') out += '\\backslash '
    else out += ch
  }
  return out.replace(/ (?=[^a-zA-Z]|$)/g, '')
}

const group = (latex) => `{${latex}}`

const kids = (el) => {
  const out = []
  for (let node = el?.firstChild; node; node = node.nextSibling) if (node.nodeType === 1) out.push(node)
  return out
}
const child = (el, name) => kids(el).find((node) => node.namespaceURI === M && node.localName === name) || null
const val = (el) => (el ? el.getAttributeNS(M, 'val') || el.getAttribute('m:val') || '' : '')

// ---------------------------------------------------------------------------------------------
// OMML.
// ---------------------------------------------------------------------------------------------

export const ommlToLatex = (math) => {
  const unknown = new Set()
  const all = (el) => kids(el).map(one).join('')
  const arg = (el, name) => group(all(child(el, name)))
  const one = (el) => {
    if (el.namespaceURI !== M) return ''
    switch (el.localName) {
      case 'oMathPara':
        return kids(el).map(one).filter(Boolean).join(' \\\\ ')
      case 'oMath':
      case 'e':
      case 'num':
      case 'den':
      case 'sub':
      case 'sup':
      case 'deg':
      case 'lim':
      case 'fName':
        return all(el)
      case 'r': {
        const text = kids(el).filter((node) => node.localName === 't').map((node) => node.textContent).join('')
        const props = child(el, 'rPr')
        const plain = child(props, 'nor') || val(child(props, 'sty')) === 'p'
        const word = text.trim()
        if (FUNCTIONS.has(word)) return `\\${word} `
        if (plain && /[a-zA-Z]{2,}/.test(text)) return `\\text{${text.replace(/[{}\\]/g, '')}}`
        const script = val(child(props, 'scr'))
        const latex = escapeText(text)
        if (script === 'double-struck') return `\\mathbb{${latex}}`
        if (script === 'script') return `\\mathcal{${latex}}`
        if (script === 'fraktur') return `\\mathfrak{${latex}}`
        if (val(child(props, 'sty')) === 'b') return `\\mathbf{${latex}}`
        return latex
      }
      case 'f': {
        const type = val(child(child(el, 'fPr'), 'type'))
        const top = arg(el, 'num')
        const bottom = arg(el, 'den')
        if (type === 'lin') return `${top}/${bottom}`
        if (type === 'noBar') return `\\genfrac{}{}{0pt}{}${top}${bottom}`
        return `\\frac${top}${bottom}`
      }
      case 'sSup':
        return `${arg(el, 'e')}^${arg(el, 'sup')}`
      case 'sSub':
        return `${arg(el, 'e')}_${arg(el, 'sub')}`
      case 'sSubSup':
        return `${arg(el, 'e')}_${arg(el, 'sub')}^${arg(el, 'sup')}`
      case 'sPre':
        return `{}_${arg(el, 'sub')}^${arg(el, 'sup')}${arg(el, 'e')}`
      case 'rad': {
        const hide = val(child(child(el, 'radPr'), 'degHide'))
        const degree = all(child(el, 'deg'))
        return hide === '1' || hide === 'on' || !degree ? `\\sqrt${arg(el, 'e')}` : `\\sqrt[${degree}]${arg(el, 'e')}`
      }
      case 'nary': {
        const props = child(el, 'naryPr')
        const chr = val(child(props, 'chr')) || '∫'
        const op = NARY[chr] || escapeText(chr)
        const subHide = val(child(props, 'subHide')) === '1'
        const supHide = val(child(props, 'supHide')) === '1'
        const lower = subHide ? '' : all(child(el, 'sub'))
        const upper = supHide ? '' : all(child(el, 'sup'))
        return `${op}${lower ? `_${group(lower)}` : ''}${upper ? `^${group(upper)}` : ''} ${all(child(el, 'e'))}`
      }
      case 'd': {
        const props = child(el, 'dPr')
        const begin = child(props, 'begChr') ? val(child(props, 'begChr')) : '('
        const end = child(props, 'endChr') ? val(child(props, 'endChr')) : ')'
        const sep = child(props, 'sepChr') ? val(child(props, 'sepChr')) : '|'
        const inner = kids(el).filter((node) => node.localName === 'e').map(all).join(sep === '|' ? ' \\mid ' : escapeText(sep))
        return `\\left${DELIMITERS[begin] ?? escapeText(begin)}${inner}\\right${DELIMITERS[end] ?? escapeText(end)}`
      }
      case 'func':
        return `${all(child(el, 'fName')).trim()} ${arg(el, 'e')}`
      case 'acc': {
        const chr = val(child(child(el, 'accPr'), 'chr')) || '̂'
        return `${ACCENTS[chr] || '\\hat'}${arg(el, 'e')}`
      }
      case 'bar': {
        const pos = val(child(child(el, 'barPr'), 'pos'))
        return `${pos === 'top' ? '\\overline' : '\\underline'}${arg(el, 'e')}`
      }
      case 'limLow':
        return `${all(child(el, 'e')).trim()}_${arg(el, 'lim')}`
      case 'limUpp':
        return `${all(child(el, 'e')).trim()}^${arg(el, 'lim')}`
      case 'groupChr': {
        const props = child(el, 'groupChrPr')
        const chr = val(child(props, 'chr')) || '⏟'
        const above = val(child(props, 'pos')) === 'top' || chr === '⏞'
        return `${above ? '\\overbrace' : '\\underbrace'}${arg(el, 'e')}`
      }
      case 'm': {
        const rows = kids(el).filter((node) => node.localName === 'mr')
        return `\\begin{matrix}${rows.map((row) => kids(row).filter((node) => node.localName === 'e').map(all).join(' & ')).join(' \\\\ ')}\\end{matrix}`
      }
      case 'eqArr':
        return `\\begin{aligned}${kids(el).filter((node) => node.localName === 'e').map((row) => all(row).replace(/=/, '&=')).join(' \\\\ ')}\\end{aligned}`
      case 'box':
      case 'phant':
        return all(child(el, 'e'))
      case 'borderBox':
        return `\\boxed${arg(el, 'e')}`
      case 'rPr':
      case 'ctrlPr':
      case 'oMathParaPr':
      case 'fPr':
      case 'sSupPr':
      case 'sSubPr':
      case 'sSubSupPr':
      case 'sPrePr':
      case 'radPr':
      case 'naryPr':
      case 'dPr':
      case 'funcPr':
      case 'accPr':
      case 'barPr':
      case 'limLowPr':
      case 'limUppPr':
      case 'groupChrPr':
      case 'mPr':
      case 'eqArrPr':
      case 'boxPr':
      case 'borderBoxPr':
      case 'phantPr':
        return ''
      default:
        unknown.add(el.localName)
        return `\\text{${(el.textContent || '').replace(/[{}\\]/g, '')}}`
    }
  }
  const latex = one(math).replace(/\s+/g, ' ').trim()
  return { latex, unknown: [...unknown] }
}

// ---------------------------------------------------------------------------------------------
// MathML.
// ---------------------------------------------------------------------------------------------

export const mathmlToLatex = (math) => {
  const unknown = new Set()
  const mkids = (el) => kids(el).filter((node) => node.namespaceURI === MML)
  const all = (el) => mkids(el).map(one).join('')
  const arg = (el) => group(one(el))
  const one = (el) => {
    const parts = mkids(el)
    switch (el.localName) {
      case 'math':
      case 'mrow':
      case 'mstyle':
      case 'mpadded':
      case 'mphantom':
      case 'merror':
        return all(el)
      case 'semantics':
        return parts.filter((node) => !node.localName.startsWith('annotation')).map(one).join('')
      case 'annotation':
      case 'annotation-xml':
        return ''
      case 'mi': {
        const text = el.textContent.trim()
        if (FUNCTIONS.has(text)) return `\\${text} `
        if (text.length > 1 && /^[a-zA-Z]+$/.test(text)) return `\\mathrm{${text}}`
        const variant = el.getAttribute('mathvariant')
        if (variant === 'normal' && /^[a-zA-Z]$/.test(text)) return `\\mathrm{${text}}`
        if (variant === 'bold') return `\\mathbf{${escapeText(text)}}`
        if (variant === 'double-struck') return `\\mathbb{${escapeText(text)}}`
        return escapeText(text)
      }
      case 'mn':
        return escapeText(el.textContent.trim())
      case 'mo': {
        const text = el.textContent.trim()
        if (DELIMITERS[text] && el.getAttribute('stretchy') === 'true') return DELIMITERS[text]
        return escapeText(text)
      }
      case 'mtext':
        return `\\text{${el.textContent.replace(/[{}\\]/g, '')}}`
      case 'mspace':
        return '\\,'
      case 'mfrac':
        return `\\frac${arg(parts[0])}${arg(parts[1])}`
      case 'msup':
        return `${arg(parts[0])}^${arg(parts[1])}`
      case 'msub':
        return `${arg(parts[0])}_${arg(parts[1])}`
      case 'msubsup':
        return `${arg(parts[0])}_${arg(parts[1])}^${arg(parts[2])}`
      case 'msqrt':
        return `\\sqrt{${all(el)}}`
      case 'mroot':
        return `\\sqrt[${one(parts[1])}]${arg(parts[0])}`
      case 'mover': {
        const accent = parts[1]?.textContent.trim()
        if (ACCENTS[accent]) return `${ACCENTS[accent]}${arg(parts[0])}`
        return `\\overset${arg(parts[1])}${arg(parts[0])}`
      }
      case 'munder':
        return `${one(parts[0])}_${arg(parts[1])}`
      case 'munderover':
        return `${one(parts[0])}_${arg(parts[1])}^${arg(parts[2])}`
      case 'mfenced': {
        const open = el.getAttribute('open') ?? '('
        const close = el.getAttribute('close') ?? ')'
        return `\\left${DELIMITERS[open] ?? escapeText(open)}${parts.map(one).join(el.getAttribute('separators') ?? ',')}\\right${DELIMITERS[close] ?? escapeText(close)}`
      }
      case 'mtable':
        return `\\begin{matrix}${parts.map((row) => mkids(row).map(all).join(' & ')).join(' \\\\ ')}\\end{matrix}`
      case 'mtr':
      case 'mtd':
        return all(el)
      case 'menclose':
        return `\\boxed{${all(el)}}`
      default:
        unknown.add(el.localName)
        return `\\text{${(el.textContent || '').replace(/[{}\\]/g, '')}}`
    }
  }
  const latex = one(math).replace(/\s+/g, ' ').trim()
  return { latex, unknown: [...unknown] }
}
