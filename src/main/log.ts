import { appendFileSync, mkdirSync } from 'node:fs'
import { mkdir, open, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { LogArea, LogEntry } from '../shared/types'

// 每行一条 JSON，只存在本机。写满 PART 换一个文件，旧的按天数和总量清掉。
const PART = 10 << 20
const MOST = 60 << 20
const DAYS = 14
const LONG = 400000
/** 给界面看的只读最后这么多。 */
const TAIL = 2 << 20
/** 每条最多给界面这么长，全文在文件里。 */
const SHOWN = 20000

let dir: string | null = null
let file = ''
let size = 0
let lines: string[] = []
let timer: NodeJS.Timeout | null = null

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`

const files = async () => (await readdir(dir!).catch(() => [])).filter((f) => /^\d{4}-\d\d-\d\d-\d+\.log$/.test(f)).sort(new Intl.Collator('en', { numeric: true }).compare)

/** 没有调用它之前什么也不记。 */
export async function startLog(to: string): Promise<void> {
  mkdirSync(to, { recursive: true })
  dir = to
  const last = (await files()).at(-1)
  if (last?.startsWith(day(new Date()))) {
    file = last
    size = (await stat(join(to, last))).size
  }
  await prune()
}

async function prune() {
  const all = await Promise.all((await files()).map(async (f) => ({ f, size: (await stat(join(dir!, f)).catch(() => null))?.size ?? 0 })))
  const oldest = day(new Date(Date.now() - DAYS * 86400000))
  let sum = all.reduce((n, x) => n + x.size, 0)
  for (const x of all) {
    if (x.f === file || (sum <= MOST && x.f >= oldest)) continue
    sum -= x.size
    await rm(join(dir!, x.f), { force: true }).catch(() => {})
  }
}

const HIDDEN = /token|password|secret|api_?key|authorization|authurl/i

function tidy(this: any, key: string, value: unknown) {
  const raw = this[key]
  if (ArrayBuffer.isView(raw)) return `<${raw.byteLength} bytes>`
  if (typeof value === 'string' && HIDDEN.test(key)) return '<hidden>'
  return value
}

export function log(area: LogArea, what: string, data?: unknown, more: { ms?: number; error?: string } = {}): void {
  if (!dir) return
  const now = new Date()
  const head = { at: `${day(now)} ${clock(now)}`, area, what, ...more }
  try {
    const text = data === undefined ? undefined : JSON.stringify(data, tidy)
    const body = text === undefined ? '' : `,"data":${text.length > LONG ? JSON.stringify(`${text.slice(0, LONG)}… +${text.length - LONG}`) : text}`
    lines.push(`${JSON.stringify(head).slice(0, -1)}${body}}\n`)
  } catch {
    return
  }
  timer ??= setTimeout(flushLog, 400).unref()
}

export function flushLog(): void {
  if (timer) clearTimeout(timer)
  timer = null
  if (!dir || !lines.length) return
  const text = lines.join('')
  lines = []
  const today = day(new Date())
  if (!file.startsWith(today) || size > PART) {
    file = `${today}-${file.startsWith(today) ? Number(/-(\d+)\.log$/.exec(file)![1]) + 1 : 1}.log`
    size = 0
    void prune()
  }
  try {
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, file), text)
    size += Buffer.byteLength(text)
  } catch {}
}

/** 最近的几条，新的在前。 */
export async function readLog(most = 400): Promise<LogEntry[]> {
  if (!dir) return []
  flushLog()
  const out: LogEntry[] = []
  for (const f of (await files()).reverse()) {
    const h = await open(join(dir, f)).catch(() => null)
    if (!h) continue
    try {
      const { size } = await h.stat()
      const from = Math.max(0, size - TAIL)
      const buf = Buffer.alloc(size - from)
      await h.read(buf, 0, buf.length, from)
      const rows = buf.toString('utf8').split('\n').slice(from ? 1 : 0, -1).reverse()
      for (const r of rows) {
        if (out.length >= most) return out
        try {
          const { data, ...rest } = JSON.parse(r)
          const text = data === undefined || typeof data === 'string' ? data : JSON.stringify(data, null, 2)
          out.push({ ...rest, data: text?.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text })
        } catch {}
      }
      // 长的一条可能占满了读出的这一段
      if (from) break
    } finally {
      await h.close()
    }
  }
  return out
}

export async function clearLog(): Promise<void> {
  if (!dir) return
  flushLog()
  for (const f of await files()) await rm(join(dir, f), { force: true })
  file = ''
  size = 0
}

export const logFolder = async () => {
  flushLog()
  if (dir) await mkdir(dir, { recursive: true })
  return dir!
}
