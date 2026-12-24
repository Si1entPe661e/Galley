import { dirname, join, normalize, relative } from 'node:path'
import { DEFINES } from '../shared/looks'
import type { Span } from '../shared/types'

// 只排论文里的几处：导言区不变，正文只留下包含它们的段落，其余留空。
// 文件名与行号都和原来一样，报错和 SyncTeX 可以直接对应。

export type Spot = Span

/** 编号从多少接着算，使单独排出来的编号与全文一致。 */
export type Labels = Map<string, { counter: string; n: number }>

/** 往往包住整篇正文的环境：保留首尾，里面照样按段落取舍。 */
const SHELL = /^(?:CJK\*?|spacing|(?:single|double|onehalf)spac(?:e|ing)\*?|landscape|appendices|refsection|refsegment|adjustwidth\*?|sloppypar|otherlanguage\*?|flushleft|linenumbers)$/
/** 独占一行的读入：几章连着写时，也能只留其中一章。 */
const READ = /^[ \t]*\\(?:input|include|subfile)\s*\{[^{}\n]+\}[ \t]*$/gm
const TOKEN = /\\(begin|end)\s*\{([^{}]+)\}|\\(begingroup|bgroup|endgroup|egroup)(?![a-zA-Z@])|\\[\s\S]|[{}]|\n[ \t]*\n\s*/g
const VERBATIM = /(\\begin\{(verbatim\*?|lstlisting|minted|comment|filecontents\*?)\})([\s\S]*?)(\\end\{\2\})/g
/** 参数不会是文件名的命令。 */
const OTHER = /^\\(?:[a-zA-Z@]*(?:ref|cite[a-zA-Z]*|label)|caption|begin|end|(?:sub)*section|chapter|part|(?:sub)?paragraph|includegraphics|bibliography|text\w+|emph|footnote|(?:usepackage|documentclass|RequirePackage))\*?$/

const spaces = (s: string) => s.replace(/[^\n]/g, ' ')

/** 注释与逐字的内容换成等长的空格。 */
const code = (text: string) =>
  text.replace(VERBATIM, (_, a: string, _n, b: string, c: string) => a + spaces(b) + c).replace(/(?<!\\)((?:\\\\)*)(%[^\n]*)/g, (_, a: string, b: string) => a + spaces(b))

const posix = (p: string) => p.split('\\').join('/')
export const plain = (p: string) => posix(normalize(p)).replace(/\.(?:tex|ltx|tikz)$/i, '')
export const nameOf = (p: string) => p.split('/').at(-1)!

/** 正文的起止。 */
export function bodyOf(main: string): [number, number] | null {
  const text = code(main)
  const from = /\\begin\s*\{document\}/.exec(text)
  const to = text.lastIndexOf('\\end{document}')
  return from && to > from.index ? [from.index + from[0].length, to] : null
}

interface Piece {
  start: number
  end: number
  /** 总要保留。 */
  keep: boolean
}

/** 切成一段一段，环境与花括号不会被切开。 */
export function pieces(text: string, lo = 0, hi = text.length): Piece[] {
  const src = code(text).slice(lo, hi)
  const out: Piece[] = []
  let depth = 0
  let start = 0
  const cut = (end: number, keep = false) => {
    if (end > start) out.push({ start: lo + start, end: lo + end, keep: keep || DEFINES.test(src.slice(start, end)) })
    start = end
  }
  const reads = [...src.matchAll(READ)].flatMap((m) => [m.index, m.index + m[0].length])
  const upTo = (at: number) => {
    while (reads.length && reads[0] <= at) {
      const next = reads.shift()!
      if (!depth && next >= start) cut(next)
    }
  }
  for (const m of src.matchAll(TOKEN)) {
    upTo(m.index)
    const t = m[0]
    if (m[1] && SHELL.test(m[2])) {
      if (depth) continue
      cut(m.index)
      const args = m[1] === 'begin' ? /^(?:\s*(?:\[[^\]\n]*\]|\{[^{}\n]*\}))*/.exec(src.slice(m.index + t.length))![0].length : 0
      cut(m.index + t.length + args, true)
    } else if (m[1] === 'begin' || t === '{' || /^\\b(?:egin)?group$/.test(t)) depth++
    else if (m[1] === 'end' || t === '}' || /^\\e(?:nd)?group$/.test(t)) depth = Math.max(0, depth - 1)
    else if (t[0] === '\n' && !depth && m.index >= start) cut(m.index + t.length)
  }
  upTo(src.length)
  cut(src.length)
  return out
}

/** 前后都不是字母或数字，才算文件名里完整的一截。 */
const within = (name: string, part: string) => {
  for (let i = name.indexOf(part); i >= 0; i = name.indexOf(part, i + 1)) if (!/[\p{L}\p{N}]/u.test(name[i - 1] ?? '') && !/[\p{L}\p{N}]/u.test(name[i + part.length] ?? '')) return true
  return false
}

export interface Call extends Spot {
  /** 参数的写法，和里面可能是文件名的一截。 */
  arg: string
  last: string
}

/** 各份源码去掉注释后的样子。 */
export const codesOf = (sources: Record<string, string>) => new Map(Object.entries(sources).filter(([p]) => /\.(tex|ltx|tikz)$/i.test(p)).map(([p, t]) => [p, code(t)]))

/** 所有可能在读入文件的参数。 */
export function callsIn(codes: Map<string, string>): Call[] {
  const out: Call[] = []
  for (const [file, text] of codes)
    for (const m of text.matchAll(/(\\[a-zA-Z@]+\*?)?\s*(?:\[[^\]\n]*\]\s*)?\{([^{}\n]{1,240})\}|\\input\s+([^\s{}\\]+)/g)) {
      if (m[1] && OTHER.test(m[1])) continue
      const arg = (m[2] ?? m[3]).trim().replace(/^"|"$/g, '')
      const last = plain(nameOf(arg))
      if (last && last !== '.' && !/[\\#]/.test(last)) out.push({ file, start: m.index, end: m.index + m[0].length, arg, last })
    }
  return out
}

/** 哪些地方像是读入了 file，最像的在前。路径由命令拼成时，参数里往往有文件名的一截。 */
export function callersOf(file: string, main: string, calls: Call[]): (Spot & { score: number })[] {
  const target = plain(file)
  const name = nameOf(target)
  const out: (Spot & { score: number })[] = []
  for (const { file: from, start, end, arg, last } of calls) {
    if (from === file || !name.includes(last)) continue
    const exact = !/[\\#]/.test(arg) && [dirname(main), dirname(from)].some((d) => plain(join(d, arg)) === target)
    const score = exact ? 1000 : last === name ? 500 : last.length > 2 && within(name, last) ? last.length : 0
    if (score) out.push({ file: from, start, end, score })
  }
  return out.sort((a, b) => b.score - a.score)
}

/** 从 .aux 读出各个标签的编号。 */
export function labelsIn(aux: string): Labels {
  const out: Labels = new Map()
  for (const m of aux.matchAll(/^\\newlabel\{([^{}]+)\}\{\{[^{}]*?(\d+)\}\{[^{}]*\}(.*)\}$/gm)) {
    const counter = /\{(table|figure|equation)\.[^{}]*\}\{[^{}]*\}$/.exec(m[3])?.[1] ?? (/^tab|^tbl/i.test(m[1]) ? 'table' : /^fig/i.test(m[1]) ? 'figure' : /^eq/i.test(m[1]) ? 'equation' : null)
    if (counter) out.set(m[1], { counter, n: Number(m[2]) })
  }
  return out
}

/** 只留下 spots 的论文；placed 为各处能不能这样单独排。整篇都不行时为 null。 */
export function excerpt(main: string, sources: Record<string, string>, spots: Spot[], labels: Labels = new Map()): { sources: Record<string, string>; placed: boolean[] } | null {
  const body = bodyOf(sources[main] ?? '')
  if (!body) return null
  const codes = codesOf(sources)
  const parts = new Map<string, Piece[]>()
  const held = new Map<string, Set<Piece>>()
  const loose = new Set<string>()
  const calls = new Map<string, Spot | null>()
  let args: Call[] | null = null
  const hold = ({ file, start, end }: Spot, trail: string[]): boolean => {
    if (!codes.has(file) || trail.includes(file) || (file === main && (start < body[0] || end > body[1]))) return false
    if (!parts.has(file)) parts.set(file, file === main ? pieces(sources[file], ...body) : pieces(sources[file]))
    if (file !== main) {
      if (!calls.has(file)) calls.set(file, callersOf(file, main, (args ??= callsIn(codes)))[0] ?? null)
      const call = calls.get(file)
      // 找不到读入它的地方，就直接接在正文末尾
      if (!call) loose.add(file)
      else if (!hold(call, [...trail, file])) return false
    }
    const mine = held.get(file) ?? new Set()
    held.set(file, mine)
    for (const p of parts.get(file)!) if (p.start < end && start < p.end) mine.add(p)
    return true
  }
  const placed = spots.map((s) => hold(s, []))
  if (!placed.includes(true)) return null

  /** 正文里读入的只有定义，也要留下。 */
  const definitions = (file: string, text: string) => {
    const m = /^\s*\\(?:input|include)\s*\{([^{}\\#]+)\}\s*$/.exec(text)
    const hit = m && [dirname(main), dirname(file)].map((d) => plain(join(d, m[1].trim()))).map((p) => [...codes.keys()].find((k) => plain(k) === p)).find(Boolean)
    return !!hit && DEFINES.test(codes.get(hit)!)
  }
  // 标签也可能由命令拼成，如 \label{tab:#1}
  const labelled = (name: string) => {
    const like = labels.has(name) ? [] : [...labels.keys()].filter((k) => k.endsWith(`:${name}`))
    return labels.get(like.length === 1 ? like[0] : name)
  }
  const numbered = (text: string) => {
    for (const m of text.matchAll(/(\\[a-zA-Z@]+\*?)?\s*(?:\[[^\]\n]*\]\s*)?\{([^{}\n]+)\}/g)) {
      const hit = m[1] && m[1] !== '\\label' && OTHER.test(m[1]) ? undefined : labelled(m[2].trim())
      if (hit) return `\\setcounter{${hit.counter}}{${hit.n - 1}}`
    }
    return ''
  }
  const out = { ...sources }
  for (const [file, mine] of held) {
    const text = sources[file]
    const src = codes.get(file)!
    const [lo, hi] = file === main ? body : [0, text.length]
    let now = ''
    for (const p of parts.get(file)!) {
      const s = text.slice(p.start, p.end)
      const c = src.slice(p.start, p.end)
      now += mine.has(p) ? numbered(c) + s : p.keep || definitions(file, c) ? s : s.replace(/[^\n]+/g, '')
    }
    const more = file === main ? [...loose].map((f) => `\\par\\input{${posix(relative(dirname(main), f))}}\\par `).join('') : ''
    out[file] = text.slice(0, lo) + now + more + text.slice(hi)
  }
  return { sources: out, placed }
}
