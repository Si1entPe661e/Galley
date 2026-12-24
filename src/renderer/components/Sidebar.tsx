import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { many, shown, tr } from '../../shared/i18n'
import { tips } from '../../shared/merge'
import { graph, rowsOf } from '../../shared/tree'
import type { Doc } from '../../shared/types'
import { Icon, type SymbolName } from '../icon'
import { LAYOUT, attempt, cycleTheme, endCompare, get, goVersion, lineageOf, mergePicked, nameOf, pick, set, startCompare, tuckPicked, useApp, useFolder, versionOf } from '../state'
import { Files } from './Files'
import { Grip } from './Grip'
import { GrowText, IconButton, Spinner, stamp } from './controls'

export function Sidebar() {
  const { folder, doc, codex, height } = useApp(useShallow((s) => ({ folder: s.folder, doc: s.saved, codex: s.codex, height: s.settings?.layout?.versions })))
  const box = useRef<HTMLDivElement>(null)
  if (!folder) return null
  return (
    <aside className="sidebar glass">
      <div className="bar">
        <IconButton icon="sidebar.left" label={tr('Hide Sidebar', '隐藏边栏')} onClick={() => set({ sidebar: false })} />
      </div>
      <button className="folder" onClick={() => void useFolder(window.api.folderMenu())}>
        <Icon name="folder" size={0.86} />
        <span>{folder.name}</span>
        <Icon name="chevron.up.chevron.down" size={0.6} />
      </button>
      <Files folder={folder} current={doc && `${doc.root}/${doc.pdfPath}`} />
      {doc && (
        <>
          <Grip
            edge="top"
            label={tr('Versions height', '版本区高度')}
            size={() => box.current!.clientHeight}
            range={() => [96, Math.min(box.current!.scrollHeight, box.current!.parentElement!.clientHeight - 330)]}
            onSize={(versions) => ({ versions })}
          />
          <div className="versions" ref={box} style={height ? { maxHeight: `min(${height}px, 100% - 330px)` } : undefined}>
            <Tree doc={doc} />
          </div>
          <Picked doc={doc} />
        </>
      )}
      <div className="foot">
        <button className="account" onClick={() => set({ sheet: 'settings', page: 'codex' })}>
          <span className="avatar">{codex?.email?.[0]?.toUpperCase() ?? <Icon name="gearshape" size={0.8} />}</span>
          <span>Codex</span>
          {codex?.status === 'ready' && codex.usage[0] ? <Ring percent={100 - codex.usage[0].percent} /> : null}
          {codex?.status === 'starting' ? <Spinner /> : null}
          {codex && ['signedOut', 'missing', 'error'].includes(codex.status) ? <em>{codex.status === 'signedOut' ? tr('Sign In', '登录') : tr('Not connected', '未连接')}</em> : null}
        </button>
        <UpdateButton />
        <IconButton icon="puzzlepiece.extension" label={tr('Skills', 'Skill')} size={0.86} onClick={() => set({ sheet: 'skills' })} />
        <Theme />
      </div>
      <Grip edge="right" label={tr('Sidebar width', '边栏宽度')} size={() => get().settings?.layout?.sidebar ?? LAYOUT.sidebar} range={() => [208, Math.min(560, innerWidth * 0.4)]} onSize={(sidebar) => ({ sidebar })} />
    </aside>
  )
}

/** 选中几个版本后：比较，或合并。 */
function Picked({ doc }: { doc: Doc }) {
  const { picked, comparing } = useApp(useShallow((s) => ({ picked: s.picked, comparing: !!s.compare })))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const open = picked.length > 1
  useEffect(() => {
    if (!open) return setNote('')
    // 先收起打开的方案，再结束选择
    const onKey = (e: KeyboardEvent) => {
      const s = get()
      if (e.key === 'Escape' && !e.isComposing && !s.open && !s.sheet && !s.chatOpen && !s.draft) endCompare()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])
  if (!open) return null
  const heads = tips(doc.versions, picked)
  const merge = () => {
    if (busy || (!note.trim() && heads.length < 2)) return
    setBusy(true)
    void mergePicked(note.trim()).finally(() => setBusy(false))
  }
  return (
    <div className="dock picked" role="group" aria-label={tr('Selected versions', '所选版本')}>
      <GrowText value={note} placeholder={tr('Merge instructions', '合并要求')} onChange={setNote} onEnter={merge} />
      <div className="actions">
        <button className="pill" aria-pressed={comparing} onClick={() => (comparing ? endCompare() : void startCompare())}>{comparing ? tr('Done', '结束比较') : tr('Compare', '比较')}</button>
        <button
          className="primary"
          disabled={busy || (!note.trim() && heads.length < 2)}
          title={heads.length < 2 ? tr(`${nameOf(doc, heads[0])} already includes the others`, `${nameOf(doc, heads[0])} 已包含其余版本`) : undefined}
          onClick={merge}
        >
          {tr('Merge', '合并')}
        </button>
        <IconButton icon="eye.slash" label={tr('Hide', '隐藏')} size={0.84} onClick={() => void tuckPicked()} />
      </div>
    </div>
  )
}

/** 新版已经下载好，点一下换上。 */
function UpdateButton() {
  const u = useApp((s) => s.update)
  if (u?.status !== 'ready' && u?.status !== 'manual') return null
  return <button className="pill main" title={tr(`Update to ${u.version}`, `更新到 ${u.version}`)} onClick={() => void attempt(window.api.installUpdate())}>{tr('Update', '更新')}</button>
}

/** 点击依次切换：自动、深色、浅色。 */
function Theme() {
  const theme = useApp((s) => s.settings?.theme) ?? 'auto'
  const [icon, name] = {
    auto: ['circle.lefthalf.filled', tr('Auto', '自动')],
    dark: ['moon', tr('Dark', '深色')],
    light: ['sun.max', tr('Light', '浅色')]
  }[theme] as [SymbolName, string]
  return <IconButton icon={icon} label={tr(`Appearance: ${name}`, `外观：${name}`)} size={0.86} onClick={() => void cycleTheme()} />
}

function Ring({ percent }: { percent: number }) {
  const c = 2 * Math.PI * 7
  return (
    <svg className="ring" viewBox="0 0 18 18" aria-label={tr(`${percent}% left`, `剩余 ${percent}%`)}>
      <circle cx="9" cy="9" r="7" />
      <circle cx="9" cy="9" r="7" strokeDasharray={`${(c * percent) / 100} ${c}`} className={percent < 15 ? 'low' : ''} />
    </svg>
  )
}

const ROW = 40
/** 收起来的一行矮一些。 */
const FOLD = 30
/** 轨道的间隔；挤不下时最多缩到 NARROW。 */
const LANE = 16
const NARROW = 9

function Tree({ doc }: { doc: Doc }) {
  const { picked, editing, unfolded, width } = useApp(useShallow((s) => ({ picked: s.picked, editing: s.renaming, unfolded: s.unfolded, width: s.settings?.layout?.sidebar ?? LAYOUT.sidebar })))
  const rows = useMemo(() => rowsOf(doc.versions, doc.current, new Set(unfolded)), [doc.versions, doc.current, unfolded])
  const { lane, lanes, edges } = useMemo(() => graph(doc.versions, rows), [doc.versions, rows])
  const trail = useMemo(() => lineageOf(doc, doc.current), [doc.versions, doc.current])
  const tops = useMemo(() => rows.reduce<number[]>((all, r) => [...all, all.at(-1)! + (r.kind === 'fold' ? FOLD : ROW)], [0]), [rows])
  // 边栏拉宽后，分支多时轨道也随之展开
  const step = Math.min(LANE, Math.max(NARROW, Math.max(64, width - 184) / Math.max(1, lanes - 1)))
  const x = (i: number) => 14 + lane[i] * step
  const y = (i: number) => (tops[i] + tops[i + 1]) / 2
  // 收起来的一行画三个点，线停在点的上下两头
  const gap = (i: number) => (rows[i].kind === 'fold' ? 10 : 0)
  const indent = 14 + (lanes - 1) * step + 16
  const lines = edges
    .map((e) => ({
      id: `${e.from} ${e.to}`,
      on: e.pairs.some(([a, b]) => trail.has(a) && trail.has(b)),
      d: e.joins ? join(x(e.from), y(e.from), x(e.to), y(e.to), e.aside ? step / 2 : 0) : branch(x(e.from), y(e.from) + (x(e.from) === x(e.to) ? gap(e.from) : 0), x(e.to), y(e.to) - gap(e.to))
    }))
    .sort((a, b) => Number(a.on) - Number(b.on))
  // 打开论文或换到别的版本时，让它在眼前
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    list.current?.querySelector('li:has([aria-current="true"])')?.scrollIntoView({ block: 'nearest' })
  }, [doc.id, doc.current])
  const fold = (run: string[], open: boolean) => set({ unfolded: open ? unfolded.filter((id) => !run.includes(id)) : [...unfolded, ...run] })
  return (
    <div className={`tree ${picked.length ? 'picking' : ''}`} style={{ height: tops.at(-1) }}>
      <svg width={indent} height={tops.at(-1)}>
        {lines.map((e) => <path key={e.id} d={e.d} className={e.on ? 'trail' : ''} />)}
        {rows.map((r, i) =>
          r.kind === 'version' ? (
            <circle key={r.v.id} cx={x(i)} cy={y(i)} r={r.v.id === doc.current ? 5.5 : 4.5} className={`${trail.has(r.v.id) ? 'trail' : ''} ${r.v.id === doc.current ? 'current' : ''} ${r.v.status}`} />
          ) : r.open ? null : (
            <g key={r.ids[0]} className={`fold ${r.ids.some((id) => trail.has(id)) ? 'trail' : ''}`}>
              {[-5, 0, 5].map((d) => <circle key={d} cx={x(i)} cy={y(i) + d} r={1.4} />)}
            </g>
          )
        )}
      </svg>
      <ul ref={list}>
        {rows.map((r) => {
          if (r.kind === 'fold')
            return (
              <li key={`fold ${r.ids[0]}`} style={{ height: FOLD }}>
                <button className="fold" style={{ paddingLeft: indent }} aria-expanded={r.open} onClick={() => fold(r.run, r.open)}>
                  <span>{tr(many(r.ids.length, 'version'), `${r.ids.length} 个版本`)}</span>
                  <Icon name="chevron.right" size={0.56} />
                </button>
              </li>
            )
          const { v } = r
          return <li key={v.id} style={{ height: ROW }} className={picked.includes(v.id) ? 'on' : ''}>
            {editing === v.id ? (
              <input
                autoFocus
                defaultValue={shown(v.name)}
                style={{ marginLeft: indent }}
                aria-label={tr('Name', '名称')}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => {
                  set({ renaming: null })
                  void attempt(window.api.renameVersion(doc.id, v.id, e.currentTarget.value))
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') {
                    e.currentTarget.value = shown(v.name)
                    e.currentTarget.blur()
                  }
                }}
              />
            ) : (
              <button
                style={{ paddingLeft: indent }}
                aria-current={v.id === doc.current}
                className={v.status === 'conflict' ? 'asking' : ''}
                onClick={(e) => (e.metaKey || e.shiftKey ? pick(v.id, e.shiftKey) : void goVersion(v.id))}
                onDoubleClick={() => set({ renaming: v.id })}
                onContextMenu={(e) => {
                  e.preventDefault()
                  void attempt(window.api.versionMenu(doc.id, v.id)).then((r) => r === 'rename' && set({ renaming: v.id }))
                }}
              >
                <span>{shown(v.name)}</span>
                {v.status === 'writing' || v.status === 'compiling' ? (
                  <Spinner size={12} />
                ) : v.status === 'failed' ? (
                  <Icon name="exclamationmark.triangle" size={0.7} />
                ) : v.status === 'conflict' ? (
                  <Icon name="questionmark.circle" size={0.8} />
                ) : (
                  <time>{stamp(v.createdAt)}</time>
                )}
              </button>
            )}
            {v.status === 'ready' && doc.versions.length > 1 && editing !== v.id && (
              <button className="tick" role="checkbox" aria-checked={picked.includes(v.id)} aria-label={tr(`Select ${shown(v.name)}`, `选择 ${shown(v.name)}`)} onClick={() => pick(v.id)}>
                <Icon name="checkmark" size={0.6} />
              </button>
            )}
          </li>
        })}
      </ul>
    </div>
  )
}

/** 从上级横出，再沿自己的轨道往下。 */
function branch(x0: number, y0: number, x1: number, y1: number) {
  if (x0 === x1) return `M${x0} ${y0}V${y1}`
  const r = Math.min(10, Math.abs(x1 - x0))
  const s = Math.sign(x1 - x0)
  return `M${x0} ${y0}H${x1 - s * r}Q${x1} ${y0} ${x1} ${y0 + r}V${y1}`
}

/** 沿原来的轨道往下，再横着并入。 */
function join(x0: number, y0: number, x1: number, y1: number, aside: number) {
  const at = x0 + aside
  const s = Math.sign(x1 - at) || 1
  const r = Math.min(10, Math.abs(x1 - at))
  const out = aside ? `M${x0} ${y0}Q${at} ${y0} ${at} ${y0 + 10}` : `M${x0} ${y0}`
  return `${out}V${y1 - r}Q${at} ${y1} ${at + s * r} ${y1}H${x1}`
}
