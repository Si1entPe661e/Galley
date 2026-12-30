import { useCallback, useEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { tr } from '../../shared/i18n'
import { commands } from '../../shared/shortcuts'
import type { Tab } from '../../shared/types'
import { awake, leaving, still } from '../motion'
import { attempt, closeOthers, closeTab, docAt, goTab, openPdfs, tabNow, useApp } from '../state'
import { Beside, Middle } from './Middle'
import { IconButton, Spinner } from './controls'

/** 所在的文件夹和名称；都是 PDF，不写扩展名。 */
const cut = (path: string) => path.replace(/\.pdf$/i, '').split('/').slice(-2)

/** 打开着的几篇论文，一篇一页。 */
export function Tabs() {
  const { tabs, now, going, progress, done } = useApp(useShallow((s) => ({ tabs: s.tabs, now: tabNow(s), going: s.going?.to, progress: s.progress, done: s.done })))
  const names = tabs.map((t) => cut(t.path)[1])
  return (
    <nav className="tabs">
      <ul ref={awake} role="tablist" aria-label={tr('Tabs', '标签页', '標籤頁')}>
        {tabs.map((t, i) => {
          const id = docAt.get(t.path) ?? ''
          return <One key={t.path} tab={t} name={names[i]} folder={names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? '' : cut(t.path)[0]} on={t.path === now} going={t.path === going} busy={progress.some((p) => p.doc === id)} news={done.includes(id)} />
        })}
      </ul>
      <IconButton command="tabNew" icon="plus" label={commands().tabNew.label} size={0.7} onClick={() => void openPdfs()} />
    </nav>
  )
}

/** folder 是同名的有几个时，用来分清的文件夹。 */
function One({ tab, name, folder, on, going, busy, news }: { tab: Tab; name: string; folder: string; on: boolean; going: boolean; busy: boolean; news: boolean }) {
  const { path } = tab
  const own = useRef<HTMLLIElement>(null)
  const box = useCallback((e: HTMLLIElement | null) => ((own.current = e), leaving(e)), [])
  useEffect(() => void (on && own.current!.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: still() ? 'auto' : 'smooth' })), [on])
  // 窗口变窄时，正看着的这一页仍在眼前
  useEffect(() => {
    if (!on) return
    let first = true
    const ro = new ResizeObserver(() => (first ? (first = false) : own.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })))
    ro.observe(own.current!.parentElement!)
    return () => ro.disconnect()
  }, [on])
  const menu = async () => {
    const picked = await attempt(window.api.tabMenu(path, useApp.getState().tabs.length > 1))
    if (picked) void (picked === 'close' ? closeTab(path) : closeOthers(path))
  }
  return (
    <li ref={box} onAuxClick={(e) => e.button === 1 && void closeTab(path)} onContextMenu={(e) => (e.preventDefault(), void menu())}>
      <button role="tab" aria-selected={on} aria-busy={going} aria-label={folder ? `${folder}/${name}` : name} title={path} onClick={() => on || void goTab(tab)}>
        <Middle>{name}</Middle>
        {folder && <Beside>{folder}</Beside>}
        {busy ? <Spinner size={11} /> : news && <i className="mark" />}
      </button>
      <IconButton className="shut" icon="xmark" label={commands().tabClose.label} size={0.5} onClick={() => void closeTab(path)} />
    </li>
  )
}
