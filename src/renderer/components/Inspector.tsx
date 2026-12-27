import { Fragment, type ReactNode, memo, useCallback, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { beside, many, series, shown, tr } from '../../shared/i18n'
import { askedOf, inOrder, openGroups } from '../../shared/notes'
import { quoted } from '../../shared/sticky'
import { editedCells, tabular, tablesIn } from '../../shared/tables'
import { authorsOf } from '../../shared/people'
import { unset, words } from '../../shared/text'
import type { Annotation, Change, Doc, Progress, Version } from '../../shared/types'
import { LAYOUT, attempt, changed, closeChat, comparable, comparisonOf, covered, get, goRound, goVersion, groupingOf, groupsOf, nameOf, namesOf, numbersOf, openChat, partway, pendingOf, removeNote, revealChange, revealNote, scopesOf, set, startGroup, stayable, stepsIn, submit, tipOf, toggleGrouped, tintOf, useApp, versionOf, wholeName } from '../state'
import { type Title, useTitles } from '../captions'
import { Icon } from '../icon'
import { Before, awake, grow, leaving, still } from '../motion'
import { legible } from '../marks'
import { cutOf } from '../sound'
import { SPECIAL, tidied } from '../spelling'
import { PLAIN, defines, partsOf } from '../../shared/looks'
import { Grip } from './Grip'
import { GroupBody, Grouping, Groups } from './Groups'
import { Legend, LineKey } from './LineKey'
import { TexText, TitleText, render } from './TexText'
import { Who } from './Who'
import { GrowText, IconButton, Segmented, Spinner } from './controls'
import { leave } from './panes'

export function Inspector() {
  const { doc, on, tab, overall, comparing, mix } = useApp(useShallow((s) => ({ doc: s.doc!, on: s.inspector, tab: s.tab, overall: s.overall, comparing: !!comparisonOf(s), mix: s.compare && (s.compare.whole ?? s.compare.ids.join()) })))
  const v = versionOf(doc)!
  const compare = comparable(doc, v)
  const pending = pendingOf(v)
  const writing = useApp((s) => !!s.draft && changed(s.draft))
  const grouping = useApp(groupingOf)
  const numbers = numbersOf(doc, v)
  const names = groupsOf(doc, v)
  const busy = v.status === 'writing' || v.status === 'compiling'
  const progress = useApp((s) => s.progress.find((p) => p.doc === doc.id && p.version === v.id))
  const drafts = busy ? progress?.drafts : undefined
  const clashes = v.status === 'conflict' ? v.changes.filter((c) => c.conflict).length : 0
  // 针对全文的，改好一处就列出一处
  const growing = partway(v) && !v.request.length
  const dock = useRef<HTMLDivElement>(null)
  const card = useCallback((e: HTMLDivElement | null) => ((dock.current = e), leaving(e)), [])
  const comments = `${tr('Comments', '批注', '註解')}${pending.length ? ` ${pending.length}` : ''}`
  const view = comparing || clashes || growing ? 'changes' : !compare ? 'notes' : v.status !== 'ready' ? 'request' : tab
  return (
    <aside ref={awake} className={`inspector glass ${on ? '' : 'away'}`} inert={!on}>
      <div className="bar">
        {compare && v.status === 'ready' && !comparing ? (
          <Segmented
            label={tr('List', '列表', '列表')}
            value={tab}
            options={[
              { value: 'changes', label: tr('Changes', '修改', '修改') },
              { value: 'notes', label: comments }
            ]}
            onChange={(t) => set({ tab: t, note: null })}
          />
        ) : (
          <h2>{comparing ? tr('Differences', '差异', '差異') : clashes ? tr('Merge', '合并', '合併') : v.merged && view === 'request' ? tr('Merge instructions', '合并要求', '合併要求') : growing ? tr('Changes', '修改', '修改') : comments}</h2>
        )}
        <span className="space" />
        {!comparing && <Past />}
        <IconButton command="inspector" icon="sidebar.right" label={tr('Hide Inspector', '隐藏检查器', '隱藏檢閱器')} onClick={() => set({ inspector: false })} />
      </div>
      {comparing && <Legend />}
      {view === 'changes' && v.status === 'ready' && !comparing && <Scope />}
      <div className="scroll">
        {view === 'changes' && <Changes key={`${v.id} ${mix}`} doc={doc} v={v} />}
        {growing && drafts && <ul className="rows">{latest(drafts, v).map(([k, t]) => <li key={k} className="draft"><q>{doc.main ? render(excerpt(t)) : t}</q></li>)}</ul>}
        {view === 'notes' && <Notes key={v.id} doc={doc} v={v} list={v.annotations} />}
        {view === 'request' && <ul className="rows">{v.request.map((a, i) => <NoteRow key={a.id} a={a} n={i + 1} groups={names.get(a.id)} waiting={busy && drafts?.[a.id] === undefined} draft={drafts?.[a.id]} raw={!doc.main} />)}{v.asked?.map((g) => <li key={g.id}><GroupBody group={g} list={v.request} numbers={numbers} /></li>)}{(v.merged || !v.request.length) && v.overall && <li className="ask">{v.overall}</li>}{(v.merged || !v.request.length) && drafts && Object.entries(drafts).map(([k, t]) => t.trim() && <li key={k} className="draft"><Draft text={t} raw={!doc.main} /></li>)}</ul>}
      </div>
      {busy && (
        <div ref={leaving} className="dock run unroll">
          <Spinner size={16} />
          <span>{(progress ? progress.step === 'compiling' : v.status !== 'writing') ? tr('Compiling', '编译中', '編譯中') : v.merged ? tr('Merging', '合并中', '合併中') : tr('Editing', '修改中', '修改中')}</span>
          <span className="space" />
          {progress && <Clock since={progress.since} />}
          <IconButton icon="stop.fill" label={tr('Stop', '停止', '停止')} size={0.7} onClick={() => stop(doc, v)} />
          {progress && progress.step !== 'compiling' && <p ref={leaving} className="unroll">{doing(progress)}</p>}
        </div>
      )}
      {clashes > 0 && (
        <div ref={leaving} className="dock run unroll">
          <span>{tr(many(clashes, 'conflict'), `${clashes} 处冲突`, `${clashes} 處衝突`)}</span>
          <span className="space" />
          <button className="pill main" onClick={() => void openChat()}>{tr('Resolve', '解决', '解決')}</button>
        </div>
      )}
      {v.status === 'failed' && (
        <div ref={leaving} className="dock failed unroll">
          <p>{v.error && shown(v.error)}</p>
          <div className="actions">
            {!v.merged && <button className="pill" title={tr('Take this back and keep its comments', '收回这次提交，批注都留着', '收回這次提交，註解都留著')} onClick={() => stop(doc, v)}>{tr('Withdraw', '撤回', '撤回')}</button>}
            <button className="primary" onClick={() => void attempt(window.api.retry(doc.id, v.id))}>{tr('Try Again', '重试', '重試')}</button>
          </div>
        </div>
      )}
      {view === 'notes' && (
        <div ref={card} className="dock unroll">
          <Before on={`${!!grouping}`} measure={() => dock.current!.offsetHeight} play={(h) => grow(dock.current!, h)} />
          {grouping ? (
            <Grouping group={grouping} pending={pending} />
          ) : (
            <div className="face">
              <Groups doc={doc} v={v} groups={openGroups(v)} numbers={numbers} />
              <GrowText mention value={overall} placeholder={tr('Overall instructions', '整体要求', '整體要求')} onChange={(s) => set({ overall: s })} />
              <div className="actions">
                <button className="pill sort" aria-label={tr('Group', '分组', '群組')} title={tr('Give several comments one instruction', '给几条批注写一条共同的要求', '為幾則註解寫一條共同的要求')} onClick={() => startGroup()}><Icon name="rectangle.stack" size={0.84} /><span>{tr('Group', '分组', '群組')}</span></button>
                <Submit disabled={!pending.length && !overall.trim() && !writing} />
              </div>
            </div>
          )}
        </div>
      )}
      <Grip edge="left" label={tr('Inspector width', '检查器宽度', '檢閱器寬度')} size={() => get().settings?.layout?.inspector ?? LAYOUT.inspector} range={() => [252, Math.min(640, innerWidth * 0.4)]} onSize={(inspector) => ({ inspector })} />
    </aside>
  )
}

/** 大的照设置来，默认推进到新版本；小的是另一种，只管这一次。 */
function Submit({ disabled }: { disabled: boolean }) {
  const { stays, keep } = useApp(useShallow((s) => ({ stays: stayable(s), keep: !!s.settings?.stay })))
  const stay = stays && keep
  const say = (stay: boolean) => (stay ? tr('Submit & Stay', '提交并留在本版', '提交並留在本版') : tr('Submit & Advance', '提交并推进', '提交並推進'))
  const hint = (stay: boolean) => (stay ? tr('Codex edits this version in place', 'Codex 直接改这个版本', 'Codex 直接改這個版本') : tr('Codex makes the edits in a new version', 'Codex 改好以后另存为新版本', 'Codex 改好以後另存成新版本'))
  return (
    <>
      <button className="primary" data-command="submit" disabled={disabled} title={hint(stay)} onClick={() => void submit(stay)}>{tr<ReactNode>(<>Submit<span className="rest"> & {stay ? 'Stay' : 'Advance'}</span></>, say(stay), say(stay))}</button>
      {stays && <button className="pill" disabled={disabled} aria-label={say(!stay)} title={hint(!stay)} onClick={() => void submit(!stay)}>{stay ? tr('Advance', '推进', '推進') : tr('Stay', '留在本版', '留在本版')}</button>}
    </>
  )
}

/** 这个版本在原地改过几次时，打开它的历史；正在看以前的一次时亮着。 */
function Past() {
  const { doc, open } = useApp(useShallow((s) => ({ doc: s.saved!, open: s.history && !covered(s) })))
  const steps = stepsIn(doc, doc.current)
  if (steps.length < 2) return null
  // 别的几次上有还没提交的批注
  const waiting = steps.some((v) => v.id !== doc.current && pendingOf(v).length)
  const show = () => (closeChat(), set({ history: true, open: null }))
  return <IconButton icon="clock.arrow.circlepath" label={tr('History', '历史', '歷史記錄')} active={open} className={`clock ${tipOf(doc, doc.current) === doc.current ? '' : 'past'} ${waiting ? 'waiting' : ''}`} onClick={() => (open ? set({ history: false }) : leave(show))} />
}

/** 改过几次的版本、归成一组的，在这一次自己的修改和合起来的修改之间切换；名字和版本列表里的一样。 */
function Scope() {
  const { saved, whole } = useApp(useShallow((s) => ({ saved: s.saved!, whole: s.compare?.whole ?? null })))
  const keys = scopesOf(saved)
  if (!keys.length) return null
  const steps = stepsIn(saved, saved.current)
  const n = steps.findIndex((v) => v.id === saved.current) + 1
  const names = [steps.length > 1 ? tr(`Edit ${n}`, `第 ${n} 次`, `第 ${n} 次`) : nameOf(saved, saved.current), ...keys.map((key) => wholeName(saved, key))]
  return (
    <div ref={leaving} className="scope unroll">
      <Segmented
        label={tr('Changes from', '看哪些修改', '看哪些修改')}
        value={whole ?? ''}
        options={['', ...keys].map((value, i) => ({ value, label: <span>{names[i]}</span>, name: names[i] }))}
        onChange={(key) => leave(() => void (key ? goRound(key) : goVersion(saved.current)))}
      />
    </div>
  )
}

/** 停止后批注回到待提交，整体要求也放回输入框。 */
function stop(doc: Doc, v: Version) {
  if (!v.merged && v.overall && !get().overall) set({ overall: v.overall })
  void attempt(window.api.stop(doc.id, v.id))
}

/** Codex 此刻在做什么。 */
function doing({ step, thought, done, total }: Progress) {
  if (step === 'reading') return tr('Reading the source', '正在读取源码', '正在讀取原始碼')
  if (step === 'sending') return tr('Sending to Codex', '正在发给 Codex', '正在傳送給 Codex')
  if (step === 'retrying') return tr('Reconnecting to Codex', '正在重新连接 Codex', '正在重新連線 Codex')
  if (step === 'thinking') return thought || tr('Codex is thinking', 'Codex 正在思考', 'Codex 正在思考')
  if (done && !total) return tr(`Codex has written ${many(done, 'change')}`, `Codex 已写 ${done} 处`, `Codex 已寫 ${done} 處`)
  return done ? tr(`Codex is writing ${done} of ${total}`, `Codex 正在写 ${done}/${total}`, `Codex 正在寫 ${done}/${total}`) : tr('Codex is writing', 'Codex 正在写', 'Codex 正在寫')
}

function Clock({ since }: { since: number }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const s = Math.max(0, Math.floor((now - since) / 1000))
  return <time>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</time>
}

/** 每一路正在写的那一处，已经列出的不算。 */
const latest = (drafts: Record<string, string>, v: Version) =>
  [...new Map(Object.entries(drafts).map(([k, t]) => [k.split('#')[0], [k, t] as [string, string]])).values()].filter(([, t]) => t.trim() && !v.changes.some((c) => c.candidates.some((x) => x.includes(t.trim()))))

const Draft = ({ text, raw }: { text: string; raw: boolean }) => <TexText parts={[{ kind: 'same', text }]} raw={raw} />

function Notes({ doc, v, list }: { doc: Doc; v: Version; list: Annotation[] }) {
  const grouping = useApp(groupingOf)
  const selected = useApp((s) => (s.draft ? s.draft.id : s.note))
  const names = groupsOf(doc, v)
  return (
    <ul ref={awake} className="rows">
      {inOrder(list).map((a, i) => (
        <NoteRow
          key={a.id}
          a={a}
          n={i + 1}
          groups={names.get(a.id)}
          selected={!grouping && selected === a.id}
          picked={grouping && !a.submitted ? grouping.notes.includes(a.id) : undefined}
          onOpen={() => (!grouping ? leave(() => revealNote(a.id)) : !a.submitted && toggleGrouped([a.id]))}
          onRemove={grouping ? undefined : () => removeNote(a.id)}
        />
      ))}
    </ul>
  )
}

function NoteRow({ a, n, groups, selected, picked, waiting, draft, raw, onOpen, onRemove }: { a: Annotation; n: number; groups?: string[]; selected?: boolean; picked?: boolean; waiting?: boolean; draft?: string; raw?: boolean; onOpen?: () => void; onRemove?: () => void }) {
  const row = useRef<HTMLLIElement>(null)
  const box = useCallback((e: HTMLLIElement | null) => ((row.current = e), leaving(e)), [])
  useEffect(() => void (selected && row.current!.scrollIntoView({ block: 'nearest', behavior: still() ? 'auto' : 'smooth' })), [selected])
  return (
    <li ref={box} className={waiting ? 'shimmer' : a.submitted && onOpen ? 'done' : ''}>
      <button className={`row ${picked ? 'on' : ''} ${selected ? 'open' : ''}`} disabled={!onOpen} aria-current={selected || undefined} aria-pressed={picked} onMouseDown={(e) => picked !== undefined && e.preventDefault()} onClick={onOpen}>
        <span className="number">{n}</span>
        <i className={`mark ${a.kind === 'note' ? 'stuck' : ''}`} data-ink={a.ink ?? 'yellow'} />
        <Who ids={[a.author]} />
        <span className="body">
          {a.comment && <strong>{a.comment}</strong>}
          {a.quote && <q className={a.pen}>{quoted(a)}</q>}
          {groups && <span className="tags">{groups.map((g, i) => <span key={i} className="tag">{g}</span>)}</span>}
          {draft?.trim() && <Draft text={draft} raw={!!raw} />}
        </span>
        {picked !== undefined ? <span className="tick"><Icon name="checkmark" size={0.56} /></span> : a.draws > 1 && <span className="count">{a.draws}</span>}
      </button>
      {onRemove && <IconButton className="remove" icon="xmark" label={tr('Delete', '删除', '刪除')} size={0.56} onClick={onRemove} />}
    </li>
  )
}

function Changes({ doc, v }: { doc: Doc; v: Version }) {
  useApp((s) => s.checked)
  const { open, hover, several } = useApp(useShallow((s) => ({ open: s.open, hover: s.hover, several: (s.compare?.ids.length ?? 0) > 2 })))
  const titles = useTitles(doc, v, v.changes)
  const title = (c: Change) => {
    const names = v.merged || several ? namesOf(doc, v, c)?.candidates.filter((n) => n !== null) : []
    return beside(askedOf(v, c.annotationIds)) || c.note || series(names ?? [])
  }
  return (
    <ul ref={awake} className="rows">
      {v.overall && v.changes.some((c) => !title(c)) && <li className="ask">{v.overall}</li>}
      {v.changes.map((c) => {
        const place = titles(c)
        return <li key={c.id}>
          <button
            className={`row ${open?.change === c.id ? 'open' : ''} ${hover === c.id ? 'hover' : ''}`}
            style={{ '--tint': tintOf(c) } as any}
            onClick={() => revealChange(c.id)}
            onMouseEnter={() => set({ hover: c.id })}
            onMouseLeave={() => set({ hover: null })}
          >
            {c.by ? <span className="keys">{c.by.map((id) => <LineKey key={id} id={id} />)}</span> : <i className={`dot ${c.seen ? 'seen' : ''}`} />}
            <Who ids={authorsOf(c)} />
            <span className="body">
              {title(c) ? <><strong>{title(c)}</strong><Brief c={c} cut={!!cutOf(c)} under="ask" {...place} /></> : place ? <><strong><TitleText {...place} /></strong><Brief c={c} cut={!!cutOf(c)} under="title" /></> : <Brief c={c} cut={!!cutOf(c)} />}
            </span>
            {c.rolling ? <Spinner size={12} /> : c.candidates.length > 1 && !c.conflict && !c.by ? <span className="count">{c.candidates.length}</span> : null}
          </button>
        </li>
      })}
      {v.replies.map((r) => {
        const a = v.request.find((x) => x.id === r.annotationId)
        return (
          <li key={r.annotationId}>
            <button className="row reply" onClick={() => a && revealNote(a.id)}>
              <i className="mark" data-ink={a?.ink ?? 'yellow'} />
              <Who ids={[a?.author]} />
              <span className="body">
                <strong>{a?.comment}</strong>
                <span>{shown(r.text)}</span>
              </span>
            </button>
          </li>
        )
      })}
      {v.buildError && <li className="problem">{shown(v.buildError)}</li>}
    </ul>
  )
}

/** 改了什么。标题或批注已经在上面时只写一行：有批注的写原来是什么，没有的写改成了什么。 */
const Brief = memo(function Brief({ c, under, number, tex }: { c: Change; cut: boolean; under?: 'ask' | 'title' } & Partial<Title>) {
  const { was, now, cells } = briefOf(c)
  // 没有源码的论文，文字照原样
  const text = c.file === PLAIN ? (s: string) => s : render
  if (under === 'ask') return <q>{cells && tex ? <TitleText number={number!} tex={tex} /> : cells ? <Cells list={cells} /> : <>{number && number + tr(' · ', '　', '　')}{text(was)}</>}</q>
  if (cells) return under ? <q><Cells list={cells} /></q> : <span className="brief"><Cells list={cells} /></span>
  if (!now) return <q className={defines(c) ? '' : 'strike'}>{text(was)}</q>
  return under ? <q>{text(now)}</q> : <><span className="brief">{text(now)}</span>{was && <q>{text(was)}</q>}</>
})

/** 表格里改了的几格。 */
const Cells = ({ list }: { list: [string, string][] }): ReactNode =>
  list.map(([was, now], i) => (
    <Fragment key={i}>
      {i > 0 && tr(' · ', '　', '　')}
      {was && (now ? render(was) : <s>{render(was)}</s>)}
      {was && now && ' →\u00a0'}
      {now && <b>{render(now)}</b>}
    </Fragment>
  ))

/** 整篇的版式改了什么。 */
function layoutOf(c: Change): string {
  const names = {
    columns: tr('Columns', '分栏', '分欄'),
    heads: tr('Headers and footers', '页眉页脚', '頁首頁尾'),
    margins: tr('Margins', '页边距', '邊界'),
    titles: tr('Headings', '标题样式', '標題樣式'),
    spacing: tr('Line spacing', '行距', '行距'),
    paragraphs: tr('Paragraph spacing', '段距', '段距'),
    captions: tr('Captions', '图表标题', '圖表標題')
  }
  return series(partsOf(c).map((k) => names[k])) || tr('Layout command', '排版命令', '排版指令')
}

interface Digest {
  was: string
  now: string
  /** 表格里改了的几格。 */
  cells?: [string, string][]
}

const briefs = new Map<string, Digest>()

/** 一处修改前后的摘要；表格一类的只取改了的几格。 */
function briefOf(c: Change): Digest {
  if (defines(c)) return { was: layoutOf(c), now: '' }
  const next = c.candidates[c.chosen] ?? c.candidates[0] ?? ''
  const cut = cutOf(c)
  const id = `${c.id} ${c.chosen} ${next.length} ${c.original.length}${cut ? ' cut' : ''}`
  let hit = briefs.get(id)
  if (!hit) {
    hit = c.file === PLAIN ? { was: c.original.trim(), now: next.trim() } : cut ? { was: cut.map((p) => excerpt(p.text)).join(' … '), now: '' } : digest(c.original, next)
    briefs.set(id, hit)
    if (briefs.size > 2000) briefs.delete(briefs.keys().next().value!)
  }
  return hit
}

function digest(was: string, now: string): Digest {
  const table = tabular(was)
  if (table && (!now.trim() || tabular(now))) {
    const cells = editedCells(was, now).slice(0, 12)
    if (cells.length) return { was: '', now: '', cells }
  }
  const [a, b] = [was, now].map((s) => s.trim() && excerpt(table ? outside(s) : s))
  return { was: a, now: now.trim() && a === b ? tr('Layout', '排版', '排版') : b }
}

/** 表格以外的字：标题、注。 */
const outside = (tex: string) => tablesIn(tex).reduceRight((s, t) => s.slice(0, t.start) + s.slice(t.end), tex)

/** 一段源码印出来大致的样子，公式照原样。 */
const excerpt = (tex: string) => {
  const s = tidied(unset(legible(tex)))
    // 单独成行的公式和行内的一样排
    .replace(/\\begin\{((?:equation|align|gather|multline|eqnarray)\*?)\}([\s\S]*?)\\end\{\1\}|\\\[([\s\S]*?)\\\]/g, (_, __, a, b) => ` $${(a ?? b).replace(/\\label\{[^{}]*\}|\\(?:nonumber|notag)\b/g, '').trim()}$ `)
    .replace(/\\(?:begin|end)\{[^{}]*\}(?:\[[^\]]*\])?(?:\{[lcrpmbXS@|.\d\s]*\})?/g, ' ')
    .replace(/(^|[^\\])&|\\\\(?:\[[^\]]*\])?/g, '$1 ')
    .replace(/\\label\*?\{[^{}]*\}/g, '')
    .replace(/\\[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}/g, '…')
    .split(/((?<!\\)\$(?:\\.|[^$\\])*\$|\\\((?:[^\\]|\\[^)])*\\\))/)
    .map((p, i) => (i % 2 ? p : p.replace(/\\(?:url|nolinkurl|path)\*?\s*\{([^{}]*)\}/g, '$1').replace(/\{[\w./-]*[_:/][\w:./-]*\}/g, ' ').replace(/(\\[a-zA-Z]+)\*?(?:\[[^\]]*\])?(\s*)/g, (_, name: string, gap: string) => (Object.hasOwn(SPECIAL, name) ? SPECIAL[name] : gap)).replace(/(?<!\\)[{}$~]/g, ' ')))
    .join('')
    .replace(/[(\uff08]\s*[)\uff09]/g, '')
  return words(s).length ? s.replace(/\s+/g, ' ').trim() : tex
}
