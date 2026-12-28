import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, constants, copyFile, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { tr } from '../shared/i18n'
import { uncommented } from '../shared/text'

/** 一个文件写好时的大小和时间，之后对不上就是别处改过。 */
export interface Mark {
  size: number
  mtimeMs: number
}

/** 写进去的内容真正落到磁盘上才算完。 */
export async function flushed(file: string): Promise<void> {
  // 复制来的只读文件也要能落盘
  const f = await open(file, 'r')
  try {
    await f.sync()
  } finally {
    await f.close()
  }
}

/** 文件名最多 255 个字，有的磁盘按字节算：太长的去掉中间一段，写的时候后面才接得上。 */
export const brief = (name: string) => (Buffer.byteLength(name) > 240 ? name.slice(0, 40).replace(/[\ud800-\udbff]$/, '') + name.slice(-20).replace(/^[\udc00-\udfff]/, '') : name)

/** 在 file 旁边写好一份，还没有换上。like 的权限和标签照样带上。 */
async function draft(file: string, data: string | Uint8Array, like?: string | null): Promise<{ half: string; mark: Mark }> {
  const half = join(dirname(file), `${brief(basename(file))}.${randomUUID().slice(0, 8)}.tmp`)
  try {
    // 磁盘满了的，要说得出来
    if (like) await promisify(execFile)('/bin/cp', ['-p', like, half]).catch((err) => Promise.reject(/No space left/.test(err.stderr) ? Object.assign(err, { code: 'ENOSPC' }) : err))
    const f = await open(half, 'w')
    try {
      await f.writeFile(data)
      await f.sync()
      const { size, mtimeMs } = await f.stat()
      return { half, mark: { size, mtimeMs } }
    } finally {
      await f.close()
    }
  } catch (err) {
    await drop(half)
    throw err
  }
}

const drop = (half: string) =>
  rm(half, { force: true }).catch(async () => {
    // 连同“不能删除”的规则一起抄来了
    for (const rule of [['-N'], ['+a', `${userInfo().username} allow delete`]]) await promisify(execFile)('/bin/chmod', [...rule, half]).catch(() => {})
    await rm(half, { force: true }).catch(() => {})
  })

const DRAFT = /\.[0-9a-f]{8}\.tmp$/
const STARTED = Date.now() - process.uptime() * 1000

/** 写好还没换上就被关掉、断了电，留在 dir 里的；ours 看它是哪个文件的。这次启动以后的可能还在用，不算。 */
export async function leftovers(dir: string, ours: (name: string) => boolean, before = STARTED): Promise<string[]> {
  const names = (await readdir(dir).catch(() => [])).filter((n) => DRAFT.test(n) && ours(n.replace(DRAFT, '')))
  const at = await Promise.all(names.map((n) => stat(join(dir, n)).then((s) => (s.isFile() ? s.ctimeMs : Infinity), () => Infinity)))
  return names.filter((_, i) => at[i] < before).map((n) => join(dir, n))
}

async function swap(half: string, file: string): Promise<void> {
  try {
    await rename(half, file)
  } catch (err) {
    await drop(half)
    throw err
  }
  // 改名也要落盘；有的磁盘不支持
  const dir = await open(dirname(file), 'r').catch(() => null)
  await dir?.sync().catch(() => {})
  await dir?.close()
}

/** 换掉一个文件：先写在旁边，落盘以后才改名换上。断电、拔掉硬盘或磁盘满了，原来的那份还在。still 在换上之前再看一眼，不对就不换。 */
export async function replace(file: string, data: string | Uint8Array, still = async () => true): Promise<Mark> {
  const { half, mark } = await draft(file, data)
  if (!(await still())) {
    await drop(half)
    throw new Stale()
  }
  await swap(half, file)
  return mark
}

/** 删掉一个文件，没有也不要紧。exFAT 上刚建好的文件，macOS 只认当时的写法，列出来的名字却可能是另一种，删了还在。 */
export async function remove(file: string): Promise<void> {
  await rm(file, { force: true })
  if (existsSync(file)) await rm(file.normalize(), { force: true })
}

const canWrite = (path: string) => access(path, constants.W_OK).then(() => true, () => false)

/** 要换掉的一个文件；was 是看过的内容，为空时原来没有。 */
export interface Rewrite {
  file: string
  data: Uint8Array
  was: Buffer | null
}

/** 看过以后又有别人写过，再换就会盖掉没有见过的内容。 */
export class Stale extends Error {}

/** 磁盘满了，没有存下。 */
export const full = (name: string) => new Error(tr(`Couldn’t save “${name}”: the disk is full`, `无法保存“${name}”：磁盘已满`, `無法儲存「${name}」：磁碟已滿`))

/** 写不进去时怎么说。 */
export const failed = (file: string, err?: any) => (err?.code === 'ENOSPC' ? full(basename(file)) : new Error(tr(`Couldn’t write “${basename(file)}”`, `无法写入“${basename(file)}”`, `無法寫入「${basename(file)}」`)))

/** 换掉用户自己的几个文件：全都写好了才一起换上，有一个写不了就都不动。是替身的，换它指着的那个。 */
export async function rewrite(files: Rewrite[]): Promise<void> {
  const refuse = (file: string) => (err: any) => Promise.reject(failed(file, err))
  const check = async ({ file, was }: Rewrite) => {
    const now = await readFile(file).catch(absent).catch(refuse(file))
    if (was && now ? !was.equals(now) : was || now) throw new Stale(failed(file).message)
  }
  const ready: (Rewrite & { half: string | null })[] = []
  try {
    for (const x of files)
      try {
        const real = await realpath(x.file).catch(absent)
        const file = real ?? x.file
        // 替身指着的磁盘没有接上：换成普通文件就再也接不回去
        if (!real && (await lstat(file).catch(absent))) throw failed(file)
        if (real) await access(real, constants.W_OK)
        else await mkdir(dirname(file), { recursive: true })
        // 文件夹里不能添文件时，只好直接改
        ready.push({ ...x, file, half: !real || (await canWrite(dirname(real))) ? (await draft(file, x.data, real)).half : null })
      } catch (err) {
        throw failed(x.file, err)
      }
    for (const x of ready) await check(x)
    while (ready.length) {
      const [{ file, data, half }] = ready
      await check(ready[0])
      ready.shift()
      const done = half && (await swap(half, file).then(() => true, (err) => /^(EACCES|EPERM)$/.test(err.code) ? false : refuse(file)(err)))
      // 不许替换、却可以写的，也直接改
      if (!done) await writeFile(file, data).catch(refuse(file))
    }
  } finally {
    for (const { half } of ready) if (half) await drop(half)
  }
}

// TeX 文件不一定是 UTF-8，旧的可能是 Latin-1 或 GBK，也可能只混进了几个别的字节。
// 不是 UTF-8 的每个字节换成一个平时不用的字符，U+EE80 到 U+EEFF，写回去还是原来的字节。
const RAW = 0xee00
export const ODD = /[\uee80-\ueeff]/

/** 从 i 起合 UTF-8 的一个字有几个字节，不合时为 0。 */
function width(data: Buffer, i: number): number {
  const a = data[i]
  const b = data[i + 1]
  const n = a < 0x80 ? 1 : a < 0xc2 ? 0 : a < 0xe0 ? 2 : a < 0xf0 ? 3 : a < 0xf5 ? 4 : 0
  for (let k = 1; k < n; k++) if ((data[i + k] & 0xc0) !== 0x80) return 0
  return (a === 0xe0 && b < 0xa0) || (a === 0xed && b > 0x9f) || (a === 0xf0 && b < 0x90) || (a === 0xf4 && b > 0x8f) ? 0 : n
}

function raw(data: Buffer): string {
  const wide = new Uint16Array(data.length)
  for (let i = 0; i < data.length; i++) wide[i] = data[i] < 0x80 ? data[i] : RAW + data[i]
  return Buffer.from(wide.buffer).toString('utf16le')
}

export function decode(data: Buffer): string {
  const text = data.toString('utf8')
  if (!text.includes('\ufffd') && !ODD.test(text)) return text
  let [good, bad] = [0, 0]
  for (let i = 0, n = 0; i < data.length; i += n || 1) if (!(n = width(data, i))) bad++; else if (n > 1) good++
  // 多数都不合的，是另一种编码；碰巧合上的几个也不算
  if (bad > good) return raw(data)
  let [out, from] = ['', 0]
  for (let i = 0, n = 0; i < data.length; i += n || 1) {
    n = width(data, i)
    // 本来就用了这几个字符的，也照字节存
    if (n && !(data[i] === 0xee && (data[i + 1] === 0xba || data[i + 1] === 0xbb))) continue
    out += data.toString('utf8', from, i) + raw(data.subarray(i, i + (n || 1)))
    from = i + (n || 1)
  }
  return out + data.toString('utf8', from)
}

export function encode(text: string): Buffer {
  if (!ODD.test(text)) return Buffer.from(text)
  // 这些字符的低八位就是原来的字节
  return Buffer.concat(text.split(/([\uee80-\ueeff]+)/).map((s, i) => Buffer.from(s, i % 2 ? 'latin1' : 'utf8')))
}

const ACCENTS: Record<string, string> = { '\u0300': '`', '\u0301': "'", '\u0302': '^', '\u0303': '~', '\u0304': '=', '\u0306': 'u ', '\u0307': '.', '\u0308': '"', '\u030a': 'r ', '\u030b': 'H ', '\u030c': 'v ', '\u0323': 'd ', '\u0327': 'c ', '\u0328': 'k ' }
const LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', ı: 'i', '…': 'ldots' }
const MARKS: Record<string, string> = { '–': '--', '—': '---', '‘': '`', '’': "'", '“': '``', '”': "''", '\u00a0': '~' }

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0
/** 另一种编码的字节比 UTF-8 的字多出几个。 */
const odds = (text: string) => count(text, /[\uee80-\ueeff]/g) - count(text, /[^\0-\x7f\uee80-\ueeff]/gu)
const ENCODING = /\\(?:usepackage|RequirePackage)\s*\[([^\]]*)\]\s*\{[^{}]*\binputenc\b[^{}]*\}|\\inputencoding\s*\{([^{}]*)\}/g

/** 往 name 里添的字不能存成 UTF-8 时，是从哪个文件看出来的。它自己全是 ASCII 时看整篇论文：先看声明的，再看别的文件。 */
export function foreign(texts: Record<string, string>, name: string): string | undefined {
  const own = texts[name] ?? ''
  if (/[^\0-\x7f]/.test(own)) return odds(own) > 0 ? name : undefined
  const all = Object.entries(texts).filter(([p]) => !/\.(?:bib|bbl)$/i.test(p))
  const said = all.flatMap(([p, t]) => [...uncommented(t).matchAll(ENCODING)].map((m) => ({ p, as: m[1] ?? m[2] })))
  if (said.length) return said.some(({ as }) => /utf-?8/i.test(as)) ? undefined : said[0].p
  const rest = all.map(([p, t]) => ({ p, n: odds(t) }))
  return rest.reduce((n, x) => n + x.n, 0) > 0 ? rest.reduce((a, b) => (b.n > a.n ? b : a)).p : undefined
}

/** 另一种编码的文件里写不进去的字，每个列一次。 */
export const strays = (text: string): string => [...new Set(text.match(/[^\0-\x7f\uee80-\ueeff]/gu))].slice(0, 12).join(' ')

/** 往另一种编码的文件里添的字，写成 TeX 的，不管哪种编码都读得懂。 */
export const fit = (text: string): string =>
  text.normalize('NFC').replace(/[\u00a0-\u2026]/g, (c) => {
    if (MARKS[c]) return MARKS[c]
    if (LETTERS[c]) return `{\\${LETTERS[c]}}`
    const [letter, mark, more] = c.normalize('NFD')
    return ACCENTS[mark] && !more ? `{\\${ACCENTS[mark]}${letter}}` : c
  })

/** 一个文件最后写下的时间，没有时为 0。 */
export const written = (file: string): Promise<number> => stat(file).then((s) => s.mtimeMs, () => 0)

/** 替身都走到底，真正在哪里；还没有的，看它会建在哪里。 */
export const landing = (at: string): Promise<string> => realpath(at).catch(async () => (dirname(at) === at ? at : join(await landing(dirname(at)), basename(at))))

export const readTex = async (file: string): Promise<string> => decode(await readFile(file))

/** 没有这个文件时为空。别的原因读不了要报错，不能当作没有。 */
export const absent = (err: NodeJS.ErrnoException): null => {
  if (err.code === 'ENOENT') return null
  throw err
}

export const read = (file: string): Promise<string | null> => readFile(file, 'utf8').catch(absent)

/** 读一份 JSON，没有时为空。好的顺便另存一份；坏了就换回那一份，坏的改名留着。 */
export async function readSafely(file: string): Promise<object | null> {
  const spare = file.replace(/\.json$/, '.backup.json')
  const text = await readFile(file, 'utf8').catch((err) => (err.code === 'ENOENT' ? null : ''))
  if (text === null) return null
  const parsed = (text: string | null) => {
    try {
      const data = JSON.parse(text ?? '')
      return typeof data === 'object' ? data : null
    } catch {
      return null
    }
  }
  const last = await read(spare).catch(() => null)
  const good = parsed(text)
  if (good) {
    if (last !== text) await replace(spare, text).catch(() => {})
    return good
  }
  const old = parsed(last)
  const broken = file.replace(/\.json$/, '.broken.json')
  // 换回来的也要写下，不然下次打开时就没有了
  if (old) await copyFile(file, broken).then(() => replace(file, last!)).catch(() => {})
  else await rename(file, broken).catch(() => {})
  return old
}
