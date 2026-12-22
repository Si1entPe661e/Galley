import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

const EXTRA = [
  '/Library/TeX/texbin',
  '/opt/homebrew/bin',
  '/usr/local/bin',
  join(homedir(), '.local/bin'),
  join(homedir(), '.cargo/bin')
]

/** 从访达启动的应用拿不到终端里的 PATH，这里从登录 shell 读取。 */
export const ready: Promise<void> = new Promise((resolve) => {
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
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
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
}

export function run(cmd: string, args: string[], cwd: string, timeout = 180000, env?: Record<string, string>): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, env: { ...process.env, ...env }, maxBuffer: 32 << 20, encoding: 'latin1' }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0
      resolve({ code, out: stdout + stderr })
    })
  })
}
