import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { locale, tr } from '../../shared/i18n'
import type { CommandName } from '../../shared/shortcuts'
import { Icon, type SymbolName } from '../icon'
import { sideOf, useApp } from '../state'
import { anchor, ask } from './Menu'
import { useMention } from './Mention'

/** 没有显示全时，停在上面看得到全部；显示全了就不再重复。only 是只看有没有截断，不看字是不是一样。 */
export const whole = (name?: string, only = false) => ({
  onMouseEnter: ({ currentTarget: el }: MouseEvent<HTMLElement>) => {
    const cut = [el, ...el.querySelectorAll<HTMLElement>('*')].some((x) => x.clientWidth > 0 && (x.scrollWidth > x.clientWidth + 1 || (x.scrollHeight > x.clientHeight + 2 && getComputedStyle(x).webkitLineClamp !== 'none')))
    el.title = name && (cut || (!only && !el.innerText.includes(name))) ? name : ''
  }
})

/** 一边的栏实际多宽，拖动和改窗口大小时都跟着变。 */
export function useSide(side: 'sidebar' | 'inspector'): number {
  const [, again] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    addEventListener('resize', again)
    return () => removeEventListener('resize', again)
  }, [])
  return useApp((s) => sideOf(side, s))
}

/** 版本等的名字，长短不定：放不下就省略。 */
export const Name = ({ children: name }: { children: string }) => <span className="name" {...whole(name)}>{name}</span>

export function IconButton(p: {
  icon: SymbolName
  label: string
  onClick?: () => void
  disabled?: boolean
  active?: boolean
  size?: number
  className?: string
  /** 按住 ⌘ 时，旁边显示这个命令的快捷键。 */
  command?: CommandName
}) {
  return (
    <button
      className={`icon-button ${p.className ?? ''}`}
      data-command={p.command}
      aria-label={p.label}
      title={p.label}
      aria-pressed={p.active}
      disabled={p.disabled}
      onClick={p.onClick}
    >
      <Icon name={p.icon} size={p.size ?? 0.86} />
    </button>
  )
}

export function Segmented<T extends string>(p: {
  value: T
  options: { value: T; label: ReactNode; disabled?: boolean; name?: string; hint?: string; command?: CommandName }[]
  onChange: (v: T) => void
  label: string
}) {
  const at = Math.max(0, p.options.findIndex((o) => o.value === p.value))
  const root = useRef<HTMLDivElement>(null)
  const keys = p.options.map((o) => o.value).join()
  const last = useRef(keys)
  // 地方不够时各段宽度不等，底块以所选的一段为准；换了一组选项，按钮也是新的
  useLayoutEffect(() => {
    const el = root.current!
    const own = [...el.children].slice(1) as HTMLElement[]
    const place = (glide: boolean) => {
      const [x, w] = [`${own[at].offsetLeft - 2}px`, `${own[at].offsetWidth}px`]
      if (el.style.getPropertyValue('--x') === x && el.style.getPropertyValue('--w') === w) return
      const thumb = el.firstElementChild as HTMLElement
      // 换了一段才滑过去；只是宽度变了，底块要贴着它
      if (!glide) thumb.style.transition = 'none'
      el.style.setProperty('--x', x)
      el.style.setProperty('--w', w)
      if (!glide) void thumb.offsetWidth, (thumb.style.transition = '')
    }
    place(last.current === keys)
    last.current = keys
    const watch = new ResizeObserver(() => place(false))
    own.forEach((b) => watch.observe(b, { box: 'border-box' }))
    return () => watch.disconnect()
  }, [at, keys])
  return (
    <div ref={root} className="segmented" role="radiogroup" aria-label={p.label} style={{ '--n': p.options.length, '--at': at } as any}>
      <span className="thumb" />
      {p.options.map((o) => (
        <button
          key={o.value}
          data-command={o.command}
          role="radio"
          aria-checked={o.value === p.value}
          aria-label={o.name}
          title={o.hint}
          {...(o.hint ? {} : whole(o.name))}
          disabled={o.disabled}
          onClick={() => p.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Stepper(p: { value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  const { min = 1, max = 8 } = p
  return (
    <div className="stepper" role="group" aria-label={tr('Number of options', '方案数', '方案數')} title={tr('Number of options', '方案数', '方案數')}>
      <Icon name="dice" size={0.72} />
      <button aria-label={tr('Fewer', '减少', '減少')} disabled={p.value <= min} onMouseDown={(e) => e.preventDefault()} onClick={() => p.onChange(p.value - 1)}>
        <Icon name="minus" size={0.62} />
      </button>
      <output>{p.value}</output>
      <button aria-label={tr('More', '增加', '增加')} disabled={p.value >= max} onMouseDown={(e) => e.preventDefault()} onClick={() => p.onChange(p.value + 1)}>
        <Icon name="plus" size={0.62} />
      </button>
    </div>
  )
}

export const Row = ({ label, title, children }: { label: string; title?: string; children: ReactNode }) => (
  <div className="field">
    <span title={title}>{label}</span>
    <div>{children}</div>
  </div>
)

export const Switch = (p: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
  <button className="switch" role="switch" aria-checked={p.on} aria-label={p.label} onClick={() => p.onChange(!p.on)}><i /></button>
)

/** 选一项。展开的那一层也画在窗口里，和菜单一样，鼠标走开就收起。 */
export function Select(p: { label?: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  const el = useRef<HTMLSelectElement>(null)
  const open = async (keyed: boolean) => {
    el.current!.focus()
    anchor(el.current!.parentElement, keyed)
    const all = [...el.current!.options]
    const [i] = (await ask(all.map((o) => ({ label: o.label, on: o.selected, off: o.disabled })))) ?? []
    if (i !== undefined && all[i].value !== p.value) p.onChange(all[i].value)
  }
  return (
    <label className="select">
      <select
        ref={el}
        aria-label={p.label}
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        onMouseDown={(e) => {
          e.preventDefault()
          if (!e.button) void open(false)
        }}
        onKeyDown={(e) => {
          if (![' ', 'Enter', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
          e.preventDefault()
          void open(true)
        }}
      >
        {p.children}
      </select>
      <Icon name="chevron.up.chevron.down" size={0.58} />
    </label>
  )
}

/** 一行文字。离开、按回车或关掉面板时才算改好；清空了就还是原来的。 */
export function TextField({ value, label, onChange }: { value: string; label: string; onChange: (s: string) => void }) {
  const [text, setText] = useState(value)
  const now = useRef({ text, onChange })
  now.current = { text, onChange }
  // 改好的那个；存下来之前 value 还是旧的
  const last = useRef(value)
  const done = () => {
    const { text, onChange } = now.current
    const clean = text.trim()
    if (clean && clean !== last.current) onChange((last.current = clean))
    return last.current
  }
  useEffect(() => setText((last.current = value)), [value])
  useEffect(() => () => void done(), [])
  return (
    <input
      value={text}
      maxLength={60}
      aria-label={label}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => setText(done())}
      onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
    />
  )
}

/** 今天的显示几点，以前的显示几月几日。 */
export function stamp(t: number) {
  const d = new Date(t)
  const same = d.toDateString() === new Date().toDateString()
  return same
    ? d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    : d.toLocaleDateString(locale(), { month: tr('short', 'numeric', 'numeric'), day: 'numeric' })
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} role="progressbar" />
}

/** 随内容增高的输入框；回车提交，Shift+回车换行。mention 时可以用 @ 引用 Skill、文件和别的论文里的批注。 */
export function GrowText(p: {
  value: string
  onChange: (s: string) => void
  onEnter?: () => void
  onEscape?: () => void
  onCopyEmpty?: () => string
  placeholder: string
  autoFocus?: boolean
  mention?: boolean
  max?: number
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const mention = useMention(ref, p.value, p.onChange)
  useLayoutEffect(() => {
    if (!p.autoFocus) return
    const el = ref.current!
    el.focus({ preventScroll: true })
    // 接着原来的往后写
    el.setSelectionRange(el.value.length, el.value.length)
  }, [p.autoFocus])
  return (
    <>
      <textarea
        ref={ref}
        className="grow"
        style={{ maxHeight: p.max ?? 140 }}
        value={p.value}
        placeholder={p.placeholder}
        aria-label={p.placeholder}
        onChange={(e) => {
          p.onChange(e.target.value)
          if (p.mention) mention.follow()
        }}
        onSelect={p.mention ? mention.follow : undefined}
        onBlur={mention.close}
        onCopy={(e) => {
          const t = e.currentTarget
          if (p.onCopyEmpty && t.selectionStart === t.selectionEnd) {
            e.clipboardData.setData('text/plain', p.onCopyEmpty())
            e.preventDefault()
          }
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || mention.onKey(e)) return
          if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && p.onEnter) {
            e.preventDefault()
            p.onEnter()
          } else if (e.key === 'Escape' && p.onEscape) {
            e.stopPropagation()
            p.onEscape()
          }
        }}
      />
      {mention.menu}
    </>
  )
}
