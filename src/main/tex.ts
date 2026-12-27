import { type Stats, existsSync } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, readFile, readdir, readlink, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { many, tr } from '../shared/i18n'
import { ENGINES, type Engine, type Rect } from '../shared/types'
import { encode, readTex } from './disk'
import { handy, run, which } from './env'
import { CACHE, OLD_CACHE } from './home'
import { log } from './log'

const AUX =
  /\.(aux|log|out|toc|lof|lot|blg|bcf|fls|fdb_latexmk|synctex\.gz|synctex|nav|snm|vrb|run\.xml|xdv|dvi|idx|ilg|ind|thm|loe|acn|acr|alg|glg|glo|gls|ist)$/i
const SKIP_DIR = /^(node_modules|__pycache__|venv|build|out|_minted.*)$/i
const MINTED = /^_minted/i
/** 文件多，编译又不会写的。 */
const HEAVY = /^(node_modules|__pycache__|venv)$/i
const LIMIT = 20000

const posix = (p: string) => p.split('\\').join('/')

export async function walk(root: string, visit: (rel: string) => void, maxDepth = 8): Promise<void> {
  let count = 0
  const go = async (dir: string, depth: number): Promise<void> => {
    let items
    try {
      items = await readdir(join(root, dir), { withFileTypes: true })
    } catch {
      return
    }
    for (const it of items) {
      if (it.name.startsWith('.') || ++count > LIMIT) continue
      const rel = dir ? `${dir}/${it.name}` : it.name
      if (it.isDirectory()) {
        if (depth < maxDepth && !SKIP_DIR.test(it.name)) await go(rel, depth + 1)
      } else if (it.isFile() || it.isSymbolicLink()) visit(rel)
    }
  }
  await go('', 0)
}

const strip = (s: string) => s.replace(/(^|[^\\])%[^\n]*/g, '$1')

const tokens = (s: string) => new Set(s.toLowerCase().match(/[a-z]{4,}|[\u4e00-\u9fff]{2}/g) ?? [])

/** 主文件：同名优先，否则取正文与 PDF 最接近的 \documentclass 文件。 */
export async function findMain(root: string, pdfPath: string): Promise<string | null> {
  const beside = pdfPath.replace(/\.pdf$/i, '.tex')
  if (await isMain(join(root, beside))) return beside
  const mains = await listMains(root)
  const same = mains.find((m) => basename(m).replace(/\.[^.]+$/, '') === basename(pdfPath).replace(/\.pdf$/i, ''))
  if (same) return same
  if (!mains.length) return null
  const pdftotext = await handy('pdftotext')
  if (!pdftotext) return mains.length === 1 ? mains[0] : null
  const { out } = await run(pdftotext, ['-l', '6', join(root, pdfPath), '-'], root, 20000)
  const want = tokens(Buffer.from(out, 'latin1').toString('utf8'))
  let best: string | null = null
  let bestScore = 0
  for (const m of mains) {
    const files = await collect(root, m, undefined, true)
    const have = tokens(Object.values(files).join('\n'))
    let hit = 0
    for (const t of want) if (have.has(t)) hit++
    const score = want.size ? hit / want.size : 0
    if (score > bestScore) {
      bestScore = score
      best = m
    }
  }
  return bestScore > 0.5 ? best : null
}

const isMain = async (file: string) => /\\documentclass/.test(strip(await readFile(file, 'utf8').catch(() => '')))

export async function listMains(root: string): Promise<string[]> {
  const texs: string[] = []
  await walk(root, (p) => /\.(tex|ltx)$/i.test(p) && texs.push(p))
  const hit = await Promise.all(texs.slice(0, 400).map((t) => isMain(join(root, t))))
  return texs.filter((_, i) => hit[i]).sort()
}

/** 文件夹里可以引用的文件，不含编译产生的；离得近的在前。 */
export async function projectFiles(root: string): Promise<string[]> {
  const out: string[] = []
  await walk(root, (p) => !AUX.test(p) && out.push(p))
  const depth = (p: string) => p.split('/').length
  return out.sort((a, b) => depth(a) - depth(b) || a.localeCompare(b, 'zh', { numeric: true }))
}

export const unread = (rel: string) => new Error(tr(`Couldn’t read “${rel}”`, `无法读取“${rel}”`, `無法讀取「${rel}」`))

/** 读一个源文件，没有时为空。在那里却读不出来的要报错：当作没有的话，会以为它被删掉了。 */
export async function readSource(root: string, rel: string): Promise<string | null> {
  const file = join(root, rel)
  try {
    return await readTex(file)
  } catch {
    const there = await stat(file).then((s) => s.isFile(), (err) => /^(EACCES|EPERM|EIO|EBUSY|ETIMEDOUT)$/.test(err.code))
    if (there) throw unread(rel)
    return null
  }
}

/** 只差大小写、其实是同一个文件的两个名字。 */
export async function twin(root: string, names: string[], rel: string): Promise<boolean> {
  const plain = (p: string) => p.normalize().toLowerCase()
  const other = names.find((p) => plain(p) === plain(rel))
  if (!other) return false
  const [a, b] = await Promise.all([other, rel].map((p) => stat(join(root, p)).catch(() => null)))
  return !!a && a.dev === b?.dev && a.ino === b.ino
}

/** 要经过的替身，指着的地方现在不在，多半是磁盘没有接上。记录坏了才会有完整路径，那不是这个文件夹里的。 */
export async function severed(root: string, rel: string): Promise<boolean> {
  if (isAbsolute(rel)) return true
  for (let p = rel; p !== '.' && basename(p) !== '..'; p = dirname(p)) {
    const at = join(root, p)
    if ((await lstat(at).catch(() => null))?.isSymbolicLink() && !(await stat(at).catch(() => null))) return true
  }
  return false
}

/**
 * 从主文件出发收集它实际用到的源文件。
 * inputs 是编译时读到的，路径由命令拼成的、放在文件夹之外的都靠它找到；还没编译过时先收下所有可能的。
 * easy 时读不出来的跳过。
 */
export async function collect(root: string, main: string, inputs?: string[], easy = false): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const read = new Set(inputs)
  const base = dirname(main) === '.' ? '' : dirname(main)
  let unresolved = false
  const visit = async (rel: string, maybe = easy): Promise<boolean> => {
    if ((rel.startsWith('..') && !read.has(rel)) || isAbsolute(rel)) return false
    if (rel in out || (await twin(root, Object.keys(out), rel))) return true
    const text = await readSource(root, rel).catch((err) => {
      if (maybe) return null
      throw err
    })
    if (text === null) return false
    out[rel] = text
    const code = strip(text)
    const here = dirname(rel) === '.' ? '' : dirname(rel)
    const tryAll = async (name: string, exts: string[], required: boolean) => {
      const clean = name.trim().replace(/^"|"$/g, '')
      if (!clean) return
      if (/[\\#]/.test(clean)) {
        if (required) unresolved = true
        return
      }
      for (const dir of new Set([base, here]))
        for (const ext of extname(clean) && exts.includes(extname(clean)) ? [''] : exts)
          if (await visit(posix(normalize(join(dir, clean + ext))), maybe)) return
    }
    for (const m of code.matchAll(/\\(?:input|include|subfile|subfileinclude|includestandalone)\*?\s*(?:\[[^\]]*\])?\{([^{}]+)\}/g))
      await tryAll(m[1], ['.tex', '.ltx', '.tikz', '.bbl', ''], true)
    for (const m of code.matchAll(/\\input\s+([^\s{}\\]+)/g)) await tryAll(m[1], ['.tex', ''], true)
    for (const m of code.matchAll(/\\(?:sub)?import\*?\s*\{([^{}]*)\}\s*\{([^{}]+)\}/g))
      await tryAll(join(m[1], m[2]), ['.tex', ''], true)
    for (const m of code.matchAll(/\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\{([^{}]+)\}/g))
      for (const b of m[1].split(',')) await tryAll(b, ['.bib'], false)
    for (const m of code.matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\{([^{}]+)\}/g))
      for (const b of m[1].split(',')) await tryAll(b, ['.sty'], false)
    for (const m of code.matchAll(/\\(?:documentclass|LoadClass)\s*(?:\[[^\]]*\])?\{([^{}]+)\}/g)) await tryAll(m[1], ['.cls'], false)
    return true
  }
  await visit(main)
  for (const p of read) await visit(p)
  if (unresolved && !inputs) {
    const more: string[] = []
    await walk(join(root, base), (p) => /\.(tex|ltx|tikz)$/i.test(p) && more.push(p))
    for (const p of more.slice(0, 300)) await visit(base ? `${base}/${p}` : p, true)
  }
  return out
}

/** 用 \includeonly 只排其中几章。 */
export const limited = (sources: Record<string, string>) => Object.values(sources).some((t) => /\\(?:includeonly|excludeonly)(?![a-zA-Z@])/.test(strip(t)))

export function guessEngine(main: string, producer: string): Engine {
  const magic = /%\s*!TEX\s+(?:TS-)?program\s*=\s*(\w+)/i.exec(main)?.[1]?.toLowerCase()
  if (magic === 'xelatex' || magic === 'lualatex' || magic === 'pdflatex') return magic
  if (/xdvipdfmx/i.test(producer)) return 'xelatex'
  if (/luatex/i.test(producer)) return 'lualatex'
  if (/pdftex/i.test(producer)) return 'pdflatex'
  if (/\{(fontspec|xeCJK|unicode-math|polyglossia)\}|\{ctex(art|rep|book)\}|\{ctex\}/.test(main)) return 'xelatex'
  return 'pdflatex'
}

export function pdfProducer(pdf: Buffer): string {
  const s = pdf.toString('latin1')
  return /xdvipdfmx|pdfTeX|LuaTeX|LuaHBTeX/i.exec(s)?.[0] ?? ''
}

const above = (p: string) => /^(?:\.\.\/)*/.exec(p)![0].length / 3

/** 源文件用 ../ 引用到文件夹之外几层。 */
export function climb(main: string, sources: Record<string, string>): number {
  let most = 0
  for (const [p, text] of Object.entries(sources))
    if (!p.endsWith('.bib')) for (const m of text.matchAll(/(?<![.\w])\.\.(?:\/\.\.)*(?![.\w])/g)) most = Math.max(most, m[0].split('/').length)
  return Math.min(6, Math.max(0, most - (main.split('/').length - 1), ...Object.keys(sources).map(above)))
}

const segments = (root: string) => root.split('/').filter(Boolean)

/** 镜像中与原文件夹对应的位置。引用到上级时，上级各层也按原名排好。 */
function mirrorOf(key: string, root: string, up: number, cache = CACHE): string {
  const s = segments(root)
  const n = Math.min(up, s.length - 1)
  return join(cache, 'build', n ? `${key}.${n}` : key, ...s.slice(s.length - n))
}

/** over 时连以前建的文件夹也换掉。 */
const link = async (target: string, at: string, over = false) => {
  const st = await lstat(at).catch(() => null)
  if (st?.isSymbolicLink()) {
    if ((await readlink(at)) === target) return
    await rm(at)
  } else if (st?.isFile() || (st && over)) await rm(at, { recursive: true, force: true })
  else if (st) return
  await symlink(target, at).catch(() => {})
}

/** 文件夹之外的源文件也写成副本：沿途各层换成真实的目录，其余内容仍是链接。 */
async function outside(root: string, dir: string, sources: Record<string, string>): Promise<void> {
  const own = new Set<string>()
  for (const p of Object.keys(sources)) if (above(p)) for (let d = dirname(p); basename(d) !== '..'; d = dirname(d)) own.add(d)
  for (const d of [...own].sort((a, b) => a.length - b.length)) {
    await real(join(dir, d))
    for (const name of await readdir(join(root, d)).catch(() => [])) {
      const p = `${d}/${name}`
      if (!name.startsWith('.') && !own.has(p) && !(p in sources)) await link(join(root, p), join(dir, p))
    }
  }
}

/** 文件夹之外的同级内容用链接指回原处。 */
async function surround(root: string, dir: string, up: number): Promise<void> {
  const n = Math.min(up, segments(root).length - 1)
  for (let i = 1, from = root, to = dir; i <= n; i++) {
    const inner = basename(from)
    from = dirname(from)
    to = dirname(to)
    await mkdir(to, { recursive: true })
    const names = await readdir(from).catch(() => [])
    for (const name of names) if (!name.startsWith('.') && name !== inner) await link(join(from, name), join(to, name))
  }
}

/** 以前留下的链接会指回原文件夹，要写的地方先拿掉。 */
async function unlink(at: string): Promise<void> {
  if ((await lstat(at).catch(() => null))?.isSymbolicLink()) await rm(at)
}

/** 确保是真实的目录。 */
async function real(at: string): Promise<void> {
  const st = await lstat(at).catch(() => null)
  if (st && !st.isDirectory()) await rm(at)
  await mkdir(at, { recursive: true })
}

/** 编译自己会写的：文献，和插图换格式、画图时留下的。 */
const MADE = /(\.(bbl|md5|dpth|auxlock)|-eps-converted-to\.pdf|-figure\d+\.\w+)$/i
/** 旁边有同名的另一个文件时，编译也可能照着它重画，比如 plot.py 和 plot.pdf。 */
const DRAWN = /\.(pdf|e?ps|png|jpe?g|svg|mps)$/i
const stemOf = (name: string) => name.replace(/\.[^.]+$/, '')
/** 编译只读不写的。TeX 自己只能写文字，.eps、.svg 也可能是它写的。 */
const READ = /\.(pdf|png|jpe?g|gif|tiff?|bmp|webp|heic|jp2|otf|ttf|ttc|pf[abm]|tfm|vf|afm|zip|t?gz|7z|rar|mp4|mov|mp3|wav|docx?|pptx?|xlsx?|dta|rds|rdata|parquet|feather|sav)$/i

/** 在缓存目录建立镜像：图片等用链接指回原文件夹，源文件和编译会写的都是独立副本，编译产物不进入原文件夹。 */
async function mirror(root: string, dir: string, main: string, sources: Record<string, string>): Promise<void> {
  // 写入前确认都在缓存里
  const inside = async (at: string) => {
    await mkdir(at, { recursive: true })
    if (!(await realpath(at)).startsWith((await realpath(CACHE)) + sep)) throw new Error(tr('Couldn’t create the build folder', '无法建立编译目录', '無法建立編譯目錄'))
  }
  await inside(dir)
  const cwd = dirname(main) === '.' ? '' : dirname(main)
  const stem = stemOf(basename(main))
  const job = join(cwd, stem)
  const chapters = new Set(Object.keys(sources).map((p) => `${stemOf(p)}.aux`))
  /** 每次编译都重新写的。别的 .log、.aux 是论文要读的，比如 Stata 的结果和另一篇论文的编号。 */
  const made = (p: string) => p === `${job}.pdf` || chapters.has(p) || (AUX.test(p) && p.replace(AUX, '') === job)
  // 编译会写入这些目录，无论文件夹多大都不能用链接代替
  const own = new Set<string>()
  for (const p of [main, ...Object.keys(sources)]) for (let d = dirname(p); d !== '.'; d = dirname(d)) own.add(d)
  const said = Object.entries(sources).flatMap(([p, text]) => (p.endsWith('.bib') ? [] : text)).join('\n')
  const { dev } = await stat(dir)
  // 每份副本是照着哪一份做的。编译改写过的留着用，原来的变了才换
  const notes = join(dir, '.copied')
  // 0.7.4 及以前建的，里面的 .bbl 可能已经写空了
  if (!existsSync(notes)) {
    await rm(dir, { recursive: true, force: true })
    await inside(dir)
  }
  const before: Record<string, string> = await readFile(notes, 'utf8').then(JSON.parse).catch(() => ({}))
  const copies: Record<string, string> = {}
  // 文献库删掉了，做出来的 .bbl 也不再算数
  for (const p of Object.keys(before)) if (/\.bib$/i.test(p) && !(p in sources) && !existsSync(join(root, p))) for (const b of Object.keys(before)) if (/\.bbl$/i.test(b)) delete before[b]
  /** 同一个文件夹里的几个。Node 的复制会真的占地方，cp -c 在同一个磁盘上不占。 */
  const copy = async (rel: string, list: { p: string; st: Stats }[]) => {
    const fresh: typeof list = []
    await Promise.all(
      list.map(async (x) => {
        const at = join(dir, x.p)
        const old = await lstat(at).catch(() => null)
        copies[x.p] = `${x.st.size} ${x.st.mtimeMs}`
        if (before[x.p] === copies[x.p] && old?.isFile()) return
        if (old) await rm(at, { force: true, recursive: true })
        fresh.push(x)
      })
    )
    if (!fresh.length) return
    await run('/bin/cp', ['-c', ...fresh.map((x) => join(root, x.p)), join(dir, rel)], dir)
    await Promise.all(
      fresh.map(async ({ p, st: { mode, atimeMs, mtimeMs } }) => {
        const at = join(dir, p)
        // 时间也照原来的：编译靠它看哪个要重做
        const settle = async () => (await chmod(at, (mode & 0o777) | 0o600), await utimes(at, atimeMs / 1000, mtimeMs / 1000))
        try {
          await settle().catch(async () => {
            // 在访达里锁定的，复制出来也是锁定的
            await run('/usr/bin/chflags', ['nouchg', at], dir)
            await rm(at, { force: true })
            await copyFile(join(root, p), at)
            await settle()
          })
        } catch {
          delete copies[p]
        }
      })
    )
  }
  let count = 0
  /** 复制要占地方、论文里又没有写着名字的，一共复制多少。 */
  let room = 2e7
  const home = await realpath(root)
  /** 文件夹要不要逐个看里面的。文件太多的，论文里写着才看。 */
  const opens = async (name: string, p: string, depth: number) => {
    if (count < LIMIT && (said.includes(`${name}/`) || said.includes(`${name}}`))) return true
    return depth < 8 && !HEAVY.test(name) && count + (await readdir(join(root, p)).catch(() => [])).length < 6000
  }
  const go = async (rel: string, depth: number): Promise<void> => {
    let items
    try {
      items = await readdir(join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    const here = join(dir, rel)
    await real(here)
    // 指着的文件已经不在，留着的链接会让编译又写一个回去
    const names = new Set(items.map((x) => x.name))
    for (const x of await readdir(here, { withFileTypes: true })) if (x.isSymbolicLink() && !names.has(x.name)) await rm(join(here, x.name))
    // 论文自己能往主文件所在处和它下面写任何文件
    const writes = !cwd || own.has(rel) || `${rel}/`.startsWith(`${cwd}/`)
    const near = rel === cwd || own.has(rel) || MINTED.test(basename(rel))
    const twins = new Map<string, number>()
    for (const x of items) twins.set(stemOf(x.name), (twins.get(stemOf(x.name)) ?? 0) + 1)
    const redone = (name: string) => MADE.test(name) || (DRAWN.test(name) && twins.get(stemOf(name))! > 1)
    const written = (name: string) => redone(name) || (writes && !READ.test(name))
    /** 在另一个磁盘上的、在 iCloud 里还没有下载的，和源文件放在一起的、论文里写着名字的才都复制，别的只复制一些小的。 */
    const worth = (name: string, { dev: on, size, blocks }: Stats) => {
      if ((on === dev && (blocks || !size)) || (near && size < 1e6)) return true
      if (size < 1e6 && size <= room) return (room -= size) >= 0
      return size < 1e8 && (redone(name) || name.startsWith(`${stem}.`) || (!DRAWN.test(name) && said.includes(name)))
    }
    const files: { name: string; p: string; target: string; loose: boolean }[] = []
    for (const it of items) {
      const p = rel ? `${rel}/${it.name}` : it.name
      if (it.name.startsWith('.') && !/^\.?latexmkrc$/.test(it.name) && !own.has(p)) continue
      let target = join(root, p)
      let folder = it.isDirectory()
      if (it.isSymbolicLink() && !own.has(p)) {
        const [from, to] = await Promise.all([dirname(target), target].map((x) => realpath(x).catch(() => '')))
        folder = !!(await stat(to).catch(() => null))?.isDirectory()
        // 替身指着上级的会绕圈：指回镜像里的那一层
        if (folder && `${from}/`.startsWith(`${to}/`)) {
          folder = false
          if (`${to}/`.startsWith(`${home}/`)) target = join(dir, relative(home, to))
        }
      }
      if (own.has(p) || (folder && (await opens(it.name, p, depth)))) await go(p, depth + 1)
      else if (p in sources) continue
      else if (made(p)) await unlink(join(dir, p))
      else files.push({ name: it.name, p, target, loose: !folder && written(it.name) })
    }
    count += files.length
    for (let i = 0; i < files.length; i += 256) {
      const some = files.slice(i, i + 256)
      const stats = await Promise.all(some.map((x) => (x.loose ? stat(x.target).catch(() => null) : null)))
      // 链接会写到用户的文件上
      const copied = some.flatMap(({ name, p }, j) => (stats[j]?.isFile() && worth(name, stats[j]) ? { p, st: stats[j] } : []))
      const done = new Set(copied.map((x) => x.p))
      await Promise.all([copy(rel, copied), ...some.map((x) => done.has(x.p) || link(x.target, join(dir, x.p), true))])
    }
  }
  await go('', 0)
  for (const d of own) await inside(join(dir, d))
  // 用户删掉了的
  for (const p of Object.keys(before)) if (!(p in copies) && !(p in sources) && !(await lstat(join(root, p)).catch(() => null))) await rm(join(dir, p), { force: true }).catch(() => {})
  await writeFile(notes, JSON.stringify({ ...copies, ...Object.fromEntries(Object.keys(sources).map((p) => [p, ''])) }))
  await fill(dir, sources)
}

/** 写入源文件的副本，没有变的不动。 */
async function fill(dir: string, sources: Record<string, string>): Promise<void> {
  for (const [p, text] of Object.entries(sources)) {
    const f = join(dir, p)
    const data = encode(text)
    const st = await lstat(f).catch(() => null)
    if (st?.isSymbolicLink()) await rm(f)
    else if (st && (await readFile(f)).equals(data)) continue
    await mkdir(dirname(f), { recursive: true })
    await writeFile(f, data)
  }
}

export interface BuildResult {
  pdf: Buffer | null
  synctex: Buffer | null
  errors: string[]
  /** 编译时读到的源文件，相对文件夹的路径。 */
  inputs: string[]
  /** 其中 \includeonly 没有排的几章，TeX 只看了在不在。 */
  left: string[]
  /** 出错停在半途，后面的还没有读到；XeTeX 这时仍有 PDF。 */
  cut: boolean
  /** 超过时限，被停掉。 */
  late: boolean
  /** 用了多少毫秒。 */
  took: number
}

export interface BuildOptions {
  /** 时限，毫秒。 */
  limit?: number
  signal?: AbortSignal
  /** 只排一遍，交叉引用用 aux 里现成的。 */
  once?: boolean
  /** 引用到上级几层；源文件不全时要给出。 */
  up?: number
  aux?: Record<string, string>
  /** 镜像刚建过，只写入源文件。 */
  mirrored?: boolean
}

/** PDF 写完了没有；end 是文件末尾的一段。 */
export const whole = (end: Buffer) => end.subarray(-1024).includes('%%EOF')

const MINUTE = 60000
/** 一次编译的时限：不少于 5 分钟，论文大、电脑慢的按平时用时放宽；还不知道要多久时多等一会儿。 */
export const patience = (pace?: number) => (pace ? Math.min(30 * MINUTE, Math.max(5 * MINUTE, pace * 4)) : 15 * MINUTE)
const tooLong = (limit: number) => {
  const n = Math.round(limit / MINUTE)
  return tr(`Compiling took more than ${many(n, 'minute')} and was stopped`, `编译超过 ${n} 分钟，已停止`, `編譯超過 ${n} 分鐘，已停止`)
}

const locks = new Map<string, Promise<unknown>>()

export function compile(key: string, root: string, main: string, engine: Engine, sources: Record<string, string>, options: BuildOptions = {}): Promise<BuildResult> {
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(() => build(key, root, main, engine, sources, options))
  locks.set(key, next)
  return next
}

/** 删掉编译留下的，都能重新生成。先改名，正好开始的编译不受影响。 */
export async function clearCache(): Promise<void> {
  await Promise.allSettled(locks.values())
  for (const name of SPARE) {
    const old = join(CACHE, `${name}.old`)
    await rm(old, { recursive: true, force: true })
    if (existsSync(join(CACHE, name))) await rename(join(CACHE, name), old)
    await rm(old, { recursive: true, force: true })
  }
}
export const SPARE = ['build', 'sync', 'images']

/** 上次编译全文留下的编号、引用与文献，相对主文件所在处的路径。 */
export async function leftovers(key: string, root: string, main: string, up: number): Promise<Record<string, string>> {
  await locks.get(key)?.catch(() => {})
  return remains(join(mirrorOf(key, root, up), dirname(main)), stemOf(basename(main)))
}

async function remains(cwd: string, stem: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const take = async (name: string) => {
    if (name in out || isAbsolute(name) || name.startsWith('..')) return
    const text = await readFile(join(cwd, name), 'latin1').catch(() => null)
    if (text === null) return
    out[name] = text
    for (const m of text.matchAll(/\\@input\{([^{}]+\.aux)\}/g)) await take(m[1])
  }
  await take(`${stem}.aux`)
  await take(`${stem}.bbl`)
  return out
}

const write = (cwd: string, files: Record<string, string>) =>
  Promise.all(Object.entries(files).map(async ([name, text]) => (await mkdir(dirname(join(cwd, name)), { recursive: true }), writeFile(join(cwd, name), text, 'latin1'))))

/** 较新的 latexmk 可以只保证排一遍版，图和参考文献照旧变了才重做；论文自己的规则画的图才不会每次都盖掉。 */
let gentle: Promise<boolean> | undefined
const spares = (latexmk: string) => (gentle ??= run(latexmk, ['-help'], CACHE).then(({ out }) => /^\s*-gt\s/m.test(out)))

/**
 * 排参考文献前后各跑一次，$0 是不带扩展名的文件名，后一次多给退出码。
 * 论文只带着编好的 .bbl 时，BibTeX 和 Biber 没有可读的，会把它写空：放回原来的。
 * 文献库打不开或里面一条也没有用上，原来的又有这次没有找到的几条时，也放回。上次停在半途的，先放回来。
 */
const KEEP = String.raw`export LC_ALL=C PATH=/usr/bin:/bin; new=$0.bbl; old=$0.bbl.was
size() { wc -c < "$1"; }
lost() {
  grep -q "used 0 entries" "$0.blg" || { grep -q "open database file" "$0.blg" && [ $(size "$old") -gt $(size "$new") ]; } || return 1
  sed -n "s/.*a database entry for .\(.*\).$/{\1}/p" "$0.blg" | grep -qFf - "$old"
}
if [ -z "$1" ]; then
  [ -s "$old" ] && mv -f "$old" "$new"
  cp -p "$new" "$old" 2>/dev/null; exit 0
fi
if [ -s "$old" ] && { [ ! -s "$new" ] || lost; }; then mv -f "$old" "$new"; exit 0; fi
rm -f "$old"; exit $1`
const keeping = (cmd: string, name: string) => `/bin/sh -c "$GALLEY_KEEP" ${name}; (${cmd}); /bin/sh -c "$GALLEY_KEEP" ${name} $?`
/** 论文自己的 latexmkrc 换过的命令也照样包着。 */
const GUARD = `for ($bibtex, $biber) { $_ = '${keeping("'.$_.'", '%B')}' unless /^\\s*(internal|NONE)\\b/ }`

async function build(
  key: string,
  root: string,
  main: string,
  engine: Engine,
  sources: Record<string, string>,
  { limit = patience(), signal, once, mirrored, up = climb(main, sources), aux = {} }: BuildOptions
): Promise<BuildResult> {
  const none = { pdf: null, synctex: null, errors: [], inputs: [], left: [], cut: true, late: false, took: 0 }
  if (signal?.aborted) return none
  const dir = mirrorOf(key, root, up)
  // 记录坏了才会有完整路径，或者爬到编译目录外面去的，都不要
  const top = join(CACHE, 'build', relative(join(CACHE, 'build'), dir).split('/')[0])
  const good = (p: string) => !isAbsolute(p) && join(dir, p).startsWith(top + sep)
  if (!good(main)) return { ...none, errors: [unread(main).message] }
  sources = Object.fromEntries(Object.entries(sources).filter(([p]) => good(p)))
  if (!mirrored) {
    await surround(root, dir, up)
    await outside(root, dir, sources)
    await mirror(root, dir, main, sources)
  } else await fill(dir, sources)
  const cwd = join(dir, dirname(main))
  const file = basename(main)
  const stem = file.replace(/\.[^.]+$/, '')
  const pdfFile = join(cwd, stem + '.pdf')
  const syncFile = join(cwd, stem + '.synctex.gz')
  await rm(pdfFile, { force: true })
  await rm(syncFile, { force: true })
  if (once) await write(cwd, aux)
  // 日志不折行，文件名才完整
  const env = { max_print_line: '1000', GALLEY_KEEP: KEEP }
  if (!ENGINES.includes(engine)) return { ...none, errors: [tr(`Can’t typeset with ${engine}`, `无法用 ${engine} 排版`, `無法用 ${engine} 排版`)] }
  const latexmk = await which('latexmk')
  const flags = ['-interaction=nonstopmode', '-file-line-error', '-synctex=1', '-recorder']
  const since = Date.now()
  let late = false
  /** 几步合起来不超过时限。 */
  const step = async (cmd: string, args: string[]) => {
    const left = limit - (Date.now() - since)
    if (late || signal?.aborted) return
    if (left <= 0) late = true
    else if ((await run(cmd, args, cwd, left, env, signal)).late) late = true
  }
  if (latexmk) {
    const mode = engine === 'xelatex' ? '-xelatex' : engine === 'lualatex' ? '-lualatex' : '-pdf'
    // 论文自己的 latexmkrc 可能把产物放到别处，或者换个名字；不写名字就是默认的
    await step(latexmk, [mode, '-f', (await spares(latexmk)) ? '-gt' : '-g', '-outdir=.', '-auxdir=.', '-e', '$jobname=""', ...(once ? ['-bibtex-', '-e', '$max_repeat=1'] : ['-e', GUARD]), ...flags, file])
  } else {
    const tex = await which(engine)
    if (!tex) return { ...none, errors: [tr('TeX not found', '未找到 TeX', '找不到 TeX')] }
    await step(tex, [...flags, file])
    if (!once) {
      const bib = existsSync(join(cwd, stem + '.bcf')) ? 'biber' : Object.values(await remains(cwd, stem)).some((t) => /^\\bibdata/m.test(t)) && 'bibtex'
      if (bib && (await which(bib))) await step('/bin/sh', ['-c', keeping(`${bib} "$0"`, '"$0"'), stem])
      await step(tex, [...flags, file])
      await step(tex, [...flags, file])
    }
  }
  const took = Date.now() - since
  if (signal?.aborted || late) {
    // 停在半途的编号文件可能不完整，下次编译会读到
    if (!once) {
      for (const x of ['.aux', '.fdb_latexmk']) await rm(join(cwd, stem + x), { force: true })
      await write(cwd, aux)
    }
    if (signal?.aborted) return { ...none, took }
  }
  const said = await readFile(join(cwd, stem + '.log'), 'utf8').catch(() => '')
  const errors = problems(said)
  if (late && !once) errors.unshift(tooLong(limit))
  const pdf = await readFile(pdfFile).catch(() => null)
  log('tex', 'compile', { dir: cwd, main, engine, once, bytes: pdf?.length ?? 0, errors }, { ms: took, error: pdf && !late ? undefined : (errors[0] ?? 'no PDF') })
  return {
    // 中途停掉时可能只写了一半
    pdf: !late && pdf && whole(pdf) ? pdf : null,
    synctex: await readFile(syncFile).catch(() => null),
    errors,
    ...(await inputsOf(stem, cwd, dir, up)),
    cut: late || /Emergency stop\.|==> Fatal error occurred|TeX capacity exceeded|That makes 100 errors/.test(said),
    late,
    took
  }
}

/** 编译记录里属于这个项目的 TeX 文件。 */
async function inputsOf(stem: string, cwd: string, dir: string, up: number): Promise<Pick<BuildResult, 'inputs' | 'left'>> {
  const text = await readFile(join(cwd, `${stem}.fls`), 'utf8').catch(() => '')
  const [here, home] = [await realpath(cwd), await realpath(dir)]
  // 每一章都记在主文件的 .aux 里，排了的才写出自己的 .aux；\nofiles 时都不写，分不出来，就都算
  const wrote = new Set([...text.matchAll(/^OUTPUT (.+)$/gm)].map((m) => resolve(here, m[1])))
  const aux = wrote.has(resolve(here, `${stem}.aux`)) ? await readFile(join(cwd, `${stem}.aux`), 'utf8').catch(() => '') : ''
  const chapters = [...aux.matchAll(/^\\@input\{"?([^{}"]+)\.aux"?\}/gm)].map((m) => resolve(here, m[1]))
  const away = new Set(chapters.filter((p) => !wrote.has(`${p}.aux`)).map((p) => `${p}.tex`))
  const [out, left] = [new Set<string>(), new Set<string>()]
  for (const [, p] of text.matchAll(/^INPUT (.+)$/gm)) {
    if (!/\.(tex|ltx|tikz)$/i.test(p)) continue
    const rel = posix(relative(home, resolve(here, p)))
    if (above(rel) > up || isAbsolute(rel)) continue
    out.add(rel)
    if (away.has(resolve(here, p))) left.add(rel)
  }
  return { inputs: [...out].sort(), left: [...left] }
}

/** 日志里的错误。缺文件时 TeX 随后报的“Emergency stop”没有信息，只留缺的是什么；没有定义的是哪个命令，写在下一行末尾；宏包里的只写文件名。 */
export function problems(log: string): string[] {
  const missing = [...log.matchAll(/^! (?:LaTeX Error: File|I can't find file) [`'"](.+?)['"](?: not found|\.)/gm)].map((m) => tr(`Missing file ${m[1]}`, `缺少文件 ${m[1]}`, `缺少檔案 ${m[1]}`))
  const named = log.replace(/(: Undefined control sequence)\.(?=\n.*(\\[^\s\\]+|\\.)\s*\n)/g, '$1 $2')
  const lines = [...named.matchAll(/^(?:\.\/)?([^:\n]+\.\w+):(\d+): (.+)$/gm)].filter((m) => !missing.length || !/^(Emergency stop|\s*==> Fatal)/.test(m[3]))
  return [...new Set([...missing, ...lines.map((m) => `${isAbsolute(m[1]) ? basename(m[1]) : m[1]}:${m[2]}: ${m[3]}`)])]
}

/** 错误本身，不含在第几行。 */
export const bare = (error: string) => error.replace(/^[^:]+:\d+: /, '').replace(/\b(lines?) \d+/g, '$1')

/** 0.7.4 及以前记下的，没有写是哪个命令。 */
export const NAMELESS = 'Undefined control sequence.'

/** known 里没有的错误；同一种原来有几处，多出来的才算。 */
export function unseen(errors: string[], known: string[]): string[] {
  const rest = known.map(bare)
  return errors.filter((e) => {
    const exact = rest.indexOf(bare(e))
    const i = exact < 0 && bare(e).startsWith(NAMELESS.slice(0, -1)) ? rest.indexOf(NAMELESS) : exact
    if (i >= 0) rest.splice(i, 1)
    return i < 0
  })
}

/** SyncTeX 查询用的副本放在哪里。 */
export const syncAt = (sha: string) => join(CACHE, 'sync', sha.slice(0, 24))

async function syncDir(sha: string, pdf: Buffer | string, synctex: Buffer | string): Promise<string> {
  const dir = syncAt(sha)
  const put = async (src: Buffer | string, to: string) => {
    if (existsSync(to)) return
    if (typeof src === 'string') await copyFile(src, to)
    else await writeFile(to, src)
  }
  await mkdir(dir, { recursive: true })
  await put(pdf, join(dir, 'main.pdf'))
  await put(synctex, join(dir, 'main.synctex.gz'))
  return dir
}

export interface SyncSource {
  sha: string
  pdfFile: string
  synctexFile: string
  buildKey: string
  /** 编译时的文件夹与引用到的上级层数。 */
  root: string
  up: number
  main: string
}

/** PDF 位置 → 源文件行。 */
export async function pdfToSource(s: SyncSource, rect: Rect, size: [number, number]): Promise<{ file: string; line: number } | null> {
  const bin = await handy('synctex')
  if (!bin) return null
  const dir = await syncDir(s.sha, s.pdfFile, s.synctexFile)
  const x = (rect.x + Math.min(rect.w / 2, 0.05)) * size[0]
  const y = (rect.y + rect.h / 2) * size[1]
  const { out } = await run(bin, ['edit', '-o', `${rect.page}:${x.toFixed(1)}:${y.toFixed(1)}:main.pdf`], dir, 15000)
  const input = /^Input:(.+)$/m.exec(out)?.[1]
  const line = Number(/^Line:(\d+)$/m.exec(out)?.[1])
  if (!input || !line) return null
  const [, rest] = posix(normalize(Buffer.from(input, 'latin1').toString('utf8'))).split(`/build/${s.buildKey}`)
  const m = /^(?:\.(\d+))?\/(.+)$/.exec(rest ?? '')
  if (!m) return null
  const up = Number(m[1] ?? 0)
  const beyond = posix(relative(`/${segments(s.root).slice(-up || Infinity).join('/')}`, `/${m[2]}`))
  const file = above(beyond) && existsSync(join(s.root, beyond)) ? beyond : m[2].split('/').slice(up).join('/')
  return file ? { file, line } : null
}

/** 源文件行区间 → PDF 位置。 */
export async function sourceToPdf(s: SyncSource, file: string, from: number, to: number, size: [number, number]): Promise<Rect[]> {
  const bin = await handy('synctex')
  if (!bin) return []
  const dir = await syncDir(s.sha, s.pdfFile, s.synctexFile)
  const seen = new Map<string, Rect>()
  // 里面记的是编译时的完整路径，缓存目录改名以前的仍是旧路径
  const made = await readFile(s.synctexFile).then((b) => gunzipSync(b)).catch(() => null)
  const cache = made?.includes(join(OLD_CACHE, 'build') + sep) ? OLD_CACHE : CACHE
  const actual = await realpath(cache).catch(() => cache)
  const every = Array.from({ length: s.up + 1 }, (_, i) => s.up - i).flatMap((up) => [mirrorOf(s.buildKey, s.root, up, actual), mirrorOf(s.buildKey, s.root, up, cache)])
  const known = every.filter((base) => made?.includes(base + sep))
  const bases = [...new Set(known.length ? known : every)]
  // 文件夹之外的，记的是从主文件所在处出发、没有化简的路径
  const at = dirname(s.main)
  const names = bases.flatMap((base) => [join(base, file), `${base}/./${file}`, `${join(base, at)}/${posix(relative(at, file))}`])
  // 同一个文件记的是哪种路径，找到一次就不用再试别的
  let hit = ''
  const look = async (line: number) => {
    const found: string[] = []
    for (const name of hit ? [hit] : names) {
      const { out } = await run(bin, ['view', '-i', `${line}:0:${name}`, '-o', 'main.pdf'], dir, 15000)
      const blocks = out.split(/^Output:/m).slice(1)
      for (const b of blocks) {
        const num = (k: string) => Number(new RegExp(`^${k}:(-?[\\d.]+)`, 'm').exec(b)?.[1])
        const page = num('Page')
        if (!page) continue
        const [pw, ph] = size
        const r: Rect = { page, x: num('h') / pw, y: (num('v') - num('H')) / ph, w: num('W') / pw, h: num('H') / ph }
        if (!(r.w > 0 && r.h > 0)) continue
        const key = `${page}|${r.x.toFixed(3)}|${r.y.toFixed(3)}`
        found.push(key)
        seen.set(key, r)
      }
      if (blocks.length) {
        hit = name
        break
      }
    }
    return found.join()
  }
  const last = Math.min(to, from + 40)
  const first = await look(from)
  const low = Math.min(...[...seen.values()].map((r) => r.page))
  // 首尾指向同一块时，中间各行也是它，如 tabularray 的整张表格
  if (last > from && !(last > from + 1 && first && first === (await look(last)))) for (let line = from + 1; line <= last; line++) await look(line)
  // 后面的行不会排到更前的一页：那是翻页时一起记下的页眉、页脚
  return [...seen.values()].filter((r) => !first || r.page >= low)
}
