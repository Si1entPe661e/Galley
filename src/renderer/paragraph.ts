import type { Part, Passage } from '../shared/passages'
import { matched, rejoined, words } from '../shared/text'
import type { Change, Doc, Version } from '../shared/types'
import { placed } from './locate'
import { type PdfFile, type Region, type TextIndex, fontsOn, inkOf, manner } from './pdf'
import { passagesFor } from './translation'

// 一处改动所在的整段，在新旧两份 PDF 上各是哪几行。换行变了，单独一句嵌不回去，要换就换整段。

type Line = Region['lines'][number]

const cross = (a: Line, b: Line) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.35 * Math.min(a.y1 - a.y0, b.y1 - b.y0) && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.001
const on = (p: Passage, r: Region) => p.parts.some((q) => q.page === r.page && q.lines.some((l) => r.lines.some((k) => cross(k, l))))
/** 这几处是不是整个都在这几段里。 */
const holds = (ps: Passage[], rs: Region[]) => rs.every((r) => r.lines.every((l) => ps.some((p) => on(p, { page: r.page, lines: [l] }))))

export interface Pair {
  old: Passage[]
  fresh: Passage[]
  /** 两边的字，以及旧的第 i 个对着新的第几个。 */
  x: number[]
  y: number[]
  pair: number[]
  /** 这几段里的各处改动。 */
  ids: string[]
  /** 新的第几个字是哪一处写的。 */
  by: Map<number, string>
}

interface Spot {
  x: Change
  before: Region[]
  after: Region[]
}

const inside = (index: TextIndex, ps: Passage[]) => ps.flatMap((p) => p.parts).flatMap((q) => index.inside({ page: q.page, lines: q.lines }))

/** 新旧两边对得上的几段：除了改动的地方，别的字都一样。对不上的为空。 */
export async function paired(doc: Doc, v: Version, c: Change, old: PdfFile, fresh: PdfFile): Promise<Pair | null> {
  const [a, b] = [await old.index, await fresh.index]
  const spots = async (x: Change): Promise<Spot> => ({ x, before: await placed(doc, v, x, old, 'old', false).catch(() => []), after: await placed(doc, v, x, fresh, 'new', false).catch(() => []) })
  const own = await spots(c)
  const others = await Promise.all(v.changes.filter((x) => x.id !== c.id && x.chosen >= 0 && x.file === c.file).map(spots))
  const [P, Q] = [await passagesFor(old), await passagesFor(fresh)]
  // 两栏之间夹着图注时，一段里会混进图注的半截，次序也跟着图走：整段对不上，就按各栏里的一块一块对
  const apart = (l: Passage[]) => l.flatMap((p) => p.parts.map((q) => ({ ...p, parts: [q] })))
  return gather(a, b, P, Q, own, others) ?? gather(a, b, apart(P), apart(Q), own, others)
}

function gather(a: TextIndex, b: TextIndex, P: Passage[], Q: Passage[], own: Spot, others: Spot[]): Pair | null {
  const meet = (all: Passage[], rs: Region[]) => all.flatMap((p, i) => (rs.some((r) => on(p, r)) ? [i] : []))
  let [i, j] = [meet(P, own.before), meet(Q, own.after)]
  if (!i.length || !j.length || i.length > 6 || j.length > 6) return null
  for (let turn = 0; turn < 8; turn++) {
    const group = [own, ...others.filter((o) => o.before.some((r) => i.some((k) => on(P[k], r))))]
    // 别的改动伸到了下一段，一起换
    const [more, news] = [group.flatMap((g) => meet(P, g.before)), group.flatMap((g) => meet(Q, g.after))]
    if (more.some((k) => !i.includes(k)) || news.some((k) => !j.includes(k))) {
      ;[i, j] = [[...i, ...more], [...j, ...news]].map((l) => [...new Set(l)].sort((s, t) => s - t))
      if (i.length > 10 || j.length > 10) return null
      continue
    }
    const [ps, qs] = [i.map((k) => P[k]), j.map((k) => Q[k])]
    const [x, y] = [inside(a, ps), inside(b, qs)]
    if (!x.length || !y.length || x.length * y.length > 4e6) return null
    const [xs, ys] = [x.map((k) => a.words[k]), y.map((k) => b.words[k])]
    const pair = matched(xs, ys)
    const mine = (index: TextIndex, side: 'before' | 'after') => new Map(group.flatMap((g) => g[side].flatMap((r) => index.inside(r)).map((k): [number, string] => [k, g.x.id])))
    const [cut, put] = [mine(a, 'before'), mine(b, 'after')]
    // 新加的一句和后面一句开头相同时，后面那句的字要对到它自己那里
    for (let n = x.length - 2; n >= 0; n--) {
      const q = pair[n + 1] - 1
      const mark = cut.get(x[n])
      if (pair[n] >= 0 && pair[n] < q && ys[q] === ys[pair[n]] && mark === put.get(y[q]) && mark !== put.get(y[pair[n]])) pair[n] = q
    }
    const [sx, sy] = rejoined(xs, ys, pair)
    const met = new Set(pair)
    // 编号会跟着变
    const real = (w: string) => w.length > 1 && !/\d/.test(w)
    const lost = xs.filter((w, n) => pair[n] < 0 && !sx.has(n) && !cut.has(x[n]) && real(w))
    const extra = ys.filter((w, n) => !met.has(n) && !sy.has(n) && !put.has(y[n]) && real(w))
    if (lost.length + extra.length <= Math.max(3, 0.04 * Math.max(x.length, y.length))) {
      if (!holds(ps, own.before)) return null
      const seat = new Map(y.map((k, n) => [k, n]))
      const by = new Map([...put].flatMap(([k, id]): [number, string][] => (seat.has(k) ? [[seat.get(k)!, id]] : [])))
      return { old: ps, fresh: qs, x, y, pair, ids: group.map((g) => g.x.id), by }
    }
    // 分段的地方不一样，或者翻页时断成了两段：这边缺的字在旁边哪一段里，就把那一段也接上
    const twos = (l: string[]) => new Set(l.slice(1).map((w, n) => `${l[n]} ${w}`))
    const near = (all: Passage[], index: TextIndex, at: number[], want: string[]) => {
      const seek = twos(want)
      if (!seek.size) return at
      let best = { k: -1, n: Math.min(1, seek.size - 1) }
      for (let k = Math.max(0, at[0] - 8); k < Math.min(all.length, at.at(-1)! + 9); k++) {
        if (at.includes(k)) continue
        const n = [...twos(inside(index, [all[k]]).map((w) => index.words[w]).filter(real))].filter((w) => seek.has(w)).length
        if (n > best.n) best = { k, n }
      }
      return best.k < 0 ? at : [...at, best.k].sort((s, t) => s - t)
    }
    const before = `${i} ${j}`
    ;[i, j] = [near(P, a, i, extra), near(Q, b, j, lost)]
    if (before === `${i} ${j}`) return null
  }
  return null
}

/** 一行连同伸出去的笔画：从哪里到哪里，单位 pt，按这一行自己的顶和底算。 */
async function reach(file: PdfFile, page: number, [x0, x1]: [number, number], y: number, step: 1 | -1, most: number): Promise<number> {
  const { width, height, dark } = await inkOf(file, page)
  const per = height / file.sizes[page - 1][1]
  const from = step < 0 ? Math.floor(y * height) - 1 : Math.ceil(y * height)
  for (let n = 0; n <= most * per; n++) {
    const row = from + n * step
    if (row < 0 || row >= height) return n / per
    let ink = false
    for (let x = Math.max(0, Math.floor(x0 * width)); x < Math.min(width, x1 * width) && !ink; x++) ink = dark[row * width + x] > 0
    if (!ink) return n / per
  }
  return 0
}

/** 上下挨着的几段连成一块，中间照原来的空。 */
function joined(ps: Passage[]): Part[] {
  const out: Part[] = []
  for (const q of ps.flatMap((p) => p.parts)) {
    const last = out.at(-1)
    const [a, b] = [last?.lines.at(-1), q.lines[0]]
    if (last && a && last.page === q.page && last.column === q.column && b.y0 > a.y0 && b.y0 - a.y1 < 2.2 * (b.y1 - b.y0)) out[out.length - 1] = { ...last, left: Math.min(last.left, q.left), right: Math.max(last.right, q.right), lines: [...last.lines, ...q.lines] }
    else out.push(q)
  }
  return out
}

const span = (q: Part): [number, number] => [Math.min(...q.lines.map((l) => l.x0)), Math.max(...q.lines.map((l) => l.x1))]
/** 两旁空着时一直到栏的边缘；绕着图表排的，只到文字为止。 */
async function wide(file: PdfFile, q: Part): Promise<[number, number]> {
  const [x0, x1] = span(q)
  const { width, height, dark } = await inkOf(file, q.page)
  const gap = 1.5 / file.sizes[q.page - 1][0]
  const clear = (a: number, b: number) => {
    for (let y = Math.floor(q.lines[0].y0 * height); y < q.lines.at(-1)!.y1 * height; y++) for (let x = Math.max(0, Math.floor(a * width)); x < Math.min(width, b * width); x++) if (dark[y * width + x]) return false
    return true
  }
  return [q.left < x0 && clear(q.left - gap, x0 - gap) ? q.left - gap : x0 - gap, q.right > x1 && clear(x1 + gap, q.right + gap) ? q.right + gap : x1 + gap]
}

/** 两行之间墨最少的地方。 */
async function split(file: PdfFile, q: Part, k: number): Promise<number> {
  const { width, height, dark } = await inkOf(file, q.page)
  const [a, b] = [q.lines[k], q.lines[k + 1]]
  const [x0, x1] = span(q)
  let best = { ink: Infinity, y: b.y0 }
  for (let y = Math.round((b.y0 + 0.1 * (b.y1 - b.y0)) * height); y > (a.y0 + 0.76 * (a.y1 - a.y0)) * height; y--) {
    let ink = 0
    for (let x = Math.floor(x0 * width); x < Math.min(width, x1 * width); x++) ink += dark[y * width + x]
    if (ink < best.ink) best = { ink, y: y / height }
  }
  return best.y
}

/** 旧的一块一块占着哪里，新的各行分到哪一块里。首行的基线对着首行的。 */
export async function poured(p: Pair, old: PdfFile, fresh: PdfFile): Promise<{ before: Region[]; after: Region[]; share: Region[][] }> {
  const [from, to] = [joined(p.old), joined(p.fresh)]
  const [w, u] = [await Promise.all(from.map((q) => wide(old, q))), await Promise.all(to.map((q) => wide(fresh, q)))]
  const tall = (file: PdfFile, q: Part) => file.sizes[q.page - 1][1]
  const up = 0.4 + Math.max(...(await Promise.all([...from.map((q, i) => reach(old, q.page, w[i], q.lines[0].y0, -1, 4)), ...to.map((q, i) => reach(fresh, q.page, u[i], q.lines[0].y0, -1, 4))])))
  const down = 0.4 + Math.max(...(await Promise.all([...from.map((q, i) => reach(old, q.page, w[i], q.lines.at(-1)!.y1, 1, 4)), ...to.map((q, i) => reach(fresh, q.page, u[i], q.lines.at(-1)!.y1, 1, 4))])))
  const before = from.map((q, i): Region => ({ page: q.page, lines: [{ x0: w[i][0], x1: w[i][1], y0: q.lines[0].y0 - up / tall(old, q), y1: q.lines.at(-1)!.y1 + down / tall(old, q) }] }))
  const after = to.map((q, i): Region => ({ page: q.page, lines: [{ x0: u[i][0], x1: u[i][1], y0: q.lines[0].y0 - up / tall(fresh, q), y1: q.lines.at(-1)!.y1 + down / tall(fresh, q) }] }))
  if (before.length === 1) return { before, after, share: [after] }
  const rows = (await Promise.all(to.map(async (q, i) => {
    const cuts = await Promise.all(q.lines.slice(0, -1).map((_, k) => split(fresh, q, k)))
    const [l] = after[i].lines
    return q.lines.map((_, k): Region => ({ page: q.page, lines: [{ ...l, y0: k ? cuts[k - 1] : l.y0, y1: k < cuts.length ? cuts[k] : l.y1 }] }))
  }))).flat()
  const share: Region[][] = before.map(() => [])
  let k = 0
  let used = 0
  const pt = (file: PdfFile, r: Region) => (r.lines[0].y1 - r.lines[0].y0) * file.sizes[r.page - 1][1]
  for (const r of rows) {
    const need = pt(fresh, r)
    while (k < before.length - 1 && used && used + need > pt(old, before[k]) + 0.35 * need) [k, used] = [k + 1, 0]
    used += need
    const last = share[k].at(-1)
    if (last?.page === r.page && Math.abs(last.lines[0].y1 - r.lines[0].y0) < 1e-6) share[k][share[k].length - 1] = { page: r.page, lines: [{ ...last.lines[0], y1: r.lines[0].y1 }] }
    else share[k].push(r)
  }
  return { before, after, share }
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
