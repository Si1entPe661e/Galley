import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { type Marked, type Match, align, counterpart, everywhere, lcs, normalize, once, plainTex, weight, words } from '../shared/text'
import type { Rect } from '../shared/types'
import { type Box, both, divided, joined, numbered, owned } from './boxes'
import { pdfjsLib } from './pdfjs'
import { type Glyph, type Sign, type Spelt, chain, fit, glyphs, hangs, large, signs, spelt } from './printed'
import { TextLayerBuilder } from 'pdfjs-dist/web/pdf_viewer.mjs'
import { type Advance, type Page, type Sheet, type Start, centre, itemOf, pivot, sideways, sliceOf, viewport, written } from './turned'

export { TextLayerBuilder }

export interface Item {
  str: string
  x: number
  y: number
  w: number
  h: number
  em: number
  advance?: Advance
  /** 字体在这份 PDF 里的代号。 */
  font?: string
}

interface PageText {
  text: string
  /** 每个字符对应的 item 下标与其在 item 中的位置，-1 表示补入的空格。 */
  item: number[]
  at: number[]
  items: Item[]
  /** 横排的字。版面只由它们看出来：印章、水印和竖着的标签伸得再远，也不是正文的边缘和行。 */
  level: Item[]
  /** 整页转过，或者放大过。 */
  askew?: boolean
}

/** 页面上印着的一个字；page 从 0 起，at 是在页面文字里的位置。 */
type Print = Glyph & { page: number; at: number; turned?: boolean }

/** 页（从 0 起）与页面文字中的字符下标。 */
export interface Spot {
  page: number
  c: number
}

export interface Region {
  page: number
  lines: Line[]
}
interface Line {
  turned?: boolean
  x0: number
  y0: number
  x1: number
  y1: number
  /** 伸到这一行外面的上下标、分子分母。 */
  odd?: Line[]
}

const ruler = document.createElement('canvas').getContext('2d')!
ruler.font = '20px Times'

/** 一段源码在别处怎么说的：at 是源码位置得出的印着它的地方，before 和 after 是源码里紧挨在前后的文字。 */
export interface Hint {
  at?: Rect[]
  before?: string
  after?: string
}

/** 大约在哪几个词；ids 是源码位置说的那几行里认出来的词，中间可能隔着图表、换了页。 */
interface Span {
  start: number
  end: number
  ids?: number[]
}

/** 估计页码时用几个词的词串。 */
const RUN = 4
/** 找是哪一处时，前后各看几个词；像到什么程度，不必再去别处找。 */
const BESIDE = 8
const SURE = 0.75
/** 对起来的时候，前后各看几个词。 */
const CONTEXT = 40
/** 逐字对的时候，前后各看几个字。 */
const REST = 400

const MARKS = /[。，、；：！？“”‘’（）《》「」]/g
const HAN = /\p{Script=Han}/u

/** 前 n 个字符占整段宽度的比例；em 为整段宽度与字号之比。 */
export function portion({ str, em }: Pick<Item, 'str' | 'em'>, n: number): number {
  if (n <= 0) return 0
  if (n >= str.length) return 1
  const wide = (s: string) => ruler.measureText(s).width / 20
  const full = wide(str)
  if (!full) return n / str.length
  // 中文排版压缩的是标点，汉字宽度不变
  const marks = (s: string) => s.match(MARKS)?.length ?? 0
  const all = marks(str)
  const squeeze = all && HAN.test(str) ? Math.min(0.5, Math.max(0, (full - em) / all)) : 0
  return (wide(str.slice(0, n)) - squeeze * marks(str.slice(0, n))) / (full - squeeze * all)
}

/** 边界在整段宽度的 x 处，落在第几个字前面。snapped 是 snap 移到了两个词之间的：字宽是估的，先找最近的空格。 */
export function cutAt(run: Pick<Item, 'str' | 'em'>, x: number, snapped = true): number {
  const all = [...(snapped ? run.str.matchAll(/\s+/g) : [])].map((m) => ({ n: m.index + m[0].length, at: (portion(run, m.index) + portion(run, m.index + m[0].length)) / 2 }))
  const near = all.reduce((p, q) => (Math.abs(q.at - x) < Math.abs(p.at - x) ? q : p), { n: -1, at: x < 0.5 ? 0 : 1 })
  if (near.n >= 0 && Math.abs(near.at - x) * run.em < 0.9) return near.n
  let [lo, hi] = [0, run.str.length]
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (portion(run, mid) + portion(run, mid + 1) > 2 * x) hi = mid
    else lo = mid + 1
  }
  return lo
}

/** 行末断开的词接起来。连字符是断词时加的才去掉：连起来的词别处有就是断词；带连字符的写法别处有，或者两半都是词，就是它自己的。 */
function unbroken<T extends Omit<PageText, 'level'>>(pages: T[]): T[] {
  const [broken, plain, whole] = [/(\p{L}+)-\n(?=(\p{L}+))/gu, new Set<string>(), new Set<string>()]
  for (const { text } of pages) {
    const rest = text.replace(/\p{L}+-\n\p{L}+/gu, ' ')
    for (const w of words(rest)) plain.add(w.t)
    for (const m of rest.matchAll(/\p{L}+-\p{L}+/gu)) whole.add(m[0].toLowerCase())
  }
  for (const p of pages) {
    for (const m of [...p.text.matchAll(broken)].reverse()) {
      const c = m.index + m[1].length
      const [a, b] = [p.items[p.item[c]], p.items[p.item[c + 2]]]
      // 下面是脚注，接着的在另一栏、另一页
      const [p1, p2] = [a, b].map((it) => it.advance?.size ?? it.h)
      if (Math.min(p1, p2) < 0.9 * Math.max(p1, p2)) continue
      const [x, y] = [m[1], m[2]].map((w) => w.toLowerCase())
      const keep = !plain.has(x + y) && (whole.has(`${x}-${y}`) || (x.length > 2 && y.length > 2 && plain.has(x) && plain.has(y)))
      const [from, to] = [keep ? c + 1 : c, c + 2]
      p.text = p.text.slice(0, from) + p.text.slice(to)
      p.item.splice(from, to - from)
      p.at.splice(from, to - from)
    }
  }
  return pages
}

/** 挂在基线下面的符号，顶上高出基线多少；宽帽子不挂。 */
const HUNG = 0.04

/** 高低差不到一行：同一行公式里的分子、分母和上下限。 */
const abreast = (own: Line, l: Line, most = 0.9) => Math.abs(l.y0 + l.y1 - own.y0 - own.y1) / 2 < most * (own.y1 - own.y0)
const parts = (l: Line) => [l, ...(l.odd ?? [])]
/** 大运算符的上下限离它那一行的中线最远几个字高。 */
const LIMIT = 2.2

/** 第 c 个字是一句话的末尾；Fig.、et al. 后面的点不算。 */
const ends = (text: string, c: number) =>
  /[。！？]/.test(text[c]) || (/[.!?]/.test(text[c]) && /^[)\]”’"']*(?:\s+[\p{Lu}(“]|\s*\n\s*[^\p{Ll}\s]|\s*$)/u.test(text.slice(c + 1, c + 8)) && !/(?:(?:^|[\s(])\p{Lu}\p{L}{0,4}|\b(?:al|e\.g|i\.e))$/u.test(text.slice(Math.max(0, c - 8), c)))

/** 一份 PDF 的文字索引：词序列以及词到页面位置的映射。 */
export class TextIndex {
  readonly pages: PageText[]
  readonly words: string[] = []
  private page: number[] = []
  private from: number[] = []
  private to: number[] = []
  private first: number[] = []
  /** 每个词头一个字的中间，找位置时要反复问；转过的字还有最后一个字的。 */
  private mid: [number, number][][] = []

  constructor(pages: Omit<PageText, 'level'>[]) {
    this.pages = unbroken(pages).map((p) => ({ ...p, level: p.items.filter((it) => !it.advance) }))
    pages.forEach((p, i) => {
      this.first.push(this.words.length)
      for (const w of words(p.text)) {
        this.words.push(w.t)
        this.page.push(i)
        this.from.push(w.s)
        this.to.push(w.e)
      }
    })
    this.first.push(this.words.length)
  }

  /** 同一行里隔着一大段空白的那一截从哪里开始；左边没有别的字时是 0。 */
  beside(page: number, l: Line): number {
    let at = l.x0
    const row = this.pages[page - 1].level.filter((it) => it.str.trim() && it.x < l.x0 && Math.min(it.y + it.h, l.y1) - Math.max(it.y, l.y0) > 0.5 * Math.min(it.h, l.y1 - l.y0)).sort((a, b) => b.x - a.x)
    for (const it of row) {
      if (it.x + it.w < at - 0.04) return at
      at = Math.min(at, it.x)
    }
    return 0
  }

  /** 正文的左右边界，页从 1 起；零星靠外的文字不算。 */
  sides(page: number): [number, number] | null {
    const items = (this.pages[page - 1]?.level ?? []).filter((it) => it.str.trim())
    if (!items.length) return null
    const edge = (at: number[], side: 1 | -1) => {
      const count = new Map<number, number>()
      for (const x of at) count.set(Math.round(x * 100), (count.get(Math.round(x * 100)) ?? 0) + 1)
      const all = [...count].sort((a, b) => (a[0] - b[0]) * side)
      return (all.find(([, n]) => n > 2) ?? all[0])[0] / 100
    }
    return [edge(items.map((it) => it.x), 1), edge(items.map((it) => it.x + it.w), -1)]
  }

  static async build(doc: PDFDocumentProxy, sizes: [number, number][]): Promise<TextIndex> {
    const pages = await Promise.all(
      sizes.map(async ([pw, ph], i) => {
        const page = await doc.getPage(i + 1)
        const matrix = viewport(page)
        const { items, styles } = await page.getTextContent()
        const out: Omit<PageText, 'level'> = { text: '', item: [], at: [], items: [], askew: !!page.rotate || page.userUnit > 1 }
        const all = (items as any[]).filter((it) => it.str !== undefined).map((it) => ({ own: itemOf(matrix, [pw, ph], it, hangs(styles?.[it.fontName]) && !/[ˆ˜\u0302\u0303]/.test(it.str) ? HUNG : 0.76), eol: it.hasEOL }))
        const upright = all.map((it) => it.own).filter((it) => !it.advance)
        // 根号也挂在基线下面：基线比被开方的高出大半个字
        const inked = upright.filter((it) => it.str.trim())
        for (const [k, it] of inked.entries()) {
          const low = (inked[k + 1]?.y ?? 0) - it.y
          if (it.str.trim() === '√' && low > 0.4 * it.h && low < 1.2 * it.h) it.y += (0.76 - HUNG) * it.h
        }
        const margin = numbered(upright)
        const push = (c: string, item: number, at: number) => {
          out.text += c
          for (let k = 0; k < c.length; k++) {
            out.item.push(item)
            out.at.push(at)
          }
        }
        for (const { own, eol } of all) {
          if (margin.has(own)) continue
          if (own.str) {
            // 上下隔开一整行的不是同一行，没有换行标记也断开。行末断词后紧跟小字脚注的，按小字的行高算
            const last = out.items.at(-1)
            if (last && /\S$/.test(out.text) && (!!own.advance !== !!last.advance || Math.max(own.y - last.y - last.h, last.y - own.y - own.h) > (last.str.endsWith('-') ? own.h : Math.max(last.h, own.h)))) push('\n', -1, 0)
            for (let k = 0; k < own.str.length; k++) push(own.str[k], out.items.length, k)
            out.items.push(own)
          }
          if (eol) push('\n', -1, 0)
        }
        return out
      })
    )
    return new TextIndex(pages)
  }

  /** 第 i 个词所在的页、纵向位置与字号。 */
  spot(i: number): { page: number; y: number; h: number } {
    const p = this.pages[this.page[i]]
    const { y = 0, h = 0 } = p.items[p.item[this.from[i]]] ?? {}
    return { page: this.page[i], y, h }
  }

  get plain(): string {
    return this.pages.map((p) => p.text.replace(/\n(?=[^\n])/g, ' ')).join('\n\n')
  }

  /** 在全文中定位一段文字；near 为页码提示。 */
  find(needle: string[], near?: number, least = 0.5): Region[] | null {
    const hit = this.span(needle, near, least)
    return hit && this.quoted(hit, needle)
  }

  /** 一串词印在哪里，连同两头的引号、括号和标点。 */
  private quoted(hit: Span, needle: string[]): Region[] | null {
    const list = needle.flatMap((t, at) => [...t].map((c, k): Sign => ({ c, at, miss: 0.6, loose: false, apart: !k })))
    return this.printed(list, spelt(list), hit, () => 1, true)
  }

  private marked: Marked | null = null
  private get marks(): Marked {
    return (this.marked ??= { words: this.words, once: once(this.words) })
  }

  /** 另一份 PDF 里 at 处的这段文字在这里的哪里：文中有好几处一样的，取旁边的文字也一样的那处。 */
  same(needle: string[], other: TextIndex, at: Region[], least = 0.5): Region[] | null {
    if (!needle.length) return null
    const [w, n] = [other.words, needle.length]
    const on = other.under(at)
    // 只选了半个词的，照整个词去找，再截出选中的那一半
    const [head, tail] = [needle[0], needle[n - 1]]
    const part = on.find(({ i }) => (n > 1 ? w[i].endsWith(head) && w[i + n - 1]?.startsWith(tail) : w[i].includes(head)))?.i
    if (part !== undefined && (w[part] !== head || w[part + n - 1] !== tail)) {
      const hit = counterpart(w.slice(part, part + n), part, other.marks, this.marks)
      if (hit) {
        const [p, q] = [this.words[hit.start].indexOf(head), this.words[hit.end - 1].indexOf(tail)]
        return this.strip(p < 0 ? this.edge(hit.start) : this.cut(hit.start, p), q < 0 ? this.edge(hit.end - 1, true) : this.cut(hit.end - 1, q + tail.length))
      }
    }
    const most = other.most(at)
    const i = most.find((i) => w[i] === head) ?? most[0]
    const hit = i === undefined ? null : counterpart(needle, i, other.marks, this.marks)
    return hit ? this.quoted(hit, needle) : this.find(needle, at[0]?.page, least)
  }

  /** 盖住一半以上的词。 */
  most(at: Region[]): number[] {
    return this.under(at).filter((o) => o.share > 0.5).map((o) => o.i)
  }

  /** 第 i 个词的前 n 个字之后的位置；连在一起印的 fi 算两个。 */
  private cut(i: number, n: number): Spot {
    const { page, c } = this.edge(i)
    let at = c
    while (at < this.to[i] && normalize(this.pages[page].text.slice(c, at + 1)).length <= n) at++
    return { page, c: at }
  }

  /** 选中的地方盖住了哪些词，各盖住多少。 */
  private under(at: Region[]): { i: number; share: number }[] {
    return at.flatMap(({ page, lines }) => {
      const cover = (w: Line) => Math.max(0, ...lines.filter((l) => l.y0 <= (w.y0 + w.y1) / 2 && l.y1 >= (w.y0 + w.y1) / 2).map((l) => Math.min(l.x1, w.x1) - Math.max(l.x0, w.x0)))
      const out: { i: number; share: number }[] = []
      for (let i = this.first[page - 1] ?? 0; i < (this.first[page] ?? 0); i++) {
        const own = this.strip(this.edge(i), this.edge(i, true)).flatMap((r) => r.lines)
        const share = own.reduce((n, w) => n + cover(w), 0) / own.reduce((n, w) => n + w.x1 - w.x0, 0)
        if (share > 0.1) out.push({ i, share })
      }
      return out
    })
  }

  /** 与 needle 最相近的一段，返回词下标 [start, end)。一样的有好几处时，取源码位置所在的、前后的文字也对得上的那处。 */
  span(needle: string[], near?: number, least = 0.5, hint?: Hint): Span | null {
    if (!needle.length) return null
    if (hint) return this.nearest(needle, near, least, hint)
    let hit = null
    if (near) {
      const a = this.first[Math.max(0, near - 2)] ?? 0
      const b = this.first[Math.min(this.pages.length, near + 1)] ?? this.words.length
      hit = align(needle, this.words, a, b)
    }
    if (!hit || hit.ratio < 0.7) {
      const all = align(needle, this.words)
      if (all && (!hit || all.ratio > hit.ratio + 0.05)) hit = all
    }
    return hit && hit.ratio >= least ? hit : null
  }

  private nearest(needle: string[], near: number | undefined, least: number, { at = [], before = '', after = '' }: Hint): Span | null {
    type Spotted = Match & Span
    const [head, tail] = [words(plainTex(before)).slice(-BESIDE), words(plainTex(after)).slice(0, BESIDE)].map((l) => l.map((w) => w.t))
    const beside = (own: string[], from: number, to: number) => (own.length ? (align(own, this.words, Math.max(0, from), Math.min(this.words.length, to))?.ratio ?? 0) : 0)
    /** 离源码位置说的地方隔着几页。 */
    const away = ({ start, end, ids }: Spotted) => {
      if (ids) return 0
      if (!at.length) return near ? Math.max(0, Math.abs(this.page[start] + 1 - near) - 1) : 0
      const [a, b] = [start, end - 1].map((i) => { const { page, y } = this.spot(i); return page + 1 + y })
      return Math.min(...at.map((r) => Math.max(0, r.page + r.y - b, a - r.page - r.y - r.h)))
    }
    /** 前后的文字对得上多少。 */
    const around = (m: Spotted) => 0.15 * beside(head, m.start - BESIDE - 2, m.start) + 0.15 * beside(tail, m.end, m.end + BESIDE + 2)
    // 中间夹着别的字的，不如连着的
    const loose = (m: Spotted) => Math.min(0.3, (0.4 * Math.max(0, (m.ids?.length ?? m.end - m.start) - needle.length)) / needle.length)
    const fit = (m: Spotted) => m.ratio + around(m) - loose(m) - 0.05 * Math.min(4, away(m))
    const top = (all: Spotted[]) => all.map((m) => ({ m, n: fit(m) })).reduce<{ m: Spotted; n: number } | null>((a, b) => (a && a.n >= b.n ? a : b), null)
    // 源码位置说的那几行，中间可能隔着图表、换了页
    const own = this.held(at)
    const here = top(everywhere(needle, own.map((i) => this.words[i]), least).map((m) => ({ ratio: m.ratio, start: own[m.start], end: own[m.end - 1] + 1, ids: own.slice(m.start, m.end) })))
    let hit = here?.m
    // 打开的 PDF 可能差着几行，那几行里碰巧有一样的话，前后的文字却对不上：全文里再看一遍。差得远又不全像的、只有几个字母碰巧一样的，不是它；全文只有那里写着的几个词串除外
    const spoken = needle.length > BESIDE || needle.some((w) => /\p{L}{3}/u.test(w))
    const lone = this.lone(needle)
    const likely = (m: Spotted) => away(m) < 1 || (m.ratio >= SURE && (spoken || around(m) > 0.1)) || lone.filter((i) => i >= m.start && i < m.end).length > 1
    if (!here || here.m.ratio < SURE || here.n < here.m.ratio + 0.12) {
      const rough = align(needle, this.words)?.ratio ?? 0
      const there = rough < least ? null : top(everywhere(needle, this.words, Math.max(least, rough - 0.15)).filter((m) => !at.length || likely(m)))
      if (there && there.n > (here?.n ?? 0) + 0.05) hit = there.m
    }
    if (!hit?.ids) return hit ?? null
    // 行末的词有时记在下一行名下，两头再往外看一点
    const [first, last] = [hit.start, hit.end]
    const all = align(needle, this.words, Math.max(0, first - needle.length), Math.min(this.words.length, last + needle.length))
    return all && all.ratio > hit.ratio - 0.02 && all.start < last && all.end > first && all.end - all.start < 1.5 * needle.length + 12 ? { ...all, ids: hit.ids } : hit
  }

  /** 落在这几块地方里的词。 */
  held(at: Rect[]): number[] {
    return [...new Set(at.flatMap(({ page, x, y, w, h }) => (this.pages[page - 1] ? this.inside({ page, lines: [{ x0: x - 0.002, x1: x + w + 0.002, y0: y - 0.002, y1: y + h + 0.002 }] }) : [])))].sort((a, b) => a - b)
  }

  /** 一页上的全部词，页从 1 起。 */
  wordsOn(page: number): string[] {
    return this.words.slice(this.first[page - 1], this.first[page])
  }

  /** 第 i 个词首字或末字之后在页面文字中的位置。 */
  edge(i: number, end = false): Spot {
    return { page: this.page[i], c: (end ? this.to : this.from)[i] }
  }

  /** 落在区域里的词。 */
  inside({ page, lines }: Region): number[] {
    const p = this.pages[page - 1]
    const out: number[] = []
    for (let i = this.first[page - 1]; i < this.first[page]; i++) {
      const c = this.from[i]
      const it = p.items[p.item[c]]
      if (!it) continue
      // 转过的字横跨好几行，两头都在里面才算
      const mid = (this.mid[i] ??= (it.advance ? [c, this.to[i] - 1] : [c]).map((c) => centre(p.items[p.item[c]], portion(p.items[p.item[c]], p.at[c] + 0.5))))
      if (lines.flatMap(parts).some((l) => mid.every(([x, y]) => x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1))) out.push(i)
    }
    return out
  }

  /** 一行的这一头外面，紧接着的字有多宽；隔着空白的是 0。 */
  tight(page: number, l: Line, end: boolean): number {
    const { text, item, at, items } = this.pages[page - 1]
    const [edge, step] = end ? [l.x1, 1] : [l.x0, -1]
    const on = (c: number) => {
      const it = items[item[c]]
      return !!it && !it.advance && /\S/.test(text[c]) && it.y + it.h / 2 > l.y0 && it.y + it.h / 2 < l.y1
    }
    const sides = (c: number) => {
      const it = items[item[c]]
      return [0, 1].map((k) => it.x + it.w * portion(it, at[c] + k))
    }
    let [mine, far] = [-1, Infinity]
    for (let c = 0; c < text.length; c++) {
      if (!on(c)) continue
      const [x0, x1] = sides(c)
      const away = step * (edge - (x0 + x1) / 2)
      if (away > 0 && away < far) [mine, far] = [c, away]
    }
    let wide = 0
    for (let c = mine + step; mine >= 0 && on(c); c += step) wide += sides(c)[1] - sides(c)[0]
    return wide
  }

  /** 一处印着的字。 */
  read(region: Region): string {
    const { text } = this.pages[region.page - 1]
    return this.inside(region).map((i) => text.slice(this.from[i], this.to[i])).join(' ')
  }

  /** 第 i 个词的每个字印在哪一截里。 */
  bits(i: number): { c: string; item: Item }[] {
    const p = this.pages[this.page[i]]
    const out: { c: string; item: Item }[] = []
    for (let k = this.from[i]; k < this.to[i]; k++) if (p.item[k] >= 0) out.push({ c: p.text[k], item: p.items[p.item[k]] })
    return out
  }

  private rare: Map<string, number> | null = null

  /** needle 里全文只出现一次的词串，各从第几个词起。 */
  private lone(needle: string[]): number[] {
    const rare = (this.rare ??= once(this.words, RUN))
    return needle.map((_, i) => rare.get(needle.slice(i, i + RUN).join(' ')) ?? -1).filter((i) => i >= 0)
  }

  /** 由只出现一次的词串估计在哪一页，不必逐词比对全文。 */
  guess(needle: string[]): number | undefined {
    const votes = new Map<number, number>()
    for (const at of this.lone(needle)) votes.set(this.page[at], (votes.get(this.page[at]) ?? 0) + 1)
    const [best] = [...votes].sort((a, b) => b[1] - a[1])
    return best?.[1] > 1 ? best[0] + 1 : undefined
  }

  /** 一段字到第 d 个字符为止；行末断词的连字符不在文字里，位置上一并算进去。 */
  private until(p: PageText, it: Item, d: number): number {
    const at = p.at[d - 1] + 1
    return p.item[d] !== p.item[d - 1] && at === it.str.length - 1 && it.str.endsWith('-') ? it.str.length : at
  }

  /** 第 i 个词是转过的。 */
  turned(i: number): boolean {
    const p = this.pages[this.page[i]]
    return !!p.items[p.item[this.from[i]]]?.advance
  }

  /** 两个位置之间的字大多是转过的。一段话只朝一个方向排，隔在中间的另一种不是它的。 */
  private aside(a: Spot, b: Spot): boolean {
    let n = 0
    for (let k = a.page; k <= b.page; k++) {
      const { text, item, items, level } = this.pages[k]
      const [from, to] = [k === a.page ? a.c : 0, k === b.page ? b.c : text.length]
      if (items.length === level.length) n -= to - from
      else for (let c = from; c < to; c++) if (item[c] >= 0) n += items[item[c]].advance ? 1 : -1
    }
    return n > 0
  }

  /** 两个位置之间每一行的范围。 */
  strip(a: Spot, b: Spot): Region[] {
    const out: Region[] = []
    const aside = this.aside(a, b)
    for (let n = a.page; n <= b.page; n++) {
      const p = this.pages[n]
      let c = n === a.page ? a.c : 0
      let stop = n === b.page ? b.c : p.text.length
      while (c < stop && /\s/.test(p.text[c])) c++
      while (stop > c && /\s/.test(p.text[stop - 1])) stop--
      const lines: Region['lines'] = []
      while (c < stop) {
        const id = p.item[c]
        let d = c + 1
        while (d < stop && p.item[d] === id) d++
        const it = p.items[id]
        if (it?.str.trim() && !!it.advance === aside) {
          const l = sliceOf(it, portion(it, p.at[c]), portion(it, this.until(p, it, d)))
          const last = lines.at(-1)
          if (last && !aside && Math.min(last.y1, l.y1) - Math.max(last.y0, l.y0) > 0.35 * Math.min(it.h, last.y1 - last.y0) && l.x0 > last.x0 - 0.01 && l.x0 - last.x1 < 0.12) {
            last.x1 = Math.max(last.x1, l.x1)
            // 开头是上标的，高矮照后面的字
            if (it.h > last.y1 - last.y0) (last.y0 = l.y0), (last.y1 = l.y1)
          } else lines.push(l)
        }
        c = d
      }
      if (lines.length) out.push({ page: n + 1, lines })
    }
    return out
  }

  /** 源码里的一段印在哪里：从 hint 里前面的文字印完的地方起，到后面的文字开始印的地方止。exact 只要找得到的那几行，不管两头。 */
  findTex(tex: string, near?: number, whole = false, exact = false, hint?: Hint): Region[] | null {
    const [before, after] = exact ? ['', ''] : [hint?.before ?? '', hint?.after ?? '']
    const list = signs(before + tex + after, before.length, before.length + tex.length, whole)
    const said = spelt(list)
    const side = (s: { at: number }) => (s.at < before.length ? 0 : s.at < before.length + tex.length ? 1 : 2)
    const [a, own, b] = [0, 1, 2].map((k) => said.filter((w) => side(w) === k).map((w) => w.t))
    const amid = () => this.amid(a, own, b, near, hint?.at)
    // 长的到处只有一处；短的、夹着公式的，连同前后的文字一起找
    const hit = (own.length < 16 ? amid() : null) ?? (own.length > 2 ? this.span(own, near, 0.5, hint) : null) ?? (own.length < 16 ? null : amid())
    return hit && this.printed(list, said, hit, side, exact)
  }

  /** 只有几个词的到处都有，连同前后的文字一起找，一样的取源码位置说的那处；夹在中间的公式在页面上是许多零碎的字，隔着多少都行。 */
  private amid(before: string[], own: string[], after: string[], near?: number, at: Rect[] = []): Span | null {
    const [a, b] = [before.slice(-14), after.slice(0, 14)]
    const all = [...a, ...own, ...b]
    if (a.length + b.length < 9) return null
    const heft = (list: string[]) => list.reduce((n, w) => n + weight(w), 0)
    const pages = at.length ? at.map((r) => r.page) : near ? [near] : []
    const [low, high] = pages.length ? [this.first[Math.max(0, Math.min(...pages) - 2)], this.first[Math.min(this.pages.length, Math.max(...pages) + 1)]] : [0, this.words.length]
    const here = new Set(this.held(at))
    const pairs = chain(all, this.words.slice(low, high), 0, all.length, (j) => (here.has(j + low) ? 0.3 : 0))
    if (heft(pairs.map(([i]) => all[i])) < 0.7 * heft(all)) return pages.length ? this.amid(before, own, after) : null
    const mine = pairs.filter(([i]) => i >= a.length && i < a.length + own.length)
    const [from, to] = mine.length ? [mine[0][1], mine.at(-1)![1] + 1] : [pairs.findLast(([i]) => i < a.length) ?? pairs[0], pairs.find(([i]) => i >= a.length) ?? pairs.at(-1)!].map((p) => p[1])
    return { start: low + from, end: low + Math.max(to, from + 1) }
  }

  private seen = new Map<number, Print[]>()
  /** 一页上印着的字，页从 0 起。 */
  private glyphs(n: number): Print[] {
    const known = this.seen.get(n)
    if (known) return known
    const out: Print[] = []
    this.seen.set(n, out)
    const { text, item, items } = this.pages[n]
    const two = (this.halves ??= divided(this.pages.map((p) => p.level)))[n]
    let line = 0
    let from = 0
    let last: Item | undefined
    /** 一行读完了，才知道它在哪一栏、是不是接着上一行。 */
    const done = () => {
      const on = out.slice(from).map((g) => items[item[g.at]])
      const turned = !!on[0]?.advance
      if (on.length && !turned) {
        // 正文换到小字脚注，行距按两边的平均字高算。
        out[from].far = !!last && Math.abs(on[0].y - last.y) > 2.5 * (last.h + on[0].h) / 2
        last = on.at(-1)
      }
      const flow = !two || !on.length || turned ? 0 : Math.max(...on.map((it) => it.x + it.w)) < 0.51 ? 1 : Math.min(...on.map((it) => it.x)) > 0.49 ? 2 : 0
      for (let k = from; k < out.length; k++) (out[k].flow = n * 3 + flow), (out[k].turned = turned)
      from = out.length
      line++
    }
    const body = this.body(n)
    for (let c = 0; c < text.length; c++) {
      // 行末断开、又接起来的词也分在两行里
      if (text[c] === '\n' || (c && item[c - 1] >= 0 && item[c] >= 0 && item[c] !== item[c - 1] && items[item[c - 1]].str.endsWith('-') && Math.abs(items[item[c]].y - items[item[c - 1]].y) > 0.5 * items[item[c]].h)) done()
      if (item[c] >= 0 && body(items[item[c]])) for (const x of glyphs(text[c])) out.push({ c: x, line: n * 1e4 + line, flow: 0, page: n, at: c, apart: !c || /\s/.test(text[c - 1]), stop: ends(text, c) })
    }
    done()
    return out
  }
  private halves: boolean[] | null = null

  private ends: { y: number; said: string; number: boolean }[][][] | null = null
  /** 一页上的一截文字是不是正文：页眉、页脚和页码隔着一段空白，各页都在同一处。 */
  private body(n: number): (it: Item) => boolean {
    const alike = (a: { y: number }, b: { y: number }) => Math.abs(a.y - b.y) < 0.004
    // 各页最上面和最下面的一两行，与正文隔开的
    this.ends ??= this.pages.map(({ level }) => {
      const rows: { y: number; h: number; said: string }[] = []
      for (const it of level.filter((it) => it.str.trim()).sort((a, b) => a.y - b.y)) {
        const row = rows.at(-1)
        if (row && it.y + it.h / 2 < row.y + row.h) (row.said += it.str), (row.h = Math.max(row.h, it.y + it.h - row.y))
        else rows.push({ y: it.y, h: it.h, said: it.str })
      }
      const apart = (list: typeof rows, step: 1 | -1) => {
        const k = [0, 1].findLast((k) => list[k + 1] && (step * (list[k + 1].y - list[k].y) - (step > 0 ? list[k] : list[k + 1]).h) > 0.6 * list[k].h)
        return k === undefined ? [] : list.slice(0, k + 1).map(({ y, said }) => ({ y, said: said.replace(/[\d\s]/g, ''), number: /^\s*\d{1,5}\s*$/.test(said) }))
      }
      return [apart(rows, 1), apart(rows.reverse(), -1)]
    })
    const own = this.ends[n].map((rows, side) =>
      rows.filter((r) => {
        const there = this.ends!.filter((p) => p[side].some((o) => alike(o, r)))
        return (r.number && there.length > Math.min(2, this.pages.length - 1)) || (there.length > 4 && there.length > 0.8 * this.pages.length) || (there.length > 2 && there.filter((p) => p[side].some((o) => alike(o, r) && o.said === r.said)).length > 2)
      })
    )
    const [top, bottom] = [Math.max(-1, ...own[0].map((r) => r.y)), Math.min(2, ...own[1].map((r) => r.y))]
    return (it) => !!it.advance || (it.y > top + 0.004 && it.y < bottom - 0.004)
  }

  /** list 里 side 为 1 的那些字印在哪里。hit 是大约在哪几个词。 */
  private printed(list: Sign[], said: Spelt[], hit: Span, side: (s: { at: number }) => number, exact = false): Region[] | null {
    const [low, high] = [this.first[Math.max(0, this.page[hit.start] - 1)], this.first[Math.min(this.pages.length, this.page[hit.end - 1] + 3)]]
    const [from, to] = [said.findIndex((w) => side(w) > 0), said.findLastIndex((w) => side(w) < 2) + 1]
    const [head, tail] = [Math.max(0, (from < 0 ? said.length : from) - CONTEXT), Math.min(said.length, to + CONTEXT)]
    const words = said.slice(head, tail)
    // 有上下文时由上下文说在哪里
    const sway = words.length - (to - (from < 0 ? said.length : from)) > 7 ? 0.05 : 0.3
    const told = new Set(hit.ids)
    const likely = (i: number) => (told.has(i) ? 1 : i >= hit.start && i < hit.end ? sway : 0)
    const [begin, stop] = [(from < 0 ? said.length : from) - head, to - head]
    const pairs = chain(words.map((w) => w.t), this.words.slice(low, high), begin, stop, (j) => likely(j + low))
    // 连着对上的几个词在别处也有，说不准是哪一处，留给逐字对的时候再看；源码位置说了在哪里、单独落在外面的一个词也是
    const runs: [number, number][][] = []
    for (const p of pairs) {
      const [i, j] = runs.at(-1)?.at(-1) ?? []
      if (i === p[0] - 1 && j === p[1] - 1) runs.at(-1)!.push(p)
      else runs.push([p])
    }
    const flat = (list: string[]) => ` ${list.join('  ')} `
    const read = [flat(words.map((w) => w.t)), flat(this.words.slice(low, high))]
    const lone = ([[i, j], more]: [number, number][]) => told.size > 0 && !more && i >= begin && i < stop && !told.has(j + low)
    const kept = runs.filter((r) => !lone(r))
    const sure = kept.filter((r) => {
      const run = flat(r.map(([i]) => words[i].t))
      return read.every((s) => s.indexOf(run) === s.lastIndexOf(run))
    })
    const known = sure.length ? sure.flat() : kept.length ? kept.flat() : pairs
    if (!known.length) return null
    // 窗口里印着的字，一页接一页
    const [p0, p1] = [this.page[low], this.page[high - 1]]
    const there: Print[] = []
    const base: number[] = []
    for (let n = p0; n <= p1; n++) {
      base[n] = there.length
      for (const g of this.glyphs(n)) there.push(g)
    }
    /** 页面文字里的位置是窗口里的第几个字。 */
    const index = (page: number, c: number) => {
      let [a, b] = [base[page], base[page + 1] ?? there.length]
      while (a < b) {
        const mid = (a + b) >> 1
        if (there[mid].at < c) a = mid + 1
        else b = mid
      }
      return a
    }
    const mine = new Uint8Array(there.length)
    /** 源码里的哪些字找到了。 */
    const got = new Uint8Array(list.length)
    const start = list.findIndex((s) => side(s) > 0)
    const [a, b] = [start < 0 ? list.length : start, list.findLastIndex((s) => side(s) < 2) + 1]
    /** 一截源码与一截页面，逐字地对。 */
    const settle = (s0: number, s1: number, g0: number, g1: number, prev?: number, next?: number) => {
      if (g1 <= g0 || s1 <= a || s0 >= b) return
      const own = list.slice(s0, s1)
      if (own.length * (g1 - g0) > 4e6) return void (s0 >= a && s1 <= b && prev !== undefined && next !== undefined && mine.fill(1, g0, g1))
      fit(own, there.slice(g0, g1), Math.max(0, a - s0), Math.min(own.length, b - s0), prev === undefined ? undefined : there[prev], next === undefined ? undefined : there[next]).forEach((i, k) => {
        if (i >= 0 && s0 + i >= a && s0 + i < b) mine[g0 + k] = got[s0 + i] = 1
      })
    }
    const at = known.map(([i, j]) => ({ s0: words[i].from, s1: words[i].to, g0: index(this.page[j + low], this.from[j + low]), g1: index(this.page[j + low], this.to[j + low]) }))
    for (const [k, w] of at.entries()) {
      // 词对上了，改动也可能只占词里的一截。
      if (w.s0 < b && w.s1 > a && w.s1 - w.s0 === w.g1 - w.g0) {
        const [lo, hi] = [Math.max(w.s0, a), Math.min(w.s1, b)]
        mine.fill(1, w.g0 + lo - w.s0, w.g0 + hi - w.s0)
        got.fill(1, lo, hi)
      } else if (w.s0 >= a && w.s0 < b) mine.fill(1, w.g0, w.g1), got.fill(1, w.s0, w.s1)
      const next = at[k + 1]
      if (next && (!exact || (w.s0 >= a && next.s0 < b))) settle(w.s1, next.s0, w.g1, next.g0, w.g1 - 1, next.g0)
    }
    const [first, last] = [at[0], at.at(-1)!]
    const [open, shut] = [Math.max(0, a - REST), Math.min(list.length, b + REST)]
    if (!exact && first.s0 >= a) settle(open, first.s0, Math.max(0, first.g0 - 2 * (first.s0 - open) - REST), first.g0, undefined, first.g0)
    if (!exact && last.s0 < b) settle(last.s1, shut, last.g1, Math.min(there.length, last.g1 + 2 * (shut - last.s1) + REST), last.g1 - 1)
    // 前后找到了，它自己却没有印出来
    const text = list.flatMap((s, i) => (i >= a && i < b && s.c && !s.loose ? [got[i]] : []))
    return text.filter(Boolean).length < 0.5 * text.length ? null : this.laid(there, mine)
  }

  /** 这个词在一行的开头：同一栏里这一行的前面没有别的字。两栏之间最窄只有 0.025 左右。 */
  private outermost(i: number): boolean {
    const p = this.pages[this.page[i]]
    const c = this.from[i]
    const it = p.items[p.item[c]]
    if (!it) return false
    const x = it.x + it.w * portion(it, p.at[c])
    return !/[\p{L}\p{N}]/u.test(it.str.slice(0, p.at[c])) && !p.level.some((o) => o !== it && /[\p{L}\p{N}]/u.test(o.str) && Math.abs(o.y + o.h / 2 - it.y - it.h / 2) < it.h / 2 && o.x + o.w <= x + 0.002 && o.x + o.w > x - 0.022)
  }

  /** 同一块地方里挨着的几个词。表格里有几行一样的，照源码里的次序认。 */
  within(regions: Region[], needle: string[], order?: { which: number; total: number }): Region[] | null {
    if (!needle.length) return null
    const list = this.held(regionsToRects(regions))
    const all = list.filter((i, k) => needle.every((w, n) => list[k + n] === i + n && this.words[i + n] === w))
    if (order) {
      if (all.length !== order.total) return null
      // 连着最后一格的百分号
      const [from, to] = [this.edge(all[order.which]), this.edge(all[order.which] + needle.length - 1, true)]
      return this.strip(from, { ...to, c: to.c + /^[^\s\p{L}\p{N}]*/u.exec(this.pages[to.page].text.slice(to.c, to.c + 9))![0].length })
    }
    // 自成一行的才是标题，前面可以有编号；页眉里夹着的不算
    const own = all.find((i) => this.outermost(i) || (/^\d+$|^[a-z]$/.test(this.words[i - 1] ?? '') && this.outermost(i - 1)))
    return own === undefined ? null : this.strip(this.edge(own), this.edge(own + needle.length - 1, true))
  }

  /** mine 标出来的字排成一行一行，连着读的几行在一起。 */
  private laid(there: Print[], mine: Uint8Array): Region[] | null {
    // 一段话只朝一个方向排，另一个方向的不是它的
    const turned = there.reduce((n, g, k) => n + (mine[k] ? (g.turned ? 1 : -1) : 0), 0) > 0
    for (const [k, g] of there.entries()) if (g.turned !== turned) mine[k] = 0
    const [first, last] = [mine.indexOf(1), mine.lastIndexOf(1)]
    if (first < 0) return null
    // 夹在中间、谁都不是的：接着读的公式、符号是这段话的；另一栏、另一页之间的，和成句的几行，是图表、脚注
    for (let k = first; k < last; k++) {
      if (mine[k]) continue
      let e = k
      while (!mine[e]) e++
      const [p, n] = [there[k - 1], there[e]]
      let [x, y] = [k, e]
      while (x < e && there[x].line === p.line) x++
      while (y > x && there[y - 1].line === n.line) y--
      mine.fill(1, k, x)
      mine.fill(1, y, e)
      const amid = there.slice(x, y).filter((g) => g.turned === turned)
      if (amid.length && p.flow === n.flow && ![...amid, there[y]].some((g) => g.far) && !this.prose(amid)) for (; x < y; x++) if (there[x].turned === turned) mine[x] = 1
      k = e
    }
    const out: Region[] = []
    for (let k = first; k <= last; k++) {
      if (!mine[k]) continue
      let e = k
      while (e < last && mine[e + 1] && there[e + 1].page === there[k].page) e++
      const page = there[k].page
      for (const l of this.rows(page, there[k].at, there[e].at + 1)) {
        const r = out.at(-1)
        const prev = r?.lines.at(-1)
        if (!prev || r!.page !== page + 1 || (!turned && this.across(page, prev, l))) out.push({ page: page + 1, lines: [l] })
        else if (turned) r!.lines.push(l)
        else if (l.y0 <= prev.y0 && abreast(prev, l, LIMIT)) {
          // 大括号右边的几行，头一行比左边的高
          prev.x0 = Math.min(prev.x0, l.x0)
          prev.x1 = Math.max(prev.x1, l.x1)
          prev.odd = [...(prev.odd ?? []), l, ...(l.odd ?? [])]
        } else if (l.y0 > prev.y0 && Math.min(...parts(l).map((o) => o.y0)) - Math.max(...parts(prev).map((o) => o.y1)) < 2.5 * (prev.y1 - prev.y0)) r!.lines.push(l)
        else out.push({ page: page + 1, lines: [l] })
      }
      k = e
    }
    return out
  }

  /** 有几个真正的词的，是别处的话。 */
  private prose(some: Print[]): boolean {
    const { page, at } = some[0]
    return (this.pages[page].text.slice(at, some.at(-1)!.at + 1).match(/\p{L}{3}|\p{Script=Han}/gu)?.length ?? 0) > 2
  }

  /** 从左栏到了右栏。 */
  private across(page: number, a: Line, b: Line): boolean {
    return !!(this.halves ??= divided(this.pages.map((p) => p.level)))[page] && a.x1 < 0.51 && b.x0 > 0.49
  }

  /** 页面文字里从 begin 到 stop 的字，一行一行的范围；页从 0 起。 */
  private rows(page: number, begin: number, stop: number): Line[] {
    const p = this.pages[page]
    const ends: [Spot, Spot] = [{ page, c: begin }, { page, c: stop }]
    if (this.aside(...ends)) return this.strip(...ends).flatMap((r) => r.lines)
    /** end 是行上最后一个字到哪里，后面叠着的分子、分母不算。 */
    const lines: (Line & { odd: Line[]; real: boolean; end: number })[] = []
    const joins = (l: Line | undefined, it: Item, x0: number) => !!l && Math.min(l.y1, it.y + it.h) - Math.max(l.y0, it.y) > 0.35 * Math.min(it.h, l.y1 - l.y0) && x0 > l.x0 - 0.01 && x0 - l.x1 < 0.12
    for (let c = begin; c < stop; ) {
      const id = p.item[c]
      if (id < 0) {
        c++
        continue
      }
      let d = c
      while (d < stop && p.item[d] === id) d++
      const it = p.items[id]
      const said = p.text.slice(c, d)
      const [x0, x1] = [it.x + it.w * portion(it, p.at[c]), it.x + it.w * portion(it, this.until(p, it, d))]
      c = d
      if (it.advance) continue
      if (!said.trim()) {
        const last = lines.at(-1)
        if (joins(last, it, x0)) last!.x1 = Math.max(last!.x1, x1)
        continue
      }
      const real = /\p{L}{3}|\p{Script=Han}/u.test(said)
      // 分子、分母、上下限、根号先自成一行，后面的字仍接在原来那行上
      if (!joins(lines.at(-1), it, x0)) {
        const k = lines.findLastIndex((l, n) => n > lines.length - 5 && joins(l, it, x0))
        const own = lines[k]
        if (own && lines.slice(k + 1).every((l) => (l.y1 - l.y0 < 0.85 * (own.y1 - own.y0) || (!l.real && l.x1 - l.x0 < 0.03)) && abreast(own, l, LIMIT) && l.x1 < x0 + 0.02))
          for (const l of lines.splice(k + 1)) own.odd.push(...l.odd)
      }
      const last = lines.at(-1)
      const bit = { x0, x1, y0: it.y, y1: it.y + it.h }
      if (last && joins(last, it, x0)) {
        last.x1 = last.end = Math.max(last.x1, x1)
        last.odd.push(bit)
        last.real ||= real
        // 重音符号的位置偏高，不撑高整行
        if (it.h > (last.y1 - last.y0) * 0.85 && /[\p{Lu}\p{Ll}\p{Lo}\p{N}]/u.test(it.str)) {
          last.y0 = Math.min(last.y0, it.y)
          last.y1 = Math.max(last.y1, it.y + it.h)
        }
      } else if (last && abreast(last, bit) && x0 > last.end - 0.005 && x0 - last.x1 < 0.12) {
        last.x1 = Math.max(last.x1, x1)
        last.odd.push(bit)
      } else lines.push({ ...bit, odd: [bit], real, end: x1 })
    }
    // 以分式开头的一行，分子先自成一行，并回它挨着的那一行
    for (let k = lines.length - 1; k > 0; k--) {
      const [small, own] = [lines[k - 1], lines[k]].sort((a, b) => a.y1 - a.y0 - (b.y1 - b.y0))
      const high = small.y1 - small.y0
      const touching = Math.min(small.y1, own.y1) - Math.max(small.y0, own.y0) >= 0.35 * high && small.x0 <= own.x1 + 0.01 && small.x1 >= own.x0 - 0.01
      // 积分号、求和号的字不在页面文字里时，上下限孤零零地在这一行的左边
      const limit = abreast(own, small, LIMIT) && small.x1 < own.x0 + 0.01 && small.x1 > own.x0 - 0.06
      if (high > 0.85 * (own.y1 - own.y0) || !(touching || limit)) continue
      lines.splice(k - 1, 2, { ...own, x0: Math.min(small.x0, own.x0), x1: Math.max(small.x1, own.x1), odd: [...own.odd, ...small.odd] })
    }
    return lines.map(({ x0, x1, y0: top, y1: foot, odd }) => {
      // 从分母、分子读起的一行，高低照字最多的那一截
      const high = foot - top
      const along = (y: number) => odd.filter((o) => o.y1 - o.y0 > 0.85 * high && Math.abs(o.y0 - y) < 0.3 * high).reduce((n, o) => n + o.x1 - o.x0, 0)
      const main = odd.reduce((a, b) => (along(b.y0) > along(a.y0) ? b : a), { y0: top, y1: foot })
      const [y0, y1] = Math.abs(main.y0 - top) < 0.3 * high ? [top, foot] : [main.y0, main.y1]
      const out = odd.filter((o) => o.y0 < y0 - 0.1 * (y1 - y0) || o.y1 > y1 + 0.1 * (y1 - y0))
      return { x0, x1, y0, y1, ...(out.length && { odd: out }) }
    })
  }

  textIn(r: Rect): string {
    const p = this.pages[r.page - 1]
    let out = ''
    let last = -1
    for (let c = 0; c < p.text.length; c++) {
      const it = p.items[p.item[c]]
      if (!it) {
        if (out && !out.endsWith(' ')) out += ' '
        continue
      }
      let [from, to] = [c, c]
      if (it.advance) {
        while (p.item[from - 1] === p.item[c] && /\S/.test(p.text[from - 1])) from--
        while (p.item[to + 1] === p.item[c] && /\S/.test(p.text[to + 1])) to++
      }
      if ([from, to].map((k) => centre(it, (p.at[k] + 0.5) / it.str.length)).every(([x, y]) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h)) {
        if (last >= 0 && c > last + 1 && !out.endsWith(' ')) out += ' '
        out += p.text[c]
        last = c
      }
    }
    return out.trim()
  }
}

export interface PdfFile {
  docId: string
  sha: string
  doc: PDFDocumentProxy
  sizes: [number, number][]
  /** 与正文最接近的可用字体；文字索引就绪后才有。 */
  face: string
  /** 每页文字的左右边缘与是否双栏；文字索引就绪后才有。 */
  edges: { left: number; right: number; columns: boolean }[]
  index: Promise<TextIndex>
}

const TIMES = "'Times New Roman'"
const FACES: [RegExp, string][] = [
  [/^(CM|SF(RM|BX|TI|SX)|LM|Latin ?Modern|NewCM)/i, 'KaTeX_Main'],
  [/Palatino|Pagella|Pallad|pplr/i, 'Palatino'],
  [/Charter|XCharter/i, 'Charter'],
  [/Biolinum|Optima/i, 'Optima'],
  [/Helvet|Arial|NimbusSan|Sans|Calibri|Roboto|Lato|Myriad|Fira(?!Mono)/i, "'Helvetica Neue'"]
]

/** 字体原名对应本机的哪一款。 */
const faceFor = (name: string) => FACES.find(([re]) => re.test(name))?.[1] ?? TIMES
/** 看字体的原名：粗不粗、斜不斜、是不是等宽或小型大写。 */
export const manner = (name: string) => [BOLD, SLANT, MONO, CAPS].map((re) => (re.test(name) ? 1 : 0)).join('')
const MONO = /mono|courier|typewriter|consolas|menlo|inconsolata|^(?:CMTT|SFTT|LMMono|cmtt)|[tp]xtt/i
const CAPS = /caps|^(?:CMCSC|SFCC|LMRomanCaps)|smallcap|-SC$/i
const BOLD = /bold|black|heavy|medi|semib|^(?:CMBX|SFBX|CMSSBX)|-Bd|-B$|^Lin\w+T[BZ]/i
const SLANT = /ital|obliq|slant|^(?:CMTI|CMSL|SFTI|SFSL)|-It$|^Lin\w+T[BZ]?[IO]$/i

/** 居中的几行所在的一栏；不是居中的为空。 */
function centred(file: PdfFile, index: TextIndex, { page, lines }: Region): [number, number] | null {
  let [left, right] = index.sides(page) ?? [0, 1]
  const all = [Math.min(...lines.map((l) => l.x0)), Math.max(...lines.map((l) => l.x1))]
  const half = file.edges[page - 1]?.columns ? (all[1] < 0.51 ? 1 : all[0] > 0.49 ? 2 : 0) : 0
  if (half === 1) right = Math.min(right, 0.49)
  if (half === 2) left = Math.max(left, 0.51)
  const mid = (l: Line) => (l.x0 + l.x1) / 2
  // 几行的中点在一处、起点不在一处，不看两边也知道是居中；标题页上齐边的行少，两边估得不准
  const nested = lines.every((l) => Math.abs(mid(l) - mid(lines[0])) < 0.005) && lines.some((l) => Math.abs(l.x0 - lines[0].x0) > 0.012)
  const middle = nested ? mid(lines[0]) : (left + right) / 2
  if (nested) {
    const wide = half === 1 ? middle - left : half === 2 ? right - middle : Math.max(middle - left, right - middle)
    ;[left, right] = [Math.min(all[0], middle - wide), Math.max(all[1], middle + wide)]
  }
  // 左边还有编号的标题，只是恰好一样宽；编号和头一个字母可能印成一截
  const beside = (l: Line) => index.pages[page - 1].level.some((it) => it.str.trim() && it.x < l.x0 - 0.006 && it.x > left - 0.01 && Math.min(it.y + it.h, l.y1) - Math.max(it.y, l.y0) > 0.5 * (l.y1 - l.y0))
  const even = lines.every((l) => Math.abs(mid(l) - middle) < 0.012 && !beside(l))
  return even && (nested || (lines.at(-1)!.x0 - left > 0.012 && right - lines.at(-1)!.x1 > 0.012)) ? [left, right] : null
}

const named = new WeakMap<PdfFile, Map<number, Promise<Map<string, string>>>>()
/** 一页上各个字体代号的原名。 */
export function fontsOn(file: PdfFile, n: number): Promise<Map<string, string>> {
  const pages = named.get(file) ?? new Map<number, Promise<Map<string, string>>>()
  named.set(file, pages)
  let p = pages.get(n)
  if (!p) {
    p = (async () => {
      const page = await file.doc.getPage(n)
      await page.getOperatorList()
      const out = new Map<string, string>()
      for (const { font } of (await file.index).pages[n - 1].items)
        if (font && !out.has(font) && page.commonObjs.has(font)) out.set(font, String(page.commonObjs.get(font)?.name ?? '').replace(/^[A-Z]{6}\+/, ''))
      return out
    })()
    pages.set(n, p)
    p.catch(() => pages.delete(n))
  }
  return p
}

const fonts = new Map<string, Promise<unknown>>()
/** 字体没到就量，量出来的比画出来的短：粗斜体、公式、网址用的都先备好。 */
export function ready(face: string): Promise<unknown> {
  let p = fonts.get(face)
  if (!p) {
    const own = ['', 'italic ', 'bold ', 'italic bold '].map((s) => document.fonts.load(`${s}16px ${face}`))
    fonts.set(face, (p = Promise.allSettled([...own, ...[...document.fonts].filter((f) => /KaTeX|Galley Mono/.test(f.family)).map((f) => f.load())])))
  }
  return p
}

/** 印着的一截字；styled 是源码里自己套着粗体、斜体一类的。 */
export interface Run {
  text: string
  styled: boolean
}
/** 一处文字主要用的字体与样子，如粗体的标题。said 是源码里的字：自己套着样子的那几个不算，它们各排各的。 */
export async function typeOf(file: PdfFile, regions: Region[], said: Run[]): Promise<{ face: string; look: string }> {
  const index = await file.index
  // 编号和标题的头一个字母印成一截时，它在哪里是估的，可能落在框外
  const here = index.most(regions).filter((i) => !index.turned(i))
  const own = said.flatMap(({ text, styled }) => words(text).map((w) => ({ t: w.t, raw: text.slice(w.s, w.e), styled })))
  const every = own.length > 0 && own.every((w) => w.styled)
  const met = lcs(own.map((w) => w.t), here.map((i) => index.words[i])).flatMap((j, k) => (j >= 0 && (every || !own[k].styled) ? [{ i: here[j], raw: own[k].raw }] : []))
  const list: { c: string; h: number; name: string; font?: string }[] = []
  for (const i of met.length ? met.map((m) => m.i) : here) {
    const names = await fontsOn(file, index.edge(i).page + 1)
    for (const { c, item } of index.bits(i)) if (/[A-Za-z]/.test(c) && names.has(item.font ?? '')) list.push({ c, h: item.h, name: names.get(item.font!)!, font: item.font })
  }
  if (!list.length) return { face: file.face, look: '' }
  const count = new Map<string, number>()
  for (const { name } of list) count.set(name, (count.get(name) ?? 0) + 1)
  const share = (is: (x: (typeof list)[number]) => boolean) => list.filter(is).length / list.length
  const face = faceFor([...count].sort((a, b) => b[1] - a[1])[0][0])
  const [bold, slant] = [BOLD, SLANT].map((re) => !every && share((x) => re.test(x.name)) > 0.8)
  // 源码里的小写印成了大写：大小不一的是小型大写
  const raised = met.some((m) => /[a-z]/.test(m.raw)) && !list.some((x) => /[a-z]/.test(x.c))
  const tall = Math.max(...list.map((x) => x.h))
  // 源码里就全是大写的，自己看不出来：同一种字别处的大写后面跟着小一号的，也是小型大写
  const after = here.at(-1)! + 1
  const ends = index.words[after] === undefined || Math.abs(index.spot(after).y - index.spot(after - 1).y) > 0.5 * tall
  const twin = () => index.words.some((_, i) => {
    const [first, ...rest] = index.bits(i).filter((b) => /\p{L}/u.test(b.c))
    return rest.length > 1 && /[A-Z]/.test(first.c) && first.item.font === list[0].font && Math.abs(first.item.h - tall) < 0.02 * tall && rest.every((b) => /[A-Z]/.test(b.c) && b.item.font === list[0].font && b.item.h < 0.9 * tall)
  })
  const small = !every && (share((x) => CAPS.test(x.name)) > 0.8 || (raised && share((x) => x.h < 0.9 * tall) > 0.3) || (!raised && ends && !list.some((x) => /[a-z]/.test(x.c)) && twin()))
  await ready(face)
  return { face, look: [bold && 'tb', slant && 'ti', small ? 'tc' : raised && 'tk', regions.length === 1 && centred(file, index, regions[0]) && 'tm'].filter(Boolean).join(' ') }
}

/** 前两页中西文用得最多的字体，换成本机最接近的一款。 */
async function faceOf(doc: PDFDocumentProxy): Promise<string> {
  const count = new Map<string, number>()
  for (let n = 1; n <= Math.min(2, doc.numPages); n++) {
    const page = await doc.getPage(n)
    await page.getOperatorList()
    for (const it of (await page.getTextContent()).items as any[]) {
      const letters = it.str?.match(/[A-Za-z]/g)?.length
      if (!letters || !page.commonObjs.has(it.fontName)) continue
      const name = String(page.commonObjs.get(it.fontName)?.name ?? '').replace(/^[A-Z]{6}\+/, '')
      count.set(name, (count.get(name) ?? 0) + letters)
    }
  }
  const name = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  return faceFor(name)
}

const cache = new Map<string, Promise<PdfFile>>()
const opened = new Map<string, PdfFile>()

/** 已经打开的，不用等。 */
export const pdfAt = (docId: string, sha: string | null) => opened.get(`${docId}/${sha}`) ?? null

/** 字体里没有写明每个字是什么的，读出来的是字的号码；这一页上看不出来时为空。 */
async function coded(page: PDFPageProxy, font: string): Promise<boolean | undefined> {
  const { fnArray, argsArray } = await page.getOperatorList()
  let on = false
  for (const [i, fn] of fnArray.entries()) {
    if (fn === pdfjsLib.OPS.setFont) on = argsArray[i][0] === font
    else if (on && fn === pdfjsLib.OPS.showText) for (const g of argsArray[i][0]) if (g?.unicode && !/\p{Co}/u.test(g.unicode)) return g.unicode === String.fromCharCode(g.originalCharCode)
  }
}

/** 读这一页的文字时，认出大号的符号。known 是这份 PDF 里各个大号的字体是不是只有号码。 */
export function legible(page: PDFPageProxy, known: Map<string, Promise<boolean | undefined>>): PDFPageProxy {
  const read = page.streamTextContent.bind(page)
  page.streamTextContent = (options) => {
    const looks: Record<string, any> = {}
    const bare = new Map<string, boolean | undefined>()
    const transform = async (some: any, out: TransformStreamDefaultController) => {
      Object.assign(looks, some.styles)
      for (const it of some.items) {
        const font = it.fontName
        if (!it.str || !hangs(looks[font])) continue
        if (!bare.has(font)) bare.set(font, (await known.get(font)) ?? (await known.set(font, coded(page, font).catch(() => undefined)).get(font)))
        if (bare.get(font)) it.str = large(it.str)
      }
      out.enqueue(some)
    }
    return read(options).pipeThrough(new TransformStream({ transform }))
  }
  return page
}

/** PDF 读不懂；locked 是要密码的。 */
export class Unreadable extends Error {
  constructor(readonly locked: boolean) {
    super()
  }
}

/** 每页的宽高也一起读出来。 */
async function load(docId: string, sha: string): Promise<Pick<PdfFile, 'doc' | 'sizes'>> {
  const data = await window.api.readObject(docId, sha)
  const doc = await pdfjsLib.getDocument({
    data: new Uint8Array(data),
    cMapUrl: 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: 'standard_fonts/',
    wasmUrl: 'wasm/',
    // 附带字体原名
    fontExtraProperties: true
  } as any).promise.catch((err) => {
    throw new Unreadable(err.name === 'PasswordException')
  })
  const fonts = new Map<string, Promise<boolean | undefined>>()
  const sizes = await Promise.all(
    Array.from({ length: doc.numPages }, async (_, i): Promise<[number, number]> => {
      const { width, height } = legible(await doc.getPage(i + 1), fonts).getViewport({ scale: 1 })
      return [width, height]
    })
  )
  return { doc, sizes }
}

const read = new Map<string, Promise<TextIndex>>()

/** 一份 PDF 的文字。没有打开的只读出文字，不把打开着的挤掉；读不到时为 null。 */
export function textOf(docId: string, sha: string): Promise<TextIndex | null> {
  const id = `${docId}/${sha}`
  const p =
    cache.get(id)?.then((f) => f.index) ??
    read.get(id) ??
    load(docId, sha).then(({ doc, sizes }) => TextIndex.build(doc, sizes).finally(() => void doc.loadingTask.destroy()))
  read.delete(id)
  read.set(id, p)
  if (read.size > 10) read.delete(read.keys().next().value!)
  return p.catch(() => (read.get(id) === p && read.delete(id), null))
}

export function openPdf(docId: string, sha: string): Promise<PdfFile> {
  const id = `${docId}/${sha}`
  let p = cache.get(id)
  if (p) {
    cache.delete(id)
    cache.set(id, p)
    return p
  }
  p = (async () => {
    const { doc, sizes } = await load(docId, sha)
    const file: PdfFile = { docId, sha, doc, sizes, face: TIMES, edges: [], index: null! }
    file.index = TextIndex.build(doc, sizes).then(async (index) => {
      const half = divided(index.pages.map((p) => p.level))
      file.edges = index.pages.map(({ level }, i) => {
        const text = level.filter((it) => it.str.trim() && it.x >= 0 && it.x + it.w <= 1)
        return text.length ? { left: Math.min(...text.map((it) => it.x)), right: Math.max(...text.map((it) => it.x + it.w)), columns: half[i] } : { left: 0.1, right: 0.9, columns: false }
      })
      file.face = await faceOf(doc).catch(() => TIMES)
      await ready(file.face)
      return index
    })
    return file
  })()
  cache.set(id, p)
  p.then((f) => cache.get(id) === p && opened.set(id, f), () => cache.delete(id))
  while (cache.size > 10) {
    const [old, file] = cache.entries().next().value!
    cache.delete(old)
    opened.delete(old)
    // 留出时间让仍在显示它的视图切走
    void file.then((f) => setTimeout(() => void f.doc.loadingTask.destroy(), 10000)).catch(() => {})
  }
  return p
}

const inks = new WeakMap<PdfFile, Map<number, Promise<{ width: number; height: number; dark: Uint8Array }>>>()
/** 每 pt 几个像素。 */
export const INK = 3

/** 盖住这一行要从哪里到哪里：上下伸到相邻的行为止，那几行的字不能碰掉。 */
export async function snug(file: PdfFile, page: number, l: Line): Promise<Line> {
  const { width, height, dark } = await inkOf(file, page)
  const [x0, x1] = [Math.max(0, Math.round(l.x0 * width)), Math.min(width, Math.round(l.x1 * width))]
  const reach = 0.28 * (l.y1 - l.y0) * height
  const edge = (from: number, step: number) => {
    let best = { ink: Infinity, y: from }
    for (let d = 0; d <= reach && from + d * step >= 0 && from + d * step < height; d++) {
      const y = from + d * step
      let ink = 0
      for (let x = x0; x < x1; x++) ink += dark[y * width + x]
      // 整条横线是表格的
      if (ink > 0.9 * (x1 - x0)) break
      if (ink <= best.ink) best = { ink, y }
    }
    return best.y
  }
  return { ...l, y0: edge(Math.round(l.y0 * height), -1) / height, y1: (edge(Math.round(l.y1 * height) - 1, 1) + 1) / height }
}

/** 这块地方从哪里起印着东西；空着时没有。 */
export async function inked(file: PdfFile, page: number, { x0, x1, y0, y1 }: Line): Promise<number | null> {
  const { width, height, dark } = await inkOf(file, page)
  for (let x = Math.max(0, Math.round(x0 * width)); x < Math.min(width, x1 * width); x++) for (let y = Math.max(0, Math.round(y0 * height)); y < Math.min(height, y1 * height); y++) if (dark[y * width + x]) return x / width
  return null
}

/** 一页上哪些像素有墨。 */
export function inkOf(file: PdfFile, n: number) {
  const pages = inks.get(file) ?? new Map()
  inks.set(file, pages)
  let p = pages.get(n)
  if (!p) {
    p = (async () => {
      const page = await file.doc.getPage(n)
      const viewport = page.getViewport({ scale: INK })
      const canvas = document.createElement('canvas')
      const width = (canvas.width = Math.ceil(viewport.width))
      const height = (canvas.height = Math.ceil(viewport.height))
      await page.render({ canvas, viewport } as any).promise
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height)
      const dark = new Uint8Array(width * height)
      for (let i = 0; i < dark.length; i++) dark[i] = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] < 560 ? 1 : 0
      return { width, height, dark }
    })()
    pages.set(n, p)
  }
  return p
}

const sheets = new WeakMap<PdfFile, Map<number, Promise<Sheet>>>()

/** 一页上转过的地方和画着的图；drawn 是图里可能没有字，也要看。整页都是横排的，SyncTeX 的位置不用换算，没有它。 */
export async function pageOf(file: PdfFile, n: number, drawn = false): Promise<Page> {
  const { items, level, askew } = (await file.index).pages[n - 1]
  if (!drawn && !askew && items.length === level.length) return { items }
  const pages = sheets.get(file) ?? new Map<number, Promise<Sheet>>()
  sheets.set(file, pages)
  const p = pages.get(n) ?? Promise.all([file.doc.getPage(n), file.doc.getMetadata()]).then(([page, { info }]) => artwork(page, n, items, /dvipdfmx/.test((info as any).Producer)))
  pages.set(n, p)
  p.catch(() => pages.delete(n))
  return { items, sheet: await p }
}

async function artwork(page: PDFPageProxy, n: number, items: Item[], dvi: boolean): Promise<Sheet> {
  const { OPS, Util } = pdfjsLib as any
  const { fnArray, argsArray } = await page.getOperatorList()
  const { width, height, transform } = page.getViewport({ scale: 1 })
  // 从没有转过的纸的左上角往下量
  const [left, , , top] = page.view
  const view: number[] = Util.transform(transform, [1, 0, 0, -1, left, top])
  const turns: number[][] = []
  const starts: Start[] = []
  const pictures: Sheet['pictures'] = []
  const put = (m: number[], [x0, y0, x1, y1]: number[]) => {
    const p = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [(m[0] * x + m[2] * y + m[4]) / width, (m[1] * x + m[3] * y + m[5]) / height])
    const [xs, ys] = [p.map((q) => q[0]), p.map((q) => q[1])]
    pictures.push({ turn, page: n, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) })
  }
  let [m, turn] = [transform as number[], view]
  let line: number[] = []
  const saved: [number[], number[]][] = []
  let depth = 0
  fnArray.forEach((fn: number, i: number) => {
    const args = argsArray[i]
    if (fn === OPS.save) saved.push([m, turn])
    else if (fn === OPS.restore) [m, turn] = saved.pop() ?? [m, turn]
    else if (fn === OPS.transform) {
      // dvipdfmx 把转动和转轴写成一个变换；光倒过来的，是 pgf 倒两次，好把原点移回去
      const next = !depth && !(dvi && !args[4] && !args[5]) && pivot(turn, m, args)
      if (next) turns.push((turn = next))
      m = Util.transform(m, args)
    } else if (fn === OPS.beginText || fn === OPS.setTextMatrix || fn === OPS.moveText || fn === OPS.setLeadingMoveText) {
      line = fn === OPS.setTextMatrix ? args[0] : fn === OPS.beginText ? [1, 0, 0, 1, 0, 0] : Util.transform(line, [1, 0, 0, 1, ...args])
      const [dx, dy, , , x, y] = Util.transform(m, line)
      starts.push({ x, y, dx, dy, turn })
    }
    // 带透明度的图，外框记在这里
    else if (fn === OPS.beginGroup) {
      const { matrix, bbox } = args[0]
      if (!depth && bbox) put(matrix ? Util.transform(m, matrix) : m, bbox)
    } else if (fn === OPS.paintFormXObjectBegin) {
      saved.push([m, turn])
      if (args[0]) m = Util.transform(m, args[0])
      if (!depth++ && args[1]) put(m, args[1])
    } else if (fn === OPS.paintFormXObjectEnd) {
      depth--
      ;[m, turn] = saved.pop() ?? [m, turn]
    } else if (!depth && (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject)) put(m, [0, 0, 1, 1])
  })
  return { size: [width, height], view, turns, own: written(items, starts, [width, height], view), pictures }
}

/** 一行字从 l.x1 到 x1 这一截和上一行之间，墨最少的地方。 */
export async function between(file: PdfFile, page: number, l: Line, x1: number): Promise<number> {
  const { width, height, dark } = await inkOf(file, page)
  const em = l.y1 - l.y0
  let best = { ink: Infinity, y: 0 }
  // 从大写字母的顶边往上找
  for (let y = Math.round((l.y0 + 0.04 * em) * height); y >= (l.y0 - 0.3 * em) * height; y--) {
    let ink = 0
    for (let x = Math.round(l.x1 * width); x < Math.min(width, x1 * width); x++) ink += dark[y * width + x] ? 1 : 0
    if (ink < best.ink) best = { ink, y }
  }
  return best.y / height
}

/** 多数的行在哪里起止，哪里就是正文的边。一页满是图表时自己看不出来，版心一样的各页一起数。 */
const margins = new WeakMap<TextIndex, Map<string, [number, number]>>()
function edgesOf(index: TextIndex, page: number, from: number, to: number): [number, number] {
  const known = margins.get(index) ?? new Map<string, [number, number]>()
  margins.set(index, known)
  const id = `${page % 2} ${from}`
  let hit = known.get(id)
  if (!hit) {
    const items = index.pages.flatMap((p, i) => ((page - 1 - i) % 2 ? [] : p.level)).filter((it) => /\p{L}{2}|\p{Script=Han}/u.test(it.str) && it.x > from && it.x + it.w < to)
    const edge = (at: number[], side: 1 | -1) => {
      const count = new Map<number, number>()
      for (const x of at) count.set(Math.round(x * 200), (count.get(Math.round(x * 200)) ?? 0) + 1)
      const many = 0.2 * Math.max(...count.values())
      return (Math.min(...[...count].flatMap(([x, n]) => (n >= many ? [x * side] : []))) * side) / 200
    }
    known.set(id, (hit = items.length ? [edge(items.map((it) => it.x), 1), edge(items.map((it) => it.x + it.w), -1)] : [from, to]))
  }
  return hit
}
/** 一块所在的一栏，从哪里到哪里；跨着两栏的算整页。中间空着一道，从右边那处起头的行又比印到这一道里的多，才是两栏。 */
export async function columnOf(file: PdfFile, { page, lines: [l] }: Region): Promise<[number, number]> {
  const index = await file.index
  const [whole, left, right] = [edgesOf(index, page, 0, 1), edgesOf(index, page, -0.01, 0.51), edgesOf(index, page, 0.49, 1.01)]
  const rows = (test: (it: Item) => boolean) => new Set(index.pages[page - 1].level.filter((it) => it.str.trim() && test(it)).map((it) => Math.round(it.y * 200))).size
  const split = right[0] - left[1] > 0.01 && rows((it) => Math.abs(it.x - right[0]) < 0.005) > Math.max(4, rows((it) => it.x < right[0] - 0.005 && it.x + it.w > left[1] + 0.005))
  if (!split || (l.x0 < 0.49 && l.x1 > 0.51)) return whole
  return l.x0 < 0.49 ? left : right
}

/** 一块占着的几行上，这一栏里还印着的字：tag 是公式的编号，就是顶着栏边的括号，也可能已经框在里面；near 是框外别的字，said 是其中的词：一截里可能有几个词在框内。 */
export async function besides(file: PdfFile, r: Region): Promise<{ tag?: Item; near: Item[]; said: string }> {
  const [l] = r.lines
  const [[from, to], index] = await Promise.all([columnOf(file, r), file.index])
  const row = index.pages[r.page - 1].level.filter((it) => it.str.trim() && it.y + it.h / 2 > l.y0 && it.y + it.h / 2 < l.y1)
  const tag = row.find((it) => /^\([\w.]{1,9}\)$/.test(it.str.trim()) && Math.min(Math.abs(it.x + it.w - to), Math.abs(it.x - from)) < 0.007)
  const mid = (it: Item) => it.x + it.w / 2
  const own = new Set([r, ...(tag ? [{ page: r.page, lines: [{ x0: tag.x, x1: tag.x + tag.w, y0: l.y0, y1: l.y1 }] }] : [])].flatMap((q) => index.inside(q)))
  return {
    tag,
    near: row.filter((it) => it !== tag && mid(it) > from && mid(it) < to && (mid(it) < l.x0 || mid(it) > l.x1)),
    said: index.inside({ page: r.page, lines: [{ ...l, x0: from - 0.01, x1: to + 0.01 }] }).filter((i) => !own.has(i)).map((i) => index.words[i]).join(' '),
  }
}

/** 各页上的外框，连同表格上下的横线。apart 是两栏各框各的。 */
export async function enclose(file: PdfFile, regions: Region[], apart = false): Promise<Region[]> {
  const pages = new Map<number, Record<string, Box>>()
  for (const { page, lines } of regions) {
    const half = apart && file.edges[page - 1]?.columns
    const side = !half ? '' : lines.every((l) => l.x1 < 0.51) ? 'l' : lines.every((l) => l.x0 > 0.49) ? 'r' : ''
    const own = pages.get(page) ?? {}
    pages.set(page, own)
    for (const l of lines.flatMap((l): Box[] => [l, ...(l.odd ?? [])])) own[side] = own[side] ? both(own[side], l) : both(l, l)
  }
  const all = await Promise.all(
    [...pages].sort(([a], [b]) => a - b).map(async ([page, own]) => {
      const [{ width, height, dark }, index] = await Promise.all([inkOf(file, page), file.index])
      const across = (a: Box, b: Box) => {
        const [x0, x1] = [Math.floor(0.47 * width), Math.ceil(0.53 * width)]
        for (let y = Math.floor(Math.max(a.y0, b.y0) * height); y < Math.min(a.y1, b.y1) * height; y++) {
          let x = x0
          while (x < x1 && dark[y * width + x]) x++
          if (x === x1) return true
        }
        return false
      }
      // 横线跨过正中的，左右两块是一张通栏的表格
      const near = joined([own.l, own.r, own['']].filter(Boolean), (a, b) => a.y0 < b.y1 && b.y0 < a.y1 && ((a.x0 < b.x1 && b.x0 < a.x1) || across(a, b)))
      const boxes = near.map((b) => {
        const [x0, x1, y0, y1] = [b.x0 * width, b.x1 * width, b.y0 * height, b.y1 * height]
        const reach = 14 * INK
        const out = { x0, x1, y0, y1 }
        // 横线管着挨着它的那一行：中间隔着别的字的，不是这里的
        const rows = index.pages[page - 1].level.filter((it) => it.str.trim() && it.x < b.x1 && it.x + it.w > b.x0)
        const low = Math.max(0, y0 - reach, ...rows.map((it) => (it.y + 0.75 * it.h) * height).filter((y) => y < y0))
        const high = Math.min(height, y1 + reach, ...rows.map((it) => (it.y + 0.25 * it.h) * height).filter((y) => y > y1))
        for (let y = Math.floor(low); y < high; y++)
          for (let x = 0, from = -1; x <= width; x++) {
            const ink = x < width && dark[y * width + x]
            if (ink && from < 0) from = x
            if (ink || from < 0) continue
            // 够长、又在这一栏里的才是表格的横线
            if (x - from > 0.4 * (x1 - x0) && Math.min(x, x1) - Math.max(from, x0) > 0.8 * (x - from)) {
              const [a, b] = [from, x]
              const share = (at: number) => {
                let n = 0
                if (at >= 0 && at < height) for (let i = a; i < b; i++) n += dark[at * width + i] ? 1 : 0
                return n / (b - a)
              }
              if ((y >= y0 && y < y1) || owned(share, y, y < y0 ? -1 : 1, 2 * reach)) {
                out.x0 = Math.min(out.x0, from)
                out.x1 = Math.max(out.x1, x)
                out.y0 = Math.min(out.y0, y)
                out.y1 = Math.max(out.y1, y + 1)
              }
            }
            from = -1
          }
        const pad = Math.round(1.5 * INK)
        // 上下留一点空白，碰到相邻的文字为止
        const blank = (y: number) => {
          if (y < 0 || y >= height) return false
          for (let x = Math.max(0, Math.floor(out.x0)); x < Math.min(width, out.x1); x++) if (dark[y * width + x]) return false
          return true
        }
        let [top, bottom] = [Math.floor(out.y0), Math.ceil(out.y1)]
        // 上伸和下伸的笔画也算进来；积分号一类长出一大截的，从框里面顺着笔画跟到头，邻行刚好碰着边的字不跟
        const ends = (y: number, step: number) => {
          const near = Math.floor(3.5 * INK)
          for (let n = 0; n <= near; n++) if (blank(y + n * step)) return n * step
          const row = (y: number) => Array.from({ length: width }, (_, x) => x >= out.x0 && x < out.x1 && !!dark[y * width + x])
          let own = row(y - near * step)
          for (let n = 1 - near; n <= reach; n++) {
            const next = row(y + n * step)
            const met = next.map((ink, x) => ink && (own[x - 1] || own[x] || own[x + 1]))
            for (let x = 1; x < width; x++) met[x] ||= next[x] && met[x - 1]
            for (let x = width - 2; x >= 0; x--) met[x] ||= next[x] && met[x + 1]
            if (!met.includes(true)) return Math.max(0, n) * step
            own = met
          }
          return 0
        }
        top += ends(top - 1, -1)
        bottom += ends(bottom, 1)
        out.y0 = Math.min(out.y0, top)
        out.y1 = Math.max(out.y1, bottom)
        while (out.y0 - top < pad && blank(top - 1)) top--
        while (bottom - out.y1 < pad && blank(bottom)) bottom++
        return { x0: (out.x0 - pad) / width, x1: (out.x1 + pad) / width, y0: top / height, y1: bottom / height }
      })
      // 先左栏后右栏，各自从上到下
      return joined(boxes, (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 4 * pad(width) && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0).sort((a, b) => Number(a.x0 > 0.49) - Number(b.x0 > 0.49) || a.y0 - b.y0).map((l) => ({ page, lines: [l] }))
    })
  )
  return all.flat()
}
/** 另起一行的公式占着整栏：新旧两版都从栏的一边框到另一边，换上去的才还在它原来的左右。旁边印着别的字的不动。 */
export async function lined(file: PdfFile, regions: Region[]): Promise<Region[]> {
  return Promise.all(
    regions.map(async (r) => {
      const [l] = r.lines
      const [[left, right], { width, height, dark }] = await Promise.all([columnOf(file, r), inkOf(file, r.page)])
      /** 这几行里，从 x0 到 x1 有没有墨。 */
      const marks = (x0: number, x1: number) =>
        Array.from({ length: Math.round((l.y1 - l.y0) * height) }, (_, k) => {
          const y = (Math.round(l.y0 * height) + k) * width
          for (let x = Math.max(0, Math.round(x0 * width)); x < Math.min(width, x1 * width); x++) if (dark[y + x]) return true
          return false
        })
      const [own, before, after] = [marks(l.x0, l.x1), marks(left, l.x0), marks(l.x1, right)]
      const [from, to] = [own.indexOf(true), own.lastIndexOf(true)]
      const beside = own.map((_, k) => before[k] || after[k])
      if (from < 0 || beside.slice(from, to + 1).includes(true)) return r
      // 上下留的空白里，旁边那一段可能有邻行伸进来的一点，收到那里为止
      const [top, bottom] = [beside.lastIndexOf(true, from) + 1, beside.indexOf(true, to)]
      return { ...r, lines: [{ x0: Math.min(left, l.x0), x1: Math.max(right, l.x1), y0: l.y0 + top / height, y1: bottom < 0 ? l.y1 : l.y0 + bottom / height }] }
    })
  )
}

/** 框里各行的词，从上到下，连同每行的上下边。 */
export async function rowsIn(file: PdfFile, region: Region): Promise<{ words: string[]; y0: number; y1: number }[]> {
  const index = await file.index
  const out: { words: string[]; y0: number; y1: number }[] = []
  for (const i of index.inside(region)) {
    if (index.turned(i)) continue
    const { y, h } = index.spot(i)
    const row = out.find((r) => Math.min(r.y1, y + h) - Math.max(r.y0, y) > 0.5 * Math.min(h, r.y1 - r.y0))
    if (row) (row.words.push(index.words[i]), (row.y0 = Math.min(row.y0, y)), (row.y1 = Math.max(row.y1, y + h)))
    else out.push({ words: [index.words[i]], y0: y, y1: y + h })
  }
  return out.sort((a, b) => a.y0 - b.y0)
}

/** 在两行之间的空白处切开：留下面的，或者上面的。没有空白就不切。 */
export async function cutBetween(file: PdfFile, { page, lines: [l] }: Region, upper: number, lower: number, below: boolean): Promise<Region | null> {
  const { width, height, dark } = await inkOf(file, page)
  const blank = (y: number) => {
    for (let x = Math.max(0, Math.floor(l.x0 * width)); x < Math.min(width, l.x1 * width); x++) if (dark[y * width + x]) return false
    return true
  }
  const pad = Math.round(1.5 * INK)
  const [from, to] = [Math.floor(Math.min(upper, lower) * height) - pad, Math.ceil(Math.max(upper, lower) * height) + pad]
  let best = [0, 0]
  for (let y = Math.max(0, from), open = -1; y <= Math.min(height, to); y++) {
    const free = y < Math.min(height, to) && blank(y)
    if (free && open < 0) open = y
    if (free || open < 0) continue
    if (y - open > best[1] - best[0]) best = [open, y]
    open = -1
  }
  if (best[1] === best[0]) return null
  return { page, lines: [below ? { ...l, y0: Math.max(best[0], best[1] - pad) / height } : { ...l, y1: Math.min(best[1], best[0] + pad) / height }] }
}
/** 两块之间留的空白叠着一点的不算。 */
const pad = (width: number) => (1.5 * INK) / width

/** 末行右边空着时，一直算到这一栏的边缘：改写后的文字可以多排几个字。居中的几行两边都算。 */
export async function widen(file: PdfFile, regions: Region[]): Promise<Region[]> {
  const r = regions.at(-1)
  const l = r?.lines.at(-1)
  if (!r || !l) return regions
  const index = await file.index
  const column = regions.length === 1 ? centred(file, index, r) : null
  if (column) {
    const { width, height, dark } = await inkOf(file, r.page)
    const clear = r.lines.every((k) => {
      for (let y = Math.floor(k.y0 * height); y < k.y1 * height; y++) for (let x = Math.floor(column[0] * width); x < column[1] * width; x++) if (dark[y * width + x] && (x < k.x0 * width - 2 * INK || x > k.x1 * width + 2 * INK)) return false
      return true
    })
    const [x0, x1] = clear ? column : [Math.min(...r.lines.map((k) => k.x0)), Math.max(...r.lines.map((k) => k.x1))]
    return [{ ...r, lines: r.lines.map((k) => ({ ...k, x0, x1 })) }]
  }
  const most = Math.max(...r.lines.map((x) => x.x1))
  const count = new Map<number, number>()
  for (const it of index.pages[r.page - 1].level) if (it.str.trim()) count.set(Math.round((it.x + it.w) * 200), (count.get(Math.round((it.x + it.w) * 200)) ?? 0) + 1)
  // 齐行的几行都到这里为止
  const limit = file.edges[r.page - 1]?.columns && l.x0 < 0.49 && most < 0.51 ? 0.51 : 1
  const edges = [...count].filter(([x, n]) => n > 3 && x / 200 > most - 0.004 && x / 200 < limit).sort((a, b) => (r.lines.length > 1 ? a[0] - b[0] : b[1] - a[1])).map(([x]) => x / 200)
  const { width, height, dark } = await inkOf(file, r.page)
  const clear = (x1: number) => {
    for (let y = Math.floor(l.y0 * height); y < l.y1 * height; y++) for (let x = Math.ceil(l.x1 * width + 2 * INK); x < Math.min(width, x1 * width); x++) if (dark[y * width + x]) return false
    return true
  }
  // 没有认出是两栏的，最多行到头的可能是另一栏的边
  const x1 = [...edges, most].find(clear) ?? l.x1
  // 紧接着还有句号的，后面不是空的
  if ((x1 - l.x1) * width < 4 * INK || index.tight(r.page, l, true) > 0) return regions
  return [...regions.slice(0, -1), { ...r, lines: [...r.lines.slice(0, -1), { ...l, x1 }] }]
}

/** 句子从行中间开始或结束时，把边界移到页面上两个字之间真正的空隙，不碰相邻的句子。 */
export async function snap(file: PdfFile, regions: Region[]): Promise<Region[]> {
  if (sideways(regions)) return regions
  const index = await file.index
  const move = async (page: number, l: Region['lines'][number], end: boolean): Promise<number> => {
    const { width, height, dark } = await inkOf(file, page)
    // 后面紧接着的句号、脚注编号不是这段的：停在两个字之间，不去找更宽的空白
    const tight = index.tight(page, l, end) * width
    const em = (l.y1 - l.y0) * height
    let at = (end ? l.x1 : l.x0) * width
    const [top, bottom] = [Math.round(l.y0 * height), Math.round(l.y1 * height)]
    const reach = 0.7 * em + (tight < 0.7 * em ? tight : 0)
    const [from, to] = [Math.max(0, Math.round(at - reach)), Math.min(width, Math.round(at + reach))]
    const gaps: [number, number][] = []
    for (let x = from, open = -1; x <= to; x++) {
      let ink = x === to
      for (let y = top; y < bottom && !ink; y++) ink = dark[y * width + x] > 0
      if (!ink && open < 0) open = x
      if (!ink || open < 0) continue
      gaps.push([open, x])
      open = -1
    }
    // 字宽是估的，句号后面的空白是看得见的：从那里往回量
    if (tight && tight < 0.7 * em) {
      const wide = gaps.filter(([a, b]) => b - a > 0.15 * em).map(([a, b]) => (end ? a - tight : b + tight)).sort((p, q) => Math.abs(p - at) - Math.abs(q - at))[0]
      if (Math.abs(wide - at) < 0.35 * em) at = wide
    }
    // 两个字挨得没有空隙时留在原处，不越过外面那个字
    let best = { score: tight ? -0.1 * em : -Infinity, x: at }
    for (const [a, b] of gaps) {
      const gap = b - a
      const score = (tight ? 0 : Math.min(gap, 0.5 * em)) - 0.5 * Math.max(0, a - at, at - b)
      const side = Math.min(gap / 2, 0.06 * em)
      if (gap >= (tight ? 0.02 : 0.06) * em && score > best.score && !(tight && (end ? a - at : at - b) > 0.1 * em)) best = { score, x: end ? a + side : b - side }
    }
    return best.x / width
  }
  const out = regions.map((r) => ({ ...r, lines: r.lines.map((l) => ({ ...l })) }))
  const [first, last] = [out[0], out.at(-1)]
  if (!first || !last) return out
  const [a, b] = [first.lines[0], last.lines.at(-1)!]
  const [x0, x1] = await Promise.all([move(first.page, a, false), move(last.page, b, true)])
  a.x0 = x0
  b.x1 = x1
  return out
}

export function regionsToRects(regions: Region[]): Rect[] {
  return regions.flatMap((r) => r.lines.map((l) => ({ page: r.page, x: l.x0, y: l.y0, w: l.x1 - l.x0, h: l.y1 - l.y0 })))
}

export function rectsToRegions(rects: Rect[]): Region[] {
  const out: Region[] = []
  for (const r of rects) {
    const line = { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h }
    const last = out.at(-1)
    const prev = last?.lines.at(-1)
    if (last && prev && last.page === r.page && line.y0 > prev.y0 && line.y0 - prev.y1 < 2 * r.h) last.lines.push(line)
    else out.push({ page: r.page, lines: [line] })
  }
  return out
}

/** 把几行文字的外缘连成一条圆角折线（单位：pt）。上下留得少，相邻两行的框不会叠在一起。 */
export function outline(region: Region, [pw, ph]: [number, number], side = 1.8, pad = 1.2, radius = 4): string {
  if (region.lines.some((l) => l.turned)) return region.lines.map((l) => polygon(box(l.x0 * pw - side, l.y0 * ph - pad, l.x1 * pw + side, l.y1 * ph + pad), radius)).join('')
  const ls = region.lines.map((l) => {
    // 整个在这一行上面、下面的分子、分母、上下限也框进来
    const all = [l, ...(l.odd ?? []).filter((o) => (o.y0 + o.y1) / 2 < l.y0 || (o.y0 + o.y1) / 2 > l.y1)]
    return { x0: l.x0 * pw - side, x1: l.x1 * pw + side, y0: Math.min(...all.map((o) => o.y0)) * ph, y1: Math.max(...all.map((o) => o.y1)) * ph }
  })
  if (ls.length === 1) return polygon(box(ls[0].x0, ls[0].y0 - pad, ls[0].x1, ls[0].y1 + pad), radius)
  const [first, last] = [ls[0], ls.at(-1)!]
  const out = beside(ls)
  const [near, far] = [out[0], out.at(-1)!]
  // 首行缩进、末行没有排满的，照它自己的
  if (first.x0 - near.x0 >= 8) out[0] = { ...near, x0: first.x0 }
  if (far.x1 - last.x1 >= 8) out[out.length - 1] = { ...out.at(-1)!, x1: last.x1 }
  const [top, bottom] = [first.y0 - pad, last.y1 + pad]
  if (ls.length === 2 && out[1].x1 <= out[0].x0) return polygon(box(out[0].x0, top, out[0].x1, (first.y1 + last.y0) / 2), radius) + polygon(box(out[1].x0, (first.y1 + last.y0) / 2, out[1].x1, bottom), radius)
  const [right, left]: [number, number][][] = [[[out[0].x1, top]], [[out[0].x0, top]]]
  for (let i = 1; i < ls.length; i++) {
    const y = (ls[i - 1].y1 + ls[i].y0) / 2
    if (out[i].x1 !== out[i - 1].x1) right.push([out[i - 1].x1, y], [out[i].x1, y])
    if (out[i].x0 !== out[i - 1].x0) left.push([out[i - 1].x0, y], [out[i].x0, y])
  }
  return polygon([...right, [out.at(-1)!.x1, bottom], [out.at(-1)!.x0, bottom], ...left.reverse()], radius)
}

/** 各行的左右外缘：都取最宽的；绕着旁边的图表排窄了的几行，另取它们自己的。 */
function beside(ls: { x0: number; x1: number }[]): { x0: number; x1: number }[] {
  /** 最外面一直齐到哪里：排满的几行两边是齐的，差一大截的是绕着排的。 */
  const flush = (list: typeof ls) => {
    const [x0, x1] = [Math.min(...list.map((l) => l.x0)), Math.max(...list.map((l) => l.x1))]
    return { x0, x1, even: list.filter((l) => l.x0 - x0 < 2).length > 2 && list.filter((l) => x1 - l.x1 < 2).length > 2 }
  }
  let best = { k: 0, area: Infinity }
  for (let k = 3; k < ls.length - 2; k++) {
    const [a, b] = [flush(ls.slice(0, k)), flush(ls.slice(k))]
    const area = k * (a.x1 - a.x0) + (ls.length - k) * (b.x1 - b.x0)
    if (a.even && b.even && Math.abs(a.x0 - b.x0) + Math.abs(a.x1 - b.x1) > 40 && area < best.area) best = { k, area }
  }
  if (best.k) return [...beside(ls.slice(0, best.k)), ...beside(ls.slice(best.k))]
  const { x0, x1 } = flush(ls)
  return ls.map(() => ({ x0, x1 }))
}

const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

function polygon(p: [number, number][], radius: number): string {
  let d = ''
  p.forEach((cur, i) => {
    const prev = p[(i + p.length - 1) % p.length]
    const next = p[(i + 1) % p.length]
    const toward = (q: [number, number]) => {
      const len = Math.hypot(q[0] - cur[0], q[1] - cur[1]) || 1
      const t = Math.min(radius, len / 2) / len
      return `${(cur[0] + (q[0] - cur[0]) * t).toFixed(2)} ${(cur[1] + (q[1] - cur[1]) * t).toFixed(2)}`
    }
    d += `${i ? 'L' : 'M'}${toward(prev)}Q${cur[0].toFixed(2)} ${cur[1].toFixed(2)} ${toward(next)}`
  })
  return d + 'Z'
}

/** 页面的一块；pin 是要圈出的一点。 */
export async function cropPng(file: PdfFile, r: Rect, pin?: { x: number; y: number }): Promise<Uint8Array> {
  const page = await file.doc.getPage(r.page)
  const [pw, ph] = file.sizes[r.page - 1]
  const scale = Math.min(3, 1600 / (r.w * pw))
  const viewport = page.getViewport({ scale, offsetX: -r.x * pw * scale, offsetY: -r.y * ph * scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(r.w * pw * scale)
  canvas.height = Math.ceil(r.h * ph * scale)
  // 为屏幕画的要等下一帧，窗口藏起来时等不到
  await page.render({ canvas, viewport, intent: 'print' } as any).promise
  if (pin) {
    const g = canvas.getContext('2d')!
    g.lineWidth = 3 * scale
    g.strokeStyle = '#ff3b30'
    g.beginPath()
    g.arc((pin.x - r.x) * pw * scale, (pin.y - r.y) * ph * scale, 11 * scale, 0, 2 * Math.PI)
    g.stroke()
  }
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
  return new Uint8Array(await blob!.arrayBuffer())
}

/** 页面上画的东西：横线，和有底色的一块。 */
export interface Drawn {
  x: number
  y: number
  w: number
  h: number
  kind: 'rule' | 'fill'
}

/** 一页上的横线和底色：盖译文、分开页面时让开它们。 */
export async function drawnOn(page: PDFPageProxy): Promise<Drawn[]> {
  const { width, height, transform } = page.getViewport({ scale: 1 })
  const { fnArray, argsArray } = await page.getOperatorList()
  const { OPS, Util } = pdfjsLib
  const fills = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]
  const out: Drawn[] = []
  const kept: [number[], number][] = []
  let [m, line]: [number[], number] = [transform, 1]
  fnArray.forEach((f, i) => {
    const a = argsArray[i]
    if (f === OPS.save) kept.push([m, line])
    else if (f === OPS.restore) [m, line] = kept.pop() ?? [transform, 1]
    else if (f === OPS.transform) m = Util.transform(m, a)
    else if (f === OPS.setLineWidth) line = a[0]
    else if (f === OPS.constructPath && a[2]) {
      const [x0, y0, x1, y1] = a[2]
      const at = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
      const [[px, py], [qx, qy]] = [at(x0, y0), at(x1, y1)]
      const [w, h] = [Math.abs(qx - px), Math.abs(qy - py)]
      const filled = fills.includes(a[0])
      if (!filled && a[0] === OPS.endPath) return
      // 描出来的线有自己的粗细
      const half = filled ? 0 : Math.max(0.2, (line * Math.hypot(m[2], m[3])) / 2)
      if (w > 12 && h + 2 * half < 2.5) out.push({ kind: 'rule', x: Math.min(px, qx) / width, y: (Math.min(py, qy) - half) / height, w: w / width, h: (h + 2 * half) / height })
      else if (filled && w > 12 && h > 8) out.push({ kind: 'fill', x: Math.min(px, qx) / width, y: Math.min(py, qy) / height, w: w / width, h: h / height })
    }
  })
  return out
}
