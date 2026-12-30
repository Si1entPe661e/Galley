import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { shown, tr } from '../shared/i18n'
import { entire, stepsOf } from '../shared/steps'
import type { Annotation, Doc, Version } from '../shared/types'

/** 把一个文件或文件夹移到废纸篓。 */
export type Trash = (path: string) => Promise<void>

/** 移到这个文件夹里，测试时代替系统的废纸篓；重名的在后面加数字。 */
export const into = (dir: string): Trash => async (path) => {
  await mkdir(dir, { recursive: true })
  let to = join(dir, basename(path))
  for (let n = 2; existsSync(to); n++) to = join(dir, `${basename(path)} ${n}`)
  await rename(path, to)
}

/** 文件名里不能有的字符换掉，也不要成了隐藏文件。 */
const plain = (name: string) => name.replace(/[/:\0]/g, '-').replace(/^\.+/, '').slice(0, 120).trim() || 'Galley'

/** 一个项目的版本文件夹整个移到废纸篓。以点开头的换个名字，不然在废纸篓里看不到；移不过去就换回来。 */
export async function toss(dir: string, project: string, trash: Trash): Promise<void> {
  if (!basename(dir).startsWith('.')) return trash(dir)
  let to = join(dirname(dir), `${plain(project)}.galley`)
  for (let n = 2; existsSync(to); n++) to = join(dirname(dir), `${plain(project)} ${n}.galley`)
  await rename(dir, to)
  try {
    await trash(to)
  } catch (err) {
    await rename(to, dir)
    throw err
  }
}

const written = (all: Annotation[]) => all.filter((a) => a.comment.trim()).map((a) => (a.quote.trim() ? `“${a.quote.trim()}”\n${a.comment.trim()}` : a.comment.trim()))

/** 把删掉的版本整理成一个文件夹，移到废纸篓：每个版本有它的 PDF、源文件和批注。read 读不到的（空着）略过。 */
export async function bin(doc: Doc, versions: Version[], read: (sha: string) => Promise<Buffer | null>, trash: Trash): Promise<void> {
  const room = await mkdtemp(join(tmpdir(), 'galley-'))
  try {
    const steps = stepsOf(versions)
    const own = entire(versions).map((x) => steps.get(x.id)!)
    const one = own.length === 1
    const top = join(room, plain(`${doc.name} ${one ? shown(own[0][0].name) : tr('Deleted Versions', '删除的版本', '刪除的版本')}`))
    await mkdir(top)
    const taken = new Set<string>()
    for (const all of own) {
      const last = all.findLast((v) => v.status === 'ready') ?? all.at(-1)!
      let name = plain(shown(all[0].name))
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${plain(shown(all[0].name))} ${n}`
      taken.add(name.toLowerCase())
      const dir = one ? top : join(top, name)
      await mkdir(dir, { recursive: true })
      const files: [string, string][] = Object.entries(last.sources)
      if (last.pdf) files.push([`${plain(doc.name)}.pdf`, last.pdf])
      for (const [path, sha] of files) {
        const to = join(dir, path)
        const data = to.startsWith(`${dir}/`) ? await read(sha) : null
        if (!data) continue
        await mkdir(dirname(to), { recursive: true })
        await writeFile(to, data)
      }
      const said = [...new Set(all.flatMap((v) => [...written(v.request), ...(v.overall.trim() ? [v.overall.trim()] : []), ...written(v.annotations)]))]
      if (said.length) await writeFile(join(dir, `${tr('Comments', '批注', '註解')}.txt`), `${said.join('\n\n')}\n`)
    }
    await trash(top)
  } finally {
    await rm(room, { recursive: true, force: true })
  }
}
