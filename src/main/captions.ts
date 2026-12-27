import type { Span, Titled } from '../shared/types'
import { type Call, callersOf, callsIn, codesOf, nameOf, plain } from './excerpt'

// 一处修改属于哪张表、哪张图：看它在哪个浮动体里，或者它所在的文件被哪里读入。

/** 自己有编号的浮动体；里面的子图、子表不算。 */
const FLOAT = /^(?!sub)(?:[a-zA-Z]*(?:table|figure)|(?:xl|super)tabular|(?:long|tall)tblr|algorithm\d*[a-z]?|listing|lstlisting|scheme|chart)\*?$/
/** 不在浮动体里、用 \captionof 写了标题的，一般就圈在这些里面。 */
const BLOCK = /^(?:minipage|center|strip|adjustbox)\*?$/
const kindOf = (name: string) => (/tab|tblr/.test(name) ? 'table' : /figure/.test(name) ? 'figure' : name.replace(/^lst|[\d*].*$/g, ''))

/** 从 i 处的括号起，取出括号里的内容；不是括号就没有。 */
function group(s: string, i: number, [open, close] = '{}'): { text: string; end: number } | null {
  const at = i + /^\s*/.exec(s.slice(i, i + 200))![0].length
  if (s[at] !== open) return null
  let depth = 0
  for (let k = at; k < s.length; k++) {
    if (s[k] === '\\') k++
    else if (s[k] === '{' || s[k] === open) depth++
    else if ((s[k] === '}' || s[k] === close) && --depth === 0) return { text: s.slice(at + 1, k), end: k + 1 }
  }
  return null
}

interface Caption {
  start: number
  end: number
  tex: string
  /** \captionof 写明的，或者选项里带标题的那个环境。 */
  kind?: string
}

/** 一段源码里的各个标题。 */
function captionsIn(s: string): Caption[] {
  const out: Caption[] = []
  for (const m of s.matchAll(/\\caption(of)?(?![a-zA-Z])\*?/g)) {
    let at = m.index + m[0].length
    const kind = m[1] ? group(s, at) : null
    at = group(s, kind?.end ?? at, '[]')?.end ?? kind?.end ?? at
    const body = group(s, at)
    if (body?.text.trim()) out.push({ start: m.index, end: body.end, tex: body.text, ...(kind && { kind: kindOf(kind.text.trim()) }) })
  }
  // 标题写在选项里的：tabularray 的长表格、程序清单、\ctable
  for (const m of s.matchAll(/\\(?:begin\s*\{([a-zA-Z*]+)\}|ctable)\s*(?=\[)/g)) {
    const options = group(s, m.index + m[0].length, '[]')
    const named = options && /(?:^|[,\s])caption\s*=\s*/.exec(options.text)
    if (!named) continue
    const rest = options.text.slice(named.index + named[0].length)
    const tex = group(rest, 0)?.text ?? /^[^,]*/.exec(rest)![0]
    // \ctable 后面还有列的格式、注和表体
    let end = options.end
    if (!m[1]) for (let g; (g = group(s, end)); ) end = g.end
    if (tex.trim()) out.push({ start: m.index, end, tex, kind: m[1] ? kindOf(m[1]) : /(?:^|[,\s])figure\b/.test(options.text) ? 'figure' : 'table' })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** m 是必有的参数，o 写在方括号里、可以省，s 是一个可有可无的星号。 */
type Arg = 'm' | 'o' | 's'

/** 带标题的自定义命令：有哪些参数，标题和读入的文件怎么由参数拼成。 */
interface Macro {
  takes: Arg[]
  title: string
  kind?: string
  reads: string[]
}

function macrosIn(s: string): Map<string, Macro> {
  const out = new Map<string, Macro>()
  const add = (name: string, takes: Arg[], body: string | undefined) => {
    const title = body && captionsIn(body)[0]
    if (title && /#\d/.test(title.tex)) out.set(name, { takes, title: title.tex, kind: title.kind ?? [...body.matchAll(/\\begin\s*\{([^{}]+)\}/g)].filter((m) => FLOAT.test(m[1])).map((m) => kindOf(m[1]))[0], reads: [...body.matchAll(/\\(?:input|include|includegraphics)\s*(?:\[[^\]]*\]\s*)?\{([^{}]*#\d[^{}]*)\}/g)].map((m) => m[1]) })
  }
  for (const m of s.matchAll(/\\(?:(?:re|provide)?newcommand|providecommand|DeclareRobustCommand)\*?\s*\{?\s*(\\[a-zA-Z@]+)\s*\}?/g)) {
    const count = group(s, m.index + m[0].length, '[]')
    const first = count && group(s, count.end, '[]')
    add(m[1], Array.from({ length: Number(count?.text) || 0 }, (_, i) => (!i && first ? 'o' : 'm')), group(s, first?.end ?? count?.end ?? m.index + m[0].length)?.text)
  }
  for (const m of s.matchAll(/\\(?:New|Renew|Provide|Declare)DocumentCommand\s*\{?\s*(\\[a-zA-Z@]+)\s*\}?/g)) {
    const spec = group(s, m.index + m[0].length)
    if (spec) add(m[1], [...spec.text.replace(/\{[^{}]*\}/g, '').matchAll(/[a-zA-Z]/g)].map(([t]) => (t === 'm' || t === 's' ? t : 'o')), group(s, spec.end)?.text)
  }
  for (const m of s.matchAll(/\\def\s*(\\[a-zA-Z@]+)((?:#\d)+)(?=\{)/g)) add(m[1], Array<Arg>(m[2].length / 2).fill('m'), group(s, m.index + m[0].length)?.text)
  return out
}

interface Place {
  start: number
  end: number
  /** 命令读入的文件，只有名字。 */
  reads: string[]
  title: string
  kind?: string
}

/** 一份源码里各个带标题的浮动体和命令，外层在前。 */
function placesIn(s: string, macros: Map<string, Macro>): Place[] {
  const out: Place[] = []
  const open: { name: string; start: number }[] = []
  const envs: { name: string; start: number; end: number }[] = []
  for (const m of s.matchAll(/\\(begin|end)\s*\{([^{}]+)\}|\\[a-zA-Z@]+/g)) {
    if (m[1] === 'begin') open.push({ name: m[2], start: m.index })
    else if (m[1]) {
      const k = open.findLastIndex((e) => e.name === m[2])
      if (k >= 0) envs.push({ ...open.splice(k)[0], end: m.index + m[0].length })
    } else if (macros.has(m[0])) {
      const { takes, title, kind, reads } = macros.get(m[0])!
      const fill = (t: string) => t.replace(/#(\d)/g, (_, n) => args[n - 1] ?? '')
      const args: string[] = []
      let at = m.index + m[0].length
      for (const kind of takes) {
        const star = kind === 's' && /^\s*\*/.exec(s.slice(at, at + 20))
        const g = star ? { text: '*', end: at + star[0].length } : kind === 's' ? null : group(s, at, kind === 'o' ? '[]' : '{}')
        if (!g && kind === 'm') break
        args.push(g?.text ?? '')
        at = g?.end ?? at
      }
      // 命令的定义里又提到它自己、参数不全的，不是在排表
      if (args.length === takes.length) out.push({ start: m.index, end: at, reads: reads.map((r) => nameOf(plain(fill(r)))), title: fill(title), kind })
    }
  }
  // 从里到外，在哪些环境里面
  const around = (c: Caption) => envs.filter((e) => e.start <= c.start && c.end <= e.end && e.name !== 'document').sort((a, b) => b.start - a.start)
  const own = captionsIn(s).flatMap((c) => {
    const all = around(c)
    const float = all.findIndex((e) => FLOAT.test(e.name))
    // 子图、子表的标题不是整张图、整张表的
    return all.slice(0, float < 0 ? undefined : float).some((e) => /^sub/.test(e.name)) ? [] : [{ c, all: float < 0 ? all.slice(0, 1).filter((e) => BLOCK.test(e.name)) : all.slice(0, float + 1), kind: c.kind ?? (all[float] && kindOf(all[float].name)) }]
  })
  for (const { c, all, kind } of own) {
    const place = { reads: [], title: c.tex, kind }
    out.push({ ...place, start: c.start, end: c.end })
    // 一个浮动体里并排着几张的，各管自己所在的那一格
    for (const e of all) if (own.find((o) => o.all.includes(e))!.c === c) out.push({ ...place, start: e.start, end: e.end })
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end)
}

const tidy = (tex: string) => tex.replace(/\\(?:label|footnote(?:mark|text)?|protect|ignorespaces)(?![a-zA-Z])\s*(?:\[[^\]]*\]|\{(?:[^{}]|\{[^{}]*\})*\})*/g, '').replace(/\\\\(?:\[[^\]]*\])?/g, ' ').replace(/\s+/g, ' ').trim()

const titled = ({ title, kind = '' }: Place): Titled => ({ tex: tidy(title), kind })

/** 各处分别属于哪张表、哪张图。 */
export class Captions {
  private codes: Map<string, string>
  private calls: Call[]
  private places = new Map<string, Place[]>()

  constructor(private main: string, sources: Record<string, string>) {
    this.codes = codesOf(sources)
    this.calls = callsIn(this.codes)
    const own = new Map([...this.codes].map(([file, s]) => [file, macrosIn(s)]))
    const all = new Map([...own.values()].flatMap((m) => [...m]))
    // 几篇论文可以各有一个同名的命令，先用自己文件里的
    for (const [file, s] of this.codes) this.places.set(file, placesIn(s, new Map([...all, ...own.get(file)!])))
  }

  /** 全文的各个标题。 */
  get all(): Titled[] {
    return [...new Map([...this.places.values()].flat().map(titled).map((t) => [`${t.kind} ${t.tex}`, t])).values()]
  }

  of({ file, start, end }: Span, trail: string[] = []): Titled | null {
    const s = this.codes.get(file)
    if (s === undefined || trail.includes(file)) return null
    while (start < end && /\s/.test(s[start])) start++
    while (end > start && /\s/.test(s[end - 1])) end--
    // 连着正文一起改的，大半是这张表才算
    const hit = this.places.get(file)!.findLast((p) => Math.min(p.end, end) - Math.max(p.start, start) >= Math.max(1, 0.6 * (end - start)))
    if (hit) return titled(hit)
    if (file === this.main) return null
    const name = nameOf(plain(file))
    for (const places of this.places.values()) for (const p of places) if (p.reads.includes(name)) return titled(p)
    for (const call of callersOf(file, this.main, this.calls)) {
      // 只对上文件名里的一小截，可能是巧合
      const found = call.score > 0.4 * name.length && this.of(call, [...trail, file])
      if (found) return found
    }
    return null
  }
}
