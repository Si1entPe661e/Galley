import { useEffect, useMemo, useState } from 'react'
import { pictured } from '../shared/looks'
import { lcs } from '../shared/text'
import type { Change, Doc, Version } from '../shared/types'
import { placed } from './locate'
import { type PdfFile, type Region, type TextIndex, enclose, inkOf, openPdf } from './pdf'
import { attempt, basis, get, partway, versionOf } from './state'
import type { Room } from './told'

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

/** 图片里变动的字多到这个程度就不再标出。 */
const MOST = 0.85

async function marksOf(a: TextIndex, ra: Region[], b: TextIndex, rb: Region[]): Promise<Pick<Figure, 'gone' | 'added'>> {
  const x = ra.flatMap((r) => a.inside(r))
  const y = rb.flatMap((r) => b.inside(r))
  if (!x.length || !y.length || x.length * y.length > 2e7) return { gone: [], added: [] }
  const pair = lcs(x.map((i) => a.words[i]), y.map((i) => b.words[i]))
  const kept = new Set(pair.filter((j) => j >= 0))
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
  return { gone: runs(a, x, (k) => pair[k] >= 0, ra), added: runs(b, y, (k) => kept.has(k), rb) }
}

const figures = new Map<string, Promise<Figure | null>>()
const ready = new Map<string, Figure>()

const nameOf = (doc: Doc, v: Version, c: Change) => `${basis(doc, versionOf(doc, v.parentId)!).pdf} ${versionOf(doc, v.parentId)?.synctex} ${v.pdf} ${v.synctex} ${c.id} ${c.chosen}`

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
      let [before, after] = [await placed(doc, v, c, old, 'old', false), await placed(doc, v, c, fresh, 'new', false)]
      if (!pictured(c)) [before, after] = await Promise.all([enclose(old, before, true), enclose(fresh, after, true)])
      if (!before.length || !after.length) return null
      const figure = { old, before, fresh, after, room: await Promise.all(before.map((r) => roomOf(old, r))), ...(await marksOf(await old.index, before, await fresh.index, after)) }
      ready.set(id, figure)
      return figure
    })())
    figures.set(id, p)
    const drop = () => void (figures.get(id) === mine && (figures.delete(id), ready.delete(id)))
    // 位置可能要等 SyncTeX 生成后才找得到
    p.then((f) => f || drop(), drop)
    if (figures.size > 400) {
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
  const { regions } = fitting(figure, k)
  const need = regions.map((r) => sizeOf(figure.fresh, r))
  const all = need.reduce((n, s) => n + s.h, 0) * Math.min(1, widest(figure, k) / Math.max(1, ...need.map((s) => s.w)))
  const has = sizeOf(figure.old, figure.before[k]).h
  return all * 0.88 > has ? all - has : 0
}

const shares = new WeakMap<Figure, Region[][]>()

/** 新旧块数不同时，新的依次分到旧的各块里，高矮尽量相称；第一块里总有东西。 */
function shared(figure: Figure): Region[][] {
  const { old, before, fresh, after } = figure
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

export { called, defines, pictured } from '../shared/looks'
