import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { askedOf } from '../../shared/notes'
import { beside, tr } from '../../shared/i18n'
import { authorsOf } from '../../shared/people'
import { diff } from '../../shared/text'
import type { Change, Doc, Version } from '../../shared/types'
import { useTitles } from '../captions'
import { briefOf } from '../brief'
import { edition } from '../formula'
import { Icon } from '../icon'
import { pictured, useFigure, usePreviews, variant, waiting } from '../figure'
import { awake } from '../motion'
import { usePrinted } from '../references'
import { printedPair } from '../spelling'
import { cutOf, dropped } from '../sound'
import { attempt, basis, comparisonOf, get, namesOf, partway, set, sourcesOf, stepChange, tintOf, useApp, versionOf } from '../state'
import { IconButton, Name, Spinner, Stepper, whole as tip } from './controls'
import { Cited } from './Cited'
import { VersionName } from './LineKey'
import { panes } from './panes'
import { PrintedText } from './PrintedText'
import { Fitted } from './Shot'
import { TitleText, inWords, optionText } from './TexText'
import { Who } from './Who'

/** fresh 是这一处在页面上看到的是新排好的样子。 */
export function ChangePanel({ fresh, doc, version, change, wide, maxHeight }: { fresh: boolean; doc: Doc; version: Version; change: Change; wide: boolean; maxHeight: number }) {
  const at = version.changes.indexOf(change)
  // 比较或合起来看时只看，不改
  const { comparing, whole } = useApp(useShallow((s) => ({ comparing: !!comparisonOf(s), whole: !!s.compare?.whole })))
  // 还没有全部改完时也只看
  const fixed = comparing || whole || partway(version)
  const names = namesOf(doc, version, change)
  const sources = sourcesOf(version, change)
  const from = comparing ? sources : null
  const title = (ids: string[]) => <span className="versions-of">{ids.map((id) => <VersionName key={id} id={id} />)}</span>
  const [count, setCount] = useState(3)
  const [note, setNote] = useState('')
  const [peek, setPeek] = useState<number | null>(null)
  useEffect(() => (setNote(''), setPeek(null)), [change.id])

  const comment = beside(askedOf(version, change.annotationIds)) || change.note
  const place = useTitles(doc, version, [change])(change)
  const { was, now } = briefOf(change)
  const pdfOf = (id?: string | null) => { const v = id ? versionOf(doc, id) : undefined; return v && basis(doc, v).pdf }
  const old = pdfOf(version.parentId)
  const labels = usePrinted(doc.id, [old, version.pdf], [change.original, ...change.candidates].map(inWords).join('\n'))
  const { options, plain, raw, read, fallback } = optionText(change, labels)
  useApp((s) => s.checked)
  // 每个方案都只是删了几句话的，写删了什么
  const cuts = change.candidates.map((_, chosen) => cutOf({ ...change, chosen })?.map((p) => read(p.text)).join('\n\n'))
  const cut = cuts.length > 0 && cuts.every(Boolean)
  const parts = useMemo(() => options.slice(1).map((c, i) => (cut ? [{ kind: 'del' as const, text: cuts[i]! }] : raw ? diff(options[0], c) : diff(...printedPair(read(options[0]), read(c), labels)))), [change.original, change.candidates, cut, raw, edition, labels])
  const focus = peek ?? change.chosen
  const original = !fallback && focus >= 0 && parts[focus] ? parts[focus].filter((p) => p.kind !== 'add') : [{ kind: 'same' as const, text: cut ? cuts[0]! : fallback || read(options[0]) }]

  // 表格、公式一类的看排好的样子，不看源码
  const drawn = pictured(change) && !cut
  usePreviews(doc, version, change, drawn)
  // 正在看的先排
  const early = drawn && partway(version) && !version.proofs?.some((p) => (p.only ?? p.ids).includes(change.id))
  useEffect(() => {
    if (early) void attempt(window.api.preview(doc.id, version.id, change.id, change.chosen))
  }, [early, change.id])
  // 编号跟着页面：旧稿上看的，新写的字也用旧稿的编号；用到了旧稿上没有的，整句用自己那一版的
  const of = (i: number) => [variant(doc, version, change, i)?.pdf, version.pdf, ...(sources?.candidates[i] ?? []).map(pdfOf)]

  const choose = (i: number) => void (fixed || attempt(window.api.choose(doc.id, version.id, change.id, i)))
  const roll = () => {
    if (change.rolling || fixed) return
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
    panes.reroll = fixed ? undefined : roll
    return () => {
      window.removeEventListener('keydown', onKey)
      panes.reroll = undefined
    }
  })

  const grid = wide && !drawn && change.candidates.length + change.rolling > 1
  return (
    <section className={`change-panel glass ${fixed ? 'plain' : ''}`} style={{ '--tint': tintOf(change), maxHeight } as any} aria-label={tr('Options', '修改方案', '修改方案')}>
      <header>
        <Who ids={authorsOf(change)} />
        <p {...tip(comment, true)}>{comment ? <Cited text={comment} /> : place ? <TitleText {...place} /> : version.overall ? <Cited text={version.overall} /> : (plain ? now || was : <TitleText number="" tex={now || was} />)}</p>
        <nav>
          <IconButton command="changeBack" icon="chevron.left" label={tr('Previous', '上一处', '上一處')} size={0.7} onClick={() => stepChange(-1)} />
          <span>{at + 1}/{version.changes.length}</span>
          <IconButton command="changeNext" icon="chevron.right" label={tr('Next', '下一处', '下一處')} size={0.7} onClick={() => stepChange(1)} />
          <IconButton icon="xmark" label={tr('Close', '关闭', '關閉')} size={0.66} onClick={() => set({ open: null })} />
        </nav>
      </header>
      <div ref={awake} className="options">
        <button className={`option original ${change.chosen < 0 ? 'chosen' : ''}`} aria-pressed={change.chosen < 0} onClick={() => choose(-1)}>
          <b>{from ? title(from.original) : <Name>{names?.original ?? tr('Original', '原文', '原文')}</Name>}<Check /></b>
          <Look doc={doc} version={version} change={change} i={-1} on={drawn}><PrintedText docId={doc.id} pdfs={[old, version.pdf]} options={options} parts={original} raw={raw || !!fallback} /></Look>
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
              <b>{from ? title(from.candidates[i]) : <Name>{names?.candidates[i] ?? (whole ? tr('After', '修改后', '修改後') : `${i + 1}`)}</Name>}<Check /></b>
              {!dropped({ ...change, chosen: i }) && !cut ? <Look doc={doc} version={version} change={change} i={i} on={drawn}><PrintedText docId={doc.id} pdfs={fresh ? [...of(i), old] : [old, ...of(i)]} one options={options} parts={p.filter((x) => x.kind !== 'del')} raw={raw} /></Look> : <div className="tex removed">{tr('Removed', '删除', '刪除')}</div>}
            </button>
          ))}
          {Array.from({ length: change.rolling }, (_, i) => (
            <div key={`r${i}`} className="option pending"><i /><i /><i /></div>
          ))}
        </div>
      </div>
      {!fixed && <footer>
        <input
          value={note}
          placeholder={tr('Instructions', '要求', '要求')}
          aria-label={tr('Instructions', '要求', '要求')}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && roll()}
        />
        <Stepper value={count} onChange={setCount} max={6} />
        <button className={`pill ${note.trim() ? 'main' : ''}`} data-command="reroll" disabled={!!change.rolling} title={tr('Ask Codex for more options', '让 Codex 再写几个方案', '讓 Codex 再寫幾個方案')} onClick={roll}>
          {change.rolling ? <Spinner /> : null}{tr('Reroll', '再抽', '再抽')}
        </button>
      </footer>}
    </section>
  )
}

/** 一个方案排好的样子，-1 为原文；没有图时用文字。 */
function Look({ doc, version, change, i, on, children }: { doc: Doc; version: Version; change: Change; i: number; on: boolean; children: ReactNode }) {
  const first = change.candidates.findIndex((t) => t.trim())
  const figure = useFigure(doc, version, change, i < 0 ? (change.chosen < 0 ? first : change.chosen) : i, on)
  if (!on || figure?.text?.pair.kept) return children
  if (figure) return i < 0 ? <Fitted file={figure.old} regions={figure.before} marks={figure.gone} tone="del" /> : <Fitted file={figure.fresh} regions={figure.after} marks={figure.added} tone="add" />
  // 正在排的先占住位置
  return figure === undefined || version.building || partway(version) || (i >= 0 && waiting(version, change, i)) ? <div className="drawing"><Spinner /></div> : children
}

const Check = () => <span className="check"><Icon name="checkmark" size={0.6} /></span>
