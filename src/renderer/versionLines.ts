import type { graph } from '../shared/tree'

/** 轨道的间隔；挤不下时最多缩到 NARROW。 */
const LANE = 16
const NARROW = 9

export function versionLines({ lane, lanes, edges }: ReturnType<typeof graph>, width: number, y: (i: number) => number, trail: Set<string>) {
  // 给名字、时间和两边的留白留足位置。放不下的共用一条竖线，点在它右边，免得看成一版接一版。
  const room = Math.max(2 * NARROW, Math.min(width - 192, width / 3))
  const last = Math.min(lanes - 1, Math.floor(room / NARROW))
  const step = Math.min(LANE, room / Math.max(1, last))
  const bundled = (i: number) => lanes - 1 > last && lane[i] >= last - 1
  const x = (i: number) => 16 + (bundled(i) ? last : lane[i]) * step
  const indent = 32 + last * step
  const lines = []
  // 重合的半透明线只描一次，当前版本的来路最后画。
  const bundle = ['', '']
  for (const e of edges) {
    const { from, to, joins } = e
    const on = e.pairs.some(([a, b]) => trail.has(a) && trail.has(b))
    if (bundled(joins ? from : to)) {
      const at = 16 + (last - 1) * step
      const r = Math.min(10, Math.abs(x(to) - at))
      bundle[Number(on)] += branch(x(from), y(from), at, y(to) - r) + `Q${at} ${y(to)} ${x(to) > at ? at + r : at - r} ${y(to)}H${x(to)}`
    } else {
      const d = joins ? join(x(from), y(from), x(to), y(to), e.aside ? step / 2 : 0) : branch(x(from), y(from), x(to), y(to))
      lines.push({ id: `${from} ${to}`, on, d })
    }
  }
  bundle.forEach((d, i) => { if (d) lines.push({ id: `bundle ${i}`, on: !!i, d }) })
  lines.sort((a, b) => Number(a.on) - Number(b.on))
  return { x, indent, lines }
}

/** 从上级横出，再沿自己的轨道往下。 */
function branch(x0: number, y0: number, x1: number, y1: number) {
  if (x0 === x1) return `M${x0} ${y0}V${y1}`
  const r = Math.min(10, Math.abs(x1 - x0))
  const s = Math.sign(x1 - x0)
  return `M${x0} ${y0}H${x1 - s * r}Q${x1} ${y0} ${x1} ${y0 + r}V${y1}`
}

/** 沿原来的轨道往下，再横着并入。 */
function join(x0: number, y0: number, x1: number, y1: number, aside: number) {
  const at = x0 + aside
  const s = Math.sign(x1 - at) || 1
  const r = Math.min(10, Math.abs(x1 - at))
  const out = aside ? `M${x0} ${y0}Q${at} ${y0} ${at} ${y0 + 10}` : `M${x0} ${y0}`
  return `${out}V${y1 - r}Q${at} ${y1} ${at + s * r} ${y1}H${x1}`
}
