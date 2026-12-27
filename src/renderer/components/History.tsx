import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { many, tr } from '../../shared/i18n'
import type { Doc, Version } from '../../shared/types'
import { awake, leaving, onResize } from '../motion'
import { attempt, comparisonOf, covered, get, goStep, groupingOf, nameOf, pendingOf, revertTo, set, stepGist, stepsIn, useApp } from '../state'
import { Local, State } from './Sidebar'
import { Who } from './Who'
import { IconButton, stamp } from './controls'
import { leave } from './panes'

/** 正在看的版本改过几次，才有历史。 */
export const HistoryWindow = () => {
  const { doc, on } = useApp(useShallow((s) => ({ doc: s.saved, on: s.history && !comparisonOf(s) })))
  return doc && on && stepsIn(doc, doc.current).length > 1 ? <History doc={doc} /> : null
}

const keep = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))

/** 一个版本在原地改过的每一次，最近的在最上面。点一行只是看；恢复会在最上面再添一次，后面的都还在。 */
function History({ doc }: { doc: Doc }) {
  const all = stepsIn(doc, doc.current)
  const last = all.findLast((v) => v.status === 'ready')
  const busy = ['writing', 'compiling'].includes(all.at(-1)!.status)
  const aside = useApp(covered)
  const [at, setAt] = useState([0, 0])
  const from = useRef<{ x: number; y: number; at: number[] } | null>(null)
  const box = useRef<HTMLElement | null>(null)
  const ref = useCallback((e: HTMLElement | null) => ((box.current = e), leaving(e)), [])
  /** 放到这里；拖到哪里、页面区变成多大，都整个留在里面。 */
  const put = (x: number, y: number) => {
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight, offsetParent: room } = box.current!
    const next = [keep(x, 8 - offsetLeft, room!.clientWidth - offsetLeft - offsetWidth - 8), keep(y, 0, room!.clientHeight - offsetTop - offsetHeight - 8)]
    setAt((at) => (next.every((n, i) => n === at[i]) ? at : next))
  }
  const again = useRef(() => {})
  again.current = () => put(at[0], at[1])
  useEffect(() => onResize([box.current!, box.current!.offsetParent!], () => again.current()), [])
  // 打开时接管焦点，关上后回到原处
  useLayoutEffect(() => {
    const el = box.current!
    const was = document.activeElement as HTMLElement | null
    el.focus({ preventScroll: true })
    return () => void (el.contains(document.activeElement) && was?.focus({ preventScroll: true }))
  }, [])
  useEffect(() => {
    // 先收起别的，最后才关它
    const onKey = (e: KeyboardEvent) => {
      const s = get()
      if (e.key === 'Escape' && !e.isComposing && !covered(s) && !s.sheet && !s.note && !groupingOf(s) && s.picked.length < 2 && !(e.target as Element).closest?.('input, textarea')) set({ history: false })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  return (
    <section ref={ref} className={`history glass ${aside ? 'aside' : ''}`} inert={aside} role="dialog" aria-label={tr('History', '历史', '歷史記錄')} tabIndex={-1} style={{ translate: `${at[0]}px ${at[1]}px` }}>
      <header
        onPointerDown={(e) => {
          if (e.button || (e.target as Element).closest('button')) return
          e.currentTarget.setPointerCapture(e.pointerId)
          from.current = { x: e.clientX, y: e.clientY, at }
        }}
        onPointerMove={({ clientX, clientY }) => {
          const f = from.current
          if (f) put(f.at[0] + clientX - f.x, f.at[1] + clientY - f.y)
        }}
        onLostPointerCapture={() => (from.current = null)}
      >
        <h2>{nameOf(doc, doc.current)}</h2>
        <IconButton icon="xmark" label={tr('Close', '关闭', '關閉')} size={0.66} onClick={() => set({ history: false })} />
      </header>
      <ul ref={awake} className="rows">
        {all.map((v, i) => {
          const waiting = pendingOf(v).length
          return (
            <li key={v.id}>
              <button className={`row ${v.id === doc.current ? 'open' : ''}`} aria-current={v.id === doc.current || undefined} onClick={() => leave(() => void goStep(v.id))}>
                <span className="number">{i + 1}</span>
                <Who ids={[v.author]} />
                <span className="body"><strong>{v.id === doc.synced && <Local doc={doc} />}{did(doc, all, v)}</strong></span>
                {waiting > 0 && <span className="count" title={tr(many(waiting, 'comment'), `${waiting} 条批注`, `${waiting} 則註解`)}>{waiting}</span>}
                {v.status === 'ready' ? <time>{stamp(v.createdAt)}</time> : <State status={v.status} />}
              </button>
              {!busy && last && v.status === 'ready' && !alike(v, last) && (
                <button
                  className="pill"
                  aria-label={tr(`Restore ${i + 1}`, `恢复到 ${i + 1}`, `復原到 ${i + 1}`)}
                  onClick={() => {
                    // 恢复以后这个按钮就没有了
                    box.current!.focus({ preventScroll: true })
                    leave(() => void attempt(revertTo(v.id)))
                  }}
                >
                  {tr('Restore', '恢复', '復原')}
                </button>
              )}
            </li>
          )
        }).reverse()}
      </ul>
    </section>
  )
}

/** 这一次做了什么。 */
function did(doc: Doc, all: Version[], v: Version): string {
  const to = all.findIndex((x) => x.id === v.back) + 1
  if (v.back) return to ? tr(`Restored ${to}`, `恢复到 ${to}`, `復原到 ${to}`) : tr('Restored', '恢复', '復原')
  return stepGist(doc, v) || tr('Edited elsewhere', '在别处修改', '在別處修改')
}

/** 内容一样，没有什么可恢复的。 */
const alike = (a: Version, b: Version) => Object.keys({ ...a.sources, ...b.sources }).every((p) => a.sources[p] === b.sources[p])
