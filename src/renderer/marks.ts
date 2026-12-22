import { type DiffPart, diff, pieces, plainTex, settle, words } from '../shared/text'
import type { Change } from '../shared/types'
import { render } from './components/TexText'
import { PLAIN } from './locate'
import type { PdfFile, Region, TextIndex } from './pdf'

// “修改后”沿用旧稿的版面，只在原处标出改动：
//   删除        原字保留，划掉
//   替换、新增  在框内重排，删去的字划掉，新的字着色；放不下时只排新文字
//   只改格式    点状下划线
//   公式、图表  框内换成新版的样子

/** 框内重排的一段，长度单位为 pt。 */
export interface Block {
  page: number
  /** 需要盖住的原文。 */
  cover: Region['lines']
  /** 排进去的文字占到的范围。 */
  used: Region['lines']
  left: number
  top: number
  width: number
  height: number
  font: number
  leading: number
  html: { __html: string }
  lang: string
  face: string
  clipped: boolean
}

export interface Mark {
  cuts: Region[]
  dots: Region[]
  blocks: Block[]
  /** 从新版 PDF 截取。 */
  crop: boolean
}

const none: Mark = { cuts: [], dots: [], blocks: [], crop: false }
const GRAPHIC = /\\begin\{(?!itemize|enumerate|quote|abstract)|\\\[|\$\$|\\includegraphics/
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

const tidyTex = (s: string) => s.replace(/(^|[^\\])%[^\n]*/g, '$1').replace(/\\label\s*\{[^{}]*\}/g, '').replace(/\\footnote\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
/** 读者看得见的部分。 */
const visible = (s: string) => tidyTex(s).replace(/\\(?![a-zA-Z]*(?:cite|ref))[a-zA-Z]+\*?/g, '').replace(/[{}~\s]/g, '')

export async function markOf(c: Change, file: PdfFile, regions: Region[]): Promise<Mark> {
  if (c.chosen < 0 || !regions.length) return none
  const text = c.candidates[c.chosen]
  if (!text.trim()) return { ...none, cuts: regions }
  const raw = c.file === PLAIN
  const parts = diff(c.original, text)
  const changed = parts.filter((p) => p.kind !== 'same' && (raw ? p.text.trim() : visible(p.text)))
  if (changed.every((p) => p.kind === 'del')) {
    const spots = inPlace(await file.index, c.original, raw, parts, regions, changed.length > 0)
    if (!changed.length) return { ...none, dots: spots ?? regions }
    if (spots) return { ...none, cuts: spots }
  }
  if (!raw && GRAPHIC.test(c.original + text)) return { ...none, crop: true }
  return { ...none, blocks: typeset(settle(raw ? parts : diff(tidyTex(c.original), tidyTex(text))), raw, regions, file) }
}

/** 原文中改动的部分在页面上的位置。 */
function inPlace(index: TextIndex, original: string, raw: boolean, parts: DiffPart[], regions: Region[], cuts: boolean): Region[] | null {
  const own = words(raw ? original : plainTex(original))
  const hit = index.span(own.map((w) => w.t), regions[0].page)
  if (!hit) return null
  const pair = lcs(own.map((w) => w.t), index.words.slice(hit.start, hit.end)).map((j) => (j < 0 ? -1 : j + hit.start))
  const before = (at: number) => own.findLastIndex((w, i) => w.e <= at && pair[i] >= 0)
  const after = (at: number) => own.findIndex((w, i) => w.s >= at && pair[i] >= 0)
  const range = (s: number, e: number): Region[] => {
    const body = original.slice(s, e)
    const lead = s + body.length - body.trimStart().length
    const tail = s + body.trimEnd().length
    // 以文字开头或结尾时精确到该词，否则（标点、引文、公式）取到相邻的词为止
    const first = own.findIndex((w, i) => w.s === lead && pair[i] >= 0)
    const last = own.findIndex((w, i) => w.e === tail && pair[i] >= 0)
    const [p, n] = [before(s), after(e)]
    const from = first >= 0 ? index.edge(pair[first]) : p >= 0 ? index.edge(pair[p], true) : index.edge(hit.start)
    const to = last >= 0 ? index.edge(pair[last], true) : n >= 0 ? index.edge(pair[n]) : index.edge(hit.end - 1, true)
    if (from.page > to.page || (from.page === to.page && from.c >= to.c)) return []
    // 跨页时不含页码与页眉
    return index
      .strip(from, to)
      .map((r) => ({ ...r, lines: r.lines.filter((l) => regions.some((g) => g.page === r.page && g.lines.some((x) => Math.min(x.y1, l.y1) - Math.max(x.y0, l.y0) > 0.4 * (l.y1 - l.y0)))) }))
      .filter((r) => r.lines.length)
  }
  const out: Region[] = []
  // 相同部分的空白长度可能与原文不同，按词数推进
  const source = pieces(original)
  let k = 0
  let at = 0
  let [low, high] = [Infinity, -1]
  for (const p of parts) {
    const size = p.kind === 'add' ? 0 : pieces(p.text).reduce((n) => n + (source[k++]?.length ?? 0), 0)
    if (p.kind === 'del' && cuts && (raw ? p.text.trim() : visible(p.text))) {
      const r = range(at, at + size)
      if (!r.length) return null
      out.push(...r)
    }
    if (p.kind !== 'same' && p.text.trim()) {
      low = Math.min(low, at)
      high = Math.max(high, at + (p.kind === 'del' ? size : 0))
    }
    at += size
  }
  if (cuts) return out
  const r = high > low ? range(low, high) : []
  return r.length ? r : null
}

/** a 中每个词对应 b 的第几个，没有则为 -1。 */
function lcs(a: string[], b: string[]): number[] {
  const w = b.length + 1
  const L = new Uint16Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1])
  const out = a.map(() => -1)
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) out[i++] = j++
    else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++
    else j++
  }
  return out
}

let bench: HTMLElement | null = null

const escape = (s: string) => s.replace(/[&<>]/g, (m) => `&#${m.charCodeAt(0)};`)

function html(node: ReturnType<typeof render>[number]): string {
  if (typeof node === 'string') return escape(node.trim() ? node : ' ')
  const { className = '', children = '', dangerouslySetInnerHTML: inner } = node!.props as { className?: string; children?: string; dangerouslySetInnerHTML?: { __html: string } }
  return `<b class="${className}">${inner ? inner.__html : escape(children)}</b>`
}

/** 每个词一个元素，便于按位置断开。 */
const tokens = (parts: DiffPart[], raw: boolean): string[] =>
  parts.flatMap((p) =>
    (raw ? p.text.match(/\s+|\p{Script=Han}|[^\s\p{Script=Han}]+/gu) ?? [] : render(p.text))
      .filter((node) => node !== null)
      .map((node) => `<span class="${p.kind}">${html(node)}</span>`)
  )

interface Frame {
  page: number
  cover: Region['lines']
  /** 页宽。 */
  paper: number
  left: number
  top: number
  width: number
  height: number
  pitch: number
  size: number
  /** 首行缩进与末行右侧留给下一句的宽度。 */
  indent: number
  rest: number
}

/** 字体的上、下伸部与字号之比。 */
const metrics = new Map<string, { up: number; down: number }>()
function metricsOf(face: string) {
  let m = metrics.get(face)
  if (!m) {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.font = `100px ${face}`
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('x')
    metrics.set(face, (m = { up: up / 100, down: down / 100 }))
  }
  return m
}

function frame({ page, lines }: Region, [pw, ph]: [number, number], face: string): Frame {
  const { up, down } = metricsOf(face)
  const x0 = Math.min(...lines.map((l) => l.x0))
  const x1 = Math.max(...lines.map((l) => l.x1))
  const heights = lines.map((l) => (l.y1 - l.y0) * ph).sort((a, b) => a - b)
  const size = heights[heights.length >> 1]
  const pitch = lines.length > 1 ? Math.max(size * 1.1, ((lines.at(-1)!.y0 - lines[0].y0) / (lines.length - 1)) * ph) : size * 1.3
  return {
    page,
    cover: lines,
    paper: pw,
    left: x0 * pw,
    // 使首行基线与原文重合
    top: lines[0].y0 * ph + (0.76 - (up - down) / 2) * size - pitch / 2,
    width: (x1 - x0) * pw,
    height: pitch * lines.length,
    pitch,
    size,
    indent: (lines[0].x0 - x0) * pw,
    rest: lines.length > 1 ? (x1 - lines.at(-1)!.x1) * pw : 0
  }
}

const shape = (f: Frame) =>
  (f.indent > 1 ? `<i style="float:left;width:${f.indent}px;height:${f.pitch * 0.8}px"></i>` : '') +
  (f.rest > 1 ? `<i style="float:right;width:0;height:${f.height - f.pitch * 0.9}px"></i><i style="float:right;clear:right;width:${f.rest}px;height:${f.pitch * 0.8}px"></i>` : '')

/** 文字比原文短时，框只围住排到的几行。 */
function fill(f: Frame, el: HTMLElement, last: DOMRect, leading: number): Region['lines'] {
  const { top, left } = el.getBoundingClientRect()
  const rows = Math.max(1, Math.round((last.top + last.height / 2 - top) / leading + 0.5))
  const n = Math.min(f.cover.length, Math.max(1, Math.ceil((rows * leading) / f.pitch - 0.2)))
  const lines = f.cover.slice(0, n)
  // 行与原文一一对应时，末行到文字结束为止
  if (Math.abs(leading - f.pitch) > 0.1) return lines
  const end = lines[n - 1]
  return [...lines.slice(0, -1), { ...end, x1: Math.min(end.x1, (f.left + last.right - left) / f.paper) }]
}

/** 在给定字号下依次排进各框；放不下返回 null，force 时截断。dense 时行数可以多于原文，否则逐行对齐。 */
function flowInto(frames: Frame[], list: string[], face: string, ratio: number, dense: boolean, force: boolean): Block[] | null {
  const out: Block[] = []
  const { up, down } = metricsOf(face)
  let from = 0
  for (const [i, f] of frames.entries()) {
    const font = f.size * ratio
    const rows = Math.round(f.height / f.pitch)
    const leading = f.height / (dense ? Math.max(rows, Math.floor(f.height / (font * 1.12))) : rows)
    const head = shape(f)
    const el = bench!
    el.style.cssText = `--face:${face};width:${f.width}px;font-size:${font}px;line-height:${leading}px`
    el.innerHTML = head + list.slice(from).join('')
    const skip = el.children.length - (list.length - from)
    // 文字底边距所在行底边的距离
    const under = (leading - font * (up + down)) / 2
    const limit = el.getBoundingClientRect().top + f.height + leading * 0.1 - under
    let n = list.length - from
    const spans = [...el.children].slice(skip)
    if (n && spans.at(-1)!.getBoundingClientRect().bottom > limit) {
      let [lo, hi] = [0, n - 1]
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (spans[mid].getBoundingClientRect().bottom > limit) hi = mid
        else lo = mid + 1
      }
      n = lo
    }
    const last = spans.slice(0, n).findLast((e) => e.textContent!.trim())
    const end = from + n === list.length
    const final = i === frames.length - 1
    // 截断时文字占满整处
    const used = final && !end ? f.cover : last ? fill(f, el, last.getBoundingClientRect(), leading) : []
    if (final && !end && !force) return null
    out.push({ page: f.page, cover: f.cover, used, left: f.left, top: f.top, width: f.width, height: f.height, font, leading, html: { __html: head + list.slice(from, final && !end ? undefined : from + n).join('') }, lang: el.lang, face, clipped: final && !end })
    from += n
  }
  return out
}

/** 把一段文字排进原来的位置。 */
export function typeset(parts: DiffPart[], raw: boolean, regions: Region[], { sizes, face }: PdfFile): Block[] {
  if (!bench) {
    bench = document.createElement('div')
    bench.className = 'patch bench'
    document.body.append(bench)
  }
  bench.lang = HAN.test(parts.map((p) => p.text).join('')) ? 'zh' : 'en'
  const frames = regions.map((r) => frame(r, sizes[r.page - 1], face))
  const full = tokens(parts, raw)
  const clean = parts.some((p) => p.kind === 'del') ? tokens(parts.filter((p) => p.kind !== 'del'), raw) : full
  try {
    for (const [list, least] of [[full, 0.76], [clean, 0.6]] as const)
      for (let r = 1; r >= least; r -= 0.02) {
        const done = flowInto(frames, list, face, r, false, false) ?? flowInto(frames, list, face, r, true, false)
        if (done) return done
      }
    return flowInto(frames, clean, face, 0.6, true, true)!
  } finally {
    bench.textContent = ''
  }
}
