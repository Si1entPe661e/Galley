import { plainTex, words } from '../shared/text'
import { squash } from '../shared/merge'
import { PLAIN, called, defines, pictured } from '../shared/looks'
import type { Change, Doc, Rect, Version } from '../shared/types'
import { type PdfFile, type Region, enclose, rectsToRegions, snap } from './pdf'
import { type Side, basis, versionOf } from './state'

export { PLAIN }

const tokensOf = (file: string, text: string) => (file === PLAIN ? words(text).map((w) => w.t) : null)

/** 一处修改在旧版或新版 PDF 中的位置。 */
export async function locateChange(doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean): Promise<Region[]> {
  if (defines(c)) return []
  const index = await file.index
  const notes = v.request.filter((a) => c.annotationIds.includes(a.id))
  let near: number | undefined = notes.flatMap((a) => a.rects)[0]?.page
  const replaced = side === 'new' && !patched && c.chosen >= 0
  const text = replaced ? c.candidates[c.chosen] : c.original
  const find = (s: string) => {
    const t = tokensOf(c.file, s)
    return t ? index.find(t, near) : index.findTex(s, near)
  }
  const target = side === 'old' ? v.parentId! : v.id
  const others = v.changes.filter((x) => x.file === c.file && x.offset < c.offset && x.chosen >= 0)
  const start = side === 'old' ? c.offset : c.offset + others.reduce((n, x) => n + x.candidates[x.chosen].length - x.original.length, 0)
  // 不是由批注产生的短句可能重复出现，先由源码位置得出在哪一页
  if (!near && c.file !== PLAIN && text.trim() && words(plainTex(text)).length < 9)
    near = (await window.api.sourceRects(doc.id, target, c.file, start, start + text.trimEnd().length, file.sizes[0], file.sha).catch(() => []))[0]?.page
  if (!near && c.file !== PLAIN) near = index.guess(words(plainTex(text)).map((w) => w.t))
  const found = find(text)
  if (found && called(c)) {
    // 自定义的排版命令，正文里找得到的往往只是标题或注，整块的范围由源码位置得出
    const near = (r: Rect) => found.some((f) => Math.abs(f.page - r.page) < 2)
    const rects = await window.api.sourceRects(doc.id, target, c.file, start, start + text.trimEnd().length, file.sizes[found[0].page - 1], file.sha).catch(() => [])
    return [...found, ...rectsToRegions(rects.filter(near))].sort((a, b) => a.page - b.page)
  }
  if (found) return snap(file, found).catch(() => found)
  if (replaced && !text.trim()) {
    // 删除的内容在新版中没有实体，标出接续处
    const source = await window.api.readSource(doc.id, target, c.file)
    // 删在段末时标在前一句之后，其余标在后一句之前
    const before = /^\s*(\n\s*\n|$)/.test(source.slice(start)) ? find(source.slice(Math.max(0, start - 200), start).split(/\n\s*\n/).at(-1)!)?.at(-1) : null
    if (before) {
      const l = before.lines.at(-1)!
      return [{ page: before.page, lines: [{ ...l, x0: l.x1 + 0.003, x1: l.x1 + 0.006 }] }]
    }
    const after = find(source.slice(start, start + 400))
    if (after) {
      const l = after[0].lines[0]
      return [{ page: after[0].page, lines: [{ ...l, x0: l.x0 - 0.007, x1: l.x0 - 0.004 }] }]
    }
  }
  let marked: Rect[] = []
  if (side === 'old') {
    const area = notes.filter((a) => a.kind === 'area' || notes.length === 1)
    if (area.length && v.changes.filter((x) => x.annotationIds.some((id) => area.some((a) => a.id === id))).length === 1)
      marked = area.flatMap((a) => a.rects)
  }
  const size = file.sizes[(near ?? 1) - 1] ?? file.sizes[0]
  const rects = await window.api.sourceRects(doc.id, target, c.file, start, start + text.trimEnd().length, size, file.sha).catch(() => [] as Rect[])
  // 所选区域比源码行的范围更准，但修改可能不在批注处
  const close = (a: Rect, b: Rect) => a.page === b.page && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > -0.02
  if (marked.length && (!rects.length || marked.some((a) => rects.some((b) => close(a, b))))) return rectsToRegions(marked)
  const pages = new Map<number, Rect>()
  for (const r of rects) {
    const u = pages.get(r.page)
    if (!u) pages.set(r.page, { ...r })
    else {
      const x = Math.min(u.x, r.x)
      const y = Math.min(u.y, r.y)
      pages.set(r.page, { page: r.page, x, y, w: Math.max(u.x + u.w, r.x + r.w) - x, h: Math.max(u.y + u.h, r.y + r.h) - y })
    }
  }
  if (pages.size) return [...pages.values()].flatMap((r) => rectsToRegions([r]))
  if (side === 'new') return []
  if (notes.length) return rectsToRegions(notes.flatMap((a) => a.rects))
  // 上级没有自己的 PDF，这句话在上级里已经改过：标在当初改的那处
  const now = squash(c.original)
  const from = basis(doc, versionOf(doc, v.parentId)!).patches.find((p) => {
    const t = p.file === c.file && p.chosen >= 0 ? squash(p.candidates[p.chosen]) : ''
    return t && (t.includes(now) || now.includes(t))
  })
  return (from && find(from.original)) ?? []
}

const known = new Map<string, Region[]>()
const looking = new Map<string, Promise<Region[]>>()

// SyncTeX 生成得比 PDF 晚，有了以后重新找一次
const spotOf = (doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean) =>
  side === 'old' ? `${file.sha} ${versionOf(doc, v.parentId)?.synctex} ${c.id}` : `${file.sha} ${v.synctex} ${v.id} ${patched} ${c.id} ${v.changes.map((x) => x.chosen).join()}`

/** 已经找到过的位置。 */
export const placedAt = (doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean) => known.get(spotOf(doc, v, c, file, side, patched))

/** 修改的位置，每处只找一次；表格一类的取整块的外框。 */
export function placed(doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean): Promise<Region[]> {
  const id = spotOf(doc, v, c, file, side, patched)
  const hit = known.get(id)
  if (hit) return Promise.resolve(hit)
  let p = looking.get(id)
  if (!p) {
    p = locateChange(doc, v, c, file, side, patched)
      .then((rs) => (rs.length && pictured(c) ? enclose(file, rs) : rs))
      .then((rs) => {
        // 没找到的下次再找：SyncTeX 可能还没有生成
        if (rs.length) known.set(id, rs)
        if (known.size > 4000) known.delete(known.keys().next().value!)
        return rs
      })
      .finally(() => looking.delete(id))
    looking.set(id, p)
  }
  return p
}

/** 所选区域碰到了哪些修改，以及是否完全落在其中。 */
export function touching(rects: Rect[], regions: Map<string, Region[]>): { ids: string[]; inside: boolean } {
  const ids = new Set<string>()
  let covered = 0
  for (const r of rects) {
    let hit = false
    for (const [id, list] of regions)
      for (const g of list)
        if (g.page === r.page)
          for (const l of g.lines) {
            const h = Math.min(l.y1, r.y + r.h) - Math.max(l.y0, r.y)
            const w = Math.min(l.x1, r.x + r.w) - Math.max(l.x0, r.x)
            if (w < 0.004 || h < 0.4 * Math.min(l.y1 - l.y0, r.h)) continue
            ids.add(id)
            hit = true
          }
    if (hit) covered++
  }
  return { ids: [...ids], inside: covered > 0 && covered === rects.length }
}
