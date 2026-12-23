import { existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, readdir, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, normalize, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { tr } from '../shared/i18n'
import type { Engine, Rect } from '../shared/types'
import { run, which } from './env'
import { CACHE, OLD_CACHE } from './home'

const AUX =
  /\.(aux|log|out|toc|lof|lot|blg|bcf|fls|fdb_latexmk|synctex\.gz|synctex|nav|snm|vrb|run\.xml|xdv|dvi|idx|ilg|ind|thm|loe|acn|acr|alg|glg|glo|gls|ist)$/i
const SKIP_DIR = /^(node_modules|__pycache__|venv|build|out|_minted.*)$/i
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
  const pdftotext = await which('pdftotext')
  if (!pdftotext) return mains.length === 1 ? mains[0] : null
  const { out } = await run(pdftotext, ['-l', '6', join(root, pdfPath), '-'], root, 20000)
  const want = tokens(Buffer.from(out, 'latin1').toString('utf8'))
  let best: string | null = null
  let bestScore = 0
  for (const m of mains) {
    const files = await collect(root, m)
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

/** 从主文件出发收集它实际用到的源文件。 */
export async function collect(root: string, main: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const base = dirname(main) === '.' ? '' : dirname(main)
  let unresolved = false
  const visit = async (rel: string): Promise<boolean> => {
    if (rel.startsWith('..') || isAbsolute(rel)) return false
    if (rel in out) return true
    let text: string
    try {
      text = await readFile(join(root, rel), 'utf8')
    } catch {
      return false
    }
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
          if (await visit(posix(normalize(join(dir, clean + ext))))) return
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
  if (unresolved) {
    const more: string[] = []
    await walk(join(root, base), (p) => /\.(tex|ltx|tikz)$/i.test(p) && more.push(p))
    for (const p of more.slice(0, 300)) await visit(base ? `${base}/${p}` : p)
  }
  return out
}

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

/** 源文件用 ../ 引用到文件夹之外几层。 */
export function climb(main: string, sources: Record<string, string>): number {
  let most = 0
  for (const [p, text] of Object.entries(sources))
    if (!p.endsWith('.bib')) for (const m of text.matchAll(/(?<![.\w])\.\.(?:\/\.\.)*(?![.\w])/g)) most = Math.max(most, m[0].split('/').length)
  return Math.min(6, Math.max(0, most - (main.split('/').length - 1)))
}

const segments = (root: string) => root.split('/').filter(Boolean)

/** 镜像中与原文件夹对应的位置。引用到上级时，上级各层也按原名排好。 */
function mirrorOf(key: string, root: string, up: number, cache = CACHE): string {
  const s = segments(root)
  const n = Math.min(up, s.length - 1)
  return join(cache, 'build', n ? `${key}.${n}` : key, ...s.slice(s.length - n))
}

const link = async (target: string, at: string) => {
  const st = await lstat(at).catch(() => null)
  if (st?.isSymbolicLink()) {
    if ((await readlink(at)) === target) return
    await rm(at)
  } else if (st) return
  await symlink(target, at).catch(() => {})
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

/** 在缓存目录建立镜像：图片等用链接指回原文件夹，源文件写成独立副本，编译产物不进入原文件夹。 */
/** 确保是真实的目录；以前留下的链接会指回原文件夹，先拿掉。 */
async function real(at: string): Promise<void> {
  if ((await lstat(at).catch(() => null))?.isSymbolicLink()) await rm(at)
  await mkdir(at, { recursive: true })
}

async function mirror(root: string, dir: string, main: string, sources: Record<string, string>): Promise<void> {
  await mkdir(dir, { recursive: true })
  const out = join(dir, main).replace(/\.[^.]+$/, '.pdf')
  // 编译会写入这些目录，无论文件夹多大都不能用链接代替
  const own = new Set<string>()
  for (const p of [main, ...Object.keys(sources)]) for (let d = dirname(p); d !== '.'; d = dirname(d)) own.add(d)
  let count = 0
  const go = async (rel: string, depth: number): Promise<void> => {
    let items
    try {
      items = await readdir(join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    await real(join(dir, rel))
    for (const it of items) {
      const p = rel ? `${rel}/${it.name}` : it.name
      if (it.name.startsWith('.') && !/^\.?latexmkrc$/.test(it.name) && !own.has(p)) continue
      const target = join(root, p)
      const at = join(dir, p)
      if (own.has(p) || (it.isDirectory() && depth < 8 && !SKIP_DIR.test(it.name) && count < 6000)) {
        await go(p, depth + 1)
        continue
      }
      if (p in sources || AUX.test(it.name) || at === out) continue
      count++
      await link(target, at)
    }
  }
  await go('', 0)
  // 写入前确认都在缓存里
  const home = (await realpath(CACHE)) + sep
  for (const d of ['', ...own]) {
    await mkdir(join(dir, d), { recursive: true })
    if (!(await realpath(join(dir, d))).startsWith(home)) throw new Error(tr('Couldn’t create the build folder', '无法建立编译目录'))
  }
  for (const [p, text] of Object.entries(sources)) {
    const f = join(dir, p)
    const st = await lstat(f).catch(() => null)
    if (st?.isSymbolicLink()) await rm(f)
    else if (st && (await readFile(f, 'utf8')) === text) continue
    await mkdir(dirname(f), { recursive: true })
    await writeFile(f, text)
  }
}

export interface BuildResult {
  pdf: Buffer | null
  synctex: Buffer | null
  errors: string[]
}

const locks = new Map<string, Promise<unknown>>()

export function compile(key: string, root: string, main: string, engine: Engine, sources: Record<string, string>): Promise<BuildResult> {
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(() => build(key, root, main, engine, sources))
  locks.set(key, next)
  return next
}

async function build(
  key: string,
  root: string,
  main: string,
  engine: Engine,
  sources: Record<string, string>
): Promise<BuildResult> {
  const up = climb(main, sources)
  const dir = mirrorOf(key, root, up)
  await surround(root, dir, up)
  await mirror(root, dir, main, sources)
  const cwd = join(dir, dirname(main))
  const file = basename(main)
  const stem = file.replace(/\.[^.]+$/, '')
  const pdfFile = join(cwd, stem + '.pdf')
  const syncFile = join(cwd, stem + '.synctex.gz')
  await rm(pdfFile, { force: true })
  // 日志不折行，文件名才完整
  const env = { max_print_line: '1000' }
  const latexmk = await which('latexmk')
  const flags = ['-interaction=nonstopmode', '-file-line-error', '-synctex=1']
  if (latexmk) {
    const mode = engine === 'xelatex' ? '-xelatex' : engine === 'lualatex' ? '-lualatex' : '-pdf'
    await run(latexmk, [mode, '-f', '-g', ...flags, file], cwd, 300000, env)
  } else {
    const tex = await which(engine)
    if (!tex) return { pdf: null, synctex: null, errors: [tr('TeX not found', '未找到 TeX')] }
    await run(tex, [...flags, file], cwd, undefined, env)
    const biber = existsSync(join(cwd, stem + '.bcf')) && (await which('biber'))
    const bibtex = /\\bibdata/.test(await readFile(join(cwd, stem + '.aux'), 'utf8').catch(() => '')) && (await which('bibtex'))
    if (biber) await run(biber, [stem], cwd)
    else if (bibtex) await run(bibtex, [stem], cwd)
    await run(tex, [...flags, file], cwd, undefined, env)
    await run(tex, [...flags, file], cwd, undefined, env)
  }
  const errors = problems(await readFile(join(cwd, stem + '.log'), 'utf8').catch(() => ''))
  return {
    pdf: await readFile(pdfFile).catch(() => null),
    synctex: await readFile(syncFile).catch(() => null),
    errors
  }
}

/** 日志里的错误。缺文件时 TeX 随后报的“Emergency stop”没有信息，只留缺的是什么。 */
export function problems(log: string): string[] {
  const missing = [...log.matchAll(/^! (?:LaTeX Error: File|I can't find file) [`'"](.+?)['"](?: not found|\.)/gm)].map((m) => tr(`Missing file ${m[1]}`, `缺少文件 ${m[1]}`))
  const lines = [...log.matchAll(/^(?:\.\/)?([^:\n]+\.\w+):(\d+): (.+)$/gm)].filter((m) => !missing.length || !/^(Emergency stop|\s*==> Fatal)/.test(m[3]))
  return [...new Set([...missing, ...lines.map((m) => `${m[1]}:${m[2]}: ${m[3]}`)])]
}

async function syncDir(sha: string, pdf: Buffer | string, synctex: Buffer | string): Promise<string> {
  const dir = join(CACHE, 'sync', sha.slice(0, 24))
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
}

/** PDF 位置 → 源文件行。 */
export async function pdfToSource(s: SyncSource, rect: Rect, size: [number, number]): Promise<{ file: string; line: number } | null> {
  const bin = await which('synctex')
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
  const file = m?.[2].split('/').slice(Number(m[1] ?? 0)).join('/')
  return file ? { file, line } : null
}

/** 源文件行区间 → PDF 位置。 */
export async function sourceToPdf(s: SyncSource, file: string, from: number, to: number, size: [number, number]): Promise<Rect[]> {
  const bin = await which('synctex')
  if (!bin) return []
  const dir = await syncDir(s.sha, s.pdfFile, s.synctexFile)
  const seen = new Map<string, Rect>()
  // 里面记的是编译时的完整路径，缓存目录改名以前的仍是旧路径
  const made = await readFile(s.synctexFile).then((b) => gunzipSync(b)).catch(() => null)
  const cache = made?.includes(join(OLD_CACHE, 'build') + sep) ? OLD_CACHE : CACHE
  const bases = [...new Set([mirrorOf(s.buildKey, s.root, s.up, cache), mirrorOf(s.buildKey, s.root, 0, cache)])]
  const names = bases.flatMap((base) => [join(base, file), `${base}/./${file}`])
  for (let line = from; line <= Math.min(to, from + 40); line++) {
    for (const name of names) {
      const { out } = await run(bin, ['view', '-i', `${line}:0:${name}`, '-o', 'main.pdf'], dir, 15000)
      const blocks = out.split(/^Output:/m).slice(1)
      for (const b of blocks) {
        const num = (k: string) => Number(new RegExp(`^${k}:(-?[\\d.]+)`, 'm').exec(b)?.[1])
        const page = num('Page')
        if (!page) continue
        const [pw, ph] = size
        const r: Rect = { page, x: num('h') / pw, y: (num('v') - num('H')) / ph, w: num('W') / pw, h: num('H') / ph }
        if (r.w > 0 && r.h > 0) seen.set(`${page}|${r.x.toFixed(3)}|${r.y.toFixed(3)}`, r)
      }
      if (blocks.length) break
    }
  }
  return [...seen.values()]
}
