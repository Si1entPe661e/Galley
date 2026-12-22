import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { basename, isAbsolute, join, relative } from 'node:path'
import { tr } from '../shared/i18n'
import type { Chat, ChatAnswer, ChatItem, ChatRequest, ChatThread, Settings, Trust } from '../shared/types'
import { type Codex, message } from './codex'

type Json = any

interface Session {
  chat: Chat
  /** 线程已在当前 Codex 进程中载入。 */
  live: boolean
  /** 载入线程时带上的提示词，压缩上下文后 Codex 会恢复成它。 */
  base: string
  turn: string | null
  stopped: boolean
  /** 本轮可能改动了文件。 */
  touched: boolean
  waiting: Map<string, (a: ChatAnswer | null) => void>
  dirty: Map<string, ChatItem>
  timer: NodeJS.Timeout | null
}

// 与 Codex 编辑器插件相同的写法，其他 Codex 客户端也能正确显示
const REQUEST = '## My request for Codex:'
const LIMIT = 20000
const SOURCES = ['cli', 'vscode', 'exec', 'appServer']
/** 这些文件只在受信任的项目里生效。 */
const GUIDES = ['AGENTS.md', 'AGENTS.override.md', '.codex']

const mark = (prompt: string) => prompt && createHash('sha1').update(prompt).digest('hex').slice(0, 12)
const wrap = (prompt: string) => `<galley_instructions>\n${prompt}\n</galley_instructions>`
const request = (text: string) => text.slice(text.lastIndexOf(REQUEST) + 1 && text.lastIndexOf(REQUEST) + REQUEST.length).trim()
const within = (root: string, path: string) => {
  const r = isAbsolute(path) ? relative(root, path) : path
  return r.startsWith('..') ? path : r
}
const unwrap = (command: string) => {
  const m = /^\S*\/?(?:zsh|bash|sh) -l?c ([\s\S]+)$/.exec(command)
  if (!m) return command
  const q = m[1]
  return /^'[\s\S]*'$/.test(q) ? q.slice(1, -1).replace(/'\\''|'"'"'/g, "'") : /^"[\s\S]*"$/.test(q) ? q.slice(1, -1).replace(/\\(["\\$`])/g, '$1') : q
}
const stateOf = (status: string) => (status === 'inProgress' ? 'running' : status === 'completed' ? 'done' : 'failed')

export function toItem(it: Json, root: string): ChatItem | null {
  switch (it.type) {
    case 'userMessage': {
      const text = request(it.content.filter((c: Json) => c.type === 'text').map((c: Json) => c.text).join('\n'))
      return text ? { id: it.clientId ?? it.id, type: 'user', text } : null
    }
    case 'agentMessage':
    case 'plan':
      return { id: it.id, type: 'text', text: it.text }
    case 'commandExecution':
      return { id: it.id, type: 'step', kind: 'command', title: unwrap(it.command), detail: (it.aggregatedOutput ?? '').slice(-LIMIT), state: stateOf(it.status) }
    case 'mcpToolCall':
      return { id: it.id, type: 'step', kind: 'tool', title: `${it.server} · ${it.tool}`, detail: it.error?.message ?? '', state: stateOf(it.status) }
    case 'webSearch':
      return { id: it.id, type: 'step', kind: 'search', title: it.query, detail: '', state: 'done' }
    case 'fileChange':
      return {
        id: it.id,
        type: 'files',
        state: stateOf(it.status),
        files: it.changes.map((c: Json) => {
          const sign = c.kind.type === 'add' ? '+' : c.kind.type === 'delete' ? '-' : ''
          const lines = c.diff.replace(/\n$/, '').split('\n').map((l: string) => sign + l)
          return {
            path: within(root, c.path),
            diff: lines.join('\n').slice(0, LIMIT * 2),
            added: lines.filter((l: string) => /^\+(?!\+\+ )/.test(l)).length,
            removed: lines.filter((l: string) => /^-(?!-- )/.test(l)).length
          }
        })
      }
    default:
      return null
  }
}

/** 权限申请里提到的路径与网络。 */
function permissions(p: Json): string {
  const out: string[] = []
  const visit = (v: Json) => {
    if (typeof v === 'string' && v.startsWith('/')) out.push(v)
    else if (v && typeof v === 'object') Object.values(v).forEach(visit)
  }
  visit(p?.fileSystem)
  if (p?.network?.enabled) out.push(tr('Network', '网络'))
  return [...new Set(out)].join('\n')
}

/** 每个项目文件夹一段对话，由 Codex 在该文件夹中执行。 */
export class Chats extends EventEmitter {
  private sessions = new Map<string, Session>()
  private codex: Codex
  private settings: () => Settings
  private save: (patch: Partial<Settings>) => Promise<unknown>

  constructor(codex: Codex, settings: () => Settings, save: (patch: Partial<Settings>) => Promise<unknown>) {
    super()
    this.codex = codex
    this.settings = settings
    this.save = save
    codex.on('event', (method: string, p: Json) => this.receive(method, p))
    codex.on('down', () => this.down())
    codex.handle = (method, p, id) => this.ask(method, p, id)
  }

  get busy() {
    return [...this.sessions.values()].some((s) => s.chat.running)
  }

  private session(root: string): Session {
    let s = this.sessions.get(root)
    if (!s) {
      s = {
        chat: { root, name: basename(root), threadId: null, items: [], running: false, requests: [] },
        live: false, base: '', turn: null, stopped: false, touched: false, waiting: new Map(), dirty: new Map(), timer: null
      }
      this.sessions.set(root, s)
    }
    return s
  }

  // 发往界面

  private push(s: Session) {
    if (s.timer) clearTimeout(s.timer)
    s.timer = null
    s.dirty.clear()
    this.emit('chat', { chat: s.chat })
  }

  /** 流式内容合并发送。 */
  private touch(s: Session, item: ChatItem) {
    const i = s.chat.items.findIndex((x) => x.id === item.id)
    if (i < 0) s.chat.items.push(item)
    else s.chat.items[i] = item
    s.dirty.set(item.id, item)
    s.timer ??= setTimeout(() => {
      s.timer = null
      this.emit('chat', { root: s.chat.root, items: [...s.dirty.values()] })
      s.dirty.clear()
    }, 40)
  }

  // 对话

  async open(root: string): Promise<Chat> {
    const s = this.session(root)
    const saved = this.settings().chats?.[root]
    if (saved && !s.chat.threadId && !s.chat.items.length) await this.load(root, saved).catch(() => {})
    return s.chat
  }

  async load(root: string, threadId: string): Promise<void> {
    const s = this.session(root)
    const r = await this.codex.rpc('thread/read', { threadId, includeTurns: true })
    await this.leave(s)
    s.chat.threadId = threadId
    s.chat.items = r.thread.turns.flatMap((t: Json) => [
      ...t.items.map((it: Json) => toItem(it, root)).filter(Boolean),
      ...(t.error ? [{ id: `${t.id}-error`, type: 'error', text: t.error.message }] : [])
    ])
    await this.remember(root, threadId)
    this.push(s)
  }

  async fresh(root: string): Promise<void> {
    const s = this.session(root)
    await this.leave(s)
    s.chat.threadId = null
    s.chat.items = []
    await this.remember(root, null)
    this.push(s)
  }

  /** 离开当前对话；再次发送时会重新载入线程。 */
  private async leave(s: Session) {
    if (s.chat.running) await this.stop(s.chat.root)
    s.live = false
    s.turn = null
    s.chat.running = false
    s.chat.requests = []
  }

  async threads(root: string): Promise<ChatThread[]> {
    const { data } = await this.codex.rpc('thread/list', { cwd: root, limit: 20, sortKey: 'updated_at', sourceKinds: SOURCES })
    return data.map((t: Json) => ({ id: t.id, title: (t.name || request(t.preview)).split('\n')[0].slice(0, 40), at: t.updatedAt * 1000 })).filter((t: ChatThread) => t.title)
  }

  private remember(root: string, threadId: string | null) {
    const chats = { ...this.settings().chats }
    if (threadId) chats[root] = threadId
    else delete chats[root]
    return this.save({ chats })
  }

  /** 沙箱与审批沿用用户的 Codex 设置；未设置时只允许写项目文件夹，越界时询问。 */
  private async options(s: Session): Promise<Json> {
    const { root } = s.chat
    const { config } = await this.codex.rpc('config/read', { cwd: root })
    const set = config.sandbox_mode || config.default_permissions
    const prompt = this.prompt()
    s.base = mark(prompt)
    const out: Json = {
      cwd: root,
      model: this.settings().model,
      ...(prompt && { developerInstructions: [config.developer_instructions, wrap(prompt)].filter(Boolean).join('\n\n') }),
      ...(set ? {} : { sandbox: 'workspace-write' }),
      ...(config.approval_policy ? {} : { approvalPolicy: 'on-request' })
    }
    if (!config.projects?.[root]?.trust_level) {
      let trust: Trust | undefined = this.settings().trust?.[root]
      const guides = GUIDES.filter((f) => existsSync(join(root, f)))
      if (!trust && guides.length) {
        const a = await this.request(s, `trust-${randomUUID()}`, { kind: 'trust', text: guides.join('\n'), reason: null, session: false })
        if (a) {
          trust = a === 'deny' ? 'untrusted' : 'trusted'
          await this.save({ trust: { ...this.settings().trust, [root]: trust } })
        }
      }
      // 随线程传入，不写进用户的 config.toml
      out.config = { projects: { [root]: { trust_level: trust ?? 'untrusted' } } }
    }
    return out
  }

  private prompt = () => this.settings().prompt?.trim() ?? ''

  private prompted(threadId: string, value: string) {
    const prompted = { ...this.settings().prompted }
    if (value) prompted[threadId] = value
    else delete prompted[threadId]
    return this.save({ prompted })
  }

  /** developerInstructions 只在对话开始时生效；之后改过提示词，就追加一条取代它。 */
  private async instruct(threadId: string) {
    const prompt = this.prompt()
    if (mark(prompt) === (this.settings().prompted?.[threadId] ?? '')) return
    const text = prompt ? `This replaces any earlier <galley_instructions>.\n\n${wrap(prompt)}` : 'All earlier <galley_instructions> are withdrawn and no longer apply.'
    await this.codex.rpc('thread/inject_items', { threadId, items: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text }] }] })
    await this.prompted(threadId, mark(prompt))
  }

  async send(root: string, text: string, context: string | null): Promise<void> {
    const s = this.session(root)
    const id = randomUUID()
    const steer = s.chat.running && s.turn
    if (s.chat.running && !steer) throw new Error(tr('Still connecting to Codex', '正在连接 Codex'))
    s.chat.items.push({ id, type: 'user', text })
    s.chat.running = true
    s.stopped = false
    this.push(s)
    const input = [{ type: 'text', text: context ? `# Context from my IDE setup:\n\n## Active file: ${context}\n\n${REQUEST}\n${text}` : text, text_elements: [] }]
    try {
      if (steer) {
        const ok = await this.codex.rpc('turn/steer', { threadId: s.chat.threadId, clientUserMessageId: id, input, expectedTurnId: steer }).then(() => true, () => false)
        if (ok) return
        s.chat.running = true
      }
      if (this.codex.state.status === 'signedOut') throw new Error(tr('Sign in to Codex first', '尚未登录 Codex'))
      if (!s.live) {
        const options = await this.options(s)
        if (s.stopped) return this.finish(s)
        const fresh = !s.chat.threadId
        const r = !fresh
          ? await this.codex.rpc('thread/resume', { threadId: s.chat.threadId, excludeTurns: true, ...options })
          : await this.codex.rpc('thread/start', { ...options, ephemeral: !!process.env.ZHUPI_EPHEMERAL })
        s.chat.threadId = r.thread.id
        s.live = true
        if (fresh && s.base) await this.prompted(r.thread.id, s.base)
        if (!r.thread.ephemeral) await this.remember(root, r.thread.id)
        if (s.stopped) return this.finish(s)
      }
      await this.instruct(s.chat.threadId!)
      const { model, effort } = this.settings()
      s.touched = false
      const r = await this.codex.rpc('turn/start', { threadId: s.chat.threadId, clientUserMessageId: id, input, model, effort })
      if (s.chat.running) s.turn ??= r.turn.id
      if (s.stopped) await this.stop(root)
    } catch (e) {
      this.finish(s, message(e))
    }
  }

  async stop(root: string): Promise<void> {
    const s = this.session(root)
    s.stopped = true
    for (const done of [...s.waiting.values()]) done(null)
    if (s.turn) await this.codex.rpc('turn/interrupt', { threadId: s.chat.threadId, turnId: s.turn }).catch(() => {})
  }

  private finish(s: Session, error?: string) {
    if (!s.chat.running) return
    s.chat.running = false
    s.turn = null
    s.chat.requests = []
    s.waiting.clear()
    s.chat.items = s.chat.items.map((it) => ('state' in it && it.state === 'running' ? { ...it, state: 'failed' } : it))
    if (error) s.chat.items.push({ id: randomUUID(), type: 'error', text: error })
    this.push(s)
    this.emit('finished', s.chat, s.touched)
    s.touched = false
  }

  private down() {
    for (const s of this.sessions.values()) {
      s.live = false
      this.finish(s, tr('Codex disconnected', 'Codex 已断开'))
    }
  }

  // Codex 发来的事件

  private find(threadId: string): Session | undefined {
    return [...this.sessions.values()].find((s) => s.chat.threadId && s.chat.threadId === threadId)
  }

  private receive(method: string, p: Json) {
    const s = this.find(p?.threadId)
    if (!s) return
    const { items } = s.chat
    switch (method) {
      case 'turn/started':
        s.turn = p.turn.id
        if (!s.chat.running) {
          s.chat.running = true
          this.push(s)
        }
        break
      case 'item/started':
      case 'item/completed': {
        if (p.item.type === 'contextCompaction' && method === 'item/completed') void this.prompted(p.threadId, s.base)
        const item = toItem(p.item, s.chat.root)
        if (item?.type === 'files' || item?.type === 'step') s.touched = true
        // 自己发出的消息已经显示；空的回复等有内容再显示
        if (item && !(item.type === 'user' && items.some((x) => x.id === item.id)) && !(item.type === 'text' && !item.text)) this.touch(s, item)
        break
      }
      case 'item/agentMessage/delta':
      case 'item/plan/delta': {
        const old = items.find((x) => x.id === p.itemId)
        this.touch(s, { id: p.itemId, type: 'text', text: (old?.type === 'text' ? old.text : '') + p.delta })
        break
      }
      case 'item/commandExecution/outputDelta': {
        const old = items.find((x) => x.id === p.itemId)
        if (old?.type === 'step') this.touch(s, { ...old, detail: (old.detail + p.delta).slice(-LIMIT) })
        break
      }
      case 'serverRequest/resolved':
        s.waiting.get(String(p.requestId))?.(null)
        break
      case 'turn/completed':
        if (s.turn && p.turn.id && p.turn.id !== s.turn) break
        this.finish(s, p.turn.status === 'failed' ? (p.turn.error?.message ?? tr('Request failed', '请求失败')) : undefined)
        break
    }
  }

  // 需要用户决定的事

  private request(s: Session, id: string, r: Omit<ChatRequest, 'id'>): Promise<ChatAnswer | null> {
    return new Promise((resolve) => {
      s.chat.requests = [...s.chat.requests, { id, ...r }]
      s.waiting.set(id, (a) => {
        s.waiting.delete(id)
        s.chat.requests = s.chat.requests.filter((x) => x.id !== id)
        this.push(s)
        resolve(a)
      })
      this.push(s)
      this.emit('request', s.chat)
    })
  }

  answer(root: string, id: string, a: ChatAnswer) {
    this.session(root).waiting.get(id)?.(a)
  }

  /** 子任务的审批来自别的线程，归到正在进行的对话。 */
  private ask(method: string, p: Json, rpc: number | string): Promise<Json> | null {
    const running = [...this.sessions.values()].filter((s) => s.chat.running)
    const s = this.find(p?.threadId) ?? (running.length === 1 ? running[0] : undefined)
    if (!s) return null
    const id = String(rpc)
    const reason = p.reason ?? null
    const decide = (a: ChatAnswer | null) => ({ decision: a === 'allow' ? 'accept' : a === 'session' ? 'acceptForSession' : a === 'deny' ? 'decline' : 'cancel' })
    switch (method) {
      case 'item/commandExecution/requestApproval':
        return this.request(s, id, { kind: 'command', text: p.command ? unwrap(p.command) : (p.networkApprovalContext?.host ?? ''), reason, session: true }).then(decide)
      case 'item/fileChange/requestApproval': {
        const item = s.chat.items.find((x) => x.id === p.itemId)
        const text = item?.type === 'files' ? item.files.map((f) => f.path).join('\n') : (p.grantRoot ?? '')
        return this.request(s, id, { kind: 'files', text, reason, session: true }).then(decide)
      }
      case 'item/permissions/requestApproval':
        return this.request(s, id, { kind: 'permission', text: permissions(p.permissions), reason, session: true }).then((a) => ({
          permissions: a === 'allow' || a === 'session' ? p.permissions : {},
          scope: a === 'session' ? 'session' : 'turn'
        }))
      case 'item/tool/requestUserInput':
        return this.request(s, id, {
          kind: 'question',
          text: '',
          reason: null,
          session: false,
          questions: p.questions.map((q: Json) => ({ id: q.id, text: q.question, options: (q.options ?? []).map((o: Json) => o.label), secret: q.isSecret }))
        }).then((a) => ({
          answers: a && typeof a === 'object' ? Object.fromEntries(Object.entries(a).map(([k, v]) => [k, { answers: [v] }])) : {}
        }))
      case 'mcpServer/elicitation/request': {
        // 只处理确认类请求；需要填表的由对应工具自行回退
        if (p.mode === 'url' || Object.keys(p.requestedSchema?.properties ?? {}).length) return Promise.resolve({ action: 'cancel', content: null, _meta: null })
        return this.request(s, id, { kind: 'tool', text: p.message, reason: p.serverName, session: false }).then((a) => ({
          action: a === 'allow' ? 'accept' : a === 'deny' ? 'decline' : 'cancel',
          content: a === 'allow' ? {} : null,
          _meta: null
        }))
      }
      default:
        return null
    }
  }
}
