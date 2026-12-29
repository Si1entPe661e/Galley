import { asPrinted } from './formula'
import type { SourceTable } from '../shared/tables'
import { byRow } from '../shared/text'
import type { Rect } from '../shared/types'
import { type PdfFile, type Region, type TextIndex, INK, inkOf } from './pdf'
import { mostly } from './turned'

// 在页面上认表格：上下两条同样宽的横线之间是一张表，里面的字与源码最像的就是要找的那张。

type Box = Region['lines'][number]

/** 词索引里没有纯符号格。按表内的空隙分格，紧靠数字的负号、百分号等仍和数字算一格。 */
function printedCells(index: TextIndex, regions: Region[]) {
  const cells: { page: number; first: boolean; text: string; box: Box }[] = []
  for (const { page, lines } of regions) {
    for (const it of index.pages[page - 1].level) {
      const { x, y, w, h, str } = it
      if (!str.trim() || !lines.some((l) => x + w / 2 > l.x0 && x + w / 2 < l.x1 && y + h / 2 > l.y0 && y + h / 2 < l.y1)) continue
      const last = cells.at(-1)
      const a = last?.box
      const first = !a || last?.page !== page || x < a.x0 || Math.min(a.y1, y + h) - Math.max(a.y0, y) < 0.4 * Math.min(h, a.y1 - a.y0)
      if (last && a && !first && x - a.x1 < 0.5 * w / it.em) {
        last.text += str.trim()
        a.x1 = Math.max(a.x1, x + w)
      } else cells.push({ page, first, text: str.trim(), box: { x0: x, x1: x + w, y0: y, y1: y + h } })
    }
  }
  return cells
}

/** 只补标没有词的格子。格数不变时按位置比，免得相邻的两个勾对错。 */
export function symbolMarks(a: TextIndex, before: Region[], b: TextIndex, after: Region[]) {
  const [x, y] = [printedCells(a, before), printedCells(b, after)]
  const symbol = (s: string) => !/[\p{L}\p{N}]/u.test(s)
  if (x.length * y.length > 2e7 || ![...x, ...y].some((c) => symbol(c.text))) return { gone: [], added: [] }
  // 每行一样多格时，表头能分清连着几列相同的符号中哪一列是新增的。
  const headers = (cells: typeof x) => {
    const n = cells.findIndex((c, i) => i > 0 && c.first)
    return n > 0 && cells.length % n === 0 && cells.every((c, i) => c.first === (i % n === 0)) ? cells.slice(0, n) : []
  }
  const [left, right] = [headers(x), headers(y)]
  const keys = (cells: typeof x, head: typeof x) => cells.map(({ text }, i) =>
    left.length && right.length && left.length !== right.length && symbol(text) ? head[i % head.length].text + '\n' + text : text)
  const pair = x.length === y.length && x.every((c, i) => c.first === y[i].first)
    ? x.map((c, i) => c.text === y[i].text ? i : -1)
    : byRow(keys(x, left), keys(y, right), x.map((c) => c.first), y.map((c) => c.first))
  const kept = new Set(pair)
  const marks = (cells: typeof x, same: (i: number) => boolean) => cells.flatMap(({ text, page, box }, i) => !same(i) && symbol(text) ? [{ page, lines: [box] }] : [])
  return { gone: marks(x, (i) => pair[i] >= 0), added: marks(y, (i) => kept.has(i)) }
}

const found = new WeakMap<PdfFile, Map<number, Promise<Ruled>>>()

/** 一页上的细横线，和每两条左右对齐的横线之间的各块。 */
interface Ruled {
  rules: Box[]
  boxes: Box[]
}

/** 横线至少多长、最多多粗，单位 pt。 */
const LONG = 48
const THICK = 3

function ruledOf(file: PdfFile, page: number): Promise<Ruled> {
  const pages = found.get(file) ?? new Map<number, Promise<Ruled>>()
  found.set(file, pages)
  let p = pages.get(page)
  if (!p) {
    p = (async () => {
      const { width: w, height: h, dark } = await inkOf(file, page)
      const scan = (width: number, height: number, vertical: boolean) => {
        const rules: { x0: number; x1: number; y0: number; y1: number }[] = []
        for (let y = 0; y < height; y++)
          for (let x = 0, from = -1; x <= width; x++) {
            const ink = x < width && dark[vertical ? x * w + y : y * w + x]
            if (ink && from < 0) from = x
            if (ink || from < 0) continue
            if (x - from > LONG * INK) {
              const same = rules.find((r) => y - r.y1 <= 1 && Math.abs(r.x0 - from) < 3 * INK && Math.abs(r.x1 - x) < 3 * INK)
              if (same) same.y1 = y
              else rules.push({ x0: from, x1: x, y0: y, y1: y })
            }
            from = -1
          }
        const thin = rules.filter((r) => r.y1 - r.y0 < THICK * INK)
        const box = (a: (typeof thin)[number], b = a) => ({ x0: Math.min(a.x0, b.x0) / width, x1: Math.max(a.x1, b.x1) / width, y0: a.y0 / height, y1: (b.y1 + 1) / height })
        const boxes = thin.flatMap((a, i) =>
          thin
            .slice(i + 1)
            .filter((b) => b.y0 - a.y1 > 6 * INK && Math.abs(a.x0 - b.x0) < 2 * INK && Math.abs(a.x1 - b.x1) < 2 * INK)
            .map((b) => box(a, b))
        )
        return { rules: thin.map((r) => box(r)), boxes }
      }
      const across = scan(w, h, false)
      // 两条竖线之间的字大多竖着，才是侧过来的表格；横排的表格里只有几个竖着的标签
      const { items, level } = (await file.index).pages[page - 1]
      const upended = items.length === level.length ? [] : scan(h, w, true).boxes.filter((b) => mostly(items.filter((it) => it.x >= b.y0 && it.x + it.w <= b.y1 && it.y >= b.x0 && it.y + it.h <= b.x1)) % 2)
      across.boxes.push(...upended.map((b) => ({ x0: b.y0, x1: b.y1, y0: b.x0, y1: b.x1 })))
      return across
    })()
    pages.set(page, p)
  }
  return p
}

const counted = (list: string[]) => {
  const m = new Map<string, number>()
  for (const w of list) m.set(w, (m.get(w) ?? 0) + 1)
  return m
}

/** 两组词共有多少，按个数算。 */
function common(a: Map<string, number>, list: string[]): number {
  let n = 0
  for (const [w, k] of counted(list)) n += Math.min(k, a.get(w) ?? 0)
  return n
}

/** 两张表之间会有题注或表注。 */
const BETWEEN = /(?:^|\s)(?:\u8868|\u56fe|Table|Tab\.|Figure|Fig\.)\s*\d|(?:^|\s)(?:\u6ce8|Notes?|Sources?)\s*[:：.]/i
/** 补上表头时，像的程度最多降这么多。 */
const LESS = 0.15

/** 像到这个程度才算找到；续在别的页上的，里面的字要大半来自这张表。 */
const ALIKE = 0.5
const PART = 0.65

export interface Seen {
  regions: Region[]
  score: number
}

/** 一张表在页面上的位置，跨页时有几块；没有把握时为空。at 是源码位置说它在哪里，一样的几张表靠它分辨。 */
export async function findTable(file: PdfFile, { words: needle, once }: Pick<SourceTable, 'words' | 'once'>, near?: number, at: Rect[] = []): Promise<Seen | null> {
  if (once.length < 4) return null
  const index = await file.index
  const own = counted(needle)
  const least = counted(once)
  /** 重复的格印了几次，源码就当写了几次。 */
  const alike = (list: string[]) => {
    const here = counted(list)
    let total = 0
    for (const [w, n] of own) total += Math.max(least.get(w) ?? 0, Math.min(n, here.get(w) ?? 0))
    return (2 * common(own, list)) / (total + list.length)
  }
  const shares = index.pages.map((_, i) => ({ page: i + 1, share: common(own, index.wordsOn(i + 1)) / once.length }))
  const most = Math.max(...shares.map((s) => s.share))
  const pages = shares.filter((s) => s.share > 0.2 && s.share > most * 0.6).sort((a, b) => b.share - a.share || Math.abs(a.page - (near ?? a.page)) - Math.abs(b.page - (near ?? b.page))).slice(0, 5)
  const inside = async (page: number) =>
    (await ruledOf(file, page)).boxes.map((box) => ({ page, box, list: index.inside({ page, lines: [box] }).map((i) => index.words[i]) })).filter((x) => x.list.length > 2)
  type Found = { page: number; box: Box; list: string[]; score: number }
  const away = (page: number, { y0, y1, x0, x1 }: Box) => (at.length ? 0.1 * Math.min(1, ...at.map((r) => Math.max(0, r.page + r.y - page - y1, page + y0 - r.page - r.y - r.h) + (r.x < x1 && r.x + r.w > x0 ? 0 : 0.5))) : 0)
  let best = null as Found | null
  for (const { page } of pages)
    for (const x of await inside(page)) {
      const score = alike(x.list)
      if (score - away(page, x.box) > (best ? best.score - away(best.page, best.box) : 0)) best = { ...x, score }
    }
  // 没有几条横线的，凭里面的字找
  const hit = (best?.score ?? 0) < 0.8 ? index.span(needle, best ? undefined : near, 0.5, at.length ? { at } : undefined) : null
  if (hit) {
    const rs = index.strip(index.edge(hit.start), index.edge(hit.end - 1, true))
    const lines = rs.flatMap((r) => r.lines)
    if (rs.every((r) => r.page === rs[0].page) && lines.length > 1) {
      const box = { x0: Math.min(...lines.map((l) => l.x0)), x1: Math.max(...lines.map((l) => l.x1)), y0: Math.min(...lines.map((l) => l.y0)), y1: Math.max(...lines.map((l) => l.y1)) }
      const list = index.inside({ page: rs[0].page, lines: [box] }).map((i) => index.words[i])
      const score = alike(list)
      if (score > (best?.score ?? 0) + 0.05) best = { page: rs[0].page, box, list, score }
    }
  }
  if (!best) return null
  // 表头经过宏改写时和源码对不上，凭同宽的横线补进来
  const core = best
  const text = (page: number, y0: number, y1: number, { x0, x1 }: Box) => (y1 > y0 ? index.textIn({ page, x: x0, w: x1 - x0, y: y0, h: y1 - y0 }) : '')
  for (const x of await inside(core.page)) {
    const [a, b] = [core.box, x.box]
    if (Math.abs(a.x0 - b.x0) + Math.abs(a.x1 - b.x1) > 0.01 || b.y0 > a.y0 || b.y1 < a.y1 || b.y1 - b.y0 <= best.box.y1 - best.box.y0) continue
    if (BETWEEN.test(text(x.page, b.y0, a.y0, a)) || BETWEEN.test(text(x.page, a.y1, b.y1, a))) continue
    if (alike(x.list) > core.score - LESS) best = { ...x, score: core.score }
  }
  // 缺了顶线，或者横线只画在几列下面的：往外一条线、一行字地扩，越扩越像才算
  if (best.score < 0.985) {
    let now: Found = best
    const { page } = best
    const { rules } = await ruledOf(file, page)
    const rows = index.pages[page - 1].level.filter((it) => it.str.trim()).map((it) => ({ x0: it.x, x1: it.x + it.w, y0: it.y, y1: it.y + it.h }))
    for (let step = 0; step < 30; step++) {
      const { box, score } = now
      const outside = (l: Box) => l.y0 < box.y0 - 0.001 || l.y1 > box.y1 + 0.001 || l.x0 < box.x0 - 0.004 || l.x1 > box.x1 + 0.004
      const beside = (l: Box, far: number) => l.y0 < box.y1 + far && l.y1 > box.y0 - far && Math.min(l.x1, box.x1) - Math.max(l.x0, box.x0) > Math.min(0.6 * Math.min(l.x1 - l.x0, box.x1 - box.x0), 0.015)
      const wider = [...rules.filter((l) => outside(l) && beside(l, 0.12)), ...rows.filter((l) => outside(l) && beside(l, 0.012))].map((l) => {
        const next = { x0: Math.min(box.x0, l.x0), x1: Math.max(box.x1, l.x1), y0: Math.min(box.y0, l.y0), y1: Math.max(box.y1, l.y1) }
        const list = index.inside({ page, lines: [next] }).map((i) => index.words[i])
        return { page, box: next, list, score: alike(list) }
      })
      const top = wider.reduce<Found>((a, b) => (b.score > a.score + 0.004 ? b : a), now)
      if (top.score <= score) break
      now = top
    }
    best = now
  }
  const out: Region[] = [{ page: best.page, lines: [best.box] }]
  // 长表续在前后页上
  let hits = common(own, best.list)
  const precise = hits / best.list.length
  const rest = new Map(own)
  const take = (list: string[]) => list.forEach((w) => rest.set(w, (rest.get(w) ?? 0) - 1))
  take(best.list)
  if (precise > PART)
    for (const step of [-1, 1])
      for (let page = best.page + step; page > 0 && page <= index.pages.length && hits < 0.85 * once.length; page += step) {
        const left = new Map([...rest].filter(([, n]) => n > 0))
        const more = (await inside(page)).map((x) => ({ ...x, n: common(left, x.list) })).filter((x) => x.n >= 6 && x.n > PART * x.list.length).sort((a, b) => b.n - a.n)[0]
        if (!more) break
        out.push({ page, lines: [more.box] })
        take(more.list)
        hits += more.n
      }
  const score = out.length > 1 ? Math.min(1, hits / once.length) : best.score
  return score < ALIKE ? null : { regions: out.sort((a, b) => a.page - b.page), score }
}

/** 长表和命令写的表格，源码里的题注、表注可能在横线外。 */
export async function tableRegions(file: PdfFile, table: SourceTable, near?: number, at?: Rect[]): Promise<Region[]> {
  const body = (await findTable(file, table, near, at))?.regions ?? []
  if (!table.outside.length) return body
  const index = await file.index
  const extra = table.outside.map((s) => index.findTex(asPrinted(s), body[0]?.page ?? near, true, false, { at }) ?? [])
  if (body.length) return [...body, ...extra.flat().filter((r) => body.some((b) => b.page === r.page))]
  // 满表都是公式时，表体可能一个词也认不出。题注和表注都找到了、在同一栏才取两者之间。
  const [[title], [note] = []] = extra
  if (extra.length !== 2 || !title || !note || title.page !== note.page || table.outside[1].startsWith('\\caption')) return []
  const [a, b] = [title.lines.at(-1)!, note.lines[0]]
  return a.y1 < b.y0 && a.x0 < b.x1 && b.x0 < a.x1 ? [title, note] : []
}
