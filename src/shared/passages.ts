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
  /** 整句删掉的几处修改，原来接在第几句后面；最前面的为 -1。 */
  cuts?: { id: string; after: number }[]
}

/** 插在正文中间的一块：图表连同图注，或一条脚注。 */
export interface Aside extends Area {
  /** 占着的地方，竖着印的字在里面的也归它。 */
  within: Box
}

export interface Layout {
  passages: Passage[]
  asides: Aside[]
  /** 页眉、页脚、页码和行号。 */
  edges: Set<Glyphs>
}

const MATH = /^(CM(MI|SY|EX|BSY|MIB)|MS[AB]M|EU[FSR]|RSFS|rsfs|LMMath|STIX\w*Math|\w*Math(?!e)|MT(MI|SY|EX|2)|TX(MI|SY|EX)|PX(MI|SY|EX)|tx(mi|sy|ex)|px(mi|sy|ex)|ntxmi|NewTXMI|NewTXBMI|zpl|stmary|wasy|esint|bbm|dsrom|Symbol|LasySym|LCIRCLE)/i
const BOLD = /(CMBX|SFBX|bold|black|heavy|semibold|demi|Medi\b|LMRoman\d+-Bold|STHeiti|SimHei|FandolHei|-B\b)/i
/** 等宽字体，多半是代码。 */
const MONO = /(CMTT|SFTT|typewriter|courier|mono|consolas|menlo|inconsolata|zi4|cursor|[tp]xtt)/i
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
/** 标点也按中文排，前后不加空格。 */
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u
const ACCENT = /^\s*[`´ˆ˜¯˘˙¨˚ˇ→]\s*$/
/** 数字、运算符和括号；句子里的逗号、句号不算。 */
const SIGNS = /(\s*(\d+(?!\d)([.,]\d+(?!\d))*|[()[\]{}=+\-−–<>≤≥|/*'′!·×±%∗]))+\s*/
const ONLY_SIGNS = new RegExp(`^(${SIGNS.source})?$`)
const LEADING_SIGNS = new RegExp(`^${SIGNS.source}`)
const OPERATOR = /[=<>≤≥+\-−×·±∈∉⊂⊆≈≃∼~≠≡→/([{|]\s*$/
const FUNCTIONS = /^(log|ln|exp|max|min|sup|inf|lim|arg|det|dim|ker|sin|cos|tan|tanh|var|cov|corr|pr|plim|tr|diag|rank|sgn|mod|gcd|st|if|for|all|and|or|where|otherwise)$/i
const STOP = /[.!?:;。！？：；…]["'”’」』）)\]]*$/
const LABEL = '^(figure|fig\\.?|table|tab\\.?|algorithm|listing|scheme|exhibit|\\u56fe|\\u8868|\\u5716)\\s*\\.?\\s*([A-Z]?[.\\-]?\\d+([.\\-–]\\d+)*|[A-Z]\\b|[IVX]+\\b)'
/** 图注以编号开头；后面跟着动词的是正文。 */
const CAPTION = new RegExp(`${LABEL}\\s*([.:|\\uff1a\\uff0e]|$)`, 'i')
const LABELLED = new RegExp(`${LABEL}([.:]?\\s|$)`, 'i')
const REFERENCES = /^[\d.\s]*(references?( and notes)?|bibliography|(works|literature) cited|literatur(verzeichnis)?|références( bibliographiques)?|bibliographie|referencias( bibliográficas)?|bibliograf[ií]a|referências( bibliográficas)?|riferimenti( bibliografici)?|referenties|literatuur|literatura|kaynaklar|kaynakça|daftar pustaka|tài liệu tham khảo|(список )?литератур[аы]|(список )?літератур[аи]|\u53c2\u8003\u6587\u732e|\u53c3\u8003\u6587\u737b|참고\s?문헌)\s*$/i
/** 摘要的标题。 */
const ABSTRACT = /^(abstract|summary|zusammenfassung|kurzfassung|résumé|resumen|resumo|riassunto|sommario|samenvatting|streszczenie|özet|abstrak|tóm tắt|аннотация|анотація|реферат|\u6458\s*\u8981|\u8981\s*\u65e8|\u6982\s*\u8981|초\s*록|요\s*약)(?!\p{L})/iu
const SECTION = /^(\d+(\.\d+)*\.?|[IVX]+\.)\s+\p{L}/u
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
  /** 比词距大的空，从哪里到哪里：LaTeX 默认的列距只有一个多字宽。 */
  steps: [x0: number, x1: number][]
  /** 全是等宽字体。 */
  mono: boolean
  /** 没有小写字母。 */
  caps: boolean
  column: 0 | 1 | 2
  /** 不译的。 */
  skip?: boolean
  /** 同一栏里紧挨着的上一行和下一行。 */
  above?: Line
  under?: Line
  /** 和上一行之间有一条横线。 */
  ruled?: boolean
}

const letters = (s: string) => s.match(LETTERS)?.length ?? 0
/** 比旁边的字小，又不在一条基线上：上标、下标。 */
const small = (b: Bit, l: { size: number; base: number }) => b.size < 0.82 * l.size && Math.abs(b.base - l.base) > 0.08 * l.size
/** 段首占两三行高的大写字母。 */
const dropped = (b: Bit, size: number) => b.size > 1.5 * size && /^\p{L}$/u.test(b.str.trim())
/** 分母和下标伸到一行字下面多少。 */
const deepOf = (l: Line) => Math.max(0, ...l.bits.filter((b) => b.size < 1.4 * l.size).map((b) => b.base + 0.25 * b.size - l.base - 0.25 * l.size))
/** 一行的字，连同上下标和分母，上下到哪里。 */
const topOf = (l: Line) => Math.min(...l.bits.map((b) => b.base - 0.76 * b.size))
const footOf = (l: Line) => Math.max(...l.bits.map((b) => b.base + 0.24 * b.size))
const lap = (a: { x0: number; x1: number }, b: { x0: number; x1: number }) => a.x0 < b.x1 && a.x1 > b.x0
/** 开头是脚注的编号。 */
const noted = (l: Line) => small(l.bits[0], l) && l.bits[0].base < l.base && /^(\d{1,3}|\p{Ll}|[*∗†‡§¶‖]+)$/u.test(l.bits[0].str.trim())

/** 一页上的各行，按 PDF 里的先后。 */
function linesOf(items: Glyphs[], page: number, [w, h]: [number, number], font: (id?: string) => string): Line[] {
  const rows: Bit[][] = []
  let [base, size, end] = [0, 0, 0]
  /** 行末这串公式从哪里起。 */
  let run = Infinity
  /** 到现在只有基线在顶上的符号，还不知道这一行的基线。 */
  let hung = false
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
    const part = bit.math || own < 0.82 * size || ONLY_SIGNS.test(it.str)
    // 分母写在分子后面，回到分数的开头
    const back = part && bit.px > run - 0.3 * tall
    const beside = back || (bit.math && Math.abs(bit.px - end) < 0.5 * tall)
    const down = bit.base - 0.3 * own - (base - 0.3 * size)
    // 根号、求和号和大括号的基线在顶上
    const top = bit.math && (/^[√∑∏∫]/.test(it.str) || /EX|Extension/i.test(name))
    const near = beside || (hung && bit.px - end < 0.5 * tall) ? 1.1 : 0.55
    if (last && (bit.px > end - tall || back) && down > -(top && bit.px > end - tall ? 2.2 : near) * tall && down < (hung && near > 1 ? 2 : near) * tall) {
      last.push(bit)
      end = Math.max(end, bit.px + bit.pw)
      run = part ? Math.min(run, bit.px) : Infinity
      // 行的字号和基线以最大的字为准，上下标不算
      if (own > size * 1.02 || (hung && !top && own > 0.9 * size)) [base, size, hung] = [bit.base, own, false]
    } else {
      rows.push([bit])
      ;[base, size, end, run, hung] = [bit.base, own, bit.px + bit.pw, bit.math ? bit.px : Infinity, top]
    }
  }
  // 求和号的上下限写在上面和下面时，一行会断成几截
  const out: Line[] = []
  for (const l of rows.map((bits) => lineOf(bits, page, font))) {
    let k = out.length - 1
    while (k >= 0 && out.length - k < 3 && out[k].math && out[k].size < 0.82 * l.size && Math.abs(out[k].base - l.base) < 2 * l.size) k--
    const p = out[k]
    const gap = p ? l.x0 - p.x1 : 0
    if (p && p.words > 1 && k < out.length - 1 && Math.abs(p.base - l.base) < 0.05 * p.size && Math.abs(p.size - l.size) < 0.06 * p.size && gap > -0.3 * p.size && gap < 1.5 * p.size) out.push(lineOf(out.splice(k).concat(l).flatMap((o) => o.bits), page, font))
    else out.push(l)
  }
  return out
}

function lineOf(bits: Bit[], page: number, font: (id?: string) => string): Line {
  const count = new Map<string, number>()
  for (const b of bits) {
    const key = `${b.size.toFixed(1)} ${b.base.toFixed(1)}`
    count.set(key, (count.get(key) ?? 0) + (b.math ? 0.2 : 1) * b.str.trim().length)
  }
  let [size, base] = [...count].sort((a, b) => b[1] - a[1])[0][0].split(' ').map(Number)
  // 小型大写字母的字号，以大写的为准
  const caps = !bits.some((b) => !b.math && /\p{Ll}/u.test(b.str))
  if (caps) size = Math.max(size, ...bits.filter((b) => !b.math && b.size < 1.4 * size && Math.abs(b.base - base) < 0.1 * size && letters(b.str)).map((b) => Number(b.size.toFixed(1))))
  const most = (re: RegExp) => bits.reduce((n, b) => n + (re.test(font(b.font)) ? 1 : -1) * letters(b.str), 0)
  let text = ''
  let gaps = 0
  const steps: Line['steps'] = []
  bits.forEach((b, i) => {
    const p = bits[i - 1]
    const gap = p ? b.px - p.px - p.pw : 0
    if (p && gap > 1.6 * size) gaps++
    // 句子之间的空可以拉得很宽
    if (p && gap > (/[.:;!?]\s*$/.test(p.str) ? 1.6 : 0.9) * size) steps.push([p.px + p.pw, b.px])
    if (p && gap > 0.12 * size && !dropped(p, size) && !(WIDE.test(text.at(-1)!) && WIDE.test(b.str[0]))) text += ' '
    text += b.str
  })
  const words = bits.filter((b) => !b.math).flatMap((b) => b.str.match(/\p{L}[\p{L}\p{M}’'-]+/gu) ?? []).filter((s) => !FUNCTIONS.test(s))
  const own = words.reduce((n, s) => n + s.length, 0) + (bits.map((b) => (b.math ? '' : b.str)).join('').match(/(?<!\p{L})\p{Script=Han}(?!\p{L})/gu)?.length ?? 0)
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  return {
    bits, page, base, size, gaps, steps, column: 0,
    x0: Math.min(...bits.map((b) => b.px)),
    x1: Math.max(...bits.map((b) => b.px + b.pw)),
    bold: most(BOLD) > 0,
    mono: bits.every((b) => MONO.test(font(b.font)) || !letters(b.str)) && most(MONO) > 0,
    caps: caps && letters(text) > 3,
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

/** 审稿用的行号：在一条竖线上，隔一样多，旁边没有别的字。各页都在同一处，没有几行的页也算。 */
function numbering(pages: { items: Glyphs[] }[]): Set<string> {
  const out = new Set<string>()
  for (const { items } of pages) {
    const lists = new Map<string, Glyphs[]>()
    for (const it of items) if (/^\d{1,4}$/.test(it.str.trim())) for (const k of rulers(it)) lists.set(k, [...(lists.get(k) ?? []), it])
    for (const [k, list] of lists) {
      if (list.length < 5) continue
      const [x0, x1] = [Math.min(...list.map((it) => it.x)), Math.max(...list.map((it) => it.x + it.w))]
      const own = new Set(list)
      if (items.filter((it) => it.str.trim() && !own.has(it) && it.x < x1 && it.x + it.w > x0).length > 2) continue
      // 目录里各节的编号也这样排，但别的页上那里是正文
      if (pages.reduce((n, p) => n + p.items.filter((it) => it.x < x1 && it.x + it.w > x0 && letters(it.str)).length, 0) > 3 * pages.length) continue
      const sorted = [...list].sort((a, b) => a.y - b.y).map((it) => Number(it.str))
      const step = sorted[1] - sorted[0]
      if (step > 0 && sorted.filter((n, i) => i && n - sorted[i - 1] === step).length >= 0.8 * (sorted.length - 1)) out.add(k)
    }
  }
  return out
}
/** 左对齐或右对齐在哪条竖线上，字有多大。 */
const rulers = (it: Glyphs) => [`l ${Math.round(it.x * 200)} ${it.h.toFixed(3)}`, `r ${Math.round((it.x + it.w) * 200)} ${it.h.toFixed(3)}`]

/** 页眉、页脚和页码：反复出现在同一高度的，或者孤零零的页码。 */
function furniture(pages: Line[][], sizes: [number, number][]) {
  const pitch = mode(pages.flatMap((lines) => lines.flatMap((l, i): [number, number][] => {
    const d = i ? l.base - lines[i - 1].base : 0
    return d > l.size && d < 3 * l.size && l.words > 3 ? [[d, 1]] : []
  })), 0.5) ?? 12
  const seen = new Map<string, number>()
  const key = (l: Line) => `${l.text.replace(/\d+/g, '#').toLowerCase()} ${Math.round(l.base / 6)}`
  /** 最上和最下的一行，和正文隔开的。 */
  const ends = pages.map((lines, i) => {
    const h = sizes[i][1]
    const sorted = [...lines].sort((a, b) => a.base - b.base)
    return [sorted, [...sorted].reverse()].map((list, foot) => {
      const row = list.filter((l) => Math.abs(l.base - list[0].base) < 0.3 * list[0].size)
      const next = list[row.length]
      const [near, far] = foot ? [0.88, 0.8] : [0.12, 0.2]
      const past = (at: number) => (foot ? row[0]?.base > at * h : row[0]?.base < at * h)
      const apart = next ? Math.abs(next.base - row[0].base) : Infinity
      return { row, foot, apart, on: past(near) || (past(far) && apart > 1.25 * Math.max(pitch, row[0].size)) }
    })
  })
  // 一页比一页大一、都在同一高度的是页码；纸比排版的大时，离纸边还远
  const count = new Map<string, number>()
  const place = (row: Line[], i: number) => (row.length === 1 && /^\d{1,4}$/.test(row[0].text) ? `${Number(row[0].text) - i} ${Math.round(row[0].base / 3)}` : '')
  ends.forEach((two, i) => two.forEach(({ row }) => count.set(place(row, i), (count.get(place(row, i)) ?? 0) + 1)))
  ends.forEach((two, i) => two.forEach((e) => (e.on ||= !!place(e.row, i) && count.get(place(e.row, i))! > Math.max(1, 0.3 * pages.length))))
  for (const { row, on } of ends.flat()) if (on) for (const l of row) seen.set(key(l), (seen.get(key(l)) ?? 0) + 1)
  /** 每页都在这个高度，又不是标题。 */
  const tops = ends.slice(1).map(([top]) => top).filter((t) => t.on && t.apart > 1.25 * Math.max(pitch, t.row[0].size) && t.row.every((l) => !l.bold && !LABELLED.test(l.text)))
  const at = mode(tops.map((t) => [t.row[0].base, 1]), 2)
  const steady = pages.length > 3 && tops.filter((t) => Math.abs(t.row[0].base - at!) < 2).length > 0.7 * (pages.length - 1)
  for (const { row, foot, apart, on } of ends.flat()) {
    if (!on) continue
    const text = row.map((l) => l.text).join(' ')
    // 各节换着写的页眉：带着页码，又离正文远；粗的是这一页开头的标题，和另一栏图里的数字碰巧一样高
    const running = !foot && !row.some((l) => l.bold) && (row.length > 1 || row[0].gaps > 0) && /(^\d{1,4}\s|\s\d{1,4}$)/.test(text) && apart > 1.25 * Math.max(pitch, row[0].size)
    for (const l of row) if (NUMBER.test(l.text) || seen.get(key(l))! > (apart > 1.25 * pitch ? 1 : 2) || running || (!foot && steady && Math.abs(l.base - at!) < 2)) l.skip = true
  }
}

/** 一个个字母隔开印的程序：d e f t r a i n。 */
const apart = (text: string) => {
  const lone = (text.match(/(?<!\p{L})[a-z](?: [a-z])+(?!\p{L})/gu) ?? []).join(' ').split(' ').length
  return lone > 3 && lone > 0.55 * (text.match(/\p{L}+/gu)?.length ?? 0)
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
    if (n > 1) {
      // 表头和首尾几行的列可能挨得近
      const row = (k: number, by: number) => {
        const [l, o] = [lines[k], lines[by]]
        return !!l && l.column === o.column && Math.abs(l.base - o.base) < 2 * o.size && Math.abs(l.size - o.size) < 0.06 * o.size && l.words < 9 && l.steps.some(([a, b]) => o.steps.some(([x, y]) => a < y && b > x)) && !NUMBERED.test(l.text) && !LABELLED.test(l.text)
      }
      let from = i
      while (row(from - 1, from)) from--
      while (row(j + 1, j)) j++
      for (let k = from; k <= j; k++) if (cells[k] || lines[k].words < 9) lines[k].skip = true
    }
    i = j
  }
}

/** 算法只译标题：下面几行有行号或关键字的，到隔开一段为止都不译。 */
function algorithms(lines: Line[], pitchOf: (size: number) => number) {
  lines.forEach((l, i) => {
    if (!/^algorithm\s+[\dA-Z.]+/i.test(l.text)) return
    const own: Line[] = []
    // 标题下面画着线的，到下一条线为止
    if (lines[i + 1]?.ruled) {
      for (let k = i + 1; k < lines.length && lines[k].column === l.column && (k === i + 1 || !lines[k].ruled); k++) lines[k].skip = true
      return
    }
    for (let k = i + 1, last = l; k < lines.length && lines[k].column === l.column && lines[k].base - last.base < 1.35 * Math.max(pitchOf(last.size), 1.25 * last.size); last = lines[k++]) own.push(lines[k])
    if (own.slice(0, 4).some((o) => /^(\d+\s*:|(require|ensure|input|output|data|result)\b\s*:?)/i.test(o.text))) for (const o of own) o.skip = true
  })
}

/** 一页上各栏的左右边界。 */
function sidesOf(lines: Line[]): Map<number, [number, number]> {
  const sides = new Map<number, [number, number]>()
  for (const c of new Set(lines.map((l) => l.column))) sides.set(c, edges(lines.filter((l) => l.column === c)))
  // 双栏页上通栏的只有标题几行，边界以两栏的外沿为准
  const [across, one, two] = [sides.get(0), sides.get(1), sides.get(2)]
  if (across && one && two) sides.set(0, [Math.min(across[0], one[0]), Math.max(across[1], two[1])])
  return sides
}

const RELATION = /[=<>≤≥≈≃≅∼≡≠∈→↦⊂⊆+−∑∏∫]/
/** 像单独成行的公式：写着正文那么大的数学字母。图表里也有这样的。 */
const formal = (l: Line, left: number, body: number) => l.size > 0.88 * body && displayed(l, left) && l.bits.some((b) => b.math && letters(b.str))
/** 正文里单独成行的公式：印在一栏正中，或者右边带着编号；紧挨着它的几行也是。图里零星的符号不算。 */
function equations(lines: Line[], sides: Map<number, [number, number]>, body: number): Line[] {
  const formula = (l: Line) => l.skip && formal(l, sides.get(l.column)![0], body) && RELATION.test(l.text)
  const out = new Set(lines.filter((l) => {
    const [left, right] = sides.get(l.column)!
    return formula(l) &&
      (Math.abs(l.x0 - left - (right - l.x1)) < 2 * l.size || (l.x1 > right - l.size && /\(\S{1,8}\)$/.test(l.text)))
  }))
  // 两条公式之间单独一行的连接词，和两条公式都跟着正文走，编号在左边也一样。
  for (const l of lines) if (!l.math && /^\p{L}+$/u.test(l.text) && l.above && l.under && formula(l.above) && formula(l.under)) out.add(l.above).add(l).add(l.under)
  for (const l of out) for (const o of [l.above, l.under]) if (o?.skip && (o === l.under ? topOf(o) - footOf(l) : topOf(l) - footOf(o)) < 0.9 * body) out.add(o)
  return [...out]
}

function blocksOf(lines: Line[], sides: Map<number, [number, number]>, pitchOf: (size: number) => number): Block[] {
  const out: Block[] = []
  let last: Line | undefined
  let hidden = false
  for (const l of lines) {
    const [left, right] = sides.get(l.column)!
    // 顶着左边、接着上一行写的，不是单独成行的公式
    const goes = !!last && last.column === l.column && !hidden && l.x0 < left + l.size && (right - l.x1 > 3 * l.size || l.bits.some((b) => !b.math && letters(b.str) > 1)) && !STOP.test(last.text) && !l.ruled && joins(out.at(-1)!, last, l, pitchOf(l.size))
    if (l.skip || (displayed(l, left) && !goes)) {
      l.skip = true
      hidden = true
      continue
    }
    const b = out.at(-1)
    if (b && last && last.column === l.column && !hidden && !l.ruled && joins(b, last, l, pitchOf(l.size))) b.lines.push(l)
    else out.push({ lines: [l], left, right, after: hidden })
    last = l
    hidden = false
  }
  return out
}

/** l 接着写在 b 后面。 */
function joins(b: Block, last: Line, l: Line, pitch: number): boolean {
  const em = l.size
  // 高的公式把两行撑开了多少
  const deep = deepOf(last)
  const high = Math.max(0, ...l.bits.filter((b) => b.size < 1.4 * em).map((b) => l.base - 0.75 * em - b.base + 0.75 * b.size))
  const down = l.base - last.base
  // 小型大写字母有的行有大写，有的行没有
  const caps = l.caps && last.caps
  if (down <= 0 || down - deep - high > 1.35 * Math.max(pitch, em * 1.15) || Math.abs(l.size - last.size) > (caps ? 0.3 : 0.06) * em) return false
  if (l.bold !== last.bold && letters(l.text) > 3 && letters(last.text) > 3) return false
  const middle = (o: Line) => (o.x0 + o.x1) / 2
  const centered = Math.abs(middle(l) - middle(last)) < 0.4 * em && Math.abs(l.x0 - last.x0) > 0.6 * em
  if (LABELLED.test(l.text) && (STOP.test(last.text) || last.x1 < b.right - 3 * em)) return false
  const ended = STOP.test(last.text)
  const short = last.x1 < b.right - Math.max(2.5 * em, 0.08 * (b.right - b.left))
  if (MARKER.test(l.text) && (ended || short)) return false
  // 下一条脚注
  if (noted(l) && noted(b.lines[0])) return false
  if (centered && (last.x0 > b.left + em || l.x0 > last.x0 + 2 * em)) return true
  // 居中的小标题下面接着正文
  if (b.lines.length === 1 && last.x0 > b.left + 3.6 * em && l.x0 < last.x0 - 2 * em) return false
  // 图注比正文窄，一句写完了，同一处接着写的还是它
  const legend = LABELLED.test(b.lines[0].text) && l.x0 > b.left + em && Math.abs(l.x0 - last.x0) < 0.3 * em
  if (ended && short && !legend) return false
  // 小标题后面还放得下一个词，却另起了一行
  const word = l.bits[0].pw * Math.min(1, (l.bits[0].str.search(/\s|$/) + 1) / l.bits[0].str.length)
  if (short && b.lines.length === 1 && SECTION.test(last.text) && l.x1 > last.x1 + word + em) return false
  const own = b.lines.length > 1 ? Math.min(...b.lines.slice(1).map((o) => o.x0)) : b.lines[0].x0
  // 条目和脚注的后几行往里缩，大写字母旁边的也是
  const cap = dropped(b.lines[0].bits[0], b.lines[0].size)
  const hanging = b.lines.length === 1 && (cap || MARKER.test(b.lines[0].text) || noted(b.lines[0]))
  if (l.x0 > own + 0.8 * em && !hanging) return false
  return !(b.lines.length > 1 && l.x0 < own - 0.8 * em && !(cap && l.x0 > b.lines[0].x0 - em))
}

const ABBREVIATION = /(?:^|[\s(\[“"'’„«])(?:e\.g|i\.e|cf|vs|etc|al|Figs?|Eqs?|Eqns?|Secs?|Sect|Tabs?|Refs?|Ch|Chap|Nos?|Vol|pp?|Dr|Mrs?|Ms|Prof|St|Jr|Sr|Inc|Ltd|Co|approx|resp|Thm|Prop|Def|Lem|Cor|App|Assoc|Dept|Univ|ca|viz|bzw|vgl|ggf|sog|evtl|insb|Abb|Nr|Kap|Bd|Hrsg|z|MM|Sra|Dra?|рис|табл|гл|стр|см|им|др|т|\p{Lu}|\p{Lu}\.\p{Lu})$/u
/** 后面跟着数字的，也不是句号。 */
const POINTER = /(?:^|[\s(\[])(?:figs?|eqs?|eqns?|secs?|sect|tabs?|refs?|ch|chap|vol|nos?|art|abb|kap|núm|pág|cap|éd|рис|табл|гл|стр|№)$/iu
/** 德文的序数。 */
const ORDINAL = /(?<!\d)\d{1,2}$/
const AFTER_ORDINAL = /^\s+(?:Jänner|Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|Jahrhundert|Jh)/

/** 各句的起止。 */
export function sentencesIn(text: string): [start: number, end: number][] {
  const out: [number, number][] = []
  let from = 0
  for (const m of text.matchAll(/[.!?…]["'”’)\]]*(?=\s+[\p{Lu}\p{Lo}\d“"'(\[‘\uE000¿¡•])|[。！？]["”’」』）)]*/gu)) {
    const end = m.index + m[0].length
    if (m[0] === '.') {
      const [before, after] = [text.slice(Math.max(from, m.index - 24), m.index), text.slice(end, end + 14)]
      if (ABBREVIATION.test(before) || (/^\s+\d/.test(after) && POINTER.test(before)) || (ORDINAL.test(before) && AFTER_ORDINAL.test(after))) continue
    }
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

/** 一行里的文字与公式；above 和 under 是上下两行。 */
function atoms(l: Line, line: number, [w, h]: [number, number], portion: Portion, above?: Line, under?: Line): Atom[] {
  /** 根号和大的运算符，字形从基线往下挂。 */
  const hung = (b: Bit) => !small(b, l) && l.base - b.base > 0.3 * l.size
  const split = (b: Bit, n: number): [Bit, Bit] => {
    const pw = b.pw * portion({ str: b.str, em: b.pw / b.size }, n)
    return [{ ...b, str: b.str.slice(0, n), pw }, { ...b, str: b.str.slice(n), px: b.px + pw, pw: b.pw - pw }]
  }
  // 公式后面的数字和括号常与正文连成一段，先分开
  const bits = l.bits.flatMap((b, i) => {
    const before = l.bits[i - 1]
    // 隔着空格的括号另算：后面多半是文献或公式的编号
    const n = before && (before.math || small(before, l)) && !b.math && !small(b, l) ? (LEADING_SIGNS.exec(b.str)?.[0].replace(/(?<=\S)\s+[([].*/, '').trimEnd().length ?? 0) : 0
    const all = n && n < b.str.length ? split(b, n) : [b]
    // 带着指数的数字，和指数算在一起
    const [own, next] = [all.at(-1)!, l.bits[i + 1]]
    const m = !b.math && !small(b, l) && next && small(next, l) && next.px - b.px - b.pw < 0.1 * l.size ? own.str.search(/(?<![\p{L}\d.,])\d([\d.,]*\d)?$/u) : -1
    if (m === 0) all[all.length - 1] = { ...own, math: true }
    else if (m > 0) {
      const [a, z] = split(own, m)
      all.splice(-1, 1, a, { ...z, math: true })
    }
    return all
  })
  const seed = bits.map((b, i) => {
    const next = bits[i + 1]
    if (b.math || small(b, l)) return true
    return ACCENT.test(b.str) && !!next?.math && next.px < b.px + b.pw
  })
  const out: Atom[] = []
  const space = (i: number) => {
    const [p, b] = [bits[i - 1], bits[i]]
    return p && b.px - p.px - p.pw > 0.12 * l.size && !dropped(p, l.size) && !(seed[i - 1] && /^[.,)\]]/.test(b.str)) && !/\s$/.test(p.str) && !/^\s/.test(b.str) && !(WIDE.test(p.str.at(-1)!) && WIDE.test(b.str[0]))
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
      // {0, 1}、[0, 1] 里的逗号和后一半
      const rest = !seed[k] && j === k - 1 && unclosed(read(i, j)) ? (/^[\s\d.,;…]+$|^[\s\d.,;…]*[)\]}]/.exec(bits[k].str)?.[0].length ?? 0) : 0
      if (rest && rest < bits[k].str.length) {
        bits.splice(k, 1, ...split(bits[k], rest))
        seed.splice(k + 1, 0, false)
      }
      if (seed[k] || rest) j = k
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
    const over = above?.bits.filter((b) => b.px < x1 && b.px + b.pw > x0).map((b) => b.base + 0.25 * b.size) ?? []
    const below = under?.bits.filter((b) => b.px < x1 && b.px + b.pw > x0).map((b) => b.base - 0.75 * b.size) ?? []
    const top = Math.min(l.base - 0.78 * l.size, Math.max(...over, Math.min(...run.map((r) => r.base - (hung(r) ? 0.1 : 0.8) * r.size))))
    const bottom = Math.max(l.base + 0.24 * l.size, Math.min(...below, Math.max(...run.map((r) => r.base + (hung(r) ? 1.05 : 0.27) * r.size))))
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
    const own = atoms(l, i, sizes[l.page], portion, l.above, l.under)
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

type Fonts = (id?: string) => string

/** 各页的行，页眉、页脚和页码已经标为不译；counted 是审稿用的行号，不在里面。 */
function rowsOf(pages: { items: Glyphs[] }[], sizes: [number, number][], font: Fonts) {
  const numbers = numbering(pages)
  const counted = (it: Glyphs) => numbers.size > 0 && /^\d{1,4}$/.test(it.str.trim()) && rulers(it).some((k) => numbers.has(k))
  const rows = pages.map((p, i) => linesOf(numbers.size ? p.items.filter((it) => !counted(it)) : p.items, i, sizes[i], font))
  furniture(rows, sizes)
  return { rows, counted }
}

/** 页眉、页脚、页码和行号。 */
function edgesOf(pages: { items: Glyphs[] }[], sizes: [number, number][], { rows, counted }: ReturnType<typeof rowsOf>): Set<Glyphs> {
  return new Set(pages.flatMap(({ items }, i) => {
    const [w, h] = sizes[i]
    const own = rows[i].filter((l) => l.skip)
    return items.filter((it) => counted(it) || own.some((l) => Math.abs((it.y + 0.76 * it.h) * h - l.base) < 0.6 * l.size && it.x * w > l.x0 - 1 && (it.x + it.w) * w < l.x1 + 1))
  }))
}

/** font 给出一种字体在 PDF 里的名字；portion 是一段文字的前 n 个字占多宽。 */
export function layoutOf(pages: { items: Glyphs[]; rules?: { x: number; y: number; w: number }[] }[], sizes: [number, number][], font: Fonts = () => '', portion: Portion = evenly): Layout {
  const read = rowsOf(pages, sizes, font)
  const { rows } = read
  const edges = edgesOf(pages, sizes, read)
  const lines = rows.map((ls, i) => ordered(ls.filter((l) => !l.skip), sizes[i][0]))
  const all = lines.flat()
  if (!all.length) return { passages: [], asides: [], edges }
  lines.forEach((ls, n) => ls.forEach((l, i) => {
    const p = ls[i - 1]
    if (!p || p.column !== l.column || l.base <= p.base) return
    ;[l.above, p.under] = [p, l]
    const [w, h] = sizes[n]
    l.ruled = pages[n].rules?.some((r) => {
      const [a, b, y] = [r.x * w, (r.x + r.w) * w, r.y * h]
      return y > p.base + 0.3 * p.size && y < l.base - 0.6 * l.size && Math.min(b, l.x1) - Math.max(a, l.x0) > 0.6 * Math.min(l.x1 - l.x0, p.x1 - p.x0)
    })
  }))
  // 参考文献可能比正文还长
  const until = all.findLastIndex((l) => REFERENCES.test(l.text))
  const body = mode((until > 0 ? all.slice(0, until) : all).map((l) => [l.size, letters(l.text)]), 0.5) ?? 10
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

  /** 跟着正文走的各行：正文、标题、公式、文献。 */
  const flow = new Set<Line>()
  const blocks = lines.flatMap((ls) => {
    const sides = sidesOf(ls)
    // 目录和名词表里连到右边的点
    for (const l of ls) if (/(\s*\.){6}/.test(l.text)) l.skip = true
    tables(ls)
    algorithms(ls, pitchOf)
    const own = blocksOf(ls, sides, pitchOf)
    for (const l of equations(ls, sides, body)) flow.add(l)
    return own
  })

  /** 两行之间比平常的行距多空出多少。 */
  const spare = (p: Line, l: Line) => topOf(l) - footOf(p) - (pitchOf(p.size) - p.size)
  const top = mode(lines.map((ls) => [Math.min(...ls.map((l) => l.base)), 1]), 2)!

  // 标题与摘要之间的作者栏
  const first = blocks.filter((b) => b.lines[0].page === 0)
  const largest = Math.max(0, ...first.map((b) => b.lines[0].size))
  const title = first.findIndex((b) => b.lines[0].size === largest)
  const from = (is: (b: Block) => boolean) => first.findIndex((b, i) => i > title && is(b))
  const named = from((b) => ABSTRACT.test(b.lines[0].text))
  // 单位前面的编号是上标，日期开头的数字不加粗也不大
  const opens = ({ lines: [l] }: Block) => /^([\dIVX.]+\s+)?introduction\b/i.test(l.text) || (SECTION.test(l.text) && !noted(l) && (l.bold || l.size > 1.07 * body))
  const abstract = largest > 1.15 * body ? (named > 0 ? named : from((b) => opens(b) || b.lines.reduce((n, l) => n + l.words, 0) > 22)) : -1
  const authors = new Set(abstract > 0 ? first.filter((b, i) => !LABELLED.test(b.lines[0].text) && ((i > title && i < abstract) || (i > abstract && b.lines[0].base < first[abstract].lines[0].base - 1 && b.lines[0].base > first[title].lines[0].base))) : [])

  // 图里的字：图注上面零零星星的几块，和正文一样大也不译
  const labels = new Set<Block>()
  blocks.forEach((c, n) => {
    if (!/^(fig|\u56fe|\u5716)/i.test(c.lines[0].text) || !LABELLED.test(c.lines[0].text)) return
    for (let k = n - 1; k >= 0; k--) {
      const b = blocks[k]
      const [l] = b.lines
      if (l.page !== c.lines[0].page || (l.column !== c.lines[0].column && c.lines[0].column) || l.bold || l.size > 1.07 * body || b.lines.length > 3) break
      if (b.lines.some((o) => o.words > 5 || STOP.test(o.text))) break
      labels.add(b)
    }
  })

  const out: Passage[] = []
  const [captions, notes]: [Block[], Block[]] = [[], []]
  /** 小一号的字，可能是图表的注。 */
  const loose = new Set<Line>()
  /** 隔成几格的是表格的一行，再小的是图里的字。 */
  const write = ({ lines }: Block, code = false) => {
    for (const l of lines) if (l.gaps < 2 && l.size > 0.72 * body) (l.size > 0.95 * body && !code ? flow : loose).add(l)
  }
  let listed = false
  /** 正文最近的一段，可能在下一栏接着写。 */
  let open: { passage: Passage; lines: Line[]; right: number } | null = null
  /** 中间隔着图表。 */
  let floated = false
  for (const [n, b] of blocks.entries()) {
    const [head] = b.lines
    const tail = b.lines.at(-1)!
    const text = b.lines.map((l) => l.text).join(' ')
    const words = b.lines.reduce((k, l) => k + l.words, 0)
    const { size } = head
    const large = size > 1.07 * body
    // 几行的中点在一处、起点不在一处，也是居中
    const middle = (l: Line) => (l.x0 + l.x1) / 2
    /** 每行两边空得一样多，左边至少空出几个字宽。 */
    const amid = (least: number) => b.lines.every((l) => Math.abs(l.x0 - b.left - (b.right - l.x1)) < (l.x1 - l.x0 > 0.6 * (b.right - b.left) ? 0.5 : 1.2) * size && l.x0 > b.left + least * size)
    // “1. 标题”像列表的一条；空出的比列表的缩进多，才是居中
    const centered = MARKER.test(head.text) ? b.lines.length === 1 && /^\d+\.\s+\p{Lu}/u.test(text) && amid(4) : (
      (b.lines.length > 1 && b.lines.every((l) => Math.abs(middle(l) - middle(head)) < 0.4 * size) && b.lines.some((l) => Math.abs(l.x0 - head.x0) > 0.6 * size)) ||
      // 快占满一栏的图注
      (b.lines.length === 1 && LABELLED.test(head.text) && head.x0 > b.left + 0.4 * size && Math.abs(head.x0 - b.left - (b.right - head.x1)) < 0.3 * size) ||
      amid(1.2)
    )
    const short = b.lines.length === 1 && words < 14 && !STOP.test(text) && head.x1 < b.right - 3 * size
    const numbered = short && NUMBERED.test(text) && (centered || /^(\d+(\.\d+)*\.?|[A-Z]\.|[IVX]+\.)\s+\p{Lu}/u.test(text)) && !b.after
    const heading = (b.lines.length < 4 && words < 30 && (large || head.bold) && !(tail.text.endsWith('.') && !NUMBERED.test(head.text))) || numbered || (short && REFERENCES.test(text))
    if (heading && letters(text) && (size > 0.95 * body || head.bold)) listed = REFERENCES.test(text)
    const caption = CAPTION.test(head.text) || (LABELLED.test(head.text) && (centered || size < 0.95 * body || (/^algo/i.test(text) && !STOP.test(text) && !!blocks[n + 1]?.after)))
    if (caption) captions.push(b)
    if (listed && !(heading && REFERENCES.test(text))) {
      if (!caption && flush(head, b.left, b.right)) for (const l of b.lines) flow.add(l)
      continue
    }
    const code = b.lines.every((l) => l.mono || apart(l.text))
    if (authors.has(b) || code) write(b, code)
    if (authors.has(b) || labels.has(b) || code) continue
    const note = size < 0.95 * body && tail.base > 0.6 * sizes[head.page][1]
    // 图里零星的字
    if (!heading && !caption && (words < 1 || (words < 8 && size < 0.95 * body && !(note && flush(head, b.left, b.right))) || (words < 3 && !(Math.abs(size - body) < 0.3 && flush(head, b.left, b.right))))) continue
    if (heading && words < 0.5) continue
    const kind: Passage['kind'] = caption ? 'caption' : heading ? 'heading' : note ? 'note' : 'text'
    // 图里也有和正文一样大的几个词，不靠边也不居中
    if (!caption && (words > 4 || centered || MARKER.test(head.text) || flush(head, b.left, b.right))) write(b)

    const [w, h] = sizes[head.page]
    const part: Part = {
      page: head.page + 1, column: head.column, left: b.left / w, right: Math.max(b.right, ...b.lines.map((l) => l.x1)) / w,
      lines: b.lines.map((l) => ({ x0: l.x0 / w, x1: l.x1 / w, y0: (l.base - 0.76 * l.size) / h, y1: (l.base + 0.24 * l.size + deepOf(l)) / h }))
    }
    const plain = kind === 'text' && Math.abs(size - body) < 0.3
    // 换了一栏或一页，上一段还没有写完
    if (open && plain && (!b.after || (floated && /^\p{Ll}/u.test(text) && open.lines.at(-1)!.x1 > open.right - 2.5 * size)) && (head.page !== open.lines.at(-1)!.page || head.column !== open.lines.at(-1)!.column)) {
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
    if (kind === 'caption') floated = true
    if (kind === 'note') notes.push(b)
    if (plain) (open = { passage, lines: [...b.lines], right: b.right }), (floated = false)
    // 标题之后不会再接着上一段；正文后面还跟着公式的，也到此为止
    else if (kind === 'heading') open = null
    if (plain && blocks[n + 1]?.after && blocks[n + 1].lines[0].page === head.page) open = null
  }
  // 只有一行的条目看不准缩进多少，跟着同一列里折了行的
  const text = (p: Passage) => p.parts[0].lines[0].x0 * sizes[p.parts[0].page - 1][0] + p.hang
  const items = out.filter((p) => p.hang)
  for (const p of items) {
    if (p.parts[0].lines.length > 1) continue
    const like = items.find((q) => q.parts[0].lines.length > 1 && q.parts[0].page === p.parts[0].page && Math.abs(text(q) - text(p)) < 0.9 * p.size)
    if (like) p.hang += text(like) - text(p)
  }
  // 脚注和上面隔开，下面不再有正文；没有编号的，正文越过了它，或者前一页的脚注没有写完
  const over = ({ page, column }: Line) => out.some((p) => p.kind === 'text' && p.parts.slice(0, -1).some((q) => q.page === page + 1 && q.column === column))
  const feet: Line[] = []
  /** 前一页最后的脚注没有写完。 */
  const goes = ({ page, size, above }: Line) => {
    const last = lines[page - 1]?.at(-1)
    return !!above && !!last && Math.abs(last.size - size) < 0.3 && !STOP.test(last.text) && feet.some((f) => f.page === last.page && f.column === last.column && f.base <= last.base)
  }
  const under = notes.filter(({ lines: [head] }) => {
    const { above } = head
    if (above && !(noted(head) ? head.base - 0.76 * head.size - footOf(above) > 0.35 * body : spare(above, head) > 0.6 * body)) return
    if (lines[head.page].some((l) => flow.has(l) && l.column === head.column && l.base > head.base)) return
    return (noted(head) || over(head) || goes(head)) && feet.push(head)
  })
  return { passages: out, asides: asidesOf(lines, sizes, captions, under, flow, loose, spare, body, top), edges }
}

/** 各处图表和脚注占着哪几行。图表到哪里为止拿不准的不算：宁可多留几行，也不漏掉正文。 */
function asidesOf(lines: Line[][], sizes: [number, number][], captions: Block[], notes: Block[], flow: Set<Line>, loose: Set<Line>, spare: (p: Line, l: Line) => number, body: number, top: number): Aside[] {
  /** 图表和正文至少隔开这么多，比段与段之间宽。 */
  const clear = 0.75 * body
  const order = lines.flat()
  const columns = lines.map(sidesOf)
  const span = (l: Line) => columns[l.page].get(l.column)!
  const wideOf = ([left, right]: [number, number]) => right - left
  /** 离一栏的左边多远。 */
  const inset = (l: Line) => l.x0 - span(l)[0]
  const hull = (ls: Line[]): Box => ls.map((l) => ({ x0: l.x0, y0: topOf(l), x1: l.x1, y1: footOf(l) })).reduce(union)
  const runs: { own: Line[]; within: Box; sure: boolean }[] = []

  const feet = new Set<Line>()
  for (const { lines: note, left, right } of notes) {
    const [head] = note
    // 没认出两栏时，旁边那一栏的不是它的
    const own = lines[head.page].filter((l) => l.column === head.column && l.base > head.base - 1 && lap(l, hull(note)) && !captions.some((b) => b.lines.includes(l)))
    for (const l of own) feet.add(l)
    runs.push({ own, within: { x0: left, y0: topOf(head), x1: right, y1: sizes[head.page][1] }, sure: true })
  }

  /** 各条图注。第一行加粗的、两条并排的没有认成一段，下面照样接着写的几行也是。 */
  const legends = captions.map((b) => {
    const own = [...b.lines]
    for (const l of lines[own[0].page].filter((l) => l.column === own[0].column && l.base > own.at(-1)!.base).sort((p, q) => p.base - q.base)) {
      const [end, { x0, x1 }, em] = [own.at(-1)!, hull(own), l.size]
      if (!lap(l, { x0, x1 })) continue
      if (Math.abs(em - end.size) > 0.06 * em || l.x0 < x0 - 0.3 * em || l.x0 > x0 + 2 * em || l.x1 > x1 + 2 * em || spare(end, l) > 0.3 * em || (STOP.test(end.text) && end.x1 < x1 - 2 * em)) break
      own.push(l)
    }
    return own
  })
  const heads = new Set(legends.flat())
  const text = (l: Line) => flow.has(l) && !heads.has(l)
  const written = (l: Line) => text(l) || (loose.has(l) && !heads.has(l))
  /** 顶着一栏的左边写的正文。 */
  const running = (l: Line) => text(l) && !l.skip && inset(l) < 0.5 * l.size
  /** 像正文那样靠边或者居中。 */
  const centered = (l: Line) => Math.abs(inset(l) - span(l)[1] + l.x1) < l.size
  const set = (l: Line) => inset(l) < 3.6 * l.size || centered(l)

  /** 从图表往外数，隔开的几块。 */
  const groups = (ls: Line[], apart = spare) => {
    const out: Line[][] = []
    ls.forEach((l, i) => (i && apart(ls[i - 1], l) <= clear ? out.at(-1)!.push(l) : out.push([l])))
    return out
  }
  /** 可能是没认出来的公式：至多夹着一行别的字，其余的除了编号连成一块。表格和图里零散的符号不是这样。 */
  const equation = (ls: Line[]) => {
    const own = ls.filter((l) => !l.words || displayed(l, span(l)[0]))
    const parts: string[] = []
    let end = -Infinity
    for (const b of own.flatMap((l) => l.bits).sort((p, q) => p.px - q.px)) {
      if (b.px > end + 4 * body) parts.push('')
      parts.push(parts.pop() + b.str.trim())
      end = Math.max(end, b.px + b.pw)
    }
    // 纯数字的算式常用正文字体；单个小数要居中才算。
    const numeric = (l: Line) => l.size > 0.88 * body && !l.words && (/\d\s*[=<>≤≥≈+−×÷]\s*\d/.test(l.text) || (centered(l) && /^\s*\d+\s*\.\s*\d+\s*$/.test(l.text)))
    return own.length > ls.length - 2 && own.some((l) => formal(l, span(l)[0], body) || numeric(l)) && parts.filter((t) => !/^(\(\S{1,8}\))+$/.test(t)).length < 2
  }

  legends.forEach((own, n) => {
    const [{ page, column }, tail, wide, { left, right }] = [own[0], own.at(-1)!, hull(own), captions[n]]
    const here = lines[page].filter((l) => (l.column === column || !l.column || !column) && !feet.has(l) && !own.includes(l))
    const push = (own: Line[], y0: number, y1: number, sure = true) => runs.push({ own, within: { x0: left, y0, x1: right, y1 }, sure })

    // 前一栏的一句没有写完，在图表下面接着写：中间的都是图表。这一页的栏比前一栏宽得多，是没有认出两栏，不能算
    const from = order.findIndex((l) => l.page === page && (l.column === column || !column))
    const at = order.findIndex((l, i) => i >= from && running(l))
    const [last, next] = [order.slice(0, from).findLast(text), order[at]]
    if (last && running(last) && !STOP.test(last.text) && last.x1 > span(last)[1] - 2.5 * last.size && at > order.indexOf(tail) && /^\p{Ll}/u.test(next.text) && [...columns[page].values()].some((e) => wideOf(e) < 1.2 * wideOf(span(last)))) {
      const all = order.slice(from, at).filter((l) => own.includes(l) || here.includes(l))
      const along = (l: Line) => l.page === next.page && l.column === next.column
      // 离图表的字都远的，是正文的公式或条目
      const far = (l: Line) => text(l) && all.every((o) => text(o) || spare(o, l) > clear || spare(l, o) > clear)
      const ends = groups(all)
      if (![ends[0], ends.at(-1)!].some(equation) && !all.some((l) => far(l) || (along(l) && spare(l, next) < 0.35 * body)) && (topOf(all[0]) - top > 4 * body || !all.every((l) => heads.has(l) || written(l)))) return push(all, 0, along(own[0]) ? topOf(next) : sizes[page][1])
    }

    /** 正文只有几行时，一栏的边在哪里也量不准。 */
    const known = here.filter(running).length > 4
    // 正文排在图的旁边时，图只有图注那么宽
    const beside = here.some((l) => written(l) && !lap(l, wide) && footOf(l) > wide.y0 && topOf(l) < wide.y1)
    const side = (way: 1 | -1, other?: { stop?: Line; drawn: boolean }) => {
      const took: Line[] = []
      const end = () => took.at(-1) ?? (way > 0 ? tail : own[0])
      const apart = (p: Line, l: Line) => (way > 0 ? spare(p, l) : spare(l, p))
      const gap = (l: Line) => apart(end(), l)
      const goes = (l: Line) => {
        // 图在上面的，下面隔开的不是它的
        if (!written(l)) return !heads.has(l) && (l.column || !column) && !(other?.drawn && !heads.has(other.stop!) && gap(l) > clear)
        // 紧挨着表格、不比它宽的小字是它的注，隔成几格的式子是它的一行
        return took.length && gap(l) < clear && (loose.has(l) || l.gaps > 2) && l.x0 > hull(took).x0 - 2 * l.size && l.x1 < hull(took).x1 + 2 * l.size
      }
      const stop = here.filter((l) => l.base > tail.base === way > 0 && (beside ? lap(l, wide) : !heads.has(l) || footOf(l) <= wide.y0 || topOf(l) >= wide.y1))
        .sort((p, q) => (p.base - q.base) * way).find((l) => !(goes(l) && took.push(l)))
      const room = stop ? gap(stop) : way > 0 ? 0 : topOf(end()) - top + body
      /** 图在这一边：有它的字，或者空着一大块。 */
      const drawn = took.length > 0 || room > 5 * body
      /** 可能是正文的标题、条目或者很短的一段：字不比正文小多少，写着词。 */
      const maybe = (l: Line) => l.size >= 0.72 * body && l.gaps < 2 && (known ? l.words >= 1 && set(l) : l.words >= 1 || l.skip)
      /** 最外面的一块，和图表隔开的。 */
      const outer = groups([way > 0 ? tail : own[0], ...took], apart).slice(1).at(-1)
      // 再过去又没有放图的地方；或者认不出两栏，它又不在图注的上下：分不清是谁的
      const loner = (!known && took.some((l) => maybe(l) && !lap(l, wide))) || (room < 5 * body && !!outer && (outer.every(maybe) || equation(outer)))
      const sure = !loner && (!stop || heads.has(stop) || (beside && (stop.x0 < wide.x0 - stop.size || stop.x1 > wide.x1 + stop.size)) || (drawn
        // 图里也有整句的话，不像正文那样靠边或者居中
        ? room > clear && (loose.has(stop) ? inset(stop) < 0.5 * stop.size : stop.skip || set(stop))
        // 紧挨着图注的，字的大小不同才分得开
        : room > clear || (flow.has(stop) && Math.abs(stop.size - end().size) > 0.06 * end().size)))
      return { took, stop, drawn, sure }
    }
    const up = side(-1)
    const down = side(1, up)
    push([...own, ...up.took, ...down.took], up.stop ? footOf(up.stop) : 0, down.stop ? topOf(down.stop) : sizes[page][1], up.sure && down.sure && (up.drawn || down.drawn))
  })
  // 两条图注之间的字分不清是谁的，有一条拿不准就都留着
  for (let r; (r = runs.find((r) => r.sure && runs.some((q) => !q.sure && q.own.some((l) => r!.own.includes(l)))));) r.sure = false
  return runs.filter((r) => r.sure).map(({ own, within }) => {
    const [w, h] = sizes[own[0].page]
    const part = ({ x0, y0, x1, y1 }: Box) => ({ x0: x0 / w, y0: y0 / h, x1: x1 / w, y1: y1 / h })
    return { page: own[0].page + 1, lines: own.map((l) => part(hull([l]))), within: part(within) }
  })
}

const union = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) })

/** 页面上的一处；turned 是竖着印的字。 */
export interface Point {
  page: number
  x: number
  y: number
  turned?: boolean
}
const inside = ({ x, y }: Point, b: Box, by = 0) => x > b.x0 - by && x < b.x1 + by && y > b.y0 - by && y < b.y1 + by
const homeOf = (asides: Aside[], at: Point) => asides.find((a) => a.page === at.page && (at.turned ? inside(at, a.within) : a.lines.some((l) => inside(at, l, 0.002))))

/** 从一处选到另一处，中间的哪些要绕开：插在正文里的图表和脚注，页边上竖着印的字。两头所在的那一块留着，有一头在转过来的表格里，竖着的也留着。 */
export function strays(asides: Aside[], ends: Point[]): (at: Point) => boolean {
  const kept = new Set(ends.map((e) => homeOf(asides, e)))
  const upended = ends.some((e) => e.turned && !homeOf(asides, e))
  return (at) => {
    const home = homeOf(asides, at)
    return home ? !kept.has(home) : !!at.turned && !upended
  }
}

export const passagesOf = (...of: Parameters<typeof layoutOf>): Passage[] => layoutOf(...of).passages
