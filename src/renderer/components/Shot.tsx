import { type ReactNode, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Change, Doc, Version } from '../../shared/types'
import { colour, useTone } from '../dark'
import { type Figure, fitting, headroom, seated, sizeOf, useFigure } from '../figure'
import { leaving, still } from '../motion'
import { type PdfFile, type Region, regionsToRects } from '../pdf'
import { tintOf, useApp } from '../state'

interface Props {
  file: PdfFile
  regions: Region[]
  /** 标出的字。 */
  marks: Region[]
  tone: 'add' | 'del'
  /** 每 pt 的像素；放不下时整体缩小。 */
  scale: number
  /** 各块离左边多远，像素；没有时靠左。 */
  at?: number[]
  /** 画在每一块上面的内容。 */
  over?: (region: Region) => ReactNode
}

/** 从 PDF 上截下的几块，自上而下排列。 */
export function Shot({ file, regions, marks, tone, scale, at, over }: Props) {
  return (
    <div className="shot">
      {regions.map((r, i) => <div key={i} className="piece" style={{ marginLeft: at?.[i] }}><Piece file={file} region={r} marks={marks} tone={tone} scale={scale} />{over?.(r)}</div>)}
    </div>
  )
}

/** 按所在容器的宽度缩放。 */
export function Fitted(props: Omit<Props, 'scale'>) {
  const host = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setRoom(e.contentRect.width - 16))
    setRoom(host.current!.clientWidth - 16)
    ro.observe(host.current!)
    return () => ro.disconnect()
  }, [])
  const wide = Math.max(1, ...props.regions.map((r) => sizeOf(props.file, r).w))
  return <div ref={host} className="fitted">{room > 0 && <Shot {...props} scale={Math.min(1.4, room / wide)} />}</div>
}

function Piece({ file, region, marks, tone, scale }: Omit<Props, 'regions' | 'at' | 'over'> & { region: Region }) {
  const host = useRef<HTMLDivElement>(null)
  const tint = useTone()
  const dark = !!tint?.dark
  const { w, h } = sizeOf(file, region)
  useEffect(() => {
    let live = true
    let task: any = null
    const draw = async () => {
      const page = await file.doc.getPage(region.page)
      if (!live) return
      const [pw, ph] = file.sizes[region.page - 1]
      const k = scale * (window.devicePixelRatio || 1)
      const [x, y] = [region.lines[0].x0 * pw, region.lines[0].y0 * ph]
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(w * k))
      canvas.height = Math.max(1, Math.round(h * k))
      canvas.role = 'img'
      const index = await file.index
      canvas.ariaLabel = index.read(region)
      // 从图上选过去时引用的字
      canvas.dataset.text = regionsToRects([region]).map((r) => index.textIn(r)).join(' ')
      task = page.render({ canvas, viewport: page.getViewport({ scale: k, offsetX: -x * k, offsetY: -y * k }), recordImages: dark } as any)
      await task.promise
      if (!live) return
      if (tint) colour(canvas, page.imageCoordinates, tint)
      const ctx = canvas.getContext('2d')!
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalCompositeOperation = dark ? 'lighten' : 'multiply'
      ctx.fillStyle = tone === 'add' ? (dark ? 'rgb(28 66 112)' : 'rgb(206 228 255)') : dark ? 'rgb(104 42 40)' : 'rgb(255 220 217)'
      for (const m of marks)
        if (m.page === region.page) for (const l of m.lines) ctx.fillRect((l.x0 * pw - x - 0.8) * k, (l.y0 * ph - y - 0.4) * k, ((l.x1 - l.x0) * pw + 1.6) * k, ((l.y1 - l.y0) * ph + 1.6) * k)
      if (host.current && !host.current.childElementCount && !still()) canvas.animate([{ opacity: 0 }, { opacity: 1 }], 180)
      host.current?.replaceChildren(canvas)
    }
    const timer = setTimeout(() => void draw().catch(() => {}), host.current?.childElementCount ? 120 : 0)
    return () => {
      live = false
      clearTimeout(timer)
      task?.cancel()
    }
  }, [file, region, marks, scale, tint])
  return <div ref={host} style={{ width: w * scale, aspectRatio: `${w} / ${h}` }} />
}

/** 旧版面上，把第 k 块换成新的样子。 */
export function Swap({ doc, v, c, inner, k, scale, size: [pw, ph], place, tall = 0, ready }: { doc: Doc; v: Version; c: Change; inner: Change[]; k: number; scale: number; size: [number, number]; place?: (rs: Region[]) => Region[]; tall?: number; ready: () => void }) {
  const figure = useFigure(doc, v, c, c.chosen)
  useEffect(() => void (figure && ready()), [figure])
  const at = figure?.before[k]
  const l = at && (place?.([at])[0] ?? at).lines[0]
  if (!figure || !l || (!tall && figure.foot[k]?.rule !== undefined)) return null
  const gap = headroom(figure, k)
  const { regions, fit } = fitting(figure, k, tall)
  return (
    <div className={`crop ${figure.text ? 'prose' : ''}`} style={{ left: `${l.x0 * 100}%`, top: `${l.y0 * 100}%`, width: (l.x1 - l.x0) * pw * scale, height: ((l.y1 - l.y0) * ph + tall) * scale }}>
      {gap > 0 && <div style={{ height: gap * scale, width: 0.4 * (l.x1 - l.x0) * pw * scale, borderTop: `${0.4 * scale}px solid currentColor`, boxSizing: 'border-box' }} />}
      <Shot file={figure.fresh} regions={regions} marks={figure.added} tone="add" scale={scale * fit} at={seated(figure, k, fit).map((x) => x * scale)} over={(r) => (figure.text ? <Printed figure={figure} region={r} scale={scale * fit} /> : inner.map((x) => <Inner key={x.id} doc={doc} v={v} c={x} region={r} />))} />
    </div>
  )
}

const ruler = document.createElement('canvas').getContext('2d')!
/** 换上的一段里看不见的字，用来选中。 */
const Printed = memo(({ figure, region: { page, lines: [l] }, scale }: { figure: Figure; region: Region; scale: number }) => {
  const [pw, ph] = figure.fresh.sizes[page - 1]
  ruler.font = '100px Times'
  return (
    <div className="print">
      {figure.text!.words.map(({ text, at }, i) => {
        const wide = at.reduce((n, r) => n + r.w, 0)
        let from = 0
        return at.map((r, k) => {
          // 断开的词，按两行各占的宽分字
          const to = k === at.length - 1 ? text.length : from + Math.max(1, Math.round((text.trimEnd().length * r.w) / wide))
          const part = text.slice(from, (from = to))
          if (r.page !== page || r.y + r.h / 2 < l.y0 || r.y + r.h / 2 > l.y1 || r.x + r.w / 2 < l.x0 || r.x + r.w / 2 > l.x1) return null
          const [w, h] = [r.w * pw * scale, r.h * ph * scale]
          const own = (ruler.measureText(part.trimEnd()).width * h) / 100
          return <span key={`${i} ${k}`} data-w={i} style={{ left: (r.x - l.x0) * pw * scale, top: (r.y - l.y0) * ph * scale, fontSize: h, transform: `scaleX(${own ? w / own : 1})` }}>{part}</span>
        })
      })}
    </div>
  )
})

/** 在另一处里面的修改：图已经包含它，只画出框。 */
function Inner({ doc, v, c, region }: { doc: Doc; v: Version; c: Change; region: Region }) {
  const figure = useFigure(doc, v, c, c.chosen)
  const state = useApp((s) => `${s.hover === c.id ? 'hover' : ''} ${s.open?.change === c.id ? 'open' : ''}`)
  const o = region.lines[0]
  const [w, h] = [o.x1 - o.x0, o.y1 - o.y0]
  return figure?.after
    .filter((r) => r.page === region.page)
    .map(({ lines: [l] }, i) => (
      <i key={i} className={`frame ${state}`} data-change={c.id} style={{ '--tint': tintOf(c), left: `${((l.x0 - o.x0) / w) * 100}%`, top: `${((l.y0 - o.y0) / h) * 100}%`, width: `${((l.x1 - l.x0) / w) * 100}%`, height: `${((l.y1 - l.y0) / h) * 100}%` } as any} />
    ))
}

/** 指针移到框上时，在原处浮现修改后的样子；原处已经是同样大小的新版时不出现。 */
export function Peek({ doc, v, c, scale, left, top, room, margin, shown }: { doc: Doc; v: Version; c: Change; scale: number; left: number; top: number; room: number; margin: number; shown: boolean }) {
  const figure = useFigure(doc, v, c, c.chosen)
  const el = useRef<HTMLDivElement>(null)
  const box = useCallback((e: HTMLDivElement | null) => ((el.current = e), leaving(e)), [])
  // 太靠下时往上让，整块都看得到
  useLayoutEffect(() => {
    const box = el.current?.getBoundingClientRect()
    const pane = el.current?.closest('.pane')?.getBoundingClientRect()
    if (!box || !pane) return
    const x = Math.min(0, Math.max(pane.left + 12 - box.left, pane.right - 14 - margin - box.right))
    el.current!.style.translate = `${x}px ${Math.min(0, Math.max(pane.top + 74 - box.top, pane.bottom - 14 - box.bottom))}px`
  }, [figure])
  if (!figure || (shown && full(figure))) return null
  const wide = Math.max(...figure.after.map((r) => sizeOf(figure.fresh, r).w))
  return (
    <div ref={box} className="peek" style={{ left: left - 9, top: top - 9, transformOrigin: '50% 30%' }}>
      <Shot file={figure.fresh} regions={figure.after} marks={figure.added} tone="add" scale={Math.min(scale, room / wide)} />
    </div>
  )
}

const full = (f: Figure) => f.before.every((_, k) => fitting(f, k).fit > 0.92)
