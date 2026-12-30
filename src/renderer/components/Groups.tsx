import { useEffect, useRef } from 'react'
import { tr } from '../../shared/i18n'
import { INKS, PENS, groupName, spans } from '../../shared/notes'
import { commands } from '../../shared/shortcuts'
import type { Annotation, Doc, Group, Version } from '../../shared/types'
import { Icon } from '../icon'
import { leaving, lively } from '../motion'
import { type GroupDraft, type Tool, attempt, get, openGroup, saveGroup, set, toggleGrouped } from '../state'
import { Cited } from './Cited'
import { ICON, inkName } from './Tools'
import { Who } from './Who'
import { GrowText, IconButton, whole } from './controls'

const toolOf = (a: Annotation): Tool => (a.kind === 'text' ? (a.pen ?? 'highlight') : a.kind)

/** 按钮里数目后面的词，地方不够时省去。 */
export const Unit = ({ n }: { n: number }) => (n ? <span className="unit">{tr(n === 1 ? ' Comment' : ' Comments', '', '')}</span> : null)

/** 一组里各条的序号，与共同的批注。 */
export function GroupBody({ group, list, numbers, onOpen }: { group: Group; list: Annotation[]; numbers: Map<string, number>; onOpen?: () => void }) {
  const notes = list.filter((a) => group.notes.includes(a.id)).sort((a, b) => numbers.get(a.id)! - numbers.get(b.id)!)
  return (
    <button className="row cohort" disabled={!onOpen} onClick={onOpen}>
      <span className="head">
        <strong {...whole(groupName(group))}><Who ids={[group.author]} />{groupName(group)}</strong>
        <span className="members">{spans(notes.map((a) => numbers.get(a.id)!))}</span>
      </span>
      {group.comment && <span className="wish" {...whole(group.comment, true)}><Cited text={group.comment} /></span>}
    </button>
  )
}

/** 待提交的各组，点开可以改。 */
export function Groups({ doc, v, groups, numbers }: { doc: Doc; v: Version; groups: Group[]; numbers: Map<string, number> }) {
  if (!groups.length) return null
  return (
    <ul ref={lively} className="groups unroll" aria-label={tr('Groups', '分组', '群組')}>
      {groups.map((g) => (
        <li key={g.id} ref={leaving}>
          <GroupBody group={g} list={v.annotations} numbers={numbers} onOpen={() => openGroup({ ...g, version: v.id, from: g })} />
          <IconButton className="remove" icon="xmark" label={tr('Ungroup', '取消分组', '取消群組')} size={0.56} onClick={() => void attempt(window.api.removeGroup(doc.id, v.id, g.id))} />
        </li>
      ))}
    </ul>
  )
}

/** 挑选批注：在列表或页面上逐条点，或按颜色、标法一次选中。 */
export function Grouping({ group, pending }: { group: GroupDraft; pending: Annotation[] }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = get()
      if (e.key === 'Escape' && !e.isComposing && !s.open && !s.sheet && !s.chatOpen && !s.draft) set({ group: null })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // 在页面上点选之后接着写，光标回到刚才的一栏
  const field = useRef<HTMLElement | null>(null)
  useEffect(() => field.current?.focus({ preventScroll: true }), [group.notes])
  const all = commands()
  const n = pending.filter((a) => group.notes.includes(a.id)).length
  const colors = INKS.map((ink) => ({ key: ink, label: inkName(ink), look: <i />, notes: pending.filter((a) => (a.ink ?? 'yellow') === ink) }))
  const marks = ([...PENS, 'area', 'note'] as Tool[]).map((t) => ({ key: t, label: all[t].label, look: <Icon name={ICON[t]} size={0.72} />, notes: pending.filter((a) => toolOf(a) === t) }))
  return (
    <div className="face" onFocus={(e) => (e.target as HTMLElement).matches('input, textarea') && (field.current = e.target as HTMLElement)}>
      {pending.length > 0 && (
        <div className="kinds" role="group" aria-label={tr('Select by color or mark', '按颜色或标法选择', '依顏色或標示方式選擇')} onMouseDown={(e) => e.preventDefault()}>
          {[colors, marks].map((list, i) => (
            <div key={i} className={i ? '' : 'inks'}>
              {list.filter((k) => k.notes.length).map((k) => (
                <button key={k.key} data-ink={i ? undefined : k.key} aria-pressed={k.notes.every((a) => group.notes.includes(a.id))} aria-label={k.label} title={k.label} onClick={() => toggleGrouped(k.notes.map((a) => a.id))}>
                  {k.look}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      <input
        value={group.name}
        maxLength={60}
        placeholder={tr('Name', '名称', '名稱')}
        aria-label={tr('Name', '名称', '名稱')}
        onChange={(e) => set({ group: { ...get().group!, name: e.target.value } })}
        onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void saveGroup()}
      />
      <GrowText autoFocus mention value={group.comment} placeholder={tr('Comment for the group', '这一组的批注', '這個群組的註解')} onChange={(comment) => set({ group: { ...get().group!, comment } })} onEnter={() => void saveGroup()} />
      <div className="actions">
        <button className="pill" onClick={() => set({ group: null })}>{tr('Cancel', '取消', '取消')}</button>
        <button className="primary" disabled={!group.name.trim() && !group.comment.trim()} onClick={() => void saveGroup()}>
          {n ? tr(`Group ${n}`, `${n} 条归为一组`, `將 ${n} 則組成群組`) : group.id ? tr('Save', '保存', '儲存') : tr('New Group', '新建分组', '新增群組')}
          <Unit n={n} />
        </button>
      </div>
    </div>
  )
}
