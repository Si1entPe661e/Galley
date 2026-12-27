import { useEffect, useMemo, useState } from 'react'
import { called, pictured, staged } from '../shared/looks'
import { matched, plainTex, rejoined, uncommented, words } from '../shared/text'
import type { Change, Doc, Rect, Version } from '../shared/types'
import { unfolded } from './formula'
import { placed } from './locate'
import { type Pair, paired, poured, restyled } from './paragraph'
import { INK, type PdfFile, type Region, type TextIndex, enclose, inkOf, inked, openPdf, regionsToRects } from './pdf'
import { cutOf, fall, leaking, refute } from './sound'
import { attempt, basis, get, partway, set, versionOf } from './state'
import type { Room } from './told'
import { passagesFor } from './translation'

// 表格、公式、图和自定义的排版命令无法用文字重排，改为截取重新排好的 PDF。

export interface Figure {
  old: PdfFile
  before: Region[]
  fresh: PdfFile
  after: Region[]
  /** 两边各自独有的文字。 */
  gone: Region[]
  added: Region[]
  /** 旧版面上各块左右各能再占多少：两旁空着时可以用到正文边缘。单位 pt。 */
  room: [left: number, right: number][]
  /** 换的是整段文字：它在新版上的句子、旧的每块里放新的哪几行、新旧各段怎样对上。 */
  text?: { own: Region[]; share: Region[][]; pair: Pair; styled: Set<number>; words: Word[] }
  /** 换的是文字时，各块的最后一行旁边是不是还有别的东西：从那里让地方，会把它切开。 */
  hemmed?: boolean[]
}
/** 新版上的一个词，连同它后面的标点和空白；old 是它在旧稿上的位置，by 是哪一处写的。 */
export interface Word {
  text: string
  /** 行末断开的，两行各占一处。 */
  at: Rect[]
  old?: Rect[]
  by?: string
}

async function roomOf(file: PdfFile, r: Region): Promise<[number, number]> {
  const [l] = r.lines
  const index = await file.index
  let [left, right] = index.sides(r.page) ?? [l.x0, l.x1]
  if (file.edges[r.page - 1]?.columns) (l.x0 + l.x1) / 2 < 0.5 ? (right = Math.min(right, 0.49)) : (left = Math.max(left, 0.51))
  const { width, height, dark } = await inkOf(file, r.page)
  const clear = (x0: number, x1: number) => {
    for (let y = Math.floor(l.y0 * height); y < l.y1 * height; y++) for (let x = Math.max(0, Math.floor(x0 * width)); x < Math.min(width, x1 * width); x++) if (dark[y * width + x]) return false
    return true
  }
  const pw = file.sizes[r.page - 1][0]
  const more = Math.min(l.x0 - left, right - l.x1)
  if (more > 0.012 && clear(l.x0 - more, l.x0) && clear(l.x1, l.x1 + more)) return [more * pw, more * pw]
  // 顶着左边的短短一行，只往右用
  return Math.abs(l.x0 - left) < 0.02 && right > l.x1 && clear(l.x1 + 2 / pw, right) ? [0, (right - l.x1) * pw] : [0, 0]
}

/** 在这一块下面让地方时一起切开的那一截里，底边旁边还印着别的。 */
async function hemmedIn(file: PdfFile, { page, lines: [l] }: Region): Promise<boolean> {
  const parts = (await passagesFor(file)).flatMap((p) => p.parts).filter((q) => q.page === page)
  // 两栏的页上，通栏的段落那里还是整页一起切
  const split = (file.edges[page - 1]?.columns || parts.some((q) => q.column)) && !parts.some((q) => !q.column && q.lines[0].y0 < l.y1 && q.lines.at(-1)!.y1 > l.y1 - 0.004)
  const [left, right] = (await file.index).sides(page) ?? [0, 1]
  const [pw, ph] = file.sizes[page - 1]
  const row = { y0: l.y1 - 4 / ph, y1: l.y1 + 4 / ph }
  const beside = await Promise.all([
    inked(file, page, { ...row, x0: split && l.x0 > 0.49 ? 0.505 : left, x1: l.x0 - 1 / pw }),
    inked(file, page, { ...row, x0: l.x1 + 1 / pw, x1: split && l.x1 < 0.51 ? 0.495 : right })
  ])
  return beside.some((x) => x !== null)
}
/** 旁边有东西、让不出地方的一块，下面空着的先用上：一直到下一样东西跟前。 */
async function lowered(file: PdfFile, r: Region): Promise<Region> {
  const [l] = r.lines
  const { width, height, dark } = await inkOf(file, r.page)
  const end = Math.max(l.y1, ...(await file.index).pages[r.page - 1].items.filter((it) => it.str.trim()).map((it) => it.y + it.h))
  const [from, to] = [Math.floor(l.x0 * width), Math.min(width, Math.ceil(l.x1 * width))]
  let y = Math.ceil(l.y1 * height)
  while (y < end * height && !dark.subarray(y * width + from, y * width + to).some(Boolean)) y++
  return { ...r, lines: [{ ...l, y1: Math.max(l.y1, (y - 5 * INK) / height) }] }
}

/** 图片里变动的字多到这个程度就不再标出。 */
const MOST = 0.85

async function marksOf(old: PdfFile, ra: Region[], fresh: PdfFile, rb: Region[], known?: Pair): Promise<Pick<Figure, 'gone' | 'added'> & { styled: Set<number> }> {
  const [a, b] = [await old.index, await fresh.index]
  const x = known?.x ?? ra.flatMap((r) => a.inside(r))
  const y = known?.y ?? rb.flatMap((r) => b.inside(r))
  if (!x.length || !y.length || x.length * y.length > 2e7) return { gone: [], added: [], styled: new Set() }
  const [xs, ys] = [x.map((i) => a.words[i]), y.map((i) => b.words[i])]
  const pair = known?.pair ?? matched(xs, ys)
  const [sx, sy] = rejoined(xs, ys, pair)
  // 字没有变、换了字体或大小的，也算改过
  const styled = await restyled(old, x, fresh, y, pair).catch(() => new Set<number>())
  const kept = new Set(pair.filter((j) => j >= 0 && !styled.has(j)))
  const runs = (index: TextIndex, list: number[], same: (k: number) => boolean, all: Region[]) => {
    const out: Region[] = []
    let n = 0
    for (let k = 0; k < list.length; k++) {
      if (same(k)) continue
      let e = k
      while (e + 1 < list.length && !same(e + 1) && list[e + 1] === list[e] + 1) e++
      n += e - k + 1
      out.push(...index.strip(index.edge(list[k]), index.edge(list[e], true)).filter((r) => all.some((q) => q.page === r.page)))
      k = e
    }
    return n > list.length * MOST ? [] : out
  }
  return { gone: runs(a, x, (k) => kept.has(pair[k]) || sx.has(k), ra), added: runs(b, y, (k) => kept.has(k) || sy.has(k), rb), styled }
}

async function wordsIn(old: PdfFile, fresh: PdfFile, { x, y, pair, by }: Pair): Promise<Word[]> {
  const [a, b] = [await old.index, await fresh.index]
  const home = new Map(pair.flatMap((j, i): [number, number][] => (j >= 0 ? [[j, x[i]]] : [])))
  return y.flatMap((k, j) => {
    const [from, end] = [b.edge(k), b.edge(k, true)]
    const next = y[j + 1] === k + 1 ? b.edge(k + 1) : null
    const text = b.pages[from.page].text.slice(from.c, next?.page === from.page ? next.c : end.c + (/^[^\s\p{L}\p{N}]*/u.exec(b.pages[end.page].text.slice(end.c, end.c + 4))?.[0].length ?? 0)).replace(/\s+/g, ' ')
    const at = regionsToRects(b.strip(from, end))
    const i = home.get(j)
    return at.length ? [{ text, at, old: i === undefined ? undefined : regionsToRects(a.strip(a.edge(i), a.edge(i, true))), by: by.get(j) }] : []
  })
}

const flat = (list: string[]) => ` ${list.join(' ')} `
/** 两块互相盖着。 */
export const over = ({ page: p, lines: [a] }: Region, { page: q, lines: [b] }: Region) => p === q && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.01 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.005

/** 照这样换上去会错位：几块互相盖着，大小差得太多，或者框进了旁边的字、漏掉了自己的字。 */
async function misplaced(f: Figure, changes: Change[]): Promise<boolean> {
  for (const list of [f.before, f.after]) if (list.some((r, i) => list.slice(i + 1).some((q) => over(r, q)))) return true
  if (f.before.some((_, k) => { const { regions, fit } = fitting(f, k, lacking(f, k)); return regions.length > 0 && fit < 0.6 })) return true
  const [a, b] = [await f.old.index, await f.fresh.index]
  const [x, y] = [f.before.flatMap((r) => a.inside(r)), f.after.flatMap((r) => b.inside(r))]
  if (x.length * y.length > 2e7) return false
  const pair = matched(x.map((i) => a.words[i]), y.map((i) => b.words[i]))
  const kept = new Set(pair)
  // 表格在另一个文件里时，字是那一处改的
  const said = (list: string[]) => list.map((s) => flat(words(plainTex(s)).map((w) => w.t))).join('|')
  return leaking({ words: a.words, own: x }, { words: b.words, own: y }, (j) => kept.has(j), said(changes.flatMap((x) => x.candidates[x.chosen] ?? []))) || leaking({ words: b.words, own: y }, { words: a.words, own: x }, (i) => pair[i] >= 0, said(changes.map((x) => x.original)))
}

/** 除了删掉的那几句，新版上还有别的不同；或者找到的那几句不在这一块里，是别处一样的话。 */
async function beyondCut(f: Figure, styled: number, c: Change, struck: Region[]): Promise<boolean> {
  if (f.added.length || styled) return true
  const inside = (page: number, y: number) => f.before.some((r) => r.page === page && y > r.lines[0].y0 - 0.01 && y < r.lines[0].y1 + 0.01)
  if (!struck.every((r) => r.lines.every((l) => inside(r.page, (l.y0 + l.y1) / 2)))) return true
  const index = await f.old.index
  const cut = new Set(words(cutOf(c)!.map((p) => plainTex(p.text)).join(' ')).map((w) => w.t))
  // “注：”是命令自己印的，也跟着没了
  return f.gone.flatMap((r) => index.inside(r)).filter((i) => !cut.has(index.words[i])).length > 3
}

/** 用了论文自己定义的排版命令，展开以后仍是一段话。 */
export const wordy = (c: Change) => called(c) && ![c.original, ...c.candidates].some((s) => staged(unfolded(uncommented(s))))

const figures = new Map<string, Promise<Figure | null>>()
const ready = new Map<string, Figure>()

/** 哪一处、哪个方案，新旧各是哪份 PDF。 */
export const nameOf = (doc: Doc, v: Version, c: Change) => `${basis(doc, versionOf(doc, v.parentId)!).pdf} ${versionOf(doc, v.parentId)?.synctex} ${v.pdf} ${v.synctex} ${c.id} ${c.chosen}`

/** 已经截好的图。 */
export const figureAt = (doc: Doc, v: Version, c: Change) => ready.get(nameOf(doc, v, c))

/** v 里选中的方案在新旧两份 PDF 上的样子。 */
export function figureOf(doc: Doc, v: Version, c: Change): Promise<Figure | null> {
  const base = basis(doc, versionOf(doc, v.parentId)!).pdf
  if (!base || !v.pdf) return Promise.resolve(null)
  const id = nameOf(doc, v, c)
  let p = figures.get(id)
  if (!p) {
    const mine = (p = (async () => {
      const [old, fresh] = await Promise.all([openPdf(doc.id, base), openPdf(doc.id, v.pdf!)])
      let [before, after] = [await placed(doc, v, c, old, 'old', false, true), await placed(doc, v, c, fresh, 'new', false, true)]
      if (!before.length || !after.length) return null
      const pair = pictured(c) && !wordy(c) ? null : await paired(doc, v, c, old, fresh).catch(() => null)
      if (pair) {
        const { share, ...both } = await poured(pair, old, fresh)
        const { styled, ...marks } = await marksOf(old, both.before, fresh, both.after, pair)
        const hemmed = await Promise.all(both.before.map((r) => hemmedIn(old, r)))
        const before = await Promise.all(both.before.map((r, k) => (hemmed[k] ? lowered(old, r) : r)))
        const figure: Figure = { old, fresh, ...both, before, ...marks, room: both.before.map(() => [0, 0]), text: { own: after, share, pair, styled, words: await wordsIn(old, fresh, pair) }, hemmed }
        ready.set(id, figure)
        return figure
      }
      if (!pictured(c)) [before, after] = await Promise.all([enclose(old, before, true), enclose(fresh, after, true)])
      const { styled, ...marks } = await marksOf(old, before, fresh, after)
      const figure: Figure = { old, before, fresh, after, room: await Promise.all(before.map((r) => roomOf(old, r))), ...marks, hemmed: pictured(c) ? undefined : await Promise.all(before.map((r) => hemmedIn(old, r))) }
      const wrong = pictured(c) && (await misplaced(figure, v.changes))
      if (wrong) fall(v.pdf!)
      const more = !!cutOf(c) && (wrong || (await beyondCut(figure, styled.size, c, await placed(doc, v, c, old, 'old', false))))
      if (more) refute(c)
      ready.set(id, figure)
      if (wrong || more) set((s) => ({ checked: s.checked + 1 }))
      return figure
    })())
    figures.set(id, p)
    const drop = () => void (figures.get(id) === mine && (figures.delete(id), ready.delete(id)))
    // 位置可能要等 SyncTeX 生成后才找得到
    p.then((f) => f || drop(), drop)
    // 一次改很多处时，眼前要用的不能互相挤掉
    if (figures.size > 1200) {
      const old = figures.keys().next().value!
      figures.delete(old)
      ready.delete(old)
    }
    return p
  }
  // PDF 久不用会释放，重新打开后要用新的那份
  return p.then(async (f) => {
    if (!f) return f
    const [old, fresh] = await Promise.all([openPdf(doc.id, base), openPdf(doc.id, v.pdf!)])
    return old === f.old && fresh === f.fresh ? f : { ...f, old, fresh }
  })
}

const choices = (v: Version, c: Change, i: number) => v.changes.map((x) => (x.id === c.id ? i : x.chosen))

/** 改选第 i 个方案时的版本；还没有排版过则为 null。 */
export function variant(doc: Doc, v: Version, c: Change, i: number): Version | null {
  if (partway(v)) {
    const p = i === c.chosen ? v.proofs?.find((x) => (x.only ?? x.ids).includes(c.id)) : undefined
    return p ? { ...v, pdf: p.pdf, synctex: p.synctex, changes: v.changes.filter((x) => p.ids.includes(x.id)) } : null
  }
  if (i === c.chosen) return v.building || !v.pdf ? null : v
  const changes = v.changes.map((x) => (x.id === c.id ? { ...x, chosen: i } : x))
  if (get().compare) {
    const other = versionOf(doc, c.from?.[i]?.[0])
    return other?.pdf ? { ...v, id: other.id, changes, pdf: other.pdf, building: false } : null
  }
  const built = v.builds[choices(v, c, i).join()]
  return built?.pdf ? { ...v, changes, ...built, building: false } : null
}

/** 第 i 个方案还要等排版。 */
export const waiting = (v: Version, c: Change, i: number) => !get().compare && v.status === 'ready' && !!v.pdf && !!c.candidates[i]?.trim() && i !== c.chosen && !(choices(v, c, i).join() in v.builds)

/** 第 i 个方案的图片；重新排版期间保留原来的。 */
export function useFigure(doc: Doc, v: Version, c: Change, i: number, on = true): Figure | null {
  const [figure, setFigure] = useState<Figure | null>(null)
  const at = on && i >= 0 ? variant(doc, v, c, i) : null
  const key = at ? `${at.pdf} ${at.synctex} ${versionOf(doc, v.parentId)?.synctex} ${c.id} ${i}` : ''
  useEffect(() => {
    if (!at) return
    let live = true
    void figureOf(doc, at, at.changes.find((x) => x.id === c.id)!).then((f) => live && setFigure(f), () => {})
    return () => void (live = false)
  }, [key])
  return figure
}

/** 一处换上的图，第 k 块要在下面让出地方。 */
export interface Growth extends Room {
  id: string
  k: number
}
const LEVEL: Growth[] = []

/** 各处换上的图要让出多少地方。 */
export function useGrowth(doc: Doc, v: Version, changes: Change[]): Growth[] {
  const [seen, setSeen] = useState(0)
  const drawn = changes.flatMap((c) => {
    const at = variant(doc, v, c, c.chosen)
    return at ? [{ at, c: at.changes.find((x) => x.id === c.id)! }] : []
  })
  const key = drawn.map(({ at, c }) => nameOf(doc, at, c)).join()
  useEffect(() => {
    let live = true
    // 一起算好再让，页面只动一次
    if (drawn.length) void Promise.all(drawn.map(({ at, c }) => figureOf(doc, at, c).catch(() => null))).then(() => live && setSeen((n) => n + 1))
    return () => void (live = false)
  }, [key])
  return useMemo(() => {
    const out = drawn.flatMap(({ at, c }) => {
      const figure = figureAt(doc, at, c)
      return figure ? figure.before.map((region, k) => ({ id: c.id, k, region, need: lacking(figure, k) })).filter((g) => g.need) : []
    })
    return out.length ? out : LEVEL
  }, [key, seen])
}

/** 打开一处修改时，在后台把没有选中的方案也排出来。 */
export function usePreviews(doc: Doc, v: Version, c: Change, on: boolean) {
  // 还没收尾时要不到，等它就绪
  const next = on && !get().compare && doc.main && v.status === 'ready' && !v.building && v.pdf ? c.candidates.findIndex((t, i) => t.trim() && i !== c.chosen && !(choices(v, c, i).join() in v.builds)) : -1
  useEffect(() => {
    if (next < 0) return
    const timer = setTimeout(() => void attempt(window.api.preview(doc.id, v.id, c.id, next)), 400)
    return () => clearTimeout(timer)
  }, [next, v.id, c.id, choices(v, c, next).join()])
}

const span = (r: Region) => ({ w: r.lines[0].x1 - r.lines[0].x0, h: r.lines[0].y1 - r.lines[0].y0 })
export const sizeOf = (file: PdfFile, r: Region) => ({ w: span(r).w * file.sizes[r.page - 1][0], h: span(r).h * file.sizes[r.page - 1][1] })

/** 第 k 块连同两旁的空白有多宽。 */
const widest = ({ old, before, room }: Figure, k: number) => sizeOf(old, before[k]).w + room[k][0] + room[k][1]

/** 换上的图照原来的大小放，比第 k 块高出多少（pt）；高得不多的缩小一点就放得下。 */
export function lacking(figure: Figure, k: number): number {
  const { regions, fit } = fitting(figure, k)
  // 旁边的东西不能切开，缩小一点看得清就缩小
  if (figure.hemmed?.[k] && fit > 0.8) return 0
  const need = regions.map((r) => sizeOf(figure.fresh, r))
  const all = need.reduce((n, s) => n + s.h, 0) * Math.min(1, widest(figure, k) / Math.max(1, ...need.map((s) => s.w)))
  const has = sizeOf(figure.old, figure.before[k]).h
  // 整段文字不缩小
  return all * (figure.text ? 1 : 0.88) > has + (figure.text ? 0.5 : 0) ? all - has : 0
}

/** 换上的图在旧稿里有多大，1 是原来的大小；要切开旁边的东西才放得下的是 0。 */
export const sizeIn = (figure: Figure) => Math.min(...figure.before.map((_, k) => {
  const need = lacking(figure, k)
  return need && figure.hemmed?.[k] ? 0 : fitting(figure, k, need).fit
}))

const shares = new WeakMap<Figure, Region[][]>()

/** 新旧块数不同时，新的依次分到旧的各块里，高矮尽量相称；第一块里总有东西。 */
function shared(figure: Figure): Region[][] {
  const { old, before, fresh, after } = figure
  if (figure.text) return figure.text.share
  if (before.length === after.length) return after.map((r) => [r])
  const known = shares.get(figure)
  if (known) return known
  const has = before.map((r) => sizeOf(old, r).h)
  const need = after.map((r) => sizeOf(fresh, r).h)
  let best = { off: Infinity, at: after.map(() => 0) }
  const walk = (at: number[]) => {
    if (at.length < Math.min(after.length, 8)) {
      for (let k = at.at(-1) ?? 0; k < (at.length ? before.length : 1); k++) walk([...at, k])
      return
    }
    const off = has.reduce((n, h, k) => n + Math.abs(h - need.reduce((m, x, i) => m + ((at[i] ?? at.at(-1)) === k ? x : 0), 0)), 0)
    if (off < best.off - 1) best = { off, at }
  }
  if (before.length < 6) walk([])
  const out = before.map((_, k) => after.filter((_, i) => (best.at[i] ?? best.at.at(-1)) === k))
  shares.set(figure, out)
  return out
}

/** 旧版面第 k 块里放哪几块新的，以及要缩到多小。more 是下面另外让出来的高度。 */
export function fitting(figure: Figure, k: number, more = 0): { regions: Region[]; fit: number } {
  const { old, before, fresh } = figure
  const regions = shared(figure)[k]
  const room = sizeOf(old, before[k])
  const need = regions.map((r) => sizeOf(fresh, r))
  return { regions, fit: Math.min(1, widest(figure, k) / Math.max(1, ...need.map((s) => s.w)), (room.h + more) / (need.reduce((n, s) => n + s.h, 0) || 1)) }
}

/** 换上新图以后，旧版面第 k 块实际占到的范围。 */
export function spread(figure: Figure, k: number, tall = 0): Region {
  const { page, lines: [l] } = figure.before[k]
  const { regions, fit } = fitting(figure, k, tall)
  const wide = (Math.max(0, ...regions.map((r) => sizeOf(figure.fresh, r).w)) * fit) / figure.old.sizes[page - 1][0]
  const more = Math.max(0, wide - (l.x1 - l.x0))
  const own = figure.room[k][0] === figure.room[k][1] ? more / 2 : 0
  return { page, lines: [{ ...l, x0: l.x0 - own, x1: l.x1 + more - own }] }
}

/** 新版上的几行，跟着第 k 块换上的图落在页面的哪里；box 是这一块现在占的地方。 */
export function landed(figure: Figure, k: number, tall: number, { page, lines: [box] }: Region, [pw, ph]: [number, number], own: Region[]): Region[] {
  const { regions, fit } = fitting(figure, k, tall)
  const out: Region = { page, lines: [] }
  let top = box.y0
  for (const { page: n, lines: [r] } of regions) {
    const [w, h] = figure.fresh.sizes[n - 1]
    const at = (l: Region['lines'][number]) => ({ x0: box.x0 + ((l.x0 - r.x0) * w * fit) / pw, x1: box.x0 + ((l.x1 - r.x0) * w * fit) / pw, y0: top + ((l.y0 - r.y0) * h * fit) / ph, y1: top + ((l.y1 - r.y0) * h * fit) / ph })
    const mid = (l: Region['lines'][number]) => (l.y0 + l.y1) / 2
    out.lines.push(...own.filter((o) => o.page === n).flatMap((o) => o.lines).filter((l) => mid(l) > r.y0 && mid(l) < r.y1 && l.x1 > r.x0 && l.x0 < r.x1).map(at))
    top += ((r.y1 - r.y0) * h * fit) / ph
  }
  return out.lines.length ? [out] : []
}

/** 这几行里有没有这个字。 */
export const covers = (rs: Region[], o: Rect) => rs.some((r) => r.page === o.page && r.lines.some((l) => o.x + o.w / 2 > l.x0 && o.x + o.w / 2 < l.x1 && o.y + o.h / 2 > l.y0 && o.y + o.h / 2 < l.y1))
/** 一行一行地并起来。 */
export function rowsOf(rects: Rect[]): Region[] {
  const out: Region[] = []
  for (const r of rects) {
    const last = out.at(-1)
    const l = last?.page === r.page ? last.lines.at(-1) : undefined
    const line = { x0: r.x, x1: r.x + r.w, y0: r.y, y1: r.y + r.h }
    if (l && Math.min(l.y1, line.y1) - Math.max(l.y0, line.y0) > 0.4 * Math.min(l.y1 - l.y0, r.h) && line.x0 > l.x0 - 0.01) Object.assign(l, { x1: Math.max(l.x1, line.x1), y0: Math.min(l.y0, line.y0), y1: Math.max(l.y1, line.y1) })
    else if (l && line.y0 > l.y0 && line.y0 - l.y1 < 2 * r.h) last!.lines.push(line)
    else out.push({ page: r.page, lines: [line] })
  }
  return out
}
/** 旧稿上的几行，新版的这一段里是哪几行；写的字换掉了的，算在那处修改上。 */
export function carried({ text }: Figure, rs: Region[], ids: string[]): Region[] {
  const list = text!.words.filter((w) => w.old?.some((o) => covers(rs, o)) || (w.by && ids.includes(w.by)))
  if (list.length || !rs.length) return rowsOf(list.flatMap((w) => w.at))
  // 那几个字都删掉了：标在挨着的那个词上
  const [{ page, lines: [l] }] = rs
  const far = (w: Word) => Math.min(...(w.old ?? []).map((o) => (o.page === page ? 0 : 9) + 3 * Math.abs(o.y - l.y0) + Math.abs(o.x + o.w - l.x0)))
  const near = text!.words.filter((w) => w.old?.length).sort((a, b) => far(a) - far(b))[0]
  return near ? rowsOf(near.at) : []
}

export { called, defines, pictured } from '../shared/looks'
