import { app, net } from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createReadStream, createWriteStream, renameSync } from 'node:fs'
import { access, constants, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { tr } from '../shared/i18n'
import { type Release, newer, parseRelease } from '../shared/release'
import type { Update } from '../shared/types'
import { message } from './codex'
import { run } from './env'
import { CACHE } from './home'

const FEED = process.env.ZHUPI_FEED ?? 'https://api.github.com/repos/Si1entPe661e/Galley/releases/latest'
const PAGE = 'https://github.com/Si1entPe661e/Galley/releases/latest'
const ROOM = join(CACHE, 'updates')
const HOURS = 3600_000

/** 更新自己：从 GitHub 下载新版并校验，点“更新”或退出时换上。 */
export class Updater extends EventEmitter {
  state: Update = { current: app.getVersion(), status: 'idle' }
  page = PAGE
  /** 已校验、等待换上的应用。 */
  private staged: string | null = null
  private work: Promise<void> | null = null
  /** 这台电脑的系统太旧、装不了的版本，和要告诉用户的话。 */
  private readonly unfit = new Map<string, string>()
  /** 应用所在的位置；从源码运行时没有。 */
  private readonly bundle = app.isPackaged ? resolve(process.execPath, '../../..') : null

  start() {
    void this.clean()
    setTimeout(() => void this.check(), process.env.ZHUPI_FEED ? 0 : 8000)
    setInterval(() => void this.check(), 4 * HOURS)
  }

  check(): Promise<void> {
    return (this.work ??= this.look().finally(() => (this.work = null)))
  }

  private to(patch: Partial<Update>) {
    this.state = { ...this.state, percent: undefined, error: undefined, ...patch }
    this.emit('state', this.state)
  }

  private async look() {
    const had = this.state.status === 'ready' ? this.state.version : null
    if (!had) this.to({ status: 'checking' })
    try {
      const r = await net.fetch(FEED, { cache: 'no-store', headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) })
      if (!r.ok) throw new Error(tr(`Couldn’t check for updates (${r.status})`, `无法检查更新（${r.status}）`, `無法檢查更新（${r.status}）`))
      const release = parseRelease(await r.json())
      if (had && (!release || !newer(release.version, had))) return
      if (!release || !newer(release.version, this.state.current)) return this.to({ status: 'latest', version: undefined })
      const { version } = release
      this.page = release.page
      if (!(await this.replaceable())) return this.to({ status: 'manual', version })
      const no = this.unfit.get(version)
      if (no) throw new Error(no)
      this.staged = null
      this.to({ status: 'downloading', version, percent: 0 })
      const file = await this.download(release)
      this.staged = await this.unpack(file, version)
      this.to({ status: 'ready', version })
    } catch (err) {
      if (this.staged) this.to({ status: 'ready', version: had! })
      else this.to({ status: 'failed', error: /^net::|fetch|abort|timeout|terminated/i.test(message(err)) ? tr('Couldn’t reach GitHub', '无法连接 GitHub', '無法連線到 GitHub') : message(err) })
    }
  }

  /** 从磁盘映像或隔离位置运行、没有写入权限时，不能替换自己。 */
  private async replaceable() {
    if (!this.bundle || this.bundle.includes('/AppTranslocation/')) return false
    return Promise.all([access(this.bundle, constants.W_OK), access(dirname(this.bundle), constants.W_OK)]).then(() => true, () => false)
  }

  /** 断开后从已下载的位置继续。 */
  private async download({ version, url, size, sha256 }: Release): Promise<string> {
    const file = join(ROOM, `Galley-${version}.dmg`)
    await mkdir(ROOM, { recursive: true })
    for (const f of await readdir(ROOM)) if (join(ROOM, f) !== file) await rm(join(ROOM, f), { recursive: true, force: true })
    const got = async () => (await stat(file).catch(() => null))?.size ?? 0
    for (let tries = 0; (await got()) < size; tries++) {
      try {
        await this.fetch(url, file, await got(), size)
      } catch (err) {
        if (tries >= 4) throw err
        await new Promise((r) => setTimeout(r, 1500 * (tries + 1)))
      }
    }
    const hash = createHash('sha256')
    await pipeline(createReadStream(file), hash)
    if (hash.digest('hex') === sha256) return file
    await rm(file)
    throw new Error(tr('The download doesn’t match its checksum', '下载的安装包校验不符', '下載的安裝檔驗證不符'))
  }

  private async fetch(url: string, file: string, from: number, size: number) {
    const abort = new AbortController()
    let idle = setTimeout(() => abort.abort(), 30000)
    try {
      const r = await net.fetch(url, { signal: abort.signal, headers: from ? { range: `bytes=${from}-` } : {} })
      if (!r.ok || !r.body) throw new Error(tr(`Download failed (${r.status})`, `下载失败（${r.status}）`, `下載失敗（${r.status}）`))
      let done = r.status === 206 ? from : 0
      const count = new Transform({
        transform: (chunk, _enc, next) => {
          clearTimeout(idle)
          idle = setTimeout(() => abort.abort(), 30000)
          done += chunk.length
          const percent = Math.floor((done / size) * 100)
          if (percent !== this.state.percent) this.to({ status: 'downloading', percent })
          next(null, chunk)
        }
      })
      await pipeline(Readable.fromWeb(r.body as any), count, createWriteStream(file, { flags: done ? 'a' : 'w' }))
      if (done > size) await rm(file)
    } finally {
      clearTimeout(idle)
    }
  }

  /** 与应用不在同一个磁盘时，放在应用旁边，换上时才能一步完成。 */
  private async room() {
    const beside = dirname(this.bundle!)
    const [a, b] = await Promise.all([stat(CACHE), stat(beside)])
    return a.dev === b.dev ? ROOM : join(beside, '.galley-update')
  }

  private async unpack(file: string, version: string): Promise<string> {
    const sh = async (cmd: string, ...args: string[]) => {
      const r = await run(cmd, args, tmpdir())
      if (r.code) throw new Error(tr('Couldn’t open the download', '无法打开下载的安装包', '無法打開下載的安裝檔'))
      return r.out.trim()
    }
    const room = await this.room()
    const next = join(room, 'Galley.app')
    await mkdir(room, { recursive: true })
    await rm(next, { recursive: true, force: true })
    const at = await mkdtemp(join(tmpdir(), 'galley-'))
    await sh('hdiutil', 'attach', '-quiet', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', at, file)
    try {
      await sh('ditto', join(at, 'Galley.app'), next)
    } finally {
      await run('hdiutil', ['detach', '-quiet', '-force', at], tmpdir())
      await rm(at, { recursive: true, force: true }).catch(() => {})
    }
    await sh('codesign', '--verify', '--deep', '--strict', next)
    const plist = join(next, 'Contents/Info.plist')
    const [id, v] = [await sh('plutil', '-extract', 'CFBundleIdentifier', 'raw', plist), await sh('plutil', '-extract', 'CFBundleShortVersionString', 'raw', plist)]
    if (id !== 'local.zhupi.app' || v !== version) throw new Error(tr('The download doesn’t match its checksum', '下载的安装包校验不符', '下載的安裝檔驗證不符'))
    // 换上打不开的，就再也没有办法更新了
    const needs = await sh('plutil', '-extract', 'LSMinimumSystemVersion', 'raw', plist)
    if (newer(needs, process.getSystemVersion())) {
      await rm(next, { recursive: true, force: true })
      const no = tr(`Galley ${version} needs macOS ${needs}`, `Galley ${version} 需要 macOS ${needs}`, `Galley ${version} 需要 macOS ${needs}`)
      this.unfit.set(version, no)
      throw new Error(no)
    }
    return next
  }

  /** 换上新版；不成功时保留原来的。 */
  swap(): boolean {
    if (!this.staged || !this.bundle) return false
    const old = join(dirname(this.staged), `old-${Date.now()}.app`)
    try {
      renameSync(this.bundle, old)
    } catch {
      return false
    }
    try {
      renameSync(this.staged, this.bundle)
    } catch {
      renameSync(old, this.bundle)
      return false
    }
    this.staged = null
    return true
  }

  /** 等当前进程退出后重新打开。 */
  reopen(background: boolean) {
    const env = Object.entries(process.env).flatMap(([k, v]) => (k.startsWith('ZHUPI_') ? ['--env', `${k}=${v}`] : []))
    const args = [...(background ? ['-g', '-j'] : []), '-n', ...env, this.bundle!]
    spawn('/bin/sh', ['-c', 'while kill -0 "$0" 2>/dev/null; do sleep 0.1; done; sleep 0.3; exec /usr/bin/open "$@"', String(process.pid), ...args], { detached: true, stdio: 'ignore' }).unref()
  }

  /** 换下的旧版在下次启动时清掉。 */
  private async clean() {
    if (!this.bundle) return
    await rm(join(dirname(this.bundle), '.galley-update'), { recursive: true, force: true }).catch(() => {})
    for (const f of await readdir(ROOM).catch(() => [])) {
      const v = /^Galley-([\d.]+)\.dmg$/.exec(f)?.[1]
      if (f.startsWith('old-') || (v && !newer(v, this.state.current))) await rm(join(ROOM, f), { recursive: true, force: true }).catch(() => {})
    }
  }
}
