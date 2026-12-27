// 鼠标正往哪去：按刚走过的一小段连线推断。

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
interface Point {
  x: number
  y: number
}

export const wider = (b: Box, by: number): Box => ({ left: b.left - by, top: b.top - by, right: b.right + by, bottom: b.bottom + by })
export const holds = (b: Box, { x, y }: Point) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom
export const union = (all: Box[]): Box => ({
  left: Math.min(...all.map((b) => b.left)), top: Math.min(...all.map((b) => b.top)),
  right: Math.max(...all.map((b) => b.right)), bottom: Math.max(...all.map((b) => b.bottom))
})

/** 从 a 经 b 一直走下去，会不会碰到 box。离得越远，容许偏得越多。 */
export function heading(a: Point, b: Point, box: Box): boolean {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  if (Math.hypot(dx, dy) < 2) return false
  const far = Math.hypot(Math.max(box.left - b.x, b.x - box.right, 0), Math.max(box.top - b.y, b.y - box.bottom, 0))
  const to = wider(box, 6 + far * 0.2)
  let [near, end] = [0, Infinity]
  for (const [from, by, low, high] of [[b.x, dx, to.left, to.right], [b.y, dy, to.top, to.bottom]]) {
    if (!by) {
      if (from < low || from > high) return false
      continue
    }
    const [p, q] = [(low - from) / by, (high - from) / by]
    near = Math.max(near, Math.min(p, q))
    end = Math.min(end, Math.max(p, q))
  }
  return near <= end
}

/** 最近走过的一小段。停过以后再动，从停的地方算起。 */
export class Trail {
  private all: (Point & { t: number })[] = []
  add(x: number, y: number, t: number) {
    this.all.push({ x, y, t })
    while (this.all.length > 2 && t - this.all[1].t > 90) this.all.shift()
  }
  toward = (box: Box) => this.all.length > 1 && heading(this.all[0], this.all.at(-1)!, box)
}
