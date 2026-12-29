import type { Passage } from '../shared/passages'
import { words } from '../shared/text'
import type { Change, Doc, Version } from '../shared/types'
import { authorBlock, noteParts } from '../shared/looks'
import { type Separate, apart, partsOf } from './apart'
import { type Spot, bandOf } from './bands'
import { placed } from './locate'
import { type PdfFile, type Region, type TextIndex, fontsOn, manner } from './pdf'
import { passagesFor } from './translation'

// 一处改动所在的几行，在新旧两份 PDF 上各是哪几行。换行变了，单独一句嵌不回去，要换就把跟着变的几行一起换。

type Line = Region['lines'][number]

const cross = (a: Line, b: Line) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.35 * Math.min(a.y1 - a.y0, b.y1 - b.y0) && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.001
const on = (p: Passage, r: Region) => p.parts.some((q) => q.page === r.page && q.lines.some((l) => r.lines.some((k) => cross(k, l))))

export interface Pair extends Separate {
  /** 改到的是哪几段。 */
  old: Passage[]
  fresh: Passage[]
}

/** 新旧两边各切哪几条：除了改动的地方，别的字都一样。切不出来的为空。 */
export async function paired(doc: Doc, v: Version, c: Change, old: PdfFile, fresh: PdfFile): Promise<Pair | null> {
  const spots = async (x: Change): Promise<Spot> => ({ x, before: await placed(doc, v, x, old, 'old', false).catch(() => []), after: await placed(doc, v, x, fresh, 'new', false).catch(() => []) })
  const own = await spots(c)
  const others = (await Promise.all(v.changes.filter((x) => x.id !== c.id && x.chosen >= 0).map(spots))).flatMap(partsOf)
  const band = authorBlock(c) || noteParts(c)?.whole ? await apart(doc, v, own, others, old, fresh) : await bandOf(own, others, old, fresh)
  const of = async (file: PdfFile, rs: Region[]) => (await passagesFor(file)).filter((p) => rs.some((r) => on(p, r)))
  return band && { ...band, old: await of(old, own.before), fresh: await of(fresh, own.after) }
}

/** 分段的样子变了没有：缩进、行距、居中、左右边。 */
export function moved({ old, fresh }: Pair, a: PdfFile, b: PdfFile): boolean {
  if (old.length !== fresh.length) return true
  return old.some((p, i) => {
    const q = fresh[i]
    const at = (file: PdfFile, x: Passage) => (x.parts[0].lines[0].x0 - x.parts[0].left) * file.sizes[x.parts[0].page - 1][0]
    return p.centered !== q.centered || Math.abs(p.size - q.size) > 0.3 || (p.pitch > 0 && q.pitch > 0 && Math.abs(p.pitch - q.pitch) > 0.4) || Math.abs(at(a, p) - at(b, q)) > 2
  })
}

export interface Style {
  name: string
  /** 几 pt。 */
  size: number
  /** 印着的字母，分大小写。 */
  letters: string
}
/** 一个词印着的字。within 是框出来的几块，印到了外面另一行的不算：图里末一个词会和图注的头一个词连着。 */
const bitsOf = (index: TextIndex, i: number, within?: Region[]) => {
  const all = index.bits(i)
  const inside = (y: number) => within?.some((r) => r.page === index.edge(i).page + 1 && r.lines.some((l) => y >= l.y0 && y <= l.y1))
  return within ? all.filter(({ item: { y, h } }) => inside(y + h / 2) || (y < all[0].item.y + all[0].item.h && y + h > all[0].item.y)) : all
}
/** 框里的各个词。 */
export const wordsOf = (index: TextIndex, list: number[], within: Region[]) =>
  list.map((i) => {
    const own = bitsOf(index, i, within)
    return own.length < index.bits(i).length ? words(own.map((b) => b.c).join(''))[0]?.t ?? index.words[i] : index.words[i]
  })
/** 这几个词各印成什么字体、多大。 */
export async function stylesOf(file: PdfFile, list: number[], within?: Region[]): Promise<Style[]> {
  const index = await file.index
  const out: Style[] = []
  for (const i of list) {
    const { page } = index.edge(i)
    const names = await fontsOn(file, page + 1)
    const bits = bitsOf(index, i, within)
    out.push({ name: [...new Set(bits.map((b) => names.get(b.item.font ?? '') ?? ''))].join(' '), size: Math.max(0, ...bits.map((b) => b.item.advance?.size ?? b.item.h * file.sizes[page][1])), letters: bits.map((b) => b.c).join('').normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '') })
  }
  return out
}

/** 每个词印在哪里，单位 pt。 */
const spotsOf = (index: TextIndex, sizes: PdfFile['sizes'], list: number[]) =>
  list.map((i) => {
    const { page } = index.edge(i)
    const [w, h] = sizes[page]
    const { x0, x1, y0, y1 } = index.strip(index.edge(i), index.edge(i, true))[0]?.lines[0] ?? { x0: 0, x1: 0, y0: 0, y1: 0 }
    return { page, x0: x0 * w, x1: x1 * w, y0: y0 * h, y1: y1 * h }
  })
type Spots = ReturnType<typeof spotsOf>
const beside = (s: Spots[number], t: Spots[number]) => s.page === t.page && Math.min(s.y1, t.y1) - Math.max(s.y0, t.y0) > 0.4 * Math.min(s.y1 - s.y0, t.y1 - t.y0)
/** 各个词是不是一行的头一个。 */
export const firsts = (index: TextIndex, sizes: PdfFile['sizes'], list: number[]) => spotsOf(index, sizes, list).map((s, i, all) => !i || !beside(all[i - 1], s))

const middle = (l: number[]) => [...l].sort((a, b) => a - b)[l.length >> 1]
/** 整张图、整张表放大缩小了的，里面的旧词各变成几倍：同一行里隔开的两格，间隔也变成这么多倍；或者连着好几行的字全是这样。 */
export function scaled(rate: number[], pair: number[], s: Spots, t: Spots, em: number[]): Map<number, number> {
  const out = new Map<number, number>()
  const kind = rate.map((r) => Math.round(Math.log(r) / 0.04))
  // 前一个词在同一行里，隔着一格
  const gap = pair.map((j, i) => (i && j > 0 && pair[i - 1] === j - 1 && beside(s[i - 1], s[i]) && beside(t[j - 1], t[j]) && s[i].x0 - s[i - 1].x1 > em[i] ? (t[j].x0 - t[j - 1].x1) / (s[i].x0 - s[i - 1].x1) : 0))
  for (const k of new Set(kind)) {
    const own = kind.flatMap((x, i) => (x === k && pair[i] >= 0 ? [i] : []))
    if (!k || !own.length) continue
    const by = middle(own.map((i) => rate[i]))
    const near = gap.flatMap((g, i) => (g && (kind[i] === k || kind[i - 1] === k) ? [i] : []))
    const inner = near.filter((i) => kind[i] === kind[i - 1])
    const rows = own.filter((i, n) => !n || !beside(t[pair[own[n - 1]]], t[pair[i]])).length
    if (inner.length && (Math.abs(middle(inner.map((i) => gap[i])) / by - 1) < 0.03 || (rows > 2 && inner.length * 2 > near.length))) for (const i of own) out.set(i, by)
  }
  return out
}

/** 同一个词换了字体、大小或大小写。两份 PDF 用的不是同一套字体时，只比粗细和斜正。whole 是图表这样的整块在两边的范围：跟着整块一起放大缩小的不算。 */
export async function restyled(a: PdfFile, x: number[], b: PdfFile, y: number[], pair: number[], whole?: [Region[], Region[]]): Promise<Set<number>> {
  const [p, q] = [await stylesOf(a, x, whole?.[0]), await stylesOf(b, y, whole?.[1])]
  const mine = new Set(p.map((s) => s.name))
  const shared = q.some((s) => mine.has(s.name))
  const way = (s: string) => s.split(' ').map(manner).join(' ')
  const by = whole ? scaled(pair.map((j, i) => (j >= 0 && p[i].size && q[j].size ? q[j].size / p[i].size : 1)), pair, spotsOf(await a.index, a.sizes, x), spotsOf(await b.index, b.sizes, y), p.map((s) => s.size)) : null
  return new Set(pair.flatMap((j, i) => {
    if (j < 0) return []
    const [rate, size] = [by?.get(i), p[i].size * (by?.get(i) ?? 1)]
    // 小一号的字常是另一个字体文件
    const other = shared && !rate ? p[i].name !== q[j].name : way(p[i].name) !== way(q[j].name)
    return other || Math.abs(size - q[j].size) > 0.04 * size || p[i].letters !== q[j].letters ? [j] : []
  }))
}

/** 只留字母和数字，两边才好比。 */
export const flat = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
