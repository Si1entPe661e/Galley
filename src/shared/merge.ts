import { INLINE, VERBATIM } from './text'
import type { Version } from './types'

// 几份源码按句对齐，列出逐处的差异。

export interface Unit {
  start: number
  end: number
  /** 忽略空白差异后的内容；段落分隔为 ¶。 */
  key: string
}

const BLOCK =
  /\\begin\{(equation|align|alignat|flalign|gather|multline|eqnarray|displaymath|math|tabular[xy]?|longtable|tabulary|(?:long|tall)?tblr|table|figure|wrapfigure|sidewaystable|sidewaysfigure|tikzpicture|algorithm)(\*?)\}[\s\S]*?\\end\{\1\2\}|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$/y
const HEAD =
  /\\(?:part|chapter|(?:sub)*section|(?:sub)?paragraph|title|author|date|input|include|bibliography|bibliographystyle)\*?(?:\[[^\]]*\])?\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|\\(?:begin|end)\{[^{}]*\}(?:\[[^\]]*\])?(?:\{[^{}]*\})*|%[^\n]*/y
const BREAK = /[ \t]*\r?\n[ \t]*\r?\n\s*/y
const CLOSERS = /[’”"'」』）)\]]*/y
const ABBREVIATION = /(?:^|[\s(~{\[])(?:al|e\.g|i\.e|cf|vs|etc|figs?|eqs?|secs?|tab|refs?|nos?|dr|mr|mrs|ms|prof|st|jr|sr|approx|resp|pp?|vol|eds?|[a-z]|(?:[a-z]\.)+[a-z])$/i

export const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/** 比较与合并时，分段和代码里的空白都算，正文里多空几格不算。 */
const SPACING = new RegExp([VERBATIM.source, INLINE.source, '\\s+'].join('|'), 'g')
export const mergeKey = (s: string) => s.replace(SPACING, (t) => t.startsWith('\\') ? t : /\n[^\S\n]*\n/.test(t) ? '\n\n' : ' ').replace(/^ | $/g, '')

/** 切成句子、公式与图表、标题和段落分隔；导言区与非正文文件按行切。 */
export function units(source: string, prose = true): Unit[] {
  const out: Unit[] = []
  const add = (start: number, end: number) => {
    const key = mergeKey(source.slice(start, end))
    if (key) out.push({ start, end, key })
  }
  const byLine = (from: number, to: number) => {
    let at = from
    for (const line of source.slice(from, to).split('\n')) {
      const lead = line.length - line.trimStart().length
      add(at + lead, at + line.trimEnd().length)
      at += line.length + 1
    }
  }
  if (!prose) {
    byLine(0, source.length)
    return out
  }
  const body = source.indexOf('\\begin{document}')
  let i = Math.max(0, body)
  if (body > 0) byLine(0, body)
  const at = (re: RegExp, k: number) => {
    re.lastIndex = k
    return re.exec(source)?.[0].length ?? 0
  }
  const n = source.length
  while (i < n) {
    const gap = at(BREAK, i)
    if (gap) {
      if (out.length && i + gap < n) out.push({ start: i, end: i + gap, key: '¶' })
      i += gap
      continue
    }
    if (/\s/.test(source[i])) {
      i++
      continue
    }
    const whole = at(BLOCK, i) || at(VERBATIM, i) || at(HEAD, i)
    if (whole) {
      add(i, i + whole)
      i += whole
      continue
    }
    // 一句话
    let j = i
    let depth = 0
    for (; j < n; j++) {
      const c = source[j]
      if (c === '\\') {
        if (j > i && (at(BLOCK, j) || at(VERBATIM, j))) break
        if (j > i && /\n[ \t]*$/.test(source.slice(Math.max(i, j - 40), j)) && (at(HEAD, j) || /^\\(?:bib)?item\b/.test(source.slice(j, j + 9)))) break
        j += (at(INLINE, j) || 2) - 1
      } else if (c === '$') {
        if (j > i && at(BLOCK, j)) break
        const close = /(?:\\.|[^$\\])*\$/y
        close.lastIndex = j + 1
        const m = close.exec(source)
        if (m && !/\n\s*\n/.test(m[0])) j += m[0].length
      } else if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '\n' && at(BREAK, j)) break
      else if (depth <= 0 && /[。！？]/.test(c)) {
        j += 1 + at(CLOSERS, j + 1)
        break
      } else if (depth <= 0 && /[.!?]/.test(c)) {
        const k = j + 1 + at(CLOSERS, j + 1)
        const next = /^\s+(\S)/.exec(source.slice(k, k + 60))
        if ((k >= n || (next && !/[a-z]/.test(next[1]))) && !(c === '.' && ABBREVIATION.test(source.slice(Math.max(i, j - 12), j)))) {
          j = k
          break
        }
      }
    }
    j = Math.max(i + 1, Math.min(j, n))
    add(i, i + source.slice(i, j).trimEnd().length)
    i = j
  }
  return out
}

/** a[i, j) 换成了 b[k, l)。 */
export interface Hunk {
  i: number
  j: number
  k: number
  l: number
}

const LIMIT = 6e7

export function hunks(a: string[], b: string[]): Hunk[] {
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) s++
  let [x, y] = [a.length, b.length]
  while (x > s && y > s && a[x - 1] === b[y - 1]) (x--, y--)
  const [n, m] = [x - s, y - s]
  if (!n && !m) return []
  if (!n || !m || n * m > LIMIT) return [{ i: s, j: x, k: s, l: y }]
  const w = m + 1
  const L = new Uint16Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) L[i * w + j] = a[s + i] === b[s + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1])
  const out: Hunk[] = []
  let [i, j, i0, j0] = [0, 0, 0, 0]
  const flush = () => {
    if (i > i0 || j > j0) out.push({ i: s + i0, j: s + i, k: s + j0, l: s + j })
  }
  while (i < n && j < m) {
    if (a[s + i] === b[s + j]) {
      flush()
      ;[i0, j0] = [++i, ++j]
    } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++
    else j++
  }
  ;[i, j] = [n, m]
  flush()
  return out
}

const tokens = (s: string) => s.toLowerCase().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{N}])+/gu) ?? []

function likeness(a: string, b: string): number {
  const [x, y] = [tokens(a), tokens(b)]
  if (!x.length || !y.length) return 0
  const left = new Map<string, number>()
  for (const t of x) left.set(t, (left.get(t) ?? 0) + 1)
  let hit = 0
  for (const t of y) {
    const c = left.get(t) ?? 0
    if (c) (hit++, left.set(t, c - 1))
  }
  return (2 * hit) / (x.length + y.length)
}

/** 连续几句都改了时，把明显是同一句的两两对上，各成一处。 */
function pairUp(list: Hunk[], a: string[], b: string[]): Hunk[] {
  return list.flatMap((h) => {
    const [n, m] = [h.j - h.i, h.l - h.k]
    if (n * m < 2 || n * m > 1600) return [h]
    const score = Array.from({ length: n }, (_, p) => Array.from({ length: m }, (_, q) => (a[h.i + p] === '¶' || b[h.k + q] === '¶' ? 0 : likeness(a[h.i + p], b[h.k + q]))))
    const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
    for (let p = n - 1; p >= 0; p--)
      for (let q = m - 1; q >= 0; q--) best[p][q] = Math.max(best[p + 1][q], best[p][q + 1], score[p][q] >= 0.5 ? score[p][q] + best[p + 1][q + 1] : 0)
    const out: Hunk[] = []
    let [p, q, p0, q0] = [0, 0, 0, 0]
    const flush = () => {
      if (p > p0 || q > q0) out.push({ i: h.i + p0, j: h.i + p, k: h.k + q0, l: h.k + q })
    }
    while (p < n && q < m) {
      if (score[p][q] >= 0.5 && best[p][q] === score[p][q] + best[p + 1][q + 1]) {
        flush()
        out.push({ i: h.i + p, j: h.i + p + 1, k: h.k + q, l: h.k + q + 1 })
        ;[p0, q0] = [++p, ++q]
      } else if (best[p + 1][q] >= best[p][q + 1]) p++
      else q++
    }
    ;[p, q] = [n, m]
    flush()
    return out
  })
}

/** 共同来源中 [s, e) 一段，以及各版本对应的范围。 */
interface Region {
  s: number
  e: number
  span: [number, number][]
}

function regions(lists: Hunk[][]): Region[] {
  const all = lists.flatMap((list, v) => list.map((h) => ({ ...h, v }))).sort((a, b) => a.i - b.i || a.j - b.j)
  const out: { s: number; e: number; hunks: typeof all }[] = []
  for (const h of all) {
    const last = out.at(-1)
    if (last && (h.i < last.e || (h.i === h.j && last.s === last.e && h.i === last.s))) {
      last.e = Math.max(last.e, h.j)
      last.hunks.push(h)
    } else out.push({ s: h.i, e: h.j, hunks: [h] })
  }
  return out.map(({ s, e, hunks: own }, n) => ({
    s,
    e,
    span: lists.map((_, v): [number, number] => {
      const mine = own.filter((h) => h.v === v)
      if (mine.length) return [mine[0].k - (mine[0].i - s), mine.at(-1)!.l + (e - mine.at(-1)!.j)]
      // 没有动过这里：按之前各处的增减平移
      const shift = out.slice(0, n).reduce((d, r) => d + r.hunks.reduce((q, h) => (h.v === v ? q + (h.l - h.k) - (h.j - h.i) : q), 0), 0)
      return [s + shift, e + shift]
    })
  }))
}

const rank = (u?: Unit) => (!u ? 0 : u.key === '¶' ? 1 : /^(?:\\(?!item|bibitem|text|emph|cite|noindent)[a-zA-Z]+\*?\s*[[{]|%)/.test(u.key) ? 2 : 3)

/** 一处差异，位置与原文以第一份为准。 */
export interface Spot {
  offset: number
  original: string
  /** 其余各份在这里的文字。 */
  texts: string[]
  /** 共同来源的文字。 */
  base: string
}

/** 以共同来源 base 对齐，逐处列出 sources[0] 与其余各份的差异。 */
export function compareSources(base: string, sources: string[], prose = true): Spot[] {
  const O = units(base, prose)
  const keys = O.map((u) => u.key)
  const docs = sources.map((text) => ({ text, units: text === base ? O : units(text, prose) }))
  const list = regions(docs.map((d) => (d.text === base ? [] : pairUp(hunks(keys, d.units.map((u) => u.key)), keys, d.units.map((u) => u.key)))))
  const solid = (v: number, [a, b]: [number, number]) => docs[v].units.slice(a, b).some((u) => u.key !== '¶')

  // 主文件里必须有可以替换的文字：新增的内容并到相邻的一句
  interface Group { from: number; to: number; s: number; e: number }
  const groups: Group[] = []
  const spanOf = (g: Group, v: number): [number, number] => {
    const [first, last] = [list[g.from], list[g.to]]
    return [first.span[v][0] - (first.s - g.s), last.span[v][1] + (g.e - last.e)]
  }
  for (let r = 0; r < list.length; r++) {
    const prev = groups.at(-1)
    if (prev && list[r].s < prev.e) {
      prev.to = r
      prev.e = Math.max(prev.e, list[r].e)
    } else groups.push({ from: r, to: r, s: list[r].s, e: list[r].e })
    const g = groups.at(-1)!
    while (!solid(0, spanOf(g, 0)) && (g.s > 0 || g.e < O.length)) {
      // 优先并到正文的句子，其次标题，最后才跨段
      const [before, after] = [rank(O[g.s - 1]), rank(O[g.e])]
      const back = before >= after
      if (!back) {
        g.e++
        // 往后并到下一处改动时一起处理
        while (g.to + 1 < list.length && list[g.to + 1].s < g.e) (g.to++, (g.e = Math.max(g.e, list[g.to].e)))
        r = g.to
        continue
      }
      g.s--
      const last = groups.at(-2)
      if (last && last.e > g.s) {
        groups.pop()
        last.to = g.to
        last.e = Math.max(last.e, g.e)
        break
      }
    }
  }

  const out: Spot[] = []
  for (const [i, g] of groups.entries()) {
    const prev = groups[i - 1]?.e ?? -1
    const next = groups[i + 1]?.s ?? O.length
    // 同一段里连着几句一起换过行，字没变的也带上，不另列一处。
    const reflowed = (left: boolean) => {
      const parts = docs.map(({ text, units: us }, v) => {
        const [a, b] = spanOf(g, v)
        return left ? text.slice(us[a - 2]?.end ?? 0, us[a - 1].end) : text.slice(us[b].start, us[b + 1]?.start)
      })
      return parts.some((s) => s !== parts[0])
    }
    while (g.s > Math.max(0, prev) && reflowed(true)) g.s--
    while (g.e < next && reflowed(false)) g.e++

    // 两头的空白不同就一起换；相邻两处之间的归前一处。
    const raw = (text: string, us: Unit[], a: number, b: number) => {
      const start = us[a]?.start ?? text.length
      const from = g.s === prev ? start : us[a - 1]?.end ?? 0
      const to = us[b]?.start ?? text.length
      return { from, text: text.slice(from, to), head: text.slice(from, start), tail: text.slice(b > a ? us[b - 1].end : from, to), empty: a === b }
    }
    const pieces = [raw(base, O, g.s, g.e), ...docs.map((d, v) => raw(d.text, d.units, ...spanOf(g, v)))]
    const { from, head, tail } = pieces[1]
    const lead = pieces.every((p) => p.empty ? p.text.startsWith(head) : p.head === head) ? head.length : 0
    const end = pieces.every((p) => p.empty ? p.text.slice(lead).endsWith(tail) : p.tail === tail) ? tail.length : 0
    const [common, original, ...texts] = pieces.map((p) => p.text.slice(lead, p.text.length - end))
    if (texts.every((t) => mergeKey(t) === mergeKey(original))) continue
    out.push({ offset: from + lead, original, texts, base: common })
  }
  return out
}

/** 某个版本及其全部上级，合并进来的也算。 */
export function lineage(versions: Version[], id: string): Set<string> {
  const byId = new Map(versions.map((v) => [v.id, v]))
  const out = new Set<string>()
  const left = [id]
  while (left.length) {
    const v = byId.get(left.pop()!)
    if (!v || out.has(v.id)) continue
    out.add(v.id)
    left.push(...(v.parentId ? [v.parentId] : []), ...(v.merged ?? []))
  }
  return out
}

/** 去掉已经包含在其他所选版本里的。 */
export const tips = (versions: Version[], ids: string[]) => ids.filter((id) => !ids.some((x) => x !== id && lineage(versions, x).has(id)))

/** 最近的共同来源。 */
export function common(versions: Version[], ids: string[]): string {
  const all = ids.map((id) => lineage(versions, id))
  return (versions.findLast((v) => all.every((s) => s.has(v.id))) ?? versions[0]).id
}
