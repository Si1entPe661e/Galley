import { joinAccents } from './text'

// 从 PDF 的文字里认出一段一段的正文、标题和图注，供翻译使用。
// 表格、单独成行的公式、页眉页码、作者栏和参考文献不译，留在原处。
// 坐标与文字索引相同：占页宽、页高的比例。

export interface Glyphs {
  str: string
  x: number
  y: number
  w: number
  h: number
  font?: string
}

interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}
export interface Area {
  page: number
  lines: Box[]
}

/** 夹在文字里的公式或上标，译文里照原样画出来。base 是它所在那一行的基线。 */
export interface Formula extends Box {
  page: number
  base: number
  text: string
}

export const slot = (n: number) => `⟦${n}⟧`
export const SLOT = /⟦(\d+)⟧/g

/** 换上的新文字里的公式，页面上还没有。 */
export interface Tex {
  tex: string
}

export interface Sentence {
  /** 公式写成 ⟦1⟧，每句各自编号。 */
  text: string
  formulas: (Formula | Tex)[]
  /** 在页面上的位置。 */
  at: Area[]
  /** 含有哪几处修改。 */
  by?: string[]
}

/** 公式在文字里的样子。 */
export const written = (f: Formula | Tex) => ('tex' in f ? f.tex : f.text)
/** 一句话连同公式的文字。 */
export const spelled = (s: Sentence) => s.text.replace(SLOT, (_, n) => (s.formulas[n - 1] ? written(s.formulas[n - 1]) : ''))
/** 除了公式和数字还有别的，才用译。 */
export const wordy = (s: Sentence) => /\p{L}/u.test(s.text.replace(SLOT, ''))

/** 一段在一页的一栏里的部分。 */
export interface Part extends Area {
  /** 所在的栏的左右边界。 */
  left: number
  right: number
  /** 0 是通栏，1、2 是左栏和右栏。 */
  column: 0 | 1 | 2
}

export interface Passage {
  kind: 'text' | 'heading' | 'caption' | 'note'
  parts: Part[]
  /** 字号、行距与首行缩进，单位 pt。 */
  size: number
  pitch: number
  indent: number
  /** 列表项的文字比圆点或编号缩进多少；不是列表项的为零。 */
  hang: number
  centered: boolean
  bold: boolean
  sentences: Sentence[]
}


const MATH = /^(CM(MI|SY|EX|BSY|MIB)|MS[AB]M|EU[FSR]|RSFS|rsfs|LMMath|STIX\w*Math|\w*Math(?!e)|MT(MI|SY|EX|2)|TX(MI|SY|EX)|PX(MI|SY|EX)|tx(mi|sy|ex)|px(mi|sy|ex)|ntxmi|NewTXMI|NewTXBMI|zpl|stmary|wasy|esint|bbm|dsrom|Symbol|LasySym|LCIRCLE)/i
const BOLD = /(CMBX|SFBX|bold|black|heavy|semibold|demi|Medi\b|LMRoman\d+-Bold|STHeiti|SimHei|FandolHei|-B\b)/i
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
/** 标点也按中文排，前后不加空格。 */
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u
const ACCENT = /^\s*[`´ˆ˜¯˘˙¨˚ˇ→]\s*$/
/** 数字、运算符和括号；句子里的逗号、句号不算。 */
const SIGNS = /(\s*(\d+([.,]\d+)*|[()[\]{}=+\-−–<>≤≥|/*'′!·×±%∗]))+\s*/
const ONLY_SIGNS = new RegExp(`^(${SIGNS.source})?$`)
const LEADING_SIGNS = new RegExp(`^${SIGNS.source}`)
const OPERATOR = /[=<>≤≥+\-−×·±∈∉⊂⊆≈≃∼~≠≡→/([{|]\s*$/
const FUNCTIONS = /^(log|ln|exp|max|min|sup|inf|lim|arg|det|dim|ker|sin|cos|tan|tanh|var|cov|corr|pr|plim|tr|diag|rank|sgn|mod|gcd|st|if|for|all|and|or|where|otherwise)$/i
const STOP = /[.!?:;。！？：；…]["'”’」』）)\]]*$/
const LABEL = '^(figure|fig\\.?|table|tab\\.?|algorithm|listing|scheme|exhibit|\\u56fe|\\u8868|\\u5716)\\s*\\.?\\s*([A-Z]?[.\\-]?\\d+([.\\-–]\\d+)*|[A-Z]\\b|[IVX]+\\b)'
/** 图注以编号开头；后面跟着动词的是正文。 */
const CAPTION = new RegExp(`${LABEL}\\s*([.:|\\uff1a\\uff0e]|$)`, 'i')
const LABELLED = new RegExp(`${LABEL}([.:]?\\s|$)`, 'i')
const REFERENCES = /^[\d.\s]*(references?|bibliography|works cited|literature cited|\u53c2\u8003\u6587\u732e|\u53c3\u8003\u6587\u737b)\s*$/i
const NUMBERED = /^(\d+(\.\d+)*\.?|[A-Z](\.\d+)*\.?|[IVX]+\.|\(?[a-z]\)|appendix(\s+[A-Z])?|\u7b2c[\p{Script=Han}\d]+[\u7ae0\u8282\u7bc0])(\s+|$)/iu
const MARKER = /^([•▪◦‣∙·–—]|\(?(\d{1,2}|[a-z]|[ivx]{1,4})[.)])(\s|$)/
const LETTERS = /\p{L}/gu

interface Bit extends Glyphs {
  /** 单位 pt。 */
  px: number
  pw: number
  base: number
  size: number
  math: boolean
  /** 末尾是数学模式里的小数点。 */
  open?: boolean
}

interface Line {
  bits: Bit[]
  page: number
  x0: number
  x1: number
  base: number
  size: number
  bold: boolean
  text: string
  /** 正文字体里的词；一个汉字算半个。 */
  words: number
  /** 词占全部字符多少。 */
  prose: number
  math: number
  /** 词之间特别宽的空。 */
  gaps: number
  column: 0 | 1 | 2
  /** 不译的。 */
  skip?: boolean
}

const letters = (s: string) => s.match(LETTERS)?.length ?? 0

/** 一页上的各行，按 PDF 里的先后。 */
function linesOf(items: Glyphs[], page: number, [w, h]: [number, number], font: (id?: string) => string): Line[] {
  const rows: Bit[][] = []
  let [base, size, end] = [0, 0, 0]
  for (const it of items) {
    if (!it.str.trim()) continue
    const name = font(it.font).replace(/^[A-Z]{6}\+/, '')
    const own = it.h * h
    const bit: Bit = { ...it, px: it.x * w, pw: it.w * w, base: (it.y + 0.76 * it.h) * h, size: own, math: MATH.test(name) }
    const last = rows.at(-1)
    const before = last?.at(-1)
    // 数学模式里的小数点用的是另一种字体，和前面的数字连成一个数
    if (before && !before.math && Math.abs(bit.base - before.base) < 0.05 * own && bit.px - before.px - before.pw < 0.1 * own && ((/^[.,]$/.test(it.str) && bit.math && /\d$/.test(before.str)) || (/\d[.,]$/.test(before.str) && before.open && /^\d/.test(it.str)))) {
      last!.splice(-1, 1, { ...before, str: before.str + it.str, pw: bit.px + bit.pw - before.px, open: bit.math })
      end = Math.max(end, bit.px + bit.pw)
      continue
    }
    const tall = Math.max(own, size)
    // 根号和大括号的基线在顶上，挨着写的都算同一行
    const beside = bit.math && Math.abs(bit.px - end) < 0.5 * tall
    if (last && bit.px > end - tall && Math.abs(bit.base - 0.3 * own - (base - 0.3 * size)) < (beside ? 1.1 : 0.55) * tall) {
      last.push(bit)
      end = Math.max(end, bit.px + bit.pw)
      // 行的字号和基线以最大的字为准，上下标不算
      if (own > size * 1.02) [base, size] = [bit.base, own]
    } else {
      rows.push([bit])
      ;[base, size, end] = [bit.base, own, bit.px + bit.pw]
    }
  }
  return rows.map((bits) => lineOf(bits, page, font))
}

function lineOf(bits: Bit[], page: number, font: (id?: string) => string): Line {
  const count = new Map<string, number>()
  for (const b of bits) {
    const key = `${b.size.toFixed(1)} ${b.base.toFixed(1)}`
    count.set(key, (count.get(key) ?? 0) + (b.math ? 0.2 : 1) * b.str.trim().length)
  }
  const [size, base] = [...count].sort((a, b) => b[1] - a[1])[0][0].split(' ').map(Number)
  const heavy = bits.reduce((n, b) => n + (BOLD.test(font(b.font)) ? 1 : -1) * letters(b.str), 0)
  let text = ''
  let gaps = 0
  bits.forEach((b, i) => {
    const p = bits[i - 1]
    const gap = p ? b.px - p.px - p.pw : 0
    if (p && gap > 1.6 * size) gaps++
    if (p && gap > 0.12 * size && !(WIDE.test(text.at(-1)!) && WIDE.test(b.str[0]))) text += ' '
    text += b.str
  })
  const words = bits.filter((b) => !b.math).flatMap((b) => b.str.match(/\p{L}[\p{L}\p{M}’'-]+/gu) ?? []).filter((s) => !FUNCTIONS.test(s))
  const own = words.reduce((n, s) => n + s.length, 0) + (bits.map((b) => (b.math ? '' : b.str)).join('').match(/(?<!\p{L})\p{Script=Han}(?!\p{L})/gu)?.length ?? 0)
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  return {
    bits, page, base, size, gaps, column: 0,
    x0: Math.min(...bits.map((b) => b.px)),
    x1: Math.max(...bits.map((b) => b.px + b.pw)),
    bold: heavy > 0,
    text: text.replace(/\s+/g, ' ').trim(),
    words: words.filter((s) => !HAN.test(s)).length + han / 2,
    prose: own / Math.max(1, text.replace(/\s/g, '').length),
    math: bits.filter((b) => b.math).length
  }
}

/** 出现得最多的值，按 step 归并。 */
function mode(list: [value: number, weight: number][], step: number): number | undefined {
  const count = new Map<number, number>()
  for (const [v, n] of list) count.set(Math.round(v / step), (count.get(Math.round(v / step)) ?? 0) + n)
  const best = [...count].sort((a, b) => b[1] - a[1])[0]
  return best && best[0] * step
}

/** 一栏的左右边界：靠外、又不止一行对齐的地方。 */
function edges(lines: Line[]): [number, number] {
  const edge = (at: number[], side: 1 | -1) => {
    const count = new Map<number, number>()
    for (const x of at) count.set(Math.round(x / 2), (count.get(Math.round(x / 2)) ?? 0) + 1)
    const all = [...count].sort((a, b) => (a[0] - b[0]) * side)
    const least = Math.min(3, Math.max(1, at.length * 0.2))
    return (all.find(([, n]) => n >= least) ?? all[0])[0] * 2
  }
  return [edge(lines.map((l) => l.x0), 1), edge(lines.map((l) => l.x1), -1)]
}

const NUMBER = /^[–—\-\s]*(\d{1,4}|[ivxlc]{1,6})([\s/|]+(of\s+)?\d{1,4})?[–—\-\s]*$/i

/** 页眉、页脚和页码：反复出现在同一高度的，或者孤零零的页码。 */
function furniture(pages: Line[][], sizes: [number, number][]) {
  const seen = new Map<string, number>()
  const ends = pages.map((lines, i) => {
    const sorted = [...lines].sort((a, b) => a.base - b.base)
    const h = sizes[i][1]
    return [...new Set([...sorted.slice(0, 2).filter((l) => l.base < 0.12 * h), ...sorted.slice(-2).filter((l) => l.base > 0.88 * h)])]
  })
  const key = (l: Line) => `${l.text.replace(/\d+/g, '#').toLowerCase()} ${Math.round(l.base / 6)}`
  for (const l of ends.flat()) seen.set(key(l), (seen.get(key(l)) ?? 0) + 1)
  ends.forEach((lines, i) => {
    for (const l of lines) {
      const others = pages[i].filter((o) => o !== l && !o.skip)
      const apart = Math.min(Infinity, ...others.map((o) => Math.abs(o.base - l.base)))
      // 各节换着写的页眉：带着页码，又离正文远
      const running = l.gaps > 0 && /(^\d{1,4}\s|\s\d{1,4}$)/.test(l.text) && apart > 1.7 * l.size && l.base < 0.12 * sizes[i][1]
      if (NUMBER.test(l.text) || (seen.get(key(l)) ?? 0) > 2 || running) l.skip = true
    }
  })
}

/** 分栏，并排出阅读的先后：通栏的文字把一页分成几截，每一截先左后右。 */
function ordered(lines: Line[], width: number): Line[] {
  const [a, b] = [0.47 * width, 0.53 * width]
  const across = (l: Line) => l.x0 < a && l.x1 > b
  const wide = lines.filter((l) => l.x1 - l.x0 > 0.15 * width)
  if (!(wide.length > 3 && wide.filter(across).length < 0.35 * wide.length)) return [...lines].sort((p, q) => p.base - q.base || p.x0 - q.x0)
  const whole = lines.filter(across)
  for (const l of lines) l.column = across(l) ? 0 : (l.x0 + l.x1) / 2 < 0.5 * width ? 1 : 2
  // 通栏一段的最后一行常常不到一半
  for (const l of [...lines].sort((p, q) => p.base - q.base)) {
    if (l.column !== 1 || lines.some((o) => o !== l && o.column === 2 && Math.abs(o.base - l.base) < l.size)) continue
    const above = whole.find((o) => l.base > o.base && l.base - o.base < 1.7 * l.size && Math.abs(o.size - l.size) < 0.3 && Math.abs(o.x0 - l.x0) < 2.5 * l.size)
    if (above) (l.column = 0), whole.push(l)
  }
  const rank = (l: Line) => whole.filter((o) => o.base < l.base).length * 3 + (l.column === 0 ? 2.5 : l.column)
  return [...lines].sort((p, q) => rank(p) - rank(q) || p.base - q.base || p.x0 - q.x0)
}

interface Block {
  lines: Line[]
  left: number
  right: number
  /** 前面紧挨着不译的东西。 */
  after: boolean
}

const flush = (l: Line, left: number, right: number) => l.x0 - left < 3.6 * l.size && right - l.x1 > -l.size

/** 单独成行的公式：没有几个词，也不顶着左边。 */
const displayed = (l: Line, left: number) =>
  !letters(l.text.replace(/\p{Script=Han}/gu, '')) && !HAN.test(l.text) ? l.math > 0 || !MARKER.test(l.text) : l.math > 0 && (l.words === 0 || (l.prose < 0.55 && l.x0 > left + 1.2 * l.size) || (l.prose < 0.6 && /\(\w{1,4}(\.\d+)*\)$/.test(l.text) && l.gaps > 0))

/** 表格：连着几行里有特别宽的空；夹在中间的短行也算。 */
function tables(lines: Line[]) {
  const cells = lines.map((l) => l.gaps > 0 && !(l.gaps === 1 && NUMBERED.test(l.text)) && !(l.words > 9 && l.gaps < 2))
  for (let i = 0; i < lines.length; i++) {
    if (!cells[i]) continue
    let j = i
    for (let k = i + 1; k < lines.length && k - j < 4 && lines[k].column === lines[i].column; k++) if (cells[k]) j = k
    const n = cells.slice(i, j + 1).filter(Boolean).length
    if (n > 1) for (let k = i; k <= j; k++) if (cells[k] || lines[k].words < 9) lines[k].skip = true
    i = j
  }
}

function blocksOf(lines: Line[], pitchOf: (size: number) => number): Block[] {
  const out: Block[] = []
  let last: Line | undefined
  let hidden = false
  const sides = new Map<number, [number, number]>()
  for (const c of new Set(lines.map((l) => l.column))) sides.set(c, edges(lines.filter((l) => l.column === c)))
  for (const l of lines) {
    const [left, right] = sides.get(l.column)!
    if (l.skip || displayed(l, left)) {
      l.skip = true
      hidden = true
      continue
    }
    const b = out.at(-1)
    if (b && last && last.column === l.column && !hidden && joins(b, last, l, pitchOf(l.size))) b.lines.push(l)
    else out.push({ lines: [l], left, right, after: hidden })
    last = l
    hidden = false
  }
  return out
}

/** l 接着写在 b 后面。 */
function joins(b: Block, last: Line, l: Line, pitch: number): boolean {
  const down = l.base - last.base
  const em = l.size
  if (down <= 0 || down > 1.35 * Math.max(pitch, em * 1.15) || Math.abs(l.size - last.size) > 0.06 * em) return false
  if (l.bold !== last.bold && letters(l.text) > 3 && letters(last.text) > 3) return false
  const middle = (o: Line) => (o.x0 + o.x1) / 2
  const centered = Math.abs(middle(l) - middle(last)) < 0.4 * em && Math.abs(l.x0 - last.x0) > 0.6 * em
  if (LABELLED.test(l.text) && (STOP.test(last.text) || last.x1 < b.right - 3 * em)) return false
  if (centered && (last.x0 > b.left + em || l.x0 > last.x0 + 2 * em)) return true
  // 居中的小标题下面接着正文
  if (b.lines.length === 1 && last.x0 > b.left + 3.6 * em && l.x0 < last.x0 - 2 * em) return false
  const ended = STOP.test(last.text)
  const short = last.x1 < b.right - Math.max(2.5 * em, 0.08 * (b.right - b.left))
  if (ended && short) return false
  if (MARKER.test(l.text) && (ended || short)) return false
  const own = b.lines.length > 1 ? Math.min(...b.lines.slice(1).map((o) => o.x0)) : b.lines[0].x0
  // 条目的后几行往里缩
  const hanging = MARKER.test(b.lines[0].text) && b.lines.length === 1
  if (l.x0 > own + 0.8 * em && !hanging) return false
  return !(b.lines.length > 1 && l.x0 < own - 0.8 * em)
}

const ABBREVIATION = /(?:^|[\s(\[“"'])(?:e\.g|i\.e|cf|vs|etc|al|Figs?|Eqs?|Eqns?|Secs?|Sect|Tabs?|Refs?|Ch|Chap|Nos?|Vol|pp?|Dr|Mrs?|Ms|Prof|St|Jr|Sr|Inc|Ltd|Co|approx|resp|Thm|Prop|Def|Lem|Cor|App|Assoc|Dept|Univ|ca|viz|[A-Z]|[A-Z]\.[A-Z])$/

/** 各句的起止。 */
export function sentencesIn(text: string): [start: number, end: number][] {
  const out: [number, number][] = []
  let from = 0
  for (const m of text.matchAll(/[.!?…]["'”’)\]]*(?=\s+[\p{Lu}\p{Lo}\d“"'(\[‘\uE000¿¡•])|[。！？]["”’」』）)]*/gu)) {
    const end = m.index + m[0].length
    if (m[0][0] === '.' && ABBREVIATION.test(text.slice(from, m.index))) continue
    // 编号后面的点不是句号
    if (m[0][0] === '.' && !out.length && (/^\s*[\w.]{1,5}$/.test(text.slice(from, m.index)) || LABELLED.test(text.slice(from, m.index)) && text.slice(from, m.index).trim().length < 14)) continue
    out.push([from, end])
    from = end
  }
  if (text.slice(from).trim()) out.push([from, text.length])
  return out.map(([s, e]) => {
    const body = text.slice(s, e)
    return [s + body.length - body.trimStart().length, s + body.trimEnd().length]
  })
}

interface Atom {
  text: string
  line: number
  x0: number
  x1: number
  formula?: Formula
}

/** 一段文字的前 n 个字占多宽；em 是整段的宽度与字号之比。 */
type Portion = (g: { str: string; em: number }, n: number) => number
const evenly: Portion = (g, n) => Math.min(1, n / g.str.length)

/** 括号还没有合上。 */
const unclosed = (s: string) => (s.match(/[([{]/g)?.length ?? 0) > (s.match(/[)\]}]/g)?.length ?? 0)

/** 一行里的文字与公式；above 和 under 是上下两行的边缘。 */
function atoms(l: Line, line: number, [w, h]: [number, number], portion: Portion, above: number, under: number): Atom[] {
  const small = (b: Bit) => b.size < 0.82 * l.size && Math.abs(b.base - l.base) > 0.08 * l.size
  /** 根号和大的运算符，字形从基线往下挂。 */
  const hung = (b: Bit) => !small(b) && l.base - b.base > 0.3 * l.size
  const split = (b: Bit, n: number): [Bit, Bit] => {
    const pw = b.pw * portion({ str: b.str, em: b.pw / b.size }, n)
    return [{ ...b, str: b.str.slice(0, n), pw }, { ...b, str: b.str.slice(n), px: b.px + pw, pw: b.pw - pw }]
  }
  // 公式后面的数字和括号常与正文连成一段，先分开
  const bits = l.bits.flatMap((b, i) => {
    const before = l.bits[i - 1]
    // 隔着空格的括号另算：后面多半是文献或公式的编号
    const n = before && (before.math || small(before)) && !b.math && !small(b) ? (LEADING_SIGNS.exec(b.str)?.[0].replace(/(?<=\S)\s+[([].*/, '').trimEnd().length ?? 0) : 0
    const all = n && n < b.str.length ? split(b, n) : [b]
    // 带着指数的数字，和指数算在一起
    const [own, next] = [all.at(-1)!, l.bits[i + 1]]
    const m = !b.math && !small(b) && next && small(next) && next.px - b.px - b.pw < 0.1 * l.size ? own.str.search(/(?<![\p{L}\d.,])\d([\d.,]*\d)?$/u) : -1
    if (m === 0) all[all.length - 1] = { ...own, math: true }
    else if (m > 0) {
      const [a, z] = split(own, m)
      all.splice(-1, 1, a, { ...z, math: true })
    }
    return all
  })
  const seed = bits.map((b, i) => {
    const next = bits[i + 1]
    if (b.math || small(b)) return true
    return ACCENT.test(b.str) && !!next?.math && next.px < b.px + b.pw
  })
  const out: Atom[] = []
  const space = (i: number) => {
    const [p, b] = [bits[i - 1], bits[i]]
    return p && b.px - p.px - p.pw > 0.12 * l.size && !/\s$/.test(p.str) && !/^\s/.test(b.str) && !(WIDE.test(p.str.at(-1)!) && WIDE.test(b.str[0]))
  }
  const read = (i: number, j: number) => bits.slice(i, j + 1).map((r) => r.str).join('').replace(/\s+/g, ' ').trim()
  for (let i = 0; i < bits.length; i++) {
    const b = bits[i]
    if (space(i)) out.push({ text: ' ', line, x0: b.px, x1: b.px })
    if (!seed[i]) {
      out.push({ text: b.str, line, x0: b.px, x1: b.px + b.pw })
      continue
    }
    // 两块公式之间的数字、括号和运算符算在一起；括号没有合上或以运算符结束时，后面的也归它
    let j = i
    for (let k = i + 1; k < bits.length; k++) {
      if (seed[k]) j = k
      else if (unclosed(read(i, j)) && j === k - 1 && FUNCTIONS.test(bits[k].str.trim())) j = k
      else if (!ONLY_SIGNS.test(bits[k].str)) break
      else if (j === k - 1 && (OPERATOR.test(read(i, j)) || unclosed(read(i, j)))) j = k
    }
    // 句末的标点不属于公式
    const end = bits[j].str.search(/(?<=[^\s.,;:])[.,;:]\s*$/)
    if (end > 0) {
      const [a, z] = split(bits[j], end)
      bits.splice(j, 1, a, { ...z, math: false, size: l.size, base: l.base })
      seed.splice(j + 1, 0, false)
    }
    const run = bits.slice(i, j + 1)
    const text = read(i, j)
    const x0 = Math.min(...run.map((r) => r.px))
    const x1 = Math.max(...run.map((r) => r.px + r.pw))
    // 不伸到上下两行里去
    const top = Math.min(l.base - 0.78 * l.size, Math.max(above, Math.min(...run.map((r) => r.base - (hung(r) ? 0.1 : 0.8) * r.size))))
    const bottom = Math.max(l.base + 0.24 * l.size, Math.min(under, Math.max(...run.map((r) => r.base + (hung(r) ? 1.05 : 0.27) * r.size))))
    out.push({ text: '\uE000', line, x0, x1, formula: { page: l.page + 1, x0: (x0 - 0.2) / w, x1: (x1 + (/^[.,;:]/.test(bits[j + 1]?.str ?? '') ? 0 : 0.4)) / w, y0: top / h, y1: bottom / h, base: l.base / h, text } })
    i = j
  }
  return out
}

/** 圆点或编号后面的文字，比它缩进多少。 */
function hangOf([l, next]: Line[], portion: Portion): number {
  const mark = MARKER.exec(l.text)
  if (!mark || mark[0].length >= l.text.length) return 0
  let own = 0
  if (next && next.x0 > l.x0 + 0.4 * l.size) own = next.x0 - l.x0
  else {
    let n = mark[1].length
    for (const b of l.bits) {
      const at = b.str.slice(n).search(/\S/)
      if (n < b.str.length && at >= 0) {
        own = b.px + b.pw * portion({ str: b.str, em: b.pw / b.size }, n + at) - l.x0
        break
      }
      n = Math.max(0, n - b.str.length)
    }
  }
  return own > 0.4 * l.size && own < 4 * l.size ? own : 0
}

/** 把几行连成文字，分成句子，记下每句在页面上的位置。 */
function sentencesOf(lines: Line[], sizes: [number, number][], portion: Portion): Sentence[] {
  const all: Atom[] = []
  lines.forEach((l, i) => {
    const [p, n] = [lines[i - 1], lines[i + 1]].map((o) => (o?.page === l.page && o.column === l.column ? o : undefined))
    const own = atoms(l, i, sizes[l.page], portion, p ? p.base + 0.25 * p.size : -Infinity, n ? n.base - 0.75 * n.size : Infinity)
    const last = all.at(-1)
    if (last && own.length) {
      if (/\p{L}[-\u00ad\u2010]$/u.test(last.text) && /^\p{Ll}/u.test(own[0].text)) last.text = last.text.slice(0, -1)
      else if (!(WIDE.test(last.text.at(-1) ?? '') && WIDE.test(own[0].text[0] ?? ''))) all.push({ text: ' ', line: i, x0: own[0].x0, x1: own[0].x0 })
    }
    all.push(...own)
  })
  const text = all.map((a) => a.text).join('')
  const from: number[] = []
  all.reduce((n, a) => (from.push(n), n + a.text.length), 0)
  return sentencesIn(text).map(([s, e]) => {
    const formulas: Sentence['formulas'] = []
    const at: (Area & { line: number })[] = []
    let own = ''
    all.forEach((a, i) => {
      const [p, q] = [Math.max(s, from[i]) - from[i], Math.min(e, from[i] + a.text.length) - from[i]]
      if (q <= p) return
      if (a.formula) own += slot(formulas.push(a.formula))
      else own += a.text.slice(p, q)
      if (!a.text.slice(p, q).trim()) return
      const l = lines[a.line]
      const [w, h] = sizes[l.page]
      const part = (n: number) => a.x0 + (a.x1 - a.x0) * (a.formula ? n : portion({ str: a.text, em: (a.x1 - a.x0) / l.size }, n))
      const box = { x0: part(p) / w, x1: part(q) / w, y0: (l.base - 0.76 * l.size) / h, y1: (l.base + 0.24 * l.size) / h }
      const last = at.at(-1)
      if (last?.line === a.line) last.lines[0].x1 = Math.max(last.lines[0].x1, box.x1)
      else at.push({ page: l.page + 1, line: a.line, lines: [box] })
    })
    // 同一页的归到一起
    const areas: Area[] = []
    for (const { page, lines: [box] } of at) {
      const last = areas.at(-1)
      if (last?.page === page && box.y0 > last.lines.at(-1)!.y0) last.lines.push(box)
      else areas.push({ page, lines: [box] })
    }
    return { text: joinAccents(own.replace(/\s+/g, ' ').trim()), formulas, at: areas }
  })
}

/** font 给出一种字体在 PDF 里的名字；portion 是一段文字的前 n 个字占多宽。 */
export function passagesOf(pages: { items: Glyphs[] }[], sizes: [number, number][], font: (id?: string) => string = () => '', portion: Portion = evenly): Passage[] {
  const raw = pages.map((p, i) => linesOf(p.items, i, sizes[i], font))
  furniture(raw, sizes)
  const lines = raw.map((ls, i) => ordered(ls.filter((l) => !l.skip), sizes[i][0]))
  const all = lines.flat()
  if (!all.length) return []
  const body = mode(all.map((l) => [l.size, letters(l.text)]), 0.5) ?? 10
  const steps = new Map<number, number | undefined>()
  /** 这个字号常见的行距。 */
  const pitchOf = (size: number) => {
    const key = Math.round(size * 2)
    if (!steps.has(key))
      steps.set(key, mode(lines.flatMap((ls) => ls.flatMap((l, i): [number, number][] => {
        const p = ls[i - 1]
        const d = p ? l.base - p.base : 0
        return p?.column === l.column && Math.abs(p.size - l.size) < 0.3 && Math.round(l.size * 2) === key && d > size && d < 3 * size && l.words > 3 && p.words > 3 ? [[d, 1]] : []
      })), 0.25))
    return steps.get(key) ?? size * 1.25
  }

  const blocks = lines.flatMap((ls) => {
    for (const l of ls) if (/(\s*\.\s*){5,}\s*\w{1,5}$/.test(l.text)) l.skip = true
    tables(ls)
    return blocksOf(ls, pitchOf)
  })

  // 标题与摘要之间的作者栏
  const first = blocks.filter((b) => b.lines[0].page === 0)
  const largest = Math.max(0, ...first.map((b) => b.lines[0].size))
  const title = first.findIndex((b) => b.lines[0].size === largest)
  const abstract = largest > 1.15 * body ? first.findIndex((b, i) => i > title && (/^(abstract|summary|\u6458\s*\u8981|introduction)\b/i.test(b.lines[0].text) || /^\u6458\s*\u8981/.test(b.lines[0].text) || /^(\d+(\.\d+)*\.?|[IVX]+\.)\s/.test(b.lines[0].text) || b.lines.reduce((n, l) => n + l.words, 0) > 22)) : -1
  const authors = new Set(abstract > 0 ? first.filter((b, i) => !LABELLED.test(b.lines[0].text) && ((i > title && i < abstract) || (i > abstract && b.lines[0].base < first[abstract].lines[0].base - 1 && b.lines[0].base > first[title].lines[0].base))) : [])

  const out: Passage[] = []
  let listed = false
  /** 正文最近的一段，可能在下一栏接着写。 */
  let open: { passage: Passage; lines: Line[]; right: number } | null = null
  for (const [n, b] of blocks.entries()) {
    const [head] = b.lines
    const tail = b.lines.at(-1)!
    const text = b.lines.map((l) => l.text).join(' ')
    const words = b.lines.reduce((k, l) => k + l.words, 0)
    const { size } = head
    const large = size > 1.07 * body
    // 几行的中点在一处、起点不在一处，也是居中
    const middle = (l: Line) => (l.x0 + l.x1) / 2
    const centered = !MARKER.test(head.text) && (
      (b.lines.length > 1 && b.lines.every((l) => Math.abs(middle(l) - middle(head)) < 0.4 * size) && b.lines.some((l) => Math.abs(l.x0 - head.x0) > 0.6 * size)) ||
      b.lines.every((l) => Math.abs(l.x0 - b.left - (b.right - l.x1)) < (l.x1 - l.x0 > 0.6 * (b.right - b.left) ? 0.5 : 1.2) * size && l.x0 > b.left + 1.2 * size)
    )
    const short = b.lines.length === 1 && words < 14 && !STOP.test(text) && head.x1 < b.right - 3 * size
    const numbered = short && NUMBERED.test(text) && (centered || /^(\d+(\.\d+)*\.?|[A-Z]\.|[IVX]+\.)\s+\p{Lu}/u.test(text)) && !b.after
    const heading = (b.lines.length < 4 && words < 30 && (large || head.bold) && !(tail.text.endsWith('.') && !NUMBERED.test(head.text))) || numbered || (short && REFERENCES.test(text))
    if (heading && letters(text)) listed = REFERENCES.test(text)
    if (listed && !(heading && REFERENCES.test(text))) continue
    if (authors.has(b)) continue
    const caption = CAPTION.test(head.text) || (LABELLED.test(head.text) && (centered || size < 0.95 * body))
    const note = size < 0.95 * body && tail.base > 0.6 * sizes[head.page][1]
    // 图里零星的字
    if (!heading && !caption && (words < 1 || (words < 8 && size < 0.95 * body && !(note && flush(head, b.left, b.right))) || (words < 3 && !(Math.abs(size - body) < 0.3 && flush(head, b.left, b.right))))) continue
    if (heading && words < 0.5) continue
    const kind: Passage['kind'] = caption ? 'caption' : heading ? 'heading' : note ? 'note' : 'text'

    const [w, h] = sizes[head.page]
    const part: Part = {
      page: head.page + 1, column: head.column, left: b.left / w, right: Math.max(b.right, ...b.lines.map((l) => l.x1)) / w,
      lines: b.lines.map((l) => ({ x0: l.x0 / w, x1: l.x1 / w, y0: (l.base - 0.76 * l.size) / h, y1: (l.base + 0.24 * l.size) / h }))
    }
    const plain = kind === 'text' && Math.abs(size - body) < 0.3
    // 换了一栏或一页，上一段还没有写完
    if (open && plain && !b.after && (head.page !== open.lines.at(-1)!.page || head.column !== open.lines.at(-1)!.column)) {
      const last = open.lines.at(-1)!
      const full = last.x1 > open.right - 2.5 * size
      if (!STOP.test(last.text) || (full && /^\p{Ll}/u.test(text))) {
        open.lines.push(...b.lines)
        open.passage.parts.push(part)
        open.passage.sentences = sentencesOf(open.lines, sizes, portion)
        open.right = b.right
        continue
      }
    }
    const rest = b.lines.slice(1).map((l) => l.x0)
    const passage: Passage = {
      kind, parts: [part], size,
      pitch: b.lines.length > 1 ? (tail.base - head.base) / (b.lines.length - 1) : pitchOf(size),
      indent: centered ? 0 : Math.max(0, head.x0 - (rest.length ? Math.min(...rest) : Math.abs(head.x0 - b.left) < 3.6 * size ? b.left : head.x0)),
      hang: kind === 'text' ? hangOf(b.lines, portion) : 0,
      centered, bold: head.bold,
      sentences: sentencesOf(b.lines, sizes, portion)
    }
    if (!passage.sentences.length) continue
    out.push(passage)
    if (plain) open = { passage, lines: [...b.lines], right: b.right }
    // 标题之后不会再接着上一段；后面还跟着公式的，也到此为止
    else if (kind === 'heading') open = null
    if (blocks[n + 1]?.after && blocks[n + 1].lines[0].page === head.page) open = null
  }
  return out
}
