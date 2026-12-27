import { EYE, Flow, type Knot, Pin, type View, flowOf, lineIn, lined, meet, starts } from '../flow'
import { glide, spring, still } from '../motion'
import type { PdfFile, Region } from '../pdf'
import { type Side, drafting, get, set } from '../state'

/** 一份 PDF 按现在的大小排开。 */
export interface Laid {
  file: PdfFile
  /** 整份排开有多高。 */
  height: number
  /** 滚动内容中的像素位置与 u 之间换算。 */
  toU(px: number): number
  toPx(u: number): number
}

export interface PaneHandle extends Laid {
  el: HTMLElement
  has(id: string): boolean
  /** 各处修改在这一侧的位置。 */
  regions: Map<string, Region[]>
  /** 一处修改或批注的位置，在现在这份 PDF 里找到了才有。 */
  at(id: string): Region[] | undefined
  /** 按现在的滚动位置备好附近的页；from 是正从哪里滑过来。 */
  look(from?: number): void
  /** 记下停在了哪里。 */
  stopped(): void
  /** 这一侧刚换了 PDF：仍停在正在读的一行。 */
  turn?(): void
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
  /** 由程序设定的滚动位置，用来分辨滚动事件是不是用户触发的；to 是本来要停在哪里，纸不够长时停不到。 */
  placed: Partial<Record<Side, { top: number; left: number; to: number }>>
  /** 给打开的那处修改再抽几个方案。 */
  reroll?: () => void
} = { handles: {}, leader: 'old', placed: {}, zooms: 0, fit: new Set() }

/** 正在写的批注先存下，再去别处；没有存下就留在这里。 */
export const leave = (go: () => void) => void drafting.commit().then((kept) => kept && go())

const SIDES: Side[] = ['old', 'new']
/** 只有一侧停好了，另一侧不在，或者刚出现。 */
export const lone = () => there.size === 1
export const across = (s: Side): Side => (s === 'old' ? 'new' : 'old')
const which = (s: Side) => (s === 'old' ? 0 : 1)
const eye = (el: HTMLElement) => el.clientHeight * EYE

/** 两份 PDF 的对应关系；还没有算好时，先照两侧停着的样子一起走。 */
let base = new Flow()
let bound = ''
/** 已经照着对应关系对齐过的两份。 */
let level = ''
/** 现在这两份画出来过：再要挪动时滑过去。 */
let drawn = false
/** 用户摆齐的一行，或刚跳到的一处。 */
let pin: Pin | null = null
/** 最近跳到的一处；low 是它在主动一侧的哪个高度。 */
type Goal = { id: string; low: number }
let goal: Goal | null = null
/** 上一个收起的视图读到哪里：哪一篇、哪份 PDF、视线处的 u。 */
let last: { doc: string; file: PdfFile; u: number; top: number; left: number } | null = null
/** 照它停下的视图，和停在的位置。 */
let landed: { el: HTMLElement; top: number } | null = null
/** 已经停好的各侧；刚出现的一侧还没有，先照着原来就在的。 */
const there = new Set<Side>()
/** 各侧停在哪里：像素，和视线处的 u。 */
const stood: Partial<Record<Side, { top: number; u: number }>> = {}
/** 一侧换掉 PDF 以前的样子；另一侧还停在那里时，换回来还是那样。 */
let prior: { id: string; leader: Side; pin: Pin | null; goal: Goal | null; at: (number | undefined)[] } | null = null

/** 最多能滚到哪里。正在滑动时，浏览器算出来的会多一截。 */
const end = ({ el, height }: PaneHandle) => height - el.clientHeight
/** 视线处的 u。 */
const seen = ({ el, toU }: PaneHandle) => toU(el.scrollTop + eye(el))

/** to 是本来要停在哪里。 */
export function place(side: Side, top: number, left: number, to = top) {
  const h = panes.handles[side]
  if (!h) return
  const { el } = h
  el.scrollTop = Math.min(top, end(h))
  el.scrollLeft = left
  panes.placed[side] = { top: el.scrollTop, left: el.scrollLeft, to }
  stood[side] = { top: el.scrollTop, u: seen(h) }
  h.stopped()
  h.look()
}

/** 停在哪里；程序设定以后没有动过的，是本来要停的地方。 */
export function aimed(side: Side, top: number) {
  const p = panes.placed[side]
  return p && Math.abs(p.top - top) < 1 ? p.to : top
}

/** 让另一侧停在与主动一侧相同的内容上；刚出现的一侧，分开时也先对齐。 */
export function sync(on = get().linked || there.size === 1) {
  const { old, new: fresh } = panes.handles
  if (!old || !fresh || !on) return
  const views = [old, fresh].map(({ el, toU, toPx }) => ({ tall: el.clientHeight, toU, toPx })) as [View, View]
  const { scrollTop, scrollLeft } = panes.handles[panes.leader]!.el
  const at = (top: number) => meet(views, base, pin, which(panes.leader), top)
  // 主动一侧到了末尾、停不到本来要停的地方时，另一侧也记着
  place(across(panes.leader), at(scrollTop), scrollLeft, at(aimed(panes.leader, scrollTop)))
}

/** 主动一侧看得到 u 这一处时，它在哪个高度。 */
function lowOf(u?: number): number | undefined {
  const h = panes.handles[panes.leader]
  const y = h && u !== undefined ? (h.toPx(u) - h.el.scrollTop) / h.el.clientHeight : -1
  return y >= 0 && y < 1 ? y : undefined
}

/** 分开时用户摆齐了哪一行，就照着它；眼前没有一行是齐的，仍按内容对。 */
function hold() {
  const { old: a, new: b } = panes.handles
  const id = get().open?.change ?? goal?.id
  pin = goal = null
  if (!a || !b || a.file.sha === b.file.sha) return
  const h = a.el.clientHeight
  /** 一行在两侧各在哪个高度。 */
  const on = ([u, v]: Knot): Knot => [a.toPx(u) - a.el.scrollTop, b.toPx(v) - b.el.scrollTop]
  const near = (more: number) => (at: Knot) => on(at).some((y) => y > -more && y < h + more)
  /** 一处修改在两侧的顶端。 */
  const top = (id: string): Knot[] => {
    const [u, v] = SIDES.map((s) => topOf(s, id))
    return u === undefined || v === undefined ? [] : [[u, v]]
  }
  const level = (rows: Knot[]) => rows[lined(rows.map(on), h) ?? -1]
  const rows = base.rows.map(([u, v]): Knot => [u, v])
  // 打开着的或刚跳到的一处还齐着，就仍是它
  const kept = id && level(top(id))
  const best = kept || level([...rows, ...[...a.regions.keys()].flatMap(top)].filter(near(120)))
  if (best) {
    const low = on(best)[which(panes.leader)] / h
    pin = new Pin(base, best, low)
    if (kept) goal = { id, low }
  }
  // 眼前全是对不上的文字，用户怎么摆就怎么走
  else if (!rows.some(near(0))) pin = new Pin(base, [seen(a), seen(b)], EYE)
}

const tops = () => SIDES.map((s) => panes.handles[s]?.el.scrollTop).join()
/** 分开时两侧停在哪里。 */
let apart = ''

/** 两侧一起滚动，或者各滚各的。 */
export function link(on: boolean) {
  set({ linked: on })
  if (!on) return void (apart = tops())
  const moved = apart !== tops()
  halt()
  prior = null
  if (moved) hold()
  // 没有重新摆过，先前摆齐的一处又已经看不到了
  else if (pin && lowOf(pin.at[which(panes.leader)]) === undefined) pin = goal = null
  follow(0)
}

/** 两侧都就绪后算出内容对应关系，让它们对齐。 */
export function bind() {
  const { old, new: fresh } = panes.handles
  if (!old || !fresh) return
  const id = `${old.file.sha} ${fresh.file.sha}`
  const late = there.size === 1
  if (id === bound && !late) {
    if (aim()) follow(0)
    else sync()
    // 缩放或窗口变了高矮以后，视线处已经是另一处
    for (const s of SIDES) stood[s] = { top: stood[s]?.top ?? panes.handles[s]!.el.scrollTop, u: seen(panes.handles[s]!) }
    return
  }
  if (id !== bound) swap(id, old, fresh, late)
  drawn = false
  requestAnimationFrame(() => (drawn = true))
  aim()
  sync()
  void flowOf(old.file, fresh.file).catch(() => new Flow()).then((f) => {
    if (bound !== id) return
    base = f
    level = id
    if (pin) pin = new Pin(f, pin.at, pin.low)
    if (!panes.handles.old || !panes.handles.new) return
    aim()
    if (drawn) follow(0)
    else sync()
    SIDES.forEach((s) => there.add(s))
  })
}

/** 换成了另外两份 PDF。 */
function swap(id: string, old: PaneHandle, fresh: PaneHandle, late: boolean) {
  const was = bound.split(' ')
  const same = was[0] === old.file.sha ? 0 : was[1] === fresh.file.sha ? 1 : -1
  /** 没有换的那一侧。跟着的一侧刚换过、还没有对齐，停的不是正在读的地方，不算。 */
  const kept = level === bound || SIDES[same] === panes.leader ? same : -1
  const stayed = kept < 0 || Math.abs(seen([old, fresh][kept]) - (prior?.at[kept] ?? NaN)) < 2
  const back = prior?.id === id && !late && stayed ? prior : null
  prior = late ? null : { id: bound, leader: panes.leader, pin, goal, at: SIDES.map((s) => stood[s]?.u) }
  bound = id
  if (back) {
    ;({ leader: panes.leader, pin, goal } = back)
    SIDES.forEach((s, i) => {
      const { el, toPx, turn } = panes.handles[s]!
      // 换过来以后没有动过的，它自己记着原处；跟着另一侧走过的，照那时停着的
      if (i !== same && turn && rests(s, was[i], stood[s]?.u)) turn()
      else if (back.at[i] !== undefined) place(s, toPx(back.at[i]!) - eye(el), el.scrollLeft)
    })
  } else {
    // 只换了一侧的，照着没有换的那一侧；两侧都换了的，各自停在正在读的一行，再照着带头的一侧。各滚各的，都各自停
    if (!late && kept >= 0) panes.leader = SIDES[kept]
    if (!late && (kept < 0 || !get().linked)) SIDES.forEach((s, i) => i !== same && panes.handles[s]!.turn?.())
    // 打开着的或刚跳到的一处还看得到时，仍照着它
    const to = get().open?.change ?? goal?.id
    const low = to ? lowOf(topOf(panes.leader, to)) : undefined
    goal = low === undefined ? null : { id: to!, low }
    pin = null
  }
  // 还没有算好时，换了的一侧先停在原处
  base = late ? new Flow() : new Flow().through([seen(old), seen(fresh)])
}

/** 正在滑向新位置的一侧：从离终点 d、速度 v 出发。 */
const rides: Partial<Record<Side, { a: Animation; d: number; v: number }>> = {}
export const riding = (side: Side) => rides[side]?.a.playState === 'running'

/** 此刻离终点还有多远、多快。 */
function left(side: Side): [number, number] {
  const r = rides[side]
  return r && riding(side) ? spring(r.d, r.v, Number(r.a.currentTime ?? 0)) : [0, 0]
}

/** 从离现在的位置 d 处、以速度 v 滑过来。 */
function ride(side: Side, d: number, v: number) {
  rides[side]?.a.cancel()
  delete rides[side]
  const pages = panes.handles[side]?.el.querySelector('.pages')
  if (!pages || Math.abs(d) <= 0.5 || still()) return
  const a = glide(pages, d, v)
  rides[side] = { a, d, v }
  a.onfinish = () => {
    delete rides[side]
    panes.handles[side]?.look()
  }
}

/** 用户自己动了，程序的滚动停在此刻的位置；动的那一侧没在滑时，另一侧接着滑完。 */
export function halt(by?: Side) {
  if (by && !riding(by)) return
  for (const side of SIDES) {
    const h = panes.handles[side]
    const [x] = left(side)
    rides[side]?.a.cancel()
    delete rides[side]
    if (h && x) place(side, h.el.scrollTop - x, h.el.scrollLeft)
  }
}

/** 主动一侧走了 dy，另一侧在同一帧里跟上；它要多走一大截时，多出来的滑过去。 */
function follow(dy: number) {
  const side = across(panes.leader)
  const h = panes.handles[side]
  if (!h) return
  const was = h.el.scrollTop
  sync()
  const went = h.el.scrollTop - was
  const most = Math.abs(dy) * 3 + 2
  const more = went - Math.max(-most, Math.min(most, went))
  // 没有多出来的，正在滑的接着滑完
  if (more) {
    const [d, v] = left(side)
    ride(side, near(h.el, d + more), v)
    // 每一帧都多出一截时，也要从这一帧就走起来
    if (dy && rides[side]) rides[side].a.startTime = document.timeline.currentTime
  }
  if (riding(side)) h.look(h.el.scrollTop - left(side)[0])
}

/** 一处修改或批注在这一侧的顶端。 */
export function topOf(side: Side, id?: string): number | undefined {
  const { at, file } = panes.handles[side] ?? {}
  return file && id ? headOf(file, at?.(id)) : undefined
}

/** 几块区域的顶端。 */
export function headOf(file: PdfFile, rs?: Region[]): number | undefined {
  if (!rs?.length) return
  const { page } = rs[0]
  const y = Math.min(...rs.filter((r) => r.page === page).flatMap((r) => r.lines.map((l) => l.y0)))
  return starts(file.sizes)[page - 1] + y * file.sizes[page - 1][1]
}

/** 照着刚跳到的一处；有一侧还没有找到时，按它上面的一行算。和原来一样时为 false。 */
function aim(): boolean {
  if (!goal) return false
  const [u, v] = SIDES.map((s) => topOf(s, goal!.id))
  if (u === undefined && v === undefined) return false
  const at: [number, number] = [u ?? base.under(v!, 1), v ?? base.under(u!, 0)]
  // 批注的引文在文中有好几处一样时，另一侧存下的可能是别处
  const k = which(panes.leader)
  if (!SIDES.some((s) => panes.handles[s]?.regions.has(goal!.id))) at[1 - k] = base.beside(at[k], k, at[1 - k])
  if (pin && at.every((x, i) => Math.abs(x - pin!.at[i]) < 0.5)) return false
  pin = new Pin(base, at, goal.low)
  return true
}

/** 滚到指定位置：先停在那里，再从原来的样子滑过去；离得远时只走最后一段。中途换了目标，接着原来的速度。对照时两侧在 at 处对齐，那里是修改或批注 id 的顶端。 */
export function ease(side: Side, to: number, at: number, id: string) {
  const own = panes.handles[side]
  if (!own) return
  const { el } = own
  const was = SIDES.map((s) => {
    const [x, v] = left(s)
    return { s, v, top: (panes.handles[s]?.el.scrollTop ?? 0) - x }
  })
  panes.leader = side
  delete panes.placed[side]
  el.scrollTop = Math.min(to, end(own))
  pin = null
  prior = null
  goal = { id, low: (at - el.scrollTop) / el.clientHeight }
  aim()
  sync()
  for (const { s, v, top } of was) {
    const h = panes.handles[s]
    if (!h) continue
    const gap = h.el.scrollTop - top
    const d = near(h.el, gap)
    ride(s, d, d === gap ? v : 0)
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
  halt(side)
  el.scrollTop += dy
  el.scrollLeft += dx
  led(side)
}

/** 这一侧由用户滚动了，另一侧跟着。 */
function led(side: Side) {
  const h = panes.handles[side]!
  const { scrollTop: top } = h.el
  const from = stood[side]?.top ?? top
  delete panes.placed[side]
  panes.leader = side
  there.add(side)
  prior = null
  stood[side] = { top, u: seen(h) }
  follow(top - from)
}

export function scrolled(side: Side) {
  const h = panes.handles[side]
  if (!h) return
  h.look()
  const { scrollTop: top, scrollLeft: left } = h.el
  const p = panes.placed[side]
  if (!p || Math.abs(p.top - top) >= 1 || Math.abs(p.left - left) >= 1) led(side)
}

/** 和 was 的对应关系这时才算好的，side 还是这一份，又没有去过别处，就再停一次。 */
function later(side: Side, was: PdfFile, again: () => void) {
  const { el, file } = panes.handles[side]!
  const { u } = stood[side]!
  void (side === 'new' ? flowOf(was, file) : flowOf(file, was)).then(() => {
    const h = panes.handles[side]
    if (h?.el === el && h.file === file && Math.abs(seen(h) - u) < 2) again()
  }, () => {})
}

/** 一侧刚出现。另一侧原来就在时，由 bind 照着它；没有时，停在切换前读到的一行，换了版本也一样。 */
export function arrive(side: Side, doc?: string) {
  if (there.size) return
  there.add(side)
  panes.leader = side
  landed = null
  if (!last || last.doc !== doc) return
  const from = last
  const go = () => {
    const h = panes.handles[side]!
    const u = lineIn(from.file, h.file, from.u)
    place(side, from.top < 1 ? 0 : h.toPx(u ?? from.u) - eye(h.el), from.left)
    landed = { el: h.el, top: h.el.scrollTop }
    sync()
    return u !== undefined
  }
  if (!go()) later(side, from.file, go)
}

/** 读到哪里：哪份 PDF，滚到 top 时视线处的 u。 */
interface Spot { file: PdfFile; top: number; u: number }
/** 各侧换成 sha 以后停在 u，和没有再滚动时在各份 PDF 里读到哪里，最近的在最后；还没有对上正在读的一行的，不在里面。 */
const turned: Partial<Record<Side, { sha: string; u: number; spots: Spot[] }>> = {}
/** 换成 sha 以后没有再滚动过。 */
const rests = (side: Side, sha: string, u = NaN) => turned[side]?.sha === sha && Math.abs(turned[side].u - u) < 2

/** 停在 top，本来要停在 to。 */
type Stop = { top: number; to: number }
const spotsOf = (side: Side, { file, toU }: Laid, { top, to }: Stop, eye: number): Spot[] => (rests(side, file.sha, toU(top + eye)) ? turned[side]!.spots : [{ file, top: to, u: toU(to + eye) }])

/** 一侧原来停在 at，从 was 换成 now 以后滚到哪里：没有再滚动时，去过的一份回到原处；没有去过的，在顶端的仍在顶端，别处的正在读的一行不动。打开着的修改看得到时，是它的顶端不动，mark 是它在两份里的 u。对应关系还没有算好时没有。 */
export function stay(side: Side, was: Laid, now: Laid, at: Stop, tall: number, mark: (number | undefined)[]): number | undefined {
  const eye = tall * EYE
  const [a, b] = mark
  const low = a === undefined ? -1 : was.toPx(a) - at.to
  if (b !== undefined && low >= 0 && low < tall) return now.toPx(b) - low
  const spots = spotsOf(side, was, at, eye)
  const { file, top, u } = spots.find((x) => x.file.sha === now.file.sha) ?? spots.at(-1)!
  if (top < 1) return 0
  const v = lineIn(file, now.file, u)
  return v === undefined ? v : now.toPx(v) - eye
}

/** 换好了，照 stay 停下。 */
export function turnOver(side: Side, was: Laid, at: Stop & { left: number }, mark: (number | undefined)[]) {
  const h = panes.handles[side]!
  const { el, file } = h
  const spots = spotsOf(side, was, at, eye(el))
  const top = stay(side, was, h, at, el.clientHeight, mark)
  place(side, top ?? at.to, at.left)
  turned[side] = { sha: file.sha, u: stood[side]!.u, spots: top === undefined ? spots : [...spots.filter((x) => x.file.sha !== file.sha), { file, top, u: h.toU(top + eye(el)) }] }
  if (top === undefined)
    return later(side, spots.at(-1)!.file, () => {
      const { scrollTop, scrollLeft: left } = el
      turnOver(side, panes.handles[side]!, { top: scrollTop, to: aimed(side, scrollTop), left }, [])
      sync()
    })
  // 挪了位置的，原来的画面不留着淡出
  if (Math.abs(el.scrollTop - at.to) >= 1) for (const c of el.querySelectorAll('.page-canvas > canvas')) c.getAnimations().forEach((a) => a.finish())
}

/** 一侧不在了，由剩下的一侧带头。 */
export function gone(side: Side, doc: string) {
  const h = panes.handles[side]
  const { scrollTop: top = 0, scrollLeft: left = 0 } = h?.el ?? {}
  // 停下以后没有滚动过的，读的还是原来那里
  if (h && panes.leader === side && !(landed?.el === h.el && Math.abs(landed.top - top) < 1)) last = { doc, file: h.file, u: h.toU(aimed(side, top) + eye(h.el)), top, left }
  there.delete(side)
  delete stood[side]
  if (there.size) [panes.leader] = there
}

export function zoomTo(zoom: number | 'fit', focus?: typeof panes.focus) {
  halt()
  panes.focus = focus
  if (!focus) panes.zooms++
  if (focus) panes.leader = focus.side
  set({ zoom: zoom === 'fit' ? zoom : Math.min(4, Math.max(0.4, zoom)) })
}
