import { useShallow } from 'zustand/react/shallow'
import { many, tr } from '../../shared/i18n'
import { leaving } from '../motion'
import { useApp, nameOf } from '../state'
import { Name } from './controls'

/** 实线、虚线、点线、点划线、双点划线、长划线；再多时用同样的线型加粗。 */
const DASHES = ['none', '4 4.5', '0 3.7', '7.5 4 0 4', '7.5 3.7 0 3.7 0 3.7', '14 5']

export const lineStyle = (i: number) => ({ strokeDasharray: DASHES[i % DASHES.length], '--weight': i >= DASHES.length ? 1.8 : i === 2 ? 1.35 : 1 }) as React.CSSProperties

/** 一小段线，与页面上该版本的框线相同。 */
export function LineKey({ id }: { id: string }) {
  const line = useApp((s) => s.compare?.lines[id])
  if (line === undefined) return null
  return (
    <svg className="line-key" viewBox="0 0 28 8" aria-hidden>
      <line x1="2" x2="26" y1="4" y2="4" style={lineStyle(line)} />
    </svg>
  )
}

/** 线型与版本名；地方不够时只留线型。 */
export function VersionName({ id, brief = false }: { id: string; brief?: boolean }) {
  const name = useApp((s) => nameOf(s.saved, id))
  return (
    <span className="version-name">
      <LineKey id={id} />
      {!brief && <Name>{name}</Name>}
    </span>
  )
}

/** 图例：每个版本的线型，以及它改过几处。 */
export function Legend() {
  const { ids, changes } = useApp(useShallow((s) => ({ ids: s.compare!.ids, changes: s.compare!.changes })))
  return (
    <ul ref={leaving} className="legend unroll" aria-label={tr('Legend', '图例', '圖例')}>
      {ids.map((id) => {
        const n = changes.filter((c) => c.by?.includes(id)).length
        return (
          <li key={id} className={n ? '' : 'none'}>
            <VersionName id={id} />
            {n > 0 && <span>{tr(many(n, 'change'), `${n} 处`, `${n} 處`)}</span>}
          </li>
        )
      })}
    </ul>
  )
}
