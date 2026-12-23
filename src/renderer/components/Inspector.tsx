import { useShallow } from 'zustand/react/shallow'
import { beside, many, series, shown, tr } from '../../shared/i18n'
import { askedOf, inOrder, openGroups } from '../../shared/notes'
import { words } from '../../shared/text'
import type { Annotation, Change, Doc, Version } from '../../shared/types'
import { LAYOUT, attempt, comparable, get, groupingOf, groupsOf, namesOf, numbersOf, openChat, pendingOf, revealChange, revealNote, set, startGroup, submit, toggleGrouped, tintOf, useApp, versionOf } from '../state'
import { Icon } from '../icon'
import { Grip } from './Grip'
import { GroupBody, Grouping, Groups, Unit } from './Groups'
import { Legend, LineKey } from './LineKey'
import { GrowText, IconButton, Segmented, Spinner } from './controls'

export function Inspector() {
  const { doc, tab, overall, comparing } = useApp(useShallow((s) => ({ doc: s.doc!, tab: s.tab, overall: s.overall, comparing: !!s.compare })))
  const v = versionOf(doc)!
  const compare = comparable(doc, v)
  const pending = pendingOf(v)
  const grouping = useApp(groupingOf)
  const numbers = numbersOf(doc, v)
  const names = groupsOf(doc, v)
  const busy = v.status === 'writing' || v.status === 'compiling'
  const clashes = v.status === 'conflict' ? v.changes.filter((c) => c.conflict).length : 0
  const view = comparing || clashes ? 'changes' : !compare ? 'notes' : v.status !== 'ready' ? 'request' : tab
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
            onChange={(t) => set({ tab: t })}
          />
        ) : (
          <h2>{comparing ? tr('Differences', '差异') : clashes ? tr('Merge', '合并') : v.merged && view === 'request' ? tr('Merge instructions', '合并要求') : tr('Comments', '批注')}</h2>
        )}
        <span className="space" />
        <IconButton icon="sidebar.right" label={tr('Hide Inspector', '隐藏检查器')} onClick={() => set({ inspector: false })} />
      </div>
      {comparing && <Legend />}
      <div className="scroll">
        {view === 'changes' && <Changes doc={doc} v={v} />}
        {view === 'notes' && <Notes doc={doc} v={v} list={v.annotations} />}
        {view === 'request' && <ul className={`rows ${busy ? 'shimmer' : ''}`}>{v.request.map((a, i) => <NoteRow key={a.id} a={a} n={i + 1} groups={names.get(a.id)} />)}{v.asked?.map((g) => <li key={g.id}><GroupBody group={g} list={v.request} numbers={numbers} /></li>)}{v.merged && v.overall && <li className="ask">{v.overall}</li>}</ul>}
      </div>
      {busy && (
        <div className="dock run">
          <Spinner size={16} />
          <span>{v.status !== 'writing' ? tr('Compiling', '编译中') : v.merged ? tr('Merging', '合并中') : tr('Editing', '修改中')}</span>
          <span className="space" />
          <IconButton icon="stop.fill" label={tr('Stop', '停止')} size={0.7} onClick={() => void attempt(window.api.stop(doc.id, v.id))} />
        </div>
      )}
      {clashes > 0 && (
        <div className="dock run">
          <span>{tr(many(clashes, 'conflict'), `${clashes} 处冲突`)}</span>
          <span className="space" />
          <button className="pill tinted" onClick={() => void openChat()}>{tr('Resolve', '解决')}</button>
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
            <button className="primary" disabled={!pending.length} onClick={() => void submit()}>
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

function Notes({ doc, v, list }: { doc: Doc; v: Version; list: Annotation[] }) {
  const grouping = useApp(groupingOf)
  const names = groupsOf(doc, v)
  return (
    <ul className="rows">
      {inOrder(list).map((a, i) => (
        <NoteRow
          key={a.id}
          a={a}
          n={i + 1}
          groups={names.get(a.id)}
          picked={grouping && !a.submitted ? grouping.notes.includes(a.id) : undefined}
          onOpen={() => (!grouping ? revealNote(a.id) : !a.submitted && toggleGrouped([a.id]))}
          onRemove={grouping ? undefined : () => void attempt(window.api.removeAnnotation(doc.id, v.id, a.id))}
        />
      ))}
    </ul>
  )
}

function NoteRow({ a, n, groups, picked, onOpen, onRemove }: { a: Annotation; n: number; groups?: string[]; picked?: boolean; onOpen?: () => void; onRemove?: () => void }) {
  return (
    <li className={a.submitted && onOpen ? 'done' : ''}>
      <button className={`row ${picked ? 'on' : ''}`} disabled={!onOpen} aria-pressed={picked} onMouseDown={(e) => picked !== undefined && e.preventDefault()} onClick={onOpen}>
        <span className="number">{n}</span>
        <i className="mark" data-ink={a.ink ?? 'yellow'} />
        <span className="body">
          {a.comment && <strong>{a.comment}</strong>}
          <q className={a.pen}>{a.quote}</q>
          {groups && <span className="tags">{groups.map((g, i) => <span key={i} className="tag">{g}</span>)}</span>}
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
    return beside(askedOf(v, c.annotationIds)) || c.note || series(names ?? []) || v.overall
  }
  return (
    <ul className="rows">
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
              {title(c) && <strong>{title(c)}</strong>}
              <q>{excerpt(c.original)}</q>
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

const excerpt = (tex: string) => {
  const s = tex.replace(/(^|[^\\])%.*$/gm, '$1').replace(/\\[a-zA-Z]*(?:cite|ref|label)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}/g, '').replace(/\\[a-zA-Z]+\*?/g, '').replace(/[{}$~]/g, ' ')
  return words(s).length ? s.replace(/\s+/g, ' ').trim() : tex
}
