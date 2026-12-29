import { closing } from './macros'

/** 注释和逐字内容不参与配对，保留源码位置。 */
const blank = (s: string) => s.replace(/[^\n]/g, ' ')
export const unverbed = (s: string) => s
  .replace(/(\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|comment|filecontents\*?)\})([^]*?)(\\end\{\2\})|\\verb\*?([^\w\s*])[^\n]*?\5/g, (m, a, _, b, c) => a ? a + blank(b) + c : blank(m))
export const code = (s: string) => unverbed(s)
  .replace(/(?<!\\)((?:\\\\)*)(%[^\n]*)/g, (_, a: string, b: string) => a + blank(b))

/** CJK 的头两个参数是编码和字体。 */
export const cjk = (s: string) => s.replace(/\\begin\s*\{CJK\*?\}(?:\s*\[[^\]]*\])?(?:\s*\{[^{}]*\}){2}|\\end\s*\{CJK\*?\}/g, '')

export function group(s: string, i: number, [open, close] = '{}') {
  const at = i + /^\s*/.exec(s.slice(i))![0].length
  const end = closing(s, at, open, close)
  return end < 0 ? null : { text: s.slice(at + 1, end - 1), start: at, end }
}

/** 一连几条署名命令。方括号和关联单位用的键不印。 */
export function byline(tex: string): string[] {
  if (!/^\s*\\(?:icml)?(?:author|affil(?:iation)?)\b/.test(tex)) return []
  const s = code(tex).trimEnd()
  const out: string[] = []
  for (let at = 0; at < s.length;) {
    const m = /^\s*\\((?:icml)?(?:author|affil(?:iation)?)|email|orcid)\b\*?/.exec(s.slice(at))
    if (!m) return []
    at += m[0].length
    const arg = group(s, group(s, at, '[]')?.end ?? at)
    if (!arg) return []
    const key = m[1].startsWith('icml') && group(s, arg.end)
    if (m[1] !== 'orcid') out.push(key && m[1] === 'icmlaffiliation' ? key.text : arg.text)
    at = key ? key.end : arg.end
  }
  return out
}

/** 命令名可以不加花括号，参数个数和首项默认值都可省。 */
export function* commandsIn(s: string) {
  for (const m of s.matchAll(/\\(?:(?:(?:re)?new|provide)command|DeclareRobustCommand)\*?\s*\{?\s*(\\[a-zA-Z@]+)\s*\}?/g)) {
    const at = m.index + m[0].length
    const count = group(s, at, '[]')
    if (count && !/^\s*\d\s*$/.test(count.text)) continue
    const first = count && group(s, count.end, '[]')
    const body = group(s, first?.end ?? count?.end ?? at)
    if (body) yield { start: m.index, end: body.end, name: m[1], args: Number(count?.text ?? 0), opt: first?.text, body: body.text }
  }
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
export function optionTitle(s: string) {
  for (const m of s.matchAll(/\\(?:ctable\b|begin\s*\{[a-zA-Z*]+\})\s*(?=\[)/g)) {
    const opt = group(s, m.index + m[0].length, '[]')
    const key = opt && /(?:^|,)\s*caption\s*=\s*/.exec(opt.text)
    if (!key) continue
    const at = key.index + key[0].length
    const text = opt.text.slice(at).split(',')[0].trimEnd()
    const own = group(opt.text, at) ?? { text, start: at, end: at + text.length }
    const from = opt.start + 1
    return { text: own.text, start: from + own.start, end: from + own.end }
  }
}

/** ctable 的三个参数分别是列格式、表注和表体。 */
export function ctable(s: string, start: number) {
  const at = start + '\\ctable'.length
  const opt = group(s, at, '[]')
  const spec = group(s, opt?.end ?? at)
  const notes = spec && group(s, spec.end)
  const body = notes && group(s, notes.end)
  return notes && body && { start, end: body.end, title: opt ? (optionTitle(s.slice(start, opt.end))?.text ?? '') : '', notes, body }
}

// 带参数的和不带参数的分开写：不带参数的，后面括号里是正文。
const SETS = 'documentclass|usepackage|RequirePackage|(?:new)?geometry|(?:this)?pagestyle|pagenumbering|fancy(?:hf|head|foot)|[lcr](?:head|foot)|title(?:format|spacing)|linespread|setstretch|set(?:topmatter|copyright)|captionsetup'
const SWITCHES = 'restoregeometry|(?:single|onehalf|double)spacing|(?:one|two)column(?:grid)?'
const HELD = '(?:date|short(?:authors?|title)|[a-zA-Z]*(?:title|author)running|(?:left|right)head|mark(?:both|right)|bibliograph(?:y|ystyle))'
const PLACED = '(?:listof(?:figures|tables)|tableofcontents|(?:clear(?:double)?|new)page|(?:no)?pagebreak|[hv]fill|null|maketitle)'
const command = (names: string, flags = '') => new RegExp(String.raw`\\(?:${names})(?![a-zA-Z])`, flags)

/** 整篇的设置。 */
export const PAGE = new RegExp(String.raw`^\s*` + command(`${SETS}|${SWITCHES}`).source)
/** 印在别处、只管换页换行的，和它们的参数。 */
export const INDIRECT = new RegExp(String.raw`${command(HELD).source}\*?(?:\s*\[[^\]]*\])?(?:\s*\{(?:[^{}]|\{[^{}]*\})*\})?|${command(PLACED).source}(?:(?<=pagebreak)\s*\[\d\])?`, 'g')
/** 参数里全是设置的命令。 */
export const SETUP = command(`${SETS}|${HELD}|setlength|setcounter|hypersetup|[hv]space`)
/** 写着年月日的日期印在标题下面，和作者一样找得到；\today 一类和空着的仍算设置。 */
export const DATED = /\\date\s*\{(?=[^{}]*\d)[^{}\\]{6,}\}/
/** 只有方括号里是设置。 */
export const OPTIONAL = /^\\(?:(?:no)?pagebreak|author|title)$/

/** 开头是命令的定义，或者全文的版式设置。 */
export const DEFINES = /^\s*(?:%[^\n]*\n\s*)*\\(?:(?:(?:re)?new|provide)command|(?:New|Renew|Provide|Declare)[A-Z]\w*|(?:re)?newenvironment|def|let|definecolor|ExplSyntaxOn|usepackage|RequirePackage|documentclass|geometry|pagestyle|pagenumbering|fancyhf|fancyhead|fancyfoot|[lcr](?:head|foot)|title(?:format|spacing)|linespread|(?:one|two)column|captionsetup|hypersetup|set(?:length|counter|\w*font|stretch)|[a-zA-Z@]*_[a-zA-Z_]*:[a-zA-Z]*)(?![a-zA-Z])/
/** 标签不印出来。 */
export const LABEL = /\\label\s*\{[^{}]*\}/g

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
