import { useEffect, useRef } from 'react'
import { tr } from '../../shared/i18n'
import { words } from '../../shared/text'
import type { Rect } from '../../shared/types'
import { Icon } from '../icon'
import { locateChange, touching } from '../locate'
import { type PdfFile, type Region, cropPng, openPdf, regionsToRects } from '../pdf'
import { type Draft, attempt, basis, comparable, get, set, versionOf } from '../state'
import { GrowText, IconButton, Stepper } from './controls'
import { panes } from './panes'

/** 保存当前批注，同时换算出它在另一份排版中的位置。 */
export async function saveDraft(draft: Draft, file: PdfFile) {
  const { doc, draws } = get()
  const v = versionOf(doc)
  if (!doc || !v) return
  set({ draft: null })
  if (draft.id) {
    await attempt(window.api.updateAnnotation(doc.id, v.id, draft.id, { comment: draft.comment.trim(), draws, pen: draft.pen, ink: draft.ink, submitted: false }))
    return
  }
  const page = draft.rects[0].page
  let { rects } = draft
  let parentRects: Rect[] | undefined
  let pdf = file.sha
  const { ids, inside } = touching(rects, panes.handles[draft.side]?.regions ?? new Map())
  if (comparable(doc, v)) {
    // 旧稿与“修改后”用同一版面，预览是新的排版；两边的位置都记下
    const clean = draft.side === 'new' && get().preview
    const base = basis(doc, clean ? versionOf(doc, v.parentId)! : v)
    const target = base.pdf ? await openPdf(doc.id, base.pdf) : null
    let found: Region[] = []
    if (target) {
      // 选中的句子已经改写时，对应到改写的那处；其余按文字查找
      const changed = async () => {
        const hits = v.changes.filter((c) => ids.includes(c.id))
        return (await Promise.all(hits.map((c) => locateChange(doc, v, c, target, clean ? 'old' : 'new', !clean && base.version !== v)))).flat()
      }
      found = inside ? await changed() : []
      if (!found.length) found = (await target.index).find(words(draft.quote).map((w) => w.t), page, 0.7) ?? (await changed())
    }
    if (clean) parentRects = found.length ? regionsToRects(found) : undefined
    else {
      parentRects = rects
      rects = regionsToRects(found)
      pdf = target?.sha ?? pdf
    }
  }
  await attempt(
    window.api.addAnnotation(doc.id, v.id, {
      kind: draft.kind,
      pen: draft.kind === 'text' ? draft.pen : undefined,
      ink: draft.ink,
      quote: draft.quote,
      rects,
      parentRects,
      changeIds: ids.length ? ids : undefined,
      pdf,
      pageSize: file.sizes[page - 1],
      comment: draft.comment.trim(),
      draws,
      imageData: draft.kind === 'area' ? await cropPng(file, draft.rects[0]) : undefined
    })
  )
  set({ tab: 'notes' })
}

export function Composer({ draft, file }: { draft: Draft; file: PdfFile }) {
  const draws = get().draws
  const latest = useRef(draft)
  latest.current = draft
  const save = () => void saveDraft(latest.current, file)
  useEffect(() => {
    panes.commitDraft = async () => {
      const d = latest.current
      const { doc, draws } = get()
      const old = d.id ? versionOf(doc)?.annotations.find((a) => a.id === d.id) : undefined
      // 删除线本身就是要求，不写批注也留下
      const same = old ? old.comment === d.comment.trim() && old.draws === draws && (old.pen ?? 'highlight') === d.pen && (old.ink ?? 'yellow') === d.ink : !d.comment.trim() && d.pen !== 'strike'
      if (same) set({ draft: null })
      else await saveDraft(d, file)
    }
    return () => void (panes.commitDraft = undefined)
  }, [file])
  return (
    <section className="composer glass" aria-label={tr('Comment', '批注')}>
      <GrowText
        autoFocus
        mention
        value={draft.comment}
        placeholder={tr('Comment', '批注')}
        onChange={(comment) => set({ draft: { ...draft, comment } })}
        onEnter={save}
        onEscape={() => set({ draft: null })}
        onCopyEmpty={() => draft.quote}
      />
      <footer>
        <Stepper value={draws} onChange={(n) => set({ draws: n, draft: { ...draft } })} />
        <span className="space" />
        {draft.id && (
          <IconButton
            icon="trash"
            label={tr('Delete', '删除')}
            size={0.78}
            onClick={() => {
              const { doc } = get()
              set({ draft: null })
              if (doc) void attempt(window.api.removeAnnotation(doc.id, doc.current, draft.id!))
            }}
          />
        )}
        <button className="send" aria-label={tr('Save', '保存')} onClick={save}>
          <Icon name="arrow.up" size={0.8} />
        </button>
      </footer>
    </section>
  )
}
