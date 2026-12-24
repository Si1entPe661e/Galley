import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { beside, many, series, shown, tr } from '../../shared/i18n'
import { askedOf, inOrder, openGroups } from '../../shared/notes'
import { quoted } from '../../shared/sticky'
import { words } from '../../shared/text'
import type { Annotation, Change, Doc, Progress, Version } from '../../shared/types'
import { LAYOUT, attempt, comparable, comparisonOf, get, goRound, goVersion, groupingOf, groupsOf, nameOf, namesOf, numbersOf, openChat, partway, pendingOf, removeNote, revealChange, revealNote, roundName, scopeOf, set, startGroup, submit, toggleGrouped, tintOf, useApp, versionOf } from '../state'
import { Icon } from '../icon'
import { defines, partsOf } from '../../shared/looks'
import { Grip } from './Grip'
import { GroupBody, Grouping, Groups, Unit } from './Groups'
import { Legend, LineKey } from './LineKey'
import { TexText } from './TexText'
import { GrowText, IconButton, Segmented, Spinner } from './controls'
import { leave } from './panes'

export function Inspector() {
  const { doc, tab, overall, comparing } = useApp(useShallow((s) => ({ doc: s.doc!, tab: s.tab, overall: s.overall, comparing: !!comparisonOf(s) })))
  const v = versionOf(doc)!
  const compare = comparable(doc, v)
  const pending = pendingOf(v)
  const grouping = useApp(groupingOf)
  const numbers = numbersOf(doc, v)
  const names = groupsOf(doc, v)
  const busy = v.status === 'writing' || v.status === 'compiling'
  const progress = useApp((s) => s.progress.find((p) => p.doc === doc.id && p.version === v.id))
  const drafts = busy ? progress?.drafts : undefined
  const clashes = v.status === 'conflict' ? v.changes.filter((c) => c.conflict).length : 0
  // 针对全文的，改好一处就列出一处
  const growing = partway(v) && !v.request.length
  const view = comparing || clashes || growing ? 'changes' : !compare ? 'notes' : v.status !== 'ready' ? 'request' : tab
  return (
    <aside className="inspector glass">
      <div className="bar">
        {compare && v.status === 'ready' && !comparing ? (
          <Segmented
            label={tr('List', '列表')}
            value={tab}
            options={[
              { value: 'changes', label: tr('Changes', '修改') },
              { value: 'notes', label: `${tr('Comments', '批注')}${pending.length ? ` ${pending.length}` : ''}` }
            ]}
            onChange={(t) => set({ tab: t, note: null })}
          />
        ) : (
          <h2>{comparing ? tr('Differences', '差异') : clashes ? tr('Merge', '合并') : v.merged && view === 'request' ? tr('Merge instructions', '合并要求') : growing ? tr('Changes', '修改') : tr('Comments', '批注')}</h2>
        )}
        <span className="space" />
        <IconButton icon="sidebar.right" label={tr('Hide Inspector', '隐藏检查器')} onClick={() => set({ inspector: false })} />
      </div>
      {comparing && <Legend />}
      {view === 'changes' && v.status === 'ready' && !comparing && <Scope />}
      <div className="scroll">
        {view === 'changes' && <Changes doc={doc} v={v} />}
        {growing && drafts && <ul className="rows">{latest(drafts, v).map(([k, t]) => <li key={k} className="draft"><q>{excerpt(t)}</q></li>)}</ul>}
        {view === 'notes' && <Notes doc={doc} v={v} list={v.annotations} />}
        {view === 'request' && <ul className="rows">{v.request.map((a, i) => <NoteRow key={a.id} a={a} n={i + 1} groups={names.get(a.id)} waiting={busy && drafts?.[a.id] === undefined} draft={drafts?.[a.id]} raw={!doc.main} />)}{v.asked?.map((g) => <li key={g.id}><GroupBody group={g} list={v.request} numbers={numbers} /></li>)}{(v.merged || !v.request.length) && v.overall && <li className="ask">{v.overall}</li>}{(v.merged || !v.request.length) && drafts && Object.entries(drafts).map(([k, t]) => t.trim() && <li key={k} className="draft"><Draft text={t} raw={!doc.main} /></li>)}</ul>}
      </div>
      {busy && (
        <div className="dock run">
          <Spinner size={16} />
          <span>{(progress ? progress.step === 'compiling' : v.status !== 'writing') ? tr('Compiling', '编译中') : v.merged ? tr('Merging', '合并中') : tr('Editing', '修改中')}</span>
          <span className="space" />
          {progress && <Clock since={progress.since} />}
          <IconButton icon="stop.fill" label={tr('Stop', '停止')} size={0.7} onClick={() => stop(doc, v)} />
          {progress && progress.step !== 'compiling' && <p>{doing(progress)}</p>}
        </div>
      )}
      {clashes > 0 && (
        <div className="dock run">
          <span>{tr(many(clashes, 'conflict'), `${clashes} 处冲突`)}</span>
          <span className="space" />
          <button className="pill main" onClick={() => void openChat()}>{tr('Resolve', '解决')}</button>
        </div>
      )}
      {v.status === 'failed' && (
        <div className="dock failed">
          <p>{v.error && shown(v.error)}</p>
          <button className="primary" onClick={() => void attempt(window.api.retry(doc.id, v.id))}>{tr('Try Again', '重试')}</button>
        </div>
      )}
      {view === 'notes' && grouping && <Grouping group={grouping} pending={pending} />}
      {view === 'notes' && !grouping && (
        <div className="dock">
          <Groups doc={doc} v={v} groups={openGroups(v)} numbers={numbers} />
          <GrowText mention value={overall} placeholder={tr('Overall instructions', '整体要求')} onChange={(s) => set({ overall: s })} />
          <div className="actions">
            <button className="pill" onClick={() => startGroup()}>{tr('Group', '分组')}</button>
            <button className="primary" disabled={!pending.length && !overall.trim()} onClick={() => void submit()}>
              {pending.length ? tr(`Submit ${pending.length}`, `提交 ${pending.length} 条`) : tr('Submit', '提交')}
              <Unit n={pending.length} />
            </button>
          </div>
        </div>
      )}
      <Grip edge="left" label={tr('Inspector width', '检查器宽度')} size={() => get().settings?.layout?.inspector ?? LAYOUT.inspector} range={() => [252, Math.min(640, innerWidth * 0.4)]} onSize={(inspector) => ({ inspector })} />
    </aside>
  )
}

/** 归成一组的，在这一版自己的修改和整组的修改之间切换；名字和版本列表里的一样。 */
function Scope() {
  const { saved, whole } = useApp(useShallow((s) => ({ saved: s.saved!, whole: s.compare?.whole ?? null })))
  const key = whole ?? scopeOf(saved)
  if (!key) return null
  const [one, all] = [nameOf(saved, saved.current), roundName(saved, key)]
  return (
    <div className="scope">
      <Segmented
        label={tr('Changes from', '看哪些修改')}
        value={whole ? 'all' : 'one'}
        options={[
          { value: 'one', label: <span>{one}</span>, name: one },
          { value: 'all', label: <span>{all}</span>, name: all }
        ]}
        onChange={(to) => leave(() => void (to === 'all' ? goRound(key) : goVersion(saved.current)))}
      />
    </div>
  )
}

/** 停止后批注回到待提交，整体要求也放回输入框。 */
function stop(doc: Doc, v: Version) {
  if (!v.merged && v.overall && !get().overall) set({ overall: v.overall })
  void attempt(window.api.stop(doc.id, v.id))
}

/** Codex 此刻在做什么。 */
function doing({ step, thought, done, total }: Progress) {
  if (step === 'reading') return tr('Reading the source', '正在读取源码')
  if (step === 'sending') return tr('Sending to Codex', '正在发给 Codex')
  if (step === 'retrying') return tr('Reconnecting to Codex', '正在重新连接 Codex')
  if (step === 'thinking') return thought || tr('Codex is thinking', 'Codex 正在思考')
  if (done && !total) return tr(`Codex has written ${many(done, 'change')}`, `Codex 已写 ${done} 处`)
  return done ? tr(`Codex is writing ${done} of ${total}`, `Codex 正在写 ${done}/${total}`) : tr('Codex is writing', 'Codex 正在写')
}

function Clock({ since }: { since: number }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const s = Math.max(0, Math.floor((now - since) / 1000))
  return <time>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</time>
}

/** 每一路正在写的那一处，已经列出的不算。 */
const latest = (drafts: Record<string, string>, v: Version) =>
  [...new Map(Object.entries(drafts).map(([k, t]) => [k.split('#')[0], [k, t] as [string, string]])).values()].filter(([, t]) => t.trim() && !v.changes.some((c) => c.candidates.some((x) => x.includes(t.trim()))))

const Draft = ({ text, raw }: { text: string; raw: boolean }) => <TexText parts={[{ kind: 'same', text }]} raw={raw} />

function Notes({ doc, v, list }: { doc: Doc; v: Version; list: Annotation[] }) {
  const grouping = useApp(groupingOf)
  const selected = useApp((s) => (s.draft ? s.draft.id : s.note))
  const names = groupsOf(doc, v)
  return (
    <ul className="rows">
      {inOrder(list).map((a, i) => (
        <NoteRow
          key={a.id}
          a={a}
          n={i + 1}
          groups={names.get(a.id)}
          selected={!grouping && selected === a.id}
          picked={grouping && !a.submitted ? grouping.notes.includes(a.id) : undefined}
          onOpen={() => (!grouping ? leave(() => revealNote(a.id)) : !a.submitted && toggleGrouped([a.id]))}
          onRemove={grouping ? undefined : () => removeNote(a.id)}
        />
      ))}
    </ul>
  )
}

function NoteRow({ a, n, groups, selected, picked, waiting, draft, raw, onOpen, onRemove }: { a: Annotation; n: number; groups?: string[]; selected?: boolean; picked?: boolean; waiting?: boolean; draft?: string; raw?: boolean; onOpen?: () => void; onRemove?: () => void }) {
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => void (selected && row.current!.scrollIntoView({ block: 'nearest' })), [selected])
  return (
    <li ref={row} className={waiting ? 'shimmer' : a.submitted && onOpen ? 'done' : ''}>
      <button className={`row ${picked ? 'on' : ''} ${selected ? 'open' : ''}`} disabled={!onOpen} aria-current={selected || undefined} aria-pressed={picked} onMouseDown={(e) => picked !== undefined && e.preventDefault()} onClick={onOpen}>
        <span className="number">{n}</span>
        <i className={`mark ${a.kind === 'note' ? 'stuck' : ''}`} data-ink={a.ink ?? 'yellow'} />
        <span className="body">
          {a.comment && <strong>{a.comment}</strong>}
          {a.quote && <q className={a.pen}>{quoted(a)}</q>}
          {groups && <span className="tags">{groups.map((g, i) => <span key={i} className="tag">{g}</span>)}</span>}
          {draft?.trim() && <Draft text={draft} raw={!!raw} />}
        </span>
        {picked !== undefined ? <span className="tick"><Icon name="checkmark" size={0.56} /></span> : a.draws > 1 && <span className="count">{a.draws}</span>}
      </button>
      {onRemove && <IconButton className="remove" icon="xmark" label={tr('Delete', '删除')} size={0.56} onClick={onRemove} />}
    </li>
  )
}

function Changes({ doc, v }: { doc: Doc; v: Version }) {
  const { open, hover, several } = useApp(useShallow((s) => ({ open: s.open, hover: s.hover, several: (s.compare?.ids.length ?? 0) > 2 })))
  const title = (c: Change) => {
    const names = v.merged || several ? namesOf(doc, v, c)?.candidates.filter((n) => n !== null) : []
    return beside(askedOf(v, c.annotationIds)) || c.note || series(names ?? [])
  }
  return (
    <ul className="rows">
      {v.overall && v.changes.some((c) => !title(c)) && <li className="ask">{v.overall}</li>}
      {v.changes.map((c) => (
        <li key={c.id}>
          <button
            className={`row ${open?.change === c.id ? 'open' : ''} ${hover === c.id ? 'hover' : ''}`}
            style={{ '--tint': tintOf(c) } as any}
            onClick={() => revealChange(c.id)}
            onMouseEnter={() => set({ hover: c.id })}
            onMouseLeave={() => set({ hover: null })}
          >
            {c.by ? <span className="keys">{c.by.map((id) => <LineKey key={id} id={id} />)}</span> : <i className={`dot ${c.seen ? 'seen' : ''}`} />}
            <span className="body">
              {title(c) ? <><strong>{title(c)}</strong><q>{briefOf(c)[0]}</q></> : <Brief c={c} />}
            </span>
            {c.rolling ? <Spinner size={12} /> : c.candidates.length > 1 && !c.conflict && !c.by ? <span className="count">{c.candidates.length}</span> : null}
          </button>
        </li>
      ))}
      {v.replies.map((r) => {
        const a = v.request.find((x) => x.id === r.annotationId)
        return (
          <li key={r.annotationId}>
            <button className="row reply" onClick={() => a && revealNote(a.id)}>
              <i className="mark" data-ink={a?.ink ?? 'yellow'} />
              <span className="body">
                <strong>{a?.comment}</strong>
                <span>{shown(r.text)}</span>
              </span>
            </button>
          </li>
        )
      })}
      {v.buildError && <li className="problem">{shown(v.buildError)}</li>}
    </ul>
  )
}

/** 没有批注的修改：先写改成什么，再写原来是什么。 */
function Brief({ c }: { c: Change }) {
  const [before, after] = briefOf(c)
  return after ? <><span className="brief">{after}</span>{before && <q>{before}</q>}</> : <q className={defines(c) ? '' : 'strike'}>{before}</q>
}

/** 整篇的版式改了什么。 */
function layoutOf(c: Change): string {
  const names = {
    columns: tr('Columns', '分栏'),
    heads: tr('Headers and footers', '页眉页脚'),
    margins: tr('Margins', '页边距'),
    titles: tr('Headings', '标题样式'),
    spacing: tr('Line spacing', '行距'),
    captions: tr('Captions', '图表标题')
  }
  return series(partsOf(c).map((k) => names[k])) || tr('Layout command', '排版命令')
}

const briefs = new Map<string, [string, string]>()

/** 一处修改前后的摘要；表格一类的只取改动的字。 */
function briefOf(c: Change): [string, string] {
  if (defines(c)) return [layoutOf(c), '']
  const next = c.candidates[c.chosen] ?? c.candidates[0] ?? ''
  const id = `${c.id} ${c.chosen} ${next.length} ${c.original.length}`
  let hit = briefs.get(id)
  if (!hit) {
    hit = [excerpt(c.original), next.trim() && excerpt(next)]
    if (/\\begin\{\w*tab(?:ular|le|u)|\\begin\{\w*tblr/.test(c.original) && next.trim()) {
      const [a, b] = [cells(c.original), cells(next)]
      const only = (x: string[], y: string[]) => [...new Set(x)].filter((s) => !y.includes(s)).slice(0, 12).join(' · ')
      hit = [only(a, b), only(b, a) || tr('Layout', '排版')]
    }
    briefs.set(id, hit)
    if (briefs.size > 2000) briefs.delete(briefs.keys().next().value!)
  }
  return hit
}

/** 表格各格的文字。 */
const cells = (tex: string) => tex.split(/(?<!\\)&|\\\\|\n/).filter((s) => !/=[{\d]/.test(s) && words(s.replace(/\\[a-zA-Z]+/g, '')).length).map(excerpt)

const excerpt = (tex: string) => {
  const s = tex.replace(/(^|[^\\])%.*$/gm, '$1').replace(/\\(?:begin|end)\{[^{}]*\}(?:\[[^\]]*\])?(?:\{[lcrpmbXS@|.\d\s]*\})?/g, ' ').replace(/(^|[^\\])&|\\\\(?:\[[^\]]*\])?/g, '$1 ').replace(/\\[a-zA-Z]*(?:cite|ref|label)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}/g, '').replace(/\{[\w./-]*[_:/][\w:./-]*\}/g, ' ').replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, '').replace(/[{}$~]/g, ' ')
  return words(s).length ? s.replace(/\\([%&#_])/g, '$1').replace(/\s+/g, ' ').trim() : tex
}
