import { type ReactNode, useCallback, useEffect, useRef } from 'react'
import { tr } from '../../shared/i18n'
import { Before, awake, grow, leaving } from '../motion'
import { set } from '../state'
import { IconButton } from './controls'

const close = () => set({ sheet: null })

/** 居中的面板。打开时接管焦点，Esc 只关上它自己，关上后焦点回到原处。stage 变了时，面板的高度跟着内容变过去。 */
export function Sheet({ title, heading = title, className = '', stage = '', children }: { title: string; heading?: string; className?: string; stage?: string; children: ReactNode }) {
  const box = useRef<HTMLElement | null>(null)
  const live = useCallback((e: HTMLElement | null) => ((box.current = e), awake(e)), [])
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null
    box.current!.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.stopImmediatePropagation()
      close()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      from?.focus({ preventScroll: true })
    }
  }, [])
  return (
    <div ref={leaving} className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <Before on={stage} measure={() => box.current!.offsetHeight} play={(h) => grow(box.current!, h)} />
      <section ref={live} className={`sheet glass ${className}`} role="dialog" aria-label={title} tabIndex={-1}>
        <header>
          <h2>{heading}</h2>
          <IconButton icon="xmark" label={tr('Close', '关闭', '關閉')} size={0.72} onClick={close} />
        </header>
        {children}
      </section>
    </div>
  )
}
