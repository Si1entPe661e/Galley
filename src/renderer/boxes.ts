import type { Item, Region } from './pdf'

// 页面上的外框：分栏、相叠、横线归谁，只看坐标和墨迹。

/** 各页是不是双栏。正中没有几行字，多数的行又占满半边才算；满是表格的、一半通栏一半绕着图排的说不准，跟着别的页。 */
export function divided(pages: Pick<Item, 'str' | 'x' | 'y' | 'w'>[][]): boolean[] {
  /** 通栏的行都在一头，另一头排着半边。 */
  const ends: boolean[] = []
  const said = pages.map((items, i) => {
    const text = items.filter((it) => it.str.trim() && it.x >= 0 && it.x + it.w <= 1)
    const rows = new Map<number, typeof text>()
    for (const it of text) rows.set(Math.round(it.y * 200), [...(rows.get(Math.round(it.y * 200)) ?? []), it])
    const list = [...rows.values()]
    const [left, right] = [Math.min(...text.map((it) => it.x)), Math.max(...text.map((it) => it.x + it.w))]
    const wide = (r: typeof text, x0: number, x1: number) => r.filter((it) => it.x > x0 - 0.01 && it.x + it.w < x1 + 0.01).reduce((n, it) => n + it.w, 0) > 0.7 * (x1 - x0)
    // 正中只隔着一个词距，也是通栏的一行；版心偏左时，右栏就从正中开始，没有跨过去
    const across = list.filter((r) => r.some((it) => it.x < 0.495 && it.x + it.w > 0.505) || Math.min(...r.map((it) => (it.x >= 0.5 ? it.x : 1))) - Math.max(...r.map((it) => (it.x < 0.5 ? it.x + it.w : 0))) < 0.012)
    const halves = list.filter((r) => !across.includes(r) && (wide(r, left, 0.49) || wide(r, 0.51, right)))
    const few = across.length < 0.35 * list.length
    if (few && halves.length > Math.max(3, 2 * across.length)) return true
    // 正中的页码不算
    const ys = across.filter((r) => r.reduce((n, it) => n + it.w, 0) > 0.3).map((r) => r[0].y)
    const [top, end] = [Math.min(...ys), Math.max(...ys)]
    ends[i] = halves.filter((r) => r[0].y < top).length > 3 || halves.filter((r) => r[0].y > end).length > 3
    return few && across.length <= Math.max(3, halves.length) ? null : false
  })
  const most = said.filter((x) => x === true).length > said.filter((x) => x === false).length
  // 通栏的图注很长、下面两栏没有排满的一页，跟着前后的双栏页
  return said.map((x, i) => x || (ends[i] && (said[i - 1] || said[i + 1])) || (x ?? most))
}

/** 审稿用的行号：竖着排齐的一列数，挨着往下数，在正文外面占了大半页。不是正文。 */
export function numbered<T extends Pick<Item, 'str' | 'x' | 'y' | 'w'>>(items: T[]): Set<T> {
  const [digits, text] = [items.filter((it) => /^\s*\d+\s*$/.test(it.str)), items.filter((it) => /\p{L}{2}/u.test(it.str))]
  const out = new Set<T>()
  if (digits.length < 8 || !text.length) return out
  const near = (a: number, b: number) => Math.abs(a - b) < 0.003
  const height = Math.max(...text.map((it) => it.y)) - Math.min(...text.map((it) => it.y))
  for (const it of digits) {
    if (out.has(it)) continue
    const row = digits.filter((o) => near(o.x + o.w, it.x + it.w) || near(o.x, it.x)).sort((a, b) => a.y - b.y)
    const by = +row[1]?.str - +row[0]?.str
    if (row.length < 8 || by < 1 || row.some((o, k) => k && +o.str - +row[k - 1].str !== by) || row.at(-1)!.y - row[0].y < 0.6 * height) continue
    const [x0, x1] = [Math.min(...row.map((o) => o.x)), Math.max(...row.map((o) => o.x + o.w))]
    if (text.filter((o) => o.x < x1 && o.x + o.w > x0).length < 0.1 * row.length) for (const o of row) out.add(o)
  }
  return out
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

/** 只比真正的词，符号在源码和页面上写法不同。 */
const REAL = /^(?:\p{L}{2,}|\p{Script=Han}+)$/u
/** 接连有多少个词先后一样，占前者的几成。 */
function alike(a: string[], b: string[]): number {
  let row = new Array(b.length + 1).fill(0)
  for (const x of a) {
    const next = [0]
    for (let j = 0; j < b.length; j++) next.push(x === b[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]))
    row = next
  }
  return row[b.length] / a.length
}
/** 整行都是上文末尾的字的，从上面数有几行。rows 是框里各行的词，before 是源码里紧挨在前面的词，own 是这一处自己的词。 */
export function strays(rows: string[][], before: string[], own: string[], most = 4): number {
  const tail = before.filter((w) => REAL.test(w))
  const mine = own.filter((w) => REAL.test(w))
  // 上文以符号收尾的，行末有符号也算上文的
  const open = !REAL.test(before.at(-1) ?? '')
  for (let k = Math.min(most, rows.length - 1); k > 0; k--) {
    const said = rows.slice(0, k).flat().filter((w) => REAL.test(w))
    if (!said.length || said.at(-1) !== tail.at(-1)) continue
    if (!open && !REAL.test(rows[k - 1].at(-1)!)) continue
    if (alike(said, tail.slice(-said.length)) >= 0.75 && alike(said, mine.slice(0, said.length)) < 0.5) return k
  }
  return 0
}
