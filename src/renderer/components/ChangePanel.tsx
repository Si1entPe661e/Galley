import { useEffect, useMemo, useState } from 'react'
import { beside, tr } from '../../shared/i18n'
import { diff } from '../../shared/text'
import type { Change, Doc, Version } from '../../shared/types'
import { Icon } from '../icon'
import { PLAIN } from '../locate'
import { attempt, get, namesOf, set, sourcesOf, stepChange, tintOf, useApp } from '../state'
import { IconButton, Spinner, Stepper } from './controls'
import { VersionName } from './LineKey'
import { panes } from './panes'
import { TexText } from './TexText'

export function ChangePanel({ doc, version, change, wide, maxHeight }: { doc: Doc; version: Version; change: Change; wide: boolean; maxHeight: number }) {
  const at = version.changes.indexOf(change)
  // 比较时只看，不改
  const comparing = useApp((s) => !!s.compare)
  const names = namesOf(doc, version, change)
  const from = comparing ? sourcesOf(version, change) : null
  const title = (ids: string[]) => <span className="versions-of">{ids.map((id) => <VersionName key={id} id={id} />)}</span>
  const [count, setCount] = useState(3)
  const [note, setNote] = useState('')
  const [peek, setPeek] = useState<number | null>(null)
  useEffect(() => (setNote(''), setPeek(null)), [change.id])

  const comment = beside(version.request.filter((a) => change.annotationIds.includes(a.id)).map((a) => a.comment))
  const parts = useMemo(() => change.candidates.map((c) => diff(change.original, c)), [change.original, change.candidates])
  const focus = peek ?? change.chosen
  const original = focus >= 0 && parts[focus] ? parts[focus].filter((p) => p.kind !== 'add') : [{ kind: 'same' as const, text: change.original }]
  const raw = change.file === PLAIN

  const choose = (i: number) => void (comparing || attempt(window.api.choose(doc.id, version.id, change.id, i)))
  const roll = () => {
    if (change.rolling) return
    void attempt(window.api.reroll(doc.id, version.id, change.id, count, note))
    setNote('')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || get().sheet) return
      if (e.key === 'Escape') return set({ open: null })
      if ((e.target as HTMLElement).closest?.('input, textarea, select')) return
      if (e.key === 'ArrowLeft') stepChange(-1)
      else if (e.key === 'ArrowRight') stepChange(1)
      else if (/^[0-9]$/.test(e.key) && Number(e.key) <= change.candidates.length) choose(Number(e.key) - 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    panes.reroll = comparing ? undefined : roll
    return () => {
      window.removeEventListener('keydown', onKey)
      panes.reroll = undefined
    }
  })

  const grid = wide && change.candidates.length + change.rolling > 1
  return (
    <section className={`change-panel glass ${comparing ? 'plain' : ''}`} style={{ '--tint': tintOf(change), maxHeight } as any} aria-label={tr('Options', '修改方案')}>
      <header>
        <p>{comment || change.note || version.overall}</p>
        <nav>
          <IconButton icon="chevron.left" label={tr('Previous', '上一处')} size={0.7} onClick={() => stepChange(-1)} />
          <span>{at + 1}/{version.changes.length}</span>
          <IconButton icon="chevron.right" label={tr('Next', '下一处')} size={0.7} onClick={() => stepChange(1)} />
          <IconButton icon="xmark" label={tr('Close', '关闭')} size={0.66} onClick={() => set({ open: null })} />
        </nav>
      </header>
      <div className="options">
        <button className={`option original ${change.chosen < 0 ? 'chosen' : ''}`} aria-pressed={change.chosen < 0} onClick={() => choose(-1)}>
          <b>{from ? title(from.original) : (names?.original ?? tr('Original', '原文'))}<Check /></b>
          <TexText parts={original} raw={raw} />
        </button>
        <div className={grid ? 'grid' : 'list'}>
          {parts.map((p, i) => (
            <button
              key={i}
              className={`option ${change.chosen === i ? 'chosen' : ''}`}
              aria-pressed={change.chosen === i}
              onClick={() => choose(i)}
              onMouseEnter={() => setPeek(i)}
              onMouseLeave={() => setPeek(null)}
            >
              <b>{from ? title(from.candidates[i]) : (names?.candidates[i] ?? i + 1)}<Check /></b>
              {change.candidates[i].trim() ? <TexText parts={p.filter((x) => x.kind !== 'del')} raw={raw} /> : <div className="tex removed">{tr('Removed', '删除')}</div>}
            </button>
          ))}
          {Array.from({ length: change.rolling }, (_, i) => (
            <div key={`r${i}`} className="option pending"><i /><i /><i /></div>
          ))}
        </div>
      </div>
      {!comparing && <footer>
        <input
          value={note}
          placeholder={tr('Instructions', '要求')}
          aria-label={tr('Instructions', '要求')}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && roll()}
        />
        <Stepper value={count} onChange={setCount} max={6} />
        <button className="pill tinted" disabled={!!change.rolling} onClick={roll}>
          {change.rolling ? <Spinner /> : null}{tr('Reroll', '再抽')}
        </button>
      </footer>}
    </section>
  )
}

const Check = () => <span className="check"><Icon name="checkmark" size={0.6} /></span>
