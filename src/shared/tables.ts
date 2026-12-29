import { captionsIn, code, ctable, group, optionTitle } from './tex'
import { hunks, squash } from './merge'
import { align, plainTex, words } from './text'

/** 表格环境，以及正文之前有几组花括号参数。 */
const ENVS = String.raw`(?:long|tall)?tblr|tabular[xy]?\*?|longtable|xltabular|supertabular|(?:long)?tabu|NiceTabular[X*]?`
export const TABLE = new RegExp(`^(?:${ENVS})$`)
const ENV = new RegExp(String.raw`\\begin\s*\{(${ENVS})\}|\\ctable\b`, 'g')
export const tableArgs = (name: string) => !TABLE.test(name) ? 0 : /^(?:tabular[xy*]|xltabular|NiceTabular[X*])/.test(name) ? 2 : 1

export interface SourceTable {
  start: number
  end: number
  /** 表体从哪里到哪里。 */
  body: [number, number]
  /** 表体里的词，不含列格式一类的设置。 */
  words: string[]
  /** 印在横线以外的题注、表注。 */
  outside: string[]
  /** 同一行里接连重复的格只算一次：合并的单元格有时逐格重复写，页面上只印一次。 */
  once: string[]
}

const tokens = (body: string) => words(plainTex(body)).map((w) => w.t)
const merged = (body: string) =>
  body
    .split(/\\\\/)
    .map((row) => row.split(/(?<!\\)&/).filter((c, i, all) => !c.trim() || c.trim() !== all[i - 1]?.trim()).join(' & '))
    .join(' \\\\ ')

/** 一段源码里的各张表格，不含表格里面套着的。合并修改时只要范围，不必逐格分词。 */
function bodies(s: string) {
  const out: (Pick<SourceTable, 'start' | 'end' | 'body'> & { title: string; notes: string })[] = []
  const add = (start: number, end: number, body: [number, number], title: string, notes = '') => out.push({ start, end, body, title, notes })
  for (const m of s.matchAll(ENV)) {
    if (m.index < (out.at(-1)?.end ?? 0)) continue
    if (!m[1]) {
      const t = ctable(s, m.index)
      if (t) add(t.start, t.end, [t.body.start + 1, t.body.end - 1], t.title, t.notes.text)
      continue
    }
    const mark = new RegExp(`\\\\(begin|end)\\s*\\{${m[1].replace('*', '\\*')}\\}`, 'g')
    mark.lastIndex = m.index
    let depth = 0
    let close: RegExpExecArray | null
    while ((close = mark.exec(s)) && (depth += close[1] === 'begin' ? 1 : -1));
    if (!close) continue
    let at = m.index + m[0].length
    for (let left = tableArgs(m[1]); at < close.index; ) {
      const g = group(s, at, '[]') ?? (left-- > 0 && group(s, at))
      if (!g) break
      at = g.end
    }
    add(m.index, close.index + close[0].length, [at, close.index], optionTitle(s.slice(m.index, at))?.text ?? '')
  }
  return out
}

/** 横排的表格连同外框一起换。 */
export function tableSpans(tex: string): [number, number][] {
  const s = code(tex)
  const side = [...s.matchAll(/\\begin\{sidewaystable\*?\}[^]*?\\end\{sidewaystable\*?\}/g)]
  return [...side.map((m): [number, number] => [m.index, m.index + m[0].length]), ...bodies(s).map((t): [number, number] => [t.start, t.end])]
}

export function tablesIn(tex: string): SourceTable[] {
  const s = code(tex)
  return bodies(s).map(({ start, end, body, title, notes }) => {
    const text = s.slice(...body)
    const captions = captionsIn(text)
    const outside = [title, ...captions.map((c) => c.text)].filter(Boolean).map((t) => '\\caption{' + t + '}')
    if (notes.trim()) outside.push(notes)
    const cells = withoutTitles(text, captions)
    return { start, end, body, outside, words: tokens(cells), once: tokens(merged(cells)) }
  })
}

const withoutTitles = (s: string, titles = captionsIn(s)) => titles.reduceRight((t, c) => t.slice(0, c.start) + t.slice(c.end), s)

/** 参数不印出来的命令，连参数一起去掉。 */
const SILENT = /\\(?:multicolumn\s*\{[^{}]*\}\s*\{(?:[^{}]|\{[^{}]*\})*\}|multirow\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}\s*(?:\[[^\]]*\])?|Set[A-Z]\w*\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}|specialrule(?:\s*\{[^{}]*\}){3}|(?:[ch]midrule|cline|hhline|(?:row|cell|column|text)?color|colorbox|label|[a-zA-Z]*(?:ref|cite)[a-zA-Z]*|[hv]space|[hv]?phantom|setlength\s*\{[^{}]*\})\*?\s*(?:\[[^\]]*\]\s*)*(?:\([^)]*\)\s*)?\{[^{}]*\})/g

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
  let body = all.map((t) => withoutTitles(s.slice(...t.body))).join('\\\\')
  if (!all.length) {
    const open: number[] = []
    for (const m of s.matchAll(/\\[\s\S]|[{}&]/g)) {
      if (m[0] === '&') break
      if (m[0] === '{') open.push(m.index)
      else if (m[0] === '}') open.pop()
    }
    const from = open.at(-1)
    body = from === undefined ? s : (group(s, from)?.text ?? s.slice(from + 1))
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
  const all = tablesIn(tex)
  if (!all.length && /\\begin\{(?:align|aligned|alignat|split|gather|eqnarray|cases|array|[a-zA-Z]*matrix)\*?\}/.test(tex)) return false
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
