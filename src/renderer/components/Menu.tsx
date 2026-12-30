import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import type { MenuItem } from '../../shared/types'
import { type Box, Trail } from '../aim'
import { Icon } from '../icon'
import { watch } from '../intent'
import { leaving } from '../motion'
import { attempt } from '../state'
import { Beside, Middle } from './Middle'
import { whole } from './controls'

// 弹出的菜单画在窗口里，不用系统的：鼠标走开就收起，朝着它走时留着。

interface Open {
  n: number
  items: MenuItem[]
  /** 从哪里弹出：一个按钮，或右键点的那一点。 */
  from: Box
  point: boolean
  /** 字靠右的选项，菜单也靠右边对齐。 */
  end: boolean
  /** 用键盘打开的，先选中一项。 */
  keyed: boolean
  done: (path: number[] | null) => void
}
const useMenu = create<{ open: Open | null }>(() => ({ open: null }))

/** 最近点的是哪里；主进程的菜单从这里弹出。 */
let last: Pick<Open, 'from' | 'point' | 'keyed'> & { el?: Element } = { from: { left: 0, top: 0, right: 0, bottom: 0 }, point: true, keyed: true }
const boxOf = (el: Element): Box => el.getBoundingClientRect()
addEventListener('contextmenu', ({ clientX: x, clientY: y }) => void (last = { from: { left: x, top: y, right: x, bottom: y }, point: true, keyed: false }), true)
addEventListener('click', (e) => {
  const el = (e.target as Element).closest?.('button')
  if (el && !el.closest('.menus')) last = { el, from: boxOf(el), point: false, keyed: !e.detail }
}, true)

/** 开着的菜单怎么接按键。挂得最早，所以先于别处的 Esc。 */
let keys: ((e: KeyboardEvent) => void) | null = null
addEventListener('keydown', (e) => keys?.(e), true)

/** 接下来的菜单从这里弹出。 */
export function anchor(at: Element | Box | null, keyed = false) {
  if (at instanceof Element) last = { el: at, from: boxOf(at), point: false, keyed }
  else if (at) last = { from: at, point: false, keyed }
}

let n = 0
/** 弹出菜单，给出点的是第几项，子菜单里的再接着写；没有选时为空。 */
export const ask = (items: MenuItem[]) =>
  new Promise<number[] | null>((done) => {
    closeMenu()
    const { el, from, point, keyed } = last
    useMenu.setState({ open: { n: ++n, items, from: el?.isConnected ? boxOf(el) : from, point, end: !!el?.matches('.select'), keyed, done } })
  })

export function closeMenu(path: number[] | null = null) {
  const { open } = useMenu.getState()
  if (!open) return
  useMenu.setState({ open: null })
  open.done(path)
}

/** 主进程要弹出的菜单。 */
export const listenMenu = () => window.api.onMenu((items) => void ask(items).then((path) => attempt(window.api.pickMenu(path))))

export function Menus() {
  const open = useMenu((s) => s.open)
  return open && createPortal(<Shown key={open.n} {...open} />, document.body)
}

const GAP = 8
const usable = (it?: MenuItem) => !!it?.label && !it.off
/** 从第 i 项往 by 方向走，下一个可以选的。 */
const step = (items: MenuItem[], i: number, by: number) => {
  for (let k = 1; k <= items.length; k++) {
    const j = (((i + by * k) % items.length) + items.length) % items.length
    if (usable(items[j])) return j
  }
  return -1
}

function Shown({ items, from, point, end, keyed }: Open) {
  const root = useRef<HTMLDivElement>(null)
  const child = useRef<HTMLDivElement>(null)
  const was = useRef(document.activeElement as HTMLElement | null)
  const on = items.findIndex((it) => it.on)
  const [pick, setPick] = useState<number[]>(() => (keyed ? [on < 0 ? step(items, -1, 1) : on] : []))
  /** 子菜单开在第几项上。 */
  const [sub, setSub] = useState<number | null>(null)
  const trail = useRef(new Trail()).current
  const soon = useRef<ReturnType<typeof setTimeout>>(undefined)
  const typed = useRef({ text: '', t: 0 })

  const close = (path: number[] | null) => {
    // 焦点先还回去，接着要改名的才不会被抢走
    if (document.activeElement === document.body || document.activeElement?.closest('.menus')) was.current?.focus?.({ preventScroll: true, focusVisible: keyed } as FocusOptions)
    closeMenu(path)
  }
  const choose = (path: number[]) => {
    const it = path.length > 1 ? items[path[0]].items![path[1]] : items[path[0]]
    if (!usable(it)) return
    if (it.items) (setSub(path[0]), keyed && setPick([path[0], step(it.items, -1, 1)]))
    else close(path)
  }

  // 按钮下面放得下就在下面，放不下看哪边宽裕
  useLayoutEffect(() => {
    const el = root.current!
    if (!point) el.style.minWidth = `${Math.min(280, from.right - from.left)}px`
    const [w, h] = [el.offsetWidth, el.offsetHeight]
    const [below, above] = [innerHeight - from.bottom - GAP, from.top - GAP]
    const gap = point ? 1 : 6
    const under = h + gap <= below || below >= above
    el.style.left = `${Math.max(GAP, Math.min(end ? from.right - w + 6 : from.left + (point ? 1 : 0), innerWidth - w - GAP))}px`
    el.style.maxHeight = `${(under ? below : above) - gap}px`
    if (under) el.style.top = `${from.bottom + gap}px`
    else el.style.bottom = `${innerHeight - from.top + gap}px`
    el.style.transformOrigin = under ? '0 0' : '0 100%'
    el.focus({ preventScroll: true })
    el.querySelector('[aria-checked=true]')?.scrollIntoView({ block: 'nearest' })
  }, [])
  useLayoutEffect(() => {
    const el = child.current
    if (!el || sub === null) return
    const [at, box] = [root.current!.querySelector(`[data-i="${sub}"]`)!.getBoundingClientRect(), boxOf(root.current!)]
    const [w, h] = [el.offsetWidth, el.offsetHeight]
    el.style.left = `${box.right + w + GAP < innerWidth ? box.right - 3 : Math.max(GAP, box.left - w + 3)}px`
    el.style.top = `${Math.max(GAP, Math.min(at.top - 6, innerHeight - h - GAP))}px`
    el.style.maxHeight = `${innerHeight - GAP * 2}px`
    el.querySelector('[aria-checked=true]')?.scrollIntoView({ block: 'nearest' })
  }, [sub])
  useEffect(() => void (keyed || sub === null || pick.length > 1 ? document.querySelector('.menus [data-on]')?.scrollIntoView({ block: 'nearest' }) : 0), [pick])

  useEffect(() => {
    const stop = watch({
      menu: true,
      zones: () => [...(point ? [] : [from]), ...[root, child].flatMap((r) => (r.current ? [boxOf(r.current)] : []))],
      away: () => close(null)
    })
    const gone = () => close(null)
    addEventListener('blur', gone)
    addEventListener('resize', gone)
    return () => {
      stop()
      clearTimeout(soon.current)
      removeEventListener('blur', gone)
      removeEventListener('resize', gone)
    }
  }, [])

  const onKey = (e: KeyboardEvent) => {
    // 菜单命令照常，菜单让开
    if (e.metaKey || e.ctrlKey) return void (e.key !== 'Meta' && e.key !== 'Control' && close(null))
    e.preventDefault()
    e.stopImmediatePropagation()
    const [i = -1, j] = pick
    const inside = j !== undefined && sub !== null
    const list = inside ? items[sub].items! : items
    const go = (k: number) => k >= 0 && (setPick(inside ? [i, k] : [k]), inside || setSub(null))
    if (e.key === 'Escape' || e.key === 'Tab') close(null)
    else if (e.key === 'ArrowDown') go(step(list, inside ? j : i, 1))
    else if (e.key === 'ArrowUp') go(step(list, inside ? j : i < 0 ? 0 : i, -1))
    else if (e.key === 'Home') go(step(list, -1, 1))
    else if (e.key === 'End') go(step(list, 0, -1))
    else if (e.key === 'ArrowLeft') inside && (setPick([i]), setSub(null))
    else if (e.key === 'ArrowRight') !inside && items[i]?.items && usable(items[i]) && (setSub(i), setPick([i, step(items[i].items!, -1, 1)]))
    else if (e.key === 'Enter' || (e.key === ' ' && !typed.current.text)) pick.length && (items[i].items && !inside ? (setSub(i), setPick([i, step(items[i].items!, -1, 1)])) : choose(pick))
    else if (e.key.length === 1) {
      const now = Date.now()
      typed.current = { text: (now - typed.current.t < 800 ? typed.current.text : '') + e.key.toLowerCase(), t: now }
      go(list.findIndex((it) => usable(it) && it.label.toLowerCase().startsWith(typed.current.text)))
    }
  }
  useLayoutEffect(() => {
    keys = onKey
    return () => void (keys === onKey && (keys = null))
  })

  const over = (i: number) => {
    clearTimeout(soon.current)
    const go = () => (setPick(usable(items[i]) ? [i] : []), setSub(usable(items[i]) && items[i].items ? i : null))
    // 斜着去子菜单，路过别的几项时不换
    if (sub !== null && sub !== i && child.current && trail.toward(boxOf(child.current))) soon.current = setTimeout(go, 260)
    else go()
  }
  return (
    <div
      ref={leaving}
      className="menus"
      onPointerMoveCapture={(e) => trail.add(e.clientX, e.clientY, e.timeStamp)}
      onPointerDown={(e) => e.target === e.currentTarget && close(null)}
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <List box={root} items={items} pick={pick[0]} open={sub} onOver={over} onChoose={(i) => choose([i])} />
      {sub !== null && (
        <List key={sub} box={child} items={items[sub].items!} label={items[sub].label} pick={pick[1]} onOver={(j) => (clearTimeout(soon.current), setPick([sub, j]))} onChoose={(j) => choose([sub, j])} />
      )}
    </div>
  )
}

function List({ box, items, label, pick, open, onOver, onChoose }: { box: RefObject<HTMLDivElement | null>; items: MenuItem[]; label?: string; pick?: number; open?: number | null; onOver: (i: number) => void; onChoose: (i: number) => void }) {
  const ticks = items.some((it) => it.on !== undefined)
  return (
    <div ref={box} className={`menu glass ${ticks ? 'ticks' : ''}`} role="menu" aria-label={label} tabIndex={-1}>
      {items.map((it, i) =>
        it.label ? (
          <div
            key={i}
            data-i={i}
            data-on={i === pick && usable(it) ? '' : undefined}
            role={it.on === undefined ? 'menuitem' : 'menuitemradio'}
            aria-label={it.label}
            aria-checked={it.on}
            aria-disabled={it.off}
            aria-haspopup={it.items && 'menu'}
            aria-expanded={it.items && open === i}
            onPointerMove={() => onOver(i)}
            // 按住按钮拖到这里松开，也是选它
            onPointerUp={(e) => !e.button && onChoose(i)}
            onClick={() => onChoose(i)}
          >
            {ticks && <span className="tick-slot">{it.on && <Icon name="checkmark" size={0.62} />}</span>}
            <Middle className="label" {...whole(it.label)}>{it.label}</Middle>
            {it.sub && <Beside className="sub" {...whole(it.sub)}>{it.sub}</Beside>}
            {it.keys && <span className="keys">{it.keys}</span>}
            {it.items && <Icon name="chevron.right" size={0.56} />}
          </div>
        ) : <div key={i} role="separator" />
      )}
    </div>
  )
}
