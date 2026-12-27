import type { Item, Region } from './pdf'

// 页面上的外框：分栏、相叠、横线归谁，只看坐标和墨迹。

/** 各页是不是双栏。正中没有几行字，还要有几行占满半边的才算；满是表格的一页说不准，跟着别的页。 */
export function divided(pages: Pick<Item, 'str' | 'x' | 'y' | 'w'>[][]): boolean[] {
  const said = pages.map((items) => {
    const text = items.filter((it) => it.str.trim() && it.x >= 0 && it.x + it.w <= 1)
    const rows = new Map<number, typeof text>()
    for (const it of text) rows.set(Math.round(it.y * 200), [...(rows.get(Math.round(it.y * 200)) ?? []), it])
    const list = [...rows.values()]
    if (list.filter((r) => r.some((it) => it.x < 0.505 && it.x + it.w > 0.495)).length >= 0.35 * list.length) return false
    const [left, right] = [Math.min(...text.map((it) => it.x)), Math.max(...text.map((it) => it.x + it.w))]
    const wide = (r: typeof text, x0: number, x1: number) => r.filter((it) => it.x > x0 - 0.01 && it.x + it.w < x1 + 0.01).reduce((n, it) => n + it.w, 0) > 0.7 * (x1 - x0)
    return list.filter((r) => wide(r, left, 0.49) || wide(r, 0.51, right)).length > 3 || null
  })
  const most = said.filter((x) => x === true).length > said.filter((x) => x === false).length
  return said.map((x) => x ?? most)
}

export type Box = Pick<Region['lines'][number], 'x0' | 'x1' | 'y0' | 'y1'>
export const both = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) })
/** 叠在一起的几块并成一块：同一处的几块各画各的，不能互相盖住。 */
export function joined<T extends Box>(boxes: T[], meet = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1): Box[] {
  const out: Box[] = []
  for (let b of boxes as Box[]) {
    for (let i = 0; i < out.length; ) {
      if (!meet(out[i], b)) i++
      else {
        b = both(out[i], b)
        out.splice(i, 1)
        i = 0
      }
    }
    out.push(b)
  }
  return out
}

/** 框外的一条横线离哪边的字近，就是哪边的：step 是从框里往外走的方向。ink 是这一行在横线的宽度里有几成是黑的。 */
export function owned(ink: (y: number) => number, y: number, step: 1 | -1, most: number): boolean {
  const gap = (by: number) => {
    let at = y
    while (ink(at) > 0.9) at += by
    let n = 0
    while (n < most && ink(at) === 0) (at += by), n++
    return n
  }
  return gap(-step) <= gap(step)
}
