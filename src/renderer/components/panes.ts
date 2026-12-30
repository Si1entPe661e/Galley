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
/** 记着多少篇读到哪里。 */
const KEPT = 30
/** 各篇收起时读到哪里，最近的在最后。 */
const parked = new Map<string, { read: Read; left: number }>()
/** 已经停好的各侧；刚出现的一侧还没有，先照着原来就在的。 */
const there = new Set<Side>()
/** 各侧停在哪里：像素，和视线处的 u。 */
const stood: Partial<Record<Side, { top: number; u: number }>> = {}
/** 一侧换掉 PDF 以前的样子，tall 是那时视图多高；另一侧还停在那里时，换回来还是那样。 */
let prior: { id: string; leader: Side; pin: Pin | null; goal: Goal | null; at: (number | undefined)[]; tall: number } | null = null

/** 最多能滚到哪里。正在滑动时，浏览器算出来的会多一截。 */
const end = ({ el, height }: PaneHandle) => height - el.clientHeight
/** 视线处的 u；纸不够长、停不到的，是本来要停的地方。 */
const seen = (side: Side) => {
  const { el, toU } = panes.handles[side]!
  return toU(aimed(side, el.scrollTop) + eye(el))
}

/** to 是本来要停在哪里。 */
export function place(side: Side, top: number, left: number, to = top) {
  const h = panes.handles[side]
  if (!h) return
  const { el } = h
  el.scrollTop = Math.min(top, end(h))
  el.scrollLeft = left
  panes.placed[side] = { top: el.scrollTop, left: el.scrollLeft, to }
  stood[side] = { top: el.scrollTop, u: seen(side) }
  h.stopped()
  h.look()
}

/** 停在哪里；程序设定以后没有动过的，是本来要停的地方。 */
export function aimed(side: Side, top: number) {
  const p = panes.placed[side]
  // 窗口变高，整份放得下时浏览器把滚动位置归零，仍记着原来读的那一行。
  const h = panes.handles[side]
  const was = stood[side]
  if (h && was && p?.top && !top && end(h) <= 0) return h.toPx(was.u) - eye(h.el)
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
  else if (!rows.some(near(0))) pin = new Pin(base, [a.toU(a.el.scrollTop + h * EYE), b.toU(b.el.scrollTop + h * EYE)], EYE)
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
    for (const s of SIDES) stood[s] = { top: stood[s]?.top ?? panes.handles[s]!.el.scrollTop, u: seen(s) }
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
  const stayed = kept < 0 || Math.abs(seen(SIDES[kept]) - (prior?.at[kept] ?? NaN)) < 2
  const tall = old.el.clientHeight
  const back = prior?.id === id && prior.tall === tall && !late && stayed ? prior : null
  prior = late ? null : { id: bound, leader: panes.leader, pin, goal, at: SIDES.map((s) => stood[s]?.u), tall }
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
  base = late ? new Flow() : new Flow().through([seen('old'), seen('new')])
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
  const was = panes.placed[side]
  // 上下一点没动的，本来要停的地方还是那里
  panes.placed[side] = { top, left: h.el.scrollLeft, to: was?.top === top ? was.to : top }
  panes.leader = side
  there.add(side)
  prior = null
  stood[side] = { top, u: seen(side) }
  follow(top - from)
}

export function scrolled(side: Side) {
  const h = panes.handles[side]
  if (!h) return
  h.look()
  const { scrollTop: top, scrollLeft: left } = h.el
  const p = panes.placed[side]
  if (p?.top && !top && end(h) <= 0) return place(side, top, left, aimed(side, top))
  if (!p || Math.abs(p.top - top) >= 1 || Math.abs(p.left - left) >= 1) led(side)
}

/** 读到哪里：at 是没有再滚动时，各份 PDF 里读到的地方：滚到 top，视线处是 u；file 是最近对上了正在读的一行的一份。 */
interface Read {
  file: PdfFile
  at: Map<string, { top: number; u: number }>
}
/** 各侧换成 sha 以后停在 u，和这时读到哪里。 */
const turned: Partial<Record<Side, Read & { sha: string; u: number }>> = {}
/** 换成 sha 以后没有再滚动过。 */
const rests = (side: Side, sha: string, u = NaN) => turned[side]?.sha === sha && Math.abs(turned[side].u - u) < 2

/** 本来要停在 to 的一侧读到哪里。 */
function readIn(side: Side, { file, toU }: Laid, to: number, eye: number): Read {
  const u = toU(to + eye)
  return rests(side, file.sha, u) ? turned[side]! : { file, at: new Map([[file.sha, { top: to, u }]]) }
}

/** 接着读，在 now 里滚到哪里：去过的一份回到原处；没有去过的，在顶端的仍在顶端，别处的正在读的一行不动。对应关系还没有算好时没有。 */
function resume({ file, at }: Read, now: Laid, eye: number): number | undefined {
  const been = at.get(now.file.sha)
  const { top, u } = been ?? at.get(file.sha)!
  if (top >= 0 && top < 1) return 0
  const v = been ? u : lineIn(file, now.file, u)
  return v === undefined ? v : now.toPx(v) - eye
}

/** 一侧原来要停在 to，从 was 换成 now 以后滚到哪里。打开着的修改看得到时，是它的顶端不动，mark 是它在两份里的 u。 */
export function stay(side: Side, was: Laid, now: Laid, to: number, tall: number, mark: (number | undefined)[]): number | undefined {
  const [a, b] = mark
  const low = a === undefined ? -1 : was.toPx(a) - to
  if (b !== undefined && low >= 0 && low < tall) return now.toPx(b) - low
  return resume(readIn(side, was, to, tall * EYE), now, tall * EYE)
}

/** 换好了，照 stay 停下。 */
export function turnOver(side: Side, was: Laid, { to, left }: { to: number; left: number }, mark: (number | undefined)[]) {
  const h = panes.handles[side]!
  land(side, readIn(side, was, to, eye(h.el)), stay(side, was, h, to, h.el.clientHeight, mark), to, left)
}

/** 接着 read 停在 top；对应关系还没有算好的先停在 to，算好了，又没有去过别处，就再停一次。 */
function land(side: Side, read: Read, top: number | undefined, to: number, left: number) {
  const { el, file } = panes.handles[side]!
  place(side, top ?? to, left)
  const { u } = stood[side]!
  if (top !== undefined) {
    turned[side] = { sha: file.sha, u, file, at: new Map(read.at).set(file.sha, { top, u }) }
    // 挪了位置的，原来的画面不留着淡出
    if (Math.abs(el.scrollTop - to) >= 1) for (const c of el.querySelectorAll('.page-canvas > canvas')) c.getAnimations().forEach((a) => a.finish())
    return
  }
  turned[side] = { ...read, sha: file.sha, u }
  void (side === 'new' ? flowOf(read.file, file) : flowOf(file, read.file)).then(() => {
    const h = panes.handles[side]
    if (h?.el !== el || h.file !== file || Math.abs(seen(side) - u) >= 2) return
    land(side, read, resume(read, h, eye(el)), aimed(side, el.scrollTop), el.scrollLeft)
    sync()
  }, () => {})
}

/** 一侧刚出现。另一侧原来就在时，由 bind 照着它；没有时，停在切换前读到的一行，换了版本也一样。 */
export function arrive(side: Side, doc?: string) {
  if (there.size) return
  there.add(side)
  panes.leader = side
  const last = doc && parked.get(doc)
  if (!last) return
  const { read, left } = last
  const h = panes.handles[side]!
  land(side, read, resume(read, h, eye(h.el)), h.toPx(read.at.get(read.file.sha)!.u) - eye(h.el), left)
  sync()
}

/** 一侧不在了，由剩下的一侧带头。 */
export function gone(side: Side, doc: string) {
  const h = panes.handles[side]
  if (h && panes.leader === side) {
    parked.delete(doc)
    parked.set(doc, { read: readIn(side, h, aimed(side, h.el.scrollTop), eye(h.el)), left: h.el.scrollLeft })
    if (parked.size > KEPT) parked.delete(parked.keys().next().value!)
  }
  there.delete(side)
  delete stood[side]
  delete turned[side]
  delete panes.placed[side]
  if (there.size) [panes.leader] = there
}

export function zoomTo(zoom: number | 'fit', focus?: typeof panes.focus) {
  halt()
  panes.focus = focus
  if (!focus) panes.zooms++
  // 手指缩放的，视线处换了地方
  if (focus) [panes.leader, prior] = [focus.side, null]
  set({ zoom: zoom === 'fit' ? zoom : Math.min(4, Math.max(0.4, zoom)) })
}
