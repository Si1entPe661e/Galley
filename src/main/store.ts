import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, constants, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { tr } from '../shared/i18n'
import type { Doc, Version } from '../shared/types'

export const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
export const uid = () => randomUUID().slice(0, 8)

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
    return existsSync(join(root, '.zhupi', name)) || existsSync(join(Store.fallback(root, userData), name))
  }

  /** 版本数据放在文件夹内的 .zhupi；文件夹不可写时放到应用数据目录。 */
  static async open(root: string, userData: string): Promise<Store> {
    const local = join(root, '.zhupi')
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
