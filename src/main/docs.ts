import { EventEmitter } from 'node:events'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { beside, many, shown, tr } from '../shared/i18n'
import { type Annotation, type Change, type Doc, type Engine, type Group, KEPT_DAYS, type NewAnnotation, type Progress, type Rect, type Reply, type Settings, type Span, type Trashed, type Version } from '../shared/types'
import { common, compareSources, lineage, squash, tips } from '../shared/merge'
import { textRects } from '../shared/sticky'
import { folded, keyOf, lineOf, rounds } from '../shared/tree'
import { askedOf, groupAsks, inOrder, nextLetter, openGroups, within } from '../shared/notes'
import { partial } from '../shared/partial'
import { applyEdits, locate, restoreEscapes } from '../shared/text'
import { Captions } from './captions'
import { type Codex, Stopped, type Stream, message } from './codex'
import { EDIT_SCHEMA, type EditReply, type Hint, INSTRUCTIONS, MERGE_INSTRUCTIONS, MERGE_SCHEMA, type MergeReply, PLAN_INSTRUCTIONS, PLAN_SCHEMA, ROLL_SCHEMA, WHOLE, drafted, editPrompt, letter, mergePrompt, partPrompt, pickSources, planPrompt, rollPrompt, settled, shares, weigh, wish } from './prompt'
import { log } from './log'
import { Press, type Sheet } from './press'
import { references } from './skills'
import { CACHE } from './home'
import { type Places, Store, sha256, uid } from './store'
import { type BuildResult, type BuildOptions, type SyncSource, climb, collect, compile, findMain, guessEngine, listMains, pdfProducer, pdfToSource, patience, sourceToPdf, syncAt } from './tex'

interface Entry {
  doc: Doc
  store: Store
  aborts: Map<string, AbortController>
  builds: Map<string, number>
  /** 这次打开后已重试过编译的版本。 */
  retried: Set<string>
  /** 正在后台排的方案。 */
  previews: Map<string, Promise<void>>
  /** 原稿的编译，论文由哪些文件组成要等它。 */
  base: Promise<void>
  /** 正在边写边排的版本。 */
  presses: Map<string, Press>
  /** 先排出来的 PDF，以及排它时的源文件。 */
  proofs: Map<string, { version: string; at: string; synctex: string | null; texts: Record<string, string>; files: Map<string, string>; key: string; up: number }>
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
const bare = (e: string) => e.replace(/^[^:]+:\d+: /, '')

export class Docs extends EventEmitter {
  private entries = new Map<string, Entry>()
  private progress = new Map<string, Progress>()
  private timer: NodeJS.Timeout | null = null
  private codex: Codex
  private userData: string
  private settings: () => Settings

  constructor(codex: Codex, userData: string, settings: () => Settings) {
    super()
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
    void e.store.save(e.doc)
    this.emit('doc', e.doc)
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
    const { store, homes } = this.settings()
    return { userData: this.userData, store, homes }
  }

  home(id: string): string {
    return this.entry(id).store.dir
  }

  /** 打开着的文档都搬到 places 指定的地方，每搬好一个项目就告知它的新位置。 */
  async relocate(places: Places, moved: (root: string, dir: string) => void): Promise<void> {
    const roots = new Map<string, Store[]>()
    for (const { doc, store } of this.entries.values()) roots.set(doc.root, [...(roots.get(doc.root) ?? []), store])
    for (const [root, stores] of roots) moved(root, await Store.relocate(stores, root, places))
  }

  /** 正在修改、编译或再抽。 */
  get busy() {
    return [...this.entries.values()].some((e) => e.doc.versions.some((v) => v.status === 'writing' || v.status === 'compiling' || v.building || v.changes.some((c) => c.rolling)))
  }

  async flush() {
    await Promise.all([...this.entries.values()].map((e) => e.store.flush()))
  }

  /** 忘掉一个文件夹里打开过的论文，连同它们的版本。 */
  async forget(root: string): Promise<void> {
    for (const [id, e] of this.entries) {
      if (e.doc.root !== root) continue
      await e.store.flush()
      this.entries.delete(id)
    }
    const dir = Store.find(root, this.places)
    if (dir) await rm(dir, { recursive: true, force: true })
  }

  // 打开与同步

  private opening = new Map<string, Promise<Doc>>()

  /** 还在打开时又点了一次，等的是同一次。 */
  open(root: string, pdfPath: string): Promise<Doc> {
    const key = join(root, pdfPath)
    let p = this.opening.get(key)
    if (!p) this.opening.set(key, (p = this.load(root, pdfPath).finally(() => this.opening.delete(key))))
    return p
  }

  private async load(root: string, pdfPath: string): Promise<Doc> {
    for (const e of this.entries.values()) if (e.doc.root === root && e.doc.pdfPath === pdfPath) return this.reopen(e)
    const store = await Store.open(root, this.places)
    log('app', 'versions', store.dir)
    let doc = await store.load(pdfPath)
    if (doc) {
      doc.root = root
      if (this.entries.has(doc.id)) doc.id = uid() + uid()
      doc.versions.forEach(halted)
      await this.mend(store, doc)
    } else doc = await this.create(store, root, pdfPath)
    const e: Entry = { doc, store, aborts: new Map(), builds: new Map(), retried: new Set(), previews: new Map(), base: Promise.resolve(), presses: new Map(), proofs: new Map(), history: new Map() }
    this.entries.set(doc.id, e)
    await this.sweep(doc.id)
    return this.reopen(e)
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
    const all = new Set(made.flatMap((v) => [v.pdf, ...Object.values(v.builds).map((b) => b.pdf)]))
    const broken = new Set<string | null>()
    await Promise.all([...all].map(async (sha) => sha && !(await store.intact(sha)) && broken.add(sha)))
    if (!broken.size) return
    for (const v of made) {
      v.builds = Object.fromEntries(Object.entries(v.builds).filter(([, b]) => !broken.has(b.pdf)))
      if (broken.has(v.pdf)) Object.assign(v, { pdf: null, synctex: null })
    }
  }

  private async reopen(e: Entry): Promise<Doc> {
    await this.expire(e)
    await this.pullFolder(e)
    e.base = this.baseline(e)
    this.recompile(e)
    await e.store.save(e.doc)
    return e.doc
  }

  /** 之前没有编译成功的版本，看到它时再试一次。 */
  private recompile(e: Entry) {
    const v = e.doc.versions.find((x) => x.id === e.doc.current)
    if (!e.doc.main || !v?.parentId || v.origin !== 'edit' || v.status !== 'ready' || v.pdf || v.building || !v.changes.length || e.retried.has(v.id) || v.late) return
    e.retried.add(v.id)
    void this.rebuild(e, v)
  }

  /** 源文件可能刚被改动，逐个核对已打开的文档。asked 是在 Chat 里提的要求。 */
  async pull(asked = ''): Promise<void> {
    for (const e of this.entries.values()) {
      if (e.doc.versions.some((v) => v.status === 'writing' || v.status === 'compiling')) continue
      const count = e.doc.versions.length
      const synced = e.doc.synced
      await this.pullFolder(e, asked)
      if (e.doc.versions.length === count && e.doc.synced === synced) continue
      this.commit(e)
      e.base = this.baseline(e)
    }
  }

  private blank(patch: Partial<Version>): Version {
    return {
      id: uid(),
      parentId: null,
      name: '',
      createdAt: Date.now(),
      origin: 'edit',
      status: 'ready',
      sources: {},
      pdf: null,
      synctex: null,
      building: false,
      knownErrors: [],
      builds: {},
      annotations: [],
      request: [],
      overall: '',
      changes: [],
      replies: [],
      ...patch
    }
  }

  private async create(store: Store, root: string, pdfPath: string): Promise<Doc> {
    const pdf = await readFile(join(root, pdfPath))
    const main = await findMain(root, pdfPath)
    const files = main ? await collect(root, main) : {}
    const first = this.blank({ name: tr('Original', '原稿', '原稿'), origin: 'import', pdf: await store.put(pdf), sources: await store.putAll(files) })
    return {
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

  /** 文件夹里的源文件在别处被改过时，收为一个新版本。 */
  private async pullFolder(e: Entry, asked = ''): Promise<void> {
    const { doc, store } = e
    if (!doc.main) return
    const files = await collect(doc.root, doc.main, doc.inputs)
    if (!(doc.main in files)) return
    const synced = doc.versions.find((v) => v.id === doc.synced)
    // 以前收进来、论文没有用到的文件，没有删掉就照样带着
    for (const p of Object.keys(synced?.sources ?? {}))
      if (!(p in files)) {
        const text = await readFile(join(doc.root, p), 'utf8').catch(() => null)
        if (text !== null) files[p] = text
      }
    const now = Object.fromEntries(Object.entries(files).map(([p, t]) => [p, sha256(t)]))
    const same = (v: Version) => Object.keys({ ...now, ...v.sources }).every((p) => v.sources[p] === now[p] || !part(doc, p))
    if (synced && same(synced)) return
    const known = [...doc.versions].reverse().find(same)
    if (known) {
      doc.synced = known.id
      return
    }
    const pdf = await readFile(join(doc.root, doc.pdfPath)).catch(() => null)
    const fresh = pdf && !doc.versions.some((v) => v.pdf === sha256(pdf)) ? await store.put(pdf) : null
    const parent = synced ?? doc.versions[0]
    const v = this.blank({
      name: this.nextName(doc),
      origin: 'import',
      parentId: parent.id,
      starts: doc.wrote === parent.id || undefined,
      sources: await store.putAll(files),
      pdf: fresh,
      overall: asked,
      changes: this.edited(await store.texts(parent), files)
    })
    doc.versions.push(v)
    doc.synced = v.id
    doc.current = v.id
  }

  /** 在别处改成 after 的各处；改动太多或无法逐处还原时为空。 */
  private edited(before: Record<string, string>, after: Record<string, string>): Change[] {
    const out: Change[] = []
    for (const [file, text] of Object.entries(before)) {
      const now = after[file]
      if (now === undefined || now === text) continue
      for (const s of compareSources(text, [text, now], /\.(tex|ltx|txt)$/i.test(file)))
        out.push({ id: uid(), annotationIds: [], file, offset: s.offset, original: s.original, candidates: [s.texts[0]], chosen: 0, seen: false, rolling: 0 })
    }
    if (out.length > 400) return []
    const texts = this.applied(before, out)
    return Object.keys(before).every((p) => !(p in after) || squash(texts[p]) === squash(after[p])) ? out : []
  }

  private nextName(doc: Doc) {
    let n = doc.versions.length + 1
    while (all(doc).some((v) => v.name === `Version ${n}` || v.name === `版本 ${n}`)) n++
    return tr(`Version ${n}`, `版本 ${n}`, `版本 ${n}`)
  }

  /** 为导入的 PDF 补上 SyncTeX，顺带预热编译缓存。 */
  private async baseline(e: Entry): Promise<void> {
    const { doc, store } = e
    const v = doc.versions.find((x) => x.id === doc.current && x.origin === 'import') ?? doc.versions[0]
    if (!doc.main || (v.synctex && doc.inputs) || v.building) return
    const needPdf = !v.pdf
    if (needPdf) {
      v.building = true
      this.commit(e)
    }
    const r = await this.typeset(e, await store.texts(v))
    if (r.synctex && !v.synctex) v.synctex = await store.put(r.synctex)
    await this.learn(e, r)
    if (needPdf) {
      v.building = false
      if (r.pdf) v.pdf = await store.put(r.pdf)
      else v.buildError = r.errors[0] ?? tr('Couldn’t compile', '编译失败', '編譯失敗')
    }
    v.knownErrors = r.errors.map(bare)
    if (v.changes.length && v.pdf) v.builds[key(v)] = { pdf: v.pdf, synctex: v.synctex }
    this.commit(e)
  }

  /** 编译全文，并记下用了多久。 */
  private async typeset({ doc }: Entry, texts: Record<string, string>, options: BuildOptions = {}): Promise<BuildResult> {
    const r = await compile(doc.id, doc.root, doc.main!, doc.engine, texts, { limit: patience(doc.pace), ...options })
    if (r.pdf) doc.pace = r.took
    return r
  }

  /** 记下论文由哪些文件组成。新认识的文件各个版本都没有改过，按文件夹里现在的内容补上。 */
  private async learn({ doc, store }: Entry, r: BuildResult): Promise<void> {
    if (!r.pdf && !doc.inputs) return
    const more = r.inputs.filter((p) => !doc.inputs?.includes(p))
    doc.inputs = [...(doc.inputs ?? []), ...more]
    for (const p of more) {
      const lack = () => all(doc).filter((v) => !(p in v.sources) && Object.keys(v.sources).length)
      const text = lack().length ? await readFile(join(doc.root, p), 'utf8').catch(() => null) : null
      if (text === null) continue
      const sha = await store.put(text)
      for (const v of lack()) v.sources[p] = sha
    }
  }

  /** 交给 Codex 的源文件，不含文件夹里论文没有用到的。 */
  private used({ doc }: Entry, texts: Record<string, string>): Record<string, string> {
    return Object.fromEntries(Object.entries(texts).filter(([p]) => part(doc, p)))
  }

  async setPlainText(id: string, text: string) {
    const e = this.entry(id)
    const root = e.doc.versions[0]
    if (e.doc.main || Object.keys(root.sources).length || !text.trim()) return
    root.sources = { [PLAIN]: await e.store.put(text) }
    this.commit(e)
  }

  async listTex(id: string) {
    return listMains(this.entry(id).doc.root)
  }

  async setMain(id: string, main: string) {
    const e = this.entry(id)
    const { doc, store } = e
    if (doc.main === main) return
    const files = await collect(doc.root, main)
    if (!(main in files)) return
    doc.main = main
    doc.inputs = undefined
    const pdf = await readFile(join(doc.root, doc.pdfPath)).catch(() => Buffer.alloc(0))
    doc.engine = guessEngine(files[main], pdfProducer(pdf))
    if (doc.versions.length === 1) {
      doc.versions[0].sources = await store.putAll(files)
      doc.versions[0].synctex = null
    } else await this.pullFolder(e)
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

  async captions(id: string, versionId: string, spans: Span[]): Promise<(string | null)[]> {
    const e = this.entry(id)
    const v = this.version(e, versionId)
    if (!e.doc.main) return spans.map(() => null)
    // 同一个版本接连问好几次，读一遍源码就够
    const key = `${e.doc.main} ${Object.values(v.sources).join()}`
    if (this.titles?.key !== key) this.titles = { key, captions: new Captions(e.doc.main, await e.store.texts(v)) }
    const { captions } = this.titles
    return spans.map((s) => captions.of(s))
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

  async addAnnotation(id: string, versionId: string, a: NewAnnotation, groups?: string[]): Promise<string> {
    const e = this.entry(id)
    const { imageData, ...rest } = a
    const image = imageData ? await e.store.put(Buffer.from(imageData)) : undefined
    const annotation: Annotation = { ...rest, id: uid(), createdAt: Date.now(), submitted: false, image }
    this.revise(e, versionId, (v) => ({ annotations: [...v.annotations, annotation], groups: groups ? joined(v.groups, annotation.id, groups) : v.groups }))
    return annotation.id
  }

  async updateAnnotation(id: string, versionId: string, annotationId: string, { imageData, ...rest }: Partial<Annotation> & Pick<NewAnnotation, 'imageData'>, groups?: string[]) {
    const e = this.entry(id)
    // 便签挪了地方，附的图也跟着换
    const patch = rest.rects ? { ...rest, image: imageData ? await e.store.put(Buffer.from(imageData)) : undefined } : rest
    this.revise(e, versionId, (v) => ({
      annotations: v.annotations.map((a) => (a.id === annotationId ? { ...a, ...patch } : a)),
      groups: groups ? joined(v.groups, annotationId, groups) : v.groups
    }))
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

  saveGroup(id: string, versionId: string, { id: groupId, name, notes, comment }: Omit<Group, 'id' | 'letter'> & { id: string | null }) {
    this.revise(this.entry(id), versionId, (v) => {
      const groups = v.groups ?? []
      const old = groups.find((g) => g.id === groupId)
      const group: Group = {
        id: old?.id ?? uid(),
        letter: old?.letter ?? nextLetter(openGroups(v)),
        name: name.trim(),
        comment: comment.trim(),
        notes: notes.filter((n) => v.annotations.some((a) => a.id === n && !a.submitted))
      }
      return { groups: old ? groups.map((g) => (g === old ? group : g)) : [...groups, group] }
    })
  }

  removeGroup(id: string, versionId: string, groupId: string) {
    this.revise(this.entry(id), versionId, (v) => ({ groups: v.groups?.filter((g) => g.id !== groupId) }))
  }

  // 版本

  select(id: string, versionId: string) {
    const e = this.entry(id)
    this.version(e, versionId)
    e.doc.current = versionId
    this.commit(e)
    this.recompile(e)
  }

  rename(id: string, versionId: string, name: string) {
    const e = this.entry(id)
    const clean = name.trim()
    if (clean) this.version(e, versionId).name = clean
    this.commit(e)
  }

  // 版本归成组，只影响列表怎么显示；一组以谁称呼见 keyOf

  fold(id: string, versionIds: string[]) {
    const e = this.entry(id)
    const line = lineOf(e.doc.versions, versionIds)
    if (!line) return
    const to = folded(e.doc.versions, line)
    for (const v of e.doc.versions) if (to.has(v.id)) v.starts = to.get(v.id)
    this.commit(e)
  }

  /** 从这一版另起一组，或并入上一组；合并的结果则是不收、或收起合并前的各版。 */
  split(id: string, versionId: string, starts: boolean) {
    const e = this.entry(id)
    this.version(e, versionId).starts = starts
    this.commit(e)
  }

  ungroup(id: string, key: string) {
    const e = this.entry(id)
    const round = rounds(e.doc.versions).find((r) => keyOf(r) === key) ?? []
    for (const v of round.at(-1)?.merged?.length ? round.slice(-1) : round.slice(1)) v.starts = true
    this.commit(e)
  }

  nameRound(id: string, key: string, name: string) {
    const e = this.entry(id)
    this.version(e, key).round = name.trim() || undefined
    this.commit(e)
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

  /** 连同其后的版本一起移到最近删除。 */
  remove(id: string, versionId: string) {
    const e = this.entry(id)
    const { doc } = e
    const v = this.version(e, versionId)
    if (!v.parentId) return
    const gone = [v, ...this.descendants(id, versionId)]
    const ids = new Set(gone.map((x) => x.id))
    const links = Object.fromEntries(all(doc).filter((x) => !ids.has(x.id) && x.merged?.some((m) => ids.has(m))).map((x) => [x.id, x.merged!]))
    const kept = structuredClone(gone)
    kept.forEach(halted)
    const trashed: Trashed = { versions: kept, at: Date.now(), links, synced: ids.has(doc.synced) ? doc.synced : undefined }
    this.drop(e, gone)
    doc.trash = [trashed, ...(doc.trash ?? [])]
    this.commit(e)
  }

  private drop(e: Entry, gone: Version[]) {
    const { doc } = e
    const ids = new Set(gone.map((x) => x.id))
    for (const id of ids) (e.aborts.get(id)?.abort(), e.history.delete(id))
    doc.versions = doc.versions.filter((x) => !ids.has(x.id))
    for (const x of all(doc)) if (x.merged) x.merged = x.merged.filter((m) => !ids.has(m))
    const parent = doc.versions.find((x) => x.id === gone[0].parentId)!
    const used = new Set(doc.versions.flatMap((x) => x.request.map((a) => a.id)))
    for (const a of parent.annotations) if (!used.has(a.id)) a.submitted = false
    this.remember(e, parent)
    if (ids.has(doc.current)) doc.current = parent.id
    if (ids.has(doc.synced)) doc.synced = parent.id
  }

  /** 从最近删除里放回来，并转到它。 */
  restore(id: string, versionId: string) {
    const e = this.entry(id)
    const { doc } = e
    const back = (of: string) => {
      const t = doc.trash?.find((x) => x.versions.some((v) => v.id === of))
      if (!t) return
      const [first] = t.versions
      // 上级也删掉了的，先放回上级
      if (!doc.versions.some((v) => v.id === first.parentId)) back(first.parentId!)
      const parent = doc.versions.find((v) => v.id === first.parentId)
      if (!parent) return
      doc.trash = doc.trash!.filter((x) => x !== t)
      doc.versions = [...doc.versions, ...t.versions].sort((a, b) => a.createdAt - b.createdAt)
      for (const x of all(doc)) {
        const was = t.links[x.id]
        if (was) x.merged = [...new Set([...was.filter((m) => doc.versions.some((v) => v.id === m)), ...(x.merged ?? [])])]
      }
      // 删除时回到待提交的批注，没有再改过的算作已提交
      for (const a of parent.annotations) if (first.request.some((r) => r.id === a.id && r.comment === a.comment)) a.submitted = true
      this.remember(e, parent)
      if (t.synced && doc.synced === parent.id) doc.synced = t.synced
    }
    back(versionId)
    if (!doc.versions.some((v) => v.id === versionId)) return
    this.select(id, versionId)
  }

  emptyTrash(id: string) {
    const e = this.entry(id)
    return this.purge(e, e.doc.trash)
  }

  /** 打开着的论文里，满期的都清掉。 */
  async expireAll() {
    for (const e of this.entries.values()) await this.expire(e)
  }

  private async expire(e: Entry) {
    const old = Date.now() - KEPT_DAYS * 86400000
    // 没有清成也不影响打开
    await this.purge(e, e.doc.trash?.filter((t) => t.at <= old)).catch((err) => log('app', 'expire', undefined, { error: message(err) }))
  }

  /** 从最近删除里去掉这几次的，并删掉只有它们用到的内容。 */
  private async purge(e: Entry, gone: Trashed[] | undefined) {
    const { doc, store } = e
    if (!gone?.length) return
    const left = doc.trash!.filter((t) => !gone.includes(t))
    doc.trash = left.length ? left : undefined
    this.commit(e)
    const live = [...this.entries.values()].filter((x) => x.store.dir === store.dir).map((x) => JSON.stringify([x.doc, ...x.history.values()]))
    for (const t of gone) await store.discard(JSON.stringify(t.versions), t.at, live)
  }

  // 修改

  async submit(id: string, versionId: string, overall: string) {
    const e = this.entry(id)
    const base = this.version(e, versionId)
    const batch = base.annotations.filter((a) => !a.submitted)
    // 没有批注时，整体要求针对全文
    if (!batch.length && !overall.trim()) return
    for (const a of batch) a.submitted = true
    this.remember(e, base)
    const v = this.blank({
      parentId: base.id,
      starts: e.doc.wrote === base.id || undefined,
      name: this.nextName(e.doc),
      status: 'writing',
      request: structuredClone(inOrder(batch)),
      asked: within(base.groups, batch),
      // 还空着的组带到新版本接着用
      groups: structuredClone(base.groups?.filter((g) => !g.notes.length)),
      overall: overall.trim()
    })
    e.doc.versions.push(v)
    e.doc.current = v.id
    this.commit(e)
    void this.write(e, v)
  }

  async retry(id: string, versionId: string) {
    const e = this.entry(id)
    const v = this.version(e, versionId)
    if (v.status !== 'failed') return
    if (!v.merged) void this.write(e, v)
    else void this.fuse(e, v, await this.differences(e, [v.parentId!, ...v.merged], true), v.overall)
  }

  stop(id: string, versionId: string) {
    const e = this.entry(id)
    const v = this.version(e, versionId)
    e.aborts.get(versionId)?.abort()
    if (v.status !== 'writing' || !v.changes.some((c) => c.conflict)) {
      if (v.parentId) this.drop(e, [v, ...this.descendants(id, versionId)])
      return this.commit(e)
    }
    v.status = 'conflict'
    this.commit(e)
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
    // 写好以后又换了方案的，位置在换之前的那份 PDF 里；那份已经不在了，就看现在这份
    const own = Object.values(base.builds).find((b) => a.pdf && b.pdf === a.pdf && b.synctex) ?? base
    if (!own.pdf || !own.synctex || !at) return null
    try {
      return await pdfToSource(await this.sync(e, { ...base, pdf: own.pdf, synctex: own.synctex }), at, a.pageSize)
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
      if (signal.aborted) throw new Stopped()
      const texts = this.used(e, await store.texts(base))
      if (!Object.keys(texts).length) throw new Error(tr('There’s no text to edit', '没有可修改的正文', '沒有可修改的內文'))
      const hints = await Promise.all(v.request.map((a) => this.hint(e, base, a)))
      const images: string[] = []
      for (const a of v.request)
        if (a.image) {
          const file = join(CACHE, 'images', `${a.image.slice(0, 24)}.png`)
          await mkdir(dirname(file), { recursive: true })
          await writeFile(file, await store.get(a.image))
          images.push(file)
        }
      const bib = Object.entries(texts)
        .filter(([p]) => p.endsWith('.bib'))
        .flatMap(([, t]) => [...t.matchAll(/@\w+\s*\{\s*([^,\s]+)\s*,/g)].map((m) => m[1]))
        .slice(0, 800)
      const given = pickSources(texts, doc.main, hints)
      const refs = await references(this.codex, doc.root, [...askedOf(v, v.request.map((a) => a.id)), v.overall], given, images.length)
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
        const thread = await this.codex.thread(model, INSTRUCTIONS)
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
          const changes = settledIn(now, part, v.request, hints)
          if (changes.length) publish(k, changes)
        })
        let result = resolve(reply, part, v.request, hints)
        const wrong = () => [...result.problems, ...result.missing.map((i) => `annotation ${i + 1} has neither an edit nor a reply.`)]
        for (let n = 0; wrong().length && n < MAX_REPAIRS; n++) {
          const list = `Some edits could not be applied:\n${wrong().map((p) => `- ${p}`).join('\n')}\n\n`
          if (!v.request.length) {
            // 针对全文时可能有几百处，只重写有问题的
            const { edits } = await ask(`${list}Return the JSON with these edits only, corrected. The others are kept.`)
            reply = { edits: [...reply.edits.filter((_, i) => !result.bad.has(i)), ...edits], replies: [] }
            result = resolve(reply, part, v.request, hints)
            continue
          }
          const next = resolve(await ask(`${list}Return the complete corrected JSON, including the edits that were fine.`), part, v.request, hints)
          // 改正时漏掉了原本可用的修改，就保留上一次的
          if (next.missing.length > result.missing.length) break
          result = next
        }
        return {
          k,
          files: Object.keys(part),
          get result() {
            return result
          },
          fix: async (errors: string) => {
            const whole = !!v.request.length
            const next = await ask(`With the first candidate of every edit applied, LaTeX reports:\n${errors}\n\nReturn ${whole ? 'the complete corrected JSON' : 'the JSON with only the edits that have to change, each with the same "original" as before. The others are kept'}.`)
            const same = (a: EditReply['edits'][number], b: typeof a) => a.file === b.file && squash(a.original) === squash(b.original)
            if (!whole) next.edits.unshift(...reply.edits.filter((x) => !next.edits.some((y) => same(x, y))))
            const fixed = resolve(next, part, v.request, hints)
            if (!fixed.changes.length || fixed.problems.length > (whole ? 0 : result.problems.length)) return false
            reply = next
            result = fixed
            return true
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
      let left: string | undefined
      if (v.request.length || weigh(Object.values(given).join('')) < WHOLE) {
        crew.push(await edit(0, texts, editPrompt(given, v.request, hints, v.overall, bib, base.changes, refs.text, v.asked), this.watch(v, (r) => drafted(r, v.request)), [...images, ...refs.images]))
        await proofread(crew[0])
      } else {
        // 一次写不完：先通读全文定下统一的写法，再分成几份同时改
        const thread = await this.codex.thread(model, PLAN_INSTRUCTIONS)
        const plan = await this.codex.ask<{ decisions: string; files: string[] }>(
          thread, { text: planPrompt(given, v.overall, refs.text), images: refs.images }, PLAN_SCHEMA, power, signal,
          (s) => this.report(v, { step: 'thinking', thought: s.thought.replace(/\*\*/g, '').trim() })
        )
        const parts = shares(Object.fromEntries(Object.entries(given).filter(([p]) => plan.files.some((f) => f.replace(/^\.\//, '') === p))))
        const eyes = this.watchers(v, parts.length)
        const queue = parts.map((_, k) => k)
        const done: typeof crew = []
        let failure: unknown
        const lost: string[] = []
        const hand = async () => {
          for (let k = queue.shift(); k !== undefined; k = queue.shift()) {
            const part = parts[k]
            const once = () => edit(k, part, partPrompt(part, v.overall, plan.decisions, refs.text), eyes[k!].watch, refs.images)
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
        const changes = crew.flatMap((x) => x.result.changes)
        const replies = crew.flatMap((x) => x.result.replies)
        const missing = crew.flatMap((x) => x.result.missing)
        this.advance(e, v, changes, false)
        v.replies = changes.length ? [...replies, ...missing.map((i) => ({ annotationId: v.request[i].id, text: tr('Not changed', '未修改', '未修改') }))] : replies
        v.builds = {}
        press?.update(v.changes)
      }
      adopt()
      if (!v.changes.length) {
        if (!v.replies.length) throw new Error(left ?? tr('Codex returned no usable edits', '没有得到可用的修改', '沒有得到可用的修改'))
        Object.assign(v, { sources: base.sources, pdf: base.pdf, synctex: base.synctex, status: 'ready' })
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
      v.status = 'failed'
      v.error = message(err)
      v.changes = []
      v.proofs = undefined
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
      return was && was.original === c.original && was.candidates.join('\0') === c.candidates.join('\0') ? was : c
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
    e.proofs.set(pdf, { version: v.id, at, synctex: sheet.synctex ? `${at}.synctex` : null, texts: sheet.texts, files: new Map(sheet.with.map((c) => [c.id, c.file])), key: sheet.key, up: sheet.up })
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
      const fresh = r.errors.filter((x) => !known!.includes(bare(x)))
      if (fresh.length && revise && repairs < MAX_REPAIRS && (await revise(fresh.slice(0, 8).join('\n')))) continue
      v.sources = await store.putAll(next)
      await this.learn(e, r)
      v.pdf = r.pdf ? await store.put(r.pdf) : null
      v.synctex = r.synctex ? await store.put(r.synctex) : null
      v.knownErrors = known ?? []
      v.buildError = r.pdf ? left : (fresh[0] ?? r.errors[0] ?? tr('Couldn’t compile', '编译失败', '編譯失敗'))
      v.late = r.late || undefined
      v.builds[key(v)] = { pdf: v.pdf, synctex: v.synctex }
      break
    }
    v.status = 'ready'
    this.clear(e, v)
    this.finish(e, v)
  }

  // 比较与合并

  async compare(id: string, ids: string[]): Promise<Change[]> {
    return this.differences(this.entry(id), ids, false)
  }

  /** 以共同来源对齐，列出其余版本与第一个版本逐处的差异；合并时每一处都等待决定。 */
  private async differences(e: Entry, ids: string[], merging: boolean): Promise<Change[]> {
    const { versions } = e.doc
    const list = ids.map((id) => this.version(e, id))
    if (list.length < 2 || list.some((v) => v.status !== 'ready')) throw new Error(tr('The selected versions aren’t finished yet', '所选版本还没有完成', '所選版本還沒有完成'))
    const source = common(versions, ids)
    const shared = lineage(versions, source)
    const [root, first, ...rest] = await Promise.all([this.version(e, source), ...list].map((v) => e.store.texts(v)))
    const out: Change[] = []
    for (const [file, text] of Object.entries(first)) {
      const base = root[file] ?? text
      for (const s of compareSources(base, [text, ...rest.map((t) => t[file] ?? base)], /\.(tex|ltx|txt)$/i.test(file))) {
        const options: { text: string; from: string[] }[] = []
        s.texts.forEach((t, i) => {
          const same = options.find((o) => squash(o.text) === squash(t))
          if (same) same.from.push(ids[i + 1])
          else if (squash(t) !== squash(s.original)) options.push({ text: t, from: [ids[i + 1]] })
        })
        const texts = new Map(ids.map((id, i): [string, string] => [id, i ? s.texts[i - 1] : s.original]))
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
          note: this.reason(versions, texts, shared, file, s.base) || undefined,
          ...(merging ? { conflict: { base: s.base } } : { by: ids.filter((id) => squash(texts.get(id)!) !== squash(s.base)) })
        })
      }
    }
    return out
  }

  /** 这处差异当初是因为哪些批注改的。 */
  private reason(versions: Version[], texts: Map<string, string>, shared: Set<string>, file: string, base: string): string {
    const out = new Set<string>()
    for (const [id, text] of texts) {
      const here = squash(text)
      for (const v of versions) {
        if (shared.has(v.id) || !lineage(versions, id).has(v.id)) continue
        for (const c of v.changes) {
          if (c.file !== file || c.chosen < 0) continue
          const [was, now] = [squash(c.original), squash(c.candidates[c.chosen])]
          const mine = now ? !!here && (here.includes(now) || now.includes(here)) && here !== squash(base) : squash(base).includes(was) && !here.includes(was)
          if (!mine) continue
          const comments = askedOf(v, c.annotationIds)
          for (const s of comments.length ? comments : [c.note]) if (s) out.add(s)
        }
      }
    }
    return beside([...out])
  }

  /** 合并到第一个版本之上，由 Codex 逐处决定。 */
  async merge(id: string, ids: string[], request: string): Promise<void> {
    const e = this.entry(id)
    const note = request.trim()
    const heads = tips(e.doc.versions, ids)
    // 没有要求时，已经包含在其他所选版本里的不必再合并
    const all = note ? [...heads, ...ids.filter((x) => !heads.includes(x))] : heads
    const list = all.length > 1 ? await this.differences(e, all, true) : []
    if (!note && !list.length) throw new Error(tr('The selected versions are identical', '所选版本内容相同', '所選版本內容相同'))
    const v = this.blank({ parentId: all[0], merged: all.slice(1), name: this.nextName(e.doc), overall: note, status: 'writing' })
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
    const list = v.changes.map((c) => (c.conflict?.pick === undefined ? c : { ...c, chosen: c.conflict.pick, conflict: undefined }))
    if (!note && list.some((c) => c.conflict)) return this.commit(e)
    if (note) v.overall = [v.overall, note].filter(Boolean).join('\n')
    void this.fuse(e, v, list, note, new Set(Object.keys(picks)))
  }

  /** 上级的源码，加上只有被合并的版本才有的文件。 */
  private async origin(e: Entry, v: Version): Promise<Record<string, string>> {
    const out = await e.store.texts(this.version(e, v.parentId!))
    for (const id of v.merged ?? [])
      for (const [file, sha] of Object.entries(e.doc.versions.find((x) => x.id === id)?.sources ?? {})) out[file] ??= await e.store.text(sha)
    // 在别处改动时新添的文件
    for (const [file, sha] of Object.entries(v.sources)) out[file] ??= await e.store.text(sha)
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
      const versions = [base.id, ...v.merged!].map((id) => ({ id, name: shown(doc.versions.find((x) => x.id === id)?.name ?? '') }))
      const { model, effort } = this.settings()
      this.report(v, { step: 'sending' })
      const thread = await this.codex.thread(model, MERGE_INSTRUCTIONS)
      const ask = async (text: string) =>
        arrange(await this.codex.ask<MergeReply>(thread, { text }, MERGE_SCHEMA, this.effort(model, effort), signal, this.watch(v, settled)), texts, list, versions.map((x) => x.id), picked)
      const hints = list.map((c): Hint => ({ file: c.file, line: 1 }))
      let got = await ask(mergePrompt(pickSources(this.used(e, texts), doc.main, hints), versions, list, picked, note))
      for (let n = 0; got.problems.length && n < MAX_REPAIRS; n++)
        got = await ask(`Some of this could not be applied:\n${got.problems.map((p) => `- ${p}`).join('\n')}\n\nReturn the complete corrected JSON, including the parts that were fine.`)
      v.changes = got.changes
      v.builds = {}
      if (v.changes.some((c) => c.conflict)) {
        v.status = 'conflict'
        this.commit(e)
        this.emit('conflict', doc, v)
      } else if (!v.changes.length) {
        Object.assign(v, { sources: base.sources, pdf: base.pdf, synctex: base.synctex, status: 'ready' })
        this.finish(e, v)
      } else if (!doc.main) {
        v.sources = await store.putAll(this.applied(texts, v.changes))
        v.status = 'ready'
        this.finish(e, v)
      } else
        await this.build(e, v, texts, signal, async (errors) => {
          const next = await ask(`With your answer applied, LaTeX reports:\n${errors}\n\nReturn the complete corrected JSON.`)
          if (next.problems.length || next.changes.some((c) => c.conflict)) return false
          v.changes = next.changes
          return true
        })
    } catch (err) {
      if (signal.aborted || err instanceof Stopped) return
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

  private effort(model: string | null, effort: string): string | null {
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
    for (const file of new Set(changes.map((c) => c.file)))
      out[file] = applyEdits(
        texts[file],
        changes
          .filter((c) => c.file === file && c.chosen >= 0)
          .map((c) => ({ file, offset: c.offset, original: c.original, text: c.candidates[c.chosen] }))
      )
    return out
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
    let v = this.version(e, versionId)
    const at = v.changes.findIndex((c) => c.id === changeId)
    const c = v.changes[at]
    if (!c || v.status === 'writing' || v.status === 'compiling' || c.chosen === index || index < -1 || index >= c.candidates.length) return
    if (v.id === e.doc.synced || e.doc.versions.some((x) => x.parentId === v.id || x.merged?.includes(v.id))) {
      // 已有下级版本，或与文件夹里的源文件一致时另起分支，原来的保持不变
      const copy = structuredClone(v)
      copy.id = uid()
      copy.name = this.nextName(e.doc)
      copy.createdAt = Date.now()
      copy.origin = 'edit'
      copy.annotations = []
      copy.groups = copy.starts = copy.round = undefined
      this.remember(e, copy)
      e.doc.versions.push(copy)
      e.doc.current = copy.id
      v = copy
    }
    v.changes[at].chosen = index
    v.changes[at].seen = true
    await this.rebuild(e, v)
  }

  private async rebuild(e: Entry, v: Version) {
    const { doc, store } = e
    const ticket = (e.builds.get(v.id) ?? 0) + 1
    e.builds.set(v.id, ticket)
    const texts = this.applied(await this.origin(e, v), v.changes)
    v.sources = await store.putAll(texts)
    const k = key(v)
    // 正在后台排的就是这个，等它排完
    if (e.previews.has(`${v.id} ${k}`)) {
      v.building = true
      this.commit(e)
      await e.previews.get(`${v.id} ${k}`)!.catch(() => {})
      if (e.builds.get(v.id) !== ticket) return
    }
    const hit = v.builds[k]?.pdf ? v.builds[k] : null
    if (hit || !doc.main) {
      if (hit) Object.assign(v, hit, { buildError: undefined })
      v.building = false
      this.commit(e)
      return
    }
    v.building = true
    this.commit(e)
    await new Promise((r) => setTimeout(r, 250))
    if (e.builds.get(v.id) !== ticket) return
    const r = await this.typeset(e, texts)
    const done = { pdf: r.pdf ? await store.put(r.pdf) : null, synctex: r.synctex ? await store.put(r.synctex) : null }
    v.builds[k] = done
    if (e.builds.get(v.id) !== ticket) return
    Object.assign(v, done)
    v.late = r.late || undefined
    v.buildError = r.pdf ? undefined : (r.errors.find((x) => !v.knownErrors.includes(bare(x))) ?? tr('Couldn’t compile', '编译失败', '編譯失敗'))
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
    if (!doc.main || v.status !== 'ready' || v.builds[k]) return
    const running = e.previews.get(`${v.id} ${k}`)
    if (running) return running
    const work = (async () => {
      const r = await this.typeset(e, this.applied(await this.origin(e, v), changes))
      v.builds[k] ??= { pdf: r.pdf ? await store.put(r.pdf) : null, synctex: r.synctex ? await store.put(r.synctex) : null }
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
      const base = this.version(e, v.parentId!)
      const source = await e.store.text(base.sources[c.file])
      const comments = v.request.filter((a) => c.annotationIds.includes(a.id)).map(wish)
      comments.push(...groupAsks(v.asked, c.annotationIds))
      if (c.note) comments.push(c.note)
      if (v.overall) comments.push(v.overall)
      const refs = await references(this.codex, e.doc.root, [...comments, note], {})
      const { model, effort } = this.settings()
      const thread = await this.codex.thread(model, INSTRUCTIONS)
      const r = await this.codex.ask<{ candidates: string[] }>(
        thread,
        { text: rollPrompt(source, c, comments.filter(Boolean), count, note.trim(), refs.text), images: refs.images },
        ROLL_SCHEMA,
        this.effort(model, effort)
      )
      c.candidates.push(...clean(r.candidates, c.original, c.candidates))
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
    const other = pdf && pdf !== v.pdf ? Object.entries(v.builds).find(([, b]) => b.pdf === pdf) : undefined
    if (other) {
      const chosen = other[0].split(',').map(Number)
      const changes = v.changes.map((c, i) => ({ ...c, chosen: chosen[i] }))
      v = { ...v, ...other[1], sources: await e.store.putAll(this.applied(await this.origin(e, v), changes)) }
    }
    if (!v.pdf || !v.synctex || !v.sources[file]) return []
    const text = await e.store.text(v.sources[file])
    const line = (o: number) => text.slice(0, o).split('\n').length
    return sourceToPdf(await this.sync(e, v), file, line(start), line(end), size)
  }

  // 写回与导出

  async pendingWrites(id: string, versionId: string): Promise<{ file: string; text: string }[]> {
    const e = this.entry(id)
    const texts = await e.store.texts(this.version(e, versionId))
    const out: { file: string; text: string }[] = []
    for (const [file, text] of Object.entries(texts)) {
      if (file === PLAIN && !e.doc.main) continue
      const now = await readFile(join(e.doc.root, file), 'utf8').catch(() => null)
      if (now !== text) out.push({ file, text })
    }
    return out
  }

  async writeBack(id: string, versionId: string): Promise<void> {
    const e = this.entry(id)
    const { current } = e.doc
    await this.pullFolder(e)
    e.doc.current = current
    for (const { file, text } of await this.pendingWrites(id, versionId)) {
      await writeFile(join(e.doc.root, file), text)
      log('app', 'write', { file: join(e.doc.root, file), length: text.length })
    }
    e.doc.synced = e.doc.wrote = versionId
    this.commit(e)
  }
}

/** 连同最近删除的。 */
const all = (doc: Doc): Version[] => [...doc.versions, ...(doc.trash ?? []).flatMap((t) => t.versions)]

/** 论文用到的文件；还没编译过时都算。 */
const part = (doc: Doc, p: string) => !doc.inputs || p === doc.main || !/\.(tex|ltx|tikz)$/i.test(p) || doc.inputs.includes(p)

const key = (v: Version) => v.changes.map((c) => c.chosen).join(',')

/** 让一条批注正好属于这几组。 */
const joined = (groups: Group[] | undefined, id: string, ids: string[]) =>
  groups?.map((g) => (g.notes.includes(id) === ids.includes(g.id) ? g : { ...g, notes: ids.includes(g.id) ? [...g.notes, id] : g.notes.filter((n) => n !== id) }))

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

function clean(list: string[], original: string, have: string[] = []): string[] {
  const seen = new Set([original, ...have].map((s) => s.trim()))
  const out: string[] = []
  for (const raw of list) {
    let s = restoreEscapes(raw)
    if (seen.has(s.trim())) continue
    seen.add(s.trim())
    if (s.trim()) s = (/^\s*/.exec(original)?.[0] ?? '') + s.trim() + (/\s*$/.exec(original)?.[0] ?? '')
    out.push(s)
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
    if (who) c.chosen = c.from!.findIndex((f) => f.includes(who))
    else if (p.use === 'new') {
      const [text] = clean([p.text], c.original)
      c.chosen = text === undefined ? -1 : c.candidates.findIndex((x) => squash(x) === squash(text))
      if (text !== undefined && c.chosen < 0) {
        c.candidates.unshift(text)
        c.from!.unshift([])
        c.chosen = 0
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
    if (hit) problems.push(`the edit on "${x.original.slice(0, 50)}…" overlaps difference ${all.indexOf(hit) + 1}; write the text there with "use": "new".`)
    else changes.push({ ...x, from: x.candidates.map(() => []) })
  }
  const order = new Map(Object.keys(texts).map((n, i) => [n, i]))
  changes.sort((a, b) => order.get(a.file)! - order.get(b.file)! || a.offset - b.offset)
  return { changes, problems }
}

/** 答复里已经写完的几处；最后一处可能还在写。 */
const finished = (reply: Partial<EditReply> | null): EditReply['edits'] =>
  (reply?.edits ?? []).slice(0, reply?.replies ? undefined : -1).filter((x) => x.file && typeof x.original === 'string' && Array.isArray(x.annotations) && x.candidates?.length)

/** 其中可以先拿出来看的；一张表逐格改时，要等这张表写完。 */
function settledIn(edits: EditReply['edits'], texts: Record<string, string>, request: Annotation[], hints: (Hint | null)[]): Change[] {
  const { changes } = resolve({ edits, replies: [] }, texts, request, hints)
  const last = edits.at(-1)
  const same = (c: Change) => !!last && basename(c.file) === basename(last.file) && squash(c.original).includes(squash(last.original))
  const whole = (c: Change) => squash(c.original) === squash(last!.original)
  const inTable = (c: Change) => tables(texts[c.file]).some(([a, b]) => c.offset > a && c.offset + c.original.length < b)
  return changes.filter((c) => !same(c) || (whole(c) && !inTable(c)))
}

/** 一处修改在改后源码中的起点。 */
const landed = (all: Change[], c: Change) =>
  c.offset + all.reduce((n, x) => (x.file === c.file && x.offset < c.offset && x.chosen >= 0 ? n + x.candidates[x.chosen].length - x.original.length : n), 0)

export function resolve(
  reply: EditReply,
  texts: Record<string, string>,
  request: Annotation[],
  hints: (Hint | null)[]
): { changes: Change[]; replies: Reply[]; problems: string[]; missing: number[]; bad: Set<number> } {
  const problems: string[] = []
  /** 有问题的是第几处。 */
  const bad = new Set<number>()
  const from = new Map<string, number>()
  const changes: Change[] = []
  const names = Object.keys(texts)
  reply.edits.forEach((edit, i) => {
    const label = `edit ${i + 1} (${edit.original.slice(0, 60).replace(/\s+/g, ' ')}…)`
    const want = edit.file.replace(/^\.\//, '')
    const file = names.find((n) => n === want) ?? names.find((n) => n.endsWith('/' + want) || basename(n) === basename(want))
    if (!file) {
      bad.add(i)
      problems.push(`${label}: file "${edit.file}" does not exist. Files: ${names.join(', ')}`)
      return
    }
    const source = texts[file]
    const h = edit.annotations.map((n) => hints[n - 1]).find((x) => x?.file === file)
    const near = h ? source.split('\n').slice(0, h.line - 1).join('\n').length : undefined
    const at = locate(source, edit.original, near) ?? locate(source, restoreEscapes(edit.original), near)
    if (!at) {
      bad.add(i)
      problems.push(`${label}: "original" must be copied verbatim from ${file} and occur exactly once.`)
      return
    }
    const candidates = clean(edit.candidates, at.text)
    if (!candidates.length) return
    const id = uid()
    from.set(id, i)
    changes.push({
      id,
      annotationIds: edit.annotations.map((n) => request[n - 1]?.id).filter(Boolean),
      file,
      offset: at.offset,
      original: at.text,
      candidates,
      chosen: 0,
      seen: false,
      rolling: 0
    })
  })
  const order = new Map(names.map((n, i) => [n, i]))
  changes.sort((a, b) => order.get(a.file)! - order.get(b.file)! || a.offset - b.offset)
  const kept: Change[] = []
  for (const c of changes) {
    const last = kept.at(-1)
    if (last && last.file === c.file && c.offset < last.offset + last.original.length) {
      bad.add(from.get(last.id)!).add(from.get(c.id)!)
      problems.push(`edits on "${last.original.slice(0, 50)}…" and "${c.original.slice(0, 50)}…" overlap; merge them into one.`)
      continue
    }
    kept.push(c)
  }
  const gathered = gather(kept, texts)
  const replies = reply.replies
    .filter((r) => request[r.annotation - 1] && r.text.trim())
    .map((r) => ({ annotationId: request[r.annotation - 1].id, text: r.text.trim() }))
  const answered = new Set([...kept.flatMap((c) => c.annotationIds), ...replies.map((r) => r.annotationId)])
  const missing = request.flatMap((a, i) => (answered.has(a.id) ? [] : [i]))
  return { changes: gathered, replies, problems, missing, bad }
}

const TABLE = /\\(begin|end)\{(tabular[xy]?\*?|tabulary|longtable|sidewaystable|(?:long|tall)?tblr|NiceTabular[X*]?)\}/g

/** 每张表格的起止，嵌套的只算最外层。 */
function tables(source: string): [number, number][] {
  const out: [number, number][] = []
  let depth = 0
  let start = 0
  for (const m of source.matchAll(TABLE)) {
    if (m[1] === 'begin') {
      if (!depth++) start = m.index
    } else if (depth && !--depth) out.push([start, m.index + m[0].length])
  }
  return out
}

/** 同一张表格里为同一件事改的几格合成一处，整张表格一起看、一起选。 */
export function gather(changes: Change[], texts: Record<string, string>): Change[] {
  const spans = new Map<string, [number, number][]>()
  const spanOf = (c: Change) => {
    if (!spans.has(c.file)) spans.set(c.file, tables(texts[c.file]))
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
    const original = texts[c.file].slice(...at!)
    const candidates = Array.from({ length: Math.max(...list.map((x) => x.candidates.length)) }, (_, k) =>
      applyEdits(original, list.map((x) => ({ file: x.file, offset: x.offset - at![0], original: x.original, text: x.candidates[k] ?? x.candidates[0] })))
    )
    out.push({ ...c, offset: at![0], original, candidates: [...new Set(candidates)] })
  }
  return out
}
