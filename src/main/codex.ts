import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { isThrifty } from '../shared/models'
import { tr } from '../shared/i18n'
import type { CodexState, Progress } from '../shared/types'
import { ready, which } from './env'
import { CACHE } from './home'
import { log } from './log'

type Json = any

/** 一轮进行到哪里；text 是已经写出的部分。 */
export interface Stream {
  step: Progress['step']
  thought: string
  text: string
}

interface Turn extends Stream {
  /** thought 属于哪一段概括。 */
  part: string
  watch?: (s: Stream) => void
  error: string | null
  resolve(text: string): void
  reject(err: Error): void
}

export interface AskInput {
  text: string
  images?: string[]
}

/** 逐字到达的内容，完成时会再整段发来。 */
const PIECES = /delta$/i
/** 里面有登录信息或用户的 Codex 设置，只记名称。 */
const PRIVATE = /^(account|config)\//

/** 通过 codex app-server（stdio JSON-RPC）复用本机的 Codex 登录。 */
export class Codex extends EventEmitter {
  state: CodexState = {
    status: 'starting',
    email: null,
    plan: null,
    usage: [],
    models: [],
    signingIn: false
  }
  private proc: ChildProcessWithoutNullStreams | null = null
  private starting: Promise<void> | null = null
  private seq = 0
  private pending = new Map<number, { method: string; since: number; resolve(v: Json): void; reject(e: Error): void }>()
  private turns = new Map<string, Turn>()
  private overrides: Record<string, Json> = {}
  private summary = 'auto'
  private loginId: string | null = null
  private openUrl: (url: string) => void
  /** 处理 Codex 发来的审批等请求；返回 null 表示不支持。 */
  handle: ((method: string, params: Json, id: number | string) => Promise<Json> | null) | null = null

  constructor(openUrl: (url: string) => void) {
    super()
    this.openUrl = openUrl
  }

  private patch(p: Partial<CodexState>) {
    this.state = { ...this.state, ...p }
    this.emit('state', this.state)
  }

  async start(): Promise<void> {
    if (this.proc) return
    this.starting ??= this.boot().finally(() => (this.starting = null))
    return this.starting
  }

  private async boot(): Promise<void> {
    await ready
    const bin = process.env.ZHUPI_CODEX || (await which('codex'))
    if (!bin) {
      this.patch({ status: 'missing' })
      throw new Error(tr('Codex not found', '未找到 Codex', '找不到 Codex'))
    }
    const cwd = join(CACHE, 'codex')
    await mkdir(cwd, { recursive: true })
    const proc = spawn(bin, ['app-server'], { cwd, env: process.env })
    this.proc = proc
    proc.stderr.on('data', (d) => log('codex', 'stderr', String(d)))
    proc.stdin.on('error', () => {})
    proc.on('error', () => this.down(tr('Codex couldn’t start', 'Codex 无法启动', 'Codex 無法啟動')))
    proc.on('exit', () => this.down(tr('Codex quit', 'Codex 已退出', 'Codex 已結束')))
    createInterface({ input: proc.stdout }).on('line', (l) => this.receive(l))
    try {
      await this.call('initialize', {
        clientInfo: { name: 'galley', title: 'Galley', version: '0.1.0' },
        capabilities: { experimentalApi: true, requestAttestation: false }
      })
      this.send({ method: 'initialized' })
      const { config } = await this.call('config/read', {})
      this.summary = config?.model_reasoning_summary ?? 'auto'
      this.overrides = { notify: [], 'features.hooks': false }
      for (const name of Object.keys(config?.mcp_servers ?? {})) this.overrides[`mcp_servers.${name}.enabled`] = false
      await this.refresh()
    } catch (e) {
      this.patch({ status: 'error', error: message(e) })
      throw e
    }
  }

  private down(reason: string) {
    if (!this.proc) return
    this.proc = null
    log('codex', 'down', undefined, { error: reason })
    const err = new Error(reason)
    for (const p of this.pending.values()) p.reject(err)
    for (const t of this.turns.values()) t.reject(err)
    this.pending.clear()
    this.turns.clear()
    this.patch({ status: 'error', error: reason, signingIn: false })
    this.emit('down')
  }

  dispose() {
    const p = this.proc
    this.proc = null
    for (const x of this.pending.values()) x.reject(new Stopped())
    this.pending.clear()
    p?.kill()
  }

  private send(msg: Json) {
    this.proc?.stdin.write(JSON.stringify(msg) + '\n')
  }

  private call(method: string, params: Json, timeout = 60000): Promise<Json> {
    return new Promise((resolve, reject) => {
      if (!this.proc) return reject(new Error(tr('Codex isn’t connected', 'Codex 未连接', 'Codex 未連線')))
      const id = ++this.seq
      const timer = setTimeout(() => {
        this.pending.delete(id)
        log('codex', `← ${method}`, undefined, { ms: timeout, error: 'timeout' })
        reject(new Error(tr('Codex took too long to respond', 'Codex 响应超时', 'Codex 回應逾時')))
      }, timeout)
      this.pending.set(id, {
        method,
        since: Date.now(),
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e))
      })
      log('codex', `→ ${method}`, PRIVATE.test(method) ? undefined : params)
      this.send({ id, method, params })
    })
  }

  /** 直接调用 app-server 的方法，必要时先启动。 */
  async rpc(method: string, params: Json): Promise<Json> {
    await this.start()
    return this.call(method, params)
  }

  private receive(line: string) {
    let m: Json
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (m.method && m.id !== undefined) {
      const { method } = m
      log('codex', `← ${method}`, m.params)
      const answer = this.handle?.(method, m.params, m.id)
      // 用户的答复里可能有不该记下的
      if (answer) void answer.then((result) => (log('codex', `→ ${method}`, /requestUserInput$/.test(method) ? undefined : result), this.send({ id: m.id, result })))
      else this.send({ id: m.id, error: { code: -32601, message: 'unsupported' } })
      return
    }
    if (m.id !== undefined) {
      const p = this.pending.get(m.id)
      this.pending.delete(m.id)
      if (p) log('codex', `← ${p.method}`, PRIVATE.test(p.method) ? undefined : m.result, { ms: Date.now() - p.since, error: m.error && (m.error.message ?? 'failed') })
      if (m.error) p?.reject(new Error(m.error.message ?? tr('Request failed', '请求失败', '請求失敗')))
      else p?.resolve(m.result)
      return
    }
    const p = m.params
    if (!PIECES.test(m.method)) log('codex', `← ${m.method}`, PRIVATE.test(m.method) ? undefined : p, { error: p?.error?.message ?? p?.turn?.error?.message })
    const turn = p?.threadId ? this.turns.get(p.threadId) : undefined
    if (turn) this.follow(turn, m.method, p)
    else this.emit('event', m.method, p)
    switch (m.method) {
      case 'item/completed':
        if (turn && p.item?.type === 'agentMessage') turn.text = p.item.text
        break
      case 'error':
        if (turn && !p.willRetry) turn.error = p.error?.message ?? null
        break
      case 'turn/completed':
        void this.readUsage()
        if (!turn) break
        this.turns.delete(p.threadId)
        if (p.turn.status === 'completed') turn.resolve(turn.text)
        else if (p.turn.status === 'interrupted') turn.reject(new Stopped())
        else turn.reject(new Error(p.turn.error?.message ?? turn.error ?? tr('Request failed', '请求失败', '請求失敗')))
        break
      case 'account/login/completed':
        this.loginId = null
        this.patch({ signingIn: false, error: p.success ? undefined : (p.error ?? undefined) })
        if (p.success) void this.refresh()
        break
      case 'account/updated':
        if (this.state.status === 'ready' || this.state.status === 'signedOut') void this.readAccount()
        break
    }
  }

  /** 把进行中的一轮告诉 watch。 */
  private follow(t: Turn, method: string, p: Json) {
    switch (method) {
      case 'turn/started':
        t.step = 'thinking'
        break
      case 'item/started':
        if (p.item?.type === 'agentMessage') t.text = ''
        else if (p.item?.type === 'commandExecution') Object.assign(t, { step: 'thinking', part: p.item.id, thought: unwrap(p.item.command) })
        else if (p.item?.type === 'reasoning') t.step = 'thinking'
        else return
        break
      case 'item/reasoning/summaryTextDelta': {
        const part = `${p.itemId}/${p.summaryIndex}`
        Object.assign(t, { step: 'thinking', part, thought: (t.part === part ? t.thought : '') + p.delta })
        break
      }
      case 'item/agentMessage/delta':
        t.step = 'writing'
        t.text += p.delta
        break
      case 'error':
        if (!p.willRetry) return
        t.step = 'retrying'
        break
      default:
        return
    }
    t.watch?.(t)
  }

  async refresh(): Promise<void> {
    await this.readAccount()
    await Promise.all([this.readUsage(), this.readModels()])
  }

  private async readAccount() {
    const r = await this.call('account/read', {})
    const a = r.account
    const signedOut = !a && r.requiresOpenaiAuth
    this.patch({
      status: signedOut ? 'signedOut' : 'ready',
      email: a?.type === 'chatgpt' ? a.email : null,
      plan: a?.type === 'chatgpt' ? a.planType : (a?.type ?? null),
      error: undefined,
      ...(signedOut ? { usage: [] } : {})
    })
  }

  private async readUsage() {
    if (this.state.status !== 'ready') return
    try {
      const { rateLimits } = await this.call('account/rateLimits/read', {})
      const usage = [rateLimits?.primary, rateLimits?.secondary]
        .filter(Boolean)
        .map((w: Json) => ({ percent: w.usedPercent, minutes: w.windowDurationMins, resetsAt: w.resetsAt }))
      this.patch({ usage })
    } catch {}
  }

  private async readModels() {
    try {
      const { data } = await this.call('model/list', { limit: 200 })
      this.patch({
        models: data.map((m: Json) => ({
          id: m.id,
          name: m.displayName,
          thrifty: isThrifty(m.id, m.description),
          efforts: m.supportedReasoningEfforts.map((e: Json) => e.reasoningEffort),
          defaultEffort: m.defaultReasoningEffort,
          isDefault: m.isDefault
        }))
      })
    } catch {}
  }

  async signIn(): Promise<void> {
    await this.start()
    const r = await this.call('account/login/start', { type: 'chatgpt' })
    if (r.type !== 'chatgpt') return
    this.loginId = r.loginId
    this.patch({ signingIn: true, error: undefined })
    this.openUrl(r.authUrl)
  }

  async cancelSignIn(): Promise<void> {
    if (this.loginId) await this.call('account/login/cancel', { loginId: this.loginId }).catch(() => {})
    this.loginId = null
    this.patch({ signingIn: false })
  }

  async signOut(): Promise<void> {
    await this.call('account/logout', undefined)
    await this.readAccount()
  }

  async thread(model: string | null, instructions: string): Promise<string> {
    await this.start()
    if (this.state.status === 'signedOut') throw new Error(tr('Sign in to Codex first', '尚未登录 Codex', '尚未登入 Codex'))
    const r = await this.call('thread/start', {
      cwd: join(CACHE, 'codex'),
      model,
      sandbox: 'read-only',
      approvalPolicy: 'never',
      ephemeral: true,
      developerInstructions: instructions,
      config: this.overrides
    })
    return r.thread.id
  }

  async ask<T>(threadId: string, input: AskInput, schema: Json, effort: string | null, signal?: AbortSignal, watch?: (s: Stream) => void): Promise<T> {
    if (signal?.aborted) throw new Stopped()
    const done = new Promise<string>((resolve, reject) =>
      this.turns.set(threadId, { step: 'sending', thought: '', part: '', text: '', error: null, watch, resolve, reject })
    )
    done.catch(() => {})
    watch?.({ step: 'sending', thought: '', text: '' })
    let turnId: string
    try {
      const r = await this.call('turn/start', {
        threadId,
        effort,
        summary: this.summary,
        outputSchema: schema,
        input: [
          { type: 'text', text: input.text, text_elements: [] },
          ...(input.images ?? []).map((path) => ({ type: 'localImage', path }))
        ]
      })
      turnId = r.turn.id
    } catch (e) {
      this.turns.delete(threadId)
      throw e
    }
    const abort = () => {
      this.turns.get(threadId)?.reject(new Stopped())
      this.turns.delete(threadId)
      void this.call('turn/interrupt', { threadId, turnId }).catch(() => {})
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      const text = await done
      const body = /\{[\s\S]*\}/.exec(text)?.[0]
      if (!body) throw new Error(tr('Couldn’t read the reply from Codex', '返回内容无法解析', '無法解析傳回的內容'))
      return JSON.parse(body) as T
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }
}

export class Stopped extends Error {
  constructor() {
    super(tr('Stopped', '已停止', '已停止'))
  }
}

/** 去掉命令外面包的一层 shell。 */
export const unwrap = (command: string) => {
  const m = /^\S*\/?(?:zsh|bash|sh) -l?c ([\s\S]+)$/.exec(command)
  if (!m) return command
  const q = m[1]
  return /^'[\s\S]*'$/.test(q) ? q.slice(1, -1).replace(/'\\''|'"'"'/g, "'") : /^"[\s\S]*"$/.test(q) ? q.slice(1, -1).replace(/\\(["\\$`])/g, '$1') : q
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
