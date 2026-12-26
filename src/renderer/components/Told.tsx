import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Laid } from '../../shared/layers'
import { type Passage } from '../../shared/passages'
import { type Rewrite, revise } from '../../shared/revise'
import { type Bent } from '../../shared/warp'
import { useTone } from '../dark'
import { PLAIN } from '../locate'
import { labelsOf } from '../marks'
import { still } from '../motion'
import type { PdfFile, Region } from '../pdf'
import { RTL, type Sheet, type Told, formulaAt, layOut, tagOf } from '../told'
import { passagesAt, passagesFor, stuck, told, useTold, want } from '../translation'

export type Form = 'below' | 'only'

const NONE: Rewrite[] = []

export const bentKey = (b: Bent) => b.slabs.map((s) => `${s.x0} ${s.y1.toFixed(1)} ${s.dy.toFixed(1)}`).join(' ')

/** 译文里也要换上的修改；表格和图照原样，不译。 */
export const rewritten = (changes: Laid[], regions: Map<string, Region[]>): Rewrite[] => {
  const out = new Map<string, Rewrite>()
  for (const { at: { id, file, offset, original }, look, over } of changes) {
    const at = regions.get(id)
    // 改在别的修改之上时，选回原来的也和印着的不同
    const now = look.candidates[look.chosen] ?? (over ? look.original : null)
    if (now === null || !at?.length || /\\begin\{(table|tabular|figure)/.test(original)) continue
    const key = `${file} ${offset} ${original.length}`
    const same = over && out.get(key)
    // 几处改在同一块上，各自的 look 都已经含有别的几处
    if (same) same.ids.push(id)
    else out.set(over ? key : id, { ids: [id], was: original, now, raw: file === PLAIN, at })
  }
  return out.size ? [...out.values()] : NONE
}

const keyOf = (list: Rewrite[]) => list.map((r) => `${r.ids} ${r.now} ${r.at.map((a) => `${a.page} ${a.lines[0].y0}`).join()}`).join('\n')

/** 一份 PDF 上的译文怎样排；还没有分好段落时为空。 */
export function tell(file: PdfFile, form: Form, language: string, passages: Passage[], solid: Region[] = []): Told | null {
  const parsed = passagesAt(file)
  if (!parsed) return null
  const texts = (p: Passage) => {
    const all = p.sentences.map((s) => told(language, s))
    return all.includes(undefined) ? null : (all as string[])
  }
  return layOut(file, passages, form, language, texts, solid, stuck(), parsed.items)
}

/** form 为空时什么也不做。near 是眼前的几页，从 0 起；solid 是不能从中间分开的地方。 */
export function useTelling(file: PdfFile | null, form: Form | null, language: string | undefined, rewrites: Rewrite[], solid: Region[], near: [number, number]): Told | null {
  const count = useTold()
  const [, ready] = useState<PdfFile | null>(null)
  const parsed = form ? passagesAt(file) : null
  useEffect(() => {
    if (!form || !file || parsed) return
    let live = true
    void passagesFor(file).then(() => live && ready(file), () => {})
    return () => void (live = false)
  }, [form, file, parsed])
  const passages = useMemo(() => (parsed && file ? revise(parsed.passages, rewrites, labelsOf(file)) : null), [parsed, keyOf(rewrites)])
  const last = useRef<{ file: PdfFile; key: string; bent: Bent[]; sizes: Told['sizes'] } | null>(null)
  const out = useMemo(() => {
    const now = passages && file && form && language ? tell(file, form, language, passages, form === 'below' ? solid : []) : null
    if (!now?.bent || !file) return now
    // 分开的地方没有变，就还用原来的，页面不重画
    const key = now.bent.map(bentKey).join()
    if (last.current?.file === file && last.current.key === key) return { ...now, bent: last.current.bent, sizes: last.current.sizes }
    last.current = { file, key, bent: now.bent, sizes: now.sizes }
    return now
  }, [passages, file, form, language, count, form === 'below' && solid])
  // 停下来再要，飞快翻过的几页不要
  const first = useRef(true)
  useEffect(() => {
    if (!passages || !language) return
    const timer = setTimeout(() => want(language, passages.filter((p) => p.parts.some((q) => q.page > near[0] && q.page <= near[1] + 1))), first.current ? 0 : 260)
    first.current = false
    return () => clearTimeout(timer)
  }, [passages, language, near[0], near[1], count])
  return out
}

/** 一页上的译文。paint 给出画好的一页，公式从上面取。 */
export function ToldText({ told, page, scale, size, language, paint }: { told: Told; page: number; scale: number; size: [number, number]; language: string; paint: (page: number) => Promise<HTMLCanvasElement> }) {
  return told.sheets.filter((s) => s.page === page).map((s, i) => <One key={`${s.id} ${i}`} s={s} scale={scale} w={size[0]} h={size[1]} language={language} paint={paint} />)
}

const One = memo(
  function One({ s, scale, w, h, language, paint }: { s: Sheet; scale: number; w: number; h: number; language: string; paint: (page: number) => Promise<HTMLCanvasElement> }) {
    const el = useRef<HTMLDivElement>(null)
    const tone = useTone()
    const waited = useRef(s.html === null)
    // 等到了的淡入，本来就有的直接在
    useLayoutEffect(() => {
      if (s.html !== null && waited.current && !still()) el.current?.animate([{ opacity: 0 }, { opacity: 1 }], 260)
      waited.current = s.html === null
    }, [s.html === null])
    useEffect(() => {
      const list = [...(el.current?.querySelectorAll<HTMLCanvasElement>('canvas[data-f]') ?? [])]
      if (!list.length) return
      let live = true
      const pages = new Map<number, HTMLCanvasElement[]>()
      for (const c of list) {
        const f = formulaAt(s.passage, c.dataset.f!)
        if (f) pages.set(f.page, [...(pages.get(f.page) ?? []), c])
      }
      for (const [n, own] of pages)
        void paint(n).then((from) => {
          if (!live) return
          for (const c of own) {
            const f = formulaAt(s.passage, c.dataset.f!)!
            const [x, y] = [Math.round(f.x0 * from.width), Math.round(f.y0 * from.height)]
            c.width = Math.max(1, Math.round(f.x1 * from.width) - x)
            c.height = Math.max(1, Math.round(f.y1 * from.height) - y)
            c.getContext('2d')!.drawImage(from, x, y, c.width, c.height, 0, 0, c.width, c.height)
          }
        }, () => {})
      return () => void (live = false)
    }, [s.html, scale, tone])
    const rows = Math.max(1, Math.round(s.height / s.leading))
    return (
      <>
        {s.cover && <span className="patch-cover told-cover" style={{ left: `${s.cover.x0 * 100}%`, top: `${s.cover.y0 * 100}%`, width: `${(s.cover.x1 - s.cover.x0) * 100}%`, height: `${(s.cover.y1 - s.cover.y0) * 100}%` }} />}
        <div
          ref={el}
          className={`patch told ${s.cover ? 'instead' : 'under'} ${s.html === null ? 'waiting' : ''}`}
          lang={tagOf(language)}
          dir={RTL.test(language) ? 'rtl' : 'ltr'}
          data-p={s.id}
          data-kind={s.passage.kind}
          data-centered={s.passage.centered || undefined}
          data-bold={s.passage.bold || undefined}
          style={{ '--face': s.face, left: `${(s.left / w) * 100}%`, top: `${(s.top / h) * 100}%`, width: s.width, height: s.html === null ? s.height : undefined, fontSize: s.font, lineHeight: `${s.leading}px`, paddingInlineStart: s.pad || undefined, textIndent: s.shift || undefined, transform: `scale(${scale})` } as any}
          {...(s.html === null ? { children: Array.from({ length: rows }, (_, i) => <i key={i} style={i === rows - 1 ? { width: `${s.tail! * 100}%` } : undefined} />) } : { dangerouslySetInnerHTML: { __html: s.html } })}
        />
      </>
    )
  },
  (a, b) => a.scale === b.scale && a.w === b.w && a.h === b.h && a.language === b.language && a.paint === b.paint && a.s.html === b.s.html && a.s.top === b.s.top && a.s.left === b.s.left && a.s.width === b.s.width && a.s.height === b.s.height && a.s.font === b.s.font && a.s.leading === b.s.leading && a.s.passage === b.s.passage && a.s.cover?.y0 === b.s.cover?.y0 && a.s.cover?.y1 === b.s.cover?.y1
)
