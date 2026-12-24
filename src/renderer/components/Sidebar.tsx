import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { many, shown, tr } from '../../shared/i18n'
import { tips } from '../../shared/merge'
import { type Row, graph, lineOf, roundKey, rowsOf } from '../../shared/tree'
import type { Doc, VersionStatus } from '../../shared/types'
import { Icon, type SymbolName } from '../icon'
import { LAYOUT, attempt, comparisonOf, cycleTheme, endCompare, foldPicked, get, goRound, goVersion, lineageOf, mergePicked, nameOf, pick, roundName, set, startCompare, toggleRound, useApp, useFolder, versionOf } from '../state'
import { Files } from './Files'
import { Grip } from './Grip'
import { GrowText, IconButton, Spinner, stamp } from './controls'
import { leave } from './panes'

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

/** 选中几个版本后：比较、合并，或折成一组。 */
function Picked({ doc }: { doc: Doc }) {
  const { picked, comparing } = useApp(useShallow((s) => ({ picked: s.picked, comparing: !!comparisonOf(s) })))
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
  const inLine = !!lineOf(doc.versions, picked)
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
        <IconButton icon="rectangle.stack" label={inLine ? tr('Group', '折成一组') : tr('Only versions in a row can be grouped', '前后相接的版本才能折成一组')} size={0.84} disabled={!inLine} onClick={() => void foldPicked()} />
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
  const { picked, editing, unfolded, whole, width } = useApp(useShallow((s) => ({ picked: s.picked, editing: s.renaming, unfolded: s.unfolded, whole: s.compare?.whole ?? null, width: s.settings?.layout?.sidebar ?? LAYOUT.sidebar })))
  const rows = useMemo(() => rowsOf(doc.versions, doc.current, new Set(unfolded), whole), [doc.versions, doc.current, unfolded, whole])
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
  }, [doc.id, doc.current, whole])
  const stateOf = (id: string) => versionOf(doc, id)!.status
  const fold = (run: string[], open: boolean) => set({ unfolded: open ? unfolded.filter((id) => !run.includes(id)) : [...unfolded, ...run] })
  return (
    <div className={`tree ${picked.length ? 'picking' : ''}`} style={{ height: tops.at(-1) }}>
      {rows.map((r, i) => {
        // 一组的标题和它下面的几版连成一块
        if (r.kind !== 'round') return null
        let end = i + 1
        while (end < rows.length && inside(rows[end], r.ids)) end++
        return end > i + 1 ? <div key={r.ids[0]} className="round-block" style={{ top: 10 + tops[i], height: tops[end] - tops[i] }} /> : null
      })}
      <svg width={indent} height={tops.at(-1)}>
        {lines.map((e) => <path key={e.id} d={e.d} className={e.on ? 'trail' : ''} />)}
        {rows.map((r, i) =>
          r.kind === 'version' ? (
            <circle key={r.v.id} cx={x(i)} cy={y(i)} r={r.v.id === doc.current && !whole ? 5.5 : 4.5} className={`${trail.has(r.v.id) ? 'trail' : ''} ${r.v.id === doc.current && !whole ? 'current' : ''} ${r.v.status}`} />
          ) : r.open ? null : r.kind === 'round' ? (
            <rect key={r.ids[0]} x={x(i) - 4.5} y={y(i) - 9} width={9} height={18} rx={4.5} className={`${r.ids.some((id) => trail.has(id)) ? 'trail' : ''} ${whole === r.ids[0] ? 'current' : ''} ${stateOf(r.ids.at(-1)!)}`} />
          ) : (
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
          if (r.kind === 'round') {
            const [first, last] = [r.ids[0], r.ids.at(-1)!]
            const usable = doc.versions.findLast((v) => r.ids.includes(v.id) && v.status === 'ready')?.id
            const alone = !r.open && !rows.some((x) => x.kind === 'version' && x.v.id === last)
            const state = stateOf(last)
            return (
              <li key={`round ${first}`} style={{ height: ROW }} className={`round ${alone && usable && picked.includes(usable) ? 'on' : ''}`}>
                {editing === roundKey(first) ? (
                  <Rename name={roundName(doc, r.ids)} indent={indent} onDone={(name) => name !== roundName(doc, r.ids) && void attempt(window.api.nameRound(doc.id, first, name))} />
                ) : (
                  <button
                    style={{ paddingLeft: indent }}
                    aria-current={whole === first}
                    onClick={(e) => (e.metaKey || e.shiftKey ? usable && pick(usable, e.shiftKey) : leave(() => (usable ? void goRound(first) : toggleRound(r.ids, r.open))))}
                    onDoubleClick={() => set({ renaming: roundKey(first) })}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      void attempt(window.api.roundMenu(doc.id, first)).then((x) => x === 'rename' && set({ renaming: roundKey(first) }))
                    }}
                  >
                    <span>{roundName(doc, r.ids)}</span>
                    {alone && state !== 'ready' ? <State status={state} /> : <small>{tr(many(r.ids.length, 'edit'), `${r.ids.length} 次修改`)}</small>}
                  </button>
                )}
                {alone && usable && editing !== roundKey(first) && <Tick name={roundName(doc, r.ids)} on={picked.includes(usable)} onClick={() => pick(usable)} />}
                {editing !== roundKey(first) && (
                  <button className="toggle" aria-expanded={r.open} aria-label={r.open ? tr('Collapse', '收起') : tr('Expand', '展开')} onClick={() => leave(() => toggleRound(r.ids, r.open))}>
                    <Icon name="chevron.right" size={0.56} />
                  </button>
                )}
              </li>
            )
          }
          const { v } = r
          return <li key={v.id} style={{ height: ROW }} className={picked.includes(v.id) ? 'on' : ''}>
            {editing === v.id ? (
              <Rename name={shown(v.name)} indent={indent} onDone={(name) => void attempt(window.api.renameVersion(doc.id, v.id, name))} />
            ) : (
              <button
                style={{ paddingLeft: indent }}
                aria-current={v.id === doc.current && !whole}
                className={v.status === 'conflict' ? 'asking' : ''}
                onClick={(e) => (e.metaKey || e.shiftKey ? pick(v.id, e.shiftKey) : leave(() => void goVersion(v.id)))}
                onDoubleClick={() => set({ renaming: v.id })}
                onContextMenu={(e) => {
                  e.preventDefault()
                  void attempt(window.api.versionMenu(doc.id, v.id)).then((r) => r === 'rename' && set({ renaming: v.id }))
                }}
              >
                <span>{shown(v.name)}</span>
                {v.status === 'ready' ? <time>{stamp(v.createdAt)}</time> : <State status={v.status} />}
              </button>
            )}
            {v.status === 'ready' && doc.versions.length > 1 && editing !== v.id && (
              <Tick name={shown(v.name)} on={picked.includes(v.id)} onClick={() => pick(v.id)} />
            )}
          </li>
        })}
      </ul>
    </div>
  )
}

/** 这一行是不是组里的一版。 */
const inside = (r: Row, ids: string[]) => r.kind === 'version' && ids.includes(r.v.id)

function State({ status }: { status: VersionStatus }) {
  if (status === 'writing' || status === 'compiling') return <Spinner size={12} />
  return status === 'failed' ? <Icon name="exclamationmark.triangle" size={0.7} /> : <Icon name="questionmark.circle" size={0.8} />
}

const Tick = ({ name, on, onClick }: { name: string; on: boolean; onClick: () => void }) => (
  <button className="tick" role="checkbox" aria-checked={on} aria-label={tr(`Select ${name}`, `选择 ${name}`)} onClick={onClick}>
    <Icon name="checkmark" size={0.6} />
  </button>
)

function Rename({ name, indent, onDone }: { name: string; indent: number; onDone: (name: string) => void }) {
  return (
    <input
      autoFocus
      defaultValue={name}
      style={{ marginLeft: indent }}
      aria-label={tr('Name', '名称')}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => {
        set({ renaming: null })
        onDone(e.currentTarget.value)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = name
          e.currentTarget.blur()
        }
      }}
    />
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
