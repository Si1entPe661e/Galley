import { Flow, flowOf } from '../flow'
import { glide, spring, still } from '../motion'
import type { PdfFile, Region } from '../pdf'
import { type Side, get, set } from '../state'

export interface PaneHandle {
  el: HTMLElement
  file: PdfFile
  /** 滚动内容中的像素位置与 u 之间换算。 */
  toU(px: number): number
  toPx(u: number): number
  has(id: string): boolean
  /** 各处修改在这一侧的位置。 */
  regions: Map<string, Region[]>
  /** 按现在的滚动位置备好附近的页；from 是正从哪里滑过来。 */
  look(from?: number): void
}

/** 视图之间共享的、与渲染无关的状态。 */
export const panes: {
  handles: Partial<Record<Side, PaneHandle>>
  /** 最近由用户滚动的一侧，另一侧跟随它。 */
  leader: Side
  /** 缩放时保持不动的点，相对视图左上角。 */
  focus?: { side: Side; x: number; y: number }
  /** 用按钮或快捷键缩放的次数；跟着手指缩放的不算。 */
  zooms: number
  /** 按现在的大小重新排页。 */
  fit: Set<() => void>
  /** 视图正在移动时，移完再往下走。 */
  moving?: Promise<unknown>
  /** 由程序设定的滚动位置，用来分辨滚动事件是不是用户触发的。 */
  placed: Partial<Record<Side, { top: number; left: number }>>
  commitDraft?: () => Promise<void>
  /** 给打开的那处修改再抽几个方案。 */
  reroll?: () => void
} = { handles: {}, leader: 'old', placed: {}, zooms: 0, fit: new Set() }

/** 正在写的批注先存下，再去别处。 */
export const leave = (go: () => void) => void (panes.commitDraft?.() ?? Promise.resolve()).then(go)

const across = (s: Side): Side => (s === 'old' ? 'new' : 'old')
const eye = (el: HTMLElement) => el.clientHeight * 0.42

let flow = new Flow()
let bound = ''
let last: { key: string; side: Side; u: number; left: number; file: PdfFile } | null = null

const convert = (f: Flow, from: Side, u: number) => (from === 'old' ? f.toNew(u) : f.toOld(u))

export function place(side: Side, top: number, left: number) {
  const h = panes.handles[side]
  if (!h) return
  const { el } = h
  el.scrollTop = top
  el.scrollLeft = left
  panes.placed[side] = { top: el.scrollTop, left: el.scrollLeft }
  h.look()
}

/** 让另一侧停在与主动一侧相同的内容上。 */
export function sync() {
  const a = panes.handles[panes.leader]
  const other = across(panes.leader)
  const b = panes.handles[other]
  if (!a || !b || !get().linked) return
  const top = b.toPx(convert(flow, panes.leader, a.toU(a.el.scrollTop + eye(a.el)))) - eye(b.el)
  // 一侧在顶端时另一侧也在顶端，离开后再逐渐错开
  place(other, Math.min(top, a.el.scrollTop * 3), a.el.scrollLeft)
}

/** 两侧都就绪后算出内容对应关系。 */
export function bind() {
  const { old, new: fresh } = panes.handles
  if (!old || !fresh) return
  const id = `${old.file.sha} ${fresh.file.sha}`
  if (id !== bound) {
    bound = id
    flow = new Flow()
    void flowOf(old.file, fresh.file).then((f) => {
      if (bound !== id) return
      flow = f
      sync()
    })
  }
  sync()
}

/** 正在滑向新位置的一侧：从离终点 d、速度 v 出发。 */
const rides: Partial<Record<Side, { a: Animation; d: number; v: number }>> = {}
export const riding = (side: Side) => rides[side]?.a.playState === 'running'
const SIDES: Side[] = ['old', 'new']

/** 此刻离终点还有多远、多快。 */
function left(side: Side): [number, number] {
  const r = rides[side]
  return r && riding(side) ? spring(r.d, r.v, Number(r.a.currentTime ?? 0)) : [0, 0]
}

/** 用户自己动了，程序的滚动停在此刻的位置。 */
export function halt() {
  for (const side of SIDES) {
    const h = panes.handles[side]
    const [x] = left(side)
    rides[side]?.a.cancel()
    delete rides[side]
    if (h && x) place(side, h.el.scrollTop - x, h.el.scrollLeft)
  }
}

/** 滚到指定位置：先停在那里，再从原来的样子滑过去；离得远时只走最后一段。中途换了目标，接着原来的速度。 */
export function ease(side: Side, to: number) {
  const el = panes.handles[side]?.el
  if (!el) return
  const was = SIDES.map((s) => {
    const [x, v] = left(s)
    return { s, v, top: (panes.handles[s]?.el.scrollTop ?? 0) - x }
  })
  panes.leader = side
  delete panes.placed[side]
  el.scrollTop = to
  sync()
  for (const { s, v, top } of was) {
    const h = panes.handles[s]
    const pages = h?.el.querySelector('.pages')
    if (!h || !pages) continue
    rides[s]?.a.cancel()
    delete rides[s]
    const gap = h.el.scrollTop - top
    const d = near(h.el, gap)
    if (Math.abs(d) > 0.5 && !still()) {
      const speed = d === gap ? v : 0
      const a = glide(pages, d, speed)
      rides[s] = { a, d, v: speed }
      a.onfinish = () => {
        delete rides[s]
        panes.handles[s]?.look()
      }
    }
    // 途中经过的页也要备好
    h.look(h.el.scrollTop - d)
  }
}

/** 最多只走一屏多。 */
export const near = (el: HTMLElement, d: number) => Math.sign(d) * Math.min(Math.abs(d), el.clientHeight * 1.2)

/** 滚轮与触控板：两侧在同一帧里一起移动。 */
export function drive(side: Side, dx: number, dy: number) {
  const el = panes.handles[side]?.el
  if (!el) return
  panes.leader = side
  delete panes.placed[side]
  el.scrollTop += dy
  el.scrollLeft += dx
  sync()
}

export function scrolled(side: Side, key: string) {
  const h = panes.handles[side]
  if (!h) return
  h.look()
  const { scrollTop: top, scrollLeft: left } = h.el
  const p = panes.placed[side]
  if (!p || Math.abs(p.top - top) >= 1 || Math.abs(p.left - left) >= 1) {
    delete panes.placed[side]
    panes.leader = side
    sync()
  }
  if (panes.leader === side) last = { key, side, u: h.toU(top + eye(h.el)), left, file: h.file }
}

/** 视图刚出现时，停在切换前看到的地方。 */
export function restore(side: Side, key: string) {
  const h = panes.handles[side]
  if (!h) return
  if (panes.handles[across(side)]) {
    panes.leader = across(side)
    return sync()
  }
  if (last?.key !== key) return
  const from = last
  const go = (u: number) => place(side, h.toPx(u) - eye(h.el), from.left)
  panes.leader = side
  go(from.u)
  if (from.file.sha === h.file.sha) return
  const at = panes.placed[side]!.top
  void flowOf(from.side === 'old' ? from.file : h.file, from.side === 'old' ? h.file : from.file).then((f) => {
    if (panes.handles[side]?.el === h.el && Math.abs(h.el.scrollTop - at) < 1) go(convert(f, from.side, from.u))
  })
}

export function zoomTo(zoom: number | 'fit', focus?: typeof panes.focus) {
  halt()
  panes.focus = focus
  if (!focus) panes.zooms++
  if (focus) panes.leader = focus.side
  set({ zoom: zoom === 'fit' ? zoom : Math.min(4, Math.max(0.4, zoom)) })
}
