import { type Box, Trail, holds, wider } from './aim'

// 浮出来的框什么时候收起：在框里、在叫出它的按钮上，或正朝它走，就留着；走开了自己收起，不用点。

/** 鼠标现在的位置；还没有动过时在窗口外。 */
export const pointer = { x: -1, y: -1 }
addEventListener('pointermove', (e) => ((pointer.x = e.clientX), (pointer.y = e.clientY)), true)

/** 窗口里的菜单开着时盖住全部，别的框这时都不收。 */
export const inMenu = (e: Event) => !!(e.target as Element | null)?.closest?.('.menus')

interface Watched {
  /** 要留在里面的几块。 */
  zones: () => Box[]
  away: () => void
  /** 已经在里面了；不然先进去过才算得上走开。 */
  entered?: boolean
  /** 自己就是菜单。 */
  menu?: boolean
  /** 离开多远才算走开。 */
  near?: number
  /** 走偏了多久收起；朝着它走、中途停下多久收起。 */
  off?: number
  halt?: number
}

/** 鼠标走开时叫一声 away。 */
export function watch({ zones, away, entered, menu = false, near = 8, off: OFF = 120, halt: HALT = 340 }: Watched): () => void {
  const trail = new Trail()
  let been = entered ?? zones().some((b) => holds(wider(b, near), pointer))
  let timer: ReturnType<typeof setTimeout> | undefined
  let off = false
  const after = (ms: number) => (clearTimeout(timer), (timer = setTimeout(away, ms)))
  const move = (e: PointerEvent) => {
    trail.add(e.clientX, e.clientY, e.timeStamp)
    if (!menu && inMenu(e)) return
    const all = zones()
    if (all.some((b) => holds(wider(b, near), { x: e.clientX, y: e.clientY }))) {
      been = true
      off = false
      return clearTimeout(timer)
    }
    // 按着时是在拖别的
    if (!been || e.buttons) return
    if (all.some(trail.toward)) {
      off = false
      after(HALT)
    } else if (!off) {
      off = true
      after(OFF)
    }
  }
  const out = () => void (been && after(HALT))
  addEventListener('pointermove', move, true)
  document.documentElement.addEventListener('pointerleave', out)
  return () => {
    clearTimeout(timer)
    removeEventListener('pointermove', move, true)
    document.documentElement.removeEventListener('pointerleave', out)
  }
}
