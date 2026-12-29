import { focus, scopeOf } from '../shared/context'
import { locale, series, tr } from '../shared/i18n'
import { PLAIN, defines, formulaic, partsOf } from '../shared/looks'
import { closing } from '../shared/macros'
import { editedCells, tableArgs, tabular, tablesIn } from '../shared/tables'
import { pieces, uncommented, unset } from '../shared/text'
import type { Change } from '../shared/types'
import { bareOf, drawable, edition, framed, mathy, opened, unfolded, written } from './formula'
import { cutOf, gone } from './sound'
import { LOOKS, SPECIAL, SWITCHES, silent, tidied } from './spelling'

// 修改列表里每一处写的两行字：改成了什么，原来是什么。

/** 整篇的版式改了什么。 */
function layoutOf(c: Change): string {
  const names = {
    columns: tr('Columns', '分栏', '分欄'),
    heads: tr('Headers and footers', '页眉页脚', '頁首頁尾'),
    margins: tr('Margins', '页边距', '邊界'),
    titles: tr('Headings', '标题样式', '標題樣式'),
    spacing: tr('Line spacing', '行距', '行距'),
    paragraphs: tr('Paragraph spacing', '段距', '段距'),
    captions: tr('Captions', '图表标题', '圖表標題')
  }
  return series(partsOf(c).map((k) => names[k])) || tr('Layout command', '排版命令', '排版指令')
}

export interface Digest {
  was: string
  now: string
  /** 表格里改了的几格。 */
  cells?: [string, string][]
}

const briefs = new Map<string, Digest>()

/** 一处修改前后的摘要；表格一类的只取改了的几格。 */
export function briefOf(c: Change): Digest {
  if (scopeOf(c)?.kind === 'label') {
    const now = excerpt(focus(c, Math.max(0, c.chosen)).text)
    if (now) return { was: '', now }
  }
  if (defines(c)) return { was: layoutOf(c), now: '' }
  const next = c.candidates[c.chosen] ?? c.candidates[0] ?? ''
  const cut = cutOf(c)
  const id = `${locale()} ${edition} ${c.id} ${c.chosen} ${next.length} ${c.original.length}${cut ? ' cut' : ''}`
  let hit = briefs.get(id)
  if (!hit) {
    hit = c.file === PLAIN ? { was: c.original.trim(), now: next.trim() } : cut ? { was: cut.map((p) => excerpt(p.text)).join(' … '), now: '' } : summary(c, next)
    briefs.set(id, hit)
    if (briefs.size > 2000) briefs.delete(briefs.keys().next().value!)
  }
  return hit
}

function summary(c: Change, next: string): Digest {
  const scope = scopeOf(c)
  if (scope?.kind === 'drawing') return { was: '', now: tr('Figure', '图', '圖') }
  return digest(focus(c).text, gone(c) ? '' : scope ? focus(c, Math.max(0, c.chosen)).text : next)
}

export function digest(was: string, now: string): Digest {
  const table = tabled(was)
  // 标题和注比表格还长的，或者连着正文的，也有整张表格
  const both = table ? !now.trim() || tabular(now) : [was, now].every((s) => tablesIn(s).length > 0)
  const rest = [was, now].map((s) => excerpt(outside(s)))
  if (both && (table || rest[0] === rest[1])) {
    const cells = editedCells(written(was, true), written(now, true)).slice(0, 24).map((p) => p.map(excerpt) as [string, string]).filter(([a, b]) => a !== b).slice(0, 12)
    if (cells.length) return { was: '', now: '', cells }
  }
  if (table && now.trim()) {
    const [a, b] = [was, now].map((s) => tablesIn(s).flatMap((t) => t.outside))
    const changed = (x: string[], y: string[]) => excerpt(x.filter((t) => !y.includes(t)).join(' '))
    if (a.join() !== b.join()) return { was: changed(a, b), now: changed(b, a) }
  }
  // 不在字里的：图、公式的编号
  const others = [was, now].map((s) => [...picturesIn(s), ...tagsIn(s)].join(' · '))
  let [a, b] = rest.map((s, i) => s || others[i])
  // 表里的格子和表外的字都没有变，照整段写
  if (a === b && !table) [a, b] = [was, now].map((s, i) => excerpt(s) || others[i])
  if (a !== b) return { was: a, now: b }
  return others[0] === others[1] ? { was: a, now: tr('Layout', '排版', '排版') } : { was: others[0], now: others[1] }
}

/** 表格以外的字：标题、注。 */
const outside = (tex: string) => tablesIn(tex).reduceRight((s, t) => s.slice(0, t.start) + t.outside.join(' ') + s.slice(t.end), tex)

const PICTURE = /\\includegraphics\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g
/** 用到的图片，只写文件名。 */
const picturesIn = (tex: string) => [...uncommented(tex).matchAll(PICTURE)].map((m) => m[1].trim().split('/').at(-1)!)

/** 公式自己写的编号。 */
const tagsIn = (tex: string) => [...uncommented(tex).matchAll(/\\tag\*?\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)].map((m) => `(${excerpt(m[1])})`)

/** 行内的公式。 */
const INLINE = String.raw`(?<!\\)\$(?!\$)(?:\\.|[^$\\])*\$|(?<!\\)\\\((?:[^\\]|\\[^)])*\\\)`
/** 装公式的环境，论文自己起的名字里多半也有这几个词。 */
const NAME = String.raw`(?!subeq)[a-zA-Z]*(?:eq|align|gather|multline|math)[a-zA-Z]*\*?`
const EDGE = new RegExp(String.raw`${INLINE}|(?<!\\)(?:(\$\$?|\\[[\]()])|\\(begin|end)\s*\{(${NAME})\})`, 'g')
const SHOWN = new RegExp(String.raw`${INLINE}|(?<!\\)(?:\$\$([^]*?)\$\$|\\\[([^]*?)\\\]|\\begin\s*\{(${NAME})\}([^]*?)\\end\s*\{\3\})`, 'g')

/** 公式里分行、分列的环境。 */
const ALIGNED = new RegExp(String.raw`\\(?:begin|end)\s*\{(?:${NAME}|(?:array|split|[a-zA-Z]*(?:cases|matrix))\*?)\}`)
/** 主要是一张表格，或者其中几行。公式里的几行也用 & 对齐，不算。 */
function tabled(tex: string): boolean {
  if (tablesIn(tex).length) return tabular(tex)
  const s = framed(uncommented(tex))
  // \ctable 的几行写在参数里
  return /\\ctable(?![a-zA-Z])/.test(s) || (!ALIGNED.test(s) && /(?<!\\)&/.test(bare(s)) && !scripted(written(s)))
}

/** 一句话里连着的几个词，公式里没有。 */
const PROSE = /(?<![^\s.,;])[a-z]{2,}\s+[a-z]{2,}\s+[a-z]{2,}/i
/** 命令和括号里的字盖住，长短不变。 */
function bare(tex: string): string {
  let s = tex.replace(/\\[a-zA-Z]+/g, (m) => '0'.repeat(m.length))
  for (let was = ''; was !== s; ) s = (was = s).replace(/\{[^{}]*\}/g, (m) => '0'.repeat(m.length))
  return s
}

/** 从一条行内公式中间截起的，前面补上 $：不补时，夹在两个 $ 之间的反而是话。 */
function begun(tex: string): string {
  const parts = tex.includes('$$') ? [] : tex.split(/(?<!\\)\$/)
  const math = (s: string) => (PROSE.test(bare(s)) ? -1 : scripted(s) || mathy(s) ? 1 : 0)
  return parts.some((s, i) => i % 2 && /[a-z]{2}/i.test(bare(s))) && parts.reduce((n, s, i) => n + (i % 2 ? 1 : -1) * math(s), 0) < 0 ? `$${tex}` : tex
}

/** 从公式中间截起、截到公式中间的，补上另一头。 */
function closed(cut: string): string {
  const tex = begun(cut)
  let [head, open, from] = ['', '', 0]
  for (const { 0: all, 1: mark, 2: side, 3: name, index } of tex.matchAll(EDGE)) {
    if (!mark && !side) continue
    if (open) open = open === (mark ?? `\\${side}{${name}}`) ? '' : open
    else if (side === 'end' || mark === '\\]' || mark === '\\)') head ||= mark === '\\]' ? '\\[' : mark ? '\\(' : `\\begin{${name}}`
    else [open, from] = [mark === '\\[' ? '\\]' : mark === '\\(' ? '\\)' : (mark ?? `\\end{${name}}`), index + all.length]
  }
  if (!open) return head + tex
  // 只有一个 $ 的，也可能是到这里为止
  if (open[0] === '$') {
    const [before, after] = [tex.slice(0, from - open.length), tex.slice(from)].map(bare)
    if (!after.trim() && PROSE.test(before)) return tex.slice(0, from - open.length)
    if (!PROSE.test(before) && (!after.trim() || PROSE.test(after)) && before.trim()) return open + tex
  }
  // 接着写的话不在公式里
  const n = bare(tex.slice(from)).search(PROSE)
  return n < 0 ? head + tex + open : `${head}${tex.slice(0, from + n)}${open} ${tex.slice(from + n)}`
}

/** 引用，参数里是标签的名字。 */
const REFERENCE = /\\(?:[a-zA-Z]*(?:refrange|cites)\*?(?:\[[^\]]*\]|\{[^{}]*\})+|(?!href|hyperref)[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?\s*(?:\[[^\]]*\]\s*)*\{[^{}]*\})/g

const FENCES: Record<string, [string, string]> = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['\\{', '\\}'], vmatrix: ['|', '|'], Vmatrix: ['\\|', '\\|'], cases: ['\\{', ''] }
/** 列的格式一类的参数。 */
const SPEC = /^\s*\{(?:[^{}]|\{[^{}]*\})*\}/
const INNER = /\\begin\s*\{([a-zA-Z]+)\*?\}(?:\s*\[[^\]]*\])?((?:(?!\\begin\s*\{)[^])*?)\\end\s*\{\1\*?\}/g
const CASE_END = /\S\s*\\end\s*\{[dr]?cases\*?\}\s*[,.;]?\s*$/
/** 几行的公式排成一行；画不出来的只写字母和数字。 */
function line(tex: string): string {
  // 只为摆一张图的
  if (tex.includes('\0') && !bareOf(tex.replace(/\0/g, ''))) return ' \0 '
  // \text 里夹着的公式换个记号，免得和外面的配成一对
  let s = opened(tex).replace(REFERENCE, '…').replace(/\0/g, '').replace(/(?<!\\)\$((?:\\.|[^$\\])*)\$/g, '\\($1\\)').replace(/\\(?:label|tag|vspace|hspace|href)\*?\s*\{[^{}]*\}|\\(?:nonumber|notag|qedhere|displaybreak|displaystyle|hline)(?![a-zA-Z])/g, '').replace(/\\(?:short)?intertext(?![a-zA-Z])/g, '\\quad\\text')
  const row = (s: string, gap: string) => s.replace(/\\\\(?:\[[^\]]*\])?|\\&|&/g, (m) => (m === '\\&' ? m : m === '&' ? gap : ' \\quad '))
  for (let was = ''; was !== s; ) {
    was = s
    s = s.replace(INNER, (_, name: string, body: string) => {
      const [a, b] = FENCES[name.replace(/^[dr](?=cases)/, '')] ?? ['', '']
      return ` ${a} ${row(/array|at$/.test(name) ? body.replace(SPEC, '') : body, /matrix|cases|array/.test(name) ? '\\;' : ' ')} ${b} `
    })
  }
  s = row(s, CASE_END.test(s) ? '\\;' : ' ').replace(/\\begin\s*\{(?:array|[a-z]+at)\*?\}(?:\s*\[[^\]]*\])?\s*\{(?:[^{}]|\{[^{}]*\})*\}|\\(?:begin|end)\s*\{[^{}]*\}/g, ' ').replace(/^(?:\s|\\quad(?![a-zA-Z]))+|(?:\s|\\quad(?![a-zA-Z]))+$/g, '')
  const drawn = s && drawable(s)
  return drawn ? `$${drawn}$` : bareOf(s)
}

const LENGTH = String.raw`[-+]?(?:\d*\.?\d+\s*(?:pt|pc|in|cm|mm|em|ex|bp|sp|mu|fil+)(?![a-z])|[\d.]*\s*\\[a-zA-Z]*(?:width|height|skip|sep|size|space|indent)(?![a-zA-Z]))`
const LONG = new RegExp(`^${LENGTH}$`)
/** 后面直接写着多长的命令：\vskip 2em plus 1em、\hsize=3in。 */
const GAP = /(?:skip|kern|width|height|depth|sep|size|space|spacing|stretch|indent|penalty)$/
const AFTER = new RegExp(String.raw`\s*=?\s*${LENGTH}(?:\s*(?:plus|minus)\s*${LENGTH})*|\s*=\s*-?[\d.]+`, 'y')
/** 只略过确定是设置的几个花括号。横线后面可能就是第一格；不认识的命令保留全部文字。 */
const SETTINGS: Record<string, number> = {
  phantom: 1, hphantom: 1, vphantom: 1, scalebox: 1, rotatebox: 1, raisebox: 1, parbox: 1, colorbox: 1, resizebox: 2, fcolorbox: 2,
  adjustbox: 1, rule: 2, specialrule: 3, cmidrule: 1, cline: 1, cdashline: 1, hhline: 1, Xhline: 1, arrayrulecolor: 1, rowcolors: 3, ctable: 1, multicolumn: 2, multirow: 2, newcolumntype: 2,
  input: 1, include: 1, includegraphics: 1, graphicspath: 1, import: 2, subimport: 2, usepackage: 1, RequirePackage: 1,
  bibliography: 1, bibliographystyle: 1, bibitem: 1, label: 1, index: 1, Copy: 1, icmlaffiliation: 1, foreignlanguage: 1,
  setcopyright: 1, pagenumbering: 1, fancypagestyle: 2, newtheorem: 2, definecolor: 3, hskip: 1, vskip: 1, kern: 1
}

/** 环境开头的宽度、位置和列格式等。 */
function setup(name: string): number {
  if (/^(?:wrap(?:figure|table)|restatable|list)\*?$/.test(name)) return 2
  if (/^(?:array|subfigure|subtable|multicols|thebibliography)\*?$/.test(name)) return 1
  return tableArgs(name)
}
/** 画出来的图。 */
const DRAWN = /^(?:tikz|pgf|circuit|forest|axis|picture|comment)/
/** 画图的一句：\draw … ;、\Qcircuit … {…}。 */
const PEN = /^(?:draw|node|path|fill|filldraw|coordinate|clip|shade|addplot|foreach|Qcircuit|XyMatrix)$/
/** 选项里写着的标题。 */
const NAMED_AS = /(?:^|,)\s*(?:caption|title)\s*=\s*(\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|[^,{}]*)/

/** 带下划线的名字，如颜色 my_red，不是下标。 */
const NAMED = /\\[a-zA-Z]+\*?\s*(?:\[[^\]]*\]\s*)*\{[a-zA-Z]{2,}[\w./:!-]*\}/g
const scripted = (tex: string) => formulaic(tidied(tex).replace(NAMED, ' '))

/** 从公式里截出来的一段，前后没有标记：有上下标，又没有几个词。 */
function loose(tex: string) {
  if (tex.search(EDGE) >= 0 || /\\begin\s*\{(?!array|split|[a-zA-Z]*(?:cases|matrix))/.test(tex)) return false
  // 分情况的末几行，条件里有好几个词也还是公式。
  if (CASE_END.test(tex) && !PROSE.test(bare(tex))) return true
  return (scripted(tex) || mathy(tex)) &&
    (tex.replace(REFERENCE, '').replace(/(?:\\(?:text|math|operator|mbox)[a-zA-Z]*\*?\s*|[_^])\{[^{}]*\}|\\[a-zA-Z]+/g, ' ').match(/[a-z]{2,}/gi) ?? []).length < 3
}

/** 夹在中间的定义，不印：\renewcommand\arraystretch{1.2}。 */
const DEFINED = /\\(?:(?:(?:re)?new|provide)command|DeclareMathOperator|DeclareRobustCommand)\*?\s*(?:\{\s*\\[a-zA-Z]+\s*\}|\\[a-zA-Z]+)\s*(?:\[[^\]]*\]\s*)*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g
/** 程序清单里的符号照原样印。 */
const CODE = /\\begin\{(verbatim\*?|Verbatim|lstlisting|minted)\}(?:\[[^\]]*\]|\{[^{}]*\})*([^]*?)\\end\{\1\}|\\(?:verb\*?|lstinline(?:\[[^\]]*\])?)([^\w\s*{[])([^\n]*?)\3/g
const MARKS: Record<string, string> = { '\\': '\\textbackslash ', '~': '\\textasciitilde ', '^': '\\textasciicircum ', '`': '\\textasciigrave ', "'": '\\textquotesingle ', '-': '-\\/' }
const literal = (tex: string) => tex.replace(CODE, (_, name, body, __, inline) => `${name ? ' ' : ''}{\\tt ${(name ? body.trim() : inline).replace(/[\\{}$%&_^~`']|-(?=-)/g, (c: string) => MARKS[c] ?? `\\${c}`)}}${name ? ' ' : ''}`)

const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/gu
const ENTER = new RegExp(`(?<=${HAN.source})[^\\S\\n]*\\n\\s*(?=${HAN.source})`, 'gu')

/** 列表这些环境到这里为止，后面另起一段；紧跟着的一个换行，去掉命令时一起没有了。 */
const LISTED = /\\end\s*\{(?:itemize|enumerate|description|quote|quotation|abstract|center)\*?\}/g
/** 一段源码印出来大致的样子，只剩管字体的命令：图不算，公式排成一行。panel 时留着引用、列表和分段。 */
export function styled(tex: string, panel = false): string {
  // 换行后面紧跟着公式时隔开，免得当成 \$
  const read = uncommented(literal(tex)).replace(DEFINED, '\0').replace(/\\\\(?=\$)/g, '\\\\ ')
  const src = written(unset(framed(panel ? read.replace(LISTED, '$&\n\n\n') : read), (m) => (/^\\\w*space/.test(m) ? ' \0 ' : '\0')), true).replace(PICTURE, ' \0 ')
  if (loose(src)) return line(src)
  const s = tidied(
    closed(src).replace(SHOWN, (m, a, b, name, c) => {
      if (!name) return line(a ?? b ?? m.replace(/^(?:\$|\\\()|(?:\$|\\\))$/g, ''))
      return PROSE.test(bare(c)) ? c : line(/alignat|IEEE/.test(name) ? c.replace(SPEC, '') : c)
    })
  )
  return settled(textOf(s, panel)).replace(/\s*\n\s*\n\s*/g, '\n\n')
}

/** 一段源码里印出来的字，不管字体。 */
export const excerpt = (tex: string) => settled(flat(styled(tex))).replace(ENTER, '').replace(/\s+/g, ' ')

/** 去掉过东西的地方，两边的空格留不留。 */
const settled = (from: string) => {
  let s = from
  // 里面的都去掉了，括号也去掉
  for (let was = ''; was !== s; ) s = (was = s).replace(/(?<!\\)\{[\s~\0]*\0[\s~\0]*\}/g, '\0')
  return s
    .replace(/[\s~\0]*\0[\s~\0]*/g, (m, at: number) => {
      const [before, after] = [s.slice(Math.max(0, at - 1), at), s.slice(at + m.length, at + m.length + 9)]
      if (/\n\s*\n/.test(m.replace(/\0/g, ''))) return '\n\n'
      if (/^[([{\uff08]?$/.test(before) || /^[{}]*(?:$|[,.;:)\]\uff09])/.test(after)) return ''
      // 脚注一类紧跟在字后面的，隔开
      return /[\s~]/.test(m) || (after[0] === '{' && /[\p{Script=Latin}\d.,;:!?)\]}]/u.test(before)) ? (m.includes('\n') ? '\n' : ' ') : ''
    })
    .replace(/[(\uff08]\s*[)\uff09]/g, '')
    .trim()
}

const looks = (name: string) => Object.hasOwn(LOOKS, name) || Object.hasOwn(SWITCHES, name)

/** 去掉管字体的命令和括号；标题、脚注和旁边的字隔开。 */
function flat(s: string): string {
  const ends: string[] = []
  let next = ''
  return s.replace(/\$(?:\\.|[^$\\])*\$|\\(?:url|nolinkurl|path)\*?\s*\{([^{}]*)\}|\\([a-zA-Z]+)\*?\s*|\\[^]|[{}~]/g, (m, address?: string, name?: string) => {
    if (name && looks(name)) return (next = /^t[hn]$/.test(LOOKS[name]) ? ' \0 ' : '')
    if (m === '{') return ends.push(next), (next = '')
    return address ?? (m === '}' ? (ends.pop() ?? '') : m === '~' ? ' ' : m)
  })
}

/** 没有记号的一截。 */
const PLAINLY = /[^\\$&{}]+/y
const REF = new RegExp(REFERENCE.source, 'y')
/** 公式和网址，照原样留着。 */
const ATOM = /\$(?:\\.|[^$\\])*\$|\\(?:url|nolinkurl|path)\*?\s*\{[^{}]*\}/y
const NAME_AT = /\\([a-zA-Z@]+)\*?/y
const at = (re: RegExp, s: string, i: number) => ((re.lastIndex = i), re.exec(s))
/** 空着的，只剩去掉过东西的记号。 */
const blank = (s: string) => !/[^\s\0{}~]/.test(s)

/** 从 i 起紧跟着的几个参数，[从哪里到哪里]。loose 时方括号前面也可以有空白。 */
function argsAt(s: string, i: number, loose = false): [number, number][] {
  const list: [number, number][] = []
  for (;;) {
    const from = i + (/^(?!\s*\n\s*\n)\s*/.exec(s.slice(i, i + 80))?.[0].length ?? 0)
    const end = s[from] === '{' ? closing(s, from) : s[from] === '[' && (loose || from === i) ? closing(s, from, '[', ']') : -1
    if (end < 0) return list
    list.push([from, end])
    i = end
  }
}

/** 画图的一句里印出来的字，坐标和样式不算。 */
function labelled(s: string): string[] {
  const out: string[] = []
  for (let i = 0; i < s.length; i++) {
    const end = s[i] === '[' ? closing(s, i, '[', ']') : s[i] === '(' ? closing(s, i, '(', ')') : s[i] === '{' ? closing(s, i) : -1
    if (end < 0) continue
    if (s[i] === '{' && /[\p{L}$]/u.test(s.slice(i, end))) out.push(s.slice(i + 1, end - 1))
    i = end - 1
  }
  return out
}

/** 印出来的字，只剩管字体的命令：别的命令一律不写名字，只写参数里印出来的字。去掉的地方先记着 \0，两边的空格最后再看留不留。panel 时留着引用，另起的段也分开。 */
function textOf(s: string, panel: boolean): string {
  let out = ''
  const table = panel && /(?<!\\)&/.test(s)
  const inner = (from: number, end: number) => s.slice(from + 1, end - 1).trim()
  const option = (body: string) => {
    const named = NAMED_AS.exec(body)?.[1]
    return named ? `{${textOf(named, panel)}} ` : ''
  }
  for (let i = 0; i < s.length; ) {
    const ref = at(REF, s, i)?.[0]
    const kept = ref ?? at(PLAINLY, s, i)?.[0] ?? at(ATOM, s, i)?.[0]
    if (kept) {
      // 面板里查得到编号的只有一个参数的
      out += ref && !(panel && /^\\[a-zA-Z]+\*?(?:\[[^\]]*\])*\{[^{}]*\}$/.test(ref)) ? '…' : kept
      i += kept.length
      continue
    }
    const c = s[i]
    if (c !== '\\') {
      out += c === '&' ? (table ? ' · ' : ' ') : c === '$' ? ' ' : c === '{' && s[i - 1] === '}' ? ' {' : c
      i++
      continue
    }
    const [all, name] = at(NAME_AT, s, i) ?? [s.slice(i, i + 2), '']
    i += all.length
    if (!name) {
      out += all === '\\\\' ? (table ? '\n\n' : ' ') : Object.hasOwn(SPECIAL, all) || silent(all) ? all : '\0'
      if (all === '\\\\') i = Math.max(i, closing(s, i, '[', ']'))
    } else if (looks(name) || (panel && name === 'item')) out += all
    else if (Object.hasOwn(SPECIAL, `\\${name}`)) {
      const char = SPECIAL[`\\${name}`]
      // 印出来又是记号的，留着命令
      if (/[\\{}$~^'`]/.test(char)) out += all
      else {
        out += char
        i += /^(?:\{\}|(?!\s*\n\s*\n)\s+)/.exec(s.slice(i, i + 80))?.[0].length ?? 0
      }
    } else if (name === 'begin' || name === 'end') {
      const [env, ...rest] = argsAt(s, i, true)
      const kind = env ? inner(...env) : ''
      i = env?.[1] ?? i
      out += panel ? '\n\n\0' : ' \0 '
      if (name === 'end') continue
      if (DRAWN.test(kind)) {
        const close = s.indexOf(`\\end{${kind}}`, i)
        i = close < 0 ? s.length : close + kind.length + 6
        continue
      }
      let must = setup(kind)
      // 别的环境里，紧跟在名字后面、空着的或者写着多长的，也是设置
      const sized = !must
      for (const [from, end] of rest) {
        const body = inner(from, end)
        if (s[from] === '[') out += option(body) || (/^\p{Lu}[\p{L}\p{N}]{3,}|\p{L}\s+\p{L}/u.test(body) && !body.includes('=') ? `(${textOf(body, panel)}) ` : '')
        else if (must-- <= 0 && !(sized && from === i && (!body || LONG.test(body)))) break
        i = end
      }
    } else if (silent(`\\${name}`)) {
      // 紧跟在数值后的一组小字（如误差）和前面的数字隔开。
      if (name === 'par') out += panel ? '\n\n' : ' \0 '
      else if (!/\d\{$/.test(out)) out += GAP.test(name) ? ' \0 ' : '\0'
    } else if (PEN.test(name) && /^\s*(?:[[(\\@]|at\b)/.test(s.slice(i, i + 9))) {
      const end = /^[a-z]/.test(name) ? s.indexOf(';', i) + 1 : closing(s, s.indexOf('{', i))
      const rest = s.slice(i, end > 0 ? end : undefined)
      i += rest.length
      out += (/^[a-z]/.test(name) && labelled(rest).map((t) => `{${textOf(t, panel)}}`).join(' ')) || ' \0 '
    } else {
      // \cmidrule[1pt](lr){2-3}
      if (name === 'cmidrule') i += /^(?:\[[^[\]]*\])?\([^()]*\)/.exec(s.slice(i, i + 40))?.[0].length ?? 0
      const list = argsAt(s, i)
      const skip = Object.hasOwn(SETTINGS, name) ? SETTINGS[name] : 0
      let arg = 0
      const said = list.map(([from, end]) => {
        const body = inner(from, end)
        if (s[from] === '[') return /^sub/.test(name) ? `{${textOf(body, panel)}}` : option(body)
        if (++arg <= skip || (name === 'texorpdfstring' && arg === 2)) return ''
        const text = textOf(s.slice(from + 1, end - 1), panel)
        return blank(text) ? '' : `{${text}}`
      }).filter(Boolean).join(' ')
      i = list.at(-1)?.[1] ?? i
      // \thinspace 等本身就是间距；\hspace 的长度已在括号里。
      const length = GAP.test(name) && !name.endsWith('space')
      const after = length || !list.length ? at(AFTER, s, i)?.[0] : ''
      if (after && (length || after.includes('='))) i += after.length
      out += (said && out.endsWith('}') ? ' ' : '') + said || (GAP.test(name) || /graphics|rule|line|box$/.test(name) ? ' \0 ' : '\0')
    }
  }
  return table ? out.replace(/(?:[ \0]*·[ \0]*)+/g, ' · ').replace(/(\n\s*) · | · (?=\s*\n)/g, '$1') : out
}

/** 印出来大约多宽，一个字母算 1，一个汉字算 2。 */
function span(s: string): number {
  const math = /^\$([^]+)\$$/.exec(s)?.[1]
  if (!math) return s.length + (s.match(HAN)?.length ?? 0)
  // 等号、加号两边留着空
  return unfolded(math).replace(/[=<>+:]|\\(?:[lg]eq?|approx|sim|equiv|to|in|times|cdot|quad|\w*arrow)(?![a-zA-Z])/g, '00').replace(/\\(?:text|math|operator|left|right|big|[dt]?frac|wide|over|under|hat|bar|tilde|vec|dot(?!s)|sqrt|limits|[,;:!])[a-zA-Z]*/gi, '').replace(/\\[a-zA-Z]+/g, '0').replace(/[{}^_\s\\]/g, '').length
}
const spanOf = (list: string[]) => list.reduce((n, p) => n + span(p), 0)

const isMath = (p?: string) => !!p && /^\$[^]+\$$/.test(p)

/** 最外层的等号、加号一类在公式的第几个字符：从那里截开，后面的仍旧排得出来。 */
function breaks(math: string): number[] {
  const out: number[] = []
  // 括号里面的式子也不截开
  let [at, depth, round, last] = [0, 0, 0, '']
  for (const t of math.match(/\\[a-zA-Z]+|\\?[^]/g) ?? []) {
    if (!depth && t === '\\quad') out.push(at + t.length)
    else if (!depth && round < 1 && at > 1 && last !== '\\not' && /^(?:[=<>+]|\\(?:[lg]eq?|approx|sim|equiv|to|in|times|cdot|\w*arrow))$/.test(t)) out.push(at)
    if (t === '{' || t === '\\left') depth++
    else if (t === '}' || t === '\\right') depth--
    else round += Number(/^[([]$/.test(t)) - Number(/^[)\]]$/.test(t))
    ;[at, last] = [at + t.length, t]
  }
  return out
}

/** 从头写看不到哪里不同的，都改从不同的地方前面一点写起。room 是看得到多宽；raw 时文字照原样，$ 不是公式。 */
export function near(was: string, now: string, room: number, raw = false): [string, string] {
  if (!was || !now) return [was, now]
  const [a, b] = [was, now].map(raw ? (s) => s.split(/(\$)/).flatMap(pieces) : pieces)
  let n = 0
  while (n < a.length && a[n] === b[n]) n++
  // 两条公式里相同的一截
  let same = 0
  if (isMath(a[n]) && isMath(b[n])) while (a[n][same] === b[n][same]) same++
  if (spanOf(a.slice(0, n)) + span(`${a[n]?.slice(0, same) ?? ''}$`) <= room) return [was, now]
  const lead = room / 2
  /** 公式太长时从中间哪里写起，才离 to 不远。 */
  const middle = (math: string, to: number) => {
    const all = breaks(math).filter((x) => x <= to)
    return all.find((x) => span(`$${math.slice(x, to)}$`) <= lead) ?? all.at(-1) ?? 0
  }
  /** 从第 k 个写起，是公式时从它的第 x 个字符。 */
  const from = (k: number, x = 0) =>
    [a, b].map((s, i) => {
      const rest = (x ? `$${s[k].slice(x)}` : s[k] ?? '') + s.slice(k + 1).join('')
      return rest.trim() ? `…${rest.trimStart()}` : [was, now][i]
    }) as [string, string]
  if (same && span(`${a[n].slice(0, same)}$`) > lead) {
    const x = middle(a[n], same)
    if (x) return from(n, x)
  }
  let [k, wide] = [n, 0]
  for (let i = n - 1; i > 0 && wide < lead; i--) {
    wide += span(a[i])
    if (wide > 1.5 * lead) break
    // 从一个词的开头起
    if (/[\p{L}\p{N}\\$(\u201c\u2018]/u.test(a[i][0]) && (!a[i - 1].trim() || a[i].search(HAN) >= 0 || a[i - 1].search(HAN) >= 0)) k = i
  }
  const last = a.slice(0, n).findLastIndex((p) => /[\p{L}\p{N}]/u.test(p))
  return k === n && isMath(a[last]) ? from(last, middle(a[last], a[last].length - 1)) : from(k)
}
