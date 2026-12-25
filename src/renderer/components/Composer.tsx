import { useEffect, useRef, useState } from 'react'
import { tr } from '../../shared/i18n'
import { groupName, openGroups } from '../../shared/notes'
import { quoted, textRects } from '../../shared/sticky'
import { words } from '../../shared/text'
import type { Annotation, Doc, NewAnnotation, Rect, Version } from '../../shared/types'
import { Icon } from '../icon'
import { holding, locateChange, touching } from '../locate'
import { type PdfFile, type Region, cropPng, openPdf, rectsToRegions, regionsToRects } from '../pdf'
import { type Draft, type Side, attempt, basis, changed, comparable, comparisonOf, get, laidOut, removeNote, revealNote, set, startGroup, versionOf } from '../state'
import { followed, sight, stickAt } from '../sticky'
import { Look } from './Tools'
import { GrowText, IconButton, Stepper } from './controls'
import { panes } from './panes'

type Placed = Pick<Annotation, 'rects' | 'parentRects' | 'changeIds' | 'pdf' | 'pageSize'> & Pick<NewAnnotation, 'imageData'>

/** 一条批注在页面上的位置，同时换算出它在另一份排版中的位置。 */
async function placing(doc: Doc, v: Version, draft: Pick<Draft, 'side' | 'kind' | 'quote' | 'spot' | 'rects'>, file: PdfFile): Promise<Placed> {
  const page = draft.rects[0].page
  let { rects } = draft
  let parentRects: Rect[] | undefined
  let pdf = file.sha
  const { ids, inside } = touching(textRects(draft), panes.handles[draft.side]?.regions ?? new Map())
  if (comparable(doc, v)) {
    // 旧稿与“修改后”用同一版面，预览是新的排版；两边的位置都记下
    const clean = draft.side === 'new' && (get().preview || laidOut(doc, v))
    const base = basis(doc, clean ? versionOf(doc, v.parentId)! : v)
    // 那份打不开时，批注照样留下，只记所在的这一侧
    const target = base.pdf ? await openPdf(doc.id, base.pdf).catch(() => null) : null
    let found: Rect[] = []
    if (target && draft.kind === 'note') found = followed(await target.index, draft)
    else if (target) {
      // 选中的句子已经改写时，对应到改写的那处；其余按文字查找
      const changed = async () => {
        const hits = v.changes.filter((c) => ids.includes(c.id))
        return (await Promise.all(hits.map((c) => locateChange(doc, v, c, target, clean ? 'old' : 'new', !clean && base.version !== v)))).flat()
      }
      let at: Region[] = inside ? await changed().catch(() => []) : []
      if (!at.length) at = (await target.index).same(words(draft.quote).map((w) => w.t), await file.index, rectsToRegions(draft.rects), 0.7) ?? (await changed().catch(() => []))
      found = regionsToRects(at)
    }
    if (clean) parentRects = found.length ? found : undefined
    else {
      parentRects = rects
      rects = found
      pdf = target?.sha ?? pdf
    }
  }
  const imageData = draft.kind === 'area' ? await cropPng(file, draft.rects[0]) : draft.kind === 'note' ? await sight(file, draft).catch(() => undefined) : undefined
  // 合起来看一组时，另一侧不是这一版的上级，只记它自己的位置
  if (get().compare?.whole) {
    const own = holding(versionOf(get().saved, v.id)?.changes ?? [], draft.quote)
    return { rects, changeIds: own.length ? own : undefined, pdf, pageSize: file.sizes[page - 1], imageData }
  }
  return { rects, parentRects, changeIds: ids.length ? ids : undefined, pdf, pageSize: file.sizes[page - 1], imageData }
}

/** 保存当前批注，返回它的 id。 */
export async function saveDraft(draft: Draft, file: PdfFile): Promise<string | undefined> {
  const { doc, draws } = get()
  const v = versionOf(doc)
  if (!doc || !v) return
  set({ draft: null })
  const groups = draft.groups.join() === (draft.id ? draft.was.join() : '') ? undefined : draft.groups
  if (draft.id) {
    await attempt(window.api.updateAnnotation(doc.id, v.id, draft.id, { comment: draft.comment.trim(), draws, pen: draft.kind === 'text' ? draft.pen : undefined, ink: draft.ink, submitted: false }, groups))
    return draft.id
  }
  const id = await attempt(
    placing(doc, v, draft, file).then((at) =>
      window.api.addAnnotation(doc.id, v.id, {
        kind: draft.kind,
        pen: draft.kind === 'text' ? draft.pen : undefined,
        ink: draft.ink,
        quote: draft.quote,
        spot: draft.spot,
        comment: draft.comment.trim(),
        draws,
        ...at
      }, groups)
    )
  )
  // 没有存下，写好的还在
  if (!id) return void set({ draft })
  set({ tab: 'notes' })
  return id
}

/** 把便签挪到页面上的另一点。 */
export async function moveNote(a: Annotation, side: Side, file: PdfFile, to: { page: number; x: number; y: number }) {
  const { doc } = get()
  const v = versionOf(doc)
  if (!doc || !v) return
  const stuck = await stickAt(file, to)
  await attempt(placing(doc, v, { side, kind: 'note', ...stuck }, file).then((at) => window.api.updateAnnotation(doc.id, v.id, a.id, { quote: stuck.quote, spot: stuck.spot, ...at })))
}

/** 撤销或重做一步批注。正在写的先存下，撤销退回的就是它；刚标上、还没写的，撤销就是去掉它。 */
export async function stepNotes(back: boolean) {
  const { doc, draft } = get()
  if (!doc || comparisonOf(get())) return
  if (draft && !changed(draft)) set({ draft: null })
  else await panes.commitDraft?.()
  if (back && draft && !draft.id && !changed(draft)) return
  const step = await attempt(window.api.stepNotes(doc.id, doc.current, back))
  if (!step) return
  set({ tab: 'notes', note: null })
  if (step.note) revealNote(step.note)
}

const MODIFIERS = ['Meta', 'Shift', 'Control', 'Alt', 'CapsLock', 'Fn']

export function Composer({ draft, file }: { draft: Draft; file: PdfFile }) {
  const draws = get().draws
  const groups = openGroups(versionOf(get().doc)!)
  const toggle = (id: string) => {
    const next = draft.groups.includes(id) ? draft.groups.filter((x) => x !== id) : [...draft.groups, id]
    set({ draft: { ...draft, groups: next }, ...(!draft.id && { into: next }) })
  }
  const latest = useRef(draft)
  latest.current = draft
  const save = () => void saveDraft(latest.current, file)
  // 刚打开、还没动过字时，选中的是整条批注：删除键删掉它，撤销也不是撤销打字
  const [whole, setWhole] = useState(true)
  useEffect(() => {
    panes.commitDraft = async () => {
      // 删除线本身就是要求，不写批注也留下；特意选了组的也留下
      if (changed(latest.current)) await saveDraft(latest.current, file)
      else set({ draft: null })
    }
    return () => void (panes.commitDraft = undefined)
  }, [file])
  return (
    <section
      className={`composer glass ${whole ? 'whole' : ''} ${draft.id ? 'saved' : ''}`}
      aria-label={tr('Comment', '批注', '註解')}
      onPointerDownCapture={(e) => (e.target as HTMLElement).matches('textarea') && setWhole(false)}
      onKeyDownCapture={(e) => {
        if (!whole || MODIFIERS.includes(e.key) || (e.metaKey && e.key.toLowerCase() === 'z')) return
        if ((e.key !== 'Backspace' && e.key !== 'Delete') || e.metaKey || e.altKey || e.ctrlKey || e.nativeEvent.isComposing) return setWhole(false)
        e.preventDefault()
        e.stopPropagation()
        if (e.repeat) return
        if (draft.id) removeNote(draft.id)
        else set({ draft: null })
      }}
    >
      <GrowText
        autoFocus
        mention
        value={draft.comment}
        placeholder={tr('Comment', '批注', '註解')}
        onChange={(comment) => {
          setWhole(false)
          set({ draft: { ...draft, comment } })
        }}
        onEnter={save}
        onEscape={() => set({ draft: null })}
        onCopyEmpty={() => quoted(draft)}
      />
      <Look pen={draft.kind === 'text' ? draft.pen : undefined} ink={draft.ink} onChange={(look) => set({ draft: { ...latest.current, ...look } })} />
      {groups.length > 0 && (
        <div className="joins" role="group" aria-label={tr('Groups', '分组', '群組')} onMouseDown={(e) => e.preventDefault()}>
          {groups.map((g) => (
            <button key={g.id} className="pill" aria-pressed={draft.groups.includes(g.id)} title={g.comment || undefined} onClick={() => toggle(g.id)}>{groupName(g)}</button>
          ))}
          <IconButton icon="plus" label={tr('New Group', '新建分组', '新增群組')} size={0.6} onClick={() => void saveDraft(latest.current, file).then((id) => id && startGroup([id]))} />
        </div>
      )}
      <footer>
        <Stepper value={draws} onChange={(n) => set({ draws: n, draft: { ...draft } })} />
        <span className="space" />
        {draft.id && <IconButton icon="trash" label={tr('Delete', '删除', '刪除')} size={0.78} onClick={() => removeNote(draft.id!)} />}
        <button className="send" aria-label={tr('Save', '保存', '儲存')} onClick={save}>
          <Icon name="arrow.up" size={0.8} />
        </button>
      </footer>
    </section>
  )
}
