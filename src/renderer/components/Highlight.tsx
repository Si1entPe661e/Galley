import type { Ink, Pen } from '../../shared/types'
import type { Region } from '../pdf'

interface Props {
  regions: Region[]
  page: number
  size: [number, number]
  soft: boolean
  on?: boolean
  out?: boolean
  area: boolean
  pen?: Pen
  ink?: Ink
}

/** 标在页面上的一条。 */
export function Highlight({ regions, page, size: [w, h], soft, on, out, area, pen = 'highlight', ink = 'yellow' }: Props) {
  const lines = regions.filter((r) => r.page === page).flatMap((r) => r.lines)
  if (!lines.length) return null
  return (
    <g data-ink={ink} className={out ? 'out' : on ? 'on' : ''}>
      {lines.map((l, i) => {
        if (area || pen === 'highlight')
          return <rect key={i} className={`${soft ? 'soft' : ''} ${area ? 'area' : ''}`} x={l.x0 * w} y={l.y0 * h} width={(l.x1 - l.x0) * w} height={(l.y1 - l.y0) * h} rx={area ? 3 : 1.5} />
        const y = (pen === 'strike' ? l.y0 + (l.y1 - l.y0) * 0.58 : l.y1) * h
        return <line key={i} className={`${pen} ${soft ? 'soft' : ''}`} x1={l.x0 * w} x2={l.x1 * w} y1={y} y2={y} />
      })}
    </g>
  )
}
