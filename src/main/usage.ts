import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Settings, Usage } from '../shared/types'
import { CACHE, LOGS } from './home'
import { type Places, Store } from './store'
import { SPARE } from './tex'

/** 一个文件夹里的文件一共多大；链接只算它自己。 */
export async function sizeOf(dir: string): Promise<number> {
  const items = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const sizes = await Promise.all(items.map(async (it) => (it.isDirectory() ? sizeOf(join(dir, it.name)) : ((await lstat(join(dir, it.name)).catch(() => null))?.size ?? 0))))
  return sizes.reduce((a, b) => a + b, 0)
}

/** 打开过的项目各占多少，大的在前。 */
export async function usage(settings: Settings, places: Places, translations: string): Promise<Usage> {
  const roots = new Set([...Object.keys(settings.homes ?? {}), ...Object.keys(settings.lastPdf)])
  const projects = await Promise.all(
    [...roots].map(async (root) => {
      const dir = Store.find(root, places)
      return dir ? [{ root, dir, size: await sizeOf(dir) }] : []
    })
  )
  const spare = await Promise.all(SPARE.map((name) => sizeOf(join(CACHE, name))))
  return { projects: projects.flat().sort((a, b) => b.size - a.size), cache: spare.reduce((a, b) => a + b, 0), translations: await sizeOf(translations), logs: await sizeOf(LOGS) }
}
