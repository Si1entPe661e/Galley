import { useMemo, useState } from 'react'
import { locale, many, shown, tr } from '../../shared/i18n'
import { type DiffPart, diff } from '../../shared/text'
import type { Answer, Change, Doc, Version } from '../../shared/types'
import { Icon } from '../icon'
import { PLAIN } from '../locate'
import { answerOf, attempt, basis, keepAnswer, namesOf, revealChange, set, sourcesOf, versionOf } from '../state'
import { PrintedText } from './PrintedText'
import { Said, alike, inWords, render } from './TexText'
import { GrowText, Name, whole } from './controls'

interface Way {
  index: number
  name: string
  text: string
  pdfs: (string | null)[]
  parts: DiffPart[]
  raw: boolean
}

/** Codex 合并时拿不准的地方，逐处询问；答复后由它继续合并。 */
export function Conflicts({ doc, v }: { doc: Doc; v: Version }) {
  const list = v.changes.filter((c) => c.conflict)
  // 复制出来的另一份项目里，版本的编号是一样的
  const id = `${doc.id} ${v.id}`
  const [{ picks, note }, setAnswer] = useState((): Answer => {
    const kept = answerOf(id)
    return { picks: Object.fromEntries(list.flatMap((c) => { const pick = kept?.picks[c.id] ?? c.conflict!.pick; return pick === undefined ? [] : [[c.id, pick]] })), note: kept?.note ?? '' }
  })
  const write = (patch: Partial<Answer>) => {
    const now = { picks, note, ...patch }
    setAnswer(now)
    keepAnswer(id, now)
  }
  const ways = useMemo(() => new Map(list.map((c) => [c.id, waysOf(doc, v, c)])), [v.changes, locale()])
  const names = [...new Set([...ways.values()].flat().map((w) => w.name))]
  const ready = list.every((c) => c.id in picks) || !!note.trim()
  const settle = () => {
    if (ready) void attempt(window.api.settleMerge(doc.id, v.id, picks, note).then(() => keepAnswer(id)))
  }
  const all = (name: string) =>
    write({ picks: { ...picks, ...Object.fromEntries(list.flatMap((c) => ways.get(c.id)!.filter((w) => w.name === name).map((w) => [c.id, w.index]))) } })
  return (
    <section className="request conflicts" role="group" aria-label={tr('Merge conflicts', '合并冲突', '合併衝突')}>
      <header>
        <h3>{tr(many(list.length, 'conflict'), `${list.length} 处冲突`, `${list.length} 處衝突`)}</h3>
        {list.length > 1 && (
          <div className="choices">
            {names.map((name) => [name, tr(`Use ${name} for all`, `全选${name}`, `全部採用${name}`)]).map(([name, label]) => <button key={name} className="pill" {...whole(label)} onClick={() => all(name)}>{label}</button>)}
          </div>
        )}
      </header>
      {v.error && <p className="trouble">{shown(v.error)}</p>}
      <ol>
        {list.map((c) => (
          <li key={c.id} onMouseEnter={() => set({ hover: c.id })} onMouseLeave={() => set({ hover: null })}>
            <button className="where" onClick={() => revealChange(c.id)}>{c.conflict!.question || c.note ? <Said text={c.conflict!.question || c.note!} /> : render(excerpt(c.conflict!.base || c.original))}</button>
            <div role="radiogroup" aria-label={c.note || tr('Options', '方案', '方案')}>
              {ways.get(c.id)!.map((w) => (
                <button key={w.index} role="radio" aria-checked={picks[c.id] === w.index} className={`way ${picks[c.id] === w.index ? 'chosen' : ''}`} onClick={() => write({ picks: { ...picks, [c.id]: w.index } })}>
                  <b><Name>{w.name}</Name><span className="check"><Icon name="checkmark" size={0.6} /></span></b>
                  {w.text.trim() ? <PrintedText docId={doc.id} pdfs={w.pdfs} options={[c.original, ...c.candidates]} parts={w.parts} raw={w.raw} /> : <div className="tex removed">{tr('Removed', '删除', '刪除')}</div>}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>
      <div className="answer">
        <GrowText value={note} placeholder={tr('Tell Codex what to do', '告诉 Codex 如何处理', '告訴 Codex 如何處理')} onChange={(note) => write({ note })} onEnter={settle} />
        <button className="primary" disabled={!ready} onClick={settle}>{tr('Continue', '继续合并', '繼續合併')}</button>
      </div>
    </section>
  )
}

function waysOf(doc: Doc, v: Version, c: Change): Way[] {
  const names = namesOf(doc, v, c)!
  const { original, candidates } = sourcesOf(v, c)!
  const base = c.conflict!.base
  const options = [c.original, ...c.candidates]
  const raw = c.file === PLAIN || alike(options)
  const read = raw ? (s: string) => s : inWords
  return options.map((text, i) => ({
    index: i - 1,
    name: i ? (names.candidates[i - 1] ?? String(i)) : names.original,
    text,
    // 先照自己那一版的编号
    pdfs: [...(i ? candidates[i - 1] : original), ...original, ...candidates.flat()].map((id) => basis(doc, versionOf(doc, id)!).pdf),
    raw,
    parts: base ? diff(read(base), read(text)).filter((p) => p.kind !== 'del') : [{ kind: 'same', text: read(text) }]
  }))
}

const excerpt = (s: string) => (s.length > 60 ? `${s.slice(0, 60).trimEnd()}…` : s)
