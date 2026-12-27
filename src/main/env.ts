import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { log } from './log'

const EXTRA = [
  '/Library/TeX/texbin',
  '/opt/homebrew/bin',
  '/usr/local/bin',
  join(homedir(), '.local/bin'),
  join(homedir(), '.cargo/bin')
]

/** 从访达启动的应用拿不到终端里的 PATH，这里从登录 shell 读取。 */
export const ready: Promise<void> = new Promise((resolve) => {
  // 测试时只在给定的几个目录里找
  if (process.env.ZHUPI_PATH) return resolve(void (process.env.PATH = process.env.ZHUPI_PATH))
  const shell = process.env.SHELL || '/bin/zsh'
  execFile(shell, ['-ilc', 'printf "<<%s>>" "$PATH"'], { timeout: 6000 }, (_err, stdout) => {
    const found = /<<([\s\S]*?)>>/.exec(stdout ?? '')?.[1] ?? ''
    const all = [...found.split(delimiter), ...(process.env.PATH ?? '').split(delimiter), ...EXTRA]
    process.env.PATH = [...new Set(all.filter(Boolean))].join(delimiter)
    resolve()
  })
})

export async function which(name: string): Promise<string | null> {
  await ready
  return find(name, (process.env.PATH ?? '').split(delimiter))
}

/** 只是用一下的小工具：先在常见的几处找，找到就不等 shell，它启动可能要好几秒。 */
export const handy = async (name: string) => (process.env.ZHUPI_PATH ? null : await find(name, EXTRA)) ?? which(name)

async function find(name: string, dirs: string[]): Promise<string | null> {
  for (const dir of dirs) {
    const p = join(dir, name)
    try {
      await access(p, constants.X_OK)
      return p
    } catch {}
  }
  return null
}

export interface RunResult {
  code: number
  out: string
  /** 超过时限，被停掉。 */
  late: boolean
}

/** 正在运行的命令；应用退出时一起停掉。 */
const running = new Set<ChildProcess>()
process.on('exit', () => running.forEach((c) => halt(c, 'SIGKILL')))

/** latexmk 一类会再启动别的程序，连同它们一起停。 */
function halt(child: ChildProcess, signal: NodeJS.Signals) {
  try {
    if (process.platform === 'win32') child.kill(signal)
    else process.kill(-child.pid!, signal)
  } catch {}
}

const MOST = 32 << 20

/** 定位每一行都要问一次 synctex，不逐次记；cp 后面跟着几百个文件名。 */
const QUIET = /^(synctex|cp)$/
const SYSTEM = /^(hdiutil|ditto|codesign|plutil)$/

export function run(cmd: string, args: string[], cwd: string, timeout = 180000, env?: Record<string, string>, signal?: AbortSignal): Promise<RunResult> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ code: 1, out: '', late: false })
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
    running.add(child)
    const since = Date.now()
    let out = ''
    let err = ''
    let late = false
    let force: NodeJS.Timeout | undefined
    const stop = () => {
      halt(child, 'SIGTERM')
      force ??= setTimeout(() => halt(child, 'SIGKILL'), 2000)
    }
    const timer = setTimeout(() => ((late = true), stop()), timeout)
    signal?.addEventListener('abort', stop, { once: true })
    child.stdout.setEncoding('latin1').on('data', (s: string) => out.length < MOST && (out += s))
    child.stderr.setEncoding('latin1').on('data', (s: string) => err.length < MOST && (err += s))
    const end = (code: number | null) => {
      clearTimeout(timer)
      clearTimeout(force)
      signal?.removeEventListener('abort', stop)
      running.delete(child)
      const name = basename(cmd)
      if (!QUIET.test(name)) {
        const error = late ? 'timeout' : signal?.aborted ? 'stopped' : code ? `exit ${code}` : undefined
        log(SYSTEM.test(name) ? 'app' : 'tex', name, { args, cwd, env, out: (out + err).slice(-12000) }, { ms: Date.now() - since, error })
      }
      resolve({ code: code ?? 1, out: out + err, late })
    }
    child.on('error', () => end(1)).on('close', end)
  })
}
