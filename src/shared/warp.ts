// 在段落下面让出放译文的地方：页面从那里分开，下面的内容往下移。
// 批注、修改框的位置都按原来的页面记，画的时候才换算过来。长度单位为 pt，x 是占页宽的比例。

export interface Gap {
  id: number
  /** 0 是通栏，1、2 是左栏和右栏。 */
  column: 0 | 1 | 2
  /** 上面最后一行的底边，下面第一样东西的顶边。 */
  end: number
  next: number
  /** 要让出多高。 */
  need: number
  /** 最后一行从 x 起是后面的话，跟着往下移；y 是这一行的顶边。 */
  turn?: { x: number; y: number }
}

export interface Slab {
  x0: number
  x1: number
  y0: number
  y1: number
  dy: number
}

export interface Bent {
  height: number
  slabs: Slab[]
  /** 各处空位的顶端。 */
  tops: Map<number, number>
  /** 原来的高度 → 现在的高度，连续地对应，滚动时用。 */
  knots: [number, number][]
}

/** 按行从上到下排好；底边差不到 4pt 的在同一行，一行里从左到右，没有 turn 的在最后。 */
function inRows(list: Gap[]): { g: Gap; row: number }[] {
  let [row, top] = [-1, -Infinity]
  return [...list]
    .sort((p, q) => p.end - q.end)
    .map((g) => {
      if (g.end - top >= 4) [row, top] = [row + 1, g.end]
      return { g, row }
    })
    .sort((p, q) => p.row - q.row || (p.g.turn?.x ?? 1) - (q.g.turn?.x ?? 1) || p.g.id - q.g.id)
}

/** 一块从底边 y 起往下长，横着切开会切到旁边的一行（绕着表排的字、旁边的一栏）：在右边的从那一行起往下移，在左边的排完那一行再切。旁边窄窄的一个编号不算。 */
export function stepped(items: { x: number; y: number; w: number; h: number }[], x0: number, x1: number, y: number): Pick<Gap, 'end' | 'turn'> {
  const row = items.filter((it) => it.y + 0.15 * it.h < y && it.y + 0.85 * it.h > y && (it.x >= x1 || it.x + it.w <= x0))
  const [from, to] = [Math.min(...row.map((it) => it.x)), Math.max(...row.map((it) => it.x + it.w))]
  if (to - from < 0.1) return { end: y }
  if (from >= x1) return { end: y, turn: { x: from - 0.002, y: Math.min(...row.map((it) => it.y)) } }
  return to <= x0 ? { end: Math.max(...row.map((it) => it.y + it.h)), turn: { x: to + 0.002, y } } : { end: y }
}

/** 两栏之间。 */
const MIDDLE = 0.5

/** 一页怎样分开。whole 是通栏的几截，单栏的页面整页都是。 */
export function bend(height: number, gaps: Gap[], whole: [number, number][]): Bent {
  const slabs: Slab[] = []
  const tops = new Map<number, number>()
  const knots: [number, number][] = [[0, 0]]
  let base = 0

  /** 从上往下排一栏，返回这一栏一共多出多少。 */
  const run = (list: Gap[], x0: number, x1: number, a: number, b: number) => {
    let [off, from] = [base, a]
    const at: [number, number][] = []
    /** 上一处从中间切开的那一行的后半截。 */
    let half = null as { slab: Slab; row: number } | null
    for (const { g, row } of inRows(list)) {
      const { turn } = g
      // 同一行里前面已经切过一处
      const again = half?.row === row && turn && turn.x < half.slab.x1 ? half.slab : null
      const cut = again ? from : Math.max(from, Math.min(b, g.end + Math.max(0, Math.min(1.2, (g.next - g.end) / 2))))
      if (turn && again) {
        const rest: Slab = { ...again, x0: turn.x, dy: again.dy + g.need }
        slabs.push(rest)
        half = { slab: rest, row }
        again.x1 = turn.x
      } else if (turn) {
        const top = Math.max(from, turn.y)
        slabs.push({ x0, x1, y0: from, y1: top, dy: off }, { x0, x1: turn.x, y0: top, y1: cut, dy: off }, { x0: turn.x, x1, y0: top, y1: cut, dy: off + g.need })
        half = { slab: slabs.at(-1)!, row }
      } else slabs.push({ x0, x1, y0: from, y1: cut, dy: off })
      tops.set(g.id, cut + off)
      const end = Math.min(g.end, cut)
      at.push([end, end + off], [Math.max(end + 0.8, Math.min(g.next, b)), 0])
      off += g.need
      at.at(-1)![1] = at.at(-1)![0] + off
      from = cut
    }
    slabs.push({ x0, x1, y0: from, y1: b, dy: off })
    return { more: off - base, at }
  }

  const zones: { a: number; b: number; whole: boolean }[] = []
  let y = 0
  for (const [a, b] of [...whole].sort((p, q) => p[0] - q[0])) {
    if (b <= y) continue
    if (a > y) zones.push({ a: y, b: a, whole: false })
    zones.push({ a: Math.max(a, y), b: Math.min(b, height), whole: true })
    y = Math.min(b, height)
  }
  if (y < height) zones.push({ a: y, b: height, whole: false })

  for (const [i, z] of zones.entries()) {
    const last = i === zones.length - 1
    const own = gaps.filter((g) => (g.end >= z.a || !i) && (g.end < z.b || last))
    const runs = z.whole ? [run(own, 0, 1, z.a, z.b)] : [run(own.filter((g) => g.column !== 2), 0, MIDDLE, z.a, z.b), run(own.filter((g) => g.column === 2), MIDDLE, 1, z.a, z.b)]
    // 滚动照着多出来更多的一栏
    const main = runs.reduce((p, q) => (q.more > p.more ? q : p))
    for (const [was, now] of main.at) {
      const end = knots.at(-1)!
      if (was > end[0]) knots.push([was, now])
      // 同一行里又让出一处
      else end[1] = Math.max(end[1], end[0] + now - was)
    }
    base += main.more
    if (z.b > knots.at(-1)![0]) knots.push([z.b, z.b + base])
  }
  // 最后一处空位正好在页底
  const end = height + base
  if (knots.at(-1)![1] < end) knots.push([height + 0.01, end])
  return { height: end, slabs, tops, knots }
}

const inside = (s: Slab, x: number) => x >= s.x0 && (x < s.x1 || s.x1 === 1)

/** 原来在 (x, y) 的，往下移了多少。 */
export function moved({ slabs }: Bent, x: number, y: number): number {
  const own = slabs.filter((s) => inside(s, x))
  return (own.find((s) => y < s.y1) ?? own.at(-1))?.dy ?? 0
}

/** 现在的 (x, y) 是原来的哪里；落在空位里的，算上面那一行的底边。 */
export function back({ slabs }: Bent, x: number, y: number): { y: number; gap: boolean } {
  const own = slabs.filter((s) => inside(s, x))
  const at = own.findLast((s) => y >= s.y0 + s.dy) ?? own[0]
  if (!at) return { y, gap: false }
  const was = y - at.dy
  return was > at.y1 ? { y: at.y1, gap: true } : { y: was, gap: false }
}

function through(knots: [number, number][], v: number, k: 0 | 1): number {
  const i = knots.findIndex((p) => p[k] > v)
  const [p, q] = i < 0 ? [knots.at(-1)!, null] : [knots[Math.max(0, i - 1)], knots[i]]
  if (!q || q[k] === p[k]) return v - p[k] + p[1 - k]
  return p[1 - k] + ((v - p[k]) / (q[k] - p[k])) * (q[1 - k] - p[1 - k])
}
/** 滚动时原来的高度与现在的高度互换。 */
export const down = (b: Bent, y: number) => through(b.knots, y, 0)
export const up = (b: Bent, y: number) => through(b.knots, y, 1)

interface Line {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** 一块地方在分开以后的页面上占哪里，写成占页高的比例。 */
export function shifted(b: Bent, l: Line, height: number): Line {
  const x = (l.x0 + l.x1) / 2
  const [a, z] = [l.y0 * height, l.y1 * height]
  // 一行字整个跟着走，框住几段的则把空位也框进去
  const [p, q] = z - a < 30 ? [moved(b, x, (a + z) / 2), moved(b, x, (a + z) / 2)] : [moved(b, x, a + 1), moved(b, x, z - 1)]
  return { x0: l.x0, x1: l.x1, y0: (a + p) / b.height, y1: (z + q) / b.height }
}

/** 一行字从中间切开的，前后两截各跟各的走。 */
export function halves(b: Bent, l: Line, height: number): Line[] {
  const y = ((l.y0 + l.y1) / 2) * height
  if ((l.y1 - l.y0) * height >= 30) return [l]
  const at = b.slabs.filter((s) => y >= s.y0 && y < s.y1 && s.x0 > l.x0 + 0.002 && s.x0 < l.x1 - 0.002).map((s) => s.x0).sort((p, q) => p - q)
  const cuts = [l.x0, ...at.filter((x) => Math.abs(moved(b, x - 0.001, y) - moved(b, x + 0.001, y)) > 0.1), l.x1]
  return cuts.slice(1).map((x1, i) => ({ ...l, x0: cuts[i], x1 }))
}

/** 同上，被切开的分成几块，各跟各的走。 */
export function torn(b: Bent, l: Line, height: number): Line[] {
  const x = (l.x0 + l.x1) / 2
  return b.slabs.filter((s) => inside(s, x) && s.y1 > l.y0 * height && s.y0 < l.y1 * height).map((s) => ({ x0: l.x0, x1: l.x1, y0: (Math.max(s.y0, l.y0 * height) + s.dy) / b.height, y1: (Math.min(s.y1, l.y1 * height) + s.dy) / b.height }))
}
