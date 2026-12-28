import { once } from '../shared/text'
import type { PdfFile, TextIndex } from './pdf'

// 两份 PDF 之间的对应：用两边都只出现一次的词串逐行配对，得到“旧稿此处 ↔ 新稿何处”。
// 纵向坐标 u 以 pt 计，逐页累加，页间距固定为 GAP，与缩放无关。

export const GAP = 14
/** 大约一页，pt。 */
const PAGE = 800
/** 视线大致落在视图的这个高度。 */
export const EYE = 0.42

/** 两侧对得上的一行：旧 u、新 u、可信程度。 */
export type Row = [number, number, number]

/** 每页顶端的 u，最后一项为全长。 */
export function starts(sizes: [number, number][]): number[] {
  const out = [0]
  for (const [, h] of sizes) out.push(out.at(-1)! + h + GAP)
  return out
}

/** 每个词的 u 与字号。 */
function spread(t: TextIndex, sizes: [number, number][]): { u: number; size: number }[] {
  const from = starts(sizes)
  return t.words.map((_, i) => {
    const { page, y, h } = t.spot(i)
    return { u: from[page] + y * sizes[page][1], size: h * sizes[page][1] }
  })
}

/** 有几个字母，汉字算两个。 */
const letters = (w: string) => (w.match(/\p{L}/gu)?.length ?? 0) + (w.match(/\p{Script=Han}/gu)?.length ?? 0)

/** u 处的一行算多少，0.2–1。表格连同下面的注释常排到别处，跟着正文走：字号比正文小，或者字少的，算得少。 */
function prose(words: string[], at: { u: number; size: number }[]): (u: number) => number {
  const lines = new Map<number, { n: number; size: number }>()
  const sizes = new Map<number, number>()
  words.forEach((w, i) => {
    const n = letters(w)
    if (!n) return
    const { u, size } = at[i]
    const line = lines.get(Math.round(u)) ?? { n: 0, size: 0 }
    lines.set(Math.round(u), { n: line.n + n, size: Math.max(line.size, size) })
    sizes.set(Math.round(size * 2), (sizes.get(Math.round(size * 2)) ?? 0) + n)
  })
  // 注释写得比正文还多时，字大的仍是正文
  const most = Math.max(0, ...sizes.values())
  const body = Math.max(0, ...[...sizes].flatMap(([size, n]) => (n > most / 3 ? [size] : [])))
  return (u) => {
    const { n, size } = lines.get(Math.round(u)) ?? { n: 0, size: 0 }
    return size < (body / 2) * 0.95 ? 0.2 : Math.max(0.2, Math.min(1, n / 40))
  }
}

/** 逐行配对，按旧 u 排列。 */
export function pairs(a: TextIndex, b: TextIndex, sa: [number, number][], sb: [number, number][]): Row[] {
  const [x, y] = [spread(a, sa), spread(b, sb)]
  const other = once(b.words)
  const out = new Map<string, Row>()
  for (const [k, i] of once(a.words)) {
    const j = other.get(k)
    if (i < 0 || j === undefined || j < 0) continue
    const [{ u }, { u: v }] = [x[i], y[j]]
    const id = `${Math.round(u)} ${Math.round(v)}`
    const row = out.get(id)
    if (row) row[2]++
    else out.set(id, [u, v, 1])
  }
  const worth = prose(a.words, x)
  return [...out.values()].map(([u, v, n]): Row => [u, v, Math.min(1, n / 3) * worth(u)]).sort((p, q) => p[0] - q[0] || p[1] - q[1])
}

export type Knot = [number, number]
/** 第几侧：0 是旧稿，1 是新稿。 */
type Which = 0 | 1
const SIDES: Which[] = [0, 1]

/** 位移变了 d，要多有几行都这样才跟过去；字小的几行之间，按它们的分量算。 */
const doubt = (d: number) => Math.min(2, Math.abs(d) / 60)

/** 两侧先后一致的一串行。挪了位置的图表、另一栏、碰巧相同的文字不在里面。 */
function chain(rows: Row[]): Knot[] {
  const score: number[] = []
  const from: number[] = []
  /** 到这一行为止的最高分：前面的都不会更好时，不用再往前找。 */
  const peak: number[] = []
  rows.forEach(([u, v, sure], i) => {
    let best = 0
    from[i] = -1
    for (let j = i - 1; j >= 0 && peak[j] > best; j--) {
      const [p, q] = rows[j]
      if (p >= u || q >= v) continue
      const s = score[j] - doubt(v - u - (q - p)) * Math.min(1, Math.max(sure, rows[j][2]))
      if (s > best) [best, from[i]] = [s, j]
    }
    score[i] = best + sure
    peak[i] = Math.max(score[i], peak[i - 1] ?? 0)
  })
  const out: Knot[] = []
  for (let i = score.indexOf(peak.at(-1) ?? 0); i >= 0; i = from[i]) out.unshift([rows[i][0], rows[i][1]])
  return out
}

/** 只有一侧多出一截的地方：上一行过去以前照上面的对，之后照下面的对，不停在半路。两侧都隔得远又差得不多的，两行之间按比例。 */
function steps(knots: Knot[]): Knot[] {
  return knots.flatMap((q, i) => {
    const p = knots[i - 1]
    const [x, y] = p ? [q[0] - p[0], q[1] - p[1]] : [0, 0]
    const less = Math.min(x, y)
    if ((less > 40 && Math.max(x, y) < less * 3) || Math.abs(x - y) < 20) return [q]
    const on = less * 0.65
    return [[p[0] + on, p[1] + on], [q[0] - less + on, q[1] - less + on], q]
  })
}

/** 两侧位置的双向换算。没有配对时按原位置对应。 */
export class Flow {
  constructor(
    readonly rows: Row[] = [],
    readonly knots = steps(chain(rows))
  ) {}

  /** 一定经过 at 这一处的。 */
  through(at: Knot): Flow {
    const rows = this.rows.filter(([u, v]) => (u - at[0]) * (v - at[1]) > 0)
    return new Flow(this.rows, steps(chain([...rows, [...at, 1e6] as Row].sort((p, q) => p[0] - q[0]))))
  }

  /** 第 k 侧的 x 夹在哪两处之间。 */
  private around(x: number, k: Which): (Knot | undefined)[] {
    const { knots } = this
    let lo = -1
    let hi = knots.length
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (knots[mid][k] <= x) lo = mid
      else hi = mid
    }
    return [knots[lo], knots[hi]]
  }

  /** 第 k 侧的 x 处，在另一侧的哪里。 */
  cross(x: number, k: Which): number {
    const [p, q] = this.around(x, k)
    if (p && q) return p[1 - k] + ((q[1 - k] - p[1 - k]) * (x - p[k])) / (q[k] - p[k])
    const end = p ?? q
    return end ? x + end[1 - k] - end[k] : x
  }

  /** 第 k 侧的 x 处，照它上面最近的一行算，在另一侧的哪里。 */
  under(x: number, k: Which): number {
    const [p, q] = this.around(x, k)
    const near = p ?? q
    return near ? x + near[1 - k] - near[k] : x
  }

  /** 第 k 侧的 x 处的那一行，在另一侧的哪里：照挨着它的一行算，没有挨着的按内容对。 */
  line(x: number, k: Which): number {
    const far = (q?: Knot) => (q ? Math.abs(q[k] - x) : Infinity)
    const [near] = this.around(x, k).sort((p, q) => far(p) - far(q))
    return near && far(near) < 20 ? x + near[1 - k] - near[k] : this.cross(x, k)
  }

  /** 第 k 侧的 x 处在另一侧是不是 y：旁边有一行也这么说就是，都不这么说时照最近的一行算。 */
  beside(x: number, k: Which, y: number): number {
    const near = this.rows.filter((r) => Math.abs(r[k] - x) < 60).sort((p, q) => Math.abs(p[k] - x) - Math.abs(q[k] - x)).map((r) => x + r[1 - k] - r[k])
    return !near.length || near.some((z) => Math.abs(z - y) < 30) ? y : near[0]
  }

  /** 第 k 侧的 x 处有一页以上都对不上。 */
  lost(x: number, k: Which): boolean {
    const [p, q] = this.around(x, k)
    return !p || !q || q[k] - p[k] > PAGE
  }
}

/** 两侧对齐的一处：用户摆齐的一行，或刚跳到的一处修改、批注。low 是它当时在视图的哪个高度。 */
export class Pin {
  private flow: Flow
  /** 在两侧各管到哪里：往两头走，到自动对着别处的文字为止；夹在中间的图表不算。 */
  private reach: Knot[]
  /** 自动对着的是很远的另一处，比如一章挪了位置。 */
  private moved: boolean

  constructor(
    private base: Flow,
    readonly at: Knot,
    readonly low: number
  ) {
    this.flow = base.through(at)
    this.reach = SIDES.map((k) => {
      const off = base.knots.filter((q) => Math.abs(this.flow.cross(q[k], k) - q[1 - k]) > 20 && this.flow.lost(q[k], k))
      return [off.findLast((q) => q[k] <= at[k])?.[k] ?? -Infinity, off.find((q) => q[k] > at[k])?.[k] ?? Infinity]
    })
    this.moved = Math.min(...SIDES.map((k) => Math.abs(base.cross(at[k], k) - at[1 - k]))) > PAGE
  }

  private covers(x: number, k: Which): boolean {
    return x > this.reach[k][0] && x < this.reach[k][1]
  }

  cross(x: number, k: Which): number {
    return (this.covers(x, k) ? this.flow : this.base).cross(x, k)
  }

  /** x 处与它是连着读下来的，不是到了别处。 */
  leads(x: number, k: Which): boolean {
    return !this.moved || this.covers(x, k)
  }
}

/** 用户把哪一行在两侧摆到了一样高；看不出来时没有。rows 是眼前和紧挨着的几行各在两侧的哪个高度，差不到半行就算一样高。 */
export function lined(rows: Knot[], tall: number): number | undefined {
  const eye = ([y]: Knot) => Math.abs(y - tall * EYE)
  /** 行距变了的表格，每一行错开得都不一样，总有一行碰巧是齐的：它上面的偏一边，下面的偏另一边。 */
  const strays = ([y, z]: Knot) => {
    const [up, down] = [-1, 1].map((way) => {
      const by = rows.map(([p, q]) => [(p - y) * way, q - p - z + y]).filter(([d]) => d >= 4)
      const next = Math.min(...by.map(([d]) => d))
      const [off = 0] = by.filter(([d]) => d < next + 2).map(([, off]) => off).sort((p, q) => Math.abs(p) - Math.abs(q))
      return Math.abs(off) > 1 && Math.abs(off) < next * 1.2 ? off : 0
    })
    return up * down < 0
  }
  const [first] = [...rows].sort((p, q) => eye(p) - eye(q))
  // 正看着这样一张表格时，摆的可以就是里面的一行
  const level = rows.filter((r) => Math.abs(r[0] - r[1]) < 8 && r.every((x) => x >= 0 && x < tall) && (!strays(r) || strays(first)))
  // 最齐的那一行；一样齐的，取离视线近的
  const off = (r: Knot) => Math.round(Math.abs(r[0] - r[1])) * tall + eye(r)
  const [best] = level.sort((p, q) => off(p) - off(q))
  return best && rows.indexOf(best)
}

/** 一侧的视图：多高，像素位置与 u 怎样换算。 */
export interface View {
  tall: number
  toU(px: number): number
  toPx(u: number): number
}

/** 第 k 侧滚到 x 时，另一侧跟到哪里，视线处才是同一处内容。 */
export function meet(views: [View, View], base: Flow, pin: Pin | null, k: Which, x: number): number {
  const lines = pin && views.map((w, i) => w.toPx(pin.at[i]))
  const to = (k: Which, x: number) => {
    const [a, b] = [views[k], views[1 - k]]
    const u = a.toU(x + a.tall * EYE)
    const there = b.toPx((pin ?? base).cross(u, k)) - b.tall * EYE
    if (!pin || !lines) return there
    // 摆齐的一处还看得到时两侧一样快；滚走以后按内容对，要往回走的先等着
    const from = Math.min(lines[k], Math.max(x, lines[k] - a.tall))
    const at = from + lines[1 - k] - lines[k]
    return x === from || ((there - at) * (x - from) < 0 && pin.leads(u, k)) ? at : there
  }
  // 一侧在顶端时另一侧也在顶端。开头就不同的，滚开一点再对着内容；摆齐时离顶端更近的，从那里算起
  const near = Math.max(0, Math.min(views[k].tall * 0.08, Math.max(...SIDES.map((i) => to(i, 0))), ...(lines ? views.map((w, i) => lines[i] - pin!.low * w.tall) : [])))
  const far = to(k, near)
  const [p, q] = far >= near ? [near, far] : [to((1 - k) as Which, near), near]
  // 比顶端还高的，是本来要停在那里却停不到的
  return x >= 0 && x < p ? (x * q) / p : to(k, x)
}

const cache = new Map<string, Promise<Flow>>()
/** 其中已经算好了的。 */
const made = new WeakMap<Promise<Flow>, Flow>()

export function flowOf(a: PdfFile, b: PdfFile): Promise<Flow> {
  if (a.sha === b.sha) return Promise.resolve(new Flow())
  const id = `${a.sha} ${b.sha}`
  let p = cache.get(id)
  if (!p) {
    p = Promise.all([a.index, b.index]).then(([x, y]) => new Flow(pairs(x, y, a.sizes, b.sizes)))
    cache.set(id, p)
    p.then((f) => made.set(p!, f), () => cache.delete(id))
    if (cache.size > 8) cache.delete(cache.keys().next().value!)
  }
  return p
}

/** a 里 u 处的一行，在 b 里的哪里；对应关系还没有算好时没有。 */
export function lineIn(a: PdfFile, b: PdfFile, u: number): number | undefined {
  if (a.sha === b.sha) return u
  const at = (a: PdfFile, b: PdfFile) => made.get(cache.get(`${a.sha} ${b.sha}`)!)
  return at(a, b)?.line(u, 0) ?? at(b, a)?.line(u, 1)
}
