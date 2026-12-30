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

/** 光标处正在挑 paper 里的哪一条批注，写成 @论文#序号；query 是 # 后面的。 */
export function picking(text: string, caret: number, papers: string[]): { from: number; paper: string; query: string } | null {
  const before = text.slice(0, caret)
  const from = [...before.matchAll(START)].at(-1)?.index
  if (from === undefined) return null
  const rest = before.slice(from + 1)
  const paper = papers.filter((p) => rest.startsWith(`${p}#`)).sort((a, b) => b.length - a.length)[0]
  const query = paper && rest.slice(paper.length + 1)
  return query === undefined || /[\s@]/.test(query) ? null : { from, paper, query }
}

/** 文字里各处用 @ 提到的名称，和 @ 的位置；同一处有几个都对得上时取最长的。 */
function spots(text: string, names: string[]): { at: number; name: string }[] {
  return [...text.matchAll(START)].flatMap(({ index: at }) => {
    const rest = text.slice(at + 1)
    let name = ''
    for (const n of names) if (n.length > name.length && rest.startsWith(n) && !AUX_NAME.test(rest[n.length] ?? '')) name = n
    return name ? [{ at, name }] : []
  })
}

/** 提到的名称，按出现的先后，重复的只算一次。 */
export const mentioned = (text: string, names: string[]): string[] => [...new Set(spots(text, names).map((s) => s.name))]

/** 把文字在提到的地方切开；name 是提到的名称。 */
export function split(text: string, names: string[]): { text: string; name?: string }[] {
  const out: { text: string; name?: string }[] = []
  let done = 0
  for (const { at, name } of spots(text, names)) {
    if (at < done) continue
    if (at > done) out.push({ text: text.slice(done, at) })
    done = at + 1 + name.length
    out.push({ text: text.slice(at, done), name })
  }
  if (done < text.length) out.push({ text: text.slice(done) })
  return out
}

/** 别的论文在 @ 后面怎么写：在这篇的项目里的写相对路径，别处的写文件名；已经用掉的，往前加上文件夹。 */
export function paperName(path: string, root: string, taken: (name: string) => boolean): string {
  if (path.startsWith(`${root}/`)) return path.slice(root.length + 1)
  const parts = path.split('/').filter(Boolean)
  let n = 1
  while (n < parts.length && taken(parts.slice(-n).join('/'))) n++
  return parts.slice(-n).join('/')
}

export interface Suggestions {
  papers: string[]
  skills: Skill[]
  files: string[]
}

const fit = (name: string, query: string) => {
  const at = name.toLowerCase().indexOf(query)
  return at <= 0 ? at : /[\s/_.:-]/.test(name[at - 1]) ? 1 : 2
}

/** 开头对得上的在前，其次是词首，再次是其他位置。 */
export function suggest(query: string, skills: Skill[], files: string[], papers: string[] = []): Suggestions {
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
  const last = (f: string) => (q.includes('/') ? f : f.slice(f.lastIndexOf('/') + 1))
  return { papers: pick(papers, last, 6), skills: pick(own, (s) => s.name, 6), files: pick(files.filter((f) => !papers.includes(f)), last, 6) }
}
