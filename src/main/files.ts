import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { tr } from '../shared/i18n'
import type { FileItem, FileKind, Folder } from '../shared/types'
import { type Places, Store } from './store'
import { walk } from './tex'

const KINDS: [FileKind, RegExp][] = [
  ['pdf', /\.pdf$/i],
  ['image', /\.(png|jpe?g|gif|svg|eps|tiff?|webp|heic|bmp)$/i],
  ['table', /\.(csv|tsv|xlsx?|numbers|dta|parquet|feather|rds|rdata|sav)$/i],
  ['code', /\.(py|ipynb|r|do|ado|jl|m|js|ts|sh|sql|c|cpp|h|java|go|rs|html|css|json|ya?ml|toml)$/i],
  ['text', /\.(tex|ltx|bib|bst|cls|sty|md|txt|rtf|docx?|pages|log)$/i],
  ['archive', /\.(zip|gz|tgz|tar|7z|rar|xz|bz2)$/i]
]
const order = new Intl.Collator('zh', { numeric: true }).compare

/** 列出一层目录：文件夹在前，按名称排序，不含隐藏文件。 */
export async function listFolder(path: string): Promise<Folder> {
  const name = basename(path) || path
  const entries = await readdir(path, { withFileTypes: true }).catch((err) => {
    if (err.code === 'EPERM' || err.code === 'EACCES') throw new Error(tr(`macOS isn’t letting Galley read “${name}”`, `macOS 没有允许 Galley 读取“${name}”`, `macOS 不允許 Galley 讀取「${name}」`))
    throw new Error(tr(`Couldn’t open “${name}”`, `无法打开“${name}”`, `無法打開「${name}」`))
  })
  const items = await Promise.all(
    entries
      .filter((e) => !e.name.startsWith('.'))
      .map(async (e): Promise<FileItem> => {
        const at = join(path, e.name)
        const folder = e.isDirectory() || (e.isSymbolicLink() && !!(await stat(at).catch(() => null))?.isDirectory())
        return { name: e.name, path: at, kind: folder ? 'folder' : (KINDS.find(([, re]) => re.test(e.name))?.[0] ?? 'file') }
      })
  )
  items.sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || order(a.name, b.name))
  return { path, name, parent: dirname(path) === path ? null : dirname(path), items, open: null, root: path }
}

/** 打开文件夹时先看哪个 PDF：有同名 TeX 的优先。 */
export function firstPdf(folder: Folder): string | null {
  const names = new Set(folder.items.map((f) => f.name))
  const pdfs = folder.items.filter((f) => f.kind === 'pdf')
  return (pdfs.find((f) => names.has(f.name.replace(/\.pdf$/i, '.tex'))) ?? pdfs[0])?.path ?? null
}

/**
 * PDF 所属的项目文件夹，与从哪一级目录点开无关：
 * 已有版本记录的上级目录，其次是打开过的文件夹，最后是同名 TeX 所在的附近目录。
 */
export async function rootFor(pdf: string, opened: string[], places: Places): Promise<string> {
  const up: string[] = []
  for (let d = dirname(pdf); ; d = dirname(d)) {
    up.push(d)
    if (dirname(d) === d) break
  }
  const saved = up.find((d) => Store.has(d, relative(d, pdf), places))
  if (saved) return saved
  const chosen = opened.find((r) => up.includes(r))
  if (chosen) return chosen
  const tex = basename(pdf).replace(/\.pdf$/i, '.tex')
  for (const d of up.slice(0, 3)) {
    if (d === homedir() || dirname(d) === d || dirname(d) === '/Volumes') break
    let found = existsSync(join(d, tex))
    if (!found) await walk(d, (p) => (found ||= basename(p) === tex), 2)
    if (found) return d
  }
  return up[0]
}
