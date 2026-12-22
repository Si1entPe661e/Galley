import type { PdfFile, TextIndex } from './pdf'

// 两份 PDF 之间的对应：用两边都只出现一次的词串逐行配对，得到“旧稿此处 ↔ 新稿何处”。
// 纵向坐标 u 以 pt 计，逐页累加，页间距固定为 GAP，与缩放无关。

export const GAP = 14
const STEP = 8
const RUN = 6

/** 每页顶端的 u，最后一项为全长。 */
export function starts(sizes: [number, number][]): number[] {
  const out = [0]
  for (const [, h] of sizes) out.push(out.at(-1)! + h + GAP)
  return out
}

function once(words: string[]): Map<string, number> {
  const m = new Map<string, number>()
  for (let i = 0; i + RUN <= words.length; i++) {
    const k = words.slice(i, i + RUN).join(' ')
    m.set(k, m.has(k) ? -1 : i)
  }
  return m
}

/** 逐行配对，[旧 u, 新 u]，按旧 u 排列。 */
export function pairs(a: TextIndex, b: TextIndex, sa: [number, number][], sb: [number, number][]): [number, number][] {
  const [ua, ub] = [starts(sa), starts(sb)]
  const other = once(b.words)
  const at = (t: TextIndex, u: number[], s: [number, number][], i: number) => {
    const { page, y } = t.spot(i)
    return u[page] + y * s[page][1]
  }
  const out: [number, number][] = []
  for (const [k, i] of once(a.words)) {
    const j = other.get(k)
    if (i < 0 || j === undefined || j < 0) continue
    const p: [number, number] = [at(a, ua, sa, i), at(b, ub, sb, j)]
    const last = out.at(-1)
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p)
  }
  return out.sort((p, q) => p[0] - q[0])
}

/** 两侧位置的双向换算。没有配对时按原位置对应。 */
export class Flow {
  /** 每隔 STEP 一个采样，单调不减。 */
  private z: number[] = []

  constructor(match: [number, number][] = [], length = 0) {
    if (!match.length) return
    const n = Math.ceil(length / STEP) + 1
    // 附近各行位移的中位数：不受移位的图表、另一栏影响
    const raw: (number | null)[] = []
    for (let i = 0, lo = 0; i < n; i++) {
      const u = i * STEP
      while (lo < match.length && match[lo][0] < u - 120) lo++
      const near: number[] = []
      for (let k = lo; k < match.length && match[k][0] <= u + 120; k++) near.push(match[k][1] - match[k][0])
      near.sort((p, q) => p - q)
      raw.push(near.length ? near[near.length >> 1] : null)
    }
    // 整段新增或删除的地方由两端过渡
    const known = raw.flatMap((v, i) => (v === null ? [] : [i]))
    let next = 0
    let shift = raw.map((v, i) => {
      if (v !== null) return v
      while (next < known.length && known[next] < i) next++
      const [p, q] = [known[next - 1], known[next]]
      if (p === undefined) return raw[q]!
      if (q === undefined) return raw[p]!
      return raw[p]! + ((raw[q]! - raw[p]!) * (i - p)) / (q - p)
    })
    // 换页处位移会突变，摊到一屏左右，滚动才平稳
    for (let r = 0; r < 2; r++) shift = smooth(shift, Math.round(140 / STEP))
    let top = -Infinity
    this.z = shift.map((d, i) => (top = Math.max(top, i * STEP + d)))
  }

  toNew(u: number): number {
    const { z } = this
    if (!z.length) return u
    const x = u / STEP
    const i = Math.floor(x)
    if (i < 0) return z[0] + u
    if (i >= z.length - 1) return z.at(-1)! + u - (z.length - 1) * STEP
    return z[i] + (z[i + 1] - z[i]) * (x - i)
  }

  toOld(v: number): number {
    const { z } = this
    if (!z.length) return v
    if (v <= z[0]) return v - z[0]
    if (v >= z.at(-1)!) return (z.length - 1) * STEP + v - z.at(-1)!
    let lo = 0
    let hi = z.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (z[mid] <= v) lo = mid
      else hi = mid
    }
    return (lo + (v - z[lo]) / (z[hi] - z[lo] || 1)) * STEP
  }
}

function smooth(v: number[], r: number): number[] {
  const sum = [0]
  for (const x of v) sum.push(sum.at(-1)! + x)
  return v.map((_, i) => {
    const k = Math.min(r, i, v.length - 1 - i)
    return (sum[i + k + 1] - sum[i - k]) / (2 * k + 1)
  })
}

const cache = new Map<string, Promise<Flow>>()

export function flowOf(a: PdfFile, b: PdfFile): Promise<Flow> {
  if (a.sha === b.sha) return Promise.resolve(new Flow())
  const id = `${a.sha} ${b.sha}`
  let p = cache.get(id)
  if (!p) {
    p = Promise.all([a.index, b.index]).then(([x, y]) => new Flow(pairs(x, y, a.sizes, b.sizes), starts(a.sizes).at(-1)!))
    cache.set(id, p)
    p.catch(() => cache.delete(id))
    if (cache.size > 8) cache.delete(cache.keys().next().value!)
  }
  return p
}
