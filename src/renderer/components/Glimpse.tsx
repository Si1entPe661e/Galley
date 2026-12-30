import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Annotation, Doc } from '../../shared/types'
import { sizeOf } from '../figure'
import { Icon } from '../icon'
import { type PdfFile, type Region, columnOf, openPdf, rectsToRegions } from '../pdf'
import { basis, versionOf } from '../state'
import { around } from '../translation'
import { Highlight } from './Highlight'
import { Shot } from './Shot'
import { panes } from './panes'

const GAP = 8
const PAD = 9
/** 图最宽多少像素，每 pt 最多几个像素。 */
const WIDE = 420
const SCALE = 1.3
/** 上下各留多少，最少、最多截多高，单位 pt。 */
const ROOM = 24
const TALL: [number, number] = [84, 250]
const NONE: Region[] = []

/** 一条批注标在哪份 PDF 的哪里。在上级的 PDF 上勾画的，只有那边的位置。 */
async function placeOf(doc: Doc, a: Annotation): Promise<{ file: PdfFile; regions: Region[] } | null> {
  const v = versionOf(doc)!
  const own = a.rects.length > 0
  const sha = own ? (a.pdf ?? basis(doc, v).pdf) : basis(doc, versionOf(doc, v.parentId) ?? v).pdf
  const regions = rectsToRegions(own ? a.rects : (a.parentRects ?? []))
  if (!sha || !regions.length) return null
  // 正在看的几份算刚用过的，不会被挤掉
  for (const h of Object.values(panes.handles)) if (h) void openPdf(h.file.docId, h.file.sha)
  return { file: await openPdf(doc.id, sha), regions }
}

/** 截哪一块：标的地方连同那一栏里上下的几行。 */
async function cropOf(file: PdfFile, regions: Region[]): Promise<Region> {
  const { page } = regions[0]
  const lines = regions.filter((r) => r.page === page).flatMap((r) => r.lines)
  const [pw, ph] = file.sizes[page - 1]
  const box = { x0: Math.min(...lines.map((l) => l.x0)), x1: Math.max(...lines.map((l) => l.x1)), y0: Math.min(...lines.map((l) => l.y0)), y1: Math.max(...lines.map((l) => l.y1)) }
  const [left, right] = await columnOf(file, { page, lines: [box] })
  const [x0, x1] = [Math.max(0, Math.min(left, box.x0) - 12 / pw), Math.min(1, Math.max(right, box.x1) + 12 / pw)]
  const tall = Math.min(TALL[1], Math.max(TALL[0], (box.y1 - box.y0) * ph + ROOM * 2))
  // 太长的从头看起，短的放在正中
  const top = (box.y1 - box.y0) * ph + ROOM * 2 > tall ? box.y0 * ph - ROOM : ((box.y0 + box.y1) / 2) * ph - tall / 2
  const from = Math.max(0, Math.min(ph - tall, top)) / ph
  // 上下两头不把一行字切成两半
  const rows = (await file.index).pages[page - 1].level.filter((it) => it.str.trim() && it.x < x1 && it.x + it.w > x0)
  const cut = (y: number) => rows.filter((it) => it.y < y && it.y + it.h > y && (it.y >= box.y1 || it.y + it.h <= box.y0))
  const y1 = Math.min(from + tall / ph, ...cut(from + tall / ph).map((it) => it.y - 1 / ph))
  const y0 = Math.max(from, ...cut(from).map((it) => it.y + it.h + 1 / ph))
  return { page, lines: [{ x0, x1, y0, y1 }] }
}

const paragraphs = new Map<string, Promise<string>>()
/** 标的字所在的那一段，跟着引用一起交给 Codex。 */
export function nearby(doc: Doc, a: Annotation): Promise<string> {
  if (a.kind !== 'text') return Promise.resolve('')
  const key = `${doc.id} ${a.id}`
  const near = paragraphs.get(key) ?? placeOf(doc, a).then((at) => (at ? around(at.file, at.regions) : '')).catch(() => '')
  paragraphs.set(key, near)
  return near
}

interface Seen {
  a: Annotation
  file: PdfFile
  regions: Region[]
  crop: Region
}

/** 挑别处的批注时，在菜单旁边浮现它标在哪里。 */
export function Glimpse({ doc, a, menu }: { doc: Doc; a: Annotation; menu: RefObject<HTMLElement | null> }) {
  const own = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState<Seen | null>(null)
  useEffect(() => {
    let live = true
    const show = async () => {
      const at = await placeOf(doc, a)
      if (!live) return
      const next = at && { a, ...at, crop: await cropOf(at.file, at.regions) }
      if (live) setSeen(next)
      void nearby(doc, a)
    }
    // 按着方向键一路划过去的不画
    const timer = setTimeout(() => void show().catch(() => live && setSeen(null)), 60)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [doc.id, a.id])
  const size = seen && sizeOf(seen.file, seen.crop)
  // 放在菜单宽敞的一侧，和选中的一行对齐
  useLayoutEffect(() => {
    const [el, box] = [own.current, menu.current?.getBoundingClientRect()]
    if (!el || !box) return
    const row = menu.current!.querySelector('[aria-selected=true]')?.getBoundingClientRect() ?? box
    const [w, h] = [el.offsetWidth, el.offsetHeight]
    const right = innerWidth - box.right - GAP * 2
    el.style.left = `${right >= w || right >= box.left - GAP * 2 ? Math.min(box.right + GAP, innerWidth - w - GAP) : Math.max(GAP, box.left - GAP - w)}px`
    el.style.top = `${Math.max(GAP, Math.min(row.top - PAD, innerHeight - h - GAP))}px`
  })
  if (!seen || !size) return null
  const { file, crop, regions } = seen
  const scale = Math.min(SCALE, WIDE / size.w)
  const [pw, ph] = file.sizes[crop.page - 1]
  const [l] = crop.lines
  const pin = seen.a.kind === 'note' ? regions[0].lines[0] : null
  return (
    <div ref={own} className="glimpse">
      <Shot
        file={file}
        regions={[crop]}
        marks={NONE}
        tone="add"
        scale={scale}
        over={() =>
          pin ? (
            <i className="sticky small" data-ink={seen.a.ink ?? 'yellow'} style={{ left: (pin.x0 - l.x0) * pw * scale, top: (pin.y0 - l.y0) * ph * scale }}><Icon name="note.text" size={0.7} /></i>
          ) : (
            <svg className="notes" viewBox={`${l.x0 * pw} ${l.y0 * ph} ${size.w} ${size.h}`}>
              <Highlight regions={regions} page={crop.page} size={[pw, ph]} soft={false} area={seen.a.kind === 'area'} pen={seen.a.pen} ink={seen.a.ink} />
            </svg>
          )
        }
      />
    </div>
  )
}
