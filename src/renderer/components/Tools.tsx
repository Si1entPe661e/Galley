import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { tr } from '../../shared/i18n'
import { INKS, PENS } from '../../shared/notes'
import { type CommandName, commands, glyphs } from '../../shared/shortcuts'
import type { Ink, Pen } from '../../shared/types'
import { type Box, holds, wider } from '../aim'
import { Icon, type SymbolName } from '../icon'
import { watch } from '../intent'
import { leaving } from '../motion'
import { type Tool, changed, set, setInk, setTool, useApp, versionOf } from '../state'
import { stepNotes } from './Composer'

export const ICON: Record<Tool, SymbolName> = { select: 'character.cursor.ibeam', highlight: 'highlighter', underline: 'underline', strike: 'strikethrough', area: 'rectangle.dashed', note: 'note.text' }
export const inkName = (ink: Ink) => ({ yellow: tr('Yellow', '黄色', '黃色'), red: tr('Red', '红色', '紅色'), green: tr('Green', '绿色', '綠色'), blue: tr('Blue', '蓝色', '藍色'), purple: tr('Purple', '紫色', '紫色'), pink: tr('Pink', '粉色', '粉紅色'), orange: tr('Orange', '橙色', '橙色'), gray: tr('Gray', '灰色', '灰色') })[ink]

const Pick = ({ on, label, ink, command, onClick, children }: { on: boolean; label: string; ink?: Ink; command?: CommandName; onClick: () => void; children: ReactNode }) => (
  <button role="radio" data-ink={ink} data-command={command} aria-checked={on} aria-label={label} title={label} onClick={onClick}>{children}</button>
)
const Pens = <T extends Tool>({ all, value, size, hinted, onPick }: { all: readonly T[]; value: Tool; size: number; hinted?: boolean; onPick: (t: T) => void }) => (
  <div role="radiogroup" aria-label={tr('Tool', '工具', '工具')}>
    {all.map((t) => <Pick key={t} on={t === value} label={commands()[t].label} command={hinted ? t : undefined} onClick={() => onPick(t)}><Icon name={ICON[t]} size={size} /></Pick>)}
  </div>
)
const Inks = ({ value, onPick }: { value: Ink; onPick: (c: Ink) => void }) => (
  <div role="radiogroup" aria-label={tr('Color', '颜色', '顏色')} className="inks">
    {INKS.map((c) => <Pick key={c} ink={c} on={c === value} label={inkName(c)} onClick={() => onPick(c)}><i /></Pick>)}
  </div>
)

/** 批注框里的一行：只改这一条的标法与颜色，不影响下一条。框选和便签没有标法。 */
export const Look = ({ pen, ink, onChange }: { pen?: Pen; ink: Ink; onChange: (look: { pen?: Pen; ink?: Ink }) => void }) => (
  <div className="kinds" onMouseDown={(e) => e.preventDefault()}>
    {pen && <Pens all={PENS} value={pen} size={0.72} onPick={(pen) => onChange({ pen })} />}
    <Inks value={ink} onPick={(ink) => onChange({ ink })} />
  </div>
)

/** 用键盘换了工具，收着的出来让人看一眼。 */
const GLANCE = 1500
/** 路过不算，停一下才出现。 */
const DWELL = 70

/** 平时收着的，这时要不要露出来：鼠标在旁边，或刚换了工具。 */
function useNear(on: boolean, chosen: string, rail: RefObject<HTMLElement | null>, aside: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false)
  const [glance, setGlance] = useState(false)
  // 按它放好的位置算，不管这时是不是收着
  const home = (): Box => {
    const { offsetParent, offsetLeft, offsetTop, offsetWidth, offsetHeight } = rail.current!
    const { left, top } = offsetParent!.getBoundingClientRect()
    return { left: left + offsetLeft, top: top + offsetTop, right: left + offsetLeft + offsetWidth, bottom: top + offsetTop + offsetHeight }
  }
  useEffect(() => {
    if (!on) return setNear(false)
    if (near) return watch({ zones: () => [home(), ...(aside.current ? [aside.current.getBoundingClientRect()] : [])], away: () => setNear(false), entered: true, near: 16 })
    let timer: ReturnType<typeof setTimeout> | undefined
    const move = (e: PointerEvent) => {
      const here = !e.buttons && holds(wider(home(), 28), { x: e.clientX, y: e.clientY })
      if (!here) timer = void clearTimeout(timer)
      else timer ??= setTimeout(() => setNear(true), DWELL)
    }
    const out = () => (timer = void clearTimeout(timer))
    addEventListener('pointermove', move, true)
    document.documentElement.addEventListener('pointerleave', out)
    return () => {
      out()
      removeEventListener('pointermove', move, true)
      document.documentElement.removeEventListener('pointerleave', out)
    }
  }, [on, near])
  const was = useRef(chosen)
  useEffect(() => {
    if (was.current === chosen) return
    was.current = chosen
    setGlance(true)
    const timer = setTimeout(() => setGlance(false), GLANCE)
    return () => clearTimeout(timer)
  }, [chosen])
  return on && (near || glance)
}

/** 页面右侧的标注工具、滑动翻译、颜色，以及撤销和重做。批注框打开时，标法与颜色改的也是正在写的这一条。 */
export function Tools() {
  const { tool, ink, sliding, hides, apart, hinting } = useApp(
    useShallow((s) => ({
      tool: s.draft?.kind === 'text' ? s.draft.pen : s.draft ? s.draft.kind : s.tool, ink: s.draft?.ink ?? s.settings?.ink ?? 'yellow',
      sliding: s.sliding, hides: !!s.settings?.hideTools, apart: !!s.settings?.inksAside, hinting: s.hinting
    }))
  )
  const rail = useRef<HTMLDivElement>(null)
  const aside = useRef<HTMLDivElement>(null)
  /** 用键盘走到了这里。 */
  const [focused, setFocused] = useState(false)
  const near = useNear(hides || apart, `${tool} ${sliding}`, rail, aside) || focused
  const inks = <Inks value={ink} onPick={setInk} />
  const slide = commands().slide
  // 正在写的也算一步
  const can = useApp(
    useShallow((s) => {
      const v = versionOf(s.doc)
      const writing = !!s.draft && changed(s.draft)
      return { undo: !!v?.undo || writing || (!!s.draft && !s.draft.id), redo: !!v?.redo && !writing }
    })
  )
  // 焦点留在批注框
  const hold = {
    onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
    onFocus: (e: { target: Element }) => setFocused(e.target.matches(':focus-visible')),
    onBlur: (e: { relatedTarget: Element | null }) => e.relatedTarget?.closest('.tools') || setFocused(false)
  }
  const bar = (
    <div ref={rail} className={`tools glass ${hides && !near && !hinting ? 'away' : ''}`} {...hold}>
      <Pens all={['select', ...PENS, 'area', 'note'] as Tool[]} value={tool} size={0.8} hinted onPick={setTool} />
      <div className="part">
        <button data-command="slide" aria-pressed={sliding} aria-label={slide.label} title={slide.label} onClick={() => set({ sliding: !sliding })}><Icon name="character.bubble" size={0.8} /></button>
      </div>
      {!apart && inks}
      <div className="undo">
        {(['undo', 'redo'] as const).map((k) => {
          const { label, keys } = commands()[k]
          return (
            <button key={k} data-command={k} aria-label={label} title={`${label} ${glyphs(keys!).join('')}`} disabled={!can[k]} onClick={() => void stepNotes(k === 'undo')}>
              <Icon name={k === 'undo' ? 'arrow.uturn.backward' : 'arrow.uturn.forward'} size={0.8} />
            </button>
          )
        })}
      </div>
    </div>
  )
  return (
    <>
      {bar}
      {apart && near && (
        <div
          ref={(el) => {
            aside.current = el
            const off = leaving(el)
            return () => ((aside.current = null), off?.())
          }}
          className="tools glass aside"
          {...hold}
        >
          {inks}
        </div>
      )}
    </>
  )
}
