import { plainTex, words } from './text'

/** 表格环境，以及正文之前有几组花括号参数。 */
const ENV = /\\begin\s*\{((?:long|tall)?tblr|tabular[xy*]?|longtable|xltabular|supertabular|(?:long)?tabu|NiceTabular[X*]?)\}/g
const args = (name: string) => (/^(?:tabular[xy*]|xltabular|NiceTabular[X*])$/.test(name) ? 2 : 1)

export interface SourceTable {
  start: number
  end: number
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
    out.push({ start: m.index, end: close.index + close[0].length, words: tokens(body), once: tokens(merged(body)) })
  }
  return out
}
