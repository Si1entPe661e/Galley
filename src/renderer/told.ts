import { type Formula, type Part, type Passage, SLOT, type Sentence } from '../shared/passages'
import { type Bent, type Gap, bend, halves, moved, shifted, torn } from '../shared/warp'
import { joinAccents } from '../shared/text'
import type { Reading } from '../shared/types'
import { render } from './components/TexText'
import { type Block, html, metricsOf } from './marks'
import type { Drawn, PdfFile, Region } from './pdf'

// 译文排在哪里：每段下面让出来的地方，或盖在原文上。长度单位为 pt，都按原来的页面算。

/** 排好的一块译文。 */
export interface Sheet {
  /** 第几段。 */
  id: number
  page: number
  left: number
  /** 在原来的页面上的高度；放在下面的由空位决定。 */
  top: number
  width: number
  font: number
  leading: number
  /** 相对原文的字号，公式按它缩小。 */
  ratio: number
  /** 还没有译好时为空，先占着地方。 */
  html: string | null
  height: number
  /** 各行缩进多少，第一行再缩进多少。 */
  pad: number
  shift: number
  /** 占着的地方，最后一行有多长。 */
  tail?: number
  face: string
  /** 盖住原文的哪里。 */
  cover: Region['lines'][number] | null
  /** 盖着有底色的地方时，底色从原来页面上的这一点取。 */
  ground?: [x: number, y: number]
  passage: Passage
}

/** 换上的比原来的地方高出多少（pt）。turn 是最后一行里后面的话从哪里开始、这一行的顶边在哪里，它跟着往下移。 */
export interface Room {
  region: Region
  need: number
  turn?: { x: number; y: number }
  /** 在哪一栏里；不知道时看左右两边。 */
  column?: 0 | 1 | 2
  /** 从这个高度切开，什么都碰不到。 */
  foot?: number
}

/** 一份 PDF 上的译文。 */
export interface Told {
  sheets: Sheet[]
  /** 分开以后的各页；没有分开时为空。 */
  bent: Bent[] | null
  sizes: [number, number][]
  /** 原来在这里的，现在在哪里。id 是一处修改。 */
  view(rs: Region[], id?: string): Region[]
  /** 只随页面分开往下移，不换到译文上：框选的区域、便签。 */
  shift(rs: Region[]): Region[]
  /** 原处重排的一块，随页面往下移。 */
  block(b: Block): Block
  /** 这一处已经换成了译文，原来的标记不再画。 */
  gone(rs: Region[]): boolean
  /** 一页上换成了译文的各行原文。 */
  hidden(page: number): Region['lines']
}

const EMPTY: Region['lines'] = []

const WIDE = /^(zh|ja)/
const TIGHT = /^(zh|ja|ko)/
export const RTL = /^(ar|fa)$/
/** 界面语言代码 → 网页上的语言代码。 */
export const tagOf = (language: string) => ({ zh: 'zh-CN', 'zh-Hant': 'zh-TW' })[language] ?? language
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const OPEN = '[(\\[{（［｛「『“‘《〈]*'
const CLOSE = '[)\\]}）］｝」』”’》〉，。、；：！？,.;:!?%％]*'
const WORD = new RegExp(`${OPEN}⟦\\d+⟧${CLOSE}|\\s+|\\p{Script=Han}|[\\p{Script=Hiragana}\\p{Script=Katakana}ー]|[^\\s\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}⟦]+|⟦`, 'gu')

const SIGN = '⟦\\d+⟧|\\p{Script=Latin}{1,3}(?!\\p{L})|[\\d=<>≤≥≠≈∼∈∉⊂⊆∪∩∀∃∞+−±×·*/|()\\[\\]{},.:;′^_%-]'
const SUM = new RegExp(`(?:${SIGN})(?:\\s*(?:${SIGN}))*`, 'gu')
const opened = (s: string) => (s.match(/[([{]/g)?.length ?? 0) - (s.match(/[)\]}]/g)?.length ?? 0)

/** 一句分成一个个词。从右往左写的文字里，公式连同挨着的等号、数字是一整块，自己从左往右。 */
export function wordsOf(text: string, language: string): { w: string; ltr?: boolean }[] {
  const plain = (s: string) => (s.match(WORD) ?? []).map((w) => ({ w }))
  if (!RTL.test(language)) return plain(text)
  const out: { w: string; ltr?: boolean }[] = []
  let at = 0
  for (const m of text.matchAll(SUM)) {
    let [a, b] = [m.index, m.index + m[0].length]
    // 首尾的标点和不成对的括号是句子的
    for (let was = -1; was !== b - a; ) {
      was = b - a
      const t = text.slice(a, b)
      if (/^[\s,.:;]/.test(t) || (/^[([{]/.test(t) && opened(t) > 0)) a++
      else if (/[\s,.:;]$/.test(t) || (/[)\]}]$/.test(t) && opened(t) < 0)) b--
    }
    const sum = text.slice(a, b)
    if (!sum.includes('⟦') || /^⟦\d+⟧$/.test(sum)) continue
    out.push(...plain(text.slice(at, a)), { w: sum, ltr: true })
    at = b
  }
  return [...out, ...plain(text.slice(at))]
}

const escape = (s: string) => s.replace(/[&<>"]/g, (m) => `&#${m.charCodeAt(0)};`)

/** 公式原样画出来，和译文一起放大缩小。 */
function formula(s: Sentence, i: number, k: number, passage: Passage, sizes: [number, number][], aside: string, loose: boolean): string {
  const f = s.formulas[k]
  if (!f) return ''
  if ('tex' in f) return render(`$${f.tex}$`).map(html).join('')
  const [pw, ph] = sizes[f.page - 1]
  const em = (pt: number) => `${(pt / passage.size).toFixed(3)}em`
  // 高的公式把两行撑开一点；盖在原文上时每行一样高
  const over = loose && (f.y1 - f.y0) * ph > 1.8 * passage.size ? 0.15 : 0.4
  return `<canvas data-f="${i} ${k}" style="width:${em((f.x1 - f.x0) * pw)};height:${em((f.y1 - f.y0) * ph)};margin:-${over}em ${aside};vertical-align:${em((f.base - f.y1) * ph + over * passage.size)}"></canvas>`
}

/** 每个词一个元素，记着是第几句。 */
function tokens(p: Passage, texts: string[], language: string, sizes: [number, number][], hang = 0, loose = false): string[] {
  const marker = hang ? MARKER.exec(texts[0]) : null
  if (marker) {
    const rest = tokens(p, [texts[0].slice(marker[0].length), ...texts.slice(1)], language, sizes, 0, loose)
    return [`<span data-s="0" style="display:inline-block;text-indent:0;min-width:${(hang / p.size).toFixed(3)}em">${escape(marker[1])}</span>`, ...rest]
  }
  // 汉字和公式之间留一点空
  const aside = WIDE.test(language) ? '.08em' : '0'
  return p.sentences.flatMap((s, i) => {
    const by = s.by?.length ? ` data-change="${escape(s.by[0])}"` : ''
    const own = wordsOf(texts[i], language).map(({ w, ltr }) => {
      const body = escape(w).replace(SLOT, (_, n) => formula(s, i, n - 1, p, sizes, aside, loose))
      const style = `${/⟦/.test(w) ? 'white-space:nowrap;' : ''}${s.by?.length ? `--tint:var(--c-${s.by[0]})` : ''}`
      return `<span data-s="${i}"${by}${ltr ? ' dir="ltr"' : ''}${style && ` style="${style}"`}>${body}</span>`
    })
    return i && !WIDE.test(language) ? ['<span> </span>', ...own] : own
  })
}

let bench: HTMLElement | null = null
function onBench(p: Passage, face: string, language: string): HTMLElement {
  if (!bench) {
    bench = document.createElement('div')
    bench.className = 'patch told bench'
    document.body.append(bench)
  }
  bench.lang = tagOf(language)
  bench.dir = RTL.test(language) ? 'rtl' : 'ltr'
  bench.dataset.kind = p.kind
  bench.toggleAttribute('data-centered', p.centered)
  bench.toggleAttribute('data-bold', p.bold)
  bench.style.cssText = `--face:${face}`
  return bench
}

/** 列表项开头的圆点或编号。 */
const MARKER = /^\s*([•◦▪■‣–—*-]|\(?(?:\d{1,2}|[a-z]|[ivx]{1,4})[.)])\s*(?=\S)/

/** 列表项的文字比圆点缩进多少；译文没有带着圆点的为零。 */
const hangOf = (p: Passage, texts: string[] | null) => (!texts || MARKER.test(texts[0]) ? p.hang : 0)

/** 段落的左右边界；一两行的小标题和图注可以用整栏。 */
function room(p: Passage, part: Part, pw: number): [number, number] {
  if (p.centered) {
    // 以自己的中线为准，栏的边缘未必估得准
    const [x0, x1] = [Math.min(...part.lines.map((l) => l.x0)), Math.max(...part.lines.map((l) => l.x1))]
    const half = Math.max((x1 - x0) / 2, Math.min((x0 + x1) / 2 - part.left, part.right - (x0 + x1) / 2))
    return [((x0 + x1) / 2 - half) * pw, ((x0 + x1) / 2 + half) * pw]
  }
  const xs = part.lines.slice(1).map((l) => l.x0)
  const left = xs.length ? Math.min(...xs, part.lines[0].x0) : Math.max(0, part.lines[0].x0 - (part === p.parts[0] && !p.hang ? p.indent / pw : 0))
  // 中文行末的标点会伸出去一点，不算
  const ends = part.lines.slice(0, -1).map((l) => l.x1).sort((a, b) => a - b)
  const [most, usual] = [Math.max(...part.lines.map((l) => l.x1)), ends[ends.length >> 1]]
  const right = part.lines.length < 2 ? Math.max(part.right, most) : ends.length > 1 && (most - usual) * pw < 1.2 * p.size ? usual : most
  return [left * pw, right * pw]
}

/** 译文大约有多长，相对原文。 */
function longer(p: Passage, language: string) {
  const source = p.sentences.map((s) => s.text).join(' ')
  const from = HAN.test(source)
  return TIGHT.test(language) ? (from ? 1 : 0.78) : from ? 1.45 : 1.15
}

interface Below {
  key: string
  html: string
  height: number
}
const below = new WeakMap<Passage, Below>()

/** 离自己的原文近，离下一段远。 */
const [NEAR, AWAY] = [0.1, 0.5]

/** 放在段落下面的一块。 */
function under(p: Passage, id: number, texts: string[] | null, language: string, { sizes, face }: PdfFile): Sheet {
  const part = p.parts.at(-1)!
  const [pw, ph] = sizes[part.page - 1]
  const [l, r] = room(p, part, pw)
  const font = p.size * (TIGHT.test(language) ? 0.95 : 0.97) * (p.kind === 'heading' ? 0.86 : 1)
  const leading = font * (TIGHT.test(language) ? 1.56 : 1.32)
  const width = r - l
  let [body, height, tail] = [null as string | null, 0, 1]
  const pad = hangOf(p, texts)
  if (texts) {
    const key = `${language} ${width} ${face} ${texts.join('\n')}`
    let hit = below.get(p)
    if (hit?.key !== key) {
      const el = onBench(p, face, language)
      const all = tokens(p, texts, language, sizes, pad, true).join('')
      el.style.cssText = `--face:${face};width:${width}px;font-size:${font}px;line-height:${leading}px;padding-inline-start:${pad}px;text-indent:${-pad}px`
      el.innerHTML = all
      below.set(p, (hit = { key, html: all, height: el.getBoundingClientRect().height }))
      el.textContent = ''
    }
    ;[body, height] = [hit.html, hit.height]
  } else {
    const long = p.parts.flatMap((q) => q.lines.map((k) => (k.x1 - k.x0) * sizes[q.page - 1][0])).reduce((a, b) => a + b, 0)
    const rows = (long * longer(p, language)) / width
    height = Math.max(1, Math.ceil(rows - 0.12)) * leading
    tail = Math.max(0.12, Math.min(1, rows - Math.round(height / leading) + 1))
  }
  return { id, page: part.page, left: l, top: part.lines.at(-1)!.y1 * ph, width, font, leading, ratio: font / p.size, html: body, height, tail, pad, shift: -pad, face, cover: null, passage: p }
}

interface Over {
  key: string
  sheets: Sheet[]
  /** 每一句落在哪里。 */
  spots: Region[][]
  /** 原来的地方不够时，再要多高。 */
  more: number
}
const overs = new WeakMap<Passage, Over>()

interface Frame {
  part: Part
  left: number
  top: number
  width: number
  height: number
  cover: Region['lines'][number]
}

/** 盖在原文上的几块。 */
function instead(p: Passage, id: number, texts: string[], language: string, { sizes, face }: PdfFile): Over {
  const key = `${language} ${face} ${texts.join('\n')}`
  const hit = overs.get(p)
  if (hit?.key === key) return hit.sheets[0]?.id === id ? hit : { ...hit, sheets: hit.sheets.map((s) => ({ ...s, id })) }
  const el = onBench(p, face, language)
  const pad = hangOf(p, texts)
  const list = tokens(p, texts, language, sizes, pad)
  const { up, down } = metricsOf(face)
  const pitch = Math.max(p.pitch, p.size * 1.12)
  const frames = p.parts.map((part): Frame => {
    const [pw, ph] = sizes[part.page - 1]
    const [left, right] = room(p, part, pw)
    const [first, last] = [part.lines[0], part.lines.at(-1)!]
    const x = part.lines.flatMap((l) => [l.x0, l.x1])
    return {
      part, left, width: right - left,
      top: first.y0 * ph + (0.76 - (up - down) / 2) * p.size - pitch / 2,
      height: (last.y0 - first.y0) * ph + pitch,
      cover: { x0: Math.min(...x) - (0.06 * p.size) / pw, x1: Math.max(...x) + (0.18 * p.size) / pw, y0: first.y0 - (0.1 * p.size) / ph, y1: last.y1 + (0.06 * p.size) / ph }
    }
  })
  const indent = pad ? -pad / p.size : TIGHT.test(language) && p.indent > 1 ? (/^zh/.test(language) ? 2 : 1) : p.indent / p.size

  /** 依次排进各块；放不下返回还差多高。 */
  const pour = (ratio: number, leading: number, force: boolean): { sheets: Sheet[]; spots: Region[][]; over: number } => {
    const font = p.size * ratio
    const sheets: Sheet[] = []
    const spots: Region[][] = p.sentences.map(() => [])
    let from = 0
    let over = 0
    for (const [k, f] of frames.entries()) {
      const { page } = f.part
      const [pw, ph] = sizes[page - 1]
      const final = k === frames.length - 1
      const shift = pad ? (k ? 0 : -pad) : !k && !p.centered ? indent * font : 0
      el.style.cssText = `--face:${face};width:${f.width}px;font-size:${font}px;line-height:${leading}px;padding-inline-start:${pad}px;text-indent:${shift}px`
      el.innerHTML = list.slice(from).join('')
      const box = el.getBoundingClientRect()
      const spans = [...el.children] as HTMLElement[]
      let n = spans.length
      const bottom = (e: Element) => e.getBoundingClientRect().bottom - box.top - (font * (up + down) - leading) / 2
      if (n && bottom(spans[n - 1]) > f.height + leading * 0.12) {
        if (final) over = bottom(spans[n - 1]) - f.height
        else {
          let [lo, hi] = [0, n - 1]
          while (lo < hi) {
            const mid = (lo + hi) >> 1
            if (bottom(spans[mid]) > f.height + leading * 0.12) hi = mid
            else lo = mid + 1
          }
          n = lo
        }
      }
      if (over && !force) return { sheets, spots, over }
      const rows = new Map<string, Region['lines'][number]>()
      for (const s of spans.slice(0, n)) {
        if (s.dataset.s === undefined || !s.textContent!.trim() && !s.firstElementChild) continue
        for (const r of s.getClientRects()) {
          const row = Math.floor((r.top + r.height / 2 - box.top) / leading)
          const at = `${s.dataset.s} ${row}`
          const base = f.top + (row + 0.5) * leading + (font * (up - down)) / 2
          const l = { x0: (f.left + r.left - box.left) / pw, x1: (f.left + r.right - box.left) / pw, y0: (base - 0.84 * font) / ph, y1: (base + 0.2 * font) / ph }
          const was = rows.get(at)
          if (was) (was.x0 = Math.min(was.x0, l.x0)), (was.x1 = Math.max(was.x1, l.x1))
          else rows.set(at, l)
        }
      }
      for (const [at, l] of rows) {
        const own = spots[Number(at.split(' ')[0])]
        const last = own.at(-1)
        if (last?.page === page) last.lines.push(l)
        else own.push({ page, lines: [l] })
      }
      sheets.push({ id, page, left: f.left, top: f.top, width: f.width, font, leading, ratio, html: list.slice(from, from + n).join(''), pad, shift, height: Math.max(f.height, final ? f.height + over : 0), face, cover: f.cover, passage: p })
      from += n
    }
    return { sheets, spots, over }
  }

  // 同一篇里字号都一样，行距稍松稍紧；还放不下的，把下面推开
  const tight = TIGHT.test(language)
  const ratio = longer(p, language) > 1 ? 0.95 : 1
  const most = Math.max(pitch, p.size * ratio * (tight ? 1.42 : 1.2))
  const least = Math.min(pitch, p.size * ratio * (tight ? 1.3 : 1.16))
  let out: ReturnType<typeof pour> | null = null
  for (let i = 0; !out && i < 5; i++) {
    const t = pour(ratio, most + ((least - most) * i) / 4, false)
    if (!t.over) out = t
  }
  out ??= pour(ratio, Math.min(most, Math.max(least, p.size * ratio * (tight ? 1.42 : 1.24))), true)
  el.textContent = ''
  const made: Over = { key, sheets: out.sheets, spots: out.spots, more: out.over ? out.over + 0.2 * p.size : 0 }
  overs.set(p, made)
  return made
}

const cross = (a: Region['lines'][number], b: Region['lines'][number]) =>
  Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.35 * Math.min(a.y1 - a.y0, b.y1 - b.y0) && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.001

const meets = (rs: Region[], at: Region[]) => rs.some((r) => at.some((q) => q.page === r.page && r.lines.some((l) => q.lines.some((k) => cross(l, k)))))

interface Item {
  x: number
  y: number
  w: number
  h: number
  str: string
}

/** 双栏页面上通栏的几截，连同它们上下不属于哪一栏的东西。 */
function wholes(passages: Passage[], page: number, height: number, items: Item[]): [number, number][] {
  const parts = passages.flatMap((p) => p.parts).filter((q) => q.page === page)
  const own = parts.filter((q) => q.column).flatMap((q) => q.lines)
  if (!own.length) return [[0, height]]
  // 页码、页脚横在两栏中间，不属于哪一栏
  const middle = items.filter((it) => it.str.trim() && it.x < 0.499 && it.x + it.w > 0.501 && !own.some((l) => l.y0 < it.y + it.h && l.y1 > it.y)).map((it): [number, number] => [it.y, it.y + it.h])
  return [...parts.filter((q) => !q.column).map((q): [number, number] => [q.lines[0].y0, q.lines.at(-1)!.y1]), ...middle].map(([a, b]): [number, number] => [
    // 栏里最后一行的切口在它下面一点
    Math.min(a * height, Math.max(0, ...own.filter((l) => l.y1 <= a + 0.004).map((l) => l.y1 * height + 1.3))),
    Math.min(1, ...own.filter((l) => l.y0 >= b - 0.004).map((l) => l.y0)) * height
  ])
}

/** 把译文排到页面上。texts 给出一段各句的译文，没有译好时为空；solid 是不能从中间分开的地方，failed 时不再为没有译文的占地方。 */
export function layOut(file: PdfFile, passages: Passage[], form: Exclude<Reading, 'beside'>, language: string, texts: (p: Passage) => string[] | null, solid: Region[], failed: boolean, items: Item[][], drawn: Drawn[][], rooms: Room[] = []): Told {
  const sheets: Sheet[] = []
  const gaps: (Gap & { page: number })[] = []
  const put: { p: Passage; o: Over }[] = []
  const meetsX = (it: { x: number; w: number }, x0: number, x1: number) => it.x < x1 && it.x + it.w > x0
  /** 紧挨在一段下面的横线，例如图注下面表格的顶线，可能伸进最后一行的字框里；和文字一样宽、离基线很近的是下划线。 */
  const ruled = (p: Passage, part: Part) => {
    const [pw, ph] = file.sizes[part.page - 1]
    const last = part.lines.at(-1)!
    const [base, far] = [last.y0 + (0.78 * p.size) / ph, last.y0 + (1.04 * p.size) / ph]
    const wider = (d: Drawn) => d.x < last.x0 - (0.5 * p.size) / pw || d.x + d.w > last.x1 + (0.5 * p.size) / pw
    return Math.min(1, ...drawn[part.page - 1].filter((d) => d.kind === 'rule' && (d.y > far || (d.y > base && wider(d))) && meetsX(d, part.left, part.right)).map((d) => d.y))
  }
  /** 盖住伸到行外的标点和帽子，碰到上下别的文字和横线为止。 */
  const roomy = (c: Region['lines'][number], p: Passage, page: number): Region['lines'][number] => {
    const ph = file.sizes[page - 1][1]
    const far = (0.42 * p.size) / ph
    let [y0, y1] = [c.y0 - far, c.y1 + far * 0.6]
    for (const it of items[page - 1]) {
      if (!it.str.trim() || !meetsX(it, c.x0, c.x1)) continue
      const [a, b] = [it.y + 0.05 * it.h, it.y + it.h]
      if (b < c.y0 + far) y0 = Math.max(y0, Math.min(b, c.y0))
      else if (a > c.y1 - far * 0.6) y1 = Math.min(y1, Math.max(a, c.y1 - (0.06 * p.size) / ph))
    }
    const part = p.parts.find((q) => q.page === page && q.lines[0].y0 >= c.y0 - far && q.lines[0].x0 >= c.x0 - 0.01)
    if (part) {
      y1 = Math.min(y1, ruled(p, part) - 0.2 / ph)
      for (const d of drawn[page - 1]) if (d.kind === 'rule' && d.y + d.h < part.lines[0].y0 + (0.2 * p.size) / ph && meetsX(d, c.x0, c.x1)) y0 = Math.max(y0, d.y + d.h + 0.2 / ph)
    }
    return { ...c, y0, y1 }
  }
  /** 盖在有底色的一块上时，从哪里取那个颜色：文字左边空着的地方。 */
  const ground = ({ x0, y0, x1, y1 }: Region['lines'][number], page: number): [number, number] | undefined => {
    const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2]
    const d = drawn[page - 1].findLast((d) => d.kind === 'fill' && meetsX(d, x, x) && d.y < y && d.y + d.h > y)
    return d && [d.x < x0 ? (d.x + x0) / 2 : x0, y]
  }
  passages.forEach((p, id) => {
    const own = p.sentences.length ? texts(p) : null
    if (!p.sentences.length || (form === 'below' && !own && failed) || (own && own.every((t, i) => t === p.sentences[i].text))) return
    const part = p.parts.at(-1)!
    const ph = file.sizes[part.page - 1][1]
    let need = 0
    if (form === 'below') {
      const s = under(p, id, own, language, file)
      sheets.push(s)
      need = s.height + (NEAR + AWAY) * p.size
    } else if (own) {
      const o = instead(p, id, own, language, file)
      // 排好的留着下次用，不改它
      sheets.push(...o.sheets.map((s) => {
        const cover = roomy(s.cover!, p, s.page)
        return { ...s, cover, ground: ground(cover, s.page) }
      }))
      put.push({ p, o })
      need = o.more
    }
    if (!need) return
    // 修改重排过的一块不能从中间分开，放到它后面
    let end = part.lines.at(-1)!.y1
    for (const r of solid) if (r.page === part.page && r.lines[0].y0 < end - 0.002 && r.lines.at(-1)!.y1 > end + 0.002 && r.lines.some((l) => l.x0 < part.right && l.x1 > part.left)) end = r.lines.at(-1)!.y1
    const [left, right] = part.column === 0 ? [0, 1] : part.column === 1 ? [0, 0.5] : [0.5, 1]
    // 最后一行里的分式、求和号的下限、小矩阵的第二行伸到下面去的，也算这一行
    const em = p.size / ph
    const base = part.lines.at(-1)!.y0 + 0.76 * em
    const tall = p.sentences.flatMap((s) => s.formulas).filter((f): f is Formula => 'page' in f && f.page === part.page && f.y0 < base && f.y1 > end)
    let deep = Math.max(end, ...tall.map((f) => f.y1))
    const lower = items[part.page - 1].filter((it) => {
      const [x, y] = [it.x + it.w / 2, it.y + it.h / 2]
      return it.str.trim() && it.y + 0.76 * it.h > Math.max(base + 0.1 * em, end - 0.24 * em) && meetsX(it, left, right) && !tall.some((f) => x >= f.x0 && x <= f.x1 && y >= f.y0 && y <= f.y1)
    }).sort((a, b) => a.y - b.y)
    const tiny = (it: Item) => it.h < 0.85 * em && it.str.trim().length < 6
    /** 下一行的基线；挨着它的小字是那一行的上标。 */
    const after = Math.min(1, ...lower.filter((it) => !tiny(it)).map((it) => it.y + 0.76 * it.h))
    while (lower.length && tiny(lower[0]) && lower[0].y < deep + 0.3 * em && lower[0].y + 0.76 * lower[0].h < after - 0.55 * em && meetsX(lower[0], part.left, part.right)) deep = Math.max(deep, lower[0].y + lower.shift()!.h)
    // 横线留在下面那一半，不从它中间切开
    const next = Math.min(1, ruled(p, part) - 0.3 / ph, ...lower.map((it) => it.y))
    end = Math.min(deep, next)
    gaps.push({ id, page: part.page, column: part.column, end: end * ph, next: next * ph, need })
  })
  const across: { page: number; at: [number, number] }[] = []
  const divided = new Set(passages.flatMap((p) => p.parts.filter((q) => q.column).map((q) => q.page)))
  rooms.forEach(({ region: { page, lines }, need, turn, column: known, foot }, i) => {
    const h = file.sizes[page - 1][1]
    const [x0, x1, y0, y1] = [Math.min(...lines.map((l) => l.x0)), Math.max(...lines.map((l) => l.x1)), lines[0].y0, Math.max(...lines.map((l) => l.y1))]
    const column = known ?? (!divided.has(page) && !file.edges[page - 1]?.columns ? 0 : x1 < 0.51 ? 1 : x0 > 0.49 ? 2 : 0)
    const [left, right] = column === 0 ? [0, 1] : column === 1 ? [0, 0.5] : [0.5, 1]
    const near = items[page - 1].filter((it) => it.str.trim() && meetsX(it, left, right))
    const end = foot ?? y1
    const next = foot ?? Math.min(1, ...near.filter((it) => it.y > end - 0.002).map((it) => it.y), ...drawn[page - 1].filter((d) => d.y > end && meetsX(d, left, right)).map((d) => d.y))
    gaps.push({ id: -1 - i, page, column, end: end * h, next: Math.max(end, next) * h, need, turn: turn && { x: turn.x, y: turn.y * h } })
    if (!column) across.push({ page, at: [Math.min(y0, turn?.y ?? y0) * h, end * h + (foot ? 0.01 : 1.3)] })
  })
  const bent = gaps.length ? file.sizes.map(([, h], i) => bend(h, gaps.filter((g) => g.page === i + 1), [...wholes(passages, i + 1, h, items[i]), ...across.filter((a) => a.page === i + 1).map((a) => a.at)])) : null
  const sizes = bent ? file.sizes.map(([w], i): [number, number] => [w, bent[i].height]) : file.sizes
  const line = (page: number, l: Region['lines'][number]): Region['lines'][number] => {
    if (!bent) return l
    const out = shifted(bent[page - 1], l, file.sizes[page - 1][1])
    return l.odd ? { ...out, odd: l.odd.flatMap((o) => torn(bent[page - 1], o, file.sizes[page - 1][1])) } : out
  }
  const shift = (r: Region): Region =>
    bent ? { page: r.page, lines: r.lines.flatMap((l) => halves(bent[r.page - 1], l, file.sizes[r.page - 1][1]).map((h) => line(r.page, l.odd ? { ...h, odd: l.odd.filter((o) => o.x0 + o.x1 > 2 * h.x0 && o.x0 + o.x1 <= 2 * h.x1) } : h))) } : r
  for (const s of sheets) {
    const b = bent?.[s.page - 1]
    if (!b) continue
    if (form === 'below') s.top = b.tops.get(s.id)! + NEAR * s.passage.size
    else {
      const [pw] = file.sizes[s.page - 1]
      s.top += moved(b, s.left / pw + 0.001, s.top + s.leading / 2)
      s.cover = line(s.page, s.cover!)
    }
  }
  const cache = new WeakMap<Region[], Map<string, Region[]>>()
  const view = (rs: Region[], change = ''): Region[] => {
    if (!bent && !put.length) return rs
    let own = cache.get(rs)
    if (!own) cache.set(rs, (own = new Map()))
    let out = own.get(change)
    if (!out) own.set(change, (out = seen(rs, change)))
    return out
  }
  const seen = (rs: Region[], change: string): Region[] => {
    const out: Region[] = []
    const left = rs.map((r) => ({ page: r.page, lines: [...r.lines] }))
    for (const { p, o } of put) {
      if (!meets(rs, p.parts) && !(change && p.sentences.some((s) => s.by?.includes(change)))) continue
      const own = p.cuts?.find((c) => c.id === change)
      const mine = own ? [] : p.sentences.flatMap((s, i) => ((change && s.by ? s.by.includes(change) : meets(rs, s.at)) ? o.spots[i] : []))
      // 批注的那句可能也删掉了
      const cut = own ?? (change || mine.length ? undefined : p.cuts?.[0])
      out.push(...mine)
      for (const r of left) r.lines = r.lines.filter((l) => !p.parts.some((q) => q.page === r.page && q.lines.some((k) => cross(l, k))))
      // 整句删掉的，标在它前后两句之间
      if (cut) {
        const spots = o.spots[Math.max(0, cut.after)]
        const at = cut.after < 0 ? spots[0] : spots.at(-1)
        const l = cut.after < 0 ? at?.lines[0] : at?.lines.at(-1)
        if (at && l) out.push({ page: at.page, lines: [cut.after < 0 ? { ...l, x0: l.x0 - 0.007, x1: l.x0 - 0.003 } : { ...l, x0: l.x1 + 0.001, x1: l.x1 + 0.005 }] })
      }
    }
    return merged([...left.filter((r) => r.lines.length), ...out]).map(shift)
  }
  const gone = (rs: Region[]) => put.some(({ p }) => meets(rs, p.parts))
  const kept = new WeakMap<Region[], Region[]>()
  const bentBlocks = new WeakMap<Block, Block>()
  return {
    sheets, bent, sizes, view, gone,
    hidden(page) {
      const own = put.flatMap(({ p }) => p.parts.filter((q) => q.page === page).flatMap((q) => q.lines))
      return own.length ? own : EMPTY
    },
    shift(rs) {
      if (!bent) return rs
      let out = kept.get(rs)
      if (!out) kept.set(rs, (out = rs.map(shift)))
      return out
    },
    block(b) {
      if (!bent || !b.cover.length) return b
      let out = bentBlocks.get(b)
      const ph = file.sizes[b.page - 1][1]
      // 整块跟着第一行走；让出来的几行也是
      const by = moved(bent[b.page - 1], (b.cover[0].x0 + b.cover[0].x1) / 2, ((b.cover[0].y0 + b.cover[0].y1) / 2) * ph)
      if (!out && b.opened) {
        const h = bent[b.page - 1].height
        const along = (l: Region['lines'][number]): Region['lines'][number] => ({ ...l, y0: (l.y0 * ph + by) / h, y1: (l.y1 * ph + by) / h, ...(l.odd && { odd: l.odd.flatMap((o) => torn(bent[b.page - 1], o, ph)) }) })
        bentBlocks.set(b, (out = { ...b, top: b.top + by, cover: b.cover.map(along), used: b.used.map(along) }))
      }
      if (!out) bentBlocks.set(b, (out = { ...b, top: b.top + by, cover: b.cover.map((l) => line(b.page, l)), used: b.used.map((l) => line(b.page, l)) }))
      return out
    }
  }
}

/** 同一页上连着的几句合成一块，同一行的接起来。 */
function merged(rs: Region[]): Region[] {
  const out: Region[] = []
  for (const r of rs) {
    const last = out.at(-1)
    const [a, b] = [last?.lines.at(-1), r.lines[0]]
    if (!last || last.page !== r.page || !a || b.y0 < a.y0 - 0.002 || b.y0 - a.y1 > 1.2 * (a.y1 - a.y0)) {
      out.push({ page: r.page, lines: r.lines.map((l) => ({ ...l })) })
      continue
    }
    for (const l of r.lines) {
      const k = last.lines.at(-1)!
      if (Math.abs(k.y0 - l.y0) < 0.35 * (l.y1 - l.y0)) (k.x0 = Math.min(k.x0, l.x0)), (k.x1 = Math.max(k.x1, l.x1))
      else last.lines.push({ ...l })
    }
  }
  return out
}

/** 选中的文字，译文除外。 */
export function textIn(range: Range): string {
  const part = range.cloneContents()
  part.querySelectorAll('.told, .del').forEach((e) => e.remove())
  part.querySelectorAll('br').forEach((e) => e.replaceWith('\n'))
  return part.textContent!
}

/** 接上行尾断开的词，去掉多余的空白。 */
export const tidy = (s: string) => joinAccents(s.replace(/([\p{L}])-\n(?=\p{Ll})/gu, '$1').replace(/\s+/g, ' ').trim())

/** 页面上的一处公式；换上的新文字里的没有。 */
export const formulaAt = (p: Passage, id: string): Formula | null => {
  const [i, k] = id.split(' ').map(Number)
  const f = p.sentences[i]?.formulas[k]
  return f && !('tex' in f) ? f : null
}
