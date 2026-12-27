import { hunks, squash } from './merge'
import { align, plainTex, words } from './text'

/** 表格环境，以及正文之前有几组花括号参数。 */
const TABLE = /(?:long|tall)?tblr|tabular[xy*]?|longtable|xltabular|supertabular|(?:long)?tabu|NiceTabular[X*]?/
const ENV = new RegExp(String.raw`\\begin\s*\{(${TABLE.source})\}`, 'g')
const NAME = new RegExp(`^(?:${TABLE.source})$`)
export const tableArgs = (name: string) => !NAME.test(name) ? 0 : /^(?:tabular[xy*]|xltabular|NiceTabular[X*])$/.test(name) ? 2 : 1

export interface SourceTable {
  start: number
  end: number
  /** 表体从哪里到哪里。 */
  body: [number, number]
  /** 表体里的词，不含列格式一类的设置。 */
  words: string[]
  /** 同一行里接连重复的格只算一次：合并的单元格有时逐格重复写，页面上只印一次。 */
  once: string[]
}

const PAIRS: Record<string, string> = { '[': ']', '{': '}' }

/** 从 i 处的括号到与它配对的括号之后。 */
function skip(s: string, i: number): number {
  const close = PAIRS[s[i]]
  let depth = 0
  for (let k = i; k < s.length; k++) {
    if (s[k] === '\\') k++
    else if (s[k] === '{' || s[k] === s[i]) depth++
    else if (s[k] === '}' || s[k] === close) {
      if (--depth === 0) return k + 1
    }
  }
  return s.length
}

const tokens = (body: string) => words(plainTex(body)).map((w) => w.t)
const merged = (body: string) =>
  body
    .split(/\\\\/)
    .map((row) => row.split(/(?<!\\)&/).filter((c, i, all) => !c.trim() || c.trim() !== all[i - 1]?.trim()).join(' & '))
    .join(' \\\\ ')

/** 一段源码里的各张表格，不含表格里面套着的。 */
export function tablesIn(tex: string): SourceTable[] {
  const s = tex.replace(/(^|[^\\])(%[^\n]*)/g, (_, a: string, b: string) => a + ' '.repeat(b.length))
  const out: SourceTable[] = []
  for (const m of s.matchAll(ENV)) {
    if (m.index < (out.at(-1)?.end ?? 0)) continue
    const mark = new RegExp(`\\\\(begin|end)\\s*\\{${m[1].replace('*', '\\*')}\\}`, 'g')
    mark.lastIndex = m.index
    let depth = 0
    let close: RegExpExecArray | null
    while ((close = mark.exec(s)) && (depth += close[1] === 'begin' ? 1 : -1));
    if (!close) continue
    let at = m.index + m[0].length
    for (let left = tableArgs(m[1]); at < close.index; ) {
      const gap = /^\s*/.exec(s.slice(at))![0].length
      if (s[at + gap] === '[') at = skip(s, at + gap)
      else if (s[at + gap] === '{' && left-- > 0) at = skip(s, at + gap)
      else break
    }
    const body = s.slice(at, close.index)
    out.push({ start: m.index, end: close.index + close[0].length, body: [at, close.index], words: tokens(body), once: tokens(merged(body)) })
  }
  return out
}

/** 参数不印出来的命令，连参数一起去掉。 */
const SILENT = /\\(?:multicolumn\s*\{[^{}]*\}\s*\{(?:[^{}]|\{[^{}]*\})*\}|multirow\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}\s*(?:\[[^\]]*\])?|Set[A-Z]\w*\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}|specialrule(?:\s*\{[^{}]*\}){3}|(?:[ch]midrule|cline|hhline|rowcolor|cellcolor|textcolor|color|label|[a-zA-Z]*(?:ref|cite)[a-zA-Z]*|[hv]space|[hv]?phantom|setlength\s*\{[^{}]*\})\*?\s*(?:\[[^\]]*\]\s*)*(?:\([^)]*\)\s*)?\{[^{}]*\})/g

/** 一格里印出来的字，公式照原样。 */
const printed = (cell: string) =>
  squash(
    cell
      .replace(SILENT, ' ')
      .split(/((?<!\\)\$(?:\\.|[^$\\])*\$)/)
      .map((s, i) => (i % 2 ? s : s.replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?|\\\\|(?<!\\)[{}~]/g, ' ')))
      .join('')
  )

/** 表格的各格；没有整张表格的，当作其中几行，写在某个命令的参数里的，只看那个参数。 */
function split(tex: string): string[] {
  const s = tex.replace(/(^|[^\\])%[^\n]*/g, '$1')
  const all = tablesIn(s)
  let body = all.map((t) => s.slice(...t.body)).join('\\\\')
  if (!all.length) {
    const open: number[] = []
    for (const m of s.matchAll(/\\[\s\S]|[{}&]/g)) {
      if (m[0] === '&') break
      if (m[0] === '{') open.push(m.index)
      else if (m[0] === '}') open.pop()
    }
    const from = open.at(-1)
    body = from === undefined ? s : s.slice(from + 1, skip(s, from) - 1)
  }
  const out: string[] = []
  let depth = 0
  let from = 0
  // 后面几个是 \ctable 里换行的命令
  for (const m of body.matchAll(/\\\\(?:\[[^\]]*\])?|\\(?:tabularnewline|cr|FL|NN|ML|LL)(?![a-zA-Z])|\\[\s\S]|[{}&]/g)) {
    if (m[0] === '{') depth++
    else if (m[0] === '}') depth--
    else if (!depth && /^(?:&|\\\\|\\[a-zA-Z]{2})/.test(m[0])) {
      out.push(body.slice(from, m.index))
      from = m.index + m[0].length
    }
  }
  return [...out, body.slice(from)]
}

/** 表格各格印出来的字。 */
export const cellsIn = (tex: string) => split(tex).map(printed).filter(Boolean)

/** 改了哪几格，[原来的, 改成的]，都是源码；整格加上或去掉的，另一边为空。 */
export function editedCells(a: string, b: string): [string, string][] {
  // 加不加公式符号，印出来差不多
  const cells = (tex: string) => split(tex).map((s) => ({ s: s.trim(), t: printed(s).replace(/[$\s]/g, '') })).filter((c) => c.t)
  const [x, y] = [cells(a), cells(b)]
  const out = hunks(x.map((c) => c.t), y.map((c) => c.t)).flatMap((h): [string, string][] => {
    const [was, now] = [x.slice(h.i, h.j).map((c) => c.s), y.slice(h.k, h.l).map((c) => c.s)]
    // 个数不同时分不清谁换成了谁，只写新的
    return was.length === now.length ? was.map((s, i) => [s, now[i]]) : now.length ? now.map((s) => ['', s]) : was.map((s) => [s, ''])
  })
  const seen = new Set<string>()
  return out.filter((p) => !seen.has(p.join('\n')) && seen.add(p.join('\n')))
}

/** 这段源码主要是一张表格，或者表格里的几行。 */
export function tabular(tex: string): boolean {
  if (/\\begin\{(?:align|aligned|alignat|split|gather|eqnarray|cases|array|[a-zA-Z]*matrix)\*?\}/.test(tex)) return false
  const all = tablesIn(tex)
  return all.length ? all.reduce((n, t) => n + t.end - t.start, 0) > 0.5 * tex.trim().length : /(?:^|[^\\])&/.test(tex.replace(/(^|[^\\])%[^\n]*/g, '$1'))
}

/** 一份 PDF 上带编号的各处，如“表 3”“Figure 7.”：编号为止的字，和后面从第几个词起。 */
export interface Numbered {
  words: string[]
  before: (i: number) => string
  marks: { head: string; at: number }[]
}

const NUMBER = String.raw`\s*((?:[A-Z]{1,2}[.\-\u2013]?)?\d+(?:[.\-\u2013]\d+)*|[IVXLC]+)\s*[.:\uff1a\u3001|]?[\s([\uff08]*$`
const NAMES: Record<string, string> = { table: String.raw`[\u9644\u7eed\u7e8c]?\u8868|tab[a-z]*\.?|exhibit|cuadro`, figure: String.raw`\u9644?[\u56fe\u5716]|fig[a-z]*\.?|abb[a-z]*\.?|exhibit|chart`, algorithm: String.raw`\u6f14?\u7b97\u6cd5|alg[a-z]*\.?` }
const label = (kind: string) => new RegExp(`(${NAMES[kind] ?? (kind ? String.raw`${kind.slice(0, 4)}[a-z]*\.?` : Object.values(NAMES).join('|'))})${NUMBER}`, 'iu')

/** words 是页面上的词，before 取第几个词前面的字，一直到它为止。 */
export function numbered(words: string[], before: (i: number) => string): Numbered {
  const any = label('')
  const marks = words.flatMap((_, i) => (i && /^(?:[a-z]{0,2}\d+|[ivxlc]+)$/.test(words[i - 1]) ? [{ head: before(i), at: i }] : []))
  return { words, before, marks: marks.filter((m) => any.test(m.head)) }
}

const DONE = /[.:;!?。；]["'\u201d\u2019)]*\s*$|\n\s*$/

/** 各个标题在页面上的编号，例如“表 8”。words 是标题印出来的词。几处一样像、或者那里更像另一个标题的，不写。 */
export function numbersOf(titles: { words: string[]; kind: string }[], page: Numbered): string[] {
  const scores = titles.map(({ words, kind }) => {
    const [needle, name, out] = [words.slice(0, 40), label(kind), new Map<string, { as: string; score: number }>()]
    for (const { head, at } of page.marks) {
      const m = name.exec(head)
      const hit = m && align(needle, page.words, at, Math.min(page.words.length, at + 60))
      if (!hit || hit.start - at > Math.min(3, words.length / 8)) continue
      // 标题到这里正好说完的，比后面还有话的更像
      const score = hit.ratio + (words.length <= 40 && hit.end < page.words.length && DONE.test(page.before(hit.end)) ? 0.001 : 0)
      if (score > (out.get(m[2])?.score ?? 0)) out.set(m[2], { as: `${m[1]} ${m[2]}`, score })
    }
    return out
  })
  return scores.map((own) => {
    const [best, next] = [...own].sort((a, b) => b[1].score - a[1].score)
    if (!best || best[1].score < 0.6 || best[1].score === next?.[1].score) return ''
    return scores.some((other) => (other.get(best[0])?.as === best[1].as ? other.get(best[0])!.score : 0) > best[1].score) ? '' : best[1].as
  })
}
