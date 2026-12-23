import { useEffect, useState } from 'react'
import type { Change, Doc, Version } from '../shared/types'
import { PLAIN, placed } from './locate'
import { lcs } from './marks'
import { type PdfFile, type Region, type TextIndex, enclose, openPdf } from './pdf'
import { attempt, basis, get, versionOf } from './state'

// 表格、公式、图和自定义的排版命令无法用文字重排，改为截取重新排好的 PDF。

export interface Figure {
  old: PdfFile
  before: Region[]
  fresh: PdfFile
  after: Region[]
  /** 两边各自独有的文字。 */
  gone: Region[]
  added: Region[]
}

/** 图片里变动的字多到这个程度就不再标出。 */
const MOST = 0.85

async function marksOf(a: TextIndex, ra: Region[], b: TextIndex, rb: Region[]): Promise<Pick<Figure, 'gone' | 'added'>> {
  const x = ra.flatMap((r) => a.inside(r))
  const y = rb.flatMap((r) => b.inside(r))
  if (!x.length || !y.length || x.length * y.length > 2e7) return { gone: [], added: [] }
  const pair = lcs(x.map((i) => a.words[i]), y.map((i) => b.words[i]))
  const kept = new Set(pair.filter((j) => j >= 0))
  const runs = (index: TextIndex, list: number[], same: (k: number) => boolean, all: Region[]) => {
    const out: Region[] = []
    let n = 0
    for (let k = 0; k < list.length; k++) {
      if (same(k)) continue
      let e = k
      while (e + 1 < list.length && !same(e + 1) && list[e + 1] === list[e] + 1) e++
      n += e - k + 1
      out.push(...index.strip(index.edge(list[k]), index.edge(list[e], true)).filter((r) => all.some((q) => q.page === r.page)))
      k = e
    }
    return n > list.length * MOST ? [] : out
  }
  return { gone: runs(a, x, (k) => pair[k] >= 0, ra), added: runs(b, y, (k) => kept.has(k), rb) }
}

const figures = new Map<string, Promise<Figure | null>>()

/** v 里选中的方案在新旧两份 PDF 上的样子。 */
export function figureOf(doc: Doc, v: Version, c: Change): Promise<Figure | null> {
  const base = basis(doc, versionOf(doc, v.parentId)!).pdf
  if (!base || !v.pdf) return Promise.resolve(null)
  const id = `${base} ${versionOf(doc, v.parentId)?.synctex} ${v.pdf} ${v.synctex} ${c.id} ${c.chosen}`
  let p = figures.get(id)
  if (!p) {
    const mine = (p = (async () => {
      const [old, fresh] = await Promise.all([openPdf(doc.id, base), openPdf(doc.id, v.pdf!)])
      let [before, after] = [await placed(doc, v, c, old, 'old', false), await placed(doc, v, c, fresh, 'new', false)]
      if (!pictured(c)) [before, after] = await Promise.all([enclose(old, before), enclose(fresh, after)])
      if (!before.length || !after.length) return null
      return { old, before, fresh, after, ...(await marksOf(await old.index, before, await fresh.index, after)) }
    })())
    figures.set(id, p)
    const drop = () => void (figures.get(id) === mine && figures.delete(id))
    // 位置可能要等 SyncTeX 生成后才找得到
    p.then((f) => f || drop(), drop)
    if (figures.size > 200) figures.delete(figures.keys().next().value!)
    return p
  }
  // PDF 久不用会释放，重新打开后要用新的那份
  return p.then(async (f) => {
    if (!f) return f
    const [old, fresh] = await Promise.all([openPdf(doc.id, base), openPdf(doc.id, v.pdf!)])
    return old === f.old && fresh === f.fresh ? f : { ...f, old, fresh }
  })
}

const choices = (v: Version, c: Change, i: number) => v.changes.map((x) => (x.id === c.id ? i : x.chosen))

/** 改选第 i 个方案时的版本；还没有排版过则为 null。 */
export function variant(doc: Doc, v: Version, c: Change, i: number): Version | null {
  if (i === c.chosen) return v.building || !v.pdf ? null : v
  const changes = v.changes.map((x) => (x.id === c.id ? { ...x, chosen: i } : x))
  if (get().compare) {
    const other = versionOf(doc, c.from?.[i]?.[0])
    return other?.pdf ? { ...v, id: other.id, changes, pdf: other.pdf, building: false } : null
  }
  const built = v.builds[choices(v, c, i).join()]
  return built?.pdf ? { ...v, changes, ...built, building: false } : null
}

/** 第 i 个方案还要等排版。 */
export const waiting = (v: Version, c: Change, i: number) => !get().compare && v.status === 'ready' && !!v.pdf && !!c.candidates[i]?.trim() && i !== c.chosen && !(choices(v, c, i).join() in v.builds)

/** 第 i 个方案的图片；重新排版期间保留原来的。 */
export function useFigure(doc: Doc, v: Version, c: Change, i: number, on = true): Figure | null {
  const [figure, setFigure] = useState<Figure | null>(null)
  const at = on && i >= 0 ? variant(doc, v, c, i) : null
  const key = at ? `${at.pdf} ${at.synctex} ${versionOf(doc, v.parentId)?.synctex} ${c.id} ${i}` : ''
  useEffect(() => {
    if (!at) return
    let live = true
    void figureOf(doc, at, at.changes.find((x) => x.id === c.id)!).then((f) => live && setFigure(f), () => {})
    return () => void (live = false)
  }, [key])
  return figure
}

/** 打开一处修改时，在后台把没有选中的方案也排出来。 */
export function usePreviews(doc: Doc, v: Version, c: Change, on: boolean) {
  const next = on && !get().compare && doc.main && !v.building && v.pdf ? c.candidates.findIndex((t, i) => t.trim() && i !== c.chosen && !(choices(v, c, i).join() in v.builds)) : -1
  useEffect(() => {
    if (next < 0) return
    const timer = setTimeout(() => void attempt(window.api.preview(doc.id, v.id, c.id, next)), 400)
    return () => clearTimeout(timer)
  }, [next, v.id, c.id, choices(v, c, next).join()])
}

const span = (r: Region) => ({ w: r.lines[0].x1 - r.lines[0].x0, h: r.lines[0].y1 - r.lines[0].y0 })
export const sizeOf = (file: PdfFile, r: Region) => ({ w: span(r).w * file.sizes[r.page - 1][0], h: span(r).h * file.sizes[r.page - 1][1] })

/** 旧版面第 k 块里放哪几块新的，以及要缩到多小。 */
export function fitting({ old, before, fresh, after }: Figure, k: number): { regions: Region[]; fit: number } {
  const regions = before.length === after.length ? [after[k]] : k ? [] : after
  const room = sizeOf(old, before[k])
  const need = regions.map((r) => sizeOf(fresh, r))
  return { regions, fit: Math.min(1, room.w / Math.max(1, ...need.map((s) => s.w)), room.h / (need.reduce((n, s) => n + s.h, 0) || 1)) }
}

/** 常见的带两个以上参数的命令，不算自定义的排版命令。 */
const INLINE = /^(?:begin|end|multicolumn|multirow|makecell|parbox|rule|textcolor|colorbox|fcolorbox|href|SI|SIrange|qty|qtyrange|texorpdfstring|frac|dfrac|tfrac|binom|setcounter|addtocounter|setlength|raisebox|hyperref|foreignlanguage|newcommand|renewcommand)$/
const GRAPHIC = /\\begin\{(?!itemize|enumerate|description|quote|quotation|abstract|center)|\\\[|\$\$|\\(?:includegraphics|input|include)\b|(?:^|[^\\])&|\\(?:top|mid|bottom|h)(?:rule|line)\b/
const CALL = /\\([a-zA-Z]+)\*?\s*(?:\[[^\]]*\]\s*)*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}\s*\{/g

const sourceOf = (c: Change) => [c.original, ...c.candidates].join('\n').replace(/(^|[^\\])%[^\n]*/g, '$1')

/** 用到了带两个以上参数的自定义排版命令。 */
export const called = (c: Change) => c.file !== PLAIN && [...sourceOf(c).replace(/(?<!\\)\$(?:\\.|[^$\\])*\$/g, '').matchAll(CALL)].some((m) => !INLINE.test(m[1]))

/** 看排好的样子才看得懂的修改。 */
export const pictured = (c: Change) => c.file !== PLAIN && (GRAPHIC.test(sourceOf(c)) || called(c))
