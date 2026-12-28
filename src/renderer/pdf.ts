import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { ALT, FOOTNOTE, type Marked, type Match, align, counterpart, everywhere, footed, lcs, once, plainTex, unset, words } from '../shared/text'
import type { Rect } from '../shared/types'
import { type Box, both, divided, joined, owned } from './boxes'
import { pdfjsLib } from './pdfjs'
import { TextLayerBuilder } from 'pdfjs-dist/web/pdf_viewer.mjs'

export { TextLayerBuilder }

export interface Item {
  str: string
  x: number
  y: number
  w: number
  h: number
  em: number
  /** 字体在这份 PDF 里的代号。 */
  font?: string
}

interface PageText {
  text: string
  /** 每个字符对应的 item 下标与其在 item 中的位置，-1 表示补入的空格。 */
  item: number[]
  at: number[]
  items: Item[]
}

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

interface Span {
  start: number
  end: number
  /** 两截之间夹着图表、页眉等：前一截到哪里，下一截从哪里起。bare 不算两边对不上的词，它们夹在 needle 的第 after 个词后面。 */
  gaps?: { end: number; start: number; bare?: { end: number; start: number; after: number } }[]
}

/** 估计页码时用几个词的词串。 */
const RUN = 4
/** 前后各看几个词；像到什么程度，不必再去别处找。 */
const BESIDE = 8
const SURE = 0.75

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

/** 句末紧跟着脚注的编号。 */
const NOTED = /[.!?。！？](?=\s?(?:\d{1,3}|[a-z])?(?:\s|$))/
/** 一句话的末尾；省略号里的点和 et al. 不算。 */
const STOP = /(?<!\.\s?|\bal)[.!?](?=\s|$)(?!\s*[.,;])|[。！？]/
/** 挨着的一串字，汉字一个一个地算。 */
const BEFORE = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+)\s*$/u
const AFTER = /^\s*([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+)/u
/** 印出来的公式拆成的词：字母、数字和它们的上下标；两个字母的常用词不算。 */
const symbols = (w: string) => !/\p{L}{3}|\p{Script=Han}/u.test(w) && !/^(?:am|an|as|at|be|by|do|go|he|if|in|is|it|me|my|no|of|on|or|so|to|up|us|we)$/.test(w)
/** 公式里只认得出数字：源码的 n_0 印成 n0。 */
const same = (word: string, own: string) => word === own || (/^\d+$/.test(own) && symbols(word) && word.endsWith(own))
/** 自己不印出字来的命令。 */
const SILENT = /\\(?:begin|end)\s*\{[^{}]*\}(?:\[[^\]]*\])?|\\(?:label|includegraphics|[hv]space\*?)\s*(?:\[[^\]]*\])?\{[^{}]*\}|\\(?:cmidrule|cline|hhline)\s*(?:\[[^\]]*\]|\([^)]*\))*\s*\{[^{}]*\}|\\(?:left|right|[bB]igg?[lrm]?|math[a-z]+|text[a-z]*|item|centering|(?:foot)?note(?:size|mark)?|scriptsize|tiny|small|normalsize|[lL]arge|LARGE|huge|Huge|(?:no)?indent|bf|it|em|tt|sc|rm|sf|(?:bf|it|sc|up|md|sl)(?:series|shape)|emph|underline|(?:sub)*(?:section|paragraph)|chapter|caption|title|par|hline|(?:top|mid|bottom)rule|mbox|hbox|q?quad|displaystyle|limits|[,;:! ])\*?(?![a-zA-Z])/g
/** 公式、引文、自定义的命令印出来大约有几个字。 */
const printed = (tex: string) => Math.min(160, unset(tex.replace(/(^|[^\\])%[^\n]*/g, '$1')).replace(/``|''/g, '"').replace(/\\\\\s*\[[^\]]*\]/g, '').replace(SILENT, '').replace(/\\[a-zA-Z]+\*?/g, 'x').replace(/[\s{}$^_~&\\[\]]/g, '').length)

/** 一份 PDF 的文字索引：词序列以及词到页面位置的映射。 */
export class TextIndex {
  readonly pages: PageText[]
  readonly words: string[] = []
  private page: number[] = []
  private from: number[] = []
  private to: number[] = []
  private first: number[] = []
  /** 每个词头一个字的中间，找位置时要反复问。 */
  private mid: [number, number][] = []

  constructor(pages: PageText[]) {
    this.pages = pages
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
    const row = this.pages[page - 1].items.filter((it) => it.str.trim() && it.x < l.x0 && Math.min(it.y + it.h, l.y1) - Math.max(it.y, l.y0) > 0.5 * Math.min(it.h, l.y1 - l.y0)).sort((a, b) => b.x - a.x)
    for (const it of row) {
      if (it.x + it.w < at - 0.04) return at
      at = Math.min(at, it.x)
    }
    return 0
  }

  /** 正文的左右边界，页从 1 起；零星靠外的文字不算。 */
  sides(page: number): [number, number] | null {
    const items = (this.pages[page - 1]?.items ?? []).filter((it) => it.str.trim())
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
      sizes.map(async ([pw, ph], i): Promise<PageText> => {
        const page = await doc.getPage(i + 1)
        const [vx, , , vy] = page.view
        const { items } = await page.getTextContent()
        const out: PageText = { text: '', item: [], at: [], items: [] }
        const push = (c: string, item: number, at: number) => {
          out.text += c
          for (let k = 0; k < c.length; k++) {
            out.item.push(item)
            out.at.push(at)
          }
        }
        for (const it of items as any[]) {
          if (it.str === undefined) continue
          const [a, b, c, d, e, f] = it.transform
          if (Math.abs(b) > Math.abs(a) * 0.1) continue
          const size = Math.hypot(c, d) || it.height
          if (it.str) {
            const id = out.items.length
            const next = { str: it.str, x: (e - vx) / pw, y: (vy - f - size * 0.76) / ph, w: it.width / pw, h: size / ph, em: it.width / size, font: it.fontName }
            // 上下隔开一整行就断开。行末断词后紧跟小字脚注的，按小字的行高算。
            const last = out.items.at(-1)
            if (last && /\S$/.test(out.text)) {
              const space = Math.max(next.y - last.y - last.h, last.y - next.y - next.h)
              if (space > (last.str.endsWith('-') ? next.h : Math.max(last.h, next.h))) push('\n', -1, 0)
            }
            out.items.push(next)
            for (let k = 0; k < it.str.length; k++) push(it.str[k], id, k)
          }
          if (it.hasEOL) {
            if (/[\p{L}]-$/u.test(out.text)) {
              // 行末连字符：去掉并与下一行相连
              out.text = out.text.slice(0, -1)
              out.item.pop()
              out.at.pop()
            } else push('\n', -1, 0)
          }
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
    return hit && this.regions(hit.start, hit.end, needle)
  }

  private marked: Marked | null = null
  private get marks(): Marked {
    return (this.marked ??= { words: this.words, once: once(this.words) })
  }

  /** 另一份 PDF 里 at 处的这段文字在这里的哪里：文中有好几处一样的，取旁边的文字也一样的那处。 */
  same(needle: string[], other: TextIndex, at: Region[], least = 0.5): Region[] | null {
    const i = other.start(at, needle[0])
    const hit = i === undefined || !needle.length ? null : counterpart(needle, i, other.marks, this.marks)
    return hit ? this.regions(hit.start, hit.end, needle) : this.find(needle, at[0]?.page, least)
  }

  /** 选中的文字从第几个词起：盖住一半以上的第一个，与引文开头一样的优先。 */
  private start(at: Region[], word?: string): number | undefined {
    const on = at.flatMap(({ page, lines }) => {
      const cover = (w: Region['lines'][number]) => Math.max(0, ...lines.filter((l) => l.y0 <= (w.y0 + w.y1) / 2 && l.y1 >= (w.y0 + w.y1) / 2).map((l) => Math.min(l.x1, w.x1) - Math.max(l.x0, w.x0)))
      const out: number[] = []
      for (let i = this.first[page - 1] ?? 0; i < (this.first[page] ?? 0); i++) {
        const own = this.strip(this.edge(i), this.edge(i, true)).flatMap((r) => r.lines)
        if (own.length && own.reduce((n, w) => n + cover(w) - (w.x1 - w.x0) / 2, 0) > 0) out.push(i)
      }
      return out
    })
    return on.find((i) => this.words[i] === word) ?? on[0]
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
    type Spotted = Match & { ids?: number[] }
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
    return hit?.ids ? this.pieced(needle, hit.ids, hit.ratio) : (hit ?? null)
  }

  /** 在源码位置说的几行里认出了 ids 这些词：漏说的补回来，夹在中间的图表、页眉隔开。 */
  private pieced(needle: string[], ids: number[], ratio: number): Span {
    const [first, last] = [ids[0], ids.at(-1)!]
    const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i)
    /** needle 的各个词对着这一串里的第几个。 */
    const paired = (list: number[]) => lcs(needle, list.map((i) => this.words[i]))
    const pair = last - first >= ids.length + 3 ? paired(ids) : []
    /** 对上的词里，这一串的第 k 个之前的最后一个和之后的头一个，各是 needle 的第几个。 */
    const between = (pair: number[], k: number) => [pair.findLastIndex((j) => j >= 0 && j < k), pair.findIndex((j) => j >= k)]
    // 漏说的几行字接得上原文，或者只是一条公式
    const missed = (k: number) => {
      const hole = range(ids[k - 1] + 1, ids[k])
      const said = hole.map((i) => this.words[i])
      if (hole.length < 4 || (this.page[ids[k - 1]] === this.page[ids[k]] && said.filter((w) => /\p{L}{3}|\p{Script=Han}/u.test(w)).length < 4)) return hole
      const [a, b] = between(pair, k)
      return lcs(needle.slice(a + 1, b < 0 ? undefined : b), said).filter((j) => j >= 0).length > said.length / 2 ? hole : []
    }
    // 行末的词有时记在下一行名下，两头再往外看一点
    const list = [...range(Math.max(0, first - needle.length), first), ...ids.flatMap((i, k) => [...(k ? missed(k) : []), i]), ...range(last + 1, Math.min(this.words.length, last + 1 + needle.length))]
    const all = align(needle, list.map((i) => this.words[i]))
    const own = all && all.ratio > ratio - 0.02 && list[all.start] <= last && list[all.end - 1] >= first && all.end - all.start < 1.5 * needle.length + 12 ? list.slice(all.start, all.end) : ids
    const whole = { start: own[0], end: own.at(-1)! + 1 }
    const parts = own.reduce<number[][]>((out, i, k) => (k && i - own[k - 1] <= 4 ? out.at(-1)!.push(k) : out.push([k]), out), [])
    if (parts.length < 2) return whole
    // 一个字也对不上的是页脚一类；孤零零的数字或字母也可能是页码、脚注号，得和原文的端点一样
    const to = paired(own), met = new Set(to)
    const kept = parts.filter((p, n) => p.some((k) => met.has(k)) && (p.length > 1 || !symbols(this.words[own[p[0]]]) || this.words[own[p[0]]] === (n ? needle.at(-1) : needle[0])))
    if (!kept.length) return whole
    return {
      start: own[kept[0][0]],
      end: own[kept.at(-1)!.at(-1)!] + 1,
      gaps: kept.slice(1).map((p, n) => {
        const [a, b] = between(to, p[0])
        const [end, start] = [own[kept[n].at(-1)!] + 1, own[p[0]]]
        return { end, start, ...(b === a + 1 && { bare: { end: own[to[a]] + 1, start: own[to[b]], after: a } }) }
      })
    }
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
      const [x, y] = (this.mid[i] ??= [it.x + it.w * portion(it, p.at[c] + 0.5), it.y + it.h / 2])
      if (lines.some((l) => x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1)) out.push(i)
    }
    return out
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

  /** 两个位置之间每一行的范围。 */
  strip(a: Spot, b: Spot): Region[] {
    const out: Region[] = []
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
        if (it?.str.trim()) {
          const l = { x0: it.x + it.w * portion(it, p.at[c]), x1: it.x + it.w * portion(it, this.until(p, it, d)), y0: it.y, y1: it.y + it.h }
          const last = lines.at(-1)
          if (last && Math.min(last.y1, l.y1) - Math.max(last.y0, l.y0) > 0.35 * Math.min(it.h, last.y1 - last.y0) && l.x0 > last.x0 - 0.01 && l.x0 - last.x1 < 0.12) {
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

  findTex(tex: string, near?: number, whole = false, exact = false, hint?: Hint): Region[] | null {
    const w = words(plainTex(tex))
    if (w.length < 3) {
      // 只写了一个网址的
      const link = /\\(?:url|nolinkurl|path|href)\s*\{((?:\\.|[^{}\\])*)\}/.exec(tex)
      const own = link ? words(link[1].replace(/\\(.)/g, '$1')) : []
      const list = own.map((x) => x.t)
      const hit = own.length > 3 ? this.span(list, near, 0.8, hint) : null
      // 开头的 https 和脚注的编号连在一起
      return hit && this.regions(hit.start, hit.end, list, own[Math.max(0, this.which(list, hit.start, 1))].s, 0, false, false, false, false, footed(tex))
    }
    // 脚注印在页脚，这里只占一个编号
    const noted = !footed(tex) && tex.replace(FOOTNOTE, '\0').trimEnd().endsWith('\0')
    if (!footed(tex)) tex = tex.replace(FOOTNOTE, (m) => ' '.repeat(m.length))
    tex = tex.replace(ALT, (m) => ' '.repeat(m.length))
    const needle = w.map((t) => t.t)
    // 整块另有范围的只要找得到的这几行，不估算两头还印了多少
    const shown = exact ? () => 0 : printed
    const hit = this.span(needle, near, 0.5, hint)
    if (!hit) return null
    // 两头是公式或引文时认不全，把它们一并框进来
    const listed = whole && /^\s*(?:\\begin\s*\{[^{}]*\}(?:\[[^\]]*\])?\s*)*\\item\b/.test(tex)
    let [a, z] = [this.which(needle, hit.start, 1), this.which(needle, hit.end - 1, -1)]
    /** 开头那个词外面套着的命令自己不印字。 */
    const opening = (s: string) => shown(s.replace(/(?:\\[a-zA-Z]+\*?\s*(?:\[[^\]]*\]\s*)?\{\s*)+$/, ''))
    const sized = (s: number, e: number) => {
      const tail = tex.slice(w[e - 1].e)
      return [s ? 0 : opening(tex.slice(0, w[0].s)), e < w.length ? 0 : shown(tail), e === w.length && ENDED.test(tail)] as const
    }
    // 一句话被页顶的图表隔开时，另外半句在上一页末尾或图表之后，中间可能隔着一整页图表
    const [page, last] = [this.page[hit.start], this.page[hit.end - 1]]
    let [lost, more] = [needle.slice(0, Math.max(0, a)), z < 0 ? [] : needle.slice(z + 1)]
    // 换页时断开的词，这边是一半，那边是另一半
    const [half, rest] = [this.words[hit.start - 1], this.words[hit.end]]
    if (lost.length && half?.length > 1 && this.page[hit.start - 1] === page && lost.at(-1) !== half && lost.at(-1)!.endsWith(half)) lost.push(lost.pop()!.slice(0, -half.length)), hit.start--
    if (more.length && rest?.length > 1 && this.page[hit.end] === last && more[0] !== rest && more[0].startsWith(rest)) (more[0] = more[0].slice(rest.length)), hit.end++
    const [low, high] = [this.first[Math.max(0, page - 2)], this.first[Math.min(this.pages.length, last + 2)]]
    let before = lost.length ? this.piece(lost, low, hit.start, true) : null
    let after = more.length ? this.piece(more, hit.end, high, false, ENDED.test(tex)) : null
    // 页眉页脚里碰巧有同样的一两个词，被当成了这句话的末尾或开头：退掉再找
    const pair = (more.length > 2 && !after) || (lost.length > 2 && !before) ? lcs(needle, this.words.slice(hit.start, hit.end)).flatMap((j, i) => (j < 0 ? [] : [[i, j + hit.start]])) : []
    for (let k = 1; k < 3 && pair.length > 2 * k + 3; k++) {
      const [[i, j], [, next]] = pair.slice(-1 - k)
      const [[, prev], [m, n]] = pair.slice(k - 1)
      if (more.length > 2 && !after && next > j + 1 && (after = this.piece(needle.slice(i + 1), j + 1, high, false, ENDED.test(tex)))) (more = needle.slice(i + 1)), (hit.end = j + 1), (z = i)
      if (lost.length > 2 && !before && n > prev + 1 && (before = this.piece(needle.slice(0, m), low, n, true))) (lost = needle.slice(0, m)), (hit.start = n), (a = m)
    }
    // 中间只隔着一条公式的，本来就连着
    if (after && this.page[after.start] === last && this.words.slice(hit.end, after.start).filter((x) => /\p{L}{3}|\p{Script=Han}/u.test(x)).length < 4) {
      hit.end = after.end
      after = null
      more = []
      z = needle.length - 1
    }
    const [lead, tail] = [tex.slice(0, w[a]?.s ?? 0), tex.slice(w[z]?.e ?? tex.length)]
    // 隔开处两边对不上的词，原文那里有引文或公式才是它的
    const gaps = (hit.gaps ?? []).map((g) => (g.bare && !/[\\$]/.test(tex.slice(w[g.bare.after].e, w[g.bare.after + 1].s)) ? g.bare : g)).filter((g) => hit.start < g.end && g.start < hit.end)
    const spans = [hit.start, ...gaps.map((g) => g.start)]
    return [
      ...(before ? this.regions(before.start, before.end, needle, sized(0, a)[0], shown(tex.slice(w[a - 1].e, w[a].s))) : []),
      ...spans.flatMap((start, i) => {
        const first = !i && !before
        const last = i === gaps.length && !after
        return this.regions(start, gaps[i]?.end ?? hit.end, needle, first ? opening(lead) : 0, last ? shown(tail) : 0, last && ENDED.test(tail), last && noted, first && listed, first && whole && /\\caption/.test(tex), first && footed(tex), gaps.length > 0)
      }),
      ...(after ? this.regions(after.start, after.end, needle, 0, sized(z + 1, w.length)[1], sized(z + 1, w.length)[2], noted) : [])
    ]
  }

  /** 页面上第 at 个词是 needle 的第几个；重复出现的词看它旁边的几个。 */
  private which(needle: string[], at: number, step: 1 | -1): number {
    let best = { i: -1, n: 0 }
    for (let i = 0; i < needle.length; i++) {
      if (needle[i] !== this.words[at]) continue
      let n = 1
      for (let k = 1; k < 5; k++) if (needle[i + k * step] !== undefined && needle[i + k * step] === this.words[at + k * step]) n++
      if (n > best.n || (n === best.n && step < 0)) best = { i, n }
    }
    return best.i
  }

  /** 这个词在一行的开头（或结尾）：同一栏里这一行的前面（后面）没有别的字，引文的编号不算。两栏之间最窄只有 0.025 左右。 */
  private outermost(i: number, end: boolean): boolean {
    const p = this.pages[this.page[i]]
    const c = end ? this.to[i] - 1 : this.from[i]
    const it = p.items[p.item[c]]
    if (!it) return false
    const x = it.x + it.w * portion(it, p.at[c] + (end ? 1 : 0))
    const rest = end ? it.str.slice(p.at[c] + 1) : it.str.slice(0, p.at[c])
    const same = p.items.filter((o) => o !== it && o.str.trim() && Math.abs(o.y + o.h / 2 - it.y - it.h / 2) < it.h / 2)
    if (!end) return !/[\p{L}\p{N}]/u.test(rest) && !same.some((o) => /[\p{L}\p{N}]/u.test(o.str) && o.x + o.w <= x + 0.002 && o.x + o.w > x - 0.022)
    let [line, to] = [rest, it.x + it.w]
    for (const o of same.filter((o) => o.x >= x - 0.002).sort((a, b) => a.x - b.x)) if (o.x < to + 0.022) (line += o.str), (to = o.x + o.w)
    return !/[\p{L}\p{N}]/u.test(line.replace(/\[[\d\s,;–-]+\]|\([^()]*\d{4}[a-z]?\)/g, ''))
  }

  /** 半句话在 [from, to) 里的位置：back 时要停在一行的末尾，否则要从一行的开头起。 */
  private piece(part: string[], from: number, to: number, back: boolean, stops = false): { start: number; end: number } | null {
    const fits = (s: number, e: number) => this.outermost(back ? e - 1 : s, back)
    const n = part.length
    // 只剩下数字和单个字母的，到处都有
    if (!part.some((w) => /\p{L}{2}|\p{Script=Han}/u.test(w))) return null
    const closed = (e: number) => /^[^\s\p{L}\p{N}]*[.!?。！？]/u.test(this.pages[this.page[e - 1]].text.slice(this.to[e - 1], this.to[e - 1] + 6))
    /** 从第 s 个词起逐个对上，到哪里为止；夹着的公式里的字母跳过。 */
    const follow = (s: number) => {
      let [e, skipped] = [s, 0]
      for (const w of part) {
        while (e < to && !same(this.words[e], w)) if (e === s || !symbols(this.words[e++]) || ++skipped > 2 * n + 8) return -1
        if (e++ >= to) return -1
      }
      return e
    }
    if (n > 1 || (stops && !back))
      for (let k = 0; k + n <= to - from; k++) {
        const s = back ? to - n - k : from + k
        const e = follow(s)
        if (e > 0 && fits(s, e) && (n > 1 || closed(e))) return { start: s, end: e }
      }
    if (n < 4) return null
    const hit = align(part, this.words, from, to)
    return hit && hit.ratio > 0.75 && fits(hit.start, hit.end) ? hit : null
  }

  /** 同一块地方里挨着的几个词。表格里有几行一样的，照源码里的次序认。 */
  within(regions: Region[], needle: string[], order?: { which: number; total: number }): Region[] | null {
    if (!needle.length) return null
    const list = this.held(regionsToRects(regions))
    const all = list.filter((i, k) => needle.every((w, n) => list[k + n] === i + n && this.words[i + n] === w))
    if (order) {
      const start = all[order.which]
      return all.length === order.total ? this.regions(start, start + needle.length, needle) : null
    }
    // 自成一行的才是标题，前面可以有编号；页眉里夹着的不算
    const own = all.find((i) => this.outermost(i, false) || (/^\d+$|^[a-z]$/.test(this.words[i - 1] ?? '') && this.outermost(i - 1, false)))
    return own === undefined ? null : this.strip(this.edge(own), this.edge(own + needle.length - 1, true))
  }

  /** 从 from 起往前或往后约 n 个字，按空白隔开的一串一串地取；碰到上一句的末尾为止。 */
  private reach(text: string, from: number, n: number, back: boolean): number {
    let at = from
    for (let left = n; left > 0; ) {
      const m = (back ? BEFORE : AFTER).exec(text.slice(back ? Math.max(0, at - 80) : at, back ? at : at + 80))
      if (!m || (back && !/\bal\.$/.test(m[1]) && /[\p{L}\p{N})\]][.!?:]$|[。！？]/u.test(m[1]))) break
      // 只差一点点时，够了
      if (left < n && (m[1].length > 2 * left + 6 || left < 0.15 * n)) break
      at += back ? -m[0].length : m[0].length
      left -= m[1].length
    }
    return at
  }

  /** head、tail 是两头还有大约几个字没有认出来；stops 是到句末为止，noted 是末尾带着脚注的编号，listed 是开头带着项目的编号，titled 是带着图表的编号，foot 是脚注自己的文字，不带编号，split 是隔成几截的一截，断开处可能是公式。 */
  private regions(start: number, end: number, needle: string[], head = 0, tail = 0, stops = false, noted = false, listed = false, titled = false, foot = false, split = false): Region[] {
    /** 对得上的词、全部的词、其中真正的词（不是公式里的字母）各有几个。 */
    type Row = Line & { odd: Line[]; hit: number; all: number; real: number }
    const blocks: { page: number; lines: Row[] }[] = []
    // 跨页时逐词对过，才知道哪几行是夹在中间的脚注、页眉
    const crosses = this.page[start] !== this.page[end - 1] && needle.length * (end - start) < 4e6
    const paired = crosses ? new Set(lcs(needle, this.words.slice(start, end)).map((j) => start + j)) : null
    const known = new Set(needle)
    const strange = (l: Row) => !l.hit && (l.real > 2 || (l.all === 1 && !l.real && l.x1 - l.x0 < 0.05))
    let i = start
    while (i < end) {
      const page = this.page[i]
      let j = i
      while (j < end && this.page[j] === page) j++
      const p = this.pages[page]
      let stop = this.to[j - 1]
      if (tail > 1 && j === end) {
        const m = stops ? (noted ? NOTED : STOP).exec(p.text.slice(stop, stop + 240)) : null
        stop = m && m.index < 4 * tail + 40 ? stop + m.index + 1 : this.reach(p.text, stop, tail, false)
      }
      while (stop < p.text.length && /[^\s\p{L}\p{N}]/u.test(p.text[stop])) stop++
      if (noted && j === end) stop += /^\s?(?:\d{1,3}|[a-z])(?=\s|$)/.exec(p.text.slice(stop, stop + 5))?.[0].length ?? 0
      let begin = this.from[i]
      if (head && i === start) begin = this.reach(p.text, begin, head, true)
      const mark = foot && i === start && begin < this.from[i] ? p.items[p.item[begin]] : null
      if (mark && /^\s*(?:\d{1,3}|\P{L})\s*$/u.test(mark.str) && mark.h < 0.85 * p.items[p.item[this.from[i]]].h) while (begin < this.from[i] && (p.items[p.item[begin]] === mark || /\s/.test(p.text[begin]))) begin++
      while (begin > 0 && /[“"'‘(（《「\[]/.test(p.text[begin - 1])) begin--
      if (listed && i === start) begin -= /(?:[^\s\p{L}\p{N}]|\(?(?:\d{1,2}|[a-z]|[ivx]{1,4})[.)])[^\S\n]*$/u.exec(p.text.slice(Math.max(0, begin - 7), begin))?.[0].length ?? 0
      if (titled && i === start) begin -= /(?:Fig(?:ure|\.)?|Table|Tab\.|Algorithm|[\u56fe\u5716\u8868])\s*[\w.-]+\s*[:.|：]?\s*$/i.exec(p.text.slice(Math.max(0, begin - 24), begin))?.[0].length ?? 0
      const lines: Row[] = []
      let word = i
      for (let c = begin; c < stop; ) {
        const id = p.item[c]
        if (id < 0) {
          c++
          continue
        }
        let d = c
        while (d < stop && p.item[d] === id) d++
        const it = p.items[id]
        const x0 = it.x + it.w * portion(it, p.at[c])
        const x1 = it.x + it.w * portion(it, this.until(p, it, d))
        let hit = 0
        let all = 0
        let real = 0
        while (word < j && this.from[word] < d) {
          all++
          if (paired ? paired.has(word) : known.has(this.words[word])) hit++
          if (/\p{L}{3}|\p{Script=Han}/u.test(this.words[word])) real++
          word++
        }
        const joins = (l?: Row) => !!l && Math.min(l.y1, it.y + it.h) - Math.max(l.y0, it.y) > 0.35 * Math.min(it.h, l.y1 - l.y0) && x0 > l.x0 - 0.01 && x0 - l.x1 < 0.12
        // 下标、分式里低下去的一截、根号自成一行，后面的字仍接在原来那行上
        if (it.str.trim() && !joins(lines.at(-1))) {
          const k = lines.findLastIndex((l, n) => n > lines.length - 5 && joins(l))
          const own = lines[k]
          if (own && lines.slice(k + 1).every((l) => (l.y1 - l.y0 < 0.85 * (own.y1 - own.y0) || (!l.real && l.x1 - l.x0 < 0.03)) && l.y0 < own.y1 && l.y1 > own.y0 && l.x1 < x0 + 0.02))
            for (const l of lines.splice(k + 1)) Object.assign(own, { hit: own.hit + l.hit, all: own.all + l.all, real: own.real + l.real, odd: [...own.odd, ...l.odd] })
        }
        const last = lines.at(-1)
        const bit = { x0, x1, y0: it.y, y1: it.y + it.h }
        if (last && joins(last)) {
          last.x1 = Math.max(last.x1, x1)
          if (it.str.trim()) last.odd.push(bit)
          // 重音符号的位置偏高，不撑高整行
          if (it.h > (last.y1 - last.y0) * 0.85 && /[\p{Lu}\p{Ll}\p{Lo}\p{N}]/u.test(it.str)) {
            last.y0 = Math.min(last.y0, it.y)
            last.y1 = Math.max(last.y1, it.y + it.h)
          }
          last.hit += hit
          last.all += all
          last.real += real
        } else if (it.str.trim()) lines.push({ ...bit, odd: [bit], hit, all, real })
        c = d
      }
      // 以分式开头的一行，分子先自成一行，并回它挨着的那一行
      for (let k = lines.length - 1; k > 0; k--) {
        const [small, own] = [lines[k - 1], lines[k]].sort((a, b) => a.y1 - a.y0 - (b.y1 - b.y0))
        const high = small.y1 - small.y0
        if (high > 0.85 * (own.y1 - own.y0) || Math.min(small.y1, own.y1) - Math.max(small.y0, own.y0) < 0.35 * high || small.x0 > own.x1 + 0.01 || small.x1 < own.x0 - 0.01) continue
        lines.splice(k - 1, 2, { ...own, x0: Math.min(small.x0, own.x0), x1: Math.max(small.x1, own.x1), odd: [...own.odd, ...small.odd], hit: own.hit + small.hit, all: own.all + small.all, real: own.real + small.real })
      }
      if (j < end) {
        const k = lines.findIndex((l, n) => n > lines.findLastIndex((x) => x.hit) && strange(l))
        if (k > 0) lines.length = k
      }
      if (i > start) {
        const first = lines.findIndex((l) => l.hit)
        lines.splice(0, lines.findLastIndex((l, n) => n < first && strange(l)) + 1)
      }
      // 句子后面接着的公式不会隔开一大截，那是页码
      if (tail && j === end && lines.length > 1 && strange(lines.at(-1)!) && lines.at(-1)!.all === 1 && lines.at(-1)!.y0 - lines.at(-2)!.y1 > 0.5 * (lines.at(-2)!.y1 - lines.at(-2)!.y0)) lines.pop()
      for (const l of lines) {
        const b = blocks.at(-1)
        const prev = b?.lines.at(-1)
        const near = b && prev && b.page === page && l.y0 > prev.y0 && l.y0 - prev.y1 < 2.5 * (prev.y1 - prev.y0) && l.x0 < prev.x1 + 0.35 && l.x1 > Math.min(...b.lines.map((x) => x.x0)) - 0.35
        if (near) b.lines.push(l)
        else blocks.push({ page, lines: [l] })
      }
      i = j
    }
    // 跨页、跨栏时夹在中间的页码、页眉与图表文字不属于这段话
    const sum = (b: (typeof blocks)[number], k: 'hit' | 'all' | 'real') => b.lines.reduce((n, l) => n + l[k], 0)
    const ours = blocks.map((b) => sum(b, 'hit') >= 2 && sum(b, 'hit') / Math.max(sum(b, 'hit'), sum(b, 'real')) > 0.4)
    // 上下都是这段话、中间没有别的文字，是段落里的公式
    const inner = (b: (typeof blocks)[number], i: number) => {
      const [p, n] = [ours.lastIndexOf(true, i), ours.indexOf(true, i)]
      if (p < 0 || n < 0 || blocks.slice(p + 1, n).some((x) => sum(x, 'real'))) return false
      const [up, down] = [blocks[p], blocks[n]]
      return up.page === b.page && down.page === b.page && up.lines[0].y0 < down.lines[0].y0 && b.lines.every((l) => l.y0 > up.lines[0].y0 - 0.01 && l.y1 < down.lines.at(-1)!.y1)
    }
    const kept = blocks.filter((b, i) => blocks.length === 1 || ours[i] || inner(b, i) || (split && !sum(b, 'real') && sum(b, 'all') > 1))
    return (kept.length ? kept : blocks).map((b) => ({
      page: b.page + 1,
      lines: b.lines.map(({ x0, x1, y0, y1, odd }) => {
        const out = odd.filter((o) => o.y0 < y0 - 0.1 * (y1 - y0) || o.y1 > y1 + 0.1 * (y1 - y0))
        return { x0, x1, y0, y1, ...(out.length && { odd: out }) }
      })
    }))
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
      const x = it.x + it.w * ((p.at[c] + 0.5) / it.str.length)
      const y = it.y + it.h / 2
      if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) {
        if (last >= 0 && c > last + 1 && !out.endsWith(' ')) out += ' '
        out += p.text[c]
        last = c
      }
    }
    return out.trim()
  }
}

export interface PdfFile {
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

/** 源码里一段话到句末了。 */
const ENDED = /[.!?。！？][\s}'"”’]*(?:\\(?:end|label)\{[^{}]*\}[\s}]*)*$/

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
  if (file.edges[page - 1]?.columns && (all[1] < 0.51 || all[0] > 0.49)) all[1] < 0.51 ? (right = Math.min(right, 0.49)) : (left = Math.max(left, 0.51))
  const middle = (left + right) / 2
  // 左边还有编号的标题，只是恰好一样宽
  const beside = (l: Line) => index.pages[page - 1].items.some((it) => it.str.trim() && it.x + it.w < l.x0 + 0.002 && it.x > left - 0.01 && Math.min(it.y + it.h, l.y1) - Math.max(it.y, l.y0) > 0.5 * (l.y1 - l.y0))
  const even = lines.every((l) => Math.abs((l.x0 + l.x1) / 2 - middle) < 0.012 && !beside(l))
  return even && lines.at(-1)!.x0 - left > 0.012 && right - lines.at(-1)!.x1 > 0.012 ? [left, right] : null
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
/** 字体没到就量，量出来的比画出来的短：粗体、斜体和公式用的都先备好。 */
export function ready(face: string): Promise<unknown> {
  let p = fonts.get(face)
  if (!p) {
    const own = ['', 'italic ', 'bold ', 'italic bold '].map((s) => document.fonts.load(`${s}16px ${face}`))
    fonts.set(face, (p = Promise.allSettled([...own, ...[...document.fonts].filter((f) => /KaTeX/.test(f.family)).map((f) => f.load())])))
  }
  return p
}

/** 一处文字主要用的字体与样子，如粗体的标题。 */
export async function typeOf(file: PdfFile, regions: Region[]): Promise<{ face: string; look: string }> {
  const index = await file.index
  const count = new Map<string, number>()
  let text = ''
  for (const { page: n, lines } of regions) {
    const names = await fontsOn(file, n)
    for (const it of index.pages[n - 1].items) {
      const [x, y] = [it.x + it.w / 2, it.y + it.h / 2]
      const letters = it.str.match(/[A-Za-z]/g)?.length
      const name = names.get(it.font ?? '')
      if (!letters || name === undefined || !lines.some((l) => x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1)) continue
      count.set(name, (count.get(name) ?? 0) + letters)
      text += it.str
    }
  }
  const all = [...count.values()].reduce((a, b) => a + b, 0)
  if (!all) return { face: file.face, look: '' }
  const share = (re: RegExp) => [...count].reduce((n, [name, k]) => n + (re.test(name) ? k : 0), 0) / all
  const face = faceFor([...count].sort((a, b) => b[1] - a[1])[0][0])
  const [bold, slant] = [share(BOLD) > 0.8, share(SLANT) > 0.8]
  await ready(face)
  return { face, look: [bold && 'tb', slant && 'ti', all > 5 && !/[a-z]/.test(text) && 'tc', regions.length === 1 && centred(file, index, regions[0]) && 'tm'].filter(Boolean).join(' ') }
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
  const sizes = await Promise.all(
    Array.from({ length: doc.numPages }, async (_, i): Promise<[number, number]> => {
      const { width, height } = (await doc.getPage(i + 1)).getViewport({ scale: 1 })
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
    const file: PdfFile = { sha, doc, sizes, face: TIMES, edges: [], index: null! }
    file.index = TextIndex.build(doc, sizes).then(async (index) => {
      const half = divided(index.pages.map((p) => p.items))
      file.edges = index.pages.map(({ items }, i) => {
        const text = items.filter((it) => it.str.trim() && it.x >= 0 && it.x + it.w <= 1)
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

/** 一页上画着的图：图片，以及嵌进来的 PDF。 */
export async function picturesOf(file: PdfFile, n: number): Promise<Rect[]> {
  const page = await file.doc.getPage(n)
  const { OPS, Util } = pdfjsLib as any
  const { fnArray, argsArray } = await page.getOperatorList()
  const { width, height, transform } = page.getViewport({ scale: 1 })
  const out: Rect[] = []
  const put = (m: number[], [x0, y0, x1, y1]: number[]) => {
    const p = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [(m[0] * x + m[2] * y + m[4]) / width, (m[1] * x + m[3] * y + m[5]) / height])
    const [xs, ys] = [p.map((q) => q[0]), p.map((q) => q[1])]
    out.push({ page: n, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) })
  }
  let m = transform as number[]
  const saved: number[][] = []
  let depth = 0
  fnArray.forEach((fn: number, i: number) => {
    const args = argsArray[i]
    if (fn === OPS.save) saved.push(m)
    else if (fn === OPS.restore) m = saved.pop() ?? m
    else if (fn === OPS.transform) m = Util.transform(m, args)
    // 带透明度的图，外框记在这里
    else if (fn === OPS.beginGroup) {
      const { matrix, bbox } = args[0]
      if (!depth && bbox) put(matrix ? Util.transform(m, matrix) : m, bbox)
    } else if (fn === OPS.paintFormXObjectBegin) {
      saved.push(m)
      if (args[0]) m = Util.transform(m, args[0])
      if (!depth++ && args[1]) put(m, args[1])
    } else if (fn === OPS.paintFormXObjectEnd) {
      depth--
      m = saved.pop() ?? m
    } else if (!depth && (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject)) put(m, [0, 0, 1, 1])
  })
  return out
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
      const { width, height, dark } = await inkOf(file, page)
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
        for (let y = Math.max(0, Math.floor(y0 - reach)); y < Math.min(height, y1 + reach); y++)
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
        // 上伸和下伸的笔画也算进来
        const ends = (y: number, step: number) => {
          for (let n = 0; n <= 3.5 * INK; n++) if (blank(y + n * step)) return n * step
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
/** 框里各行的词，从上到下，连同每行的上下边。 */
export async function rowsIn(file: PdfFile, region: Region): Promise<{ words: string[]; y0: number; y1: number }[]> {
  const index = await file.index
  const out: { words: string[]; y0: number; y1: number }[] = []
  for (const i of index.inside(region)) {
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
  for (const it of index.pages[r.page - 1].items) if (it.str.trim()) count.set(Math.round((it.x + it.w) * 200), (count.get(Math.round((it.x + it.w) * 200)) ?? 0) + 1)
  // 齐行的几行都到这里为止
  const limit = file.edges[r.page - 1]?.columns && l.x0 < 0.49 && most < 0.51 ? 0.51 : 1
  const edge = [...count].filter(([x, n]) => n > 3 && x / 200 > most - 0.004 && x / 200 < limit).sort((a, b) => (r.lines.length > 1 ? a[0] - b[0] : b[1] - a[1]))[0]
  const x1 = edge ? edge[0] / 200 : most
  const { width, height, dark } = await inkOf(file, r.page)
  if ((x1 - l.x1) * width < 4 * INK) return regions
  for (let y = Math.floor(l.y0 * height); y < l.y1 * height; y++) for (let x = Math.ceil(l.x1 * width + 2 * INK); x < Math.min(width, x1 * width); x++) if (dark[y * width + x]) return regions
  return [...regions.slice(0, -1), { ...r, lines: [...r.lines.slice(0, -1), { ...l, x1 }] }]
}

/** 句子从行中间开始或结束时，把边界移到页面上两个字之间真正的空隙，不碰相邻的句子。 */
export async function snap(file: PdfFile, regions: Region[]): Promise<Region[]> {
  const move = async (page: number, l: Region['lines'][number], end: boolean): Promise<number> => {
    const { width, height, dark } = await inkOf(file, page)
    const em = (l.y1 - l.y0) * height
    const at = (end ? l.x1 : l.x0) * width
    const [top, bottom] = [Math.round(l.y0 * height), Math.round(l.y1 * height)]
    const [from, to] = [Math.max(0, Math.round(at - 0.7 * em)), Math.min(width, Math.round(at + 0.7 * em))]
    let best = { score: -Infinity, x: at }
    for (let x = from, open = -1; x <= to; x++) {
      let ink = x === to
      for (let y = top; y < bottom && !ink; y++) ink = dark[y * width + x] > 0
      if (!ink && open < 0) open = x
      if (!ink || open < 0) continue
      const gap = x - open
      const score = Math.min(gap, 0.5 * em) - 0.5 * Math.max(0, open - at, at - x)
      const side = Math.min(gap / 2, 0.06 * em)
      if (gap >= 0.06 * em && score > best.score) best = { score, x: end ? open + side : x - side }
      open = -1
    }
    return best.x / width
  }
  const out = regions.map((r) => ({ ...r, lines: r.lines.map((l) => ({ ...l })) }))
  const [first, last] = [out[0], out.at(-1)]
  if (!first || !last) return out
  const [a, b] = [first.lines[0], last.lines.at(-1)!]
  const [x0, x1] = await Promise.all([move(first.page, a, false), move(last.page, b, true)])
  a.x0 = x0
  // 后面紧跟着脚注编号的，停在编号前面
  const h = b.y1 - b.y0
  const mark = (await file.index).pages[last.page - 1].items.find((it) => /^[\d*†‡§¶]{1,3}$/.test(it.str.trim()) && it.h < 0.85 * h && it.y + it.h / 2 < b.y0 + 0.45 * h && it.y + it.h > b.y0 && it.x > b.x1 - 0.002 && it.x < b.x1 + 0.01)
  b.x1 = mark ? Math.max(b.x1, (b.x1 + mark.x) / 2) : x1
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
  const ls = region.lines.map((l) => ({ x0: l.x0 * pw - side, x1: l.x1 * pw + side, y0: l.y0 * ph, y1: l.y1 * ph }))
  if (ls.length === 1) return polygon(box(ls[0].x0, ls[0].y0 - pad, ls[0].x1, ls[0].y1 + pad), radius)
  const left = Math.min(...ls.slice(1).map((l) => l.x0), ls.length > 2 ? Infinity : ls[0].x0)
  const right = Math.max(...ls.slice(0, -1).map((l) => l.x1))
  const first = ls[0]
  const last = ls.at(-1)!
  const top = first.y0 - pad
  const bottom = last.y1 + pad
  const a = (first.y1 + ls[1].y0) / 2
  const b = (ls.at(-2)!.y1 + last.y0) / 2
  const x0 = first.x0 - left < 8 ? Math.min(left, first.x0) : first.x0
  const l = Math.min(left, x0)
  const x1 = right - last.x1 < 8 ? Math.max(right, last.x1) : last.x1
  const r = Math.max(right, x1)
  if (ls.length === 2 && x1 <= x0) return polygon(box(x0, top, r, a), radius) + polygon(box(l, b, x1, bottom), radius)
  const pts: [number, number][] = [[x0, top], [r, top]]
  if (x1 < r) pts.push([r, b], [x1, b])
  pts.push([x1, bottom], [l, bottom])
  if (x0 > l) pts.push([l, a], [x0, a])
  return polygon(pts, radius)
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
