import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { tr } from '../../shared/i18n'
import { type Suggestions, suggest, typing } from '../../shared/mention'
import type { Skill } from '../../shared/types'
import { Icon } from '../icon'
import { get } from '../state'

const GAP = 8

/** 输入 @ 后列出 Skill 和文件，选中的名称写进文字里。 */
export function useMention(field: RefObject<HTMLTextAreaElement | null>, value: string, onChange: (s: string) => void) {
  const [at, setAt] = useState<{ from: number; query: string } | null>(null)
  const [skills, setSkills] = useState<Skill[]>([])
  const [files, setFiles] = useState<string[]>([])
  const [pick, setPick] = useState(0)
  /** 按过 Esc 的那个 @ 不再弹出。 */
  const hushed = useRef(-1)
  const caret = useRef<number | null>(null)
  const from = at?.from

  useEffect(() => {
    const { doc } = get()
    if (from === undefined || !doc) return
    let live = true
    // Codex 还没连上时先列文件
    window.api.listFiles(doc.id).then((l) => live && setFiles(l), () => {})
    window.api.listSkills(doc.id).then((l) => live && setSkills(l), () => {})
    return () => void (live = false)
  }, [from])
  useEffect(() => setPick(0), [at?.query, from])
  useLayoutEffect(() => {
    if (caret.current === null) return
    field.current!.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [value])

  const found = useMemo(() => (at ? suggest(at.query, skills, files) : null), [at, skills, files])
  const names = found ? [...found.skills.map((s) => s.name), ...found.files] : []

  const follow = () => {
    const el = field.current!
    const next = el.selectionStart === el.selectionEnd ? typing(el.value, el.selectionStart) : null
    if (!next || next.from !== hushed.current) hushed.current = -1
    setAt(next && next.from !== hushed.current ? next : null)
  }
  const choose = (name: string) => {
    if (!at) return
    const rest = value.slice(at.from + 1 + at.query.length)
    const text = `@${name}${/^\s/.test(rest) ? '' : ' '}`
    caret.current = at.from + text.length + (/^\s/.test(rest) ? 1 : 0)
    setAt(null)
    onChange(value.slice(0, at.from) + text + rest)
  }
  /** 菜单打开时先处理按键；返回 true 表示已处理。 */
  const onKey = (e: KeyboardEvent): boolean => {
    if (!names.length) return false
    // 名称已经打全，回车直接提交
    if (e.key === 'Enter' && names[pick] === at!.query) return false
    if (e.key === 'ArrowDown') setPick((pick + 1) % names.length)
    else if (e.key === 'ArrowUp') setPick((pick - 1 + names.length) % names.length)
    else if ((e.key === 'Enter' && !e.shiftKey && !e.metaKey) || e.key === 'Tab') choose(names[pick])
    else if (e.key === 'Escape') {
      hushed.current = at!.from
      setAt(null)
    } else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  const menu = found && names.length ? <Menu field={field} found={found} pick={pick} onPick={setPick} onChoose={choose} onClose={() => setAt(null)} /> : null
  return { menu, onKey, follow, close: () => setAt(null) }
}

function Menu({ field, found, pick, onPick, onChoose, onClose }: { field: RefObject<HTMLTextAreaElement | null>; found: Suggestions; pick: number; onPick: (i: number) => void; onChoose: (name: string) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  // 贴着输入框所在的卡片，下面放不下就放上面
  useLayoutEffect(() => {
    const el = box.current!
    const r = field.current!.closest('.composer, .dock')!.getBoundingClientRect()
    const below = innerHeight - r.bottom - GAP * 2
    const above = r.top - GAP * 2
    const under = below >= Math.min(el.scrollHeight, 300) || below > above
    el.style.width = `${Math.max(280, r.width)}px`
    el.style.left = `${Math.max(GAP, Math.min(r.left, innerWidth - Math.max(280, r.width) - GAP))}px`
    el.style.maxHeight = `${under ? below : above}px`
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
  useEffect(() => void box.current!.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }), [pick])
  const option = (i: number, name: string, icon: 'puzzlepiece.extension' | 'doc.plaintext', main: string, side: string, hint?: string) => (
    <div key={name + i} role="option" aria-selected={i === pick} title={hint} onMouseMove={() => i !== pick && onPick(i)} onClick={() => onChoose(name)}>
      <Icon name={icon} size={0.74} />
      <b>{main}</b>
      <span>{side}</span>
    </div>
  )
  // 事件会沿 React 的层级冒泡到页面，这里截住
  return createPortal(
    <div ref={box} className="mention glass" role="listbox" aria-label={tr('Skills and files', 'Skill 和文件', 'Skill 和檔案')} onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => (e.preventDefault(), e.stopPropagation())}>
      {found.skills.length > 0 && <h3>{tr('Skills', 'Skill', 'Skill')}</h3>}
      {found.skills.map((s, i) => option(i, s.name, 'puzzlepiece.extension', s.name, s.description, s.description))}
      {found.files.length > 0 && <h3>{tr('Files', '文件', '檔案')}</h3>}
      {found.files.map((f, i) => {
        const cut = f.lastIndexOf('/') + 1
        return option(found.skills.length + i, f, 'doc.plaintext', f.slice(cut), f.slice(0, Math.max(0, cut - 1)), cut ? f : undefined)
      })}
    </div>,
    document.body
  )
}
