import { useRef } from 'react'
import type { Layout } from '../../shared/types'
import { resize } from '../state'

type Edge = 'left' | 'right' | 'top' | 'bottom' | 'corner'

/** 面板边缘的拖动条；双击恢复默认尺寸。 */
export function Grip(p: {
  edge: Edge
  label: string
  /** 开始拖动时的尺寸与可取的范围。 */
  size: () => number
  range: () => [number, number]
  onSize: (n: number | undefined, other?: number) => Layout
  /** 拖角时的另一个方向。 */
  other?: { size: () => number; range: () => [number, number] }
}) {
  const from = useRef<{ x: number; y: number; size: number; other: number; last: Layout | null } | null>(null)
  const upright = p.edge === 'left' || p.edge === 'right'
  const clamp = (n: number, [a, b]: [number, number]) => Math.round(Math.min(Math.max(a, b), Math.max(a, n)))
  const nudge = (d: number) => resize(p.onSize(clamp(p.size() + d, p.range()), p.other?.size()), true)
  return (
    <div
      className={`grip ${p.edge}`}
      role="separator"
      tabIndex={0}
      aria-label={p.label}
      aria-orientation={upright ? 'vertical' : 'horizontal'}
      onPointerDown={(e) => {
        if (e.button) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        from.current = { x: e.clientX, y: e.clientY, size: p.size(), other: p.other?.size() ?? 0, last: null }
      }}
      onPointerMove={(e) => {
        const f = from.current
        if (!f) return
        const [dx, dy] = [e.clientX - f.x, e.clientY - f.y]
        if (!f.last && Math.hypot(dx, dy) < 2) return
        const d = p.edge === 'left' ? -dx : p.edge === 'top' ? -dy : p.edge === 'bottom' ? dy : dx
        f.last = p.onSize(clamp(f.size + d, p.range()), p.other && (p.edge === 'corner' ? clamp(f.other + dy, p.other.range()) : f.other))
        resize(f.last)
      }}
      onLostPointerCapture={() => {
        if (from.current?.last) resize(from.current.last, true)
        from.current = null
      }}
      onDoubleClick={() => resize(p.onSize(undefined), true)}
      onKeyDown={(e) => {
        const d = { ArrowLeft: -16, ArrowUp: -16, ArrowRight: 16, ArrowDown: 16 }[e.key]
        if (!d || upright !== /Left|Right/.test(e.key)) return
        e.preventDefault()
        nudge(p.edge === 'left' || p.edge === 'top' ? -d : d)
      }}
    />
  )
}
