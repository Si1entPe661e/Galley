import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, constants, copyFile, mkdir, open, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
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
    await missing(join(from, 'objects'), join(to, 'objects'), (name) => /^[0-9a-f]{64}$/.test(name))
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

export class Store {
  readonly dir: string
  private saving = new Map<string, Promise<void>>()

  private constructor(dir: string) {
    this.dir = dir
  }

  private static fallback(root: string, userData: string) {
    return join(userData, 'stores', sha256(root).slice(0, 16))
  }

  private static fileName(pdfPath: string) {
    return `${basename(pdfPath, '.pdf').replace(/[^\p{L}\p{N}_-]+/gu, '-')}-${sha256(pdfPath).slice(0, 6)}.json`
  }

  /** 某个文件夹下是否已有这份 PDF 的版本记录。 */
  static has(root: string, pdfPath: string, userData: string) {
    const name = Store.fileName(pdfPath)
    return [join(root, FOLDER), join(root, OLD), Store.fallback(root, userData)].some((dir) => existsSync(join(dir, name)))
  }

  /** 版本数据放在文件夹内的 .galley；文件夹不可写时放到应用数据目录。 */
  static async open(root: string, userData: string): Promise<Store> {
    const local = await settle(root)
    let dir = local
    try {
      await mkdir(join(local, 'objects'), { recursive: true })
      await access(local, constants.W_OK)
    } catch {
      dir = Store.fallback(root, userData)
      await mkdir(join(dir, 'objects'), { recursive: true })
    }
    await writeFile(join(dir, '.gitignore'), '*\n').catch(() => {})
    return new Store(dir)
  }

  objectPath(sha: string) {
    return join(this.dir, 'objects', sha)
  }

  async put(data: Buffer | string): Promise<string> {
    const sha = sha256(data)
    const file = this.objectPath(sha)
    if (!(await stat(file).catch(() => null))) {
      const tmp = `${file}.${uid()}`
      await writeFile(tmp, data)
      await rename(tmp, file)
    }
    return sha
  }

  get(sha: string): Promise<Buffer> {
    if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error(tr('Invalid object', '无效对象'))
    return readFile(this.objectPath(sha))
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
      .then(async () => {
        const file = this.stateFile(doc.pdfPath)
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file + '.tmp', data)
        await rename(file + '.tmp', file)
      })
    this.saving.set(doc.id, next)
    return next
  }

  async flush() {
    await Promise.allSettled(this.saving.values())
  }
}
