import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, constants, copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { tr } from '../shared/i18n'
import type { Doc, Version } from '../shared/types'
import { whole } from './tex'

export const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
export const uid = () => randomUUID().slice(0, 8)

const FOLDER = '.galley'
/** 0.5.9 及以前用的名字。 */
const OLD = '.zhupi'

/** 补上 to 里没有的内容与记录，from 不动。先补内容，中途断掉也不会有缺内容的记录。 */
async function fill(from: string, to: string): Promise<void> {
  const missing = async (from: string, to: string, pick: (name: string) => boolean) => {
    await mkdir(to, { recursive: true })
    const have = new Set(await readdir(to))
    for (const name of await readdir(from)) {
      if (have.has(name) || !pick(name)) continue
      const tmp = join(to, `${name}.${uid()}`)
      await copyFile(join(from, name), tmp)
      await rename(tmp, join(to, name))
    }
  }
  try {
    await missing(join(from, 'objects'), join(to, 'objects'), isHash)
    await missing(from, to, (name) => name.endsWith('.json') && !name.startsWith('.'))
  } catch {
    // 下次打开再补
  }
}

/** 应用数据里的版本：旧目录还在时，把其中新目录没有的补过来。 */
export async function fillStores(from: string, to: string): Promise<void> {
  if (from === to) return
  for (const name of await readdir(from).catch(() => [])) if (/^[0-9a-f]{16}$/.test(name)) await fill(join(from, name), join(to, name))
}

/** 旧文件夹改用新名字，返回实际用的那个；改不了名就照旧使用。两个都在时，补上新文件夹里没有的记录，旧的留着。 */
async function settle(root: string): Promise<string> {
  const dir = join(root, FOLDER)
  const old = join(root, OLD)
  if (!existsSync(old)) return dir
  if (!existsSync(dir)) {
    await rename(old, dir).catch(() => {})
    return existsSync(dir) ? dir : old
  }
  await fill(old, dir)
  return dir
}

/** 版本存在哪里。 */
export interface Places {
  userData: string
  /** 用户选的文件夹；没有时存在各个项目里。 */
  store?: string
  /** 项目文件夹 → 上次存在哪里。 */
  homes?: Record<string, string>
}

/** 上次存放版本的文件夹现在找不到，多半是移动硬盘没有接上。 */
export class Away extends Error {
  constructor(place: string) {
    super(tr(`Couldn’t find “${basename(place)}”, where the versions are kept`, `找不到存放版本的“${basename(place)}”`, `找不到存放版本的「${basename(place)}」`))
  }
}

const HASH = /[0-9a-f]{64}/g
const isHash = (name: string) => /^[0-9a-f]{64}$/.test(name)
const records = async (dir: string) => (await readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json') && !n.startsWith('.'))
const objects = async (dir: string) => (await readdir(join(dir, 'objects')).catch(() => [])).filter(isHash)

/** from 里的每一份 to 里都有，而且相同；except 里的记录不比较。 */
async function covered(from: string, to: string, except: string[] = []): Promise<boolean> {
  try {
    for (const n of await records(from)) if (!except.includes(n) && !(await readFile(join(from, n))).equals(await readFile(join(to, n)))) return false
    for (const n of await objects(from)) {
      const [a, b] = await Promise.all([from, to].map((dir) => stat(join(dir, 'objects', n))))
      if (a.size !== b.size) return false
    }
    return true
  } catch {
    return false
  }
}

/** 拿掉一个版本文件夹。只删 Galley 自己写的，里面还有别的就留着文件夹。 */
async function clear(dir: string): Promise<void> {
  const gone = { recursive: true, force: true }
  for (const n of ['objects', ...(await records(dir))]) await rm(join(dir, n), gone)
  const rest = await readdir(dir)
  if (rest.every((n) => /^(\.gitignore|\.DS_Store|\._.*)$/.test(n))) await rm(dir, gone)
}

/** 把一个项目的版本搬到 to。确认都到了才删掉原来的；to 里已有同名而不同的记录时，两边都留着。 */
async function carry(from: string, to: string): Promise<void> {
  if (!existsSync(join(from, 'objects'))) return
  await mkdir(dirname(to), { recursive: true })
  if (existsSync(to) && !(await records(to)).length && !(await objects(to)).length) await clear(to)
  if (!existsSync(to) && (await rename(from, to).then(() => true, () => false))) return
  const before = await records(to)
  await fill(from, to)
  if (await covered(from, to)) return void (await clear(from).catch(() => {}))
  if (await covered(from, to, before)) return
  // 没搬完就仍用原来的那份，这次放过去的记录会过时，不能留下
  for (const n of await records(to)) if (!before.includes(n)) await rm(join(to, n), { force: true })
  throw new Error(tr(`Couldn’t move the versions to “${basename(dirname(to))}”`, `无法把版本移到“${basename(dirname(to))}”`, `無法把版本移到「${basename(dirname(to))}」`))
}

/** 每份内容最近一次存入的时间。 */
const stored = new Map<string, number>()

export class Store {
  dir: string
  private saving = new Map<string, Promise<void>>()
  /** 正在搬到别处时，新的读写先等着。 */
  private moving: Promise<unknown> | null = null
  private active = new Set<Promise<unknown>>()

  private constructor(dir: string) {
    this.dir = dir
  }

  private async use<T>(work: () => Promise<T>): Promise<T> {
    while (this.moving) await this.moving
    const p = work()
    this.active.add(p)
    try {
      return await p
    } finally {
      this.active.delete(p)
    }
  }

  private static fallback(root: string, userData: string) {
    return join(userData, 'stores', sha256(root).slice(0, 16))
  }

  /** 一个项目的版本可能在的地方。 */
  private static spots(root: string, { userData, store, homes }: Places): string[] {
    const home = homes?.[root]
    return [...new Set([...(store ? [Store.inside(store, root)] : []), ...(home ? [home] : []), join(root, FOLDER), join(root, OLD), Store.fallback(root, userData)])]
  }

  /** 在用户选的文件夹里，每个项目一个子文件夹。 */
  private static inside(place: string, root: string) {
    return join(place, `${basename(root)}-${sha256(root).slice(0, 8)}`)
  }

  private static fileName(pdfPath: string) {
    return `${basename(pdfPath, '.pdf').replace(/[^\p{L}\p{N}_-]+/gu, '-')}-${sha256(pdfPath).slice(0, 6)}.json`
  }

  /** 一个项目的版本现在存在哪里；没有时为空。 */
  static find(root: string, places: Places): string | null {
    return Store.spots(root, places).find((dir) => existsSync(join(dir, 'objects'))) ?? null
  }

  /** 某个文件夹下是否已有这份 PDF 的版本记录。 */
  static has(root: string, pdfPath: string, places: Places) {
    const name = Store.fileName(pdfPath)
    return Store.spots(root, places).some((dir) => existsSync(join(dir, name)))
  }

  /** 选好存放的地方，把留在别处的搬过来。默认是文件夹内的 .galley，不可写时放到应用数据目录。 */
  private static async place(root: string, places: Places): Promise<string> {
    const { userData, store, homes } = places
    // 找不到时不另起一份，免得版本分成两处
    const lost = [store, homes?.[root] && dirname(homes[root])].find((p) => p && !existsSync(p))
    if (lost) throw new Away(lost)
    let dir = store ? Store.inside(store, root) : await settle(root)
    if (!store)
      try {
        await mkdir(join(dir, 'objects'), { recursive: true })
        await access(dir, constants.W_OK)
      } catch {
        dir = Store.fallback(root, userData)
      }
    // 与 .galley 并存的 .zhupi 由 settle 处理
    for (const from of Store.spots(root, places)) if (from !== dir && (store || from !== join(root, OLD))) await carry(from, dir)
    await mkdir(join(dir, 'objects'), { recursive: true })
    await writeFile(join(dir, '.gitignore'), '*\n').catch(() => {})
    return dir
  }

  static async open(root: string, places: Places): Promise<Store> {
    return new Store(await Store.place(root, places))
  }

  /** 同一个项目正在使用的几个，一起搬到现在该用的地方。 */
  static async relocate(stores: Store[], root: string, places: Places): Promise<string> {
    const work = Promise.allSettled(stores.flatMap((s) => [...s.active])).then(() => Store.place(root, places))
    const done = work.then((dir) => stores.forEach((s) => (s.dir = dir))).catch(() => {})
    for (const s of stores) s.moving = done.then(() => void (s.moving = null))
    return work
  }

  objectPath(sha: string) {
    return join(this.dir, 'objects', sha)
  }

  put(data: Buffer | string): Promise<string> {
    return this.use(async () => {
      const sha = sha256(data)
      stored.set(sha, Date.now())
      const file = this.objectPath(sha)
      if (!(await stat(file).catch(() => null))) {
        const tmp = `${file}.${uid()}`
        await writeFile(tmp, data)
        await rename(tmp, file)
      }
      return sha
    })
  }

  get(sha: string): Promise<Buffer> {
    if (!isHash(sha)) throw new Error(tr('Invalid object', '无效对象', '無效的物件'))
    return this.use(() => readFile(this.objectPath(sha)))
  }

  /** 删掉 gone 里提到的内容，除非还有别处在用。gone 是 at 时删除的记录，live 是内存里打开着的文档。 */
  async discard(gone: string, at: number, live: string[]): Promise<void> {
    await this.flush()
    await this.use(async () => {
      const texts = await Promise.all((await records(this.dir)).map((n) => readFile(join(this.dir, n), 'utf8')))
      const kept = new Set([...texts, ...live].flatMap((t) => t.match(HASH) ?? []))
      for (const sha of new Set(gone.match(HASH))) if (!kept.has(sha) && (stored.get(sha) ?? 0) <= at) await rm(this.objectPath(sha), { force: true })
    })
  }

  /** 存下的 PDF 是否完整。 */
  async intact(sha: string): Promise<boolean> {
    const f = await open(this.objectPath(sha)).catch(() => null)
    if (!f) return false
    try {
      const { size } = await f.stat()
      const end = Buffer.alloc(Math.min(1024, size))
      await f.read(end, 0, end.length, size - end.length)
      return whole(end)
    } finally {
      await f.close()
    }
  }

  async text(sha: string): Promise<string> {
    return (await this.get(sha)).toString('utf8')
  }

  async texts(v: Version): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    for (const [p, sha] of Object.entries(v.sources)) out[p] = await this.text(sha)
    return out
  }

  async putAll(files: Record<string, string>): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    for (const [p, t] of Object.entries(files)) out[p] = await this.put(t)
    return out
  }

  private stateFile(pdfPath: string) {
    return join(this.dir, Store.fileName(pdfPath))
  }

  async load(pdfPath: string): Promise<Doc | null> {
    try {
      return JSON.parse(await readFile(this.stateFile(pdfPath), 'utf8'))
    } catch {
      return null
    }
  }

  save(doc: Doc): Promise<void> {
    const prev = this.saving.get(doc.id) ?? Promise.resolve()
    const data = JSON.stringify(doc)
    const next = prev
      .catch(() => {})
      .then(() =>
        this.use(async () => {
          const file = this.stateFile(doc.pdfPath)
          await mkdir(dirname(file), { recursive: true })
          await writeFile(file + '.tmp', data)
          await rename(file + '.tmp', file)
        })
      )
    this.saving.set(doc.id, next)
    return next
  }

  async flush() {
    await Promise.allSettled(this.saving.values())
  }
}
