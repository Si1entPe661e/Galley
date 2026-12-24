import { Flow, flowOf } from '../flow'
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
}

/** 视图之间共享的、与渲染无关的状态。 */
export const panes: {
  handles: Partial<Record<Side, PaneHandle>>
  /** 最近由用户滚动的一侧，另一侧跟随它。 */
  leader: Side
  /** 缩放时保持不动的点，相对视图左上角。 */
  focus?: { side: Side; x: number; y: number }
  /** 由程序设定的滚动位置，用来分辨滚动事件是不是用户触发的。 */
  placed: Partial<Record<Side, { top: number; left: number }>>
  commitDraft?: () => Promise<void>
  /** 给打开的那处修改再抽几个方案。 */
  reroll?: () => void
} = { handles: {}, leader: 'old', placed: {} }

/** 正在写的批注先存下，再去别处。 */
export const leave = (go: () => void) => void (panes.commitDraft?.() ?? Promise.resolve()).then(go)

const across = (s: Side): Side => (s === 'old' ? 'new' : 'old')
const eye = (el: HTMLElement) => el.clientHeight * 0.42

let flow = new Flow()
let bound = ''
let last: { key: string; side: Side; u: number; left: number; file: PdfFile } | null = null

const convert = (f: Flow, from: Side, u: number) => (from === 'old' ? f.toNew(u) : f.toOld(u))

export function place(side: Side, top: number, left: number) {
  const el = panes.handles[side]?.el
  if (!el) return
  el.scrollTop = top
  el.scrollLeft = left
  panes.placed[side] = { top: el.scrollTop, left: el.scrollLeft }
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
  panes.focus = focus
  if (focus) panes.leader = focus.side
  set({ zoom: zoom === 'fit' ? zoom : Math.min(4, Math.max(0.4, zoom)) })
}
