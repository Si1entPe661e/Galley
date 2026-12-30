import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { many, tr } from '../../shared/i18n'
import type { ChatAnswer, ChatItem, ChatRequest } from '../../shared/types'
import { Icon, type SymbolName } from '../icon'
import { Before, awake, grow, leaving } from '../motion'
import { attempt, chatContext, closeChat, useApp, versionOf } from '../state'
import { Conflicts } from './Conflicts'
import { Grip } from './Grip'
import { GrowText, IconButton, whole } from './controls'
import { Markdown } from './Markdown'

type Step = Extract<ChatItem, { type: 'step' }>
type FileEdits = Extract<ChatItem, { type: 'files' }>

/** 从工具栏下方拉出的对话窗口；收起后对话照常进行。 */
export function ChatWindow() {
  const { chat, open, name, doc, size } = useApp(useShallow((s) => ({ chat: s.chat, open: s.chatOpen, name: s.folder!.root.split('/').pop(), doc: s.saved, size: s.settings?.layout?.chat })))
  const v = versionOf(doc)
  const [text, setText] = useState('')
  const panel = useRef<HTMLElement>(null)
  const talk = useRef<HTMLDivElement | null>(null)
  const list = useCallback((e: HTMLDivElement | null) => ((talk.current = e), awake(e)), [])
  const stick = useRef(true)

  useEffect(() => {
    if (!open) return
    stick.current = true
    panel.current?.querySelector<HTMLElement>('.conflicts textarea, footer textarea')?.focus({ preventScroll: true })
    const outside = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.chat, .chat-button, .clock, .toast, .lookup, .looked, .menus')) closeChat()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])

  const items = chat?.items ?? []
  const running = !!chat?.running

  // 停在底部时跟随新内容
  useLayoutEffect(() => {
    const el = talk.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [chat, open])
  const shown = items.length > 0 || running
  useEffect(() => {
    const el = talk.current
    if (!el) return
    const ro = new ResizeObserver(() => stick.current && (el.scrollTop = el.scrollHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [shown])

  const send = async () => {
    const t = text.trim()
    if (!t || !chat) return
    setText('')
    stick.current = true
    try {
      await window.api.chatSend(t, chatContext())
    } catch (e) {
      setText(t)
      void attempt(Promise.reject(e))
    }
  }
  const groups = useMemo(() => group(items), [items])
  const last = items.at(-1)
  const waiting = running && !chat!.requests.length && !(last && 'state' in last && last.state === 'running')

  return (
    <section
      ref={panel}
      className={`chat glass ${open ? 'open' : ''}`}
      style={size && { width: `min(${size[0]}px, 100% - 28px)`, height: `min(${size[1]}px, 100% - 78px)`, maxHeight: 'none' }}
      role="dialog"
      aria-label="Chat"
      inert={!open}
      onKeyDown={(e) => e.key === 'Escape' && !e.nativeEvent.isComposing && closeChat()}
    >
      <Before on={`${shown}`} measure={() => panel.current!.offsetHeight} play={(h) => grow(panel.current!, h)} />
      <header>
        <h2 {...whole(name)}>{name}</h2>
        <IconButton command="chatNew" icon="square.and.pencil" label={tr('New Chat', '新对话', '新增對話')} onClick={() => void attempt(window.api.chatNew())} disabled={!items.length} />
        <IconButton icon="clock.arrow.circlepath" label={tr('Past Chats', '历史对话', '過去的對話')} onClick={() => void attempt(window.api.chatMenu())} />
        <IconButton icon="chevron.up" label={tr('Close', '收起', '收起')} onClick={closeChat} />
      </header>
      {shown && (
        <div
          className="talk"
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
          }}
        >
          {groups.map((g) =>
            Array.isArray(g) ? (
              <Steps key={g[0].id} steps={g} />
            ) : g.type === 'user' ? (
              <div key={g.id} className="said">{g.text}</div>
            ) : g.type === 'files' ? (
              <Files key={g.id} item={g} />
            ) : g.type === 'error' ? (
              <p key={g.id} className="trouble">{g.text}</p>
            ) : g.type === 'text' ? (
              <Markdown key={g.id} text={g.text} />
            ) : null
          )}
          {waiting && <span className="typing" role="progressbar"><i /><i /><i /></span>}
        </div>
      )}
      {doc && v?.status === 'conflict' && <Conflicts key={doc.id + v.id + v.changes.filter((c) => c.conflict).map((c) => c.id).join()} doc={doc} v={v} />}
      {chat?.requests[0] && <Request key={chat.requests[0].id} request={chat.requests[0]} name={name ?? ''} />}
      <footer className={running || text ? 'busy' : ''}>
        <GrowText value={text} onChange={setText} onEnter={() => void send()} placeholder={tr('Message', '消息', '訊息')} max={180} />
        {running && !text.trim() ? (
          <button className="send" aria-label={tr('Stop', '停止', '停止')} title={tr('Stop', '停止', '停止')} onClick={() => void attempt(window.api.chatStop())}>
            <Icon name="stop.fill" size={0.62} />
          </button>
        ) : (
          <button className="send" aria-label={tr('Send', '发送', '傳送')} title={tr('Send', '发送', '傳送')} disabled={!text.trim() || !chat} onClick={() => void send()}>
            <Icon name="arrow.up" size={0.8} />
          </button>
        )}
      </footer>
      <Grip edge="right" label={tr('Chat width', '对话宽度', '對話寬度')} {...grip} />
      <Grip edge="bottom" label={tr('Chat height', '对话高度', '對話高度')} size={grip.other.size} range={grip.other.range} onSize={(h) => grip.onSize(h && grip.size(), h)} />
      <Grip edge="corner" label={tr('Chat size', '对话大小', '對話大小')} {...grip} />
    </section>
  )
}

const box = () => document.querySelector<HTMLElement>('.chat')!
const room = () => box().parentElement!
const grip = {
  size: () => box().offsetWidth,
  range: (): [number, number] => [380, room().clientWidth - 28],
  onSize: (w?: number, h?: number) => ({ chat: w ? ([w, h ?? box().offsetHeight] as [number, number]) : undefined }),
  other: { size: () => box().offsetHeight, range: (): [number, number] => [220, room().clientHeight - 78] }
}

/** 连续的步骤合为一组。 */
function group(items: ChatItem[]): (ChatItem | Step[])[] {
  const out: (ChatItem | Step[])[] = []
  for (const it of items) {
    const prev = out.at(-1)
    if (it.type !== 'step') out.push(it)
    else if (Array.isArray(prev)) prev.push(it)
    else out.push([it])
  }
  return out
}

const STEP: Record<Step['kind'], SymbolName> = { command: 'terminal', search: 'magnifyingglass', tool: 'puzzlepiece.extension' }

function Steps({ steps }: { steps: Step[] }) {
  const now = steps.at(-1)!
  const running = now.state === 'running'
  return (
    <details className="steps">
      <summary>
        <Icon name={STEP[now.kind]} size={0.7} />
        <span className={running ? 'shimmer' : ''}>{running || steps.length === 1 ? now.title.split('\n')[0] : tr(many(steps.length, 'step'), `${steps.length} 个步骤`, `${steps.length} 個步驟`)}</span>
        <Icon name="chevron.right" size={0.5} />
      </summary>
      {steps.map((s) => (
        <pre key={s.id} className={s.state}>
          <b>{s.title}</b>
          {s.detail && `\n${s.detail.trimEnd()}`}
        </pre>
      ))}
    </details>
  )
}

const Files = memo(function Files({ item }: { item: FileEdits }) {
  return (
    <div className={`edits ${item.state}`}>
      {item.files.map((f) => (
        <details key={f.path}>
          <summary {...whole(f.path)}>
            <Icon name="doc.plaintext" size={0.72} />
            <span>{f.path.split('/').pop()}</span>
            <ins>+{f.added}</ins>
            <del>−{f.removed}</del>
            <Icon name="chevron.right" size={0.5} />
          </summary>
          <pre>
            {f.diff.split('\n').map((l, i) => (
              <span key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'cut' : l.startsWith('@@') ? 'at' : ''}>{l || ' '}</span>
            ))}
          </pre>
        </details>
      ))}
    </div>
  )
})

const titleOf = (kind: ChatRequest['kind']) => ({ command: tr('Run this command?', '运行命令', '執行指令'), files: tr('Edit these files?', '修改文件', '修改檔案'), permission: tr('Allow access?', '访问权限', '取用權限'), tool: '', trust: '', question: '' })[kind]

function Request({ request: r, name }: { request: ChatRequest; name: string }) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const reply = (a: ChatAnswer) => void attempt(window.api.chatAnswer(r.id, a))
  if (r.questions) {
    const ready = r.questions.every((q) => answers[q.id]?.trim())
    return (
      <div ref={leaving} className="request">
        {r.questions.map((q) => (
          <div key={q.id} className="question">
            <h3>{q.text}</h3>
            <div className="choices">
              {q.options.map((o) => (
                <button key={o} className="pill" {...whole(o)} aria-pressed={answers[q.id] === o} onClick={() => setAnswers({ ...answers, [q.id]: o })}>{o}</button>
              ))}
            </div>
            <input
              type={q.secret ? 'password' : 'text'}
              aria-label={q.text}
              value={q.options.includes(answers[q.id]) ? '' : (answers[q.id] ?? '')}
              onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
            />
          </div>
        ))}
        <div className="actions">
          <button className="primary" disabled={!ready} onClick={() => reply(answers)}>{tr('Answer', '回答', '回答')}</button>
        </div>
      </div>
    )
  }
  const trust = r.kind === 'trust'
  return (
    <div ref={leaving} className="request" role="alertdialog" aria-label={titleOf(r.kind) || name}>
      <h3>{trust ? tr(`Trust the Codex settings in “${name}”?`, `信任“${name}”中的 Codex 设置？`, `信任「${name}」中的 Codex 設定？`) : r.kind === 'tool' ? r.reason : titleOf(r.kind)}</h3>
      {r.text && (r.kind === 'tool' ? <p>{r.text}</p> : <pre>{r.text}</pre>)}
      {r.reason && r.kind !== 'tool' && <p>{r.reason}</p>}
      <div className="actions">
        <button className="pill" onClick={() => reply('deny')}>{trust ? tr('Don’t Trust', '不信任', '不信任') : tr('Deny', '拒绝', '拒絕')}</button>
        {r.session && <button className="pill" onClick={() => reply('session')}>{tr('Allow for This Chat', '本次对话都允许', '這次對話都允許')}</button>}
        <button className="primary" onClick={() => reply('allow')}>{trust ? tr('Trust', '信任', '信任') : tr('Allow', '允许', '允許')}</button>
      </div>
    </div>
  )
}
