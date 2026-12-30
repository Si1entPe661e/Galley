import { split } from '../../shared/mention'
import { quoted } from '../../shared/sticky'
import { goCite, useApp } from '../state'

/** 批注里写的话；引用了别处批注的地方，点一下就去那里。 */
export function Cited({ text }: { text: string }) {
  const cites = useApp((s) => s.saved?.cites)
  if (!cites) return text
  return split(text, Object.keys(cites)).map(({ text, name }, i) => {
    const cite = name && cites[name]
    if (!cite) return text
    const go = () => void goCite(cite)
    return (
      <span key={i} role="link" tabIndex={0} className="cite" title={cite.note && (cite.note.comment || quoted(cite.note))} onClick={(e) => (e.stopPropagation(), go())} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.stopPropagation(), go())}>
        {text}
      </span>
    )
  })
}
