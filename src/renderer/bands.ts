import { matched, plainTex, rejoined, words } from '../shared/text'
import type { Change } from '../shared/types'
import { INK, type PdfFile, type Region, columnOf, inkOf, inked, snug } from './pdf'

// 换上去的一块从哪里切：旧稿一栏里的一条，换成新版一栏里的一条。上下两边都没有笔画穿过，
// 除了改动的，两条里的字一样，所以每一行不多不少正好出现一次。

export interface Spot {
  x: Change
  before: Region[]
  after: Region[]
}

/** 上下都空着的一截：几行字，或者一条公式、一张图。单位是像素。 */
interface Slice {
  y0: number
  y1: number
  words: number[]
  /** 头一行字上面、末一行字下面，有几道没有字的（横线、图）。 */
  head: number
  tail: number
  /** 伸到了另一栏。 */
  wall: boolean
}
interface Column {
  file: PdfFile
  page: number
  /** 0 是通栏，1、2 是左栏和右栏。 */
  half: 0 | 1 | 2
  from: number
  to: number
  /** 整页高几个像素。 */
  height: number
  slices: Slice[]
  /** 各个词在第几截里。 */
  at: Map<number, number>
}
type Range = [number, number]

export interface Band {
  before: Region[]
  after: Region[]
  /** 新的哪几截排在旧的第几条里。 */
  share: Region[][]
  foot: Foot[]
  /** 两边的字，以及旧的第 i 个对着新的第几个。 */
  x: number[]
  y: number[]
  pair: number[]
  /** 这几条里的各处改动。 */
  ids: string[]
  /** 新的第几个字是哪一处写的。 */
  by: Map<number, string>
}

/** 编号会跟着变，单个字母多半是公式里的。 */
const real = (w: string) => /\p{L}{2}|\p{Script=Han}/u.test(w) && !/\d/.test(w)
const hull = (r: Range | null, ks: number[]): Range | null => (ks.length ? [Math.min(r?.[0] ?? Infinity, ...ks), Math.max(r?.[1] ?? -1, ...ks)] : r)

/** 几行都在同一页的同一栏里时，是哪一栏。whole 是不分栏，整页宽地看。 */
function columnOn(file: PdfFile, rs: Region[], whole = false): { page: number; half: 0 | 1 | 2 } | null {
  const [page, lines] = [rs[0]?.page, rs.flatMap((r) => r.lines)]
  if (!lines.length || rs.some((r) => r.page !== page)) return null
  if (whole || !file.edges[page - 1]?.columns || lines.some((l) => l.x0 < 0.49 && l.x1 > 0.51)) return { page, half: 0 }
  return lines.every((l) => l.x1 < 0.52) ? { page, half: 1 } : lines.every((l) => l.x0 > 0.48) ? { page, half: 2 } : null
}

const columns = new WeakMap<PdfFile, Map<string, Promise<Column>>>()
function columnAt(file: PdfFile, { page, half }: { page: number; half: 0 | 1 | 2 }): Promise<Column> {
  const known = columns.get(file) ?? new Map<string, Promise<Column>>()
  columns.set(file, known)
  let p = known.get(`${page} ${half}`)
  if (!p) known.set(`${page} ${half}`, (p = cut(file, page, half)))
  return p
}

async function cut(file: PdfFile, page: number, half: 0 | 1 | 2): Promise<Column> {
  const [{ width, height, dark }, index] = [await inkOf(file, page), await file.index]
  const { left, right } = file.edges[page - 1]
  const [from, to] = [half === 2 ? 0.5 : Math.max(0, left - 0.02), half === 1 ? 0.5 : Math.min(1, right + 0.02)]
  const pt = height / file.sizes[page - 1][1]
  const [x0, x1, mid] = [Math.floor(from * width), Math.ceil(to * width), Math.round(width / 2)]
  const all: Slice[] = []
  for (let y = 0, open = false; y < height; y++) {
    const ink = dark.subarray(y * width + x0, y * width + x1).includes(1)
    if (ink && !open) all.push({ y0: y, y1: y + 1, words: [], head: 0, tail: 0, wall: false })
    if (ink) {
      const s = all.at(-1)!
      s.y1 = y + 1
      s.wall ||= !!half && dark[y * width + mid - 1] + dark[y * width + mid] > 1
    }
    open = ink
  }
  const near = (y: number) => all.reduce((best, s, k) => { const far = Math.max(s.y0 - y, y - s.y1, 0); return far < best.far ? { k, far } : best }, { k: -1, far: 6 * pt }).k
  for (const i of index.inside({ page, lines: [{ x0: from, x1: to, y0: 0, y1: 1 }] })) {
    const { y, h } = index.spot(i)
    all[near((y + h / 2) * height)]?.words.push(i)
  }
  for (const s of all) if (!s.words.length) s.head = s.tail = 1
  // 上划线、求和号的上下限这样没有字的一小截，跟着挨得近的那一截
  const slices: Slice[] = []
  let loose = false
  for (const [k, s] of all.entries()) {
    const last = slices.at(-1)
    const gap = last ? s.y0 - last.y1 : Infinity
    const weak = s.y1 - s.y0 < 8 * pt && !s.words.some((i) => real(index.words[i]))
    if (last && gap < 3 * pt && (loose || (weak && gap <= (all[k + 1]?.y0 ?? Infinity) - s.y1))) Object.assign(last, { y1: s.y1, head: last.head + (last.words.length ? 0 : s.head), tail: s.tail + (s.words.length ? 0 : last.tail), words: [...last.words, ...s.words], wall: last.wall || s.wall }), (loose = loose && weak)
    else slices.push({ ...s }), (loose = weak)
  }
  return { file, page, half, from, to, height, slices, at: new Map(slices.flatMap((s, k) => s.words.map((i): [number, number] => [i, k]))) }
}

/** 四边切没切到笔画。 */
export async function severed(file: PdfFile, { page, lines: [l] }: Region): Promise<boolean> {
  const { width, height, dark } = await inkOf(file, page)
  const [x0, x1, y0, y1] = [l.x0 * width, l.x1 * width, l.y0 * height, l.y1 * height].map(Math.round)
  const on = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height && dark[y * width + x] > 0
  for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) for (const y of [y0, y1]) if (on(x, y - 1) && on(x, y)) return true
  for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) for (const x of [x0, x1]) if (on(x - 1, y) && on(x, y)) return true
  return false
}
/** 在一块下面让地方时，从哪一栏的哪个高度（占页高的几成）切开，什么都碰不到。 */
export interface Foot {
  column: 0 | 1 | 2
  foot: number
  /** 新增的第一条脚注上方要留一道横线。 */
  rule?: boolean
}
export async function footOf(file: PdfFile, r: Region): Promise<Foot | null> {
  await file.index
  const at = columnOn(file, [r])
  if (!at) return null
  const { height, slices } = await columnAt(file, at)
  const y = Math.max(...r.lines.map((l) => l.y1)) * height
  // 离底边最近的一道空；差得不到 2 pt 才算
  const [best] = slices.map((s, k) => Math.max(s.y1, Math.min(slices[k + 1]?.y0 ?? height, y))).sort((a, b) => Math.abs(a - y) - Math.abs(b - y))
  return best !== undefined && Math.abs(best - y) < 2 * INK ? { column: at.half, foot: best / height } : null
}

/** 把新注的整行放在旧栏最后一行下面，页码跟着往下移。旧稿只占一道空白。 */
export async function appendNote(old: PdfFile, body: Region, fresh: PdfFile, note: Region[], id: string): Promise<Band | null> {
  const at = columnOn(old, [body])
  const printed = columnOn(fresh, note)
  if (!at || !printed) return null
  const a = await columnAt(old, at)
  const [m, n] = [await old.index, await fresh.index]
  const [pw, ph] = old.sizes[a.page - 1]
  const [qw] = fresh.sizes[printed.page - 1]
  const [left, right] = await columnOf(old, body)
  const [start] = await columnOf(fresh, note[0])
  const lines = note.flatMap((r) => r.lines)
  // 只截到注的末字，上一条注的下伸笔画可能就在右边。上面的横线另算。
  const box = { x0: start - 2 / qw, x1: Math.max(...lines.map((l) => l.x1)) + 2 / qw, y0: lines[0].y0, y1: lines.at(-1)!.y1 }
  const width = (box.x1 - start) * qw
  if (box.y0 < 0.45 || width > (a.to - left) * pw || lines.some((l) => l.x0 < box.x0)) return null
  const row = async (l: typeof box) => snug(fresh, printed.page, { ...l, x0: box.x0, x1: box.x1 })
  const top = await row(lines[0]), low = await row(lines.at(-1)!)
  // 下一条注的编号顶得很近，最下面不到一磅里有空行就截在那里
  const { dark: ink, width: iw } = await inkOf(fresh, printed.page)
  const [ix0, ix1, ih] = [Math.round(box.x0 * iw), Math.round(box.x1 * iw), ink.length / iw]
  const end = Math.ceil(low.y1 * ih)
  let y1 = low.y1
  for (let r = end; r > end - 1.5 * INK; r--) if (!ink.subarray(r * iw + ix0, r * iw + ix1).includes(1)) { y1 = Math.min(y1, r / ih); break }
  const after = { page: printed.page, lines: [{ ...box, y0: top.y0, y1 }] }
  const y = n.inside(after)
  const own = new Set(n.most(note))
  if (!own.size || [...own].some((w) => !y.includes(w)) || y.some((w) => !own.has(w) && w !== y[0])) return null
  const k = a.slices.findLastIndex((s) => s.y0 < 0.8 * a.height || s.words.some((w) => !/^\d+$/.test(m.words[w])))
  if (k < 0) return null
  const last = a.slices[k]
  // 上一条注末尾的链接框伸到这一行。只有上一行原样印在新注前面时才连它一起换。
  if (await severed(fresh, after)) {
    const b = await columnAt(fresh, printed)
    const j = b.at.get(y[0])
    if (j === undefined || last.wall || b.slices[j].wall || !last.words.length) return null
    const x = last.words
    const all = b.slices[j].words
    if (all.length !== x.length + y.length || x.some((w, i) => m.words[w] !== n.words[all[i]]) || y.some((w, i) => w !== all[x.length + i])) return null
    const band = await framed([[a, [k, k]]], [[b, [j, j]]])
    return band && { ...band, x, y: all, pair: x.map((_, i) => i), ids: [id], by: new Map(y.map((_, i) => [x.length + i, id])) }
  }
  const bottom = Math.min(a.slices[k + 1]?.y0 ?? a.height, Math.max(last.y1 + 3 * INK, 0.86 * a.height))
  if (bottom - last.y1 < INK) return null
  const foot = bottom / a.height
  const before = { page: a.page, lines: [{ x0: left - 2 / pw, x1: Math.max(right, left + width / pw), y0: foot - 0.5 / ph, y1: foot }] }
  const cut = await footOf(old, before)
  if (!cut || Math.abs(cut.foot - foot) > 1e-6 || await inked(old, a.page, before.lines[0]) !== null || await severed(old, before)) return null
  // 有些短注（例如一个网址）认不成段落，仍有栏底的脚注线。
  const { dark, width: w } = await inkOf(old, a.page)
  const x = Math.round(left * w)
  const ruled = a.slices.slice(0, k + 1).some((s) => {
    if (s.y0 < 0.45 * a.height) return false
    for (let row = s.y0; row < s.y1; row++) {
      const from = row * w + x + 4 * INK
      if (!dark.subarray(from, from + 40 * INK).includes(0)) return true
    }
    return false
  })
  // 有的版式不用横线，栏底已经是和新注相同的小字。
  const h = Math.max(...y.map((i) => n.spot(i).h))
  const small = last.y0 > 0.7 * a.height && last.words.some((i) => Math.abs(m.spot(i).h - h) < 0.05 * h) && body.lines.some((l) => l.y1 - l.y0 > 1.1 * h)
  return { before: [before], after: [after], share: [[after]], foot: [{ ...cut, rule: !ruled && !small }], x: [], y, pair: [], ids: [id], by: new Map(y.map((_, i) => [i, id])) }
}

interface Link {
  to: Map<number, number>
  back: Map<number, number>
  /** 同样的字在新版上往右移了多少（pt）。 */
  dx: number | null
}
const links = new WeakMap<Column, WeakMap<Column, Promise<Link>>>()
/** 两边连着三个以上都一样的字：[从左边第几个起, 从右边第几个起, 几个]。长的先认，短的不许和它交叉。 */
function runs(x: string[], y: string[]): [number, number, number][] {
  const three = (l: string[], i: number) => l.slice(i, i + 3).join(' ')
  const at = new Map<string, number[]>()
  for (let j = 0; j + 2 < y.length; j++) at.set(three(y, j), [...(at.get(three(y, j)) ?? []), j])
  const all = x.slice(2).flatMap((_, i) => (at.get(three(x, i)) ?? []).filter((j) => !i || !j || x[i - 1] !== y[j - 1]).map((j): [number, number, number] => {
    let n = 3
    while (i + n < x.length && x[i + n] === y[j + n]) n++
    return [i, j, n]
  }))
  const out: typeof all = []
  for (let [i, j, n] of all.sort((a, b) => b[2] - a[2])) {
    for (const [p, q, m] of out) {
      const skip = i < p ? 0 : Math.max(0, p + m - i, q + m - j)
      ;[i, j, n] = [i + skip, j + skip, i < p ? Math.min(n, p - i, q - j) : n - skip]
    }
    if (n > 2) out.push([i, j, n])
  }
  return out
}
/** 两栏里同样的字各对着哪一个。 */
function linked(a: Column, b: Column): Promise<Link> {
  const known = links.get(a) ?? new WeakMap<Column, Promise<Link>>()
  links.set(a, known)
  let p = known.get(b)
  if (!p) known.set(b, (p = (async () => {
    const [m, n] = [await a.file.index, await b.file.index]
    const [x, y] = [a, b].map((c) => c.slices.flatMap((s) => s.words).sort((i, j) => i - j))
    const to = new Map(runs(x.map((i) => m.words[i]), y.map((j) => n.words[j])).flatMap(([i, j, n]) => Array.from({ length: n }, (_, k): [number, number] => [x[i + k], y[j + k]])))
    const [pw, qw] = [a.file.sizes[a.page - 1][0], b.file.sizes[b.page - 1][0]]
    const count = new Map<number, number>()
    for (const [i, j] of to) {
      const [s, t] = [m.bits(i)[0]?.item, n.bits(j)[0]?.item]
      if (s && t && s.str === t.str && s.str.length > 3) count.set(Math.round((t.x * qw - s.x * pw) * 4) / 4, (count.get(Math.round((t.x * qw - s.x * pw) * 4) / 4) ?? 0) + 1)
    }
    const [most] = [...count].sort((p, q) => q[1] - p[1])
    return { to, back: new Map([...to].map(([i, j]) => [j, i])), dx: most?.[1] > 2 ? most[0] : null }
  })()))
  return p
}

/** 一处改动占着的一条条：每一栏最多一条。 */
type Parts = Map<Column, Range>
const put = (parts: Parts, c: Column, ks: number[]) => void (ks.length && parts.set(c, hull(parts.get(c) ?? null, ks)!))
const keyOf = (parts: Parts) => [...parts].map(([c, r]) => `${c.page} ${c.half} ${r}`).join()
const inOrder = (parts: Parts) => [...parts].sort(([a], [b]) => a.page - b.page || a.half - b.half)
const wordsIn = (parts: Parts) => inOrder(parts).flatMap(([c, [i, j]]) => c.slices.slice(i, j + 1).flatMap((s) => s.words).sort((s, t) => s - t))

/** 整条逐词和源码一样时，返回多印出来的编号。 */
function numbering(printed: string[], tex: string): string | null {
  const text = words(plainTex(tex))
  const extra: string[] = []
  let i = 0
  for (const w of printed) {
    if (w === text[i]?.t) i++
    else if (/^\d+$/.test(w)) extra.push(w)
    else return null
  }
  return i && i === text.length ? extra.join(' ') : null
}

/** 从一条的边上往外，到下一行字为止，有几道没有字的，各在第几截；words 是那一行字。 */
function beyond([c, [i, j]]: [Column, Range], step: 1 | -1): { ks: number[]; bare: number; words: number[] } {
  const ks: number[] = []
  let bare = 0
  for (let k = step > 0 ? j + 1 : i - 1; c.slices[k]; k += step) {
    const { words, head, tail } = c.slices[k]
    const n = step > 0 ? head : tail
    if (n) ks.push(k)
    bare += n
    if (words.length) return { ks, bare, words }
  }
  return { ks, bare, words: [] }
}

/** 正文接着往下、往上排的是哪一栏。 */
function besideOf(file: PdfFile, { page, half }: Column, step: 1 | -1, whole: boolean): Promise<Column> | null {
  const two = (n: number) => !whole && file.edges[n - 1]?.columns
  if (two(page) && !half) return null
  if (half === (step > 0 ? 1 : 2)) return columnAt(file, { page, half: step > 0 ? 2 : 1 })
  return file.edges[page + step - 1] ? columnAt(file, { page: page + step, half: !two(page + step) ? 0 : step > 0 ? 1 : 2 }) : null
}

/** 装得下这一处、上下都干净的几条；碰到的别的改动一起装进来。一栏里切不出来的（绕着图排的字下面接着通栏的行），按整页的宽切。 */
export async function bandOf(own: Spot, others: Spot[], old: PdfFile, fresh: PdfFile, block = false): Promise<Band | null> {
  await Promise.all([old.index, fresh.index])
  if (block) return cutOut(own, others, old, fresh, true, true)
  const split = ([[old, own.before], [fresh, own.after]] as const).some(([file, rs]) => rs.some((r) => file.edges[r.page - 1]?.columns))
  return (await cutOut(own, others, old, fresh, false)) ?? (split ? cutOut(own, others, old, fresh, true) : null)
}
async function cutOut(own: Spot, others: Spot[], old: PdfFile, fresh: PdfFile, whole: boolean, block = false): Promise<Band | null> {
  const [m, n] = [await old.index, await fresh.index]
  const sides = [{ file: old, index: m, parts: new Map() as Parts, at: (s: Spot) => s.before }, { file: fresh, index: n, parts: new Map() as Parts, at: (s: Spot) => s.after }] as const
  /** 这几行各在哪一栏的第几截。 */
  const spread = async (file: PdfFile, rs: Region[]) => {
    const out: [Column, number[]][] = []
    for (const r of rs) for (const l of r.lines) {
      const at = columnOn(file, [{ page: r.page, lines: [l] }], whole)
      if (!at) return null
      const c = await columnAt(file, at)
      const [y0, y1] = [l.y0 * c.height, l.y1 * c.height]
      out.push([c, c.slices.flatMap((s, k) => (Math.min(s.y1, y1) - Math.max(s.y0, y0) > 0.4 * Math.min(s.y1 - s.y0, y1 - y0) ? [k] : []))])
    }
    return out
  }
  const [mine, spots] = [await Promise.all(sides.map((s) => spread(s.file, s.at(own)))), await Promise.all(others.map(async (o) => ({ o, at: await Promise.all(sides.map((s) => spread(s.file, s.at(o)))) })))]
  if (mine.some((l) => !l?.some(([, ks]) => ks.length))) return null
  mine.forEach((l, i) => l!.forEach(([c, ks]) => put(sides[i].parts, c, ks)))
  const [A, B] = sides.map((s) => s.parts)
  const group = new Set([own])
  for (let turn = 0; turn < 80; turn++) {
    if ([...A, ...B].some(([c, [i, j]]) => c.slices.slice(i, j + 1).some((s) => s.wall))) return null
    const was = `${keyOf(A)} ${keyOf(B)}`
    for (const { o, at } of spots) {
      if (group.has(o) || !at.some((l, i) => l?.some(([c, ks]) => ks.some((k) => { const r = sides[i].parts.get(c); return r && k >= r[0] && k <= r[1] })))) continue
      if (at.some((l) => !l)) return null
      group.add(o)
      at.forEach((l, i) => l!.forEach(([c, ks]) => put(sides[i].parts, c, ks)))
    }
    // 跨了很多栏的，只取自己占满的整行，不顺着重复的词带进别处。两两比对仍最多九次。
    const long = A.size > 3 || B.size > 3
    if (long && (turn || group.size > 1 || A.size * B.size > 9)) return null
    // 对得上的字，两边都要在里面。署名栏的范围已知，不沿着姓名去别处找。
    if (!long && !block) for (const a of [...A.keys()]) for (const b of [...B.keys()]) {
      const { to, back } = await linked(a, b)
      const [i, j] = [new Set(wordsIn(new Map([[a, A.get(a)!]]))), new Set(wordsIn(new Map([[b, B.get(b)!]])))]
      put(B, b, [...i].flatMap((w) => (to.has(w) ? [b.at.get(to.get(w)!)!] : [])))
      put(A, a, [...j].flatMap((w) => (back.has(w) ? [a.at.get(back.get(w)!)!] : [])))
    }
    if (was !== `${keyOf(A)} ${keyOf(B)}`) continue
    const [x, y] = [wordsIn(A), wordsIn(B)]
    const [xs, ys] = [x.map((i) => m.words[i]), y.map((j) => n.words[j])]
    if (!x.length || !y.length || x.length * y.length > 4e6) return null
    // 署名间的连词、编号由排版生成，也跟整栏走。
    if (block) {
      if (group.size > 1 || A.size !== 1 || B.size !== 1) return null
      const box = await framed(inOrder(A), inOrder(B))
      return box && { ...box, x, y, pair: matched(xs, ys), ids: [own.x.id], by: new Map(y.map((_, i) => [i, own.x.id])) }
    }
    if (long) {
      const numbers = numbering(xs, own.x.original)
      if (numbers === null || numbers !== numbering(ys, own.x.candidates[own.x.chosen] ?? '')) return null
    }
    const pair = matched(xs, ys)
    const by = (i: 0 | 1) => new Map([...group].flatMap((g) => sides[i].at(g).flatMap((r) => sides[i].index.inside(r)).map((k): [number, string] => [k, g.x.id])))
    const said = (tex: (c: Change) => string) => new Set([...group].flatMap((g) => words(plainTex(tex(g.x))).map((w) => w.t)))
    const [cut, come, gone, wrote] = [by(0), by(1), said((c) => c.original), said((c) => c.candidates[c.chosen] ?? '')]
    // 同一个字有两处可对时，跟着后面那个字走：新加的一句和后面一句开头相同，或者新写的数字和公式的编号一样
    for (let i = x.length - 1; i >= 0; i--) {
      const j = (pair[i + 1] ?? y.length) - 1
      if (pair[i] >= 0 && pair[i] < j && ys[j] === ys[pair[i]] && cut.get(x[i]) === come.get(y[j]) && (cut.get(x[i]) !== come.get(y[pair[i]]) || !i || pair[i - 1] !== pair[i] - 1)) pair[i] = j
    }
    const [[sx, sy], met] = [rejoined(xs, ys, pair), new Set(pair)]
    const lost = xs.findIndex((w, i) => pair[i] < 0 && !sx.has(i) && real(w) && !cut.has(x[i]) && !gone.has(w))
    const extra = ys.findIndex((w, j) => !met.has(j) && !sy.has(j) && real(w) && !come.has(y[j]) && !wrote.has(w))
    if (lost >= 0 || extra >= 0) {
      const found = lost >= 0 ? await seek(fresh, B, n.words, A, m.words, x[lost], whole, (a, b) => linked(a, b).then((l) => l.to)) : await seek(old, A, m.words, B, n.words, y[extra], whole, (b, a) => linked(a, b).then((l) => l.back))
      if (!found) return null
      put(lost >= 0 ? B : A, found[0], [found[1]])
      continue
    }
    // 紧挨着的一截全是这里写的、又没有在另一边印过：框漏了它
    if (!long) for (const [parts, other, index, text, way] of [[B, A, n, wrote, 'back'], [A, B, m, gone, 'to']] as const) for (const [c, [i, j]] of [...parts]) for (const k of [i - 1, j + 1]) {
      const near = (c.slices[k]?.words ?? []).filter((w) => real(index.words[w]))
      if (!near.length || !near.every((w) => text.has(index.words[w]))) continue
      const known = await Promise.all([...other.keys()].map((o) => (way === 'to' ? linked(c, o) : linked(o, c)).then((l) => l[way])))
      if (!near.some((w) => known.some((l) => l.has(w)))) put(parts, c, [k])
    }
    // 横线、图没有字可对：到下一行同样的字为止，两边留在外面的要一样多，不然就漏了或者重了
    for (const step of [1, -1] as const) {
      const [a, b] = [A, B].map((parts) => inOrder(parts).at(step > 0 ? -1 : 0)!)
      const [p, q] = [beyond(a, step), beyond(b, step)]
      if (p.bare === q.bare) continue
      const { to } = await linked(a[0], b[0])
      if (p.words.some((w) => q.words.includes(to.get(w)!)) || (!p.words.some((w) => real(m.words[w])) && !q.words.some((w) => real(n.words[w])))) put(A, a[0], p.ks), put(B, b[0], q.ks)
    }
    if (was !== `${keyOf(A)} ${keyOf(B)}`) continue
    const seat = new Map(y.map((k, j) => [k, j]))
    const box = await framed(inOrder(A), inOrder(B))
    return box && { ...box, x, y, pair, ids: [...group].map((g) => g.x.id), by: new Map([...come].flatMap(([k, id]): [number, string][] => (seat.has(k) ? [[seat.get(k)!, id]] : []))) }
  }
  return null
}

/** 这个字在旁边哪一截里；都没有时，看接着排的那一栏。行末断开的一个词，两边断的地方可能不同。 */
async function seek(file: PdfFile, parts: Parts, all: string[], other: Parts, own: string[], w: number, whole: boolean, link: (own: Column, next: Column) => Promise<Map<number, number>>): Promise<[Column, number] | null> {
  const same = (s: number) => all[s] === own[w] || [all[s] + all[s + 1], all[s - 1] + all[s]].includes(own[w]) || [own[w] + own[w + 1], own[w - 1] + own[w]].includes(all[s])
  for (let d = 1; d < 7; d++) for (const [c, [i, j]] of parts) for (const k of [j + d, i - d]) if (c.slices[k]?.words.some(same)) return [c, k]
  const [from, list] = [[...other.keys()].find((c) => c.at.has(w))!, inOrder(parts)]
  for (const [c, step] of [[list.at(-1)![0], 1], [list[0][0], -1]] as const) {
    const next = await besideOf(file, c, step, whole)
    if (!next) continue
    const at = (await link(from, next)).get(w)
    if (at !== undefined) return [next, next.at.get(at)!]
    // 只挪过去一两个字的，在那一栏的头几行、末几行里找
    const k = [...next.slices.keys()].slice(...(step > 0 ? [0, 6] : [-6])).find((k) => next.slices[k].words.some(same))
    if (k !== undefined) return [next, k]
  }
  return null
}

/** 各条从哪里到哪里：头一行、末一行的基线对齐，左右跟着栏走。新的一截一截依次排进旧的各条里，放得下就不换。 */
async function framed(A: [Column, Range][], B: [Column, Range][]): Promise<Pick<Band, 'before' | 'after' | 'share' | 'foot'> | null> {
  const side = async ([c, [i, j]]: [Column, Range]) => {
    const [index, { width, height, dark }, [pw, ph]] = [await c.file.index, await inkOf(c.file, c.page), c.file.sizes[c.page - 1]]
    const [top, end] = [c.slices[i], c.slices[j]]
    const inked = (x: number) => { for (let y = top.y0; y < end.y1; y++) if (dark[y * width + x]) return true; return false }
    // 栏的外侧可能还印着：一直看到空出 12 pt 为止
    const edge = (from: number, step: 1 | -1, stop: number, least: number) => {
      let last = -1
      for (let x = from; x !== stop && (last < 0 || Math.abs(x - last) < 12 * INK || (least - x) * step > 0); x += step) if (inked(x)) last = x
      return last
    }
    const [from, to] = [Math.floor(c.from * width), Math.ceil(c.to * width) - 1]
    const [x0, x1] = [edge(to, -1, c.half === 2 ? from : -1, from), edge(from, 1, c.half === 1 ? to + 1 : width, to) + 1]
    const base = (s: Slice) => { const at = s.words.filter((k) => !index.turned(k)).map((k) => index.spot(k)); const h = Math.max(...at.map((t) => t.h)); return at.filter((t) => t.h > 0.9 * h).map((t) => (t.y + 0.76 * t.h) * ph) }
    const at = (y: number) => (y / height) * ph
    // 上下各能伸到哪里，从基线量起
    const [high, low] = [Math.min(...base(top), at(top.y1)), Math.max(...base(end), at(end.y0))]
    const [l] = await columnOf(c.file, { page: c.page, lines: [{ x0: c.from + 0.02, x1: c.to - 0.02, y0: 0, y1: 1 }] })
    const cuts = c.slices.slice(i, j).map((s, k) => at((s.y1 + c.slices[i + k + 1].y0) / 2))
    return { c, inked, pw, ph, width, home: l * pw, x0: (x0 / width) * pw, x1: (x1 / width) * pw, high, low, cuts, up: [high - at(top.y0), high - at(c.slices[i - 1]?.y1 ?? 0)], down: [at(end.y1) - low, at(c.slices[j + 1]?.y0 ?? height) - low] }
  }
  const [S, T] = [await Promise.all(A.map(side)), await Promise.all(B.map(side))]
  // 同样的字各在栏里哪里，比估出来的栏边准
  for (const t of T) for (const s of S) { const { dx } = await linked(s.c, t.c); if (dx !== null) { t.home = s.home + dx; break } }
  const all = [...S, ...T]
  const reach = (k: 'up' | 'down') => {
    const [least, most] = [Math.max(...all.map((z) => z[k][0])), Math.min(...all.map((z) => z[k][1]))]
    return (z: (typeof all)[number]) => (most > least ? least + Math.min(1.5, (most - least) / 2) : z[k][0] + Math.min(1.5, (z[k][1] - z[k][0]) / 2))
  }
  const [up, down] = [reach('up'), reach('down')]
  const [left, right] = [Math.min(...all.map((z) => z.x0 - z.home)) - 1, Math.max(...all.map((z) => z.x1 - z.home)) + 1]
  // 新的比旧的宽，伸到了别的东西上
  for (const { inked, home, x0, x1, pw, width } of S) {
    const px = (x: number) => (x / pw) * width
    for (let x = Math.ceil(px(x1)) + 1; x < Math.min(width, px(home + right)); x++) if (inked(x)) return null
    for (let x = Math.floor(px(x0)) - 2; x > Math.max(0, px(home + left)); x--) if (inked(x)) return null
  }
  const region = (z: (typeof all)[number], x1: number): Region => ({ page: z.c.page, lines: [{ x0: (z.home + left) / z.pw, x1: Math.min(1, x1 / z.pw), y0: (z.high - up(z)) / z.ph, y1: (z.low + down(z)) / z.ph }] })
  const [before, after] = [S.map((s) => region(s, s.home + right)), T.map((t) => region(t, t.x1 + 1))]
  const share: Region[][] = before.map(() => [])
  const tall = before.map((r, k) => (r.lines[0].y1 - r.lines[0].y0) * S[k].ph)
  let [k, used] = [0, 0]
  after.forEach((r, i) => {
    const { ph, cuts } = T[i]
    const [l] = r.lines
    const ys = [l.y0, ...cuts.map((y) => y / ph), l.y1]
    ys.slice(1).forEach((y1, j) => {
      const need = (y1 - ys[j]) * ph
      while (k < before.length - 1 && used && used + need > tall[k] + 0.35 * need) [k, used] = [k + 1, 0]
      used += need
      const last = share[k].at(-1)
      if (j && last?.page === r.page && last.lines[0].y1 === ys[j]) last.lines[0].y1 = y1
      else share[k].push({ page: r.page, lines: [{ ...l, y0: ys[j], y1 }] })
    })
  })
  return { before, after, share, foot: before.map((r, i) => ({ column: S[i].c.half, foot: r.lines[0].y1 })) }
}
