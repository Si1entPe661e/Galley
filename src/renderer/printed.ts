import symbols from 'katex/src/symbols.ts'
import { ALT, SETTING, normalize, unset, weight } from '../shared/text'
import { closing } from '../shared/macros'
import { LOOKS, SPECIAL, SWITCHES, silent } from './spelling'

// 源码里的一段印在页面的哪几个字上：把它前后的源码也一起对上，这段就从前面那段印完的地方起，到后面那段开始印的地方止。
// 中间印的是什么都算它的：引文、编号、公式不必认得出来。

/** 源码里会印出来的一个字。 */
export interface Sign {
  /** 印出来的字；空的只管 loose。 */
  c: string
  /** 印的是什么说不准，是这一类的字就行。 */
  any?: RegExp
  /** 在源码里的位置。 */
  at: number
  /** 没有印出来要扣多少。 */
  miss: number
  /** 从它以后到下一个字以前，可以多印一些别的：公式里认不出的符号。 */
  loose: boolean
  /** 前面有空白或别的东西，不和上一个字连成一个词。 */
  apart: boolean
  /** 自动印的编号、标题名。 */
  label?: boolean
  /** 只是一个编号，中间不隔空白。 */
  whole?: boolean
  /** 从这里起另起一行。 */
  turn?: boolean
}
/** 页面上印着的一个字。 */
export interface Glyph {
  c: string
  /** 第几行；flow 是在哪一页的哪一栏，隔开的两行不连着读。 */
  line: number
  flow: number
  /** 前面空着。 */
  apart?: boolean
  /** 一句话的末尾。 */
  stop?: boolean
  /** 这一行和上一行隔得远，不是接着读的。 */
  far?: boolean
}

const GREEK = new Map('alpha α beta β gamma γ delta δ epsilon ϵ varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π varpi ϖ rho ρ varrho ϱ sigma σ varsigma ς tau τ upsilon υ phi ϕ varphi φ chi χ psi ψ omega ω'.match(/(\w+) (\S)/g)!.map((s) => s.split(' ') as [string, string]))
/** 说不准的字：引文和编号、它们的头一个字、脚注的记号、公式的编号、证明末尾的方块。 */
const [ANY, OPEN, MARK, NUMBER, BOX] = [/./u, /[\p{L}\p{N}([§¶]/u, /[\d*†‡§¶∥]/, /[()[\]\d.a-z-]/, /[^\p{L}\p{N}.,;:()[\]]/u]
/** 照名字印的函数。 */
const NAMED = /^(?:arccos|arcsin|arctan|arg|cos|cosh|cot|coth|csc|deg|det|dim|exp|gcd|hom|inf|ker|lg|lim|liminf|limsup|ln|log|max|min|Pr|sec|sin|sinh|sup|tan|tanh)$/
const FORMULA = /^(?:equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat|subequations|IEEEeqnarray|dmath)\*?$/
/** 印在别处的一块：不在上下文里读。 */
const FLOATING = /^(?:(?:sideways|wrap|SC|margin|teaser|floating)?(?:figure|table)|algorithm)\*?$/
/** 只管排版的环境，不印自己的名字。 */
const BARE = /^(?:itemize|enumerate|description|list|center|quote|quotation|flush(?:left|right)|minipage|multicols|document|small|footnotesize|tabular[a-z]*|array|spacing|sloppypar)\*?$/
/** 第一个参数是颜色、大小、地址一类，不印。 */
const ASIDE: Record<string, number> = { textcolor: 1, color: 1, colorbox: 1, fcolorbox: 2, href: 1, hypertarget: 1, hyperlink: 1, scalebox: 1, resizebox: 2, raisebox: 1, multicolumn: 2, multirow: 2, parbox: 1, includegraphics: 1, input: 1, include: 1, label: 1, bibliography: 1, bibliographystyle: 1, nocite: 1, index: 1, rule: 2, cmidrule: 1, cline: 1, hhline: 1, hline: 0, toprule: 0, midrule: 0, bottomrule: 0, definecolor: 3, rowcolor: 1, cellcolor: 1, vphantom: 1, hphantom: 1, phantom: 1, begingroup: 0, hyperref: 0 }
const SECTION = /^(?:part|chapter|(?:sub)*section)$/
const [CITE, REF] = [/cite(?!style|text$)|^footcite/i, /(?:^|[a-z])ref(?:range)?$|^nameref$/i]

const DASH = /[\u2010-\u2015\u2212]/g
const [SINGLE, DOUBLE] = [/[\u2018\u2019\u201a\u2032`]/g, /[\u201c-\u201f\u2033]/g]
/** 两边写法不同的同一个字：连接号、引号、连字、大小写、音标。 */
export const glyphs = (s: string) => normalize(s).replace(/['\u2032]['\u2032]|``/g, '"').replace(DASH, '-').replace(SINGLE, "'").replace(DOUBLE, '"').replace(/[´ˆ˜¯˘˙¨˚˝ˇ¸˛\s]/g, '')

/** 大号符号那套字体（OMX）里依次是什么。 */
const LARGE = [...'()[]⌊⌋⌈⌉{}⟨⟩|‖/\\()()[]⌊⌋⌈⌉{}⟨⟩/\\()[]⌊⌋⌈⌉{}⟨⟩/\\/\\⎛⎞⎡⎤⎣⎦⎢⎥⎧⎫⎩⎭⎨⎬⎪|⎝⎠⎜⎟⟨⟩⨆⨆∮∮⨀⨀⨁⨁⨂⨂∑∏∫⋃⋂⨄⋀⋁∑∏∫⋃⋂⨄⋀⋁∐∐ˆˆˆ˜˜˜[]⌊⌋⌈⌉{}√√√√√√√‖↑↓⏟⏟⏟⏟']
/** 大号符号的字体：整个挂在基线下面。 */
export const hangs = (look?: { ascent: number; descent: number }) => !!look && look.ascent < 0.1 && look.descent < -0.4
/** 大号符号的字体里没有说它们是什么，读出来的是号码：宽帽子是 b，求和号是 X。换成它们自己。 */
export const large = (str: string) => str.replace(/[^ ]/g, (c) => LARGE[c.charCodeAt(0)] ?? c)

const LETTER = /[\p{L}\p{N}]/u

/** 源码里紧挨在前后的文字，从整段的开头取起，不把公式和命令切成两半。 */
export function around(source: string, from: number, to: number, least = 1500): { before: string; after: string } {
  const breaks = [...source.matchAll(/\n[ \t\r]*\n/g)]
  const head = breaks.findLast((m) => m.index < from - least)
  const tail = breaks.find((m) => m.index > to + least)
  return { before: source.slice(head ? head.index + head[0].length : 0, from), after: source.slice(to, tail?.index) }
}

/** tex 里从 from 到 to 是要找的一段，前后是它的上下文。whole 是连编号一起换掉的。 */
export function signs(raw: string, from: number, to: number, whole: boolean): Sign[] {
  const blank = (m: string) => ' '.repeat(m.length)
  let tex = unset(raw).replace(SETTING, blank).replace(ALT, blank)
  let out: Sign[] = []
  let limit = tex.length
  let apart = true
  /** 公式里：结束的记号，编不编号。 */
  let math: { end: string; numbered: boolean } | null = null
  const put = (c: string, at: number) => {
    for (const x of glyphs(c)) out.push({ c: x, at, miss: math ? 0.1 : 0.6, loose: !!math, apart }), (apart = false)
  }
  const any = (n: number, at: number, { must = false, label = false, any = ANY } = {}) => {
    for (let k = 0; k < n; k++) out.push({ c: '', any: must && !k ? OPEN : any, at, miss: k ? 0 : must ? 0.6 : label ? 0.05 : 0, loose: false, apart: !k, label, whole: label && n < 9 })
    apart = true
  }
  const edge = (at: number, loose: boolean, turn = false) => {
    out.push({ c: '', at, miss: 0, loose, apart: true, turn })
    apart = true
  }
  /** 标题到这里为止。 */
  const ends = new Set<number>()
  /** 括号里的一组，没有就停在原处。 */
  const group = (i: number, open = '{', close = '}') => {
    const at = i + /^\s*/.exec(tex.slice(i, i + 80))![0].length
    const end = closing(tex, at, open, close)
    return end < 0 ? null : { from: at + 1, to: end - 1, end }
  }
  const options = (i: number) => {
    for (let g = group(i, '[', ']'); g; g = group(i, '[', ']')) i = g.end
    return i
  }
  /** 上下文只在同一条脚注、图注或浮动体里读。 */
  const within = (start: number, end: number) => start < from && end >= to
  const close = () => {
    edge(i, false)
    if (math!.numbered) any(8, i, { any: NUMBER })
    if (math!.end.length > 1 && math!.end !== '\\)') edge(i, false, true)
    math = null
  }
  let i = 0
  while (i < limit) {
    const c = tex[i]
    if (ends.delete(i)) edge(i, false, true)
    if (math?.end && tex.startsWith(math.end, i)) {
      const n = math.end.length
      close()
      i += n
      continue
    }
    if (c === '%') {
      const m = /^%[^\n]*(?:\n[ \t]*)?/.exec(tex.slice(i, i + 4000))!
      i += m[0].length
      continue
    }
    if (/\s|~/.test(c)) {
      const gap = /^\s*/.exec(tex.slice(i, i + 200))![0]
      if (!math && /\n[ \t\r]*\n/.test(gap)) edge(i, false, true)
      apart = true
      i += gap.length || 1
      continue
    }
    if (c === '$') {
      const end = tex[i + 1] === '$' ? '$$' : '$'
      math = { end, numbered: false }
      edge(i, true, end === '$$')
      i += end.length
      continue
    }
    if (/[{}&]/.test(c) || (math && /[\^_]/.test(c))) {
      i++
      continue
    }
    if (c !== '\\') {
      const pair = !math && /^(?:``|''|---|--)/.exec(tex.slice(i, i + 3))?.[0]
      put(pair ? SPECIAL[pair] : c, i)
      i += pair ? pair.length : 1
      continue
    }
    const name = /^\\([a-zA-Z]+)\*?/.exec(tex.slice(i, i + 60))
    if (!name) {
      const two = tex.slice(i, i + 2)
      if (two === '\\(' || two === '\\[') {
        math = { end: two === '\\(' ? '\\)' : '\\]', numbered: false }
        edge(i, true, two === '\\[')
      } else if (two === '\\\\') {
        if (math?.numbered) any(8, i, { any: NUMBER })
        edge(i, !!math, true)
      } else if (Object.hasOwn(SPECIAL, two)) put(SPECIAL[two], i)
      i += 2
      continue
    }
    const [all, cmd] = name
    const starred = all.endsWith('*')
    const at = i
    i += all.length
    if (cmd === 'begin' || cmd === 'end') {
      const g = group(i)
      if (!g) continue
      const env = tex.slice(g.from, g.to)
      i = g.end
      // 公式里的矩阵、分情况，不印名字
      if (math) {
        if (cmd === 'begin' && /^(?:array|alignedat|subarray)$/.test(env)) i = group(options(i))?.end ?? i
        continue
      }
      if (cmd === 'end') {
        if (!BARE.test(env) && !FORMULA.test(env) && !FLOATING.test(env)) any(1, at, { any: BOX })
        edge(at, false, true)
        continue
      }
      const stop = tex.indexOf(`\\end{${env}}`, i)
      const end = stop < 0 ? tex.length : stop + env.length + 6
      if (FLOATING.test(env)) {
        if (within(at, end)) (out = []), (limit = Math.max(to, Math.min(limit, end)))
        else if (end <= from || at >= to) i = end
        continue
      }
      if (FORMULA.test(env)) {
        if (/^alignat/.test(env)) i = group(i)?.end ?? i
        if (env === 'subequations') continue
        math = { end: `\\end{${env}}`, numbered: !/\*$|^(?:displaymath|math)$/.test(env) }
        edge(at, true, env !== 'math')
        continue
      }
      // 定理一类先印名字和编号
      const named = !BARE.test(env)
      edge(at, false, true)
      if (named) any(24, at, { label: true })
      const title = group(i, '[', ']')
      // 参数不印：定理的标题印，标题后面的不印
      let k = title?.end ?? i
      for (let g = group(k); g?.from === k + 1; g = group(k)) k = g.end
      if (title && named) tex = tex.slice(0, title.end) + ' '.repeat(k - title.end) + tex.slice(k)
      else i = k
      continue
    }
    if (Object.hasOwn(ASIDE, cmd)) {
      i = options(i)
      // \cmidrule(lr){1-2}
      i = group(i, '(', ')')?.end ?? i
      for (let k = 0; k < ASIDE[cmd]; k++) i = group(i)?.end ?? i
      continue
    }
    if (math) {
      if (GREEK.has(cmd) || GREEK.has(cmd.toLowerCase())) put(GREEK.get(cmd) ?? GREEK.get(cmd.toLowerCase())!.toUpperCase(), at)
      else if (NAMED.test(cmd)) put(cmd, at)
      else if (/^(?:l|c|v|d)?dots[a-z]?$/.test(cmd)) put('...', at)
      else if (REF.test(cmd)) (i = group(i)?.end ?? i), any(10, at, { must: true })
      else {
        // 只印一个运算符的公式也有字可对。
        const s = symbols.math[all]
        if (s?.replace && /^(?:bin|rel|op-token)$/.test(s.group)) put(s.replace, at)
      }
      continue
    }
    if (Object.hasOwn(SPECIAL, all)) {
      put(SPECIAL[all], at)
      continue
    }
    if (/^(?:footnote(?:mark|text)?|thanks|tnote)$/.test(cmd)) {
      const g = cmd === 'footnotemark' ? null : group(options(i))
      if (g && within(at, g.to)) (out = []), any(3, at, { label: true }), (limit = Math.max(to, g.to)), (i = g.from)
      // 整段就是这条脚注：编号留在原处
      else if (g && !raw.slice(from, at).trim() && !raw.slice(g.end, to).trim()) (out = []), any(3, Math.min(at, from - 1), { label: true }), (limit = g.to), (i = g.from)
      else {
        // 另写的脚注在正文里不再印一次编号。
        if (cmd !== 'footnotetext') any(3, at, { any: MARK })
        i = g?.end ?? options(i)
      }
      continue
    }
    if (CITE.test(cmd)) {
      const after = options(i)
      const g = group(after)
      any(60 * (g ? tex.slice(g.from, g.to).split(',').length : 1) + after - i, at, { must: true })
      i = g?.end ?? after
      continue
    }
    if (REF.test(cmd) && cmd !== 'hyperref' && cmd !== 'href') {
      const g = group(options(i))
      any((/^(?:eq|page)?ref$/.test(cmd) ? 10 : 26) + 12 * ((g ? tex.slice(g.from, g.to).split(',').length : 1) - 1), at, { must: true })
      i = g?.end ?? i
      continue
    }
    if (cmd === 'caption') {
      const g = group(options(i))
      if (g && within(at, g.to)) (out = []), (limit = Math.max(to, Math.min(limit, g.to)))
      if (!starred) any(16, at, { label: true })
      i = g ? g.from - 1 : i
      continue
    }
    if (SECTION.test(cmd)) {
      edge(at, false, true)
      if (!starred) any(8, at, { label: true })
      i = options(i)
      const g = group(i)
      if (g) ends.add(g.end)
      continue
    }
    if (cmd === 'par') {
      edge(at, false, true)
      continue
    }
    if (cmd === 'item') {
      const g = group(i, '[', ']')
      edge(at, false, true)
      if (!g) any(6, at, { label: true })
      i = g ? g.from : i
      apart = true
      continue
    }
    if (cmd === 'verb') {
      const end = tex.indexOf(tex[i], i + 1)
      if (end > 0) put(tex.slice(i + 1, end), at), (i = end + 1)
      continue
    }
    // 别的命令：要么只管样子，要么是认不出的几个字
    if (!silent(all) && !Object.hasOwn(LOOKS, cmd) && !Object.hasOwn(SWITCHES, cmd) && !/^\s*[{[]/.test(tex.slice(i, i + 9))) any(6, at)
  }
  if (math) close()
  // 编号不跟着换的，留给前面
  if (!whole) for (const s of out) if (s.at >= from) {
    if (!s.label && (!s.turn || s.loose)) break
    s.at = from - 1
  }
  return out
}

/** 源码里的一个词，从第几个字到第几个字印的。 */
export interface Spelt {
  t: string
  at: number
  from: number
  to: number
}
const ONE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
/** 印出来的字连成的词，公式里的字母不算。 */
export function spelt(list: Sign[]): Spelt[] {
  const out: Spelt[] = []
  list.forEach((s, i) => {
    if (s.any || s.loose || !LETTER.test(s.c)) return
    const last = out.at(-1)
    if (last?.to === i && !s.apart && !ONE.test(s.c) && !ONE.test(last.t)) (last.t += s.c), last.to++
    else out.push({ t: s.c, at: s.at, from: i, to: i + 1 })
  })
  return out
}

/** 词和词先对上：own 里 [from, to) 是要找的，前后的上下文可以对不上；跳过一大片别的字只扣一次。more 是页面上哪几个词更可能是，各加多少。 */
export function chain(own: string[], there: string[], from: number, to: number, more: (j: number) => number): [number, number][] {
  const [DROP, SKIP, LEAP] = [0.5, 0.35, 3.5]
  const [m, n] = [own.length, there.length]
  const w = n + 1
  const id = new Map<string, number>()
  for (const t of own) if (!id.has(t)) id.set(t, id.size)
  const page = Int32Array.from(there, (t) => id.get(t) ?? -1)
  const near = Float32Array.from(there, (_, j) => more(j))
  const trace = new Uint8Array((m + 1) * w)
  let [last, row] = [new Float32Array(w), new Float32Array(w)]
  let best = { n: -Infinity, i: 0, j: 0 }
  for (let i = 0; i <= m; i++) {
    const word = i ? id.get(own[i - 1])! : -2
    const heft = i ? weight(own[i - 1]) : 0
    const mine = i > from && i <= to
    let leap = -Infinity
    for (let j = 0; j <= n; j++) {
      let v = i <= from ? 0 : -Infinity
      let by = 0
      if (i && last[j] - DROP > v) (v = last[j] - DROP), (by = 2)
      if (j) {
        if (page[j - 1] === word) {
          const hit = last[j - 1] + heft + (mine ? near[j - 1] : 0)
          if (hit > v) (v = hit), (by = 1)
        }
        if (row[j - 1] - SKIP > v) (v = row[j - 1] - SKIP), (by = 3)
        // 跳着的时候不再扣
        if (row[j - 1] - LEAP > leap) (leap = row[j - 1] - LEAP), (by |= 8)
        if (leap > v) (v = leap), (by = (by & 8) | 4)
      }
      row[j] = v
      trace[i * w + j] = by
      if (i >= to && v > best.n) best = { n: v, i, j }
    }
    ;[last, row] = [row, last]
  }
  const out: [number, number][] = []
  for (let { i, j } = best; ; ) {
    const by = trace[i * w + j] & 7
    if (!by) return out.reverse()
    if (by === 1) out.push([--i, --j])
    else if (by === 2) i--
    else if (by === 3) j--
    else while (!(trace[i * w + j--] & 8));
  }
}

/** 逐字对：页面上每个字是 own 里第几个印的，都不是的为 -1。[from, to) 是要找的一段；两头接着认得的字时 prev、next 是那两个字，没有时从哪里起、到哪里止都可以。 */
export function fit(own: Sign[], there: Glyph[], from: number, to: number, prev?: Glyph, next?: Glyph): Int32Array {
  const [m, n] = [own.length, there.length]
  const w = n + 1
  const trace = new Int32Array((m + 1) * w)
  const at = (j: number) => (j < 0 ? prev : j < n ? there[j] : next)
  /** 一行的开头：前后都不接着字的也算。 */
  const turn = Array.from({ length: w }, (_, j) => !at(j - 1) || !at(j) || at(j - 1)!.line !== at(j)!.line)
  /** 说不准的字多占一个算多少：再往外没有上下文了，能占就占。 */
  const [head, tail] = [own.findIndex((s) => s.c) + 1 || m + 1, own.findLastIndex((s) => s.c)]
  const more = (i: number) => ((!prev && i >= from && i < head - 1) || (!next && i < to && i > tail) ? 0.01 : -0.002)
  let [last, row] = [new Float32Array(w), new Float32Array(w)]
  let best = { n: -Infinity, i: m, j: n }
  for (let i = 0; i <= m; i++) {
    const s = own[i - 1]
    const extra = s?.loose ? 0.15 : 0.5
    // 引文里也有 and 和逗号：后面的字接着括号的才是引文印完了，其次是年份、编号
    const cited = !s?.any && own[i - 2]?.any && !own[i - 2].label
    // 逗号、句号跟着前面的字，不在另一处开头；一处引文也不印在两处
    const hang = /^[.,;:!?)\]]/.test(own[i]?.c ?? '') ? 0.5 : s?.any && own[i]?.any ? 1.5 : 0
    /** 从各栏的行末跳出去，最好的是哪里。 */
    const off = new Map<number, { n: number; j: number }>()
    for (let j = 0; j <= n; j++) {
      let v = (prev ? !i && !j : i <= from) ? 0 : -Infinity
      let by = 0
      const miss = s?.turn && !turn[j] ? 1 : s?.miss
      if (i && last[j] - miss > v) (v = last[j] - miss), (by = 2)
      // 收尾的引文印完了括号，不接到下一行去
      const leap = there[j - 1]?.far || (!next && i > tail + 2 && turn[j - 1] && /[)\]]/.test(there[j - 2]?.c)) ? 1 : 0
      if (i && j && (s.any ? s.any.test(there[j - 1].c) : s.c === there[j - 1].c)) {
        // 编号不跨行，引文不跨句；句号对着句末的那个
        const fair = !s.any ? (s.c === '.' && !there[j - 1].stop ? 0.8 : 1) : (s.label ? turn[j] && j < n : there[j - 1].stop) ? -1 : more(i - 1)
        const split = s.whole && !s.apart && there[j - 1].apart ? 0.3 : 0
        const open = cited && j > 1 && !/[)\]]/.test(there[j - 2].c) ? (/\d/.test(there[j - 2].c) ? 0.03 : 0.06) : 0
        const hit = last[j - 1] - (s.any ? leap : 0) + fair - split - open
        if (hit > v) (v = hit), (by = 1)
      }
      if (j && row[j - 1] - extra - leap > v) (v = row[j - 1] - extra - leap), (by = 3)
      if (turn[j]) {
        const flow = at(j)?.flow
        for (const [k, o] of off) {
          const land = o.n - (k === flow ? 4 : 1) - hang
          if (land > v) (v = land), (by = -1 - o.j)
        }
        const k = at(j - 1)?.flow ?? -1
        if (v > (off.get(k)?.n ?? -Infinity)) off.set(k, { n: v, j })
      }
      row[j] = v
      trace[i * w + j] = by
      if (!next && i >= to && v > best.n) best = { n: v, i, j }
    }
    ;[last, row] = [row, last]
  }
  const out = new Int32Array(n).fill(-1)
  for (let { i, j } = best; ; ) {
    const by = trace[i * w + j]
    if (!by) return out
    if (by === 1) out[--j] = --i
    else if (by === 2) i--
    else if (by === 3) out[--j] = own[i - 1]?.loose ? i - 1 : -1
    else j = -1 - by
  }
}
