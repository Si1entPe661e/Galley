import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { tr } from '../../shared/i18n'
import { Icon, type SymbolName } from '../icon'

export function IconButton(p: {
  icon: SymbolName
  label: string
  onClick?: () => void
  disabled?: boolean
  active?: boolean
  size?: number
  className?: string
}) {
  return (
    <button
      className={`icon-button ${p.active ? 'active' : ''} ${p.className ?? ''}`}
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
  options: { value: T; label: ReactNode; disabled?: boolean; name?: string }[]
  onChange: (v: T) => void
  label: string
}) {
  const at = Math.max(0, p.options.findIndex((o) => o.value === p.value))
  const root = useRef<HTMLDivElement>(null)
  // 地方不够时各段宽度不等，底块以所选的一段为准
  useLayoutEffect(() => {
    const el = root.current!
    const own = [...el.children].slice(1) as HTMLElement[]
    const place = () => {
      el.style.setProperty('--x', `${own[at].offsetLeft - 2}px`)
      el.style.setProperty('--w', `${own[at].offsetWidth}px`)
    }
    place()
    const watch = new ResizeObserver(place)
    own.forEach((b) => watch.observe(b))
    return () => watch.disconnect()
  }, [at, p.options.length])
  return (
    <div ref={root} className="segmented" role="radiogroup" aria-label={p.label} style={{ '--n': p.options.length, '--at': at } as any}>
      <span className="thumb" />
      {p.options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={o.value === p.value}
          aria-label={o.name}
          title={o.name}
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
    <div className="stepper" role="group" aria-label={tr('Number of options', '方案数')} title={tr('Number of options', '方案数')}>
      <Icon name="dice" size={0.78} />
      <button aria-label={tr('Fewer', '减少')} disabled={p.value <= min} onMouseDown={(e) => e.preventDefault()} onClick={() => p.onChange(p.value - 1)}>
        <Icon name="minus" size={0.62} />
      </button>
      <output>{p.value}</output>
      <button aria-label={tr('More', '增加')} disabled={p.value >= max} onMouseDown={(e) => e.preventDefault()} onClick={() => p.onChange(p.value + 1)}>
        <Icon name="plus" size={0.62} />
      </button>
    </div>
  )
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} role="progressbar" />
}

/** 随内容增高的输入框；回车提交，Shift+回车换行。 */
export function GrowText(p: {
  value: string
  onChange: (s: string) => void
  onEnter?: () => void
  onEscape?: () => void
  onCopyEmpty?: () => string
  placeholder: string
  autoFocus?: boolean
  max?: number
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.style.height = '0'
    el.style.height = `${Math.min(p.max ?? 140, el.scrollHeight)}px`
  }, [p.value, p.max])
  useLayoutEffect(() => {
    if (p.autoFocus) ref.current!.focus({ preventScroll: true })
  }, [p.autoFocus])
  return (
    <textarea
      ref={ref}
      rows={1}
      value={p.value}
      placeholder={p.placeholder}
      aria-label={p.placeholder}
      onChange={(e) => p.onChange(e.target.value)}
      onCopy={(e) => {
        const t = e.currentTarget
        if (p.onCopyEmpty && t.selectionStart === t.selectionEnd) {
          e.clipboardData.setData('text/plain', p.onCopyEmpty())
          e.preventDefault()
        }
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && p.onEnter) {
          e.preventDefault()
          p.onEnter()
        } else if (e.key === 'Escape' && p.onEscape) {
          e.stopPropagation()
          p.onEscape()
        }
      }}
    />
  )
}
