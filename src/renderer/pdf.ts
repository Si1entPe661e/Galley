import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { type Marked, align, counterpart, once, plainTex, words } from '../shared/text'
import type { Rect } from '../shared/types'
import { pdfjsLib } from './pdfjs'
import { TextLayerBuilder } from 'pdfjs-dist/web/pdf_viewer.mjs'

export { TextLayerBuilder }

interface Item {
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
  lines: { x0: number; y0: number; x1: number; y1: number }[]
}

const ruler = document.createElement('canvas').getContext('2d')!
ruler.font = '20px Times'

/** 估计页码时用几个词的词串。 */
const RUN = 4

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

/** 一份 PDF 的文字索引：词序列以及词到页面位置的映射。 */
export class TextIndex {
  readonly pages: PageText[]
  readonly words: string[] = []
  private page: number[] = []
  private from: number[] = []
  private to: number[] = []
  private first: number[] = []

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
            out.items.push({ str: it.str, x: (e - vx) / pw, y: (vy - f - size * 0.76) / ph, w: it.width / pw, h: (size * 1.0) / ph, em: it.width / size, font: it.fontName })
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
  find(needle: string[], near?: number, least = 0.5, toStop = false): Region[] | null {
    const hit = this.span(needle, near, least)
    return hit && this.regions(hit.start, hit.end, new Set(needle), toStop)
  }

  private marked: Marked | null = null
  private get marks(): Marked {
    return (this.marked ??= { words: this.words, once: once(this.words) })
  }

  /** 另一份 PDF 里 at 处的这段文字在这里的哪里：文中有好几处一样的，取旁边的文字也一样的那处。 */
  same(needle: string[], other: TextIndex, at: Region[], least = 0.5): Region[] | null {
    const i = other.start(at, needle[0])
    const hit = i === undefined || !needle.length ? null : counterpart(needle, i, other.marks, this.marks)
    return hit ? this.regions(hit.start, hit.end, new Set(needle), false) : this.find(needle, at[0]?.page, least)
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

  /** 与 needle 最相近的一段，返回词下标 [start, end)。 */
  span(needle: string[], near?: number, least = 0.5): { start: number; end: number } | null {
    if (!needle.length) return null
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
      const [x, y] = [it.x + it.w * portion(it, p.at[c] + 0.5), it.y + it.h / 2]
      if (lines.some((l) => x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1)) out.push(i)
    }
    return out
  }

  private rare: Map<string, number> | null = null

  /** 由只出现一次的词串估计在哪一页，不必逐词比对全文。 */
  guess(needle: string[]): number | undefined {
    const rare = (this.rare ??= once(this.words, RUN))
    const votes = new Map<number, number>()
    for (let i = 0; i + RUN <= needle.length; i++) {
      const at = rare.get(needle.slice(i, i + RUN).join(' ')) ?? -1
      if (at >= 0) votes.set(this.page[at], (votes.get(this.page[at]) ?? 0) + 1)
    }
    const [best] = [...votes].sort((a, b) => b[1] - a[1])
    return best?.[1] > 1 ? best[0] + 1 : undefined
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
          const l = { x0: it.x + it.w * portion(it, p.at[c]), x1: it.x + it.w * portion(it, p.at[d - 1] + 1), y0: it.y, y1: it.y + it.h }
          const last = lines.at(-1)
          if (last && Math.min(last.y1, l.y1) - Math.max(last.y0, l.y0) > 0.35 * Math.min(it.h, last.y1 - last.y0) && l.x0 > last.x0 - 0.01 && l.x0 - last.x1 < 0.12) last.x1 = Math.max(last.x1, l.x1)
          else lines.push(l)
        }
        c = d
      }
      if (lines.length) out.push({ page: n + 1, lines })
    }
    return out
  }

  findTex(tex: string, near?: number): Region[] | null {
    const w = words(plainTex(tex))
    if (w.length < 3) return null
    // 句尾是引文或公式时，把它们一并框进来
    const tail = tex.slice(w.at(-1)!.e).trim()
    return this.find(w.map((t) => t.t), near, 0.5, tail.length > 2 && /[.!?。！？]$/.test(tail))
  }

  private regions(start: number, end: number, vocabulary: Set<string>, toStop: boolean): Region[] {
    type Line = Region['lines'][number] & { hit: number; all: number }
    const blocks: { page: number; lines: Line[] }[] = []
    let i = start
    while (i < end) {
      const page = this.page[i]
      let j = i
      while (j < end && this.page[j] === page) j++
      const p = this.pages[page]
      let stop = this.to[j - 1]
      if (toStop && j === end) {
        const m = /[.!?。！？](?=\s|$)|[。！？]/.exec(p.text.slice(stop, stop + 240))
        if (m) stop += m.index + 1
      }
      while (stop < p.text.length && /[^\s\p{L}\p{N}]/u.test(p.text[stop])) stop++
      let begin = this.from[i]
      while (begin > 0 && /[“"'‘(（《「\[]/.test(p.text[begin - 1])) begin--
      const lines: Line[] = []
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
        const x1 = it.x + it.w * portion(it, p.at[d - 1] + 1)
        let hit = 0
        let all = 0
        while (word < j && this.from[word] < d) {
          all++
          if (vocabulary.has(this.words[word])) hit++
          word++
        }
        const last = lines.at(-1)
        const overlap = last ? Math.min(last.y1, it.y + it.h) - Math.max(last.y0, it.y) : 0
        if (last && overlap > 0.35 * Math.min(it.h, last.y1 - last.y0) && x0 > last.x0 - 0.01 && x0 - last.x1 < 0.12) {
          last.x1 = Math.max(last.x1, x1)
          // 重音符号的位置偏高，不撑高整行
          if (it.h > (last.y1 - last.y0) * 0.85 && /[\p{Lu}\p{Ll}\p{Lo}\p{N}]/u.test(it.str)) {
            last.y0 = Math.min(last.y0, it.y)
            last.y1 = Math.max(last.y1, it.y + it.h)
          }
          last.hit += hit
          last.all += all
        } else if (it.str.trim()) lines.push({ x0, x1, y0: it.y, y1: it.y + it.h, hit, all })
        c = d
      }
      for (const l of lines) {
        const b = blocks.at(-1)
        const prev = b?.lines.at(-1)
        const near = b && prev && b.page === page && l.y0 > prev.y0 && l.y0 - prev.y1 < 2.5 * (prev.y1 - prev.y0) && l.x0 < prev.x1 + 0.35 && l.x1 > b.lines[0].x0 - 0.35
        if (near) b.lines.push(l)
        else blocks.push({ page, lines: [l] })
      }
      i = j
    }
    // 跨页、跨栏时夹在中间的页码、页眉与图表文字不属于这段话
    const kept = blocks.filter((b) => {
      const all = b.lines.reduce((n, l) => n + l.all, 0)
      const hit = b.lines.reduce((n, l) => n + l.hit, 0)
      return blocks.length === 1 || (all > 0 && hit / all > 0.4 && hit >= 2)
    })
    return (kept.length ? kept : blocks).map((b) => ({
      page: b.page + 1,
      lines: b.lines.map(({ x0, x1, y0, y1 }) => ({ x0, x1, y0, y1 }))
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
  [/Helvet|Arial|NimbusSan|Sans/i, "'Helvetica Neue'"]
]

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
  return FACES.find(([re]) => re.test(name))?.[1] ?? TIMES
}

const cache = new Map<string, Promise<PdfFile>>()
const opened = new Map<string, PdfFile>()

/** 已经打开的，不用等。 */
export const pdfAt = (docId: string, sha: string | null) => opened.get(`${docId}/${sha}`) ?? null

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
  } as any).promise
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
      file.edges = index.pages.map(({ items }) => {
        const text = items.filter((it) => it.str.trim() && it.x >= 0 && it.x + it.w <= 1)
        if (!text.length) return { left: 0.1, right: 0.9, columns: false }
        // 双栏时正中没有字
        const rows = (list: Item[]) => new Set(list.map((it) => Math.round(it.y * 200))).size
        const middle = text.filter((it) => it.x < 0.505 && it.x + it.w > 0.495)
        return { left: Math.min(...text.map((it) => it.x)), right: Math.max(...text.map((it) => it.x + it.w)), columns: rows(middle) < 0.35 * rows(text) }
      })
      file.face = await faceOf(doc).catch(() => TIMES)
      await document.fonts.load(`16px ${file.face}`).catch(() => {})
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

/** 各页上的外框，连同表格上下的横线。 */
export async function enclose(file: PdfFile, regions: Region[]): Promise<Region[]> {
  const pages = new Map<number, Region['lines'][number]>()
  for (const { page, lines } of regions)
    for (const l of lines) {
      const b = pages.get(page)
      pages.set(page, b ? { x0: Math.min(b.x0, l.x0), y0: Math.min(b.y0, l.y0), x1: Math.max(b.x1, l.x1), y1: Math.max(b.y1, l.y1) } : { ...l })
    }
  return Promise.all(
    [...pages].map(async ([page, b]) => {
      const { width, height, dark } = await inkOf(file, page)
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
            out.x0 = Math.min(out.x0, from)
            out.x1 = Math.max(out.x1, x)
            out.y0 = Math.min(out.y0, y)
            out.y1 = Math.max(out.y1, y + 1)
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
      while (out.y0 - top < pad && blank(top - 1)) top--
      while (bottom - out.y1 < pad && blank(bottom)) bottom++
      return { page, lines: [{ x0: (out.x0 - pad) / width, x1: (out.x1 + pad) / width, y0: top / height, y1: bottom / height }] }
    })
  )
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
