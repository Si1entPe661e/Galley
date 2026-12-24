import type { SourceTable } from '../shared/tables'
import { type PdfFile, type Region, INK, inkOf } from './pdf'

// 在页面上认表格：上下两条同样宽的横线之间是一张表，里面的字与源码最像的就是要找的那张。

type Box = Region['lines'][number]

const found = new WeakMap<PdfFile, Map<number, Promise<Box[]>>>()

/** 横线至少多长、最多多粗，单位 pt。 */
const LONG = 48
const THICK = 3

/** 一页上可能是表格的各块：每两条左右对齐的横线之间。 */
function boxesOf(file: PdfFile, page: number): Promise<Box[]> {
  const pages = found.get(file) ?? new Map<number, Promise<Box[]>>()
  found.set(file, pages)
  let p = pages.get(page)
  if (!p) {
    p = (async () => {
      const { width, height, dark } = await inkOf(file, page)
      const rules: { x0: number; x1: number; y0: number; y1: number }[] = []
      for (let y = 0; y < height; y++)
        for (let x = 0, from = -1; x <= width; x++) {
          const ink = x < width && dark[y * width + x]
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
      return thin.flatMap((a, i) =>
        thin
          .slice(i + 1)
          .filter((b) => b.y0 - a.y1 > 6 * INK && Math.abs(a.x0 - b.x0) < 2 * INK && Math.abs(a.x1 - b.x1) < 2 * INK)
          .map((b) => ({ x0: Math.min(a.x0, b.x0) / width, x1: Math.max(a.x1, b.x1) / width, y0: a.y0 / height, y1: (b.y1 + 1) / height }))
      )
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

/** 一张表在页面上的位置，跨页时有几块；没有把握时为空。 */
export async function findTable(file: PdfFile, { words: needle, once }: Pick<SourceTable, 'words' | 'once'>, near?: number): Promise<Seen | null> {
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
    (await boxesOf(file, page)).map((box) => ({ page, box, list: index.inside({ page, lines: [box] }).map((i) => index.words[i]) })).filter((x) => x.list.length > 2)
  let best: { page: number; box: Box; list: string[]; score: number } | null = null
  for (const { page } of pages)
    for (const x of await inside(page)) {
      const score = alike(x.list)
      if (score > (best?.score ?? 0)) best = { ...x, score }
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
