import type { Skill } from './types'

/** @ 前面是字母、数字时是邮箱之类，不算引用。 */
const START = /(?<![\w.%+-])@/g
const AUX_NAME = /[\w-]/

/** 光标处正在写的引用；from 是 @ 的位置。 */
export function typing(text: string, caret: number): { from: number; query: string } | null {
  const before = text.slice(0, caret)
  const from = [...before.matchAll(START)].at(-1)?.index
  if (from === undefined) return null
  const query = before.slice(from + 1)
  return /[\s@]/.test(query) ? null : { from, query }
}

/** 文字里用 @ 提到的名称，按出现的先后；同一处有几个都对得上时取最长的。 */
export function mentioned(text: string, names: string[]): string[] {
  const out = new Set<string>()
  for (const { index } of text.matchAll(START)) {
    const rest = text.slice(index + 1)
    let best = ''
    for (const n of names) if (n.length > best.length && rest.startsWith(n) && !AUX_NAME.test(rest[n.length] ?? '')) best = n
    if (best) out.add(best)
  }
  return [...out]
}

export interface Suggestions {
  skills: Skill[]
  files: string[]
}

const fit = (name: string, query: string) => {
  const at = name.toLowerCase().indexOf(query)
  return at <= 0 ? at : /[\s/_.:-]/.test(name[at - 1]) ? 1 : 2
}

/** 开头对得上的在前，其次是词首，再次是其他位置。 */
export function suggest(query: string, skills: Skill[], files: string[]): Suggestions {
  const q = query.toLowerCase()
  const pick = <T>(all: T[], name: (x: T) => string, max: number) =>
    all
      .map((x) => ({ x, n: fit(name(x), q) }))
      .filter((r) => r.n >= 0)
      .sort((a, b) => a.n - b.n)
      .slice(0, max)
      .map((r) => r.x)
  const seen = new Set<string>()
  const own = skills.filter((s) => s.enabled && !seen.has(s.name) && seen.add(s.name))
  return { skills: pick(own, (s) => s.name, 6), files: pick(files, (f) => (q.includes('/') ? f : f.slice(f.lastIndexOf('/') + 1)), 6) }
}
