import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { many, tr } from '../../shared/i18n'
import { paperName, picking, suggest, typing } from '../../shared/mention'
import { groupName } from '../../shared/notes'
import { quoted } from '../../shared/sticky'
import type { Annotation, Cite, Doc, Skill } from '../../shared/types'
import { Icon } from '../icon'
import { attempt, get, notesOf, pathOf, versionOf } from '../state'
import { Glimpse, nearby } from './Glimpse'
import { Beside, Middle } from './Middle'
import { ICON, inkName } from './Tools'

const GAP = 8

/** 别的论文：@ 后面写的名称，和它在哪里。 */
interface Paper {
  name: string
  path: string
}

/** 菜单里的一行。 */
interface Row {
  key: string
  title: string
  look: ReactNode
  hint?: string
  label?: string
  choose: () => void
  note?: Annotation
}

const isPdf = (path: string) => /\.pdf$/i.test(path)
const listOf = (doc: Doc | null | undefined): Annotation[] => {
  const v = versionOf(doc ?? null)
  return doc && v ? notesOf(doc, v) : []
}
const groupsWith = (doc: Doc, a: Annotation) => (versionOf(doc)!.groups ?? []).filter((g) => g.notes.includes(a.id))
const kindName = (a: Annotation) =>
  a.kind === 'note' ? tr('Sticky Note', '便签', '便條') : a.kind === 'area' ? tr('Box', '框选', '框選') : { highlight: tr('Highlight', '高亮', '螢光筆'), underline: tr('Underline', '下划线', '底線'), strike: tr('Strikethrough', '删除线', '刪除線') }[a.pen ?? 'highlight']

/** 输入 @ 后列出别的论文、Skill 和文件，选中的写进文字里；选了论文，再挑它的一条批注。 */
export function useMention(field: RefObject<HTMLTextAreaElement | null>, value: string, onChange: (s: string) => void) {
  const [at, setAt] = useState<{ from: number; query: string; paper?: Paper } | null>(null)
  const [skills, setSkills] = useState<Skill[]>([])
  const [files, setFiles] = useState<string[]>([])
  const [docs, setDocs] = useState<Record<string, Doc | null>>({})
  const [pick, setPick] = useState(0)
  /** 按过 Esc 的那个 @ 不再弹出。 */
  const hushed = useRef(-1)
  const caret = useRef<number | null>(null)
  /** 刚引用的，论文的记录还没有传回来。 */
  const fresh = useRef<Record<string, Cite>>({})
  const from = at?.from
  const paper = at?.paper
  const now = useRef({ value, at })
  now.current = { value, at }

  const cites = () => ({ ...get().saved?.cites, ...fresh.current })
  /** 引用里怎么记这个文件：项目里的记相对路径。 */
  const kept = (path: string) => {
    const root = `${get().saved!.root}/`
    return path.startsWith(root) ? path.slice(root.length) : path
  }
  /** 开着的别的论文。 */
  const papers = (): Paper[] => {
    const { saved, tabs } = get()
    if (!saved) return []
    const others = tabs.map((t) => t.path).filter((p) => p !== pathOf(saved))
    return others.map((path) => ({
      path,
      name: paperName(path, saved.root, (name) => files.includes(name) || others.some((p) => p !== path && p.endsWith(`/${name}`)) || Object.entries(cites()).some(([key, c]) => (key === name || key.startsWith(`${name}#`)) && c.pdf !== kept(path)))
    }))
  }
  /** 写得出批注序号的论文：开着的、项目里的、引用过的。 */
  const known = (): Paper[] => {
    const { saved } = get()
    if (!saved) return []
    const full = (pdf: string) => (pdf.startsWith('/') ? pdf : `${saved.root}/${pdf}`)
    const cited = Object.entries(cites()).map(([key, c]) => ({ name: c.note ? key.slice(0, key.lastIndexOf('#')) : key, path: full(c.pdf) }))
    return [...cited, ...papers(), ...files.filter((f) => isPdf(f) && f !== saved.pdfPath).map((f) => ({ name: f, path: full(f) }))]
  }
  const read = async (path: string) => {
    const doc = await window.api.lookUp(path).catch(() => null)
    setDocs((all) => ({ ...all, [path]: doc }))
    return doc
  }

  useEffect(() => {
    const { saved } = get()
    if (from === undefined || !saved) return
    let live = true
    // Codex 还没连上时先列文件
    window.api.listFiles(saved.id).then((l) => live && setFiles(l), () => {})
    window.api.listSkills(saved.id).then((l) => live && setSkills(l), () => {})
    for (const p of papers()) void read(p.path)
    return () => void (live = false)
  }, [from])
  useEffect(() => void (paper && docs[paper.path] === undefined && read(paper.path)), [paper?.path])
  useEffect(() => setPick(0), [at?.query, from, paper?.path])
  useLayoutEffect(() => {
    if (caret.current === null) return
    field.current!.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [value])

  /** 光标前正在写的换成 name；tail 为空时后面接着写。 */
  const write = (name: string, tail = ' ') => {
    const { value, at } = now.current
    if (!at) return
    const rest = value.slice(at.from + 1 + (at.paper ? at.paper.name.length + 1 : 0) + at.query.length)
    const spaced = tail && /^\s/.test(rest)
    const text = `@${name}${spaced ? '' : tail}`
    caret.current = at.from + text.length + (spaced ? 1 : 0)
    setAt(null)
    onChange(value.slice(0, at.from) + text + rest)
  }
  const cite = (name: string, value: Cite) => {
    const { saved } = get()
    fresh.current[name] = value
    void attempt(window.api.cite(saved!.id, name, value))
  }
  /** 记下引用的这一条，返回 @ 后面写什么；序号被以前引用的另一条占着时，后面加个字母。 */
  const register = ({ name, path }: Paper, doc: Doc, a: Annotation, n: number): string => {
    const { saved } = get()
    const said = JSON.stringify(saved) + value
    const taken = (key: string) => {
      const c = cites()[key]
      return !!c && c.note?.id !== a.id && said.includes(`@${JSON.stringify(key).slice(1, -1)}`)
    }
    let key = `${name}#${n}`
    for (let i = 98; i < 123 && taken(key); i++) key = `${name}#${n}${String.fromCharCode(i)}`
    const { id, kind, pen, ink, quote, comment, image } = a
    const groups = groupsWith(doc, a).map((g) => ({ name: groupName(g), comment: g.comment }))
    const entry: Cite = { pdf: kept(path), doc: doc.id, note: { id, kind, ...(kind === 'text' && { pen }), ink, page: (a.rects[0] ?? a.parentRects?.[0])?.page ?? 1, quote, comment, ...(image && { image }), ...(groups.length && { groups }) } }
    cite(key, entry)
    void nearby(doc, a).then((near) => near && cite(key, { ...entry, note: { ...entry.note!, near } }))
    return key
  }
  /** 整篇：不在项目里的，记下它在哪里。 */
  const whole = ({ name, path }: Paper, doc: Doc | null) => {
    if (kept(path) === path) cite(name, { pdf: path, doc: doc?.id ?? '' })
    write(name)
  }
  /** 选了一篇：有批注的接着挑，没有的就是整篇。 */
  const enter = async (p: Paper) => {
    const { from } = now.current.at!
    const doc = docs[p.path] === undefined ? await read(p.path) : docs[p.path]
    // 这时又写了别的
    if (now.current.at?.from !== from || now.current.at.paper) return
    if (!listOf(doc).length) return whole(p, doc)
    write(`${p.name}#`, '')
    setAt({ from, query: '', paper: p })
  }
  /** 序号是自己打全的，离开时也记下；but 处的还在写。 */
  const settle = (text: string, but?: number) => {
    if (!text.includes('#')) return
    for (const p of known()) {
      const doc = docs[p.path]
      if (!doc) continue
      for (const { index } of text.matchAll(/@/g)) {
        if (index === but || !text.startsWith(`${p.name}#`, index + 1)) continue
        const n = Number(/^\d+(?![\w-])/.exec(text.slice(index + p.name.length + 2))?.[0])
        const a = listOf(doc)[n - 1]
        if (a && !cites()[`${p.name}#${n}`]) register(p, doc, a, n)
      }
    }
  }

  const found = useMemo(() => (at && !at.paper ? suggest(at.query, skills, files.filter((f) => f !== get().saved?.pdfPath || !isPdf(f)), papers().map((p) => p.name)) : null), [at, skills, files])
  const rows = ((): Row[] => {
    if (!at) return []
    if (found) {
      const open = papers()
      const file = (name: string, title: string, path: string, count?: number): Row => {
        const cut = name.lastIndexOf('/') + 1
        return { key: `${title} ${name}`, title, hint: cut ? name : undefined, choose: () => (isPdf(path) ? void enter({ name, path }) : write(name)), look: <><Icon name="doc.plaintext" size={0.74} /><b><Middle>{name.slice(cut)}</Middle></b><Beside>{count ? tr(many(count, 'comment'), `${count} 条批注`, `${count} 則註解`) : name.slice(0, Math.max(0, cut - 1))}</Beside></> }
      }
      return [
        ...found.papers.map((name) => {
          const { path } = open.find((p) => p.name === name)!
          return file(name, tr('Papers', '论文', '論文'), path, listOf(docs[path]).length)
        }),
        ...found.skills.map((s) => ({ key: `skill ${s.name}`, title: tr('Skills', 'Skill', 'Skill'), hint: s.description, choose: () => write(s.name), look: <><Icon name="puzzlepiece.extension" size={0.74} /><b><Middle>{s.name}</Middle></b><span className="about">{s.description}</span></> })),
        ...found.files.map((f) => file(f, tr('Files', '文件', '檔案'), `${get().saved!.root}/${f}`))
      ]
    }
    const p = at.paper!
    const doc = docs[p.path]
    if (!doc) return []
    const q = at.query.toLowerCase()
    const all = listOf(doc).map((a, i) => ({ a, n: i + 1, groups: groupsWith(doc, a).map(groupName) }))
    const some = all.filter(({ a, n, groups }) => (/^\d+$/.test(q) ? String(n).startsWith(q) : [a.comment, a.quote, ...groups].some((s) => s.toLowerCase().includes(q))))
    const list = some.map(({ a, n, groups }): Row => {
      const [text, look] = [a.comment || quoted(a), `${kindName(a)}, ${inkName(a.ink ?? 'yellow')}`]
      return {
        key: a.id,
        title: p.name,
        note: a,
        hint: look,
        label: [n, look, text, ...groups].filter(Boolean).join(', '),
        choose: () => write(register(p, doc, a, n)),
        look: <><span className="number">{n}</span><i className="kind" data-ink={a.ink ?? 'yellow'}><Icon name={ICON[a.kind === 'text' ? (a.pen ?? 'highlight') : a.kind]} size={0.66} /></i><b className={a.comment ? '' : 'passage'}>{text}</b>{groups.map((g, i) => <em key={i} className="tag">{g}</em>)}</>
      }
    })
    if (!q) list.push({ key: 'whole', title: p.name, choose: () => whole(p, doc), look: <><Icon name="doc.plaintext" size={0.74} /><b>{tr('Whole Paper', '整篇论文', '整篇論文')}</b></> })
    return list
  })()

  const follow = () => {
    const el = field.current!
    const flat = el.selectionStart === el.selectionEnd
    const all = known()
    const hit = flat ? picking(el.value, el.selectionStart, all.map((p) => p.name)) : null
    settle(el.value, hit?.from)
    const p = hit && all.find((x) => x.name === hit.paper)
    // 已经引用好的，光标经过时不弹出
    const done = hit && cites()[`${hit.paper}#${hit.query}`]
    const next = p ? (done ? null : { from: hit.from, query: hit.query, paper: p }) : flat ? typing(el.value, el.selectionStart) : null
    if (!next || next.from !== hushed.current) hushed.current = -1
    setAt(next && next.from !== hushed.current ? next : null)
  }
  const close = () => {
    if (field.current && now.current.at?.paper) settle(field.current.value)
    setAt(null)
  }
  /** 菜单打开时先处理按键；返回 true 表示已处理。 */
  const onKey = (e: KeyboardEvent): boolean => {
    if (!at || !rows.length) return false
    // 名称已经打全，回车直接提交；论文还要挑批注
    if (e.key === 'Enter' && found && [...found.skills.map((s) => s.name), ...found.files.filter((f) => !isPdf(f))].includes(at.query) && rows[pick].key.endsWith(` ${at.query}`)) return false
    if (e.key === 'ArrowDown') setPick((pick + 1) % rows.length)
    else if (e.key === 'ArrowUp') setPick((pick - 1 + rows.length) % rows.length)
    else if ((e.key === 'Enter' && !e.shiftKey && !e.metaKey) || e.key === 'Tab') rows[Math.min(pick, rows.length - 1)].choose()
    else if (e.key === 'Escape') {
      if (at.paper && !at.query) whole(at.paper, docs[at.paper.path])
      else {
        hushed.current = at.from
        setAt(null)
      }
    } else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  const menu = rows.length ? <Menu field={field} rows={rows} pick={Math.min(pick, rows.length - 1)} doc={(paper && docs[paper.path]) ?? null} onPick={setPick} onClose={close} /> : null
  return { menu, onKey, follow, close }
}

function Menu({ field, rows, pick, doc, onPick, onClose }: { field: RefObject<HTMLTextAreaElement | null>; rows: Row[]; pick: number; doc: Doc | null; onPick: (i: number) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  // 贴着输入框所在的卡片，下面放不下就放上面
  useLayoutEffect(() => {
    const el = box.current!
    const r = field.current!.closest('.composer, .dock')!.getBoundingClientRect()
    const below = innerHeight - r.bottom - GAP * 2
    const above = r.top - GAP * 2
    const under = below >= Math.min(el.scrollHeight, 300) || below > above
    const wide = Math.max(doc ? 320 : 280, r.width)
    el.style.width = `${wide}px`
    el.style.left = `${Math.max(GAP, Math.min(r.left, innerWidth - wide - GAP))}px`
    el.style.maxHeight = `${Math.min(420, under ? below : above)}px`
    el.style.top = under ? `${r.bottom + GAP}px` : ''
    el.style.bottom = under ? '' : `${innerHeight - r.top + GAP}px`
  })
  useEffect(() => {
    const away = (e: Event) => !box.current?.contains(e.target as Node) && e.target !== field.current && onClose()
    addEventListener('scroll', away, true)
    addEventListener('resize', onClose)
    return () => {
      removeEventListener('scroll', away, true)
      removeEventListener('resize', onClose)
    }
  })
  useEffect(() => void box.current!.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }), [pick, rows[pick].key])
  const { note } = rows[pick]
  // 事件会沿 React 的层级冒泡到页面，这里截住
  return createPortal(
    <>
      <div ref={box} className="mention glass" role="listbox" aria-label={doc ? tr('Comments', '批注', '註解') : tr('Skills and files', 'Skill 和文件', 'Skill 和檔案')} onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => (e.preventDefault(), e.stopPropagation())}>
        {rows.flatMap((r, i) => [
          r.title !== rows[i - 1]?.title && <h3 key={r.title}>{r.title}</h3>,
          <div key={r.key} role="option" aria-selected={i === pick} aria-label={r.label} title={r.hint} onMouseMove={() => i !== pick && onPick(i)} onClick={r.choose}>{r.look}</div>
        ])}
      </div>
      {doc && note && <Glimpse doc={doc} a={note} menu={box} />}
    </>,
    document.body
  )
}
