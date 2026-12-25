import { type Face, facesOf } from '../../shared/people'
import { useApp } from '../state'

/** 这几个编号的头像，同一个人只有一个。 */
export const facesFor = (faces: Map<string, Face>, ids: (string | undefined)[]) => [...new Set(ids.flatMap((id) => faces.get(id ?? '') ?? []))]

/** 是谁做的：几个人就叠在一起，指上去看全名。 */
export function Who({ ids }: { ids: (string | undefined)[] }) {
  const all = facesFor(useApp((s) => facesOf(s.saved)), ids)
  if (!all.length) return null
  return (
    <em className="who">
      {all.map((f) => <abbr key={f.name} role="img" aria-label={f.name} title={f.name} style={{ background: f.color }}>{f.mark}</abbr>)}
    </em>
  )
}
