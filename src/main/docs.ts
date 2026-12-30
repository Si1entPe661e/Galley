import { EventEmitter, once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { beside, interrupted, locale, many, series, shown, tr, unnamed } from '../shared/i18n'
import { tableSpans } from '../shared/tables'
import { type Annotation, type Built, type Change, type Cite, type Compared, type Doc, type Engine, type Group, KEPT_DAYS, type Moved, type NewAnnotation, type Numbers, type Progress, type Rect, type Reply, type Settings, type Span, type Titled, type Trashed, type Version } from '../shared/types'
import { flattened } from '../shared/layers'
import { common, compareSources, hunks, lineage, mergeKey, squash, tips } from '../shared/merge'
import { textRects } from '../shared/sticky'
import { folded, keyOf, lineOf, rounds } from '../shared/tree'
import { askedOf, groupAsks, groupName, inOrder, nextLetter, openGroups, within } from '../shared/notes'
import { partial } from '../shared/partial'
import { promptOf } from '../shared/prompts'
import { applyEdits, lineTo, locate, remarkIn, restoreEscapes } from '../shared/text'
import { type Macros, macrosOf } from '../shared/macros'
import { Captions } from './captions'
import { type Codex, Stopped, type Stream, message } from './codex'
import { copied } from './copy'
import { ODD, type Rewrite, Stale, absent, decode, encode, failed, fit, foreign, full, landing, leftovers, readSafely, readTex, remove, replace, rewrite, strays, written } from './disk'
import { EDIT_SCHEMA, type EditReply, type Hint, MERGE_SCHEMA, type MergeReply, PLAN_SCHEMA, ROLL_SCHEMA, WHOLE, citePrompt, drafted, earlierPrompt, editPrompt, letter, mergePrompt, partPrompt, pickSources, planPrompt, rollPrompt, settled, shares, weigh, wish } from './prompt'
import { entire, settle, stepsOf } from '../shared/steps'
import { asked, blank, join as merge, lacks, putBack, saw, unsure } from './join'
import { log } from './log'
import { Press, type Sheet } from './press'
import { Broken, Newer, emptyVersion } from './record'
import { type Cites, references } from './skills'
import { CACHE } from './home'
import { type Trash, bin, into, toss } from './trash'
import { type Places, Store, type Stray, damaged, sha256, uid } from './store'
import { type BuildResult, type BuildOptions, NAMELESS, type SyncSource, bare, climb, collect, compile, findMain, guessEngine, limited, listMains, pdfProducer, pdfToSource, patience, readSource, severed, sourceToPdf, syncAt, twin, unread, unseen, whole } from './tex'

interface Entry {
  doc: Doc
  store: Store
  aborts: Map<string, AbortController>
  builds: Map<string, number>
  /** 刚换了方案、还没有换成的版本 → 换不成时怎样退回去。 */
  undoing: Map<string, () => void>
  /** 最近一次为换方案另存的一份，和它是从哪一版来的。 */
  copied?: { id: string; from: string }
  /** 这次打开后已重试过编译的版本。 */
  retried: Set<string>
  /** 正在后台排的方案。 */
  previews: Map<string, Promise<void>>
  /** 原稿的编译，论文由哪些文件组成要等它。 */
  base: Promise<void>
  /** 正看着的这一版原来就是文件夹里的，文件夹里又变了，还没有换过去。 */
  behind?: string
  /** 刚从哪一版换到了哪一版，窗口里可能还是原来的。 */
  renewed?: { from: string; to: string }
  /** 删版本时回到上级 at 去的批注和空着的组 → 原来在哪一版，放回来时又跟过去。 */
  lent: Map<string, { at: string; to: string }>
  /** 在这台 Mac 上编译时见到论文真的在读的源文件，不是记录里写的。 */
  met: Set<string>
  /** 等着再看一眼文件夹。 */
  later?: NodeJS.Timeout
  /** 正在边写边排的版本。 */
  presses: Map<string, Press>
  /** 先排出来的 PDF，以及排它时的源文件。 */
  proofs: Map<string, { version: string; at: string; synctex: string | null; numbers: Numbers | null; texts: Record<string, string>; files: Map<string, string>; key: string; up: number }>
  /** 版本 → 批注与分组每次改动前的样子，和撤销掉的。 */
  history: Map<string, { past: Notes[]; future: Notes[] }>
}

type Notes = Pick<Version, 'annotations' | 'groups'>
const notesOf = ({ annotations, groups }: Version): Notes => ({ annotations, groups })
/** 最多退回多少步。 */
const STEPS = 200

export const PLAIN = 'document.txt'
const MAX_REPAIRS = 2
/** 同时改几份。 */
const HANDS = 6

export class Docs extends EventEmitter {
  private entries = new Map<string, Entry>()
  private progress = new Map<string, Progress>()
  private timer: NodeJS.Timeout | null = null
  private codex: Codex
  private userData: string
  private trash: Trash
  private settings: () => Settings

  constructor(codex: Codex, userData: string, settings: () => Settings, trash: Trash = into(join(userData, 'trash'))) {
    super()
    this.trash = trash
    this.codex = codex
    this.userData = userData
    this.settings = settings
  }

  private entry(id: string): Entry {
    const e = this.entries.get(id)
    if (!e) throw new Error(tr('This document isn’t open', '文档未打开', '論文未打開'))
    return e
  }

  private version(e: Entry, id: string): Version {
    const v = e.doc.versions.find((x) => x.id === id)
    if (!v) throw new Error(tr('This version no longer exists', '版本不存在', '版本不存在'))
    return v
  }

  private commit(e: Entry) {
    // 已经换成别处改过的那份，后台才做完的不再存
    if (this.entries.get(e.doc.id) !== e) return
    void this.save(e)
    this.emit('doc', e.doc)
  }

  /** 存不下来时说一声；改动还在，下次一起存。返回存成了没有。 */
  private save(e: Entry): Promise<boolean> {
    return this.keep(e).then(
      () => true,
      (err) => (this.emit('notice', message(err)), false)
    )
  }

  private keep(e: Entry): Promise<void> {
    const { store } = e
    const { name } = e.doc
    let now = e
    // 别的 Mac 也写过；不知道分开以前是什么样时，看不出那边删过什么
    const meet = async (theirs: Doc, was?: Doc) => {
      if (was) await this.spare(store, was, theirs)
      const met = await this.meet(now, theirs, was)
      now = met.now
      this.emit('doc', now.doc)
      return { doc: this.counted(now.doc), left: met.left }
    }
    const put = () => store.save(this.counted(e.doc), meet)
    return (store.gone(e.doc.pdfPath) ? this.refill(e).then(put, put) : put()).catch(async (err) => {
      log('app', 'save', { dir: store.dir }, { error: message(err) })
      // 更新的 Galley 接着写过，这里的不能再写进去：另存在旁边，更新以后打开时会合到一起
      if (err instanceof Newer && (await store.aside(now.doc, this.run).then(() => true, () => false))) {
        if (!this.older.has(now.doc.id)) this.emit('notice', message(unsaved(name, err)))
        return void this.older.add(now.doc.id)
      }
      throw unsaved(name, err)
    })
  }

  /** 版本文件夹在用的时候被整个删掉了：文件夹里还有的、推得出来的内容放回去，记录里提到的才打得开。 */
  private async refill(e: Entry): Promise<void> {
    const { doc, store } = e
    const lost = new Set(doc.versions.flatMap((v) => [v.pdf, ...Object.values(v.sources)]).filter((sha) => sha && store.lacks(sha)))
    const back = async (data: Buffer | string | null) => void (data !== null && lost.delete(sha256(data)) && (await store.put(data)))
    await back(await readFile(join(doc.root, doc.pdfPath)).catch(() => null))
    for (const p of new Set(doc.versions.flatMap((v) => Object.keys(v.sources)))) await back(await readSource(doc.root, p).catch(() => null))
    for (const v of doc.versions) {
      if (v.origin !== 'edit' || !Object.values(v.sources).some((sha) => lost.has(sha))) continue
      const texts = await this.origin(e, v).then((from) => this.applied(from, v.changes), () => ({}))
      for (const text of Object.values(texts)) await back(text)
    }
  }

  /** 记录已经由更新的 Galley 接着写，说过一次的论文。 */
  private older = new Set<string>()

  /** 每存一次记一次。记的次数丢了，就看不出对方见过没有，所以多留一些。 */
  private counted(doc: Doc): Doc {
    const { saves = [] } = doc
    const n = saves.find((s) => s.run === this.run)?.n ?? 0
    doc.saves = [...saves.filter((s) => s.run !== this.run).slice(-1000), { run: this.run, n: n + 1 }]
    return doc
  }

  private kept(name: string) {
    this.emit('notice', tr(`Kept another copy of “${name}” as a backup`, `另一份“${name}”已留作备份`, `另一份「${name}」已留作備份`))
  }

  /** 这里的一份是旧版写的，看不出 theirs 有没有见过它：那边没有的、不一样的，先留一份。 */
  private async spare(store: Store, ours: Doc, theirs: Doc) {
    if (!unsure(theirs, ours)) return
    await store.stash(ours)
    if (!theirs.saves) this.kept(ours.name)
  }

  /** 同一篇论文又有一份记录，合进来；合不了的留内容多的。返回现在用的，和有没有哪样只留在那一份里。 */
  private async meet(e: Entry, theirs: Doc, was?: Doc): Promise<{ now: Entry; left: boolean }> {
    const { doc, store } = e
    // 那一份这里早就见过，之后又改过、删过了。旧版接着写的次数不变，和它原来的样子比得出来
    if (theirs.saves && saw(doc, theirs) && !isDeepStrictEqual(theirs.saves, was?.saves)) return { now: e, left: lacks(doc, theirs) }
    const busy = new Set(doc.versions.filter(working).map((v) => v.id))
    // 刚换了方案还在排的，那边已经照原来的接着做了：可以换回去
    const mine = new Set([...doc.versions, ...(doc.trash ?? []).flatMap((t) => t.versions)].map((v) => v.id))
    const under = new Set(theirs.versions.filter((v) => !mine.has(v.id)).flatMap((v) => [v.parentId, ...(v.merged ?? [])]))
    const swapped = new Map(doc.versions.filter((v) => v.building && v.status === 'ready' && under.has(v.id) && !v.changes.some((c) => c.rolling)).map((v) => [v.id, key(v)]))
    for (const id of swapped.keys()) busy.delete(id)
    // 换回去以后，这边选的那个留在备份里
    const picked = new Map(doc.versions.flatMap((v) => (under.has(v.id) && was?.versions.some((w) => w.id === v.id && key(w) !== key(v)) ? [[v.id, key(v)] as const] : [])))
    const ours = picked.size ? structuredClone(doc) : null
    const notes = new Map(doc.versions.map((v) => [v.id, JSON.stringify(notesOf(v))]))
    const met = merge(doc, theirs, was, (v) => busy.has(v.id))
    const [alone, bare] = [blank(doc), blank(theirs)]
    const left = met ? met.left : !alone && !bare
    if (left) this.kept(doc.name)
    if (!met) {
      // 还没有做过什么的，再长也不算数
      if (busy.size || (alone === bare ? JSON.stringify(theirs).length <= JSON.stringify(doc).length : bare)) return { now: e, left }
      await store.stash(doc)
      const next = await this.ready(store, { ...theirs, id: doc.id }, doc.root)
      this.entries.set(doc.id, next)
      return { now: next, left }
    }
    for (const v of doc.versions) {
      if (!swapped.has(v.id) || key(v) === swapped.get(v.id)) continue
      e.builds.set(v.id, (e.builds.get(v.id) ?? 0) + 1)
      e.undoing.delete(v.id)
      v.building = false
    }
    doc.versions = inTime(doc.versions)
    const stayed = new Set(doc.versions.filter((v) => v.stays))
    settle(doc.versions)
    const of = stepsOf(doc.versions)
    const names = new Set<string>()
    for (const v of doc.versions) {
      // 那边做到一半的，不在这里做
      if (working(v) && !busy.has(v.id)) {
        await this.rescue(e, v)
        halted(v)
      }
      const [first] = of.get(v.id)!
      if (first !== v) v.name = first.name
      // 两边各有一个 Version 3，或者都在同一个版本里接着改过时，后做的那个换个名字
      else if (met.added.length && names.has(shown(v.name)) && (unnamed(v.name) || (stayed.has(v) && !v.stays))) v.name = this.nextName(doc)
      names.add(shown(v.name))
      // 撤销以后的样子里没有刚合进来的
      if (notes.get(v.id) !== JSON.stringify(notesOf(v))) this.remember(e, v)
    }
    if (ours && doc.versions.some((v) => picked.has(v.id) && picked.get(v.id) !== key(v))) await store.stash(ours)
    return { now: e, left }
  }

  /** 同一篇论文在两个地方各有一份历史，只能打开其中一份。 */
  private apart() {
    this.emit('notice', tr('Kept another copy of the versions as a backup', '另一份版本已留作备份', '另一份版本已留作備份'))
  }

  // 作者

  /** 正在用的人的编号，写进他做的标注和修改；名字记在 people 里。known 时只更新以前记过的。 */
  private sign(doc: Pick<Doc, 'people'>, known = false): string | undefined {
    const { me, name } = this.settings()
    const was = me ? doc.people?.[me] : undefined
    if (me && name && was?.name !== name && (was || !known)) doc.people = { ...doc.people, [me]: { ...was, name } }
    return me
  }

  /** 改了名字：打开着的论文里跟着换，其余的下次打开时换。 */
  renamed() {
    for (const e of this.entries.values()) {
      const was = e.doc.people
      this.sign(e.doc, true)
      if (e.doc.people !== was) this.commit(e)
    }
  }

  // 进度

  get running(): Progress[] {
    return [...this.progress.values()]
  }

  private begin(e: Entry, v: Version, total: number) {
    this.progress.set(v.id, { doc: e.doc.id, version: v.id, since: Date.now(), step: 'reading', thought: '', drafts: {}, done: 0, total })
    this.emit('progress', this.running)
  }

  private end(v: Version) {
    this.progress.delete(v.id)
    this.emit('progress', this.running)
  }

  /** 逐字到达的内容合并发送。 */
  private report(v: Version, patch: Partial<Progress>) {
    const p = this.progress.get(v.id)
    if (!p) return
    Object.assign(p, patch)
    this.timer ??= setTimeout(() => {
      this.timer = null
      this.emit('progress', this.running)
    }, 80)
  }

  /** 读出已经写好的部分；改正时，还没重写到的沿用上一次的。 */
  private watch = (v: Version, read: (reply: any) => Record<string, string>) => ({ step, thought, text }: Stream) => {
    const now = step === 'writing' ? read(partial(text)) : {}
    this.report(v, { step, thought: thought.replace(/\*\*/g, '').trim(), done: Object.keys(now).length, drafts: { ...this.progress.get(v.id)?.drafts, ...now } })
  }

  /** 几路同时在写时合起来报告；写好的可能有几千处，只带最近的几处。 */
  private watchers(v: Version, n: number) {
    const all = Array.from({ length: n }, () => ({ step: '', count: 0, recent: [] as [string, string][], at: 0 }))
    return all.map((mine, k) => ({
      watch: ({ step, thought, text }: Stream) => {
        // 越写越长，不必每个字都重读一遍
        if (step === 'writing' && step === mine.step && Date.now() - mine.at < 400) return
        const now = step === 'writing' ? Object.entries(drafted(partial(text), [])) : []
        Object.assign(mine, { step, at: Date.now() })
        if (now.length >= mine.count) Object.assign(mine, { count: now.length, recent: now.slice(-6).map(([id, t]) => [`${k} ${id}`, t]) })
        this.report(v, {
          step: all.some((x) => x.step === 'writing') ? 'writing' : step,
          thought: thought.replace(/\*\*/g, '').trim(),
          done: all.reduce((sum, x) => sum + x.count, 0),
          drafts: Object.fromEntries(all.flatMap((x) => x.recent))
        })
      },
      end: () => void (mine.step = 'done')
    }))
  }

  get(id: string): Doc {
    return this.entry(id).doc
  }

  /** 版本存在哪里。 */
  get places(): Places {
    const { store, homes, left, me } = this.settings()
    return { userData: this.userData, store, homes, left, me }
  }

  home(id: string): string {
    return this.entry(id).store.dir
  }

  /** 还有版本没能搬过来的几处。 */
  behind(id: string): string[] {
    return this.entry(id).store.behind
  }

  /** 同一个项目里正在用的。 */
  private beside(root: string): Store[] {
    return [...this.entries.values()].filter((e) => e.doc.root === root).map((e) => e.store)
  }

  /** 打开着的文档都搬到 places 指定的地方，每搬好一个项目就告知它的新位置。 */
  async relocate(places: Places, moved: (root: string, dir: string, behind: string[]) => void): Promise<void> {
    // 正在打开的也要一起搬
    await Promise.allSettled(this.opening.values())
    for (const root of new Set([...this.entries.values()].map((e) => e.doc.root))) {
      const { dir, apart, behind } = await this.turn(root, () => Store.relocate(this.beside(root), root, places))
      moved(root, dir, behind)
      if (apart) this.apart()
    }
  }

  get busy() {
    return this.busyIn()
  }

  /** 这个文件夹里的论文正在改；没有给时看所有的。 */
  busyIn(root?: string): boolean {
    return [...this.entries.values()].some((e) => (!root || e.doc.root === root) && e.doc.versions.some(working))
  }

  /** 都写下来；没有存成的再试一次。返回还是不行的论文。 */
  async flush(): Promise<string[]> {
    const again = (e: Entry) => this.keep(e).then(() => true, () => false)
    const list = await Promise.all([...this.entries.values()].map(async (e) => (((await e.store.flush()) && !e.store.gone(e.doc.pdfPath)) || (await again(e)) ? [] : [e.doc.name])))
    return list.flat()
  }

  /** 忘掉一个文件夹里打开过的论文，它们的版本移到废纸篓；存在这个文件夹里面的，跟着文件夹走。 */
  forget(root: string): Promise<void> {
    return this.turn(root, async () => {
      for (const [id, e] of this.entries) {
        if (e.doc.root !== root) continue
        await e.store.flush()
        this.entries.delete(id)
      }
      const dir = Store.find(root, this.places)
      if (dir && !dir.startsWith(`${root}/`)) await this.trash(dir)
    })
  }

  /** 一个文件夹里的论文，版本和批注都移到废纸篓，论文自己的文件不动。移不过去的照旧打开着。 */
  erase(root: string): Promise<void> {
    return this.turn(root, async () => {
      const open = [...this.entries].filter(([, e]) => e.doc.root === root)
      const shut = (on: boolean) => open.forEach(([, e]) => (e.store.shut = on))
      for (const [id, e] of open) {
        await e.store.flush()
        this.entries.delete(id)
      }
      shut(true)
      try {
        for (const dir of Store.all(root, this.places)) await toss(dir, basename(root), this.trash)
      } catch (err) {
        log('app', 'erase', { root }, { error: String(err) })
        shut(false)
        for (const [id, e] of open) this.entries.set(id, e)
        const name = basename(root)
        throw new Error(tr(`Couldn’t move the versions of “${name}” to the Trash`, `无法把“${name}”的版本移到废纸篓`, `無法把「${name}」的版本丟到垃圾桶`))
      }
    })
  }

  // 打开与同步

  private opening = new Map<string, Promise<Doc>>()
  private turns = new Map<string, Promise<unknown>>()

  /** 同一个项目的版本，打开、搬动、换成别处改过的，一个接一个：不能有两处同时搬，也不能漏掉正在打开的。 */
  private turn<T>(root: string, work: () => Promise<T>): Promise<T> {
    const p = (this.turns.get(root) ?? Promise.resolve()).then(work, work)
    this.turns.set(root, p)
    return p
  }

  /** 这次运行的编号。 */
  private run = uid()

  /** 这次运行里打开过论文的文件夹，照最先用的写法。 */
  private roots = new Set<string>()

  /** 同一个文件夹换一种写法打开，如经过替身：照先前的写法。不然一份记录有两处在写，却都当是自己写的。 */
  async rooted(root: string): Promise<string> {
    const at = (p: string) => realpath(p).catch(() => null)
    const real = !this.roots.has(root) && (await at(root))
    for (const r of this.roots) if (real && (await at(r)) === real) return r
    return root
  }

  /** 还在打开时又点了一次，等的是同一次。 */
  open(root: string, pdfPath: string, fresh = false): Promise<Doc> {
    const key = join(root, pdfPath)
    let p = this.opening.get(key)
    if (!p) {
      // 一个接一个地认，同时用两种写法打开的也认得出来
      const known = this.turn('', async () => {
        const r = await this.rooted(root)
        this.roots.add(r)
        return r
      })
      this.opening.set(key, (p = known.then((r) => this.turn(r, () => this.load(r, pdfPath, fresh))).finally(() => this.opening.delete(key))))
    }
    return p
  }

  /** fresh 时不看以前的记录，从头开始。 */
  private async load(root: string, pdfPath: string, fresh: boolean): Promise<Doc> {
    for (const e of this.entries.values()) if (e.doc.root === root && e.doc.pdfPath === pdfPath) return this.reopen(await this.follow(e), true)
    const store = await Store.open(root, this.places, () => this.apart(), this.beside(root))
    log('app', 'versions', store.dir)
    await store.complete(pdfPath)
    // 可能是刚改了名的，原来的名字下面写到一半的先写完
    for (const s of this.beside(root)) await s.flush()
    const strays = fresh ? [] : await store.strays(pdfPath)
    const old = fresh ? null : ((await this.recall(store, root, pdfPath)) ?? strays[0]?.doc ?? null)
    // 内容到了，记录还没有同步过来：这时另写一份，会和之后到的打架
    if (!old && !fresh && (await store.headless(pdfPath))) throw new Broken(basename(pdfPath, '.pdf'))
    const doc = old ?? (await this.create(store, root, pdfPath))
    const copy = doc.root !== root && (await store.isCopy(doc, this.places))
    const e = await this.ready(store, doc, root)
    // 这次运行里改了名的，只换了大小写的也是，原来的那个不再用；复制出来的另一份项目，编号也一样
    const same = this.entries.get(doc.id)
    if (same?.doc.root === root && !same.doc.versions.some(working) && (!existsSync(join(root, same.doc.pdfPath)) || (await twin(root, [same.doc.pdfPath], pdfPath)))) this.entries.delete(doc.id)
    const other = this.entries.get(doc.id)
    if (copy || other) doc.id = uid() + uid()
    this.entries.set(doc.id, e)
    store.took(pdfPath)
    // 新的编号当时就记下，以后单独打开时才不会又认成原来那一篇
    if (copy || (other && existsSync(join(other.doc.root, other.doc.pdfPath)))) await this.save(e)
    await this.sweep(doc.id)
    await this.sweepUp(doc, store).catch(() => {})
    return this.reopen(await this.gather(e, [...strays, ...(await store.former(root, doc))]), true)
  }

  /** 同步盘另存的那几份都合进来，移进备份：留在那里，之后删掉的下次又会回来。 */
  private async gather(e: Entry, strays?: Stray[]): Promise<Entry> {
    const { id, pdfPath } = e.doc
    strays ??= await e.store.strays(pdfPath)
    if (!strays.length) return e
    const done: { name: string; left: boolean }[] = []
    let now = e
    for (const { name, text, doc, old } of strays) {
      const met = old ? { now, left: false } : await this.meet(now, doc, now.store.base(doc))
      now = met.now
      now.store.used(text)
      done.push({ name, left: met.left })
    }
    if (await this.save(now)) await now.store.retire(pdfPath, done).catch(() => {})
    return this.entries.get(id) ?? now
  }

  /** 以前的记录；坏了或不见了，就换回最近一份好的备份。 */
  private async recall(store: Store, root: string, pdfPath: string): Promise<Doc | null> {
    let broken: Broken | undefined
    const doc = await store.load(pdfPath).catch((err) => {
      if (!(err instanceof Broken)) throw err
      log('app', 'broken', { dir: store.dir, pdfPath })
      broken = err
      return null
    })
    if (doc) {
      await store.tidy(doc).catch(() => {})
      return doc
    }
    const copy = await store.recall(pdfPath)
    if (!copy && broken) throw broken
    if (!copy) return store.adopt(root, pdfPath)
    // 留下备份以后彻底删掉的版本，内容已经不在了
    copy.doc.trash = copy.doc.trash?.filter((t) => t.versions.every((v) => Object.values(v.sources).every((sha) => existsSync(store.objectPath(sha)))))
    const { name } = copy.doc
    const when = new Date(copy.at).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })
    this.emit('notice', tr(`Restored the versions of “${name}” from ${when}`, `“${name}”的版本已从 ${when} 的备份恢复`, `「${name}」的版本已從 ${when} 的備份還原`))
    return copy.doc
  }

  private async ready(store: Store, doc: Doc, root: string): Promise<Entry> {
    doc.root = root
    // 缓存里的文件夹用它起名，记录坏了时不能爬到外面去
    if (!/^[\w-]+$/.test(doc.id)) doc.id = uid() + uid()
    const e: Entry = { doc, store, aborts: new Map(), builds: new Map(), undoing: new Map(), retried: new Set(), previews: new Map(), base: Promise.resolve(), presses: new Map(), proofs: new Map(), history: new Map(), lent: new Map(), met: new Set((await this.far())[root]) }
    for (const v of doc.versions) {
      await this.rescue(e, v)
      halted(v)
    }
    settle(doc.versions)
    // 退出时还没有换到后面收进来的那一次
    if (stepsOf(doc.versions).get(doc.current)?.at(-1)?.id === doc.synced) e.behind = doc.current
    await this.mend(store, doc)
    return e
  }

  /** 别的 Mac 接着改过同一份记录时，换成那边的。这里正在改的先不换，存的时候会合到一起。 */
  private async follow(e: Entry): Promise<Entry> {
    const { id, root, pdfPath } = e.doc
    // 看的时候这里又写了的，也不换
    const apart = async () => this.entries.get(id) === e && !e.doc.versions.some(working) && (await e.store.changed(pdfPath)) && e.store.saved(pdfPath)
    if (await apart()) {
      const store = await Store.open(root, this.places, undefined, this.beside(root))
      // 那边的坏了，就用这里的
      const doc = await store.load(pdfPath).catch((err) => {
        if (err instanceof Newer) throw err
        return null
      })
      if (doc) await this.spare(e.store, e.doc, doc)
      // 那边存的时候还没有见过这里最后写下的：再存一次，就会合到一起
      if (doc && !saw(doc, e.doc)) {
        await this.save(e)
        return this.entries.get(id) ?? e
      }
      const next = doc && (await this.ready(store, { ...doc, id }, root))
      // 读的时候这里可能又改了
      if (next && (await apart())) {
        // 正在看哪一版、看过哪几处，还是这里的
        if (doc.versions.some((v) => v.id === e.doc.current)) next.doc.current = e.doc.current
        const seen = new Map(e.doc.versions.flatMap((v) => v.changes.map((c) => [`${v.id} ${c.id}`, c.seen])))
        for (const v of doc.versions) for (const c of v.changes) c.seen = seen.get(`${v.id} ${c.id}`) ?? c.seen
        this.entries.set(id, next)
        store.took(pdfPath)
        // 那边合的时候，这里写的有的没能合进去
        const [was, now] = [e, next].map((x) => x.doc.saves?.find((s) => s.run === this.run)?.left)
        if (now && !was) this.kept(doc.name)
      }
    }
    return this.entries.get(id) ?? e
  }

  /** 回到窗口时，看看打开着的论文有没有在别处改过；先把没能存下的存下。 */
  async check(): Promise<void> {
    await this.flush()
    for (const e of [...this.entries.values()])
      try {
        await this.turn(e.doc.root, async () => {
          const was = JSON.stringify(e.doc)
          const now = await this.gather(await this.follow(e))
          if (now !== e) this.emit('doc', await this.reopen(now))
          else if (JSON.stringify(e.doc) !== was) this.emit('doc', e.doc)
        })
      } catch (err) {
        log('app', 'follow', undefined, { error: message(err) })
      }
  }

  /** 更新源文件时被关掉，留在用户文件旁边的半份。内容在哪个版本里都有，才是 Galley 写的，可以删。 */
  private async sweepUp(doc: Doc, store: Store): Promise<void> {
    const names = new Set(doc.versions.flatMap((v) => Object.keys(v.sources)))
    for (const dir of new Set([...names].map(dirname)))
      for (const file of await leftovers(join(doc.root, dir), (n) => names.has(join(dir, n)))) {
        const data = await readFile(file)
        const own = join(dir, basename(file).slice(0, -13))
        for (const sha of new Set(doc.versions.map((v) => v.sources[own])))
          if (sha && encode(await store.text(sha).catch(() => '')).subarray(0, data.length).equals(data)) {
            await remove(file)
            break
          }
      }
  }

  /** 上次还没改完就退出时，缓存里留下的先排的几份。 */
  private async sweep(id: string) {
    const dir = join(CACHE, 'proofs', id)
    const left = await readdir(dir).catch(() => [])
    await Promise.all(left.filter((f) => !f.endsWith('.synctex')).map((f) => rm(syncAt(sha256(`${f}${join(dir, f)}.synctex`)), { force: true, recursive: true }).catch(() => {})))
    await rm(dir, { force: true, recursive: true }).catch(() => {})
  }

  /** 以前编译到一半被停掉的，存下了不完整的 PDF：当作没有编译成功。 */
  private async mend(store: Store, doc: Doc): Promise<void> {
    const made = doc.versions.filter((v) => v.origin === 'edit')
    // 只回答了问题的版本用的是原来的 PDF，那是用户自己的
    const own = new Set(doc.versions.filter((v) => v.origin === 'import').map((v) => v.pdf))
    const all = new Set(made.flatMap((v) => [v.pdf, ...Object.values(v.builds).map((b) => b.pdf)]).filter((sha) => !own.has(sha)))
    const broken = new Set<string | null>()
    await Promise.all([...all].map(async (sha) => sha && (await store.cut(sha)) && broken.add(sha)))
    for (const v of made) {
      v.builds = Object.fromEntries(Object.entries(v.builds).filter(([, b]) => !broken.has(b.pdf)))
      if (broken.has(v.pdf)) Object.assign(v, { pdf: null, synctex: null })
      if (v.status !== 'ready' || !v.changes.length || !Object.keys(v.builds).length) continue
      const right = v.builds[key(v)]
      // 0.5.12 及以前，换了方案还没编译完就退出，留下的是换之前的
      if (right?.pdf !== v.pdf) Object.assign(v, right ? built(right) : { pdf: null, synctex: null })
      else if (right?.pdf) {
        // 旧版选了排过的方案，换了 PDF 却没带上编号和错误
        if (right.numbers) v.numbers = right.numbers
        v.buildError ??= right.buildError
      }
    }
  }

  /** opened 是在这里打开的，名字换成现在的。只是换成别处改过的那份时不换：两台 Mac 上的名字不同，会你一次我一次地改下去。 */
  private async reopen(e: Entry, opened = false): Promise<Doc> {
    const was = JSON.stringify(e.doc)
    await this.expire(e)
    if (opened) {
      const n = e.doc.versions.length
      await this.look(e, '', 'look')
      if (lagging(e)) this.along(e)
      else if (e.doc.versions.length > n) e.doc.current = e.doc.synced
    }
    if (opened) this.sign(e.doc, true)
    // 只是打开看看的不重写，别的 Mac 可能正在改同一份
    if (!e.store.holds(e.doc.pdfPath) || JSON.stringify(e.doc) !== was) await this.save(e)
    // 存的时候发现别的 Mac 写的那份更全，就换成了那一份
    const now = this.entries.get(e.doc.id) ?? e
    now.base = this.baseline(now)
    this.recompile(now)
    return now.doc
  }

  /** 之前没有编译成功的版本，看到它时再试一次。 */
  private recompile(e: Entry) {
    const v = e.doc.versions.find((x) => x.id === e.doc.current)
    if (!e.doc.main || !v?.parentId || v.origin !== 'edit' || v.status !== 'ready' || v.building || !v.changes.length || e.retried.has(v.id) || v.late) return
    if (v.pdf && !e.store.lacks(v.pdf)) return
    e.retried.add(v.id)
    this.rebuild(e, v).catch((err) => {
      Object.assign(v, { building: false, buildError: message(err) })
      this.commit(e)
    })
  }

  /** 源文件可能刚被改动，逐个核对已打开的文档。asked 是在 Chat 里提的要求。 */
  async pull(asked = ''): Promise<void> {
    for (const e of this.entries.values()) {
      const was = JSON.stringify(e.doc)
      // 正在改的接着看
      const busy = e.doc.versions.some((v) => v.status === 'writing' || v.status === 'compiling')
      await this.look(e, asked, !busy)
      if (JSON.stringify(e.doc) === was) continue
      this.commit(e)
      e.base = this.baseline(e)
    }
  }

  /** 正看着的论文，刚在别处改过的收进来；读不出来的先不说，要用时会说。writing 是马上要更新源文件。返回要不要换过去看，由窗口看准了再换：可能正写着什么。 */
  async refresh(id: string, writing = false): Promise<boolean> {
    const e = this.entry(id)
    const was = JSON.stringify(e.doc)
    await this.pullFolder(e, '', [], writing ? false : 'look').catch((err) => log('app', 'pull', { root: e.doc.root }, { error: message(err) }))
    if (this.entries.get(id) !== e) return false
    if (JSON.stringify(e.doc) !== was) {
      this.commit(e)
      e.base = this.baseline(e)
    }
    return lagging(e)
  }

  /** 换到文件夹里现在的那一版。 */
  catchUp(id: string) {
    const e = this.entry(id)
    if (!lagging(e)) return
    this.along(e)
    this.commit(e)
    e.base = this.baseline(e)
  }

  /** 自己写的。 */
  private mine = ({ author }: { author?: string }) => !author || author === this.settings().me

  /** 从正看着的换到文件夹里现在的那一版，自己等着提交的批注和空着的组跟过去，提交时照现在的文字改。别人的留在原处，他还看着那一版。 */
  private along(e: Entry) {
    const [from, to] = [e.doc.current, e.doc.synced].map((x) => this.version(e, x))
    this.bring(e, from, to, pending(from).filter(this.mine), idle(from).filter(this.mine))
    e.renewed = { from: from.id, to: to.id }
    e.doc.current = to.id
  }

  /** 还有人在写的，过一会儿再看。 */
  private later(e: Entry) {
    e.later ??= setTimeout(() => {
      e.later = undefined
      this.emit('look')
    }, 2000).unref()
  }

  /** 看看文件夹里有没有改过；有读不出来的就先不收，说一声。 */
  private look(e: Entry, asked?: string, go?: boolean | 'look'): Promise<void> {
    return this.pullFolder(e, asked, [], go).catch((err) => {
      log('app', 'pull', { root: e.doc.root }, { error: message(err) })
      this.emit('notice', message(err.code ? unsaved(e.doc.name, err) : err))
    })
  }

  private blank(doc: Pick<Doc, 'people'>, patch: Partial<Version>): Version {
    return { id: uid(), author: this.sign(doc), ...emptyVersion(), createdAt: Date.now(), ...patch }
  }

  private async create(store: Store, root: string, pdfPath: string): Promise<Doc> {
    const pdf = await readFile(join(root, pdfPath))
    const main = await findMain(root, pdfPath)
    const files = main ? (await this.gathered(root, main, undefined, true)).files : {}
    const by: Pick<Doc, 'people'> = {}
    const first = this.blank(by, { name: tr('Original', '原稿', '原稿'), origin: 'import', pdf: await store.put(pdf), sources: await store.putAll(files) })
    return {
      ...by,
      id: uid() + uid(),
      root,
      pdfPath,
      name: basename(pdfPath).replace(/\.pdf$/i, ''),
      main,
      engine: main ? guessEngine(files[main], pdfProducer(pdf)) : 'pdflatex',
      versions: [first],
      current: first.id,
      synced: first.id
    }
  }

  /** 源文件刚改过这么久以内的，可能还没有写完。 */
  private quiet = 500

  /** 论文的各个源文件。有人正在写时等它停下，免得收下的只有一半；一直不停的，busy 为真。had 是已经有的，和它一样的不用等，如 Galley 自己刚写的。 */
  private async gathered(root: string, main: string, inputs?: string[], easy = false, had: Record<string, string> = {}): Promise<{ files: Record<string, string>; busy: boolean }> {
    for (let left = 3; ; left--) {
      const files = await collect(root, main, inputs, easy)
      // 钟对不上的磁盘，写下的时间可能在后面，不等
      const busy = (await Promise.all(Object.keys(files).filter((p) => sha256(files[p]) !== had[p]).map((p) => written(join(root, p))))).some((at) => Math.abs(Date.now() - at) < this.quiet)
      if (!busy || !left) return { files, busy }
      await new Promise((done) => setTimeout(done, this.quiet))
    }
  }

  private pulling = new Map<string, Promise<unknown>>()

  /** 一篇论文和文件夹之间，收进来和写出去一次只做一件：写到一半时去收，收到的新旧混着。 */
  private alone<T>({ doc: { id } }: Entry, work: () => Promise<T>): Promise<T> {
    const p = (this.pulling.get(id) ?? Promise.resolve()).then(work, work)
    this.pulling.set(id, p)
    return p
  }

  private pullFolder(e: Entry, ...how: [asked?: string, also?: string[], go?: boolean | 'look']): Promise<void> {
    return this.alone(e, () => this.take(e, ...how))
  }

  /** 文件夹里的源文件在别处被改过时，收为一个新版本。also 是马上要盖掉的几个文件，论文没有用到的也要看。go 是换不换到新的一版；look 时只是看看，刚删掉的不再收。 */
  private async take(e: Entry, asked = '', also: string[] = [], go: boolean | 'look' = true): Promise<void> {
    const { doc, store } = e
    const synced = doc.versions.find((v) => v.id === doc.synced)
    const parent = synced ?? doc.versions[0]
    /** 文件夹里现在是这一版。 */
    const settled = (v: Version) => {
      if (doc.current === doc.synced) e.behind = doc.current
      doc.synced = v.id
    }
    const add = (more: Partial<Version>) => {
      // 一次次回到窗口时接连收进来的，还没有人在上面做过什么，算一个版本改过几次
      const on = go !== true && parent.origin === 'import' && parent.parentId && !parent.overall && parent.annotations.every((a) => !a.submitted && this.mine(a)) && idle(parent).every(this.mine) && !doc.versions.some((x) => x.parentId === parent.id || x.merged?.includes(parent.id))
      const v = this.blank(doc, { ...(on ? { stays: true, name: parent.name } : { name: this.nextName(doc), starts: doc.wrote === parent.id || undefined }), origin: 'import', parentId: parent.id, overall: asked, ...more })
      v.changes = signed(v)
      doc.versions.push(v)
      settled(v)
      // 列表里只看得到最近一次
      if (on && doc.current !== parent.id) this.bring(e, parent, v, parent.annotations, idle(parent))
      if (go === true) doc.current = v.id
    }
    /** 收过、列表里看得到的。 */
    const had = (is: (v: Version) => boolean) => doc.versions.findLast((v) => is(v) && this.steps(e, v.id).at(-1) === v)
    /** 就是刚删掉的那一版：要盖掉它时才再收。 */
    const dropped = (is: (v: Version) => boolean) => go === 'look' && doc.trash?.some((t) => t.versions[0].parentId === doc.synced && t.versions.some((v) => v.id === t.synced && is(v)))
    if (!doc.main) {
      const now = await readFile(join(doc.root, doc.pdfPath)).then(sha256, () => null)
      const known = had((v) => v.origin === 'import' && v.pdf === now)
      if (known && known !== synced) return settled(known)
      return dropped((v) => v.pdf === now) ? undefined : this.reprint(e, parent, add)
    }
    const { files, busy } = await this.gathered(doc.root, doc.main, doc.inputs, false, synced?.sources)
    if (busy) {
      this.later(e)
      // 正有人在写的，不能盖掉
      if (also.length) throw failed(also[0])
      return
    }
    if (!(doc.main in files)) {
      // 主文件改了名或删掉了，别的几个要盖掉时仍要收进来
      const main = also.length && synced?.sources[doc.main]
      if (!main) return
      files[doc.main] = await store.text(main)
    }
    // 还没有选主文件时，从 PDF 里取出来的正文不是文件夹里的
    const last = synced && !extracted(synced) ? synced.sources : {}
    // 以前收进来、论文没有用到的文件，没有删掉就照样带着
    for (const p of [...Object.keys(last), ...also]) {
      if (p in files || (await twin(doc.root, Object.keys(files), p))) continue
      const text = await readSource(doc.root, p).catch(async (err) => {
        // 读不出来的，用到了才要紧
        if (part(doc, parent, p)) throw err
        return p in last ? store.text(last[p]) : null
      })
      if (text !== null) files[p] = text
      else if (part(doc, parent, p) && (await severed(doc.root, p))) throw unread(p)
    }
    // 换一种编码写的文件，写出来还是同样字节的就没有变
    for (const [p, text] of Object.entries(files))
      if (ODD.test(text) && p in last && last[p] !== sha256(text)) {
        const was = await store.text(last[p]).catch(() => null)
        if (was !== null && encode(was).equals(encode(text))) files[p] = was
      }
    const now = Object.fromEntries(Object.entries(files).map(([p, t]) => [p, sha256(t)]))
    /** 哪个版本里有它现在的样子。 */
    const held = (p: string) => doc.versions.some((v) => v.sources[p] === now[p])
    const same = (v: Version) => Object.keys({ ...now, ...v.sources }).every((p) => v.sources[p] === now[p] || !(part(doc, v, p) || (also.includes(p) && p in now && !held(p))))
    if (synced && same(synced)) return this.reprint(e, synced)
    const known = had(same)
    if (known) return settled(known)
    if (dropped(same)) return
    // 还没有写完的、比源文件旧的不收，自己编译
    const pdf = await this.printed(e, Object.keys(files))
    add({
      sources: await store.putAll(files),
      pdf: pdf && (await store.put(pdf)),
      // 上一版的内容不全时，只是列不出改了哪里
      changes: await store.texts(parent).then((before) => this.edited(before, files), () => [])
    })
  }

  /** list 这几条批注连同它们的分组，和还空着的 loose 这几组，从 from 挪到 to 上。返回这几组后来的编号。 */
  private bring(e: Entry, from: Version, to: Version, list: Annotation[], loose: Group[]): string[] {
    if (!list.length && !loose.length) return []
    // 那边也有一份、写的却不一样的，两份都留着
    const apart = (g: Group) => to.groups?.some((x) => x.id === g.id && (x.name !== g.name || x.comment !== g.comment))
    const [held, spare] = [within(from.groups, list), loose].map((groups) => groups.map((g) => (apart(g) ? { ...g, id: uid() } : g)))
    to.annotations = [...to.annotations, ...list.map(({ parentRects, changeIds, ...a }) => ({ ...a, pdf: a.pdf ?? from.pdf }))]
    to.groups = pooled([...(to.groups ?? []), ...held, ...spare])
    from.annotations = from.annotations.filter((a) => !list.includes(a))
    from.groups = from.groups?.flatMap((g) => (g.notes.length ? within([g], from.annotations) : loose.includes(g) ? [] : [g]))
    for (const v of [from, to]) this.remember(e, v)
    return spare.map((g) => g.id)
  }

  /** 文件夹里的 PDF，没有收过的才给出。files 是排它用的源文件，排完又改过的不算；还没有写完的过一会儿再看。 */
  private async printed(e: Entry, files: string[]): Promise<Buffer | null> {
    const { doc } = e
    const file = join(doc.root, doc.pdfPath)
    const [pdf, at] = [await readFile(file).catch(() => null), await written(file)]
    if (!pdf) return null
    if (!whole(pdf)) {
      if (Date.now() - at < 60000) this.later(e)
      return null
    }
    const sha = sha256(pdf)
    if (doc.versions.some((v) => v.pdf === sha)) return null
    // 一起复制来、一起同步来的，先后差一点不算
    return (await Promise.all(files.map((p) => written(join(doc.root, p))))).every((x) => x < at + 2000) ? pdf : null
  }

  /** 源文件没有变，或者只有 PDF 的：PDF 重新排过时换上。已经照着原来的写过批注、改过的不换；只有 PDF 的，用 add 另收成一版。 */
  private async reprint(e: Entry, v: Version, add?: (more: Partial<Version>) => void): Promise<void> {
    const { doc, store } = e
    const used = v.annotations.length || doc.versions.some((x) => x.parentId === v.id || x.merged?.includes(v.id))
    if (v.origin !== 'import' || (used && !add)) return
    // 收进来时只有一截的，写完了的总比它好
    const pdf = await this.printed(e, add || (v.pdf && (await store.cut(v.pdf))) ? [] : Object.keys(v.sources))
    if (!pdf) return
    const now = { pdf: await store.put(pdf), synctex: null, buildError: undefined, builds: {} }
    if (used) add!(now)
    else Object.assign(v, now, add && { sources: {} })
  }

  /** 从 before 改成 after 的各处，逐处换上去就是 after；比 most 多时为空。 */
  private edited(before: Record<string, string>, after: Record<string, string>, most = 400): Change[] {
    const change = (file: string, offset: number, original: string, text: string): Change => ({ id: uid(), annotationIds: [], file, offset, original, candidates: [text], chosen: 0, seen: false, rolling: 0 })
    const out: Change[] = []
    for (const [file, text] of Object.entries(before)) {
      const now = after[file]
      if (now === undefined || now === text) continue
      // 0.6.4 及以前丢了的字又有了，不算改过
      if (ODD.test(now) && encode(now).toString() === text) continue
      const each = compareSources(text, [text, now], /\.(tex|ltx|txt)$/i.test(file)).map((s) => change(file, s.offset, s.original, s.texts[0]))
      // 段落拆开或并起来时，逐句对不出来，改为逐段
      const exact = paragraphs(this.applied({ [file]: text }, each)[file]) === paragraphs(now)
      out.push(...(exact ? each : byParagraph(text, now).map((s) => change(file, s.offset, s.original, s.text))))
    }
    return out.length > most ? [] : out
  }

  private nextName(doc: Doc) {
    let n = entire(doc.versions).length + 1
    while (all(doc).some((v) => v.name === `Version ${n}` || v.name === `版本 ${n}`)) n++
    return tr(`Version ${n}`, `版本 ${n}`, `版本 ${n}`)
  }

  /** 为导入的 PDF 补上 SyncTeX，顺带预热编译缓存。 */
  private async baseline(e: Entry): Promise<void> {
    const { doc, store } = e
    const now = doc.versions.find((x) => x.id === doc.current)
    const v = now?.origin === 'import' ? now : doc.versions[0]
    if (!doc.main) return
    const { pdf } = v
    // 收进来时只有一截的，看不了
    const needPdf = !pdf || (!v.annotations.length && (await store.cut(pdf)))
    if (v.building) return
    if (!needPdf && v.synctex && doc.inputs) return this.reads(e, now ?? v, Promise.resolve()).catch(() => {})
    const was = JSON.stringify([v, doc.inputs])
    if (needPdf) {
      v.building = true
      this.commit(e)
    }
    const texts = await store.texts(v)
    const r = await this.typeset(e, texts)
    if (r.synctex && !v.synctex) v.synctex = await store.put(r.synctex)
    await this.learn(e, r)
    // 在别处写得编译不过了，当作和上级排的一样
    const above = doc.versions.find((x) => x.id === v.parentId)
    v.inputs = parts(texts, r, laid(doc, v) ?? (above && laid(doc, above)))
    if (needPdf) {
      // 上级的内容不全时，分不出哪些是新的
      const known = above && r.errors.length ? await store.texts(above).then((t) => this.typeset(e, t)).then((x) => x.errors, () => r.errors) : r.errors
      v.building = false
      const made = r.pdf && (await store.put(r.pdf))
      // 编译的时候，文件夹里的已经写完、换上了
      if (v.pdf === pdf) Object.assign(v, { buildError: failure(r, known) }, made && { pdf: made })
    }
    v.numbers = (await this.numbered(e, v.pdf, r)) ?? v.numbers
    v.knownErrors = r.errors.map(bare)
    if (v.changes.length && v.pdf) v.builds[key(v)] = built(v)
    // 没有编译出新的东西就不存：几台 Mac 都编译不成时，会轮流存下去
    if (needPdf || JSON.stringify([v, doc.inputs]) !== was) this.commit(e)
  }

  /** 以前的版本没有记下排的是哪几章；论文只排其中几章时，补编译一次。 */
  private async reads(e: Entry, v: Version, before = e.base, signal?: AbortSignal): Promise<void> {
    const { doc, store } = e
    const once = `${v.id} inputs`
    if (!doc.main || laid(doc, v)) return
    const texts = await store.texts(v)
    if (!limited(texts)) return
    // 可能正好在编译它
    await before.catch(() => {})
    if (laid(doc, v) || e.retried.has(once)) return
    const r = await this.typeset(e, texts, { signal })
    if (signal?.aborted) return
    await this.learn(e, r)
    const inputs = parts(texts, r)
    if (!inputs?.includes(doc.main)) return void e.retried.add(once)
    for (const x of [v, v.builds[key(v)]]) if (x) x.inputs = inputs
    this.commit(e)
  }

  /** 同上。编译的时候可能换成了别处改过的那份，换了就再看那一份。 */
  private async known(id: string, versionId: string): Promise<{ e: Entry; v: Version }> {
    const e = this.entry(id)
    const v = this.version(e, versionId)
    await this.reads(e, v)
    return this.entry(id) === e ? { e, v } : this.known(id, versionId)
  }

  /** 收下编译的结果；was 是在这以前排了哪几章。 */
  private async stow(e: Entry, r: BuildResult, texts: Record<string, string>, was?: string[]): Promise<Built> {
    await this.learn(e, r)
    const pdf = r.pdf ? await e.store.put(r.pdf) : null
    return { pdf, synctex: r.synctex ? await e.store.put(r.synctex) : null, inputs: parts(texts, r, was), numbers: await this.numbered(e, pdf, r) }
  }

  /** 存下 PDF 上的编号，记着是哪一份 PDF 的：旧版换了 PDF，不会跟着换它。 */
  private async numbered({ store }: Entry, pdf: string | null, r: BuildResult): Promise<string | undefined> {
    return pdf && r.pdf && r.numbers ? store.put(JSON.stringify({ pdf, rebuilt: pdf !== sha256(r.pdf) || undefined, ...r.numbers })) : undefined
  }

  /** 选用的方案排出来以后要说的。记下的 knownErrors 不一定全，以前记的也没有命令名，拿它比以前再看一次上级。 */
  private async trouble(e: Entry, v: Version, r: BuildResult): Promise<string | undefined> {
    const once = `${v.id} errors`
    if (r.pdf && r.errors.length && (unseen(r.errors, v.knownErrors).length || v.knownErrors.includes(NAMELESS)) && !e.retried.has(once)) {
      v.knownErrors = (await this.typeset(e, await this.origin(e, v))).errors.map(bare)
      e.retried.add(once)
    }
    return failure(r, v.knownErrors)
  }

  /** 编译全文，并记下用了多久。 */
  private async typeset({ doc }: Entry, texts: Record<string, string>, options: BuildOptions = {}): Promise<BuildResult> {
    const r = await compile(doc.id, doc.root, doc.main!, doc.engine, texts, { limit: patience(doc.pace), ...options })
    if (r.pdf) doc.pace = r.took
    return r
  }

  /** 记下论文由哪些文件组成。哪个版本里都没有的，是一直在用而刚刚认出来的，按文件夹里现在的内容补上；有的版本里有，就是后来才添的。 */
  private async learn({ doc, store, met }: Entry, r: BuildResult): Promise<void> {
    if (!r.pdf && !doc.inputs) return
    const more = r.inputs.filter((p) => !doc.inputs?.includes(p))
    // XeLaTeX 停在半途也有 PDF，后面还用到哪些不知道
    if (doc.inputs || !r.cut) doc.inputs = [...(doc.inputs ?? []), ...more]
    for (const p of more) {
      if (all(doc).some((v) => p in v.sources)) continue
      const text = await readTex(join(doc.root, p)).catch(() => null)
      if (text === null) continue
      // 记录里提到过的不算见到，换一种写法也一样，要照文件夹里的排出来才算
      const at = await landing(join(doc.root, p))
      const told = new Set(all(doc).flatMap((v) => [...Object.keys(v.sources), ...v.changes.map((c) => c.file)]))
      if (!(await Promise.all([...told].map((q) => landing(join(doc.root, q))))).includes(at)) met.add(p)
      const sha = await store.put(text)
      for (const v of all(doc)) if (!(p in v.sources) && Object.keys(v.sources).length) v.sources[p] = sha
    }
    await this.jot(doc.root, met)
  }

  /** 这台 Mac 上编译时真的读到过的、文件夹之外的文件，按论文的文件夹记着；不写进记录，记录可能是别人给的。 */
  private far = async () => (await readSafely(this.farFile()).catch(() => null)) as Record<string, string[]> ?? {}
  private farFile = () => join(this.userData, 'read.json')
  private jotting: Promise<unknown> = Promise.resolve()

  /** 记下 met 里在文件夹之外的几个；存不下来，下次照文件夹里的再认一遍。 */
  private jot(root: string, met: Set<string>): Promise<unknown> {
    return (this.jotting = this.jotting.then(async () => {
      const home = (await landing(root)) + sep
      const out = (await Promise.all([...met].map(async (p) => ((await landing(join(root, p))).startsWith(home) ? [] : [p])))).flat().sort()
      const was = await this.far()
      if (!out.length || String(out) === String(was[root])) return
      await mkdir(this.userData, { recursive: true })
      await replace(this.farFile(), JSON.stringify({ ...was, [root]: out }))
    }).catch(() => {}))
  }

  /** 交给 Codex 的源文件：只有这几个版本的 PDF 里有的，不含没有排的几章和论文没有用到的。 */
  private used({ doc }: Entry, versions: Version[], texts: Record<string, string>): Record<string, string> {
    return Object.fromEntries(Object.entries(texts).filter(([p]) => versions.some((v) => part(doc, v, p))))
  }

  /** 接着 base 改的从它的全部内容开始。它没有排的几章由用户自己写，后来又写过的，用文件夹里现在的。 */
  private async onto({ doc, store }: Entry, base: Version): Promise<Record<string, string>> {
    const texts = await store.texts(base)
    const last = doc.versions.find((v) => v.id === doc.synced)?.sources ?? {}
    for (const [p, sha] of Object.entries(base.sources)) {
      if (part(doc, base, p) || last[p] !== sha) continue
      const now = await readSource(doc.root, p).catch(() => null)
      if (now !== null && !doc.versions.some((v) => v.sources[p] === sha256(now))) texts[p] = now
    }
    return texts
  }

  /** 只有 PDF 时，用从 pdf 里取出来的正文来改。 */
  async setPlainText(id: string, pdf: string, text: string) {
    const bare = ({ doc }: Entry) => doc.versions.filter((v) => !doc.main && v.origin === 'import' && v.pdf === pdf && !Object.keys(v.sources).length)
    const { store } = this.entry(id)
    if (!text.trim()) this.wordless.add(pdf)
    if (!text.trim() || !bare(this.entry(id)).length) return void this.emit(`text ${pdf}`)
    const sources = { [PLAIN]: await store.put(text) }
    // 存的时候可能换成了别处改过的那份
    const e = this.entry(id)
    const list = bare(e)
    if (!list.length) return
    for (const v of list) v.sources = { ...sources }
    this.emit(`text ${pdf}`)
    this.commit(e)
  }

  /** 窗口读过、里面没有文字的 PDF。 */
  private wordless = new Set<string>()

  /** 只有 PDF 的，正文由窗口取出来。刚换上的可能还在取，等它送来。 */
  private async worded({ doc }: Entry, v: Version, signal: AbortSignal): Promise<void> {
    if (doc.main || !v.pdf || Object.keys(v.sources).length || this.wordless.has(v.pdf)) return
    await once(this, `text ${v.pdf}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]) }).catch(() => {})
  }

  async listTex(id: string) {
    return listMains(this.entry(id).doc.root)
  }

  async setMain(id: string, main: string) {
    const was = this.entry(id)
    if (was.doc.main === main) return
    const files = await collect(was.doc.root, main, undefined, true)
    if (!(main in files)) return
    const pdf = await readFile(join(was.doc.root, was.doc.pdfPath)).catch(() => Buffer.alloc(0))
    const sources = await was.store.putAll(files)
    // 读的时候可能换成了别处改过的那份
    const e = this.entry(id)
    const { doc } = e
    doc.main = main
    doc.inputs = undefined
    for (const v of all(doc)) for (const x of [v, ...Object.values(v.builds)]) x.inputs = undefined
    doc.engine = guessEngine(files[main], pdfProducer(pdf))
    if (doc.versions.length === 1) Object.assign(doc.versions[0], { sources, synctex: null })
    else await this.pullFolder(e)
    this.commit(e)
    e.base = this.baseline(e)
  }

  setEngine(id: string, engine: Engine) {
    const e = this.entry(id)
    e.doc.engine = engine
    this.commit(e)
  }

  object(id: string, sha: string) {
    const e = this.entry(id)
    const proof = e.proofs.get(sha)
    return proof ? readFile(proof.at) : e.store.get(sha)
  }

  async source(id: string, versionId: string, file: string): Promise<string> {
    const e = this.entry(id)
    const sha = this.version(e, versionId).sources[file]
    if (sha) return e.store.text(sha)
    return [...e.proofs.values()].reverse().find((p) => p.version === versionId)?.texts[file] ?? ''
  }

  private titles: { key: string; captions: Captions } | null = null

  async captions(id: string, versionId: string, spans: Span[]): Promise<{ of: (Titled | null)[]; all: Titled[] }> {
    const e = this.entry(id)
    const v = this.version(e, versionId)
    if (!e.doc.main) return { of: spans.map(() => null), all: [] }
    // 同一个版本接连问好几次，读一遍源码就够
    const key = `${e.doc.main} ${Object.values(v.sources).join()}`
    if (this.titles?.key !== key) this.titles = { key, captions: new Captions(e.doc.main, await e.store.texts(v)) }
    const { captions } = this.titles
    return { of: spans.map((s) => captions.of(s)), all: captions.all }
  }

  private defined: { key: string; macros: Macros } | null = null

  /** 论文自己定义的命令，显示公式时要用。 */
  async macros(id: string, versionId: string): Promise<Macros> {
    const e = this.entry(id)
    const v = e.doc.versions.find((x) => x.id === versionId) ?? e.doc.versions[0]
    if (!e.doc.main || !v) return {}
    // 修改前的那一版里有、这一版里删掉了的，也还要认得
    const list = [e.doc.versions.find((x) => x.id === v.parentId), v].filter((x) => !!x)
    const key = list.map((x) => Object.values(x.sources).join()).join('\n')
    if (this.defined?.key !== key) {
      const all = await Promise.all(list.map((x) => e.store.texts(x).then(macrosOf)))
      this.defined = { key, macros: Object.assign({}, ...all) }
    }
    return this.defined.macros
  }

  // 批注

  /** 改动批注与分组，记下改之前的样子。改动时换成新的对象，记下的不会跟着变。 */
  private revise(e: Entry, versionId: string, patch: (v: Version) => Partial<Notes>) {
    const v = this.version(e, versionId)
    const was = notesOf(v)
    Object.assign(v, patch(v))
    if (JSON.stringify(was) === JSON.stringify(notesOf(v))) return
    const past = [...(e.history.get(v.id)?.past ?? []), was].slice(-STEPS)
    this.remember(e, v, { past, future: [] })
    this.commit(e)
  }

  /** 批注提交或退回之后，从头记起。 */
  private remember(e: Entry, v: Version, h?: { past: Notes[]; future: Notes[] }) {
    if (h) e.history.set(v.id, h)
    else e.history.delete(v.id)
    v.undo = !!h?.past.length
    v.redo = !!h?.future.length
  }

  stepNotes(id: string, versionId: string, back: boolean): { note?: string } | null {
    const e = this.entry(id)
    const v = this.version(e, versionId)
    const { past = [], future = [] } = e.history.get(v.id) ?? {}
    const next = (back ? past : future).at(-1)
    if (!next) return null
    const was = notesOf(v)
    Object.assign(v, next)
    this.remember(e, v, back ? { past: past.slice(0, -1), future: [...future, was] } : { past: [...past, was], future: future.slice(0, -1) })
    this.commit(e)
    return { note: next.annotations.find((a) => !was.annotations.includes(a))?.id }
  }

  /** 要往上面写批注的版本；写着的时候在别处删掉了的，放回来。 */
  private alive(e: Entry, versionId: string): Version {
    if (!e.doc.versions.some((v) => v.id === versionId)) this.restore(e.doc.id, versionId)
    return this.version(e, versionId)
  }

  private annotate(e: Entry, v: Version, a: Omit<Annotation, 'id' | 'author' | 'createdAt' | 'submitted'>, groups: string[]): string {
    const annotation: Annotation = { ...a, id: uid(), author: this.sign(e.doc), createdAt: Date.now(), submitted: false }
    this.revise(e, v.id, (v) => ({ annotations: [...v.annotations, annotation], groups: joined(v.groups, annotation.id, groups) }))
    return annotation.id
  }

  async addAnnotation(id: string, versionId: string, { imageData, ...rest }: NewAnnotation, groups: string[] = []): Promise<string> {
    const e = this.entry(id)
    return this.annotate(e, this.alive(e, versionId), { ...rest, image: imageData && e.store.carry(imageData) }, groups)
  }

  /** was 是打开时的样子：之后在别处删掉了，或者两边都改了字的，另存一条。返回存在哪一条里。 */
  async updateAnnotation(id: string, versionId: string, annotationId: string, { imageData, ...rest }: Partial<Annotation> & Pick<NewAnnotation, 'imageData'>, was?: Annotation, groups?: Moved): Promise<string> {
    const e = this.entry(id)
    const v = this.alive(e, versionId)
    // 便签挪了地方，附的图也跟着换
    const patch = rest.rects ? { ...rest, image: imageData && e.store.carry(imageData) } : rest
    const now = v.annotations.find((a) => a.id === annotationId)
    const there = (v.groups ?? []).filter((g) => g.notes.includes(annotationId)).map((g) => g.id)
    if (now && !(was && clash(was.comment, now.comment, patch.comment)))
      this.revise(e, versionId, (v) => ({
        annotations: v.annotations.map((a) => (a.id === annotationId ? { ...a, ...patch } : a)),
        groups: groups ? joined(v.groups, annotationId, both(groups.was, there, groups.now)) : v.groups
      }))
    else if (!was) throw new Error(tr('This comment no longer exists', '批注不存在', '註解不存在'))
    // 没有改过什么的，删掉了就删掉了
    else if (now || Object.keys(patch).some((k) => k !== 'submitted') || (groups && groups.now.join() !== groups.was.join()))
      return this.annotate(e, v, { ...was, ...patch }, groups?.now ?? there)
    return annotationId
  }

  removeAnnotation(id: string, versionId: string, annotationId: string) {
    this.revise(this.entry(id), versionId, (v) => {
      const pending = openGroups(v).map((g) => g.id)
      return {
        annotations: v.annotations.filter((a) => a.id !== annotationId),
        // 待提交的组空了也留着，还可以再加
        groups: joined(v.groups, annotationId, [])?.filter((g) => g.notes.length || pending.includes(g.id))
      }
    })
  }

  /** was 是打开时的样子：只动这里改过的；之后在别处删掉了，或者两边都改了要求的，另成一组。 */
  saveGroup(id: string, versionId: string, { id: groupId, notes, ...rest }: Omit<Group, 'id' | 'letter'> & { id: string | null }, was?: Group) {
    const e = this.entry(id)
    const [name, comment] = [rest.name.trim(), rest.comment.trim()]
    this.revise(e, this.alive(e, versionId).id, (v) => {
      const groups = v.groups ?? []
      const found = groups.find((g) => g.id === groupId)
      const old = found && was && clash(was.comment, found.comment, comment) ? undefined : found
      const list = old && was ? both(was.notes, old.notes, notes) : notes
      const group: Group = {
        ...(old ?? { id: uid(), author: this.sign(e.doc), letter: nextLetter(openGroups(v)) }),
        name: old && name === was?.name ? old.name : name,
        comment: old && comment === was?.comment ? old.comment : comment,
        notes: list.filter((n) => v.annotations.some((a) => a.id === n && !a.submitted))
      }
      return { groups: old ? groups.map((g) => (g === old ? group : g)) : [...groups, group] }
    })
  }

  removeGroup(id: string, versionId: string, groupId: string) {
    this.revise(this.entry(id), versionId, (v) => ({ groups: v.groups?.filter((g) => g.id !== groupId) }))
  }

  // 引用别的论文里的批注

  /** 记下 name 引用的是什么；附的图也抄一份，那篇不在了还能用。 */
  async cite(id: string, name: string, cite: Cite) {
    const e = this.entry(id)
    e.doc.cites = { ...e.doc.cites, [name]: cite }
    this.commit(e)
    const image = cite.note?.image
    const from = this.entries.get(cite.doc)
    if (!image || !from || from.store.dir === e.store.dir) return
    const data = await from.store.get(image).catch(() => null)
    if (!data) return
    e.store.carry(data)
    this.commit(e)
  }

  /** 那篇还开着时，照那条批注现在的样子；没有开着或者删掉了，照引用时的。 */
  private cites({ doc, store }: Entry): Cites {
    const { cites = {}, root } = doc
    return {
      names: Object.keys(cites),
      read: async (name, attach) => {
        const { pdf, note, doc: id } = cites[name]
        if (!note) {
          const path = isAbsolute(pdf) ? pdf : join(root, pdf)
          return `<reference name="${name}">${existsSync(path) ? `read it from ${path}` : 'no longer there'}</reference>`
        }
        const from = this.entries.get(id)
        const at = from?.doc.versions.find((v) => v.annotations.some((a) => a.id === note.id))
        const now = at?.annotations.find((a) => a.id === note.id)
        const { kind, pen, ink, quote, comment, image } = now ?? note
        const groups = at ? at.groups?.filter((g) => g.notes.includes(note.id)).map((g) => ({ name: groupName(g), comment: g.comment })) : note.groups
        const picture = image && ((now && (await this.picture(from!.store, image).catch(() => null))) || (await this.picture(store, note.image ?? image).catch(() => null)))
        return citePrompt(name, { ...note, kind, pen, ink, quote, comment, groups }, picture ? attach(picture) : undefined)
      }
    }
  }

  /** 批注附的图，写成 Codex 能读的文件。 */
  private async picture(store: Store, sha: string): Promise<string> {
    const file = join(CACHE, 'images', `${sha.slice(0, 24)}.png`)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, await store.get(sha))
    return file
  }

  // 版本

  select(id: string, versionId: string) {
    const e = this.entry(id)
    const v = this.version(e, versionId)
    // 离开的那一次后面又收进来过
    if (lagging(e) && this.steps(e, e.doc.current).at(-1)!.id === e.doc.synced) this.along(e)
    e.doc.current = versionId
    e.behind = undefined
    this.commit(e)
    this.recompile(e)
    // 收进来时没有换过去看的，还没有编译
    if (v.origin === 'import' && !v.pdf && !v.buildError) e.base = this.baseline(e)
  }

  rename(id: string, versionId: string, name: string) {
    const e = this.entry(id)
    const clean = name.trim()
    if (clean) for (const v of this.steps(e, versionId)) v.name = clean
    this.commit(e)
  }

  // 版本归成组，只影响列表怎么显示；一组以谁称呼见 keyOf

  fold(id: string, versionIds: string[]) {
    const e = this.entry(id)
    const versions = entire(e.doc.versions)
    const line = lineOf(versions, versionIds.map((x) => this.steps(e, x)[0].id))
    if (!line) return
    const to = folded(versions, line)
    for (const v of e.doc.versions) if (to.has(v.id)) v.starts = to.get(v.id)
    this.commit(e)
  }

  /** 从这一版另起一组，或并入上一组；合并的结果则是不收、或收起合并前的各版。 */
  split(id: string, versionId: string, starts: boolean) {
    const e = this.entry(id)
    this.steps(e, versionId)[0].starts = starts
    this.commit(e)
  }

  ungroup(id: string, key: string) {
    const e = this.entry(id)
    const round = rounds(entire(e.doc.versions)).find((r) => keyOf(r) === key) ?? []
    for (const v of round.at(-1)?.merged?.length ? round.slice(-1) : round.slice(1)) this.version(e, v.id).starts = true
    this.commit(e)
  }

  nameRound(id: string, key: string, name: string) {
    const e = this.entry(id)
    this.version(e, key).round = name.trim() || undefined
    this.commit(e)
  }

  /** 它所在的版本在原地改过的每一次，从头到尾。 */
  private steps(e: Entry, versionId: string): Version[] {
    return stepsOf(e.doc.versions).get(this.version(e, versionId).id)!
  }

  descendants(id: string, versionId: string): Version[] {
    const { versions } = this.entry(id).doc
    const out: Version[] = []
    const go = (pid: string) => {
      for (const v of versions) if (v.parentId === pid) (out.push(v), go(v.id))
    }
    go(versionId)
    return out
  }

  /** 一整个版本连同其后的，一起移到最近删除。 */
  remove(id: string, versionId: string) {
    const e = this.entry(id)
    const { doc } = e
    const [v] = this.steps(e, versionId)
    if (!v.parentId) return
    const gone = [v, ...this.descendants(id, v.id)]
    const ids = new Set(gone.map((x) => x.id))
    // 收进来以前就写好、跟着它过来的批注，回到原处；空着的组看不出是什么时候写的，收进来的几版里的都回去
    for (const x of gone) {
      const early = x.annotations.filter((a) => a.createdAt < v.createdAt)
      const loose = this.bring(e, x, this.version(e, v.parentId), early, early.length || x.origin === 'import' ? idle(x) : [])
      for (const a of [...early.map((a) => a.id), ...loose]) e.lent.set(a, { at: v.parentId, to: x.id })
    }
    const links = Object.fromEntries(all(doc).filter((x) => !ids.has(x.id) && x.merged?.some((m) => ids.has(m))).map((x) => [x.id, x.merged!]))
    const kept = structuredClone(gone)
    kept.forEach(halted)
    const trashed: Trashed = { versions: kept, at: Date.now(), links, synced: ids.has(doc.synced) ? doc.synced : undefined }
    const here = ids.has(doc.current)
    this.drop(e, gone)
    // 上级后来又在原地改过的，看最近的一次
    if (here) doc.current = this.steps(e, v.parentId).at(-1)!.id
    doc.trash = [trashed, ...(doc.trash ?? [])]
    this.commit(e)
  }

  private drop(e: Entry, gone: Version[]) {
    const { doc } = e
    // 找不到上级就什么都不动
    const parent = this.version(e, gone[0].parentId!)
    const ids = new Set(gone.map((x) => x.id))
    for (const id of ids) (e.aborts.get(id)?.abort(), e.history.delete(id))
    doc.versions = doc.versions.filter((x) => !ids.has(x.id))
    for (const x of all(doc)) if (x.merged) x.merged = x.merged.filter((m) => !ids.has(m))
    for (const a of parent.annotations) if (!asked(doc.versions, a)) a.submitted = false
    this.remember(e, parent)
    if (ids.has(doc.current)) doc.current = parent.id
    if (ids.has(doc.synced)) doc.synced = parent.id
    e.behind = undefined
  }

  /** 从最近删除里放回来，并转到它。 */
  restore(id: string, versionId: string) {
    const e = this.entry(id)
    const { doc } = e
    const was = new Map(doc.versions.map((v) => [v, v.annotations]))
    // 在上级那里又提交过的，留在那里
    const lent = [...e.lent].filter(([a, { at }]) => doc.versions.some((x) => pending(x).some((y) => y.id === a) || (x.id === at && idle(x).some((g) => g.id === a))))
    putBack(doc, versionId)
    doc.versions = inTime(doc.versions)
    settle(doc.versions)
    const moves: { a: string; from: Version; to: Version }[] = []
    for (const [a, { at, to }] of lent) {
      const v = doc.versions.find((x) => x.id === to)
      const from = v && (doc.versions.find((x) => x.annotations.some((y) => y.id === a)) ?? doc.versions.find((x) => x.id === at))
      if (from) moves.push({ a, from, to: v })
      if (v) e.lent.delete(a)
    }
    // 同一处来的一起挪，一组不会拆成几组
    for (const { from, to } of moves.filter((m, i) => moves.findIndex((x) => x.from === m.from && x.to === m.to) === i)) {
      const ids = new Set(moves.filter((x) => x.from === from && x.to === to).map((x) => x.a))
      this.bring(e, from, to, from.annotations.filter((y) => ids.has(y.id)), idle(from).filter((g) => ids.has(g.id)))
    }
    // 删除时回到待提交的批注，又算作已提交了
    for (const [v, annotations] of was) if (v.annotations !== annotations) this.remember(e, v)
    if (doc.versions.some((v) => v.id === versionId)) this.select(id, this.steps(e, versionId).at(-1)!.id)
  }

  async emptyTrash(id: string) {
    const e = this.entry(id)
    const { trash = [], pdfPath } = e.doc
    await this.purge(e, trash)
    await e.store.renew(pdfPath, trash.flatMap((t) => t.versions.map((v) => v.id)))
  }

  /** 打开着的论文里，满期的都清掉。 */
  async expireAll() {
    // 别的 Mac 可能刚放回来
    await this.check()
    for (const e of this.entries.values()) await this.expire(e)
  }

  private async expire(e: Entry) {
    const old = Date.now() - KEPT_DAYS * 86400000
    // 没有清成也不影响打开
    await this.purge(e, e.doc.trash?.filter((t) => t.at <= old)).catch((err) => log('app', 'expire', undefined, { error: message(err) }))
  }

  /** 把最近删除里的这几次移到废纸篓，再清掉只有它们用到的内容。没有移成就都留着。 */
  private async purge(e: Entry, gone: Trashed[] | undefined) {
    const { doc, store } = e
    if (!gone?.length) return
    const read = (sha: string) =>
      store.get(sha).catch((err) => {
        // 不在了或坏了的没有可移的；只是一时读不到，就先不动
        if (existsSync(store.dir) && (!existsSync(store.objectPath(sha)) || err.message === damaged().message)) return null
        throw err
      })
    await bin(doc, gone.flatMap((t) => t.versions), read, this.trash)
    const left = doc.trash?.filter((t) => !gone.includes(t)) ?? []
    doc.trash = left.length ? left : undefined
    this.commit(e)
    const live = [...this.entries.values()].filter((x) => x.store.dir === store.dir).map((x) => JSON.stringify([x.doc, ...x.history.values()]))
    // 别的电脑可能正照着它往下改，还没有同步过来：文字留着，只删 PDF 和图
    if (Object.keys(doc.people ?? {}).some((x) => x !== this.settings().me)) live.push(JSON.stringify(gone.flatMap((t) => t.versions.map((v) => v.sources))))
    for (const t of gone) await store.discard(doc.pdfPath, JSON.stringify(t.versions), t.at, live)
  }

  // 修改

  /** stay 时在原地接着改，不另起一个版本。原稿和已经改过的那几次不在原地改。 */
  async submit(id: string, versionId: string, overall: string, stay = false) {
    const e = this.entry(id)
    // 照文件夹里现在的改；批注已经跟过去、窗口还没有换的也是
    if (e.behind === versionId) this.catchUp(id)
    if (e.renewed?.from === versionId && e.renewed.to === e.doc.current) versionId = e.doc.current
    const base = this.version(e, versionId)
    const batch = base.annotations.filter((a) => !a.submitted)
    // 没有批注时，整体要求针对全文
    if (!batch.length && !overall.trim()) return
    const own = this.steps(e, versionId)
    const here = stay && !!base.parentId && own.at(-1) === base
    const v = this.blank(e.doc, {
      parentId: base.id,
      ...(here ? { stays: true, name: own[0].name } : { starts: own.some((x) => x.id === e.doc.wrote) || undefined, name: this.nextName(e.doc) }),
      status: 'writing',
      request: inOrder(batch).map((a) => ({ ...structuredClone(a), submitted: true })),
      asked: within(base.groups, batch),
      // 还空着的组带到新版本接着用
      groups: structuredClone(base.groups?.filter((g) => !g.notes.length)),
      overall: overall.trim()
    })
    for (const a of batch) a.submitted = true
    this.remember(e, base)
    e.doc.versions.push(v)
    e.doc.current = v.id
    this.commit(e)
    void this.write(e, v)
  }

  async retry(id: string, versionId: string) {
    const e = this.entry(id)
    let v = this.version(e, versionId)
    if (v.status !== 'failed') return
    // 别人的 Mac 上开始的，那边可能还在做：这里另做一个
    if (interrupted(v.error) && v.author && v.author !== this.settings().me) {
      const { parentId, merged, starts, request, asked, groups, overall } = v
      v = this.blank(e.doc, structuredClone({ parentId, merged, starts, request, asked, groups, overall, name: this.nextName(e.doc), status: 'writing' as const }))
      e.doc.versions.push(v)
      e.doc.current = v.id
    }
    if (!v.merged) void this.write(e, v)
    else void this.fuse(e, v, credited(await this.differences(e, [v.parentId!, ...v.merged], true)), v.overall)
  }

  /** 返回收回了没有。 */
  stop(id: string, versionId: string): boolean {
    const e = this.entry(id)
    const v = e.doc.versions.find((x) => x.id === versionId)
    if (!v) return false
    // 点下去时刚好做完的，留着；没有改成的，可以撤回
    if (v.status !== 'writing' && v.status !== 'compiling' && !(v.status === 'failed' && !v.merged)) return false
    e.aborts.get(versionId)?.abort()
    if (v.status !== 'writing' || !v.changes.some((c) => c.conflict)) {
      if (v.parentId) this.drop(e, [v, ...this.descendants(id, versionId)])
      this.commit(e)
      return !!v.parentId
    }
    v.status = 'conflict'
    this.commit(e)
    return false
  }

  /** 恢复到一个版本里的某一次：在最后添上一样的一次，中间的都留着。 */
  async revert(id: string, versionId: string) {
    const e = this.entry(id)
    const { doc, store } = e
    const to = this.version(e, versionId)
    // 没有改成的不算
    const last = this.steps(e, versionId).findLast((v) => v.status === 'ready')
    if (!last || to.status !== 'ready') return
    const [after, before] = [await store.texts(to), await store.texts(last).catch(() => null)]
    // 读的时候又接着改了，或者换成了别处改过的那份
    if (this.entry(id) !== e || !doc.versions.includes(to)) return
    const own = this.steps(e, versionId)
    const rest = own.slice(own.indexOf(last) + 1)
    if (rest.some((v) => v.status !== 'failed')) return
    if (rest.length) this.drop(e, rest)
    if (isDeepStrictEqual(last.sources, to.sources)) return this.select(id, last.id)
    // 还没有提交的批注都跟过去，不管是看着哪一次时写的；最近一次的排在前面
    const from = own.slice(0, own.indexOf(last) + 1).reverse().filter((v) => v === last || v === to || pending(v).length)
    const v = this.blank(doc, {
      parentId: last.id,
      stays: true,
      back: to.id,
      name: own[0].name,
      sources: { ...to.sources },
      ...(to.building ? {} : built(to)),
      late: to.late,
      buildError: to.buildError,
      knownErrors: [...to.knownErrors],
      changes: before ? this.edited(before, after, Infinity) : [],
      annotations: from.flatMap(pending).map(({ parentRects, changeIds, ...a }) => a),
      groups: pooled(from.flatMap(openGroups))
    })
    v.changes = signed(v)
    if (v.pdf && v.changes.length) v.builds[key(v)] = built(v)
    for (const x of from) {
      x.annotations = x.annotations.filter((a) => a.submitted)
      x.groups = within(x.groups, x.annotations)
      this.remember(e, x)
    }
    doc.versions.push(v)
    this.select(id, v.id)
  }

  private async sync({ doc, store }: Entry, v: Version): Promise<SyncSource> {
    return {
      sha: sha256(v.pdf! + v.synctex),
      pdfFile: store.objectPath(v.pdf!),
      synctexFile: store.objectPath(v.synctex!),
      buildKey: doc.id,
      root: doc.root,
      up: climb(doc.main!, await store.texts(v)),
      main: doc.main!
    }
  }

  private async hint(e: Entry, base: Version, a: Annotation): Promise<Hint | null> {
    // 落在上一轮修改处的，直接用它在当前源码中的位置
    const c = base.changes.find((x) => a.changeIds?.includes(x.id))
    if (c) {
      const text = (await e.store.texts(base))[c.file]
      if (text !== undefined) return { file: c.file, line: text.slice(0, landed(base.changes, c)).split('\n').length }
    }
    const at = textRects(a)[0] ?? a.rects[0]
    // 写好以后又换了方案的，位置在换之前的那份 PDF 里；写好以后恢复过的，在恢复之前的那一次里。都不在了，就看现在这份
    const made = [base, ...e.doc.versions].flatMap((v) => [v, ...Object.values(v.builds)].map(({ pdf, synctex }) => ({ ...v, pdf, synctex })))
    const own = made.find((b) => a.pdf && b.pdf === a.pdf && b.synctex) ?? base
    if (!own.pdf || !own.synctex || !at) return null
    try {
      return await pdfToSource(await this.sync(e, own), at, a.pageSize, a.sourcePoint)
    } catch {
      return null
    }
  }

  private async write(e: Entry, v: Version): Promise<void> {
    const { doc, store } = e
    const abort = new AbortController()
    e.aborts.set(v.id, abort)
    const { signal } = abort
    v.status = 'writing'
    v.error = undefined
    v.changes = []
    this.begin(e, v, v.request.length)
    this.commit(e)
    try {
      const base = this.version(e, v.parentId!)
      await e.base.catch(() => {})
      await this.reads(e, base, e.base, signal)
      await this.worded(e, base, signal)
      if (signal.aborted) throw new Stopped()
      // 论文没有用到的不交给 Codex，但跟着上级留在新版本里
      const texts = await this.onto(e, base)
      const used = this.used(e, [base], texts)
      if (!Object.keys(used).length) throw new Error(tr('There’s no text to edit', '没有可修改的正文', '沒有可修改的內文'))
      const hints = await Promise.all(v.request.map((a) => this.hint(e, base, a)))
      const images: string[] = []
      for (const a of v.request) if (a.image) images.push(await this.picture(store, a.image))
      const bib = Object.entries(used)
        .filter(([p]) => p.endsWith('.bib'))
        .flatMap(([, t]) => [...t.matchAll(/@\w+\s*\{\s*([^,\s]+)\s*,/g)].map((m) => m[1]))
        .slice(0, 800)
      const given = pickSources(used, doc.main, hints)
      const refs = await references(this.codex, doc.root, [...askedOf(v, v.request.map((a) => a.id)), v.overall], given, images.length, this.cites(e))
      const { model, effort } = this.settings()
      const power = this.effort(model, effort)
      this.report(v, { step: 'sending' })

      const press = this.press(e, v, base, texts, signal)
      /** 各路到目前为止改好的。 */
      const found: Change[][] = []
      const publish = (k: number, changes: Change[]) => {
        found[k] = changes
        this.advance(e, v, found.flat())
        press?.update(v.changes)
      }

      /** 让 Codex 改 part 里的文件，没法套用的请它改正；fix 用于编译出错以后。写好一处就先拿出来。 */
      const edit = async (k: number, part: Record<string, string>, prompt: string, watch: (s: Stream) => void, imgs?: string[]) => {
        const thread = await this.codex.thread(model, promptOf(this.settings(), 'revisePrompt'))
        const ask = (text: string, images?: string[], see = watch) => this.codex.ask<EditReply>(thread, { text, images }, EDIT_SCHEMA, power, signal, see)
        let ready = 0
        let last = 0
        let reply = await ask(prompt, imgs, (s) => {
          watch(s)
          if (!press || s.step !== 'writing' || Date.now() - last < 1200) return
          last = Date.now()
          const now = finished(partial(s.text))
          if (now.length <= ready) return
          ready = now.length
          const changes = settledIn(now, part, v.request, hints, used)
          if (changes.length) publish(k, changes)
        })
        const place = () => resolve(reply, part, v.request, hints, used)
        /** 换上重新写好的几处，其余照旧，没有写到的不会丢；gone 是不再要的几处。 */
        const swap = (next: EditReply, gone = new Set<number>()): EditReply => ({
          edits: [...reply.edits.filter((x, i) => !gone.has(i) && !next.edits.some((y) => same(x, y))), ...next.edits],
          replies: [...reply.replies.filter((x) => !next.replies.some((y) => y.annotation === x.annotation)), ...next.replies]
        })
        /** 改正时说了为什么不改的。各改几个文件时，说的话不给读者看。 */
        const told = (x: Lost, { replies }: EditReply) =>
          part === used && replies.some((r) => r.text.trim() && (x.notes.length ? x.notes.includes(v.request[r.annotation - 1]?.id) : !v.request[r.annotation - 1]))
        let result = place()
        /** 请它改正时没有再写的。 */
        const dropped: Lost[] = []
        const wrong = () => [...result.problems, ...result.missing.map((i) => `annotation ${i + 1} has neither an edit nor a reply.`)]
        for (let n = 0; wrong().length && n < MAX_REPAIRS; n++) {
          const next = await ask(`Some edits could not be applied:\n${wrong().map((p) => `- ${p}`).join('\n')}\n\nReturn the JSON with only these edits${v.request.length ? ' and replies' : ''}, corrected. The others are kept.`)
          const { lost } = result
          const bad = lost.filter((x) => x.rival === undefined)
          const redone = remade(reply.edits, next.edits, lost)
          const left = bad.filter((x) => !told(x, next))
          for (const y of next.edits)
            if (left.length && !redone.by.has(y) && !reply.edits.some((x, i) => same(x, y) && !bad.some((l) => l.edit === i))) left.splice(Math.max(0, left.findIndex((x) => named([x.file], y.file))), 1)
          dropped.push(...left)
          reply = swap(next, new Set([...redone.old, ...[...bad, ...lost.filter((x) => told(x, next))].map((x) => x.edit)]))
          result = place()
        }
        return {
          k,
          files: Object.keys(part),
          get result() {
            return { ...result, lost: [...dropped, ...result.lost] }
          },
          fix: async (errors: string) => {
            const was = [reply, result] as const
            reply = swap(await ask(`With the first candidate of every edit applied, LaTeX reports:\n${errors}\n\nReturn the JSON with only the edits that have to change, each with the same "original" as before. The others are kept.`))
            result = place()
            if (result.changes.length && result.problems.length <= was[1].problems.length) return true
            ;[reply, result] = was
            return false
          }
        }
      }

      /** 先单独排一遍，新出的错误当场请它改。 */
      const proofread = async (x: Awaited<ReturnType<typeof edit>>) => {
        publish(x.k, x.result.changes)
        const errors = await press?.settle(x.files)
        if (errors?.length && (await x.fix(errors.slice(0, 8).join('\n')).catch(() => false))) publish(x.k, x.result.changes)
      }

      const crew: Awaited<ReturnType<typeof edit>>[] = []
      const steps = stepsOf(doc.versions).get(base.id) ?? [base]
      const before = flattened(steps.slice(0, steps.indexOf(base) + 1).map((x) => x.changes))
      /** 针对全文时附上的：提到的文件，和这个版本在 part 里改过哪些地方。 */
      const extra = (part: Record<string, string>) => [refs.text, v.request.length ? '' : earlierPrompt(before.filter((c) => c.file in part), (c) => part[c.file].slice(0, landed(before, c)))].filter(Boolean).join('\n\n')
      let left: string | undefined
      /** 分工时说了为什么不用改；或者要改的文件不在给它的里面。 */
      let why = ''
      const astray: Pick<Lost, 'file' | 'notes'>[] = []
      if (v.request.length || weigh(Object.values(given).join('')) < WHOLE) {
        crew.push(await edit(0, used, editPrompt(given, v.request, hints, v.overall, bib, base.changes, extra(given), v.asked), this.watch(v, (r) => drafted(r, v.request)), [...images, ...refs.images]))
        await proofread(crew[0])
      } else {
        // 一次写不完：先通读全文定下统一的写法，再分成几份同时改
        const thread = await this.codex.thread(model, promptOf(this.settings(), 'planPrompt'))
        const plan = await this.codex.ask<{ decisions: string; files: string[] }>(
          thread, { text: planPrompt(given, v.overall, extra(given)), images: refs.images }, PLAN_SCHEMA, power, signal,
          (s) => this.report(v, { step: 'thinking', thought: s.thought.replace(/\*\*/g, '').trim() })
        )
        const names = Object.keys(given)
        const touched = new Set(plan.files.map((f) => named(names, f)))
        const parts = shares(Object.fromEntries(Object.entries(given).filter(([p]) => touched.has(p))))
        astray.push(...plan.files.filter((f) => !named(names, f)).map((file) => ({ file, notes: [] })))
        if (!plan.files.length) why = plan.decisions.trim()
        const eyes = this.watchers(v, parts.length)
        const queue = parts.map((_, k) => k)
        const done: typeof crew = []
        let failure: unknown
        const lost: string[] = []
        const hand = async () => {
          for (let k = queue.shift(); k !== undefined; k = queue.shift()) {
            const part = parts[k]
            const once = () => edit(k, part, partPrompt(part, v.overall, plan.decisions, extra(part)), eyes[k!].watch, refs.images)
            try {
              done[k] = await once().catch((err) => {
                if (signal.aborted) throw err
                return once()
              })
              await proofread(done[k])
            } catch (err) {
              if (signal.aborted) throw err
              failure = err
              lost.push(...Object.keys(part))
            } finally {
              eyes[k].end()
            }
          }
        }
        await Promise.all(Array.from({ length: HANDS }, hand))
        crew.push(...done.filter(Boolean))
        if (failure && !crew.length) throw failure
        // 有几份没改成，其余照样留下
        if (lost.length) left = tr(`${many(lost.length, 'file')} not edited: ${message(failure)}`, `${lost.length} 个文件没有改：${message(failure)}`, `${lost.length} 個檔案沒有改：${message(failure)}`)
      }

      const adopt = () => {
        const all = crew.map((x) => x.result)
        const changes = all.flatMap((x) => x.changes)
        const missing = all.flatMap((x) => x.missing.map((i) => v.request[i].id))
        const replies = why ? [{ annotationId: '', text: why }] : all.flatMap((x) => x.replies)
        // 几份同时改时，各自说的只管它那几个文件，都没有改才算
        const said = crew.length < 2 ? replies : changes.length ? [] : replies.slice(0, 1)
        this.advance(e, v, changes, false)
        v.replies = [
          ...said,
          ...unplaced([...astray, ...all.flatMap((x) => x.lost)], missing),
          ...missing.map((annotationId) => ({ annotationId, text: tr('Not changed', '未修改', '未修改') }))
        ]
        v.builds = {}
        press?.update(v.changes)
        return !!said.length
      }
      const said = adopt()
      if (!v.changes.length) {
        const odd = crew.find((x) => x.result.odd)?.result.odd
        if (!said) {
          const lost = v.replies.find((r) => !r.annotationId)?.text
          v.replies = []
          throw new Error(odd ? notUtf8(odd) : left ?? lost ?? tr('Codex returned no usable edits', '没有得到可用的修改', '沒有得到可用的修改'))
        }
        Object.assign(v, { sources: base.sources, ...built(base), buildError: undefined, status: 'ready' })
        this.finish(e, v)
        return
      }
      if (!doc.main) {
        v.sources = await store.putAll(this.applied(texts, v.changes))
        v.status = 'ready'
        this.finish(e, v)
        return
      }

      await this.build(e, v, texts, signal, async (errors) => {
        let any = false
        // 只找改了出错文件的那几路
        for (const x of crew) if (crew.length === 1 || x.files.some((f) => errors.includes(basename(f)))) any = (await x.fix(errors)) || any
        adopt()
        return any
      }, left)
    } catch (err) {
      if (signal.aborted || err instanceof Stopped) return
      v.proofs = undefined
      if (await this.rescue(e, v)) {
        v.buildError = message(err)
        return this.finish(e, v)
      }
      v.status = 'failed'
      v.error = message(err)
      v.changes = []
      this.commit(e)
    } finally {
      this.clear(e, v)
      if (e.aborts.get(v.id) === abort) {
        e.aborts.delete(v.id)
        this.end(v)
      }
    }
  }

  /** 换上目前改好的各处；没有变的还是原来那一处，正在看的不会关掉。 */
  private advance(e: Entry, v: Version, changes: Change[], tell = true) {
    const old = new Map(v.changes.map((c) => [`${c.file} ${c.offset}`, c]))
    v.changes = changes.map((c) => {
      const was = old.get(`${c.file} ${c.offset}`)
      return was && was.original === c.original && was.candidates.join('\0') === c.candidates.join('\0') ? was : { author: v.author, ...c }
    })
    this.trim(e, v)
    if (tell) this.commit(e)
  }

  /** 边写边排；没有 TeX 时不需要。 */
  private press(e: Entry, v: Version, base: Version, texts: Record<string, string>, signal: AbortSignal): Press | undefined {
    const { doc } = e
    if (!doc.main) return
    const press = new Press({
      id: doc.id,
      root: doc.root,
      main: doc.main,
      engine: doc.engine,
      pace: doc.pace,
      texts,
      known: base.knownErrors,
      apply: (changes) => this.applied(texts, changes),
      landed,
      timed: (r) => void (r.pdf && (doc.pace = r.took)),
      show: (sheet) => this.show(e, v, sheet)
    })
    e.presses.set(v.id, press)
    signal.addEventListener('abort', () => press.close(), { once: true })
    return press
  }

  /** 收下先排出来的一份。只放在缓存里，全部改完后不再需要。 */
  private async show(e: Entry, v: Version, sheet: Sheet) {
    const pdf = sha256(sheet.pdf)
    const dir = join(CACHE, 'proofs', e.doc.id)
    const at = join(dir, pdf)
    await mkdir(dir, { recursive: true })
    await writeFile(at, sheet.pdf)
    if (sheet.synctex) await writeFile(`${at}.synctex`, sheet.synctex)
    if (!e.presses.has(v.id)) return void this.discard(e, pdf, at)
    e.proofs.set(pdf, { version: v.id, at, synctex: sheet.synctex ? `${at}.synctex` : null, numbers: sheet.numbers, texts: sheet.texts, files: new Map(sheet.with.map((c) => [c.id, c.file])), key: sheet.key, up: sheet.up })
    v.proofs = [...(v.proofs ?? []).filter((p) => p.pdf !== pdf), { pdf, synctex: sheet.synctex && pdf, ids: sheet.with.map((c) => c.id), only: sheet.only }]
    this.trim(e, v)
    this.commit(e)
  }

  /** 同一个文件又改过的，先前排的位置对不上了；每处只留最早排好的，全文只留最新的。 */
  private trim(e: Entry, v: Version) {
    if (!v.proofs) return
    const now = new Set(v.changes.map((c) => c.id))
    const seen = new Set<string>()
    const latest = v.proofs.findLast((p) => !p.only)
    v.proofs = v.proofs.filter((p) => {
      const files = e.proofs.get(p.pdf)?.files
      const moved = new Set([...(files ?? [])].filter(([id]) => !now.has(id)).map(([, f]) => f))
      const good = v.changes.filter((c) => (p.only ?? p.ids).includes(c.id) && !moved.has(c.file) && !seen.has(c.id))
      for (const c of good) seen.add(c.id)
      if (p.only) p.only = p.only.filter((id) => good.some((c) => c.id === id))
      if (good.length || p === latest) return true
      if (e.proofs.has(p.pdf)) this.discard(e, p.pdf, e.proofs.get(p.pdf)!.at)
      return false
    })
  }

  /** 界面可能还在用，过一会儿再删。 */
  private discard(e: Entry, pdf: string, at: string) {
    setTimeout(() => {
      if (e.doc.versions.some((v) => v.proofs?.some((p) => p.pdf === pdf))) return
      e.proofs.delete(pdf)
      for (const f of [at, `${at}.synctex`, syncAt(sha256(`${pdf}${at}.synctex`))]) void rm(f, { force: true, recursive: true }).catch(() => {})
    }, 60000).unref()
  }

  /** 改完或停下以后，先排的都不要了。 */
  private clear(e: Entry, v: Version) {
    e.presses.get(v.id)?.close()
    e.presses.delete(v.id)
    v.proofs = undefined
    for (const [pdf, p] of e.proofs) if (p.version === v.id) this.discard(e, pdf, p.at)
  }

  /** 应用所选方案并编译。出现新的错误时由 revise 改正 v.changes，改不了就保留现状。 */
  private async build(e: Entry, v: Version, texts: Record<string, string>, signal: AbortSignal, revise?: (errors: string) => Promise<boolean>, left?: string) {
    const { store } = e
    v.status = 'compiling'
    this.commit(e)
    let known: string[] | null = null
    for (let repairs = 0; ; repairs++) {
      this.report(v, { step: 'compiling' })
      const next = this.applied(texts, v.changes)
      const r = (await e.presses.get(v.id)?.take(next)) ?? (await this.typeset(e, next, { signal }))
      if (signal.aborted) throw new Stopped()
      if (r.errors.length && !known) known = (await this.typeset(e, texts, { signal })).errors.map(bare)
      const fresh = unseen(r.errors, known ?? [])
      if (fresh.length && revise && repairs < MAX_REPAIRS && (await revise(fresh.slice(0, 8).join('\n')))) continue
      v.sources = await store.putAll(next)
      Object.assign(v, await this.stow(e, r, next, e.doc.versions.find((x) => x.id === v.parentId)?.inputs))
      v.knownErrors = known ?? []
      if (known) e.retried.add(`${v.id} errors`)
      v.buildError = failure(r, v.knownErrors)
      v.late = r.late || undefined
      v.builds[key(v)] = built(v)
      if (r.pdf && left) v.buildError = left
      break
    }
    v.status = 'ready'
    this.clear(e, v)
    this.finish(e, v)
  }

  // 比较与合并

  async compare(id: string, ids: string[]): Promise<Compared[]> {
    return this.differences(this.entry(id), ids, false)
  }

  /** 以共同来源对齐，列出其余版本与第一个版本逐处的差异；合并时每一处都等待决定。 */
  private async differences(e: Entry, ids: string[], merging: boolean): Promise<Compared[]> {
    const { versions } = e.doc
    const list = ids.map((id) => this.version(e, id))
    if (list.length < 2 || list.some((v) => v.status !== 'ready')) throw new Error(tr('The selected versions aren’t finished yet', '所选版本还没有完成', '所選版本還沒有完成'))
    const source = common(versions, ids)
    const shared = lineage(versions, source)
    const [root, first, ...rest] = await Promise.all([this.version(e, source), ...list].map((v) => e.store.texts(v)))
    const out: Compared[] = []
    for (const [file, text] of Object.entries(merging ? this.used(e, list, first) : first)) {
      const base = root[file] ?? text
      for (const s of compareSources(base, [text, ...rest.map((t) => t[file] ?? base)], /\.(tex|ltx|txt)$/i.test(file))) {
        const options: { text: string; from: string[] }[] = []
        const original = mergeKey(s.original)
        let spacing: Record<string, string> | undefined
        s.texts.forEach((t, i) => {
          const id = ids[i + 1]
          const key = mergeKey(t)
          const same = options.find((o) => mergeKey(o.text) === key)
          if (!same && key !== original) options.push({ text: t, from: [id] })
          else {
            same?.from.push(id)
            if (merging && t !== (same?.text ?? s.original)) (spacing ??= {})[id] = t
          }
        })
        const texts = new Map(ids.map((id, i): [string, string] => [id, i ? s.texts[i - 1] : s.original]))
        const causes = this.causes(versions, texts, shared, file, s.base)
        const notes = causes.flatMap(({ v, c }) => {
          const comments = askedOf(v, c.annotationIds)
          return comments.length ? comments : [c.note]
        })
        out.push({
          id: uid(),
          annotationIds: [],
          file,
          offset: s.offset,
          original: s.original,
          candidates: options.map((o) => o.text),
          chosen: -1,
          seen: false,
          rolling: 0,
          from: options.map((o) => o.from),
          note: beside([...new Set(notes)]) || undefined,
          authors: [...new Set(causes.map(({ c }) => c.author))],
          ...(merging ? { conflict: { base: s.base, spacing } } : { by: ids.filter((id) => mergeKey(texts.get(id)!) !== mergeKey(s.base)) })
        })
      }
    }
    return out
  }

  /** 这处差异是由哪些版本里的哪几处修改来的。 */
  private causes(versions: Version[], texts: Map<string, string>, shared: Set<string>, file: string, base: string): { v: Version; c: Change }[] {
    const out: { v: Version; c: Change }[] = []
    const source = mergeKey(base)
    for (const [id, text] of texts) {
      const here = mergeKey(text)
      for (const v of versions) {
        if (shared.has(v.id) || !lineage(versions, id).has(v.id)) continue
        for (const c of v.changes) {
          if (c.file !== file || c.chosen < 0) continue
          const [was, now] = [mergeKey(c.original), mergeKey(c.candidates[c.chosen])]
          const mine = now ? !!here && (here.includes(now) || now.includes(here)) && here !== source : source.includes(was) && !here.includes(was)
          if (mine) out.push({ v, c })
        }
      }
    }
    return out
  }

  /** 合并到第一个版本之上，由 Codex 逐处决定。 */
  async merge(id: string, ids: string[], request: string): Promise<void> {
    for (const x of ids) await this.known(id, x)
    const e = this.entry(id)
    const note = request.trim()
    const heads = tips(e.doc.versions, ids)
    // 没有要求时，已经包含在其他所选版本里的不必再合并
    const all = note ? [...heads, ...ids.filter((x) => !heads.includes(x))] : heads
    const list = all.length > 1 ? credited(await this.differences(e, all, true)) : []
    if (!note && !list.length) throw new Error(tr('The selected versions are identical', '所选版本内容相同', '所選版本內容相同'))
    const v = this.blank(e.doc, { parentId: all[0], merged: all.slice(1), name: this.nextName(e.doc), overall: note, status: 'writing' })
    e.doc.versions.push(v)
    e.doc.current = v.id
    this.commit(e)
    void this.fuse(e, v, list, note)
  }

  /** 用户的答复：选定的方案与文字说明，交给 Codex 继续合并。 */
  settle(id: string, versionId: string, picks: Record<string, number>, request: string) {
    const e = this.entry(id)
    const v = this.version(e, versionId)
    if (v.status !== 'conflict') return
    const note = request.trim()
    for (const c of v.changes) if (c.conflict) c.conflict.pick = picks[c.id]
    const list = v.changes.map((c) => ({ author: undefined, ...c, ...(c.conflict?.pick !== undefined && { chosen: c.conflict.pick, conflict: undefined }) }))
    if (!note && list.some((c) => c.conflict)) return this.commit(e)
    if (note) v.overall = [v.overall, note].filter(Boolean).join('\n')
    void this.fuse(e, v, list, note, new Set(Object.keys(picks)))
  }

  /** 上级的源码，加上只有被合并的版本才有的文件。 */
  private async origin(e: Entry, v: Version): Promise<Record<string, string>> {
    const from = this.version(e, v.parentId!)
    const out = await e.store.texts(from)
    for (const id of v.merged ?? [])
      for (const [file, sha] of Object.entries(e.doc.versions.find((x) => x.id === id)?.sources ?? {})) out[file] ??= await e.store.text(sha)
    // 在别处改动时新添的文件，和上级没有排、用了文件夹里的那几章
    const own = (file: string) => !part(e.doc, from, file) && !v.changes.some((c) => c.file === file)
    for (const [file, sha] of Object.entries(v.sources)) if (!(file in out) || (from.sources[file] !== sha && own(file))) out[file] = await e.store.text(sha)
    return out
  }

  private async fuse(e: Entry, v: Version, list: Change[], note: string, picked = new Set<string>()): Promise<void> {
    const { doc, store } = e
    const abort = new AbortController()
    e.aborts.set(v.id, abort)
    const { signal } = abort
    v.status = 'writing'
    v.error = undefined
    this.begin(e, v, list.length)
    this.commit(e)
    try {
      const base = this.version(e, v.parentId!)
      const texts = await this.origin(e, v)
      const given = this.used(e, [base, ...doc.versions.filter((x) => v.merged!.includes(x.id))], texts)
      const versions = [base.id, ...v.merged!].map((id) => ({ id, name: shown(doc.versions.find((x) => x.id === id)?.name ?? '') }))
      const { model, effort } = this.settings()
      this.report(v, { step: 'sending' })
      const thread = await this.codex.thread(model, promptOf(this.settings(), 'mergePrompt'))
      const ask = async (text: string) =>
        arrange(await this.codex.ask<MergeReply>(thread, { text }, MERGE_SCHEMA, this.effort(model, effort), signal, this.watch(v, settled)), given, list, versions.map((x) => x.id), picked)
      const hints = list.map((c): Hint => ({ file: c.file, line: 1 }))
      let got = await ask(mergePrompt(pickSources(given, doc.main, hints), versions, list, picked, note))
      for (let n = 0; got.problems.length && n < MAX_REPAIRS; n++)
        got = await ask(`Some of this could not be applied:\n${got.problems.map((p) => `- ${p}`).join('\n')}\n\nReturn the complete corrected JSON, including the parts that were fine.`)
      v.changes = signed(v, got.changes)
      v.builds = {}
      if (v.changes.some((c) => c.conflict)) {
        v.status = 'conflict'
        this.commit(e)
        this.emit('conflict', doc, v)
      } else if (!v.changes.length) {
        Object.assign(v, { sources: base.sources, ...built(base), buildError: undefined, status: 'ready' })
        this.finish(e, v)
      } else if (!doc.main) {
        v.sources = await store.putAll(this.applied(texts, v.changes))
        v.status = 'ready'
        this.finish(e, v)
      } else
        await this.build(e, v, texts, signal, async (errors) => {
          const next = await ask(`With your answer applied, LaTeX reports:\n${errors}\n\nReturn the complete corrected JSON.`)
          if (next.problems.length || next.changes.some((c) => c.conflict)) return false
          v.changes = signed(v, next.changes)
          return true
        })
    } catch (err) {
      if (signal.aborted || err instanceof Stopped) return
      if (await this.rescue(e, v)) {
        v.buildError = message(err)
        return this.finish(e, v)
      }
      v.status = v.changes.some((c) => c.conflict) ? 'conflict' : 'failed'
      v.error = message(err)
      this.commit(e)
    } finally {
      if (e.aborts.get(v.id) === abort) {
        e.aborts.delete(v.id)
        this.end(v)
      }
    }
  }

  /** 这个模型没有这一档时，用它默认的。 */
  effort(model: string | null, effort: string): string | null {
    const m = this.codex.state.models.find((x) => (model ? x.id === model : x.isDefault))
    if (!m) return null
    if (m.efforts.includes(effort)) return effort
    return m.efforts.length ? m.defaultEffort : null
  }

  private finish(e: Entry, v: Version) {
    this.commit(e)
    this.emit('finished', e.doc, v)
  }

  private applied(texts: Record<string, string>, changes: Change[]): Record<string, string> {
    const out = { ...texts }
    const used = changes.filter((c) => c.file in texts && typeof c.candidates[c.chosen] === 'string')
    // 原文不在那里，换上去只会弄乱
    if (used.some((c) => !texts[c.file].startsWith(c.original, c.offset))) throw damaged()
    for (const file of new Set(used.map((c) => c.file)))
      out[file] = applyEdits(texts[file], used.filter((c) => c.file === file).map((c) => ({ file, offset: c.offset, original: c.original, text: c.candidates[c.chosen] })))
    return out
  }

  /** 改好以后没有编译完就退出，或者没有存成 PDF：改好的都留下，看到时再编译。 */
  private async rescue(e: Entry, v: Version): Promise<boolean> {
    if (v.status !== 'compiling' || !v.changes.length || v.changes.some((c) => c.conflict)) return false
    try {
      v.sources = await e.store.putAll(this.applied(await this.origin(e, v), v.changes))
    } catch {
      return false
    }
    Object.assign(v, { status: 'ready', pdf: null, synctex: null })
    return true
  }

  markSeen(id: string, versionId: string, changeId: string) {
    const e = this.entry(id)
    const c = this.version(e, versionId).changes.find((x) => x.id === changeId)
    if (!c || c.seen) return
    c.seen = true
    this.commit(e)
  }

  async choose(id: string, versionId: string, changeId: string, index: number) {
    const e = this.entry(id)
    // 刚为它另存了一份，界面还没换过去时又选的，算在那一份上
    let v = this.version(e, e.copied?.from === versionId && e.copied.id === e.doc.current ? e.copied.id : versionId)
    const at = v.changes.findIndex((c) => c.id === changeId)
    const c = v.changes[at]
    if (!c || v.status === 'writing' || v.status === 'compiling' || c.chosen === index || index < -1 || index >= c.candidates.length) return
    if (v.id === e.doc.synced || e.doc.versions.some((x) => x.parentId === v.id || x.merged?.includes(v.id))) {
      // 已有下级版本，或与文件夹里的源文件一致时另起分支，原来的保持不变
      const copy = structuredClone(v)
      copy.id = uid()
      copy.author = this.sign(e.doc)
      copy.name = this.nextName(e.doc)
      copy.createdAt = Date.now()
      copy.origin = 'edit'
      copy.annotations = []
      copy.groups = copy.starts = copy.round = copy.stays = copy.back = undefined
      // 正在再抽的，抽到的加在原来那一版里
      for (const x of copy.changes) x.rolling = 0
      this.remember(e, copy)
      e.doc.versions.push(copy)
      e.doc.current = copy.id
      e.copied = { id: copy.id, from: versionId }
      v = copy
      e.undoing.set(copy.id, () => {
        e.doc.versions = e.doc.versions.filter((x) => x !== copy)
        if (e.doc.current === copy.id) e.doc.current = versionId
      })
    }
    const { changes } = v
    const was = changes.map((x) => x.chosen)
    if (!e.undoing.has(v.id)) e.undoing.set(v.id, () => changes.forEach((x, i) => (x.chosen = was[i])))
    v.changes[at].chosen = index
    v.changes[at].seen = true
    await this.rebuild(e, v)
  }

  private async rebuild(e: Entry, v: Version) {
    const { doc, store } = e
    const ticket = (e.builds.get(v.id) ?? 0) + 1
    e.builds.set(v.id, ticket)
    const work = async () => {
      const texts = this.applied(await this.origin(e, v), v.changes)
      return { texts, sources: await store.putAll(texts) }
    }
    const { texts, sources } = await work().catch((err) => {
      if (e.builds.get(v.id) === ticket) {
        e.undoing.get(v.id)?.()
        e.undoing.delete(v.id)
        this.commit(e)
      }
      throw err
    })
    // 存的时候又换了一个，以后来的为准
    if (e.builds.get(v.id) !== ticket) return
    e.undoing.delete(v.id)
    v.sources = sources
    const k = key(v)
    // 正在后台排的就是这个，等它排完
    if (e.previews.has(`${v.id} ${k}`)) {
      v.building = true
      this.commit(e)
      await e.previews.get(`${v.id} ${k}`)!.catch(() => {})
      if (e.builds.get(v.id) !== ticket) return
    }
    const hit = v.builds[k]?.pdf && !store.lacks(v.builds[k].pdf) ? v.builds[k] : null
    if (hit || !doc.main) {
      if (hit) Object.assign(v, built(hit))
      v.building = false
      this.commit(e)
      return
    }
    v.building = true
    this.commit(e)
    await new Promise((r) => setTimeout(r, 250))
    if (e.builds.get(v.id) !== ticket) return
    const r = await this.typeset(e, texts)
    const done = { ...(await this.stow(e, r, texts, v.inputs)), buildError: await this.trouble(e, v, r) }
    v.builds[k] = done
    if (e.builds.get(v.id) !== ticket) return
    Object.assign(v, done)
    v.late = r.late || undefined
    v.building = false
    this.commit(e)
  }

  /** 排出改选第 index 个方案的样子，存进 builds，不改变选择。 */
  async preview(id: string, versionId: string, changeId: string, index: number) {
    const e = this.entry(id)
    const { doc, store } = e
    const v = this.version(e, versionId)
    // 还在修改时，正在看的先排
    e.presses.get(v.id)?.first(changeId)
    const changes = v.changes.map((c) => (c.id === changeId ? { ...c, chosen: index } : c))
    const k = key({ ...v, changes })
    if (!doc.main || v.status !== 'ready' || (v.builds[k] && !(v.builds[k].pdf && store.lacks(v.builds[k].pdf)))) return
    const running = e.previews.get(`${v.id} ${k}`)
    if (running) return running
    const work = (async () => {
      const texts = this.applied(await this.origin(e, v), changes)
      const r = await this.typeset(e, texts)
      const done = { ...(await this.stow(e, r, texts, v.inputs)), buildError: await this.trouble(e, v, r) }
      if (!v.builds[k]?.pdf || store.lacks(v.builds[k].pdf)) v.builds[k] = done
      this.commit(e)
    })().finally(() => e.previews.delete(`${v.id} ${k}`))
    e.previews.set(`${v.id} ${k}`, work)
    return work
  }

  async reroll(id: string, versionId: string, changeId: string, count: number, note: string) {
    const e = this.entry(id)
    const v = this.version(e, versionId)
    const c = v.changes.find((x) => x.id === changeId)
    if (!c || c.rolling || v.status !== 'ready') return
    c.rolling = count
    this.commit(e)
    try {
      const texts = await e.store.texts(this.version(e, v.parentId!))
      const source = texts[c.file]
      const comments = v.request.filter((a) => c.annotationIds.includes(a.id)).map(wish)
      comments.push(...groupAsks(v.asked, c.annotationIds))
      if (c.note) comments.push(c.note)
      if (v.overall) comments.push(v.overall)
      const refs = await references(this.codex, e.doc.root, [...comments, note], {}, 0, this.cites(e))
      const { model, effort } = this.settings()
      const thread = await this.codex.thread(model, promptOf(this.settings(), 'revisePrompt'))
      const r = await this.codex.ask<{ candidates: string[] }>(
        thread,
        { text: rollPrompt(source, c, comments.filter(Boolean), promptOf(this.settings(), 'rerollPrompt', { count }), note.trim(), refs.text), images: refs.images },
        ROLL_SCHEMA,
        this.effort(model, effort)
      )
      const by = foreign(texts, c.file)
      const more = clean(r.candidates.map((s) => restoreEscapes(s, c.original)).map((s) => (by ? fit(s) : s)), c, c.candidates, source)
      const good = more.filter((s) => !by || !strays(s))
      if (by && more.length && !good.length) throw new Error(notUtf8(by))
      const next = { ...c, candidates: [...c.candidates, ...good] }
      const { offset, original, candidates } = good.every((s) => s.trim()) ? next : closed(v.changes.map((x) => (x === c ? next : x)), texts, next)[v.changes.indexOf(c)]
      Object.assign(c, { offset, original, candidates })
    } finally {
      c.rolling = 0
      this.commit(e)
    }
  }

  async sourceRects(id: string, versionId: string, file: string, start: number, end: number, size: [number, number], pdf?: string): Promise<Rect[]> {
    const e = this.entry(id)
    let v = this.version(e, versionId)
    const proof = pdf ? e.proofs.get(pdf) : undefined
    if (proof) {
      const text = proof.texts[file]
      if (!proof.synctex || text === undefined) return []
      const at = (o: number) => text.slice(0, o).split('\n').length
      return sourceToPdf({ sha: sha256(pdf + proof.synctex), pdfFile: proof.at, synctexFile: proof.synctex, buildKey: proof.key, root: e.doc.root, up: proof.up, main: e.doc.main! }, file, at(start), at(end), size)
    }
    // 还没有选用的方案也排过，要用它自己的源码和 SyncTeX
    const other = pdf && pdf !== v.pdf ? await this.other(e, v, pdf) : undefined
    if (other) v = { ...v, ...other.build, sources: await e.store.putAll(other.texts) }
    if (!v.pdf || !v.synctex || !v.sources[file]) return []
    const text = await e.store.text(v.sources[file])
    const line = (o: number) => text.slice(0, o).split('\n').length
    return sourceToPdf(await this.sync(e, v), file, line(start), line(end), size)
  }

  /** 选了别的方案时排的那份，和它的源码。 */
  private async other(e: Entry, v: Version, pdf: string): Promise<{ build: Built; texts: Record<string, string> } | undefined> {
    const hit = Object.entries(v.builds).find(([, b]) => b.pdf === pdf)
    if (!hit) return
    const chosen = hit[0].split(',').map(Number)
    return { build: hit[1], texts: this.applied(await this.origin(e, v), v.changes.map((c, i) => ({ ...c, chosen: chosen[i] }))) }
  }

  async numbers(id: string, pdf: string): Promise<{ texts: Record<string, string>; numbers: Numbers | null }> {
    const e = this.entry(id)
    const written = (texts: Record<string, string>) => Object.fromEntries(Object.entries(texts).filter(([p]) => /\.(tex|ltx|tikz)$/i.test(p)))
    const proof = e.proofs.get(pdf)
    if (proof) return { texts: written(proof.texts), numbers: proof.numbers }
    const v = all(e.doc).find((x) => x.pdf === pdf) ?? all(e.doc).find((x) => Object.values(x.builds).some((b) => b.pdf === pdf))
    if (!v) return { texts: {}, numbers: null }
    const other = v.pdf === pdf ? undefined : await this.other(e, v, pdf)
    const texts = this.used(e, [v], other?.texts ?? (await e.store.texts(v)))
    const { numbers } = other?.build ?? v
    const kept = numbers ? await e.store.text(numbers).then(JSON.parse, () => null) : null
    return { texts: written(texts), numbers: kept?.pdf === pdf ? kept : null }
  }

  // 写回与导出

  /** 更新源文件时要换掉哪几个，换成什么；was 是现在的内容。 */
  async pendingWrites(id: string, versionId: string): Promise<{ file: string; text: string; was: Buffer | null }[]> {
    const { e, v } = await this.known(id, versionId)
    const { doc, store } = e
    const texts = await store.texts(v)
    const out: { file: string; text: string; was: Buffer | null }[] = []
    /** 这个版本没有用到的，用户自己写的不动，下面三种才换。 */
    const ours = (file: string, was: Buffer) => {
      const now = sha256(decode(was))
      const from = (id: string | null) => doc.versions.find((x) => x.id === id)?.sources[file]
      const there = doc.versions.filter((x) => x.sources[file] === now)
      const shown = there.some((x) => part(doc, x, file))
      const typed = there.filter((x) => x.origin === 'import' && from(x.parentId) !== now)
      // 这里收下的，后来被用到它的版本盖掉了
      if (shown && v.origin === 'import' && v.changes.some((c) => c.file === file)) return true
      // 0.6.4 及以前改过没有排的一章，哪份 PDF 里都看不到
      if (!shown && !typed.length && there.some((x) => x.changes.some((c) => c.file === file))) return true
      // 改好的一章后来不排了，还没有写进去：改动在别的版本的 PDF 里看到过，文件也没有再动过
      return from(doc.synced) === now && doc.versions.some((y) => {
        const before = lineage(doc.versions, y.id)
        return y.sources[file] === v.sources[file] && part(doc, y, file) && there.some((x) => before.has(x.id)) && typed.every((x) => before.has(x.id))
      })
    }
    /** 这个版本里别处提到过它。 */
    const named = (file: string) => Object.entries(texts).some(([p, text]) => p !== file && text.includes(basename(file).replace(/\.\w+$/, '')))
    // 从 PDF 里取出来的正文，不是文件夹里的文件
    if (extracted(v)) return []
    for (const [file, text] of Object.entries(texts)) {
      const was = await this.there(doc, file)
      if (was?.equals(encode(text))) continue
      // 没有用到的，由用户自己管；删掉了而这个版本可能用到的，和收进来以后又被 Galley 换掉的，才放回去
      if (!part(doc, v, file) && !(was ? ours(file, was) : !laid(doc, v) && named(file))) continue
      // 0.6.4 及以前收进来时，不是 UTF-8 的字已经丢了
      if (was && text.includes('\ufffd') && ODD.test(decode(was))) {
        if (was.toString() === text) continue
        throw new Error(tr(`This version of “${file}” has lost its accented or Chinese characters`, `这个版本的“${file}”丢了一部分文字`, `這個版本的「${file}」遺失了一部分文字`))
      }
      out.push({ file, text, was })
    }
    await this.reach(e, out.map((x) => x.file))
    return out
  }

  /** 记录里写着的这几个文件能不能写，不能的说出来。文件夹里的都能；替身走到底是在外面的，要本来就在，文件夹里的 TeX 也真的在读，只是记录里这么写的不算。 */
  private async reach(e: Entry, files: string[]): Promise<void> {
    const { doc } = e
    const at = (file: string) => landing(join(doc.root, file))
    const home = (await landing(doc.root)) + sep
    let far: { file: string; real: string }[] = []
    for (const file of files) {
      const real = await at(file)
      const out = !real.startsWith(home)
      if ((await severed(doc.root, file)) || (out && !existsSync(real))) throw unread(file)
      if (out) far.push({ file, real })
    }
    /** 都在 names 里了没有。 */
    const covered = async (names: Iterable<string>) => {
      const read = new Set(await Promise.all([...names].map(at)))
      far = far.filter((x) => !read.has(x.real))
      return !far.length
    }
    if (!far.length || (await covered(e.met))) return
    const named = doc.main ? await collect(doc.root, doc.main, [], true, true) : {}
    if (await covered(Object.keys(named))) return
    // 路径由命令拼成的，要照文件夹里现在的排一遍才知道
    if (doc.main && doc.main in named) {
      const { inputs } = await this.typeset(e, await collect(doc.root, doc.main, doc.inputs, true))
      for (const file of inputs) e.met.add(file)
      await this.jot(doc.root, e.met)
      if (await covered(inputs)) return
    }
    throw unread(far[0].file)
  }

  /** 文件夹里的一个文件，没有时为空。 */
  private there(doc: Doc, file: string): Promise<Buffer | null> {
    return readFile(join(doc.root, file)).catch(absent).catch(() => Promise.reject(unread(file)))
  }

  /** 用这个版本更新 files 时，在别处改的几版：left 是文件夹里有、它却没有的，会被盖掉；back 是文件夹里已经没有、它还带着的，会写回去。 */
  outside(id: string, versionId: string, files: string[]): { left: Version[]; back: Version[] } {
    const { versions, synced } = this.entry(id).doc
    const [there, here] = [synced, versionId].map((x) => lineage(versions, x))
    const before = (v: Version, file: string) => versions.find((x) => x.id === v.parentId)?.sources[file]
    const only = (a: Set<string>, b: Set<string>) => versions.filter((v) => v.origin === 'import' && v.parentId && a.has(v.id) && !b.has(v.id) && files.some((f) => v.sources[f] !== before(v, f)))
    return { left: only(there, here), back: only(here, there) }
  }

  /** seen 是答应更新时文件夹里的那一版；之后又改过的，先不写，返回 false。 */
  writeBack(id: string, versionId: string, seen?: string): Promise<boolean> {
    const e = this.entry(id)
    return this.alone(e, () => this.overwrite(e, versionId, seen))
  }

  private async overwrite(e: Entry, versionId: string, seen?: string): Promise<boolean> {
    const { doc, store } = e
    const { id } = doc
    await this.sweepUp(doc, store).catch(() => {})
    for (let left = 5; ; left--) {
      const files = await this.pendingWrites(id, versionId)
      // 要盖掉的内容都存好了，才动用户的文件
      await this.take(e, '', files.map((x) => x.file), false)
      if (seen && doc.synced !== seen) return this.commit(e), false
      for (const { was } of files) if (was) await store.put(decode(was))
      await this.keep(e)
      try {
        await rewrite(files.map(({ file, text, was }): Rewrite => ({ file: join(doc.root, file), data: encode(text), was })))
      } catch (err) {
        // 编辑器或同步盘正好又写过：再收一次
        if (left && err instanceof Stale) continue
        throw err
      }
      for (const { file, text } of files) log('app', 'write', { file: join(doc.root, file), length: text.length })
      break
    }
    doc.synced = doc.wrote = versionId
    e.behind = undefined
    this.commit(e)
    return true
  }

  /** 另存到主文件旁边，给出写了哪几个。选的就是主文件时不写，返回 null，交给更新源文件去确认。 */
  async saveAs(id: string, versionId: string, to: string): Promise<string[] | null> {
    const { e, v } = await this.known(id, versionId)
    const { doc, store } = e
    const main = doc.main!
    const same = async (names: string[]) => names.includes(to) || (await twin(doc.root, names, to))
    if (await same([main])) return null
    if (await same(doc.versions.flatMap((x) => Object.keys(x.sources)))) throw new Error(tr(`“${to}” is part of this paper`, `“${to}”是这篇论文的文件`, `「${to}」是這篇論文的檔案`))
    await this.reach(e, [main])
    const at = (file: string) => join(doc.root, file)
    const texts = await store.texts(v)
    const changed = (await this.pendingWrites(id, versionId)).map((x) => x.file)
    const files = await copied(texts, main, changed, to, (file) => part(doc, v, file), async (file, text, from) => {
      await this.reach(e, [from])
      const there = await this.there(doc, file)
      return !there || there.equals(encode(text))
    })
    const list: Rewrite[] = await Promise.all(Object.entries(files).map(async ([file, text]) => ({ file: at(file), data: encode(text), was: await this.there(doc, file) })))
    // 只有编好的文献、没有 .bib 的，新的主文件也要有一份
    const [bbl, own] = [main, to].map((f) => at(f.replace(/\.\w+$/, '.bbl')))
    const refs = Object.keys(texts).some((f) => /\.bib$/i.test(f)) ? null : await readFile(bbl).catch(absent)
    if (refs && !(await readFile(own).catch(absent))) list.push({ file: own, data: refs, was: null })
    await rewrite(list)
    for (const [file, text] of Object.entries(files)) log('app', 'write', { file: at(file), length: text.length })
    return Object.keys(files)
  }
}

/** 存不下来时怎么说。 */
const unsaved = (name: string, err: any) =>
  err instanceof Newer
    ? new Newer(name)
    : err.code === 'ENOSPC'
      ? full(name)
      : new Error(tr(`Couldn’t save “${name}”`, `无法保存“${name}”`, `無法儲存「${name}」`))

/** 只比较文字和分段，其余的空白不算。 */
const paragraphs = (s: string) => s.split(/\n\s*\n/).map(squash).filter(Boolean).join('\n\n')

/** 逐段对齐后不同的各段，换上去和 now 一字不差。 */
function byParagraph(was: string, now: string): { offset: number; original: string; text: string }[] {
  const cut = (s: string) => s.split(/(?<=\n[ \t]*\n)(?=[ \t]*\S)/)
  const [a, b] = [cut(was), cut(now)]
  const out: { i: number; j: number; k: number; l: number }[] = []
  for (const { i, j, k, l } of hunks(a, b)) {
    // 只是多出来的，连着旁边的一段，才有地方标
    const h = i < j ? { i, j, k, l } : i ? { i: i - 1, j, k: k - 1, l } : { i, j: j + 1, k, l: l + 1 }
    const last = out.at(-1)
    if (last && h.i < last.j) Object.assign(last, { j: h.j, l: h.l })
    else out.push(h)
  }
  return out.map((h) => ({ offset: a.slice(0, h.i).join('').length, original: a.slice(h.i, h.j).join(''), text: b.slice(h.k, h.l).join('') }))
}

/** 还没有提交的批注。 */
const pending = (v: Version) => v.annotations.filter((a) => !a.submitted)

/** 还空着的组。 */
const idle = (v: Version) => (v.groups ?? []).filter((g) => !g.notes.length)

/** 几个版本里的组放到一起：还空着的每一版里都有一份，合成一个；字母重了的换一个。 */
function pooled(list: Group[]): Group[] {
  const out: Group[] = []
  for (const g of list) {
    const twin = out.find((x) => x.id === g.id)
    if (twin) twin.notes = [...new Set([...twin.notes, ...g.notes])]
    else out.push({ ...g, ...(out.some((x) => x.letter === g.letter) && { letter: nextLetter(out) }) })
  }
  return out
}

/** 正看着的原来就是文件夹里的，现在文件夹里是另一版。 */
const lagging = ({ doc, behind }: Entry) => behind === doc.current && doc.synced !== doc.current

/** 正在修改、编译或再抽。 */
const working = (v: Version) => v.status === 'writing' || v.status === 'compiling' || v.building || v.changes.some((c) => c.rolling > 0)

/** 还没有选主文件时做的，里面只有从 PDF 里取出来的正文。 */
export const extracted = (v: Version) => Object.keys(v.sources).join() === PLAIN

/** 连同最近删除的。 */
const all = (doc: Doc): Version[] => [...doc.versions, ...(doc.trash ?? []).flatMap((t) => t.versions)]

/** 按时间排。各台 Mac 的时钟不一定对得上，来自哪个版本的总在那个版本后面。 */
function inTime(list: Version[]): Version[] {
  const times = new Map<string, number>()
  const at = (v: Version): number => {
    if (!times.has(v.id)) {
      times.set(v.id, v.createdAt)
      const from = list.filter((x) => x.id === v.parentId || v.merged?.includes(x.id))
      times.set(v.id, Math.max(v.createdAt, ...from.map(at)))
    }
    return times.get(v.id)!
  }
  return [...list].sort((a, b) => at(a) - at(b))
}

/** 论文只排其中几章时，这一版排了哪些；整篇都排的不记。没有排到底的，当作和 was 一样，加上这次读到的。 */
function parts(texts: Record<string, string>, r: BuildResult, was?: string[]): string[] | undefined {
  if (!limited(texts)) return
  const read = r.inputs.filter((p) => !r.left.includes(p))
  return r.pdf && !r.cut ? read : was && [...new Set([...was, ...read])].sort()
}

/** 记下的这个版本排了哪几章。0.6.4 及以前换过主文件的，记的是照原来的主文件排的，不算。 */
const laid = (doc: Doc, v: Version) => (doc.main && v.inputs?.includes(doc.main) ? v.inputs : undefined)

/** 这个版本的 PDF 用到的文件。没有记下排了哪几章的，看整篇论文的，还没编译过时都算；没有用到的只会是一开始收进来的，后来才添的、改过的都算用到：编译中途出错，或者 0.5.11 及以前的论文，inputs 里没有它们。 */
const part = (doc: Doc, v: Version, p: string) =>
  p === doc.main || !/\.(tex|ltx|tikz)$/i.test(p) || (laid(doc, v)?.includes(p) ?? (!doc.inputs || doc.inputs.includes(p) || !(p in doc.versions[0].sources) || doc.versions.some((x) => x.origin === 'edit' && x.changes.some((c) => c.file === p))))

const built = ({ pdf, synctex, inputs, numbers, buildError }: Built): Built => ({ pdf, synctex, inputs, numbers, buildError })

/** 没有 PDF 时说为什么；有的话，只说 known 里没有的错误。 */
const failure = (r: BuildResult, known: string[]) => unseen(r.errors, known)[0] ?? (r.pdf ? undefined : (r.errors[0] ?? tr('Couldn’t compile', '编译失败', '編譯失敗')))

const key = (v: Version) => v.changes.map((c) => c.chosen).join(',')

/** 合并时，只有一个人改过的还算他的，不知道是谁的也照旧；几个人都改过的，算合并的人的。 */
const credited = (list: Compared[]) => list.map(({ authors, ...c }): Change => (authors.length === 1 ? { ...c, author: authors[0] } : c))

/** 一个版本里的修改，都是要这个版本的人让改的；从别处带来的不变。 */
const signed = (v: Version, changes = v.changes) => changes.map((c) => ({ author: v.author, ...c }))

/** 让一条批注正好属于这几组。 */
const joined = (groups: Group[] | undefined, id: string, ids: string[]) =>
  groups?.map((g) => (g.notes.includes(id) === ids.includes(g.id) ? g : { ...g, notes: ids.includes(g.id) ? [...g.notes, id] : g.notes.filter((n) => n !== id) }))

/** 两边各自添上、去掉的几个，合到一起。 */
const both = (was: string[], there: string[], here: string[]) => [...there.filter((x) => here.includes(x) || !was.includes(x)), ...here.filter((x) => !was.includes(x) && !there.includes(x))]

/** 两边都改了同一处文字，而且改得不一样。 */
const clash = (was: string, there: string, here = was) => there !== was && here !== was && there !== here

/** 没有做完的修改和编译不会再继续。 */
function halted(v: Version) {
  if (v.status === 'writing' || v.status === 'compiling') {
    v.status = v.changes.some((c) => c.conflict) ? 'conflict' : 'failed'
    v.error = tr('Interrupted', '已中断', '已中斷')
    if (v.status === 'failed' && !v.merged) v.changes = []
  }
  // 换了方案还没编译完，PDF 仍是换之前的
  if (v.building) Object.assign(v, { pdf: null, synctex: null })
  v.proofs = undefined
  v.undo = v.redo = undefined
  v.building = false
  for (const c of v.changes) c.rolling = 0
}

const notUtf8 = (file: string) => tr(`“${file}” isn’t UTF-8. Save it as UTF-8 and try again`, `“${file}”不是 UTF-8 编码，另存为 UTF-8 后再试`, `「${file}」不是 UTF-8 編碼，另存為 UTF-8 後再試`)

/** 空着一行，在 TeX 里是另起一段。 */
const PAR = /\n[^\S\n]*\n/
const ahead = (s: string) => /^\s*/.exec(s)![0]
const behind = (s: string) => s.slice(s.trimEnd().length)

/** 几个方案写进 source 里各是什么样子，没有改动的和重复的不要。旁边的字读起来要和原来一样：两头的空白照原来的，除非是要另起一段；后面同一行还有字的，不能一起进了注释。 */
function clean(list: string[], { offset, original }: Pick<Change, 'offset' | 'original'>, have: string[], source: string): string[] {
  const seen = new Set([original, ...have].map((s) => (s.trim() ? s : '')))
  const out: string[] = []
  const crlf = source.split('\r\n').length * 2 > source.split('\n').length + 1
  const line = lineTo(source, offset)
  const rest = behind(original) + source.slice(offset + original.length)
  const [front, back] = [behind(source.slice(0, offset)) + ahead(original), ahead(rest)]
  const shared = /^[^\S\n]*\S/.test(rest)
  /** 写到这里，最后一行从哪里起是注释。 */
  const remark = (s: string) => remarkIn(source, offset, s, offset + original.length)
  const was = remark(original.trimEnd())
  const added = (gap: string) => (gap.includes('\n') ? '\n' : '\n\n')
  for (const raw of list) {
    let s = raw.trim()
    if (s) s = ahead(original) + (PAR.test(ahead(raw)) && !PAR.test(front) ? added(front) : '') + s
    const now = remark(s)
    if (PAR.test(behind(raw)) && !PAR.test(back) && s) s += added(back)
    else if (shared && was >= 0 && now < 0) s += s ? ' %' : '%'
    else if (shared && was < 0 && now >= 0 && s) {
      const at = Math.max(0, s.length - (line + s).split('\n').at(-1)!.length + now)
      const head = back ? s.slice(0, at) + (/(?:^|\s)$/.test(line + s.slice(0, at)) ? '' : ' ') : s.slice(0, at).replace(/[^\S\n]+$/, '')
      s = `${head}${s.slice(at)}\n`
    }
    if (s) s += behind(original)
    if (crlf) s = s.replace(/\r?\n/g, '\r\n')
    if (seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/** 删掉以后整行都空了的，连这一行一起去掉，不然前后断成两段；几处合起来才占满一行的，由头尾两处带上。别的几处不能再动时，only 是要改的那一处。 */
function closed(changes: Change[], texts: Record<string, string>, only?: Change): Change[] {
  const out = [...changes]
  const end = (c: Change) => c.offset + c.original.length
  const gone = (c: Change) => c.candidates.some((s) => !s.trim())
  const grow = (i: number, lead: string, tail: string) => {
    const c = out[i]
    out[i] = { ...c, offset: c.offset - lead.length, original: lead + c.original + tail, candidates: c.candidates.map((s) => (s.trim() ? lead + s + tail : '')) }
  }
  for (let i = 0, j = 0; i < out.length; i = j + 1) {
    const { file } = out[i]
    const source = texts[file] ?? ''
    /** 同一行上，后一处紧接着前一处。 */
    const next = (a?: Change, b?: Change) => a?.file === file && b?.file === file && /^[^\S\n]+$/.test(source.slice(end(a), b.offset))
    /** 写到最后换了行，如行末加了注释：后面的字自成一行。 */
    const wraps = (c: Change) => c.candidates.some((s) => /\n[^\S\n]*$/.test(s))
    j = i
    if (!gone(out[i])) continue
    while (next(out[j], out[j + 1]) && gone(out[j + 1])) j++
    const lead = lineTo(source, out[i].offset)
    const rest = source.slice(end(out[j]))
    // 后面本来就空着一行的，前后已经是两段
    const tail = /^[^\S\n]*(?:\n(?![^\S\n]*\n)|$)/.exec(rest)?.[0]
    if (lead.trim()) {
      if (tail && ((next(out[i - 1], out[i]) && wraps(out[i - 1])) || out.slice(i, j).some(wraps))) grow(j, '', tail)
      continue
    }
    const start = out[i].offset - lead.length
    const prev = out[i - 1]?.file === file ? end(out[i - 1]) : -1
    const until = out[j].offset + out[j].original.trimEnd().length
    /** 上一行末尾是注释。 */
    const noted = start > 0 && remarkIn(source, start - 1) >= 0
    // 上一行末尾的 % 去掉了换行，直接接上就和后面的词连在一起；括号刚打开的、删掉的后面本来就不空的照旧
    const spaced = remarkIn(source, until) < 0 && !/\\[a-zA-Z]+$/.test(lineTo(source, until))
    const glue = noted && spaced ? /(?<=[^\s{[(~%\\])%\r?\n$/.exec(source.slice(0, start))?.[0] : undefined
    if (tail === undefined && !(glue && /^[^\S\n]+\S/.test(rest))) continue
    // 那个 % 归前一处的，两处不能叠在一起；它前面的字也删掉了的，用不着去掉它
    const held = !!glue && prev >= start - glue.length && gone(out[i - 1])
    if (glue && !held && prev > start - glue.length) continue
    // 后面几处带不上行末的换行，就带上一行的；上一行是注释的不行
    const up = only && out[i] === only && i < j && prev < start && !noted ? /(?<=\S[^\S\n]*)\r?\n$/.exec(source.slice(0, start))?.[0] : undefined
    grow(i, ((held ? '' : glue) || up || '') + lead, '')
    if (!glue || held) grow(j, '', tail ?? '')
  }
  return out
}

/** 按 Codex 的答复确定每处差异；ids 依次对应 A、B、C，picked 为用户亲自选定的。 */
export function arrange(reply: MergeReply, texts: Record<string, string>, list: Change[], ids: string[], picked = new Set<string>()): { changes: Change[]; problems: string[] } {
  const problems: string[] = []
  const all = list.map((c): Change => ({ ...c, candidates: [...c.candidates], from: [...c.from!] }))
  for (const p of reply.passages) {
    const c = all[p.difference - 1]
    if (!c) {
      problems.push(`difference ${p.difference} does not exist.`)
      continue
    }
    if (picked.has(c.id)) continue
    const who = ids[ids.findIndex((_, i) => letter(i) === p.use.trim())]
    if (who) {
      c.chosen = c.from!.findIndex((f) => f.includes(who))
      const exact = c.conflict?.spacing?.[who]
      if (exact !== undefined) {
        if (c.chosen < 0) c.chosen = c.from!.push([who]) - 1
        c.candidates[c.chosen] = exact
      }
    } else if (p.use === 'new') {
      const by = foreign(texts, c.file)
      const said = restoreEscapes(p.text, c.original)
      // 照抄已有方案时，连两头的分段也照它的，不按原文补回去。
      const known = (s: string) => c.candidates.findIndex((x) => mergeKey(x) === mergeKey(s))
      const text = c.candidates[known(said)] ?? clean([by ? fit(said) : said], c, [], texts[c.file] ?? '')[0]
      const odd = by && strays(text ?? '')
      if (odd) {
        problems.push(`difference ${p.difference}: ${c.file} is not saved as UTF-8 and can't hold ${odd}. Write these with TeX commands.`)
        continue
      }
      c.chosen = text === undefined ? -1 : known(text)
      if (text !== undefined && c.chosen < 0) {
        c.candidates.unshift(text)
        c.from!.unshift([])
        c.chosen = 0
        delete c.author
      }
    } else {
      problems.push(`difference ${p.difference}: "use" must be one of ${ids.map((_, i) => letter(i)).join(', ')} or "new".`)
      continue
    }
    c.conflict = undefined
  }
  const asked = new Map(reply.open.map((o) => [o.difference, o.question.trim()]))
  all.forEach((c, i) => {
    if (!c.conflict) return
    if (asked.has(i + 1)) c.conflict = { ...c.conflict, question: asked.get(i + 1) || undefined }
    else problems.push(`difference ${i + 1} is undecided: decide it in "passages", or list it in "open".`)
  })
  // 与上级相同的不必列出
  const changes = all.filter((c) => c.conflict || c.chosen >= 0)
  const more = resolve({ edits: reply.edits.map((x) => ({ ...x, annotations: [] })), replies: [] }, texts, [], [])
  problems.push(...more.problems)
  for (const x of more.changes) {
    const hit = changes.find((c) => c.file === x.file && c.offset < x.offset + x.original.length && x.offset < c.offset + c.original.length)
    if (hit) problems.push(`the edit on "${x.original.slice(0, 50)}…" overlaps difference ${all.findIndex((c) => c.id === hit.id) + 1}; write the text there with "use": "new".`)
    else changes.push({ ...x, from: x.candidates.map(() => []) })
  }
  const order = new Map(Object.keys(texts).map((n, i) => [n, i]))
  changes.sort((a, b) => order.get(a.file)! - order.get(b.file)! || a.offset - b.offset)
  return { changes: closed(changes, texts), problems }
}

type Edited = EditReply['edits'][number]
const same = (a: Edited, b: Edited) => a.file === b.file && squash(a.original) === squash(b.original)

/** 叠在一起的几处里，改正时重新写过的是第几处（old），是哪几处写的（by）：合成了一处的，或者只把它改短了的。没有再写的还留着。 */
function remade(edits: Edited[], next: Edited[], lost: Lost[]): { old: number[]; by: Set<Edited> } {
  const torn = [...new Set(lost.flatMap((x) => (x.rival === undefined ? [] : [x.edit, x.rival])))]
  const within = (a: Edited, b: Edited) => a.file === b.file && squash(b.original).includes(squash(a.original))
  const by = new Set<Edited>()
  const old = torn.filter((i) => {
    const x = edits[i]
    // 照原样又写一遍的不算；同时在两处里面的，分不清改的是哪一处
    const hits = next.filter((y) => !edits.some((z) => same(y, z) && y.candidates.join('\0') === z.candidates.join('\0')) && (within(x, y) || (within(y, x) && !torn.some((k) => k !== i && within(y, edits[k])))))
    for (const y of hits) by.add(y)
    return hits.length > 0
  })
  return { old, by }
}

/** 答复里已经写完的几处；最后一处可能还在写。 */
const finished = (reply: Partial<EditReply> | null): Edited[] =>
  (reply?.edits ?? []).slice(0, reply?.replies ? undefined : -1).filter((x) => x.file && typeof x.original === 'string' && Array.isArray(x.annotations) && x.candidates?.length)

/** 其中可以先拿出来看的；一张表逐格改时，要等这张表写完。 */
function settledIn(edits: Edited[], texts: Record<string, string>, request: Annotation[], hints: (Hint | null)[], paper: Record<string, string>): Change[] {
  const { changes } = resolve({ edits, replies: [] }, texts, request, hints, paper)
  const last = edits.at(-1)
  const same = (c: Change) => !!last && basename(c.file) === basename(last.file) && squash(c.original).includes(squash(last.original))
  const whole = (c: Change) => squash(c.original) === squash(last!.original)
  const inTable = (c: Change) => tableSpans(texts[c.file]).some(([a, b]) => c.offset > a && c.offset + c.original.length < b)
  return changes.filter((c) => !same(c) || (whole(c) && !inTable(c)))
}

/** 一处修改在改后源码中的起点。 */
const landed = (all: Change[], c: Change) =>
  c.offset + all.reduce((n, x) => (x.file === c.file && x.offset < c.offset && x.chosen >= 0 ? n + x.candidates[x.chosen].length - x.original.length : n), 0)

const named = (names: string[], file: string) => {
  const want = file.replace(/^\.\//, '')
  return names.find((n) => n === want) ?? names.find((n) => n.endsWith('/' + want) || basename(n) === basename(want))
}

/** 没有放进去的一处：在哪个文件，是哪几条批注要的。 */
interface Lost {
  file: string
  notes: string[]
  /** 是答复里的第几处；和放进去了的一处叠在一起时，那一处是第几处。 */
  edit: number
  rival?: number
}

/** 告诉读者有几处没有放进去、在哪几个文件；整条批注都没有改的另有说明。 */
function unplaced(lost: Pick<Lost, 'file' | 'notes'>[], missing: string[]): Reply[] {
  const by = new Map<string, string[]>()
  for (const { file, notes } of lost) {
    const id = notes.length ? notes.find((x) => !missing.includes(x)) : ''
    if (id !== undefined) by.set(id, [...(by.get(id) ?? []), file])
  }
  return [...by].map(([annotationId, all]) => {
    const files = series([...new Set(all)])
    return { annotationId, text: tr(`${many(all.length, 'edit')} not applied: ${files}`, `${all.length} 处修改未能应用：${files}`, `${all.length} 處修改未能套用：${files}`) }
  })
}

/** texts 是这一路要改的文件，paper 是整篇论文的。 */
export function resolve(
  reply: EditReply,
  texts: Record<string, string>,
  request: Annotation[],
  hints: (Hint | null)[],
  paper = texts
): { changes: Change[]; replies: Reply[]; problems: string[]; lost: Lost[]; missing: number[]; odd?: string } {
  const problems: string[] = []
  const lost: Lost[] = []
  /** 不是 UTF-8、写不进新字的文件。 */
  let odd: string | undefined
  const from = new Map<string, number>()
  const changes: Change[] = []
  const names = Object.keys(texts)
  const asks = (list: number[]) => list.map((n) => request[n - 1]?.id).filter(Boolean)
  const miss = (i: number, file: string, problem: string, rival?: number) => {
    lost.push({ file, notes: asks(reply.edits[i].annotations), edit: i, rival })
    problems.push(problem)
  }
  reply.edits.forEach((edit, i) => {
    const label = `edit ${i + 1} (${edit.original.slice(0, 60).replace(/\s+/g, ' ')}…)`
    const file = named(names, edit.file)
    if (!file) return miss(i, edit.file, `${label}: file "${edit.file}" does not exist. Files: ${names.join(', ')}`)
    const source = texts[file]
    const h = edit.annotations.map((n) => hints[n - 1]).find((x) => x?.file === file)
    const near = h ? source.split('\n').slice(0, h.line - 1).join('\n').length : undefined
    const hit = locate(source, edit.original, near) ?? locate(source, restoreEscapes(edit.original), near)
    if (!hit) return miss(i, file, `${label}: "original" must be copied verbatim from ${file} and occur exactly once.`)
    // 两头的空白不归这一处管
    const at = { offset: hit.offset + ahead(hit.text).length, original: hit.text.trim() }
    const by = /[^\0-\x7f]/.test(edit.candidates.join('')) ? foreign(paper, file) : undefined
    const candidates = clean(edit.candidates.map((s) => restoreEscapes(s, hit.text)).map((s) => (by ? fit(s) : s)), at, [], source)
    if (!candidates.length) return
    const stray = by && strays(candidates.join(''))
    if (stray) {
      odd = by
      return miss(i, file, `${label}: ${file} is not saved as UTF-8 and can't hold ${stray}. Write these with TeX commands, such as math or accents, in every candidate.`)
    }
    const id = uid()
    from.set(id, i)
    changes.push({ id, annotationIds: asks(edit.annotations), file, ...at, candidates, chosen: 0, seen: false, rolling: 0 })
  })
  const order = new Map(names.map((n, i) => [n, i]))
  changes.sort((a, b) => order.get(a.file)! - order.get(b.file)! || a.offset - b.offset)
  const kept: Change[] = []
  for (const c of changes) {
    const last = kept.at(-1)
    if (last && last.file === c.file && c.offset < last.offset + last.original.length) {
      // 一样的写了两遍，算一处
      if (c.offset === last.offset && c.original === last.original && c.candidates.join('\0') === last.candidates.join('\0')) last.annotationIds = [...new Set([...last.annotationIds, ...c.annotationIds])]
      else miss(from.get(c.id)!, c.file, `edits on "${last.original.slice(0, 50)}…" and "${c.original.slice(0, 50)}…" overlap; merge them into one.`, from.get(last.id))
      continue
    }
    kept.push(c)
  }
  // 针对全文的答复不属于哪条批注
  const replies = reply.replies
    .filter((r) => (request.length && r.annotation ? request[r.annotation - 1] : true) && r.text.trim())
    .map((r) => ({ annotationId: request[r.annotation - 1]?.id ?? '', text: r.text.trim() }))
  const answered = new Set([...kept.flatMap((c) => c.annotationIds), ...replies.map((r) => r.annotationId)])
  const missing = request.flatMap((a, i) => (answered.has(a.id) ? [] : [i]))
  return { changes: gather(closed(kept, texts), texts), replies, problems, lost, missing, odd }
}

/** 同一张表格里为同一件事改的几格合成一处，整张表格一起看、一起选；表里还有为别的事改的，只合到最后改的那一格。 */
export function gather(changes: Change[], texts: Record<string, string>): Change[] {
  const spans = new Map<string, [number, number][]>()
  const spanOf = (c: Change) => {
    if (!spans.has(c.file)) spans.set(c.file, tableSpans(texts[c.file]))
    return spans.get(c.file)!.find(([a, b]) => c.offset >= a && c.offset + c.original.length <= b)
  }
  const out: Change[] = []
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i]
    const at = spanOf(c)
    const list = [c]
    while (at && changes[i + 1] && spanOf(changes[i + 1]) === at && changes[i + 1].annotationIds.join() === c.annotationIds.join()) list.push(changes[++i])
    if (list.length === 1) {
      out.push(c)
      continue
    }
    const alone = changes.every((x) => list.includes(x) || x.file !== c.file || x.offset >= at![1] || x.offset + x.original.length <= at![0])
    const [from, to] = alone ? at! : [c.offset, list.at(-1)!.offset + list.at(-1)!.original.length]
    const original = texts[c.file].slice(from, to)
    const candidates = Array.from({ length: Math.max(...list.map((x) => x.candidates.length)) }, (_, k) =>
      applyEdits(original, list.map((x) => ({ file: x.file, offset: x.offset - from, original: x.original, text: x.candidates[k] ?? x.candidates[0] })))
    )
    out.push({ ...c, offset: from, original, candidates: [...new Set(candidates)] })
  }
  return out
}
