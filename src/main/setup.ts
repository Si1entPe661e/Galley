import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, readdir } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { basename } from 'node:path'
import type { Setup } from '../shared/types'
import { run, which } from './env'

/** 排版和定位要用的几样。没有 latexmk 时会自己分几步排，不算缺。 */
const TOOLS = ['pdflatex', 'bibtex', 'synctex']
const names = new Map<string, string | null>()

/** 装的是哪一版 TeX，还缺什么。 */
export async function checkTex(): Promise<Setup['tex']> {
  const at = await Promise.all(TOOLS.map(which))
  const [tex] = at
  if (tex && !names.has(tex)) names.set(tex, /\((TeX Live \d+|MiKTeX [\d.]+)/.exec((await run(tex, ['--version'], tmpdir(), 10000)).out)?.[1] ?? null)
  return { name: (tex && names.get(tex)) || null, missing: TOOLS.filter((_, i) => !at[i]) }
}

/** 能不能读写一个文件夹；已经不在的不用管。 */
export async function checkFolder(path: string | undefined): Promise<Setup['folder']> {
  if (!path) return null
  const name = basename(path) || path
  try {
    await readdir(path)
  } catch (err: any) {
    return err.code === 'EPERM' || err.code === 'EACCES' ? { name, access: 'none' } : null
  }
  return { name, access: await access(path, constants.W_OK).then(() => 'write' as const, () => 'read' as const) }
}

/** 这台 Mac 上的全名，没有时用账户名；用户名起初就是它。 */
export const fullName = (): Promise<string> =>
  new Promise((resolve) => execFile('/usr/bin/id', ['-F'], { timeout: 3000 }, (err, out) => resolve((err ? '' : out.trim()) || userInfo().username)))
