import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { shown, tr } from '../../shared/i18n'
import { tips } from '../../shared/merge'
import { type Row, graph, lineOf } from '../../shared/tree'
import type { Doc, VersionStatus } from '../../shared/types'
import { Icon, type SymbolName } from '../icon'
import { awake, leaving, still } from '../motion'
import { openPdf } from '../pdf'
import { LAYOUT, attempt, basis, comparable, comparisonOf, cycleTheme, doneOf, endCompare, foldPicked, get, gistOf, goRow, headOf, isHere, mergePicked, nameOf, pick, roundGist, roundKey, roundName, rowNow, rowsIn, set, settled, spanOf, startCompare, stepsIn, tipOf, toggleRound, trailOf, useApp, useFolder, versionOf, versionsOf } from '../state'
import { Files } from './Files'
import { Grip } from './Grip'
import { Who } from './Who'
import { GrowText, IconButton, Spinner, stamp } from './controls'
import { leave } from './panes'

export function Sidebar() {
  const { folder, on, doc, codex, height } = useApp(useShallow((s) => ({ folder: s.folder, on: s.sidebar, doc: s.saved, codex: s.codex, height: s.settings?.layout?.versions })))
  const box = useRef<HTMLDivElement>(null)
  if (!folder) return null
  return (
    <aside ref={awake} className={`sidebar glass ${on ? '' : 'away'}`} inert={!on}>
      <div className="bar">
        <IconButton command="sidebar" icon="sidebar.left" label={tr('Hide Sidebar', '隐藏边栏', '隱藏側邊欄')} onClick={() => set({ sidebar: false })} />
      </div>
      <button className="folder" data-command="open" aria-haspopup="menu" onClick={() => void useFolder(window.api.folderMenu())}>
        <Icon name="folder" size={0.86} />
        <span>{folder.name}</span>
        <Icon name="chevron.up.chevron.down" size={0.6} />
      </button>
      <Files folder={folder} current={doc && `${doc.root}/${doc.pdfPath}`} />
      {doc && (
        <>
          <Grip
            edge="top"
            label={tr('Versions height', '版本区高度', '版本區高度')}
            size={() => box.current!.clientHeight}
            range={() => [96, Math.min(box.current!.scrollHeight, box.current!.parentElement!.clientHeight - 330)]}
            onSize={(versions) => ({ versions })}
          />
          <div className="versions" ref={box} style={height ? { maxHeight: `min(${height}px, 100% - 330px)` } : undefined}>
            <Tree key={doc.id} doc={doc} />
          </div>
          <Picked doc={doc} />
        </>
      )}
      <div className="foot">
        <button className="account" data-command="settings" onClick={() => set({ sheet: 'settings', page: 'codex' })}>
          <span className="avatar">{codex?.email?.[0]?.toUpperCase() ?? <Icon name="gearshape" size={0.8} />}</span>
          <span>Codex</span>
          {codex?.status === 'ready' && codex.usage[0] ? <Ring percent={100 - codex.usage[0].percent} /> : null}
          {codex?.status === 'starting' ? <Spinner /> : null}
          {codex && ['signedOut', 'missing', 'error'].includes(codex.status) ? <em>{codex.status === 'signedOut' ? tr('Sign In', '登录', '登入') : tr('Not connected', '未连接', '未連線')}</em> : null}
        </button>
        <UpdateButton />
        <IconButton icon="puzzlepiece.extension" label={tr('Skills', 'Skill', 'Skill')} size={0.86} onClick={() => set({ sheet: 'skills' })} />
        <Theme />
      </div>
      <Grip edge="right" label={tr('Sidebar width', '边栏宽度', '側邊欄寬度')} size={() => get().settings?.layout?.sidebar ?? LAYOUT.sidebar} range={() => [208, Math.min(560, innerWidth * 0.4)]} onSize={(sidebar) => ({ sidebar })} />
    </aside>
  )
}

/** 选中几个版本后：比较、合并，或归成一组。 */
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
  const inLine = !!lineOf(versionsOf(doc), picked.map((id) => headOf(doc, id)))
  const merge = () => {
    if (busy || (!note.trim() && heads.length < 2)) return
    setBusy(true)
    void mergePicked(note.trim()).finally(() => setBusy(false))
  }
  return (
    <div ref={leaving} className="dock picked" role="group" aria-label={tr('Selected versions', '所选版本', '所選版本')}>
      <GrowText value={note} placeholder={tr('Merge instructions', '合并要求', '合併要求')} onChange={setNote} onEnter={merge} />
      <div className="actions">
        <button className="pill" aria-pressed={comparing} title={comparing ? undefined : tr('Show how these versions differ', '看这几个版本有什么不同', '看這幾個版本有什麼不同')} onClick={() => (comparing ? endCompare() : void startCompare())}>{comparing ? tr('Done', '结束比较', '結束比較') : tr('Compare', '比较', '比較')}</button>
        <button
          className="primary"
          disabled={busy || (!note.trim() && heads.length < 2)}
          title={heads.length < 2 ? tr(`${nameOf(doc, heads[0])} already includes the others`, `${nameOf(doc, heads[0])} 已包含其余版本`, `${nameOf(doc, heads[0])} 已包含其餘版本`) : tr('Combine these versions into a new one', '把这几个版本合成一个新版本', '把這幾個版本合成一個新版本')}
          onClick={merge}
        >
          {tr('Merge', '合并', '合併')}
        </button>
        <IconButton icon="rectangle.stack" label={inLine ? tr('Group', '归成一组', '組成群組') : tr('Only versions in a row can be grouped', '前后相接的版本才能归成一组', '前後相接的版本才能組成群組')} size={0.84} disabled={!inLine} onClick={() => void foldPicked()} />
      </div>
    </div>
  )
}

/** 新版已经下载好，点一下换上。 */
function UpdateButton() {
  const u = useApp((s) => s.update)
  if (u?.status !== 'ready' && u?.status !== 'manual') return null
  return <button className="pill main" title={tr(`Update to ${u.version}`, `更新到 ${u.version}`, `更新到 ${u.version}`)} onClick={() => void attempt(window.api.installUpdate())}>{tr('Update', '更新', '更新')}</button>
}

/** 点击依次切换：自动、深色、浅色。 */
function Theme() {
  const theme = useApp((s) => s.settings?.theme)
  const [icon, name]: [SymbolName, string] = theme === 'dark' ? ['moon', tr('Dark', '深色', '深色')] : theme === 'light' ? ['sun.max', tr('Light', '浅色', '淺色')] : ['circle.lefthalf.filled', tr('Auto', '自动', '自動')]
  return <IconButton icon={icon} label={tr(`Appearance: ${name}`, `外观：${name}`, `外觀：${name}`)} size={0.86} onClick={() => void cycleTheme()} />
}

function Ring({ percent }: { percent: number }) {
  const c = 2 * Math.PI * 7
  return (
    <svg className="ring" viewBox="0 0 18 18" aria-label={tr(`${percent}% left`, `剩余 ${percent}%`, `剩餘 ${percent}%`)}>
      <circle cx="9" cy="9" r="7" />
      <circle cx="9" cy="9" r="7" strokeDasharray={`${(c * percent) / 100} ${c}`} className={percent < 15 ? 'low' : ''} />
    </svg>
  )
}

/** 各种行的高度：两行字的、只有名字的、一组里面的。 */
const FULL = 48
const PLAIN = 36
const WITHIN = 32
/** 一组的卡片和下一行之间多空一点，叠在后面的那层从这里露出来。 */
const GAP = 8
/** 展开的卡片里，各版离边多远；卡片和上一行也空这么多。 */
const EDGE = 4
/** 轨道的间隔；挤不下时最多缩到 NARROW。 */
const LANE = 16
const NARROW = 9

function Tree({ doc }: { doc: Doc }) {
  const { going, picked, editing, unfolded, whole, width } = useApp(useShallow((s) => ({ going: s.going, picked: s.picked, editing: s.renaming, unfolded: s.unfolded, whole: s.compare?.whole ?? null, width: s.settings?.layout?.sidebar ?? LAYOUT.sidebar })))
  const versions = versionsOf(doc)
  const current = headOf(doc, doc.current)
  const local = headOf(doc, doc.synced)
  const rows = useMemo(() => rowsIn(doc, unfolded, whole), [versions, current, unfolded, whole])
  const { lane, lanes, edges } = useMemo(() => graph(versions, rows), [versions, rows])
  const trail = useMemo(() => trailOf(doc), [versions, current])
  // 每行的上沿与高度
  const { tops, highs, total } = useMemo(() => {
    const tops: number[] = []
    let total = 0
    const highs = rows.map((r, i) => {
      const high = r.kind === 'round' ? FULL : r.within ? WITHIN : gistOf(doc, r.v) ? FULL : PLAIN
      if (r.kind === 'round' && rows[i - 1]?.kind === 'version' && !within(rows[i - 1])) total += EDGE
      tops.push(total)
      total += high
      // 卡片到这里为止；展开的，框的下沿也留一点
      if (r.kind === 'round' ? !r.open : r.within && !within(rows[i + 1])) total += r.kind === 'round' ? GAP : GAP + EDGE
      return high
    })
    return { tops, highs, total }
  }, [rows])
  // 边栏拉宽后，分支多时轨道也随之展开
  const step = Math.min(LANE, Math.max(NARROW, Math.max(64, width - 184) / Math.max(1, lanes - 1)))
  const x = (i: number) => 16 + lane[i] * step
  const y = (i: number) => tops[i] + highs[i] / 2
  const indent = 16 + (lanes - 1) * step + 16
  const lines = edges
    .map((e) => ({
      id: `${e.from} ${e.to}`,
      on: e.pairs.some(([a, b]) => trail.has(a) && trail.has(b)),
      d: e.joins ? join(x(e.from), y(e.from), x(e.to), y(e.to), e.aside ? step / 2 : 0) : branch(x(e.from), y(e.from), x(e.to), y(e.to))
    }))
    .sort((a, b) => Number(a.on) - Number(b.on))
  // 打开论文或换到别的版本时，让它在眼前；刚展开的一组也是
  const list = useRef<HTMLUListElement>(null)
  const opened = useRef<string | null>(null)
  /** 让第 a 到第 b 行都在眼前；放不下时先看得到第 a 行。行可能还在移动，按它们要去的位置算。 */
  const bring = (a: number, b: number, smooth: boolean) => {
    const box = list.current?.closest('.versions')
    if (!box || a < 0) return
    const start = list.current!.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    const top = Math.min(start + tops[a] - 12, Math.max(box.scrollTop, start + tops[b] + highs[b] + 12 - box.clientHeight))
    if (Math.abs(top - box.scrollTop) > 1) box.scrollTo({ top, behavior: smooth && !still() ? 'smooth' : 'auto' })
  }
  const seen = useRef('')
  useLayoutEffect(() => {
    const at = rows.findIndex((r) => isHere(r, current, whole))
    bring(at, at, seen.current === doc.id)
    seen.current = doc.id
  }, [doc.id, current, whole])
  const show = () => {
    const key = opened.current
    opened.current = null
    const at = rows.findIndex((r) => r.kind === 'round' && r.key === key && r.open)
    const r = rows[at]
    if (r?.kind === 'round') bring(at, at + r.ids.length, true)
  }
  const packed = rows.some((r) => r.kind === 'round')
  const now = rows[rowNow(rows, going, current, whole)]
  /** 指着一行时先在后台打开它的 PDF，点下去就有。 */
  const soon = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const warm = (id: string | undefined) => {
    clearTimeout(soon.current)
    const v = versionOf(doc, id)
    const { pdf } = v ? basis(doc, comparable(doc, v) ? versionOf(doc, v.parentId)! : v) : { pdf: null }
    if (pdf) soon.current = setTimeout(() => void openPdf(doc.id, pdf).catch(() => {}), 80)
  }
  return (
    <div ref={awake} className={`tree ${picked.length ? 'picking' : ''} ${packed ? 'packed' : ''}`} style={{ height: total }} onTransitionEnd={(e) => e.target === e.currentTarget && show()}>
      {rows.map((r, i) => {
        // 一组是一张卡片：收起时后面叠着一层，展开后框住里面的各版
        if (r.kind !== 'round') return null
        const end = r.open ? i + r.ids.length : i
        return <div key={r.key} className={`pack ${r.open ? 'open' : ''}`} style={{ transform: `translateY(${tops[i]}px)`, height: tops[end] + highs[end] - tops[i] + (r.open ? EDGE : 0) }} />
      })}
      <svg width={indent} height={total}>
        {lines.map((e) => <path key={e.id} style={{ d: `path("${e.d}")` }} className={e.on ? 'trail' : ''} />)}
        {rows.map((r, i) => {
          if (r.kind === 'round' && r.open) return null
          const ids = r.kind === 'round' ? r.ids : [r.v.id]
          const id = ids.at(-1)!
          const { status } = versionOf(doc, tipOf(doc, id))!
          const here = r === now
          const look = { className: `node ${ids.some((id) => trail.has(id)) ? 'trail' : ''} ${here ? 'current' : ''} ${status}` }
          // 一个版本是圆点，收起来的一组是胶囊
          return r.kind === 'round' ? <rect key={r.key} {...look} style={{ x: x(i) - 4.5, y: y(i) - 9 } as any} width={9} height={18} rx={4.5} /> : <circle key={id} {...look} style={{ cx: x(i), cy: y(i), r: here ? 5.5 : 4.5 }} />
        })}
      </svg>
      <ul ref={list} style={{ height: total }}>
        {rows.map((r, i) => {
          const place = { height: highs[i], transform: `translateY(${tops[i]}px)` }
          if (r.kind === 'round') {
            const { key, ids, open } = r
            const name = roundName(doc, key)
            const usable = spanOf(doc, key)?.[1]
            const state = versionOf(doc, tipOf(doc, ids.at(-1)!))!.status
            if (editing === roundKey(key))
              return <li key={`round ${key}`} style={place} className="round"><Rename name={name} indent={indent} onDone={(to) => to !== name && void attempt(window.api.nameRound(doc.id, key, to))} /></li>
            const toggle = () => {
              if (!open) opened.current = key
              toggleRound(key, ids, open)
            }
            return (
              <li key={`round ${key}`} style={place} className={`round ${!open && usable && picked.includes(usable) ? 'on' : ''}`}>
                <button
                  style={{ paddingLeft: indent }}
                  aria-current={r === now}
                  onPointerEnter={() => warm(ids[0])}
                  onPointerLeave={() => clearTimeout(soon.current)}
                  onClick={(e) => (e.metaKey || e.shiftKey ? usable && settled(() => pick(usable, e.shiftKey)) : leave(() => void goRow(r)))}
                  onDoubleClick={() => set({ renaming: roundKey(key) })}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    leave(() => void attempt(window.api.roundMenu(doc.id, key)).then((x) => x === 'rename' && set({ renaming: roundKey(key) })))
                  }}
                >
                  <span className="name">{!open && ids.includes(local) && <Local doc={doc} old={doneOf(doc, local) !== doc.synced} />}{name}</span>
                  <Who ids={ids.flatMap((id) => stepsIn(doc, id)).map((v) => v.author)} />
                  {!open && state !== 'ready' && <State status={state} />}
                  <span className="gist">{roundGist(doc, key)}</span>
                </button>
                {!open && usable && <Tick name={name} on={picked.includes(usable)} onClick={() => settled(() => pick(usable))} />}
                <button className="toggle" aria-expanded={open} aria-label={open ? tr('Collapse', '收起', '收起') : tr(`Show ${ids.length} versions`, `展开 ${ids.length} 个版本`, `展開 ${ids.length} 個版本`)} onClick={() => leave(() => settled(toggle))}>
                  <Icon name="chevron.right" size={0.62} />
                </button>
              </li>
            )
          }
          const { v } = r
          const gist = gistOf(doc, v)
          const last = versionOf(doc, tipOf(doc, v.id))!
          const done = doneOf(doc, v.id)
          return <li key={v.id} ref={leaving} style={place} className={`${r.within ? 'within' : ''} ${picked.includes(done) ? 'on' : ''}`}>
            {editing === v.id ? (
              <Rename name={shown(v.name)} indent={indent} onDone={(name) => void attempt(window.api.renameVersion(doc.id, v.id, name))} />
            ) : (
              <button
                style={{ paddingLeft: r.within ? indent - EDGE : indent }}
                aria-current={r === now}
                onPointerEnter={() => warm(last.id)}
                onPointerLeave={() => clearTimeout(soon.current)}
                className={v.status === 'conflict' ? 'asking' : ''}
                onClick={(e) => (e.metaKey || e.shiftKey ? settled(() => pick(done, e.shiftKey)) : leave(() => void goRow(r)))}
                onDoubleClick={() => set({ renaming: v.id })}
                onContextMenu={(e) => {
                  e.preventDefault()
                  leave(() => void attempt(window.api.versionMenu(doc.id, v.id)).then((r) => r === 'rename' && set({ renaming: v.id })))
                }}
              >
                <span className="name">{v.id === local && <Local doc={doc} old={done !== doc.synced} />}{shown(v.name)}</span>
                {v.parentId && <Who ids={stepsIn(doc, v.id).map((x) => x.author)} />}
                {v.status !== 'ready' ? <State status={v.status} /> : !r.within && <time>{stamp(last.createdAt)}</time>}
                {gist && <span className="gist">{gist}</span>}
              </button>
            )}
            {versionOf(doc, done)!.status === 'ready' && versions.length > 1 && editing !== v.id && (
              <Tick name={shown(v.name)} on={picked.includes(done)} onClick={() => settled(() => pick(done))} />
            )}
          </li>
        })}
      </ul>
    </div>
  )
}

const within = (r?: Row) => r?.kind === 'version' && !!r.within

/** 本地的 TeX 是这一版；old 是后来又改过，还没有写进去，淡一些。 */
export function Local({ doc, old = false }: { doc: Doc; old?: boolean }) {
  if (!doc.main) return null
  const label = old ? tr('Local TeX, before the latest edits', '本地 TeX，在最近的修改之前', '本機 TeX，在最近的修改之前') : tr('Local TeX', '本地 TeX', '本機 TeX')
  return <span className={`local ${old ? 'old' : ''}`} role="img" aria-label={label} title={label}><Icon name="doc.plaintext" size={0.7} /></span>
}

export function State({ status }: { status: VersionStatus }) {
  if (status === 'writing' || status === 'compiling') return <Spinner size={12} />
  return status === 'failed' ? <Icon name="exclamationmark.triangle" size={0.7} /> : <Icon name="questionmark.circle" size={0.8} />
}

const Tick = ({ name, on, onClick }: { name: string; on: boolean; onClick: () => void }) => (
  <button className="tick" role="checkbox" aria-checked={on} aria-label={tr(`Select ${name}`, `选择 ${name}`, `選擇 ${name}`)} onClick={onClick}>
    <Icon name="checkmark" size={0.6} />
  </button>
)

function Rename({ name, indent, onDone }: { name: string; indent: number; onDone: (name: string) => void }) {
  return (
    <input
      autoFocus
      defaultValue={name}
      style={{ marginLeft: indent }}
      aria-label={tr('Name', '名称', '名稱')}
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
