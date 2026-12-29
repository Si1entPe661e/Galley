import { ADDRESS, MATH, uncommented } from './text'

// 论文自己定义的命令：显示源码里的公式和正文时，换成它们的定义。

export interface Macro {
  args: number
  /** 第一个参数可以省，省去时用它。 */
  opt?: string
  body: string
  /** 后面可以带星号和大小，如 \abs*{x}、\abs[\big]{x}。 */
  star?: boolean
  /** 指向系统自带的命令，不再展开。 */
  end?: boolean
}
export type Macros = Record<string, Macro>

const NAME = String.raw`(?:\{\s*\\([a-zA-Z]+)\s*\}|\\([a-zA-Z]+))`
const FORMS = [
  new RegExp(String.raw`\\(?:(?:(?:re)?new|provide)command|DeclareRobustCommand)\*?\s*${NAME}\s*(?:\[(\d)\])?\s*(?:\[([^\]]*)\])?\s*(?=\{)`, 'y'),
  /\\(?:[egx]?def)\s*(?:\\([a-zA-Z]+))()\s*((?:#\d)*)\s*(?=\{)/y,
  new RegExp(String.raw`\\DeclareMathOperator(\*?)\s*${NAME}\s*(?=\{)`, 'y'),
  new RegExp(String.raw`\\DeclarePairedDelimiter\s*${NAME}\s*(?=\{)`, 'y'),
  new RegExp(String.raw`\\(?:New|Renew|Provide|Declare)DocumentCommand\s*${NAME}\s*\{([\sm]*)\}\s*(?=\{)`, 'y'),
  /\\let\s*\\([a-zA-Z]+)\s*=?\s*(\\[a-zA-Z]+)/y,
  /\\(?:re)?newenvironment\*?\s*\{([a-zA-Z]+\*?)\}\s*(?=\{)/y
]
/** 要执行才知道结果的，不展开。 */
const RUNS = /@|\\(?:if|else|fi|or|expandafter|csname|[egx]?def|let|(?:re)?newcommand|(?:begin|end)group|[be]group|aftergroup|futurelet|global|advance|catcode|the|write|read|input|setcounter|newif|(?:Class|Package|Generic)(?:Error|Warning|Info))(?![a-z])|\\begin\{(?!array|cases|[a-zA-Z]*matrix|aligned|gathered|split)/
/** 单独成行的公式从哪里起、到哪里止；常给它们起短名字，如 \be … \ee。 */
const DISPLAY = 'equation|align|alignat|aligned|alignedat|gather|gathered|multline|eqnarray|IEEEeqnarray|subequations|flalign|displaymath'
export const FRAME = new RegExp(String.raw`\\(?:begin|end)\s*\{(?:${DISPLAY})\*?\}`, 'g')
/** 环境本身也是一对命令，如 \align 和 \endalign。 */
const DIRECT = new RegExp(String.raw`^\\(end)?(${DISPLAY})$`)
const frame = (s: string) => s.replace(DIRECT, (_, end, name) => `\\${end || 'begin'}{${name}}`)

/** 前后两个短名字一起定义的。 */
const PAIR = /\\def\s*\\([a-zA-Z]+)\s*#1\s*\\([a-zA-Z]+)\s*(?=\{)/y

/** 只是一个环境的开头，换个短名字：\bi。 */
const SHORT = /^\\begin\{[a-zA-Z]+\*?\}$/

/** 从 i 处的括号起到配对的括号后面；不是括号就没有。 */
export function closing(s: string, i: number, open = '{', close = '}'): number {
  if (s[i] !== open) return -1
  let depth = 0
  for (let k = i; k < s.length; k++) {
    if (s[k] === '\\') k++
    else if (s[k] === '{' || s[k] === open) depth++
    else if ((s[k] === '}' || s[k] === close) && --depth === 0) return k + 1
  }
  return -1
}

/** 一个文件里定义的命令，写进 out。类文件里丢掉参数的，是没有启用的选项，照样当作会印。 */
export function macrosIn(text: string, out: Macros = {}, cls = false): Macros {
  const s = uncommented(text)
  // complexity 把段落符号 \P 改作复杂度类。论文自己的定义优先。
  if (/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{(?:[^{}]*,)?\s*complexity\s*[,}]/.test(s)) out.P ??= { args: 0, body: '\\mathsf{P}' }
  const put = (name: string, m: Macro) => {
    if (!m.args) m.body = frame(m.body)
    if ((RUNS.test(m.body.replace(FRAME, '')) && !SHORT.test(m.body)) || m.body.length > 600 || (cls && m.args && !m.body.includes('#'))) delete out[name]
    else out[name] = m
  }
  for (let i = s.indexOf('\\'); i >= 0; i = s.indexOf('\\', i)) {
    let to = i + 2
    // \def\be#1\ee{\begin{equation}#1\end{equation}}
    PAIR.lastIndex = i
    const pair = PAIR.exec(s)
    if (pair && closing(s, PAIR.lastIndex) > 0) {
      const end = closing(s, PAIR.lastIndex)
      const halves = s.slice(PAIR.lastIndex + 1, end - 1).split('#1')
      if (halves.length === 2 && halves.every((h) => h.search(FRAME) >= 0)) halves.forEach((body, k) => put(pair[k + 1], { args: 0, body }))
      i = end
      continue
    }
    for (const [k, form] of FORMS.entries()) {
      form.lastIndex = i
      const m = form.exec(s)
      if (!m) continue
      const at = form.lastIndex
      if (k === 5) {
        const old = out[m[2].slice(1)]
        put(m[1], old ? { ...old } : { args: 0, body: m[2], end: true })
        to = at
        break
      }
      const end = closing(s, at)
      if (end < 0) break
      const body = s.slice(at + 1, end - 1).trimStart().replace(/(?<!\\)\s+$/, '')
      to = end
      if (k === 0) put(m[1] ?? m[2], { args: Number(m[3] ?? 0), body, ...(m[4] !== undefined && { opt: m[4] }) })
      else if (k === 1) put(m[1], { args: m[3].length / 2, body })
      else if (k === 2) put(m[2] ?? m[3], { args: 0, body: `\\operatorname${m[1]}{${body}}` })
      else if (k === 4) put(m[1] ?? m[2], { args: m[3].replace(/\s/g, '').length, body })
      else {
        const next = end + /^\s*/.exec(s.slice(end, end + 80))![0].length
        const last = closing(s, next)
        if (last < 0) break
        const tail = s.slice(next + 1, last - 1)
        if (k === 6) {
          // 只认直接包着公式的环境。
          const open = frame(body), close = frame(tail.trim())
          if (open.search(FRAME) !== 0 || close !== open.replace(/^\\begin/, '\\end')) {
            to = i + 2
            break
          }
          put(`begin{${m[1]}}`, { args: 0, body: open })
          put(`end{${m[1]}}`, { args: 0, body: close })
        } else put(m[1] ?? m[2], { args: 1, star: true, body: `${body} #1 ${tail}` })
        to = last
      }
      break
    }
    i = to
  }
  return out
}

/** 一篇论文里定义的命令：先是样式文件，再是正文。 */
export function macrosOf(texts: Record<string, string>): Macros {
  const out: Macros = {}
  const files = Object.keys(texts).filter((f) => /\.(?:tex|ltx|sty|cls)$/i.test(f))
  for (const style of [true, false]) for (const f of files) if (/\.(?:sty|cls)$/i.test(f) === style) macrosIn(texts[f], out, /\.cls$/i.test(f))
  return out
}

const LIMIT = 20000

const WHOLE = new RegExp(`${MATH.source}|${ADDRESS.source}`, 'y')
/** 从 at 处起的一处公式或网址。 */
function whole(tex: string, at: number): string {
  WHOLE.lastIndex = at
  return WHOLE.exec(tex)?.[0] ?? ''
}

/** 这个命令的定义；定义又只是另一个命令的，算那一个的。 */
function meaning(name: string, macros: Macros, busy: string[]): Macro | null {
  if (busy.length > 11) return null
  const seen = [...busy]
  for (let at = name; Object.hasOwn(macros, at) && !seen.includes(at); ) {
    const m = macros[at]
    const next = m.args || m.end ? '' : /^\\([a-zA-Z]+)$/.exec(m.body)?.[1]
    if (!next || !macros[next]?.args) return m
    seen.push(at)
    at = next
  }
  return null
}

/** 把自定义的命令换成定义；展开不了的留着原样。prose 时只换正文里的，公式和网址不动。 */
export function expand(tex: string, macros: Macros, busy: string[] = [], prose = false): string {
  let out = ''
  let i = 0
  while (i < tex.length) {
    const step = prose ? tex.slice(i).search(/[\\$]/) : tex.indexOf('\\', i) - i
    const at = i + step
    if (at < i || out.length > LIMIT) return out + tex.slice(i)
    out += tex.slice(i, at)
    const kept = prose ? whole(tex, at) || (tex[at] === '$' ? '$' : '') : ''
    if (kept) {
      out += kept
      i = at + kept.length
      continue
    }
    const token = /^\\((?:begin|end)\{[a-zA-Z]+\*?\}|[a-zA-Z]+)/.exec(tex.slice(at, at + 60))?.[1]
    const name = token?.endsWith('}') && !Object.hasOwn(macros, token) ? token.slice(0, token.indexOf('{')) : token
    if (!name) {
      out += tex.slice(at, at + 2)
      i = at + 2
      continue
    }
    const m = meaning(name, macros, busy)
    i = at + name.length + 1
    if (!m) {
      out += `\\${name}`
      continue
    }
    const blank = (k: number) => k + /^\s*/.exec(tex.slice(k, k + 40))![0].length
    const args: string[] = []
    let k = i
    if (m.star) {
      if (tex[k] === '*') k++
      const end = closing(tex, k, '[', ']')
      if (end > 0) k = end
    }
    if (m.opt !== undefined) {
      const end = closing(tex, blank(k), '[', ']')
      args.push(end > 0 ? tex.slice(blank(k) + 1, end - 1) : m.opt)
      if (end > 0) k = end
    }
    while (args.length < m.args) {
      const from = blank(k)
      const end = closing(tex, from)
      const one = end > 0 ? null : /^(?:\\[a-zA-Z]+|\\.|#\d|[^\s{}\\])/.exec(tex.slice(from, from + 60))?.[0]
      if (end < 0 && !one) break
      args.push(end > 0 ? tex.slice(from + 1, end - 1) : one!)
      k = end > 0 ? end : from + one!.length
    }
    if (args.length < m.args) {
      out += `\\${name}`
      continue
    }
    // 参数和定义各自展开以后再拼起来；拼的地方，命令和字母之间隔开
    const own = args.map((a) => expand(a, macros, busy, prose))
    const full = (m.end ? m.body : expand(m.body, macros, [...busy, name], prose)).replace(/(\\[a-zA-Z]+)?(?<!(?<!\\)\\)#(\d)(?=([a-zA-Z]?))/g, (_, before = '', n: string, next: string) => {
      const a = own[Number(n) - 1] ?? ''
      return before + (before && /^[a-zA-Z]/.test(a) ? ' ' : '') + a + (next && /\\[a-zA-Z]+$/.test(a) ? ' ' : '')
    })
    i = m.args ? k : i
    // 定义以命令结尾时，和后面的字母隔开
    out += full + (/\\[a-zA-Z]+$/.test(full) && /[a-zA-Z]/.test(tex[i] ?? '') ? ' ' : '')
  }
  return out
}
