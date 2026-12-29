import { useEffect, useRef, useState } from 'react'
import { tr } from '../../shared/i18n'
import { legible, targetOf, tongueOf } from '../../shared/language'
import { groupName, openGroups } from '../../shared/notes'
import { quoted, textRects } from '../../shared/sticky'
import { words } from '../../shared/text'
import type { Annotation, Doc, NewAnnotation, Rect, Version } from '../../shared/types'
import { Icon } from '../icon'
import { holding, locateChange, touching } from '../locate'
import { type PdfFile, type Region, cropPng, openPdf, pageOf, rectsToRegions, regionsToRects } from '../pdf'
import { type Draft, type Side, askInto, attempt, basis, changed, comparable, comparisonOf, contentOf, cutting, drafting, drawsOf, get, laidOut, removeNote, revealNote, set, startGroup, useApp, versionOf, writtenIn } from '../state'
import { followed, sight, stickAt } from '../sticky'
import { RTL, tagOf } from '../told'
import { around } from '../translation'
import { Look } from './Tools'
import { GrowText, IconButton, Spinner, Stepper } from './controls'
import { panes } from './panes'
import { sourcePoint } from '../turned'

type Placed = Pick<Annotation, 'rects' | 'parentRects' | 'changeIds' | 'pdf' | 'pageSize' | 'sourcePoint'> & Pick<NewAnnotation, 'imageData'>

// 退出时只等五秒，截图、两边的位置和反查点各自留下已经做好的。
const late = new Promise<undefined>((resolve) => (drafting.hurry = () => setTimeout(() => resolve(undefined), 5000)))
const ready = <T,>(work: Promise<T>) => Promise.race([work, late]).catch(() => undefined)

/** 一条批注在页面上的位置，同时换算出它在另一份排版中的位置。 */
async function placing(doc: Doc, v: Version, draft: Pick<Draft, 'side' | 'kind' | 'quote' | 'spot' | 'rects'>, file: PdfFile): Promise<Placed> {
  const page = draft.rects[0].page
  const image = ready(draft.kind === 'area' ? cropPng(file, draft.rects[0]) : draft.kind === 'note' ? sight(file, draft) : Promise.resolve(undefined))
  const { ids, inside } = touching(textRects(draft), panes.handles[draft.side]?.regions ?? new Map())
  const other = async (clean: boolean) => {
    // 旧稿与“修改后”用同一版面，预览是新的排版；两边的位置都记下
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
    return { found, target }
  }
  const locate = async (sheet: PdfFile, rects: Rect[]) => {
    const at = textRects({ kind: draft.kind, rects })[0] ?? rects[0]
    const point = at && (await ready(pageOf(sheet, at.page).then((page) => sourcePoint(page, at))))
    return { rects, pdf: sheet.sha, pageSize: sheet.sizes[(at?.page ?? page) - 1] ?? file.sizes[page - 1], sourcePoint: point }
  }
  const both = comparable(doc, v)
  const clean = !both || (contentOf(draft.side) === 'new' && (get().preview || laidOut(doc, v)))
  const here = clean && locate(file, draft.rects)
  const match = both ? await ready(other(clean)) : undefined
  const parentRects = clean ? (match?.found.length ? match.found : undefined) : draft.rects
  const location = { ...(await (here || locate(match?.target ?? file, match?.found ?? draft.rects))), imageData: await image }
  // 合起来看一组时，另一侧不是这一版的上级，只记它自己的位置
  if (get().compare?.whole) {
    const own = holding(versionOf(get().saved, v.id)?.changes ?? [], draft.quote)
    return { changeIds: own.length ? own : undefined, ...location }
  }
  return { parentRects, changeIds: ids.length ? ids : undefined, ...location }
}

/** 保存当前批注，返回它的 id。 */
export function saveDraft(draft: Draft, file: PdfFile): Promise<string | undefined> {
  const work = put(draft, file).finally(() => drafting.saving.delete(work))
  drafting.saving.add(work)
  return work
}

async function put(draft: Draft, file: PdfFile): Promise<string | undefined> {
  const { doc } = get()
  const v = versionOf(doc)
  if (!doc || !v) return
  const draws = drawsOf(draft)
  set({ draft: null })
  const { from } = draft
  const comment = draft.comment.trim()
  const pen = draft.kind === 'text' ? draft.pen : undefined
  const id = await attempt(
    from
      ? // 只写改过的几样，其余的可能在别处改了
        window.api.updateAnnotation(doc.id, v.id, from.id, {
          submitted: false,
          ...(comment !== from.comment && { comment }),
          ...(draws !== from.draws && { draws }),
          ...(pen && pen !== (from.pen ?? 'highlight') && { pen }),
          ...(draft.ink !== (from.ink ?? 'yellow') && { ink: draft.ink })
        }, from, { was: draft.was, now: draft.groups })
      : placing(doc, v, draft, file)
          // 找不到另一侧的位置，也照样留下
          .catch((): Placed => ({ rects: draft.rects, pdf: file.sha, pageSize: file.sizes[draft.rects[0].page - 1] }))
          .then((at) => window.api.addAnnotation(doc.id, v.id, { kind: draft.kind, pen, ink: draft.ink, quote: draft.quote, spot: draft.spot, comment, draws, ...at }, draft.groups))
  )
  // 没有存下，写好的还在
  if (!id) get().doc?.id === doc.id && !get().draft && set({ draft, open: null })
  // 存好以后转到批注列表；去看一处修改时，修改的列表还在
  else if (!from && !get().open && get().doc?.id === doc.id && get().doc?.current === v.id) set({ tab: 'notes' })
  return id
}

/** 批注框在哪份 PDF 上；页面已经收起了，也还能存。 */
let sheet: PdfFile | undefined

drafting.commit = async () => {
  const { draft } = get()
  const file = draft && (panes.handles[draft.side]?.file ?? sheet)
  // 删除线本身就是要求，不写批注也留下；特意选了组的也留下
  if (file && changed(draft)) void saveDraft(draft, file)
  else if (file) set({ draft: null })
  // 刚才点了保存、还没有存完的也要等
  const kept = (await Promise.all(drafting.saving)).every(Boolean)
  return kept && !(draft && !file && changed(draft))
}

/** 把便签挪到页面上的另一点。 */
export async function moveNote(a: Annotation, side: Side, file: PdfFile, to: { page: number; x: number; y: number }) {
  const { doc } = get()
  const v = versionOf(doc)
  if (!doc || !v) return
  const stuck = await stickAt(file, to)
  await attempt(placing(doc, v, { side, kind: 'note', ...stuck }, file).then((at) => window.api.updateAnnotation(doc.id, v.id, a.id, { quote: stuck.quote, spot: stuck.spot, ...at }, a)))
}

/** 撤销或重做一步批注。正在写的先存下，撤销退回的就是它；刚标上、还没写的，撤销就是去掉它。 */
export async function stepNotes(back: boolean) {
  const { doc, draft } = get()
  if (!doc || comparisonOf(get())) return
  if (draft && !changed(draft)) set({ draft: null })
  else await drafting.commit()
  if (back && draft && !draft.id && !changed(draft)) return
  const step = await attempt(window.api.stepNotes(doc.id, doc.current, back))
  if (!step) return
  set({ tab: 'notes', note: null })
  if (step.note) revealNote(step.note)
}

const MODIFIERS = ['Meta', 'Shift', 'Control', 'Alt', 'CapsLock', 'Fn']

export function Composer({ draft, file }: { draft: Draft; file: PdfFile }) {
  sheet = file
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
  // 所选文字的译文，点了才译
  const paper = useApp(writtenIn) ?? ''
  const settings = useApp((s) => s.settings!)
  const tongue = tongueOf(draft.quote, paper, settings)
  const into = targetOf(tongue, settings)
  const [meaning, setMeaning] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const quote = useRef(draft.quote)
  quote.current = draft.quote
  useEffect(() => (setMeaning(null), setAsking(false)), [draft.quote])
  const translate = async () => {
    if (meaning) return setMeaning(null)
    const of = draft.quote
    const to = into ?? (await askInto(tongue))
    if (!to || quote.current !== of) return
    setAsking(true)
    const text = await attempt(around(file, rectsToRegions(draft.rects)).then((near) => window.api.translateText(to, of, near)))
    if (quote.current !== of) return
    setAsking(false)
    if (text) setMeaning(text)
  }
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
      {meaning && into && <p className="meaning" role="status" lang={tagOf(into)} dir={RTL.test(into) ? 'rtl' : undefined}>{meaning}</p>}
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
        <Stepper value={drawsOf(draft)} max={cutting(draft) ? 1 : undefined} onChange={(n) => set({ draws: n, draft: { ...draft } })} />
        <span className="space" />
        {draft.kind === 'text' && legible(draft.quote) && (
          <button className="icon-button translate" aria-label={tr('Translate', '翻译', '翻譯')} title={tr('Translate', '翻译', '翻譯')} aria-pressed={!!meaning} disabled={asking} onMouseDown={(e) => e.preventDefault()} onClick={() => void translate()}>
            {asking ? <Spinner size={13} /> : <Icon name="translate" size={0.66} />}
          </button>
        )}
        {draft.id && <IconButton icon="trash" label={tr('Delete', '删除', '刪除')} size={0.72} onClick={() => removeNote(draft.id!)} />}
        <button className="send" aria-label={tr('Save', '保存', '儲存')} onClick={save}>
          <Icon name="arrow.up" size={0.7} />
        </button>
      </footer>
    </section>
  )
}
