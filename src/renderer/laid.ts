import type { Change } from '../shared/types'
import type { Region } from './pdf'

type Line = Region['lines'][number]
/** 占的面积。 */
export const area = (rs: Region[]) => rs.reduce((n, r) => n + r.lines.reduce((k, l) => k + (l.x1 - l.x0) * (l.y1 - l.y0), 0), 0)
/** a 的中心部分在 b 里面。 */
const within = ({ page: p, lines: [a] }: Region, { page: q, lines: [b] }: Region) => {
  const [w, h] = [Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)]
  return p === q && w > 0 && h > 0 && w * h > 0.9 * (a.x1 - a.x0) * (a.y1 - a.y0)
}
const middle = (l: Line, page: number, rs: Region[]) => rs.some((r) => r.page === page && r.lines.some((b) => (l.x0 + l.x1) / 2 > b.x0 && (l.x0 + l.x1) / 2 < b.x1 && (l.y0 + l.y1) / 2 > b.y0 && (l.y0 + l.y1) / 2 < b.y1))

/** 哪几处整个落在另一处换上的图里，由那处一起画：从最大的一块起认，同一条里的几处只画一次。crop 是换上图的，pressed 是其中换了整段文字的、占着哪里。 */
export function outerOf(changes: Change[], regions: Map<string, Region[]>, crop: (id: string) => boolean, pressed: Map<string, Region[]>): Map<string, string> {
  const out = new Map<string, string>()
  const has = changes.filter((c) => regions.get(c.id)?.length)
  const at = (c: Change) => pressed.get(c.id) ?? regions.get(c.id)!
  for (const o of has.filter((c) => pressed.has(c.id) || crop(c.id)).sort((a, b) => area(at(b)) - area(at(a)))) {
    if (out.has(o.id)) continue
    const own = pressed.get(o.id)
    for (const c of has) {
      if (c === o || out.has(c.id)) continue
      const rs = regions.get(c.id)!
      if (own ? rs.every((r) => r.lines.every((l) => middle(l, r.page, own))) : area(rs) < area(at(o)) && rs.every(({ page, lines }) => lines.every((l) => at(o).some((q) => within({ page, lines: [l] }, q))))) out.set(c.id, o.id)
    }
  }
  return out
}
