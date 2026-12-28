import { closing } from './macros'

/** 注释和逐字内容不参与配对，保留源码位置。 */
const blank = (s: string) => s.replace(/[^\n]/g, ' ')
export const code = (s: string) => s
  .replace(/(\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|comment|filecontents\*?)\})([^]*?)(\\end\{\2\})|\\verb\*?([^\w\s*])[^\n]*?\5/g, (m, a, _, b, c) => a ? a + blank(b) + c : blank(m))
  .replace(/(?<!\\)((?:\\\\)*)(%[^\n]*)/g, (_, a: string, b: string) => a + blank(b))

/** CJK 的头两个参数是编码和字体。 */
export const cjk = (s: string) => s.replace(/\\begin\s*\{CJK\*?\}(?:\s*\[[^\]]*\])?(?:\s*\{[^{}]*\}){2}|\\end\s*\{CJK\*?\}/g, '')

export function group(s: string, i: number, [open, close] = '{}') {
  const at = i + /^\s*/.exec(s.slice(i))![0].length
  const end = closing(s, at, open, close)
  return end < 0 ? null : { text: s.slice(at + 1, end - 1), start: at, end }
}

/** 表内的题注也印在表体以外。 */
export function captionsIn(s: string) {
  const out: { start: number; end: number; text: string; of?: string }[] = []
  for (const m of s.matchAll(/\\caption(of)?(?![a-zA-Z])\*?/g)) {
    let at = m.index + m[0].length
    const of = m[1] ? group(s, at) : null
    at = of?.end ?? at
    at = group(s, at, '[]')?.end ?? at
    const body = group(s, at)
    if (body?.text.trim()) out.push({ ...body, start: m.index, ...(of && { of: of.text.trim() }) })
  }
  return out
}

/** ctable、tabularray 的题注写在选项里。 */
export function optionTitle(s: string): string {
  for (const m of s.matchAll(/\\(?:ctable\b|begin\s*\{[a-zA-Z*]+\})\s*(?=\[)/g)) {
    const opt = group(s, m.index + m[0].length, '[]')?.text
    const key = opt && /(?:^|,)\s*caption\s*=\s*/.exec(opt)
    if (opt && key) {
      const at = key.index + key[0].length
      return group(opt, at)?.text ?? opt.slice(at).split(',')[0].trim()
    }
  }
  return ''
}

/** ctable 的三个参数分别是列格式、表注和表体。 */
export function ctable(s: string, start: number) {
  const at = start + '\\ctable'.length
  const opt = group(s, at, '[]')
  const spec = group(s, opt?.end ?? at)
  const notes = spec && group(s, spec.end)
  const body = notes && group(s, notes.end)
  return notes && body && { start, end: body.end, title: opt ? optionTitle(s.slice(start, opt.end)) : '', notes: notes.text, body }
}

/** 整篇的设置和在别处才排出来的内容。判断一行和判断参数用同一套命令。 */
export const PAGE = /^\s*\\(?:documentclass|usepackage|RequirePackage|(?:new|restore)?geometry|(?:this)?pagestyle|pagenumbering|fancy(?:hf|head|foot)|[lcr](?:head|foot)|title(?:format|spacing)|linespread|setstretch|(?:single|onehalf|double)spacing|(?:one|two)column(?:grid)?|set(?:topmatter|copyright)|captionsetup)(?![a-zA-Z])/
export const INDIRECT = /\\(?:date|short(?:authors?|title)|(?:left|right)head|mark(?:both|right)|bibliograph(?:y|ystyle)|label|listof(?:figures|tables)|tableofcontents|(?:clear(?:double)?|new)page|(?:no)?pagebreak|[hv]fill|null|maketitle)(?![a-zA-Z])/

export const INPUT = /\\(?:input|include|subfile)(?![a-zA-Z])\s*(?:\{([^{}\\#]+)\}|([^\s{}\\]+))/g

/** 路径只在稿件里找，先按主文件所在目录。 */
export function inputFile(main: string, file: string, m: RegExpMatchArray, files: ReadonlyMap<string, string>) {
  const name = (m[1] ?? m[2]).trim().replace(/^"|"$/g, '')
  for (const f of [main, file]) {
    const path = f.split('/').slice(0, -1)
    for (const part of name.split('/')) {
      if (part === '..' && path.length && path.at(-1) !== '..') path.pop()
      else if (part && part !== '.') path.push(part)
    }
    const key = path.join('/')
    for (const k of [key, key + '.tex']) if (files.has(k)) return k
  }
}
