import { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { type CommandName, commands, glyphs } from '../../shared/shortcuts'
import { leaving } from '../motion'
import { set, useApp } from '../state'

/** 按住 ⌘ 多久才显示；按得快的是在用快捷键。 */
const HOLD = 450
const MODS = { Meta: '⌘', Shift: '⇧', Alt: '⌥', Control: '⌃' } as Record<string, string>

interface Hint {
  text: string
  left: number
  top: number
  /** 从这一点往哪边放。 */
  side: 'left' | 'middle' | 'end'
}

/** 看得见、点得到的按钮，各自的快捷键写在哪里。 */
function hints(held: string[]): Hint[] {
  const all = commands()
  return [...document.querySelectorAll<HTMLElement>('[data-command]')].flatMap((el): Hint[] => {
    const { keys } = all[el.dataset.command as CommandName]
    if (!keys || el.matches(':disabled')) return []
    const parts = glyphs(keys)
    if (!held.every((m) => parts.includes(m))) return []
    const { left, right, top, bottom, width } = el.getBoundingClientRect()
    const [x, y] = [(left + right) / 2, (top + bottom) / 2]
    // 被别的盖住、收在窗口外面的不写
    if (!el.contains(document.elementFromPoint(x, y))) return []
    const text = parts.join('')
    if (el.closest('.tools')) return [{ text, left: left - 6, top: y, side: 'left' }]
    if (width > 90) return [{ text, left: right - 8, top: y, side: 'end' }]
    return [{ text, left: Math.max(24, Math.min(x, innerWidth - 24)), top: bottom + 20 < innerHeight ? bottom + 9 : top - 9, side: 'middle' }]
  })
}

/** 按住 ⌘ 时，各个按钮旁边显示自己的快捷键；再按住 ⇧ 等，只留下用得到它的。 */
export function Hints() {
  const on = useApp((s) => s.hinting)
  const [held, setHeld] = useState<string[]>([])
  const [all, setAll] = useState<Hint[]>([])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const now = (e: KeyboardEvent) => setHeld([e.metaKey && '⌘', e.shiftKey && '⇧', e.altKey && '⌥', e.ctrlKey && '⌃'].filter((m) => typeof m === 'string'))
    const stop = () => (clearTimeout(timer), set({ hinting: false }))
    const down = (e: KeyboardEvent) => {
      if (!MODS[e.key]) return stop()
      now(e)
      if (e.key === 'Meta' && !e.repeat) (clearTimeout(timer), (timer = setTimeout(() => set({ hinting: true }), HOLD)))
    }
    const up = (e: KeyboardEvent) => (e.key === 'Meta' ? stop() : now(e))
    addEventListener('keydown', down, true)
    addEventListener('keyup', up, true)
    for (const kind of ['pointerdown', 'wheel', 'blur']) addEventListener(kind, stop, { capture: true, passive: true })
    return () => {
      stop()
      removeEventListener('keydown', down, true)
      removeEventListener('keyup', up, true)
      for (const kind of ['pointerdown', 'wheel', 'blur']) removeEventListener(kind, stop, true)
    }
  }, [])
  // 收着的工具这时才出现，等它们回来再量
  useLayoutEffect(() => {
    if (!on) return setAll([])
    const draw = () => setAll(hints(held))
    draw()
    const frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [on, held])
  if (!on || !all.length) return null
  return createPortal(
    <div ref={leaving} className="hints" aria-hidden>
      {all.map((h, i) => <kbd key={i} data-side={h.side} style={{ left: h.left, top: h.top }}>{h.text}</kbd>)}
    </div>,
    document.body
  )
}
