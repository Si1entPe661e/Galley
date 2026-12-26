import { copyFileSync, existsSync, readlinkSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const LIBRARY = process.env.ZHUPI_LIBRARY || join(homedir(), 'Library')
const at = (library: string, name: string) => ({ data: join(library, 'Application Support', name), cache: join(library, 'Caches', name) })

export const CACHE = process.env.ZHUPI_CACHE || at(LIBRARY, 'Galley').cache
/** 测试时代替系统的废纸篓。 */
export const TRASH = process.env.ZHUPI_DATA ? join(process.env.ZHUPI_DATA, 'trash') : null
export const LOGS = process.env.ZHUPI_DATA ? join(process.env.ZHUPI_DATA, 'logs') : join(LIBRARY, 'Logs', 'Galley')
/** 0.5.9 及以前的位置。以前编译的结果里记着这个路径。 */
export const OLD_CACHE = at(LIBRARY, 'Zhupi').cache
/** 应用数据里存放版本的地方，给不可写的文件夹用。 */
export const OLD_STORES = process.env.ZHUPI_DATA ? null : join(at(LIBRARY, 'Zhupi').data, 'stores')

/** 有没有应用正在用这个目录：锁是一个链接，指向“主机名-进程号”。 */
function inUse(data: string): boolean {
  try {
    process.kill(Number(/-(\d+)$/.exec(readlinkSync(join(data, 'SingletonLock')))![1]), 0)
    return true
  } catch (err: any) {
    return err.code === 'EPERM'
  }
}

/** 把旧名字的数据与缓存换到新名字下，返回这次用的数据目录。旧版还开着，或者换不了时，照旧使用。 */
export function moveIn(library = LIBRARY): string {
  const old = at(library, 'Zhupi')
  const now = at(library, 'Galley')
  if (existsSync(old.data) && inUse(old.data)) return old.data
  try {
    // 缓存都能重新生成，两个都在时不留旧的
    if (existsSync(now.cache)) rmSync(old.cache, { recursive: true, force: true })
    else if (existsSync(old.cache)) renameSync(old.cache, now.cache)
  } catch {}
  if (!existsSync(old.data)) return now.data
  try {
    if (!existsSync(now.data)) renameSync(old.data, now.data)
    else if (!existsSync(join(now.data, 'settings.json')) && existsSync(join(old.data, 'settings.json'))) copyFileSync(join(old.data, 'settings.json'), join(now.data, 'settings.json'))
  } catch {}
  return existsSync(now.data) ? now.data : old.data
}
