import { SourceContext } from '../shared/context'
import { availableParallelism } from 'node:os'
import { basename } from 'node:path'
import { pictured } from '../shared/looks'
import type { Change, Engine, Numbers } from '../shared/types'
import { type Labels, type Spot, excerpt, labelsIn } from './excerpt'
import { type BuildResult, climb, compile, leftovers, patience, unseen } from './tex'

/** 全文排得这么快时，不必单独排其中几处。 */
const QUICK = 8000
/** 一次单独排几处。 */
const BATCH = 8
/** 连着几次单独排不出来，就只排全文。 */
const TRIES = 3

const sum = (texts: Record<string, string>) => JSON.stringify(texts)

export interface Sheet {
  pdf: Buffer
  synctex: Buffer | null
  numbers: Numbers | null
  /** 排的时候有哪几处修改。 */
  with: Change[]
  /** 看得到哪几处；全文的没有这一项。 */
  only?: string[]
  texts: Record<string, string>
  key: string
  up: number
}

export interface Job {
  id: string
  root: string
  main: string
  engine: Engine
  pace?: number
  /** 改之前的源文件与它本来就有的错误。 */
  texts: Record<string, string>
  known: string[]
  apply: (changes: Change[]) => Record<string, string>
  /** 一处修改在改后源码中的起点。 */
  landed: (changes: Change[], c: Change) => number
  show: (sheet: Sheet) => Promise<void>
  /** 全文编译完一次。 */
  timed: (r: BuildResult) => void
}

/**
 * Codex 还在写时就开始排版：看样子的修改几处一起单独排，全文在后台一遍遍地排。
 * 单独排只是为了早些看到，排不出来就等全文；最后仍以全文为准。
 */
export class Press {
  private job: Job
  private changes: Change[] = []
  private context?: SourceContext
  /** 单独排过的，不论成没成。 */
  private tried = new Set<string>()
  private faults = new Map<string, string[]>()
  private urgent: string | null = null
  private closed = false
  private abort = new AbortController()
  private wake: (() => void)[] = []
  /** 第几次变化。 */
  private turn = 0
  private drafting: boolean
  private mirrored = false
  /** 核心少的电脑一次只排一份。 */
  private single = availableParallelism() < 4
  private misses = 0
  private up: number
  private aux!: Promise<Record<string, string>>
  private labels: Labels = new Map()
  /** 正在排或刚排完的全文。 */
  private whole: { key: string; result: Promise<BuildResult>; abort: AbortController } | null = null

  constructor(job: Job) {
    this.job = job
    this.up = climb(job.main, job.texts)
    this.drafting = !job.pace || job.pace > QUICK
    this.recall()
    if (this.single) void this.loop(async () => (await this.drafts()) || (await this.full()))
    else {
      void this.loop(() => this.drafts())
      void this.loop(() => this.full())
    }
  }

  /** 取来上次编译全文留下的编号与引用。 */
  private recall() {
    const { id, root, main } = this.job
    this.aux = leftovers(id, root, main, this.up).catch(() => ({})).then((files) => {
      this.labels = labelsIn(Object.entries(files).filter(([p]) => p.endsWith('.aux')).map(([, t]) => Buffer.from(t, 'latin1').toString('utf8')).join('\n'))
      return files
    })
  }

  /** 到目前为止改好的。 */
  update(changes: Change[]) {
    this.changes = changes.map((c) => {
      const copy = { ...c }
      const context = this.context ??= new SourceContext(this.job.main, this.job.texts)
      context.attach(copy)
      return copy
    })
    this.ring()
  }

  /** 正在看的先排。 */
  first(id: string) {
    this.urgent = id
  }

  /** 等这些文件里的几处单独排完，返回新出现的错误。排得太慢就不等了。 */
  async settle(files: string[]): Promise<string[]> {
    const until = Date.now() + 30000
    while (!this.closed && this.drafting && Date.now() < until && this.waiting().some((c) => files.includes(c.file))) await this.rest(until - Date.now())
    const out = files.flatMap((f) => this.faults.get(f) ?? [])
    for (const f of files) this.faults.delete(f)
    return out
  }

  /** 不再继续。正在排的全文如果就是 texts，接着用它的结果。 */
  async take(texts: Record<string, string>): Promise<BuildResult | null> {
    const { whole } = this
    if (whole?.key === sum(texts)) {
      this.closed = true
      this.abort.abort()
      this.ring()
      const r = await whole.result
      return r.pdf ? r : null
    }
    this.close()
    return null
  }

  close() {
    this.closed = true
    this.abort.abort()
    this.whole?.abort.abort()
    this.ring()
  }

  private ring() {
    this.turn++
    for (const f of this.wake.splice(0)) f()
  }

  /** 等到有变化，或过了 ms。 */
  private rest(ms?: number) {
    return new Promise<void>((resolve) => {
      if (this.closed) return resolve()
      this.wake.push(resolve)
      if (ms !== undefined) setTimeout(resolve, ms)
    })
  }

  private async loop(once: () => Promise<boolean>) {
    while (!this.closed) {
      const { turn } = this
      const did = await once().catch(() => {
        // 磁盘写满一类的意外：不再提前排，最后照常编译
        this.close()
        return true
      })
      if (did) this.ring()
      else if (this.turn === turn) await this.rest()
    }
  }

  // 单独排

  private waiting = () => this.changes.filter((c) => !this.tried.has(c.id) && c.chosen >= 0 && !!c.candidates[c.chosen]?.trim() && pictured(c))

  private async drafts(): Promise<boolean> {
    if (!this.drafting) return false
    const list = this.waiting()
    if (!list.length) return false
    const batch = [...list.filter((c) => c.id === this.urgent), ...list.filter((c) => c.id !== this.urgent)].slice(0, BATCH)
    await this.draft(batch)
    for (const c of batch) this.tried.add(c.id)
    if (this.misses >= TRIES) this.drafting = false
    return true
  }

  private limit = () => Math.min(patience(this.job.pace), Math.max(60000, (this.job.pace ?? 0) * 3))

  private async once(texts: Record<string, string>, spots: Spot[]) {
    const { id, root, main, engine } = this.job
    const cut = excerpt(main, texts, spots, this.labels)
    if (!cut) return null
    const r = await compile(`${id}-draft`, root, main, engine, cut.sources, { once: true, up: this.up, aux: await this.aux, limit: this.limit(), signal: this.abort.signal, mirrored: this.mirrored })
    this.mirrored = true
    return { r, placed: cut.placed }
  }

  private async draft(batch: Change[]): Promise<void> {
    const all = this.changes
    const texts = this.job.apply(all)
    await this.aux
    const done = await this.once(texts, batch.map((c) => {
      const start = this.job.landed(all, c)
      return { file: c.file, start, end: start + c.candidates[c.chosen].length }
    }))
    if (this.closed || !done) return
    const { r, placed } = done
    const mine = batch.filter((c, i) => placed[i])
    if (!mine.length) return
    if (r.late || !r.pdf || r.errors.length) {
      const before = await this.once(this.job.texts, mine.map((c) => ({ file: c.file, start: c.offset, end: c.offset + c.original.length })))
      if (this.closed) return
      const fresh = unseen(r.errors, before?.r.errors ?? [])
      const owner = (e: string) => {
        const name = /^(.+?):\d+: /.exec(e)?.[1]
        return name && mine.map((c) => c.file).find((f) => f === name.replace(/^\.\//, '') || basename(f) === basename(name))
      }
      if (r.late || (!r.pdf && !fresh.length) || !fresh.every(owner)) {
        // 分开再排，找出是哪一处
        if (mine.length > 1) {
          for (const c of mine) if (!this.closed && this.misses < TRIES) await this.draft([c])
        } else if (r.late && before && !before.r.late) this.blame(mine[0].file, `${mine[0].file}: typesetting this takes too long; it was stopped after ${Math.round(this.limit() / 1000)} seconds`)
        else this.misses++
        return
      }
      for (const e of fresh) this.blame(owner(e)!, e)
    }
    this.misses = 0
    // 没有读到的文件，排出来的不是它
    const good = mine.filter((c) => !this.faults.has(c.file) && (c.file === this.job.main || !r.inputs.length || (r.inputs.includes(c.file) && !r.left.includes(c.file))))
    if (good.length && r.pdf) await this.job.show({ pdf: r.pdf, synctex: r.synctex, numbers: r.numbers, with: all, only: good.map((c) => c.id), texts, key: `${this.job.id}-draft`, up: this.up })
  }

  private blame(file: string, error: string) {
    this.faults.set(file, [...(this.faults.get(file) ?? []), error])
  }

  // 全文

  private async full(): Promise<boolean> {
    const all = this.changes
    if (!all.length) return false
    // 正在写的多等一会儿，几处一起排
    await new Promise((r) => setTimeout(r, 1500))
    if (this.closed) return false
    // 等的时候又写好了几处，先看到它们
    if (this.single && this.drafting && this.waiting().length) return true
    const { id, root, main, engine, known, pace } = this.job
    const now = this.changes
    const texts = this.job.apply(now)
    const key = sum(texts)
    if (this.whole?.key === key) return false
    const abort = new AbortController()
    const result = compile(id, root, main, engine, texts, { limit: patience(pace), signal: abort.signal, up: this.up, aux: await this.aux })
    this.whole = { key, result, abort }
    const r = await result
    if (this.closed) return false
    this.job.timed(r)
    if (r.pdf && !Object.keys(await this.aux).length) this.recall()
    if (r.late) {
      // 太慢，不再提前排全文
      this.full = async () => false
      return false
    }
    const fresh = unseen(r.errors, known)
    if (r.pdf && !fresh.length) await this.job.show({ pdf: r.pdf, synctex: r.synctex, numbers: r.numbers, with: now, texts, key: id, up: this.up })
    // 歇一会儿，给别的程序留出余地
    if (this.changes === now) return false
    await new Promise((r2) => setTimeout(r2, Math.min(r.took, 20000)))
    return true
  }
}
