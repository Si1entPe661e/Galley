import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, constants, copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { tr } from '../shared/i18n'
import type { Doc, Version } from '../shared/types'
import { type Mark, Stale, absent, brief, flushed, leftovers, read, remove, replace } from './disk'
import { join as merge, saw, unsure } from './join'
import { log } from './log'
import { FORMAT, Newer, parse, write } from './record'
import { whole } from './tex'

export const damaged = () => new Error(tr('Part of this version is damaged', '这个版本的内容已损坏', '這個版本的內容已損毀'))

export const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
export const uid = () => randomUUID().slice(0, 8)

const FOLDER = '.galley'
/** 0.5.9 及以前用的名字。 */
const OLD = '.zhupi'
/** 以前的记录，每篇论文一个文件夹。 */
const BACKUP = 'backup'

/** 几个几个地做，不必等前一个落盘。 */
async function each<T>(list: T[], work: (x: T, i: number) => Promise<void>): Promise<void> {
  let next = 0
  const hand = async () => {
    while (next < list.length) {
      const i = next++
      await work(list[i], i)
    }
  }
  await Promise.all(Array.from({ length: 8 }, hand))
}

/** 补上 to 里没有的内容与记录，from 不动。先补内容，中途断掉也不会有缺内容的记录；有一份读不出来，其余的照样补。 */
async function fill(from: string, to: string): Promise<void> {
  const missing = async (from: string, to: string, pick: (name: string) => boolean) => {
    const names = (await readdir(from)).filter(pick)
    await mkdir(to, { recursive: true })
    const have = new Set(await readdir(to))
    await each(names.filter((n) => !have.has(n)), async (name) => {
      const tmp = join(to, `${name}.${uid()}`)
      try {
        await copyFile(join(from, name), tmp, constants.COPYFILE_FICLONE)
        await flushed(tmp)
        await rename(tmp, join(to, name))
      } catch {
        await rm(tmp, { force: true }).catch(() => {})
      }
    })
  }
  try {
    await missing(join(from, 'objects'), join(to, 'objects'), isHash)
    for (const n of await backups(from)) await missing(join(from, BACKUP, n), join(to, BACKUP, n), isRecord)
    await missing(from, to, isRecord)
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
async function renamed(root: string): Promise<string> {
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
  /** 项目文件夹 → 还有哪几处没能搬过来。 */
  left?: Record<string, string[]>
  me?: string
}

/** 记下一个项目的版本存在哪里，和没能搬过来的几处。选了别的地方却仍留在项目里的，是项目自己带来的，不记：没有记过的不会搬走。 */
export function housed({ store, homes, left }: Pick<Places, 'store' | 'homes' | 'left'>, root: string, dir: string, behind: string[] = []) {
  const { [root]: _, ...rest } = left ?? {}
  return { homes: store && dir === join(root, FOLDER) ? homes : { ...homes, [root]: dir }, left: behind.length ? { ...rest, [root]: behind } : rest }
}

/** 上次存放版本的文件夹现在找不到，多半是移动硬盘没有接上。 */
export class Away extends Error {
  constructor(place: string) {
    super(tr(`Couldn’t find “${basename(place)}”, where the versions are kept`, `找不到存放版本的“${basename(place)}”`, `找不到存放版本的「${basename(place)}」`))
  }
}

const hashes = (text: string) => text.match(/[0-9a-f]{64}/g) ?? []
const isHash = (name: string) => /^[0-9a-f]{64}$/.test(name)
const isRecord = (name: string) => name.endsWith('.json') && !name.startsWith('.')
/** 一个文件夹里有什么；没有这个文件夹时为空。列不出来要报错，不能当作没有。 */
const list = async (dir: string): Promise<string[]> =>
  readdir(dir).catch((err) => {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return []
    throw err
  })
const records = async (dir: string) => (await list(dir)).filter(isRecord)
const objects = async (dir: string) => (await list(join(dir, 'objects'))).filter(isHash)
/** 留有以前记录的论文。 */
const backups = async (dir: string) => (await list(join(dir, BACKUP))).filter((n) => !n.startsWith('.'))
/** 一篇论文以前的记录放在哪里。 */
const backupOf = (dir: string, name: string) => join(dir, BACKUP, basename(name, '.json'))

/** from 里的每一份 to 里都有，而且相同，可以据此删掉 from。except 里的记录已经另外处理过。stays 是原来的不会删：每次打开都要看一遍，只看大小。 */
async function covered(from: string, to: string, except: string[], stays: boolean): Promise<boolean> {
  const same = async (path: string) => {
    const [a, b] = [join(from, path), join(to, path)]
    return stays ? (await stat(a)).size === (await stat(b)).size : (await readFile(a)).equals(await readFile(b))
  }
  try {
    for (const n of await records(from)) if (!except.includes(n) && !(await same(n))) return false
    for (const n of await objects(from)) if (!(await same(join('objects', n)))) return false
    for (const n of await backups(from)) for (const x of await records(join(from, BACKUP, n))) if (!(await same(join(BACKUP, n, x)))) return false
    return true
  } catch {
    return false
  }
}

const LITTER = /^(\.gitignore|\.DS_Store|\._.*)$/

/** 拿掉一个版本文件夹。只删 Galley 自己写的，里面还有别的就留着文件夹。 */
async function clear(dir: string): Promise<void> {
  const sweep = async (dir: string, ours: RegExp) => {
    const names = await list(dir)
    for (const n of names) if (ours.test(n)) await remove(join(dir, n))
    // 系统留下的不算；还有不认识的，就留着文件夹
    if (names.every((n) => ours.test(n) || LITTER.test(n))) await rm(dir, { recursive: true, force: true })
  }
  const record = /^[^.].*\.json(\.[0-9a-f]{8})?(\.tmp)?$/
  // 先删记录：删到一半停下，剩下的只是没有人用的内容
  await sweep(dir, record)
  for (const n of await backups(dir)) await sweep(join(dir, BACKUP, n), record)
  await sweep(join(dir, BACKUP), /^$/)
  await sweep(join(dir, 'objects'), /^[0-9a-f]{64}(\.[0-9a-f]{8})?(\.tmp)?$/)
  await sweep(dir, /^$/)
}

/** 建好一个版本文件夹。 */
async function lay(dir: string): Promise<void> {
  await mkdir(join(dir, 'objects'), { recursive: true })
  // 有人想让它进 git 时会改这个文件，已经有的不动
  await writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => {})
}

const canWrite = (dir: string) => access(dir, constants.W_OK).then(() => true, () => false)

/** 这里的版本还有别人做的，或者有这份应用读不懂的。 */
async function shared(dir: string, me?: string): Promise<boolean> {
  for (const n of await records(dir))
    try {
      if (Object.keys(parse(await readFile(join(dir, n), 'utf8'), '').people ?? {}).some((id) => id !== me)) return true
    } catch {
      return true
    }
  return false
}

/** 版本存在项目外面的，哪一份是这个项目改名或挪走以前的：记录里写的项目已经不在，而论文的 PDF 就是这里的。连上级文件夹也不在的排在后面，可能只是硬盘没有接上。 */
async function before(places: string[], root: string): Promise<string | null> {
  const found: { dir: string; away: boolean; at: number }[] = []
  for (const place of places)
    for (const name of await list(place).catch(() => []))
      for (const n of await records(join(place, name)).catch(() => []))
        try {
          const file = join(place, name, n)
          const doc = parse(await readFile(file, 'utf8'), '')
          if (existsSync(doc.root)) break
          const pdf = sha256(await readFile(join(root, doc.pdfPath)))
          if (!doc.versions.some((v) => v.pdf === pdf) || (doc.main && !existsSync(join(root, doc.main)))) continue
          found.push({ dir: join(place, name), away: !existsSync(dirname(doc.root)), at: (await stat(file)).mtimeMs })
          break
        } catch {}
  return found.sort((a, b) => Number(a.away) - Number(b.away) || b.at - a.at)[0]?.dir ?? null
}

/** 项目改了名又改回来：中间做的在那个名字的地方，那个项目已经不在，记录却是接着 dir 里的写下去的。 */
async function since(homes: Places['homes'], dir: string): Promise<string[]> {
  const found: string[] = []
  const names = await records(dir).catch((): string[] => [])
  for (const [project, home] of Object.entries(homes ?? {})) {
    if (!names.length || home === dir || dirname(home) === project || existsSync(project)) continue
    for (const n of await records(home).catch((): string[] => []))
      try {
        if (!names.includes(n)) continue
        const [a, b] = await Promise.all([home, dir].map(async (d) => parse(await readFile(join(d, n), 'utf8'), '')))
        if (!a.saves || !b.saves || !saw(a, b) || saw(b, a)) continue
        found.push(home)
        break
      } catch {}
  }
  return found
}

/** 两边都有同一篇论文的记录，而且不同。一份接着另一份改的留后来的，各自改过的合到一起，合不了的留内容多的；另一份放进备份。返回是不是有的只留在那一份里。 */
async function pair(name: string, from: string, to: string): Promise<boolean> {
  const sides = await Promise.all(
    [from, to].map(async (dir) => {
      const file = join(dir, name)
      const text = await readFile(file, 'utf8')
      const at = (await stat(file)).mtimeMs
      try {
        return { text, at, doc: parse(text, basename(name, '.json').replace(/-[0-9a-f]{6}$/, '')) }
      } catch (err) {
        if (err instanceof Newer) throw err
        return { text, at, doc: null }
      }
    })
  )
  // 后来改过的在前；读不懂的不用
  let [a, b] = sides.sort((p, q) => Number(!!q.doc) - Number(!!p.doc) || q.at - p.at)
  let left = false
  if (a.doc && b.doc) {
    const kin = a.doc.versions[0].id === b.doc.versions[0].id
    if (kin && !saw(a.doc, b.doc) && saw(b.doc, a.doc)) [a, b] = [b, a]
    else if (!kin || !saw(a.doc, b.doc)) {
      const met = merge(a.doc, b.doc)
      if (met) a.text = write(a.doc)
      else if (b.text.length > a.text.length) [a, b] = [b, a]
      left = !met || met.left
    } else left = !a.doc.saves && unsure(a.doc, b.doc)
  }
  const dir = backupOf(to, name)
  await mkdir(dir, { recursive: true })
  const have = await Promise.all((await records(dir)).map((n) => readFile(join(dir, n), 'utf8')))
  if (!have.includes(b.text)) await replace(join(dir, `${stamp(new Date(b.at))}${left ? ONLY : OTHER}.json`), b.text)
  await replace(join(to, name), a.text)
  return left
}

/** 把一个项目的版本搬到 to，确认都到了才删掉原来的；keep 时原来的留着。返回有几篇论文，还有的只留在备份里。 */
async function carry(from: string, to: string, keep = false): Promise<number> {
  if (!existsSync(join(from, 'objects'))) return 0
  await mkdir(dirname(to), { recursive: true })
  if (existsSync(to) && !(await records(to)).length && !(await objects(to)).length) await clear(to)
  const stays = keep || !(await canWrite(from))
  if (!stays && !existsSync(to) && (await rename(from, to).then(() => true, () => false))) return 0
  const before = await records(to)
  await fill(from, to)
  const both: string[] = []
  for (const n of await records(from)) if (before.includes(n) && !(await readFile(join(from, n))).equals(await readFile(join(to, n)))) both.push(n)
  if (await covered(from, to, both, stays)) {
    let apart = 0
    for (const n of both) if (await pair(n, from, to)) apart++
    if (!stays) await clear(from).catch(() => {})
    return apart
  }
  // 没搬完就仍用原来的那份，这次放过去的记录会过时，不能留下；原来的已经不在了就留着
  const still = await records(from)
  for (const n of await records(to)) if (!before.includes(n) && still.includes(n)) await remove(join(to, n))
  throw new Error(tr(`Couldn’t move the versions to “${basename(dirname(to))}”`, `无法把版本移到“${basename(dirname(to))}”`, `無法把版本移到「${basename(dirname(to))}」`))
}

/** 每份内容最近一次存入的时间。 */
const stored = new Map<string, number>()

const HOUR = 3600000
/** 备份以留下的时间为名；.f1 是升级前的格式，.other 是别处写的、或者坏了的，.only 是其中有的没能合进来的。 */
const stamp = (d = new Date()) => {
  const [year, ...rest] = [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0'))
  return `${year}${rest.slice(0, 2).join('')}-${rest.slice(2).join('')}-${String(d.getMilliseconds()).padStart(3, '0')}`
}
const stampOf = (name: string) => {
  const [, year, month, ...rest] = (/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/.exec(name) ?? []).map(Number)
  return new Date(year, month - 1, ...(rest as [number, number, number, number])).getTime()
}
const OTHER = '.other'
const ONLY = `.only${OTHER}`
const isOther = (name: string) => name.includes(`${OTHER}.`)
const isOnly = (name: string) => name.includes(`${ONLY}.`)

/** 可以不要的几份。留下最近三份、最近七个用过的日子里每天的最后一份、每种旧格式的最后一份；别处写的，留最近五份，没能全合进来的最近二十份。names 旧的在前。 */
export function spare(names: string[]): string[] {
  const last = [...names].reverse()
  const own = last.filter((n) => !isOther(n))
  const latest = (key: (n: string) => string | undefined) => own.filter((n, i) => key(n) && own.findIndex((x) => key(x) === key(n)) === i)
  const kept = new Set([...own.slice(0, 3), ...latest((n) => n.slice(0, 8)).slice(0, 7), ...latest((n) => /\.f\d+\./.exec(n)?.[0]), ...last.filter((n) => isOther(n) && !isOnly(n)).slice(0, 5), ...last.filter(isOnly).slice(0, 20)])
  return names.filter((n) => !kept.has(n))
}

/** 读不懂一份记录的缘故；读得懂时为空。 */
function trouble(text: string): unknown {
  try {
    return void parse(text, '')
  } catch (err) {
    return err
  }
}

/** 一份记录读到或写下时的样子。 */
type Known = Mark & { text: string }
/** 磁盘上是别的 Mac 写的、这里没有见过的一份；was 是两边分开以前的那份，不知道时没有；copy 是留下的备份。 */
interface Other {
  theirs: Doc
  was?: Doc
  now: Known
  copy: string
}
/** 没能搬过来的一处，和缘故。 */
interface Left {
  dir: string
  err: unknown
}
const remains = (left: Left[]) => left.map((x) => x.dir).filter((dir) => existsSync(join(dir, 'objects')))
/** 同一篇论文的另一份记录；old 是这次运行用过的旧的一份，里面没有新的。 */
export interface Stray {
  name: string
  text: string
  doc: Doc
  old: boolean
}
/** 把那一份合进来，返回合好的，和有没有哪样只留在那一份里。 */
export type Meet = (theirs: Doc, was?: Doc) => Promise<{ doc: Doc; left: boolean }>

export class Store {
  dir: string
  /** 这次运行里找过改名以前的版本的项目。 */
  private static looked = new Set<string>()
  private saving = new Map<string, Promise<void>>()
  /** 还没有写下的记录；接连存几次，只写最后的样子。写不成的留在这里，下次再试。 */
  private waiting = new Map<string, string>()
  /** 各个记录上次读到或写下时的样子，据此看出别处有没有改过。 */
  private known = new Map<string, Known>()
  /** 上次留备份的时间。 */
  private copied = new Map<string, number>()
  /** 这次运行写下过的和已经合进来的，旧的在前。同步盘把其中一份又送回来时，不能再合一次：之后删掉的会跟着回来。太早的只留编号，不留内容。 */
  private past = new Map<string, string>()
  /** 正在搬到别处时，新的读写先等着。 */
  private moving: Promise<unknown> | null = null
  private active = new Set<Promise<unknown>>()
  private left: Left[]
  /** 用户把版本删掉了：还在后台做的不再写回来。 */
  shut = false

  private constructor(dir: string, left: Left[]) {
    this.dir = dir
    this.left = left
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
  private static spots(root: string, { userData, store, homes, left }: Places): string[] {
    const home = homes?.[root]
    return [...new Set([...(store ? [Store.inside(store, root)] : []), ...(home ? [home] : []), ...(left?.[root] ?? []), join(root, FOLDER), join(root, OLD), Store.fallback(root, userData)])]
  }

  /** 搬走以后要不要留着原来的：在别的名下的，另一台 Mac 或复制出来的另一份项目可能还在用；选定的文件夹里也有别人做的，也留着。 */
  private static async stays(root: string, dir: string, { userData, me }: Places): Promise<boolean> {
    if (dirname(dir) === root || dir === Store.fallback(root, userData)) return false
    return basename(dir) !== basename(Store.inside('', root)) || (await shared(dir, me))
  }

  /** 在用户选的文件夹里，每个项目一个子文件夹。 */
  private static inside(place: string, root: string) {
    return join(place, `${basename(root)}-${sha256(root).slice(0, 8)}`)
  }

  private static fileName(pdfPath: string) {
    const name = basename(pdfPath, '.pdf').replace(/[^\p{L}\p{N}_-]+/gu, '-')
    // 文件名最多 255 个字，写的时候后面还要接一段；以前存得下的不变，不然就找不到了
    return `${name.length > 230 ? name.slice(0, 200).replace(/[\ud800-\udbff]$/, '') : name}-${sha256(pdfPath).slice(0, 6)}.json`
  }

  /** 一个项目的版本现在存在哪里；没有时为空。 */
  static find(root: string, places: Places): string | null {
    return Store.spots(root, places).find((dir) => existsSync(join(dir, 'objects'))) ?? null
  }

  /** 一个项目的版本存着的每一处；别的项目也在用的不算。 */
  static all(root: string, places: Places): string[] {
    const others = Object.entries(places.homes ?? {}).flatMap(([project, dir]) => (project === root ? [] : [dir]))
    return Store.spots(root, places).filter((dir) => !others.includes(dir) && existsSync(join(dir, 'objects')))
  }

  /** 某个文件夹下是否已有这份 PDF 的版本记录。 */
  static has(root: string, pdfPath: string, places: Places) {
    const name = Store.fileName(pdfPath)
    return Store.spots(root, places).some((dir) => existsSync(join(dir, name)))
  }

  /** 原来的项目还在，另有一份同编号的记录，才算副本。改名、替身仍用原编号。 */
  async isCopy({ root, pdfPath, id }: Doc, places: Places): Promise<boolean> {
    if (!root || typeof root !== 'string' || !existsSync(join(root, pdfPath))) return false
    const dir = Store.find(root, places)
    if (!dir || dir === this.dir) return false
    const [here, there] = await Promise.all([this.dir, dir].map((d) => stat(d).catch(() => null)))
    if (!here || !there || (here.dev === there.dev && here.ino === there.ino)) return false
    const original = await new Store(dir, []).load(pdfPath).catch(() => null)
    return original?.id === id
  }

  /** 选好存放的地方，把留在别处的搬过来。默认是文件夹内的 .galley，不可写时放到应用数据目录。搬不过来的留在原处，下次再搬；using 是正在使用的几处，先搬。strict 时它们搬不动就都不搬。 */
  private static async place(root: string, places: Places, using: string[], strict = false): Promise<{ dir: string; apart: number; moved: string[]; left: Left[] }> {
    const { userData, store, homes, left: behind, me } = places
    const own = join(root, FOLDER)
    const home = homes?.[root]
    const rest = behind?.[root] ?? []
    // 项目自己带来的、别人也在用的，留在项目里，搬走了他们就看不到；这台 Mac 另有一份时，各用各的
    const mine = home === own || rest.includes(own)
    const kept = !!store && existsSync(own) && (!mine || (await shared(own, me))) && (await canWrite(own))
    // 找不到时不另起一份，免得版本分成两处
    const chosen = store && existsSync(join(Store.inside(store, root), 'objects'))
    const lost = [!(kept && (mine || !home)) && store, !chosen && home && dirname(home), ...rest.map((x) => dirname(x))].find((p) => p && !existsSync(p))
    if (lost) throw new Away(lost)
    // 正在使用的那处可能还没有记下来
    const spots = [...new Set([...Store.spots(root, places), ...using])]
    // 改名以前的只找一次；项目里的可能是别人的，要看这台 Mac 自己存过没有
    const some = mine || Store.looked.has(root) || (await Promise.all(spots.filter((x) => dirname(x) !== root).map((x) => records(x).catch(() => [x])))).flat().length
    const outside = Object.entries(homes ?? {}).flatMap(([project, x]) => (dirname(x) === project ? [] : [dirname(x)]))
    const was = some ? null : await before([...new Set([...(store ? [store] : []), join(userData, 'stores'), ...outside])], root)
    if (!was) Store.looked.add(root)
    const inside = store && (was || !(kept && Store.find(root, places) === own)) ? Store.inside(store, root) : null
    let dir = inside ?? (await renamed(root))
    if (!inside && !(await mkdir(join(dir, 'objects'), { recursive: true }).then(() => canWrite(dir), () => false))) dir = Store.fallback(root, userData)
    // 与 .galley 并存的 .zhupi 由 renamed 处理
    const from = [...(was ? [was] : await since(homes, dir)), ...spots.filter((x) => x !== dir && !(kept && x === own) && !(dir === own && x === join(root, OLD)))]
    const left: Left[] = []
    const moved: string[] = []
    let apart = 0
    for (const x of new Set(from.sort((a, b) => Number(using.includes(b)) - Number(using.includes(a)))))
      try {
        apart += await carry(x, dir, await Store.stays(root, x, places))
        moved.push(x)
      } catch (err) {
        if (strict && using.includes(x) && !moved.length) throw err
        log('app', 'carry', { from: x, to: dir }, { error: String(err) })
        left.push({ dir: x, err })
      }
    await lay(dir)
    return { dir, apart, moved, left }
  }

  /** 打开一个项目的版本；这个项目正在使用的几个跟着换地方。told 告知有几篇论文两边都有记录，还有的只留在备份里。 */
  static async open(root: string, places: Places, told?: (apart: number) => void, stores: Store[] = []): Promise<Store> {
    const { dir, apart, left } = await Store.move(stores, () => Store.place(root, places, stores.map((s) => s.dir)))
    if (apart) told?.(apart)
    const opened = new Store(dir, left)
    if (stores.length) opened.past = stores[0].past
    return opened
  }

  /** 同一个项目正在使用的几个，一起搬到现在该用的地方。搬不动时报错，照旧用原来的。 */
  static async relocate(stores: Store[], root: string, places: Places): Promise<{ dir: string; apart: number; behind: string[] }> {
    const { dir, apart, left } = await Store.move(stores, () => Store.place(root, places, stores.map((s) => s.dir), true))
    return { dir, apart, behind: remains(left) }
  }

  /** 搬的时候，正在使用的几个先等着；没有搬过去的照旧。 */
  private static move(stores: Store[], place: () => ReturnType<typeof Store.place>) {
    const work = Promise.allSettled(stores.flatMap((s) => [...s.active])).then(place)
    const done = work.then(({ dir, moved, left }) => stores.forEach((s) => Object.assign(s, { left }, moved.includes(s.dir) && { dir }))).catch(() => {})
    for (const s of stores) {
      const moving = done.then(() => void (s.moving === moving && (s.moving = null)))
      s.moving = moving
    }
    return work
  }

  /** 还有哪几处没能搬过来。 */
  get behind(): string[] {
    return remains(this.left)
  }

  objectPath(sha: string) {
    return join(this.dir, 'objects', sha)
  }

  put(data: Buffer | string): Promise<string> {
    return this.use(() => this.blob(data))
  }

  private async blob(data: Buffer | string): Promise<string> {
    const sha = sha256(data)
    stored.set(sha, Date.now())
    const file = this.objectPath(sha)
    await this.stand()
    // 以前写坏了的，趁这次换成好的
    if (!(await readFile(file).catch(() => null))?.equals(Buffer.from(data))) await replace(file, data)
    return sha
  }

  /** 正用着的时候被整个删掉了，如 git clean：项目还在，就重新建一个接着存。 */
  private async stand(): Promise<void> {
    if (!this.shut && !existsSync(join(this.dir, 'objects')) && existsSync(dirname(this.dir))) await lay(this.dir)
  }

  /** 这篇论文的记录读过或存下过，现在却没有了。项目也不在的不算，可能只是硬盘没有接上。 */
  gone(pdfPath: string): boolean {
    return !this.moving && this.known.has(Store.fileName(pdfPath)) && !this.holds(pdfPath) && existsSync(dirname(this.dir))
  }

  /** 批注附的图，等着和提到它的记录一起写下。 */
  private carried = new Map<string, Buffer>()

  /** 记下一张图，返回它的编号。磁盘慢或者写不了时，批注也已经在记录里，等着一起存。 */
  carry(data: Uint8Array): string {
    const image = Buffer.from(data)
    const sha = sha256(image)
    this.carried.set(sha, image)
    return sha
  }

  private async unload(): Promise<void> {
    for (const [sha, image] of this.carried) {
      await this.blob(image)
      this.carried.delete(sha)
    }
  }

  /** 读出一份内容；和名字对不上的已经坏了，不能当真，更不能写进论文。 */
  async get(sha: string): Promise<Buffer> {
    if (!isHash(sha)) throw new Error(tr('Invalid object', '无效对象', '無效的物件'))
    const held = this.carried.get(sha)
    if (held) return held
    const data = await this.use(() => readFile(this.objectPath(sha))).catch((err) => {
      throw err.code === 'ENOENT' ? new Error(tr('Part of this version is missing', '这个版本的内容不全', '這個版本的內容不完整')) : err
    })
    if (sha256(data) !== sha) throw damaged()
    return data
  }

  /** 删掉 gone 里提到的内容，除非还有别处在用。gone 是 at 时删除的记录，live 是内存里打开着的文档。 */
  async discard(pdfPath: string, gone: string, at: number, live: string[]): Promise<void> {
    if (!(await this.flush())) return
    await this.use(async () => {
      // 旧系统的 iCloud 把别的论文的记录收走了，也不知道它还用着哪些
      if ((await list(this.dir)).some((n) => n.endsWith('.icloud'))) return
      const kept = new Set(live.flatMap(hashes))
      const keep = (text: string) => hashes(text).forEach((sha) => kept.add(sha))
      // 有一份读不懂，就不知道它还用着哪些
      for (const n of await records(this.dir)) {
        const text = await readFile(join(this.dir, n), 'utf8')
        if (trouble(text)) return
        keep(text)
      }
      // 自己的备份里也写着刚删的，不算在用；没能全合进来的、坏了的要算，别的论文的记录坏了时要靠它的备份
      for (const n of await backups(this.dir))
        for (const x of await records(join(this.dir, BACKUP, n))) {
          const text = await readFile(join(this.dir, BACKUP, n, x), 'utf8')
          const err = trouble(text)
          if (err instanceof Newer) return
          if (err || isOnly(x) || `${n}.json` !== Store.fileName(pdfPath)) keep(text)
        }
      for (const sha of new Set(hashes(gone))) if (!kept.has(sha) && (stored.get(sha) ?? 0) <= at) await rm(this.objectPath(sha), { force: true })
    })
  }

  /** 彻底删掉几个版本以后，写着它们的备份也不留，换成现在的一份。 */
  async renew(pdfPath: string, ids: string[]): Promise<void> {
    const name = Store.fileName(pdfPath)
    await this.use(async () => {
      const dir = backupOf(this.dir, name)
      for (const n of await records(dir)) {
        const text = isOnly(n) ? '' : await readFile(join(dir, n), 'utf8')
        if (ids.some((id) => text.includes(`"${id}"`)) && !trouble(text)) await rm(join(dir, n), { force: true })
      }
      this.copied.delete(name)
      await this.backup(name)
    })
  }

  /** 存下的 PDF 是不是只有一截。读不了的不算，可能还没有同步过来。 */
  async cut(sha: string): Promise<boolean> {
    const f = await open(this.objectPath(sha)).catch(() => null)
    try {
      const size = (await f?.stat())?.size ?? 0
      const end = Buffer.alloc(Math.min(1024, size))
      await f?.read(end, 0, end.length, size - end.length)
      return !!f && !whole(end)
    } catch {
      return false
    } finally {
      await f?.close()
    }
  }

  lacks(sha: string): boolean {
    return !existsSync(this.objectPath(sha))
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
    const paths = Object.keys(files)
    const shas: string[] = []
    await each(paths, async (p, i) => void (shas[i] = await this.put(files[p])))
    return Object.fromEntries(paths.map((p, i) => [p, shas[i]]))
  }

  /** 读出一篇论文的记录，没有时为空。坏了或读不了都要报错：当作没有的话，会在原来的上面写一份新的。 */
  load(pdfPath: string): Promise<Doc | null> {
    const name = Store.fileName(pdfPath)
    return this.use(async () => {
      const file = join(this.dir, name)
      // 先看时间再读：读的同时又被改过，之后就看得出来
      const mark = await stat(file).catch(absent)
      const text = mark && (await read(file))
      if (!mark || text === null) {
        // 旧系统的 iCloud 把文件收走以后只留一个占位的
        if (existsSync(join(this.dir, `.${name}.icloud`))) throw new Error(tr('The versions are still in iCloud. Download them in Finder first', '版本还在 iCloud 里，请先在访达中下载', '版本還在 iCloud 裡，請先在 Finder 中下載'))
        return null
      }
      const doc = parse(text, basename(pdfPath, '.pdf'))
      doc.pdfPath = pdfPath
      this.known.set(name, { text, size: mark.size, mtimeMs: mark.mtimeMs })
      return doc
    })
  }

  /** 两台 Mac 都改过时，同步盘另存的那几份。 */
  strays(pdfPath: string): Promise<Stray[]> {
    const own = Store.fileName(pdfPath)
    return this.others((name) => name !== own && name.startsWith(basename(own, '.json')), (doc) => doc.pdfPath === pdfPath)
  }

  /** 论文的 PDF 改过名，而别的 Mac 还开着旧的名字，接着写的那份：原稿是同一个，那个 PDF 已经没有了。 */
  former(root: string, { versions: [first], pdfPath }: Doc): Promise<Stray[]> {
    const own = Store.fileName(pdfPath)
    return this.others((name) => name !== own, (doc) => doc.versions[0].id === first.id && !!doc.pdfPath && doc.pdfPath !== pdfPath && !existsSync(join(root, doc.pdfPath)))
  }

  private others(named: (name: string) => boolean, right: (doc: Doc) => boolean): Promise<Stray[]> {
    return this.use(async () => {
      const found: Stray[] = []
      for (const name of (await records(this.dir)).filter(named)) {
        const text = await readFile(join(this.dir, name), 'utf8').catch(() => '')
        const doc = trouble(text) ? null : parse(text, '')
        if (doc && right(doc)) found.push({ name, text, doc, old: this.past.has(sha256(text)) })
      }
      return found
    })
  }

  /** 磁盘上读到的这份已经用上了。 */
  took(pdfPath: string) {
    const now = this.known.get(Store.fileName(pdfPath))
    if (now) this.used(now.text)
  }

  /** 这份已经合进来了，或者写下了。 */
  used(text: string) {
    if (this.past.has(sha256(text))) return
    this.past.set(sha256(text), text)
    let size = 0
    for (const [sha, x] of [...this.past].reverse()) if (x && (size += x.length) > 2e7) this.past.set(sha, '')
  }

  /** 和那一份分开以前的样子：这里用过的里面，那边也见过的最近一份。两边交错着合过时不止一份，先合成一份。旧版写的没有记过次数，只看是不是上次的那份。 */
  base(theirs: Doc): Doc | undefined {
    const last = this.known.get(Store.fileName(theirs.pdfPath))?.text
    const seen = [...new Set([...this.past.values(), last])].flatMap((text) => {
      const doc = text && parse(text, '')
      return doc && doc.pdfPath === theirs.pdfPath && (doc.saves || text === last) && saw(theirs, doc) ? [doc] : []
    })
    const latest = (list: Doc[]): Doc | undefined =>
      list.filter((x) => !list.some((y) => saw(y, x) && !saw(x, y))).reduce<Doc | undefined>((m, x) => {
        if (m) merge(m, x, latest(list.filter((y) => [m, x].every((d) => saw(d, y) && !saw(y, d)))))
        return m ?? structuredClone(x)
      }, undefined)
    return latest(seen)
  }

  /** 把这里的一份另存在旁边。名字和同步盘另存的一样，打开时会合进去。 */
  aside(doc: Doc, run: string): Promise<void> {
    const name = Store.fileName(doc.pdfPath)
    return this.use(async () => {
      await this.unload()
      await replace(join(this.dir, name.replace(/\.json$/, ` ${run}.json`)), write(doc))
      this.waiting.delete(name)
    })
  }

  /** 合进来以后，那几份移进备份；left 是有的没能合进来。 */
  retire(pdfPath: string, strays: { name: string; left: boolean }[]): Promise<void> {
    const dir = backupOf(this.dir, Store.fileName(pdfPath))
    return this.use(async () => {
      await mkdir(dir, { recursive: true })
      for (const { name, left } of strays) {
        const at = await stat(join(this.dir, name)).catch(absent)
        if (at) await rename(join(this.dir, name), join(dir, `${stamp(at.mtime)}${left ? ONLY : OTHER}.json`))
      }
    })
  }

  /** 把这里的一份放进备份。 */
  stash(doc: Doc): Promise<unknown> {
    const dir = backupOf(this.dir, Store.fileName(doc.pdfPath))
    return this.use(async () => {
      await mkdir(dir, { recursive: true })
      await replace(join(dir, `${stamp()}${ONLY}.json`), write(doc))
    })
  }

  /** PDF 改过名，记录还在原来的名字下面：原来的那个文件没有了，而内容一样，或者只是同一个名字换了写法。记录跟着改名。 */
  async adopt(root: string, pdfPath: string): Promise<Doc | null> {
    const at = (p: string) => stat(join(root, p)).catch(() => null)
    const here = await at(pdfPath)
    const pdf = sha256(await readFile(join(root, pdfPath)))
    let best: { n: string; doc: Doc; size: number } | null = null
    for (const n of await records(this.dir)) {
      const text = await readFile(join(this.dir, n), 'utf8').catch(() => '')
      const doc = trouble(text) ? null : parse(text, '')
      if (!doc?.pdfPath || (doc.main && !(await at(doc.main)))) continue
      const was = await at(doc.pdfPath)
      if (was && (was.ino !== here?.ino || was.dev !== here.dev)) continue
      if (doc.pdfPath.normalize() !== pdfPath.normalize() && !doc.versions.some((v) => v.pdf === pdf)) continue
      // 不止一篇对得上时，要内容多的
      if (!best || text.length > best.size) best = { n, doc, size: text.length }
    }
    if (!best) return null
    const { n, doc } = best
    const name = Store.fileName(pdfPath)
    if (n !== name) await rename(join(this.dir, n), join(this.dir, name))
    await replace(join(this.dir, name), write({ ...doc, pdfPath, name: basename(pdfPath).replace(/\.pdf$/i, '') }))
    await rename(backupOf(this.dir, n), backupOf(this.dir, name)).catch(() => {})
    return this.load(pdfPath)
  }

  /** 最近一份好的备份和它的时间；自己的都不行，才用别处写的。 */
  recall(pdfPath: string): Promise<{ doc: Doc; at: number } | null> {
    const name = Store.fileName(pdfPath)
    const dir = backupOf(this.dir, name)
    return this.use(async () => {
      const kept = (await records(dir)).map((n) => ({ file: join(dir, n), at: stampOf(n), other: isOther(n) }))
      // 写好了还没有换上就断了电的，比备份新
      const left = (await list(this.dir)).filter((n) => n.startsWith(`${name}.`) && n.endsWith('.tmp')).map((n) => join(this.dir, n))
      const drafts = await Promise.all(left.map(async (file) => ({ file, at: (await stat(file)).mtimeMs, other: false })))
      for (const { file, at } of [...kept, ...drafts].sort((a, b) => Number(a.other) - Number(b.other) || b.at - a.at))
        try {
          return { doc: parse(await readFile(file, 'utf8'), ''), at }
        } catch {}
      return null
    })
  }

  /** 收拾写好还没换上就被关掉时留下的。记录读得懂才能收拾，坏了要靠它们；doc 里没有见过的，和同步盘另存的一样合进来。 */
  tidy(doc: Doc): Promise<void> {
    const name = Store.fileName(doc.pdfPath)
    return this.use(async () => {
      for (const file of await leftovers(this.dir, (n) => n === brief(name))) {
        const text = await readFile(file, 'utf8')
        if (!trouble(text) && !saw(doc, parse(text, ''))) await rename(file, join(this.dir, name.replace(/\.json$/, ` ${file.slice(-12, -4)}.json`)))
        else await remove(file)
      }
      for (const file of await leftovers(join(this.dir, 'objects'), isHash)) await remove(file)
    })
  }

  /** 这篇论文还有记录留在别处、没能搬过来时报错，除非这里的就是接着它改的。 */
  async complete(pdfPath: string): Promise<void> {
    const name = Store.fileName(pdfPath)
    const side = async (dir: string) => ({ doc: parse(await readFile(join(dir, name), 'utf8'), ''), at: (await stat(join(dir, name))).mtimeMs })
    for (const { dir, err } of this.left) {
      if (!existsSync(join(dir, name))) continue
      const [here, there] = await Promise.all([side(this.dir), side(dir)]).catch(() => [])
      const later = here && there && here.doc.versions[0].id === there.doc.versions[0].id && saw(here.doc, there.doc) && (there.doc.saves || here.at >= there.at)
      if (!later) throw err
    }
  }

  /** 这里没有这篇论文的记录，但不是没有做过：旧文件夹里的没能补过来，或者有内容却一份记录也没有，还没有同步完。 */
  async headless(pdfPath: string): Promise<boolean> {
    if (basename(this.dir) === FOLDER && existsSync(join(dirname(this.dir), OLD, Store.fileName(pdfPath)))) return true
    return !this.left.length && !(await records(this.dir)).length && !!(await objects(this.dir)).length
  }

  /** 磁盘上的记录不是这里上次读到或写下的那份时，它现在的样子：别的 Mac 改过，或者坏了。 */
  private async foreign(name: string): Promise<Known | null> {
    const file = join(this.dir, name)
    const now = await stat(file).catch(() => null)
    const was = this.known.get(name)
    if (!now || (was && now.size === was.size && now.mtimeMs === was.mtimeMs)) return null
    const text = await readFile(file, 'utf8')
    return text === was?.text ? null : { text, size: now.size, mtimeMs: now.mtimeMs }
  }

  /** 磁盘上有这篇论文的记录，而且是读得懂的。 */
  holds(pdfPath: string): boolean {
    const name = Store.fileName(pdfPath)
    return this.known.has(name) && existsSync(join(this.dir, name))
  }

  /** 这里的都已经存下。 */
  saved(pdfPath: string): boolean {
    return !this.waiting.has(Store.fileName(pdfPath))
  }

  /** 这篇论文在别处改过，而这里的都已经存下。 */
  async changed(pdfPath: string): Promise<boolean> {
    const name = Store.fileName(pdfPath)
    await this.saving.get(name)?.catch(() => {})
    return this.use(async () => !this.waiting.has(name) && !!(await this.foreign(name)))
  }

  /** 存下一篇论文的记录。磁盘上是别的 Mac 写的一份时，留好备份，合到一起再存。 */
  save(doc: Doc, meet: Meet = async () => ({ doc, left: true })): Promise<void> {
    const name = Store.fileName(doc.pdfPath)
    this.waiting.set(name, write(doc))
    const work = async () => {
      for (;;) {
        const other = await this.use(() => this.settle(name))
        if (!other) return
        const now = await meet(other.theirs, other.was)
        // 有的只在那一份里，不和合好了的一起轮换掉
        if (now.left) await this.use(() => rename(other.copy, other.copy.replace(/(\.only)?\.other\.json$/, `${ONLY}.json`))).catch(() => {})
        this.waiting.set(name, write(now.doc))
        this.known.set(name, other.now)
        this.used(other.now.text)
      }
    }
    const next = (this.saving.get(name) ?? Promise.resolve()).catch(() => {}).then(work)
    this.saving.set(name, next)
    return next
  }

  /** 磁盘上的记录现在的大小和时间。 */
  private look(name: string): Promise<string> {
    return stat(join(this.dir, name)).then(({ size, mtimeMs }) => `${size} ${mtimeMs}`, () => '')
  }

  private async settle(name: string): Promise<Other | null> {
    const data = this.waiting.get(name)
    if (data === undefined) return null
    const file = join(this.dir, name)
    await this.stand()
    await this.unload()
    for (let tries = 5; ; tries--) {
      const seen = await this.look(name)
      const other = await this.backup(name)
      if (other) return other
      try {
        const { size, mtimeMs } = await replace(file, data, async () => tries < 1 || (await this.look(name)) === seen)
        // 刚换上又被换掉了：那边写的时候没有见过这一份。有的磁盘报的时间会变，要看内容
        if (tries > 0 && (await this.look(name)) !== `${size} ${mtimeMs}` && ![data, null].includes(await read(file))) continue
        this.known.set(name, { text: data, size, mtimeMs })
        this.used(data)
        if (this.waiting.get(name) === data) this.waiting.delete(name)
        return null
      } catch (err) {
        // 写的时候别的 Mac 又存过一次，重新看过再写
        if (!(err instanceof Stale)) throw err
      }
    }
  }

  /** 盖掉记录之前先留一份：打开论文后的第一次，之后每小时一次；别处写的每次都留。留下的是别处写的一份好的时，把它交回来。 */
  private async backup(name: string): Promise<Other | null> {
    const now = await this.foreign(name)
    const other = now && !this.past.has(sha256(now.text)) ? now : null
    if (!other && Date.now() - (this.copied.get(name) ?? 0) < HOUR) return null
    try {
      const data = other?.text ?? (await read(join(this.dir, name)))
      if (data === null) return null
      let theirs: Doc | null = null
      if (other)
        try {
          theirs = parse(data, '')
        } catch (err) {
          if (err instanceof Newer) throw err
        }
      const dir = backupOf(this.dir, name)
      await mkdir(dir, { recursive: true })
      const have = (await records(dir)).sort()
      const format = Number(/^\{"format":(\d+)/.exec(data)?.[1] ?? 1)
      let copy = have.at(-1)
      if (!copy || (await read(join(dir, copy))) !== data) {
        copy = `${stamp()}${format < FORMAT ? `.f${format}` : ''}${other ? OTHER : ''}.json`
        await replace(join(dir, copy), data)
        for (const n of spare([...have, copy])) await rm(join(dir, n), { force: true })
      }
      this.copied.set(name, Date.now())
      return theirs && other && { theirs, was: this.base(theirs), now: other, copy: join(dir, copy) }
    } catch (err) {
      // 别处写的没有留成，就不能盖掉；自己的没有留成，不耽误存新的
      if (other) throw err
      log('app', 'backup', { name }, { error: String(err) })
      return null
    }
  }

  /** 等写完。返回是不是都写下了。 */
  async flush(): Promise<boolean> {
    await Promise.allSettled(this.saving.values())
    return !this.waiting.size
  }
}
