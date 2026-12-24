import { hunks, squash } from './merge'
import { plainTex, words } from './text'

/** 表格环境，以及正文之前有几组花括号参数。 */
const ENV = /\\begin\s*\{((?:long|tall)?tblr|tabular[xy*]?|longtable|xltabular|supertabular|(?:long)?tabu|NiceTabular[X*]?)\}/g
const args = (name: string) => (/^(?:tabular[xy*]|xltabular|NiceTabular[X*])$/.test(name) ? 2 : 1)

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
    for (let left = args(m[1]); at < close.index; ) {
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

/** 表格各格印出来的字；没有整张表格的，当作其中几行。 */
export function cellsIn(tex: string): string[] {
  const s = tex.replace(/(^|[^\\])%[^\n]*/g, '$1')
  const all = tablesIn(s)
  const body = all.length ? all.map((t) => s.slice(...t.body)).join('\\\\') : s
  const out: string[] = []
  let depth = 0
  let from = 0
  for (const m of body.matchAll(/\\\\(?:\[[^\]]*\])?|\\[\s\S]|[{}&]/g)) {
    if (m[0] === '{') depth++
    else if (m[0] === '}') depth--
    else if (!depth && (m[0] === '&' || m[0].startsWith('\\\\'))) {
      out.push(body.slice(from, m.index))
      from = m.index + m[0].length
    }
  }
  return [...out, body.slice(from)].map(printed).filter(Boolean)
}

/** 改了哪几格，[原来的, 改成的]；整格加上或去掉的，另一边为空。 */
export function editedCells(a: string, b: string): [string, string][] {
  const [x, y] = [cellsIn(a), cellsIn(b)]
  // 加不加公式符号，印出来差不多
  const plain = (s: string) => s.replace(/[$\s]/g, '')
  const out = hunks(x.map(plain), y.map(plain)).flatMap((h): [string, string][] => {
    const [was, now] = [x.slice(h.i, h.j), y.slice(h.k, h.l)]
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

const LABEL = /([\u9644\u7eed]?[\u8868\u56fe\u5716]|tab[a-z]*\.?|fig[a-z]*\.?|abb[a-z]*\.?|exhibit|chart|cuadro)\s*((?:[A-Z]{1,2}[.\-\u2013]?)?\d+(?:[.\-\u2013]\d+)*|[IVXLC]+)\s*[.:\uff1a\u3001|]?\s*$/iu

/** 标题在页面上的编号，例如“表 8”；几处对得上又各不相同时没有。printed 是页面上的词，before 取第几个词前面的字。 */
export function numberOf(title: string, printed: string[], before: (i: number) => string): string {
  // 公式印出来的样子和源码不同，只比到第一个公式之前
  const lead = words(plainTex(title.split('$')[0]))
  const needle = (lead.length ? lead : words(plainTex(title))).map((w) => w.t).slice(0, 40)
  const found = new Set<string>()
  if (needle.length)
    for (let i = printed.indexOf(needle[0]); i >= 0; i = printed.indexOf(needle[0], i + 1)) {
      const m = needle.every((w, k) => printed[i + k] === w) && LABEL.exec(before(i))
      if (m) found.add(`${m[1]} ${m[2]}`)
    }
  return found.size === 1 ? [...found][0] : ''
}
