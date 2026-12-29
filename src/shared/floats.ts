import { captionsIn, commandsIn, ctable, group, optionTitle } from './tex'

/** 自己有编号的浮动体；里面的子图、子表不算。 */
export const FLOAT = /^(?!sub)(?:[a-zA-Z]*(?:table|figure)|(?:xl|super)tabular|(?:long|tall)tblr|algorithm\d*[a-z]?|listing|lstlisting|scheme|chart)\*?$/
/** 不在浮动体里、用 \captionof 写了标题的，一般就圈在这些里面。 */
const BLOCK = /^(?:minipage|center|strip|adjustbox)\*?$/
const kindOf = (name: string) => (/tab|tblr/.test(name) ? 'table' : /figure/.test(name) ? 'figure' : name.replace(/^lst|[\d*].*$/g, ''))

interface Caption {
  start: number
  end: number
  title: string
  /** \captionof 写明的，或者选项里带标题的那个环境。 */
  kind?: string
}

/** 一段源码里的各个标题，写在选项里的，范围从环境或命令的开头算起。 */
function titlesIn(s: string): Caption[] {
  const out: Caption[] = captionsIn(s).map(({ start, end, text, of }) => ({ start, end, title: text, kind: of && kindOf(of) }))
  for (const m of s.matchAll(/\\(?:begin\s*\{([a-zA-Z*]+)\}|ctable)\s*(?=\[)/g)) {
    const options = group(s, m.index + m[0].length, '[]')
    const title = options && optionTitle(s.slice(m.index, options.end))?.text
    const end = m[1] ? options?.end : ctable(s, m.index)?.end
    if (title && end) out.push({ start: m.index, end, title, kind: m[1] ? kindOf(m[1]) : /(?:^|[,\s])figure\b/.test(options.text) ? 'figure' : 'table' })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** m 是必有的参数，s 是可有可无的星号，opt 是省去方括号时的默认值。 */
type Arg = 'm' | 's' | { opt: string }

/** 带标题的自定义命令：有哪些参数，标题和读入的文件怎么由参数拼成。 */
interface Macro {
  takes: Arg[]
  title: string
  kind?: string
  body: string
}

export function floatMacros(s: string): Map<string, Macro> {
  const out = new Map<string, Macro>()
  const add = (name: string, takes: Arg[], body: string | undefined) => {
    if (!body) return
    const { title = '', kind = [...body.matchAll(/\\begin\s*\{([^{}]+)\}/g)].filter((m) => FLOAT.test(m[1])).map((m) => kindOf(m[1]))[0] } = titlesIn(body)[0] ?? {}
    if ((title && /#\d/.test(title)) || /\\(?:ctable\b|begin\s*\{(?:\w*table|tabular\w*|(?:long|tall)?tblr)\*?\})/.test(body)) out.set(name, { takes, title, kind, body })
  }
  for (const { name, args, opt, body } of commandsIn(s))
    add(name, Array.from({ length: args }, (_, i) => (!i && opt !== undefined ? { opt } : 'm')), body)
  for (const m of s.matchAll(/\\(?:New|Renew|Provide|Declare)DocumentCommand\s*\{?\s*(\\[a-zA-Z@]+)\s*\}?/g)) {
    const spec = group(s, m.index + m[0].length)
    if (!spec) continue
    const takes: Arg[] = []
    for (let i = 0; i < spec.text.length; i++) {
      const t = spec.text[i]
      const value = group(spec.text, i)
      if (value) i = value.end - 1
      else if (t === 'm' || t === 's') takes.push(t)
      else if (/[a-zA-Z]/.test(t)) takes.push({ opt: t === 'O' ? group(spec.text, i + 1)?.text ?? '' : '' })
    }
    add(m[1], takes, group(s, spec.end)?.text)
  }
  for (const m of s.matchAll(/\\def\s*(\\[a-zA-Z@]+)((?:#\d)+)(?=\{)/g)) add(m[1], Array<Arg>(m[2].length / 2).fill('m'), group(s, m.index + m[0].length)?.text)
  return out
}

interface Place {
  start: number
  end: number
  title: string
  kind?: string
  /** 命令换成定义以后的样子。 */
  body?: string
  args?: { start: number; end: number }[]
  /** 第 n 个参数换成别的字以后的样子。 */
  with?: (n: number, text: string) => string
}

/** 名字拼出来的命令，写成平常的样子。 */
const NAMED = /\\(?:csname\s*([a-zA-Z@]+)\s*\\endcsname|@nameuse\s*\{([a-zA-Z@]+)\})(?=([a-zA-Z]?))/g

/** 一份源码里各个带标题的浮动体和命令，外层在前。 */
export function placesIn(s: string, macros: Map<string, Macro>): Place[] {
  const out: Place[] = []
  const open: { name: string; start: number }[] = []
  const envs: { name: string; start: number; end: number }[] = []
  for (const m of s.matchAll(/\\(begin|end)\s*\{([^{}]+)\}|\\[a-zA-Z@]+/g)) {
    if (m[1] === 'begin') open.push({ name: m[2], start: m.index })
    else if (m[1]) {
      const k = open.findLastIndex((e) => e.name === m[2])
      if (k >= 0) envs.push({ ...open.splice(k)[0], end: m.index + m[0].length })
    } else if (macros.has(m[0])) {
      const { takes, title, kind, body } = macros.get(m[0])!
      const args: { text: string; start: number; end: number }[] = []
      const fill = (t: string, texts = args.map((a) => a.text)) => t.replace(/#(\d)/g, (_, n) => texts[n - 1] ?? '').replace(NAMED, (_, a, b, next) => `\\${a ?? b}${next && ' '}`)
      let at = m.index + m[0].length
      for (const kind of takes) {
        const star = kind === 's' && /^\s*\*/.exec(s.slice(at, at + 20))
        const g = star ? { text: '*', start: at, end: at + star[0].length } : kind === 's' ? null : group(s, at, kind === 'm' ? '{}' : '[]')
        if (!g && kind === 'm') break
        args.push(g ?? { text: typeof kind === 'object' ? kind.opt : '', start: at, end: at })
        at = g?.end ?? at
      }
      // 命令的定义里又提到它自己、参数不全的，不是在排表
      if (args.length === takes.length) out.push({ start: m.index, end: at, title: fill(title), kind, body: fill(body), args, with: (n, text) => fill(body, args.map((a, i) => (i === n ? text : a.text))) })
    }
  }
  // 从里到外，在哪些环境里面
  const around = (c: Caption) => envs.filter((e) => e.start <= c.start && c.end <= e.end && e.name !== 'document').sort((a, b) => b.start - a.start)
  const own = titlesIn(s).flatMap((c) => {
    const all = around(c)
    const float = all.findIndex((e) => FLOAT.test(e.name))
    // 子图、子表的标题不是整张图、整张表的
    return all.slice(0, float < 0 ? undefined : float).some((e) => /^sub/.test(e.name)) ? [] : [{ ...c, all: float < 0 ? all.slice(0, 1).filter((e) => BLOCK.test(e.name)) : all.slice(0, float + 1), kind: c.kind ?? (all[float] && kindOf(all[float].name)) }]
  })
  for (const c of own) {
    const { start, end, title, kind, all } = c
    out.push({ start, end, title, kind })
    // 一个浮动体里并排着几张的，各管自己所在的那一格
    for (const e of all) if (own.find((o) => o.all.includes(e)) === c) out.push({ start: e.start, end: e.end, title, kind })
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end)
}
