import { series, tr } from '../shared/i18n'
import { PLAIN, defines, formulaic, partsOf } from '../shared/looks'
import { editedCells, tabular, tablesIn } from '../shared/tables'
import { pieces, uncommented, unset } from '../shared/text'
import type { Change } from '../shared/types'
import { drawable, edition, framed, opened, unfolded, written } from './formula'
import { cutOf, dropped } from './sound'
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
  if (defines(c)) return { was: layoutOf(c), now: '' }
  const next = c.candidates[c.chosen] ?? c.candidates[0] ?? ''
  const cut = cutOf(c)
  const id = `${edition} ${c.id} ${c.chosen} ${next.length} ${c.original.length}${cut ? ' cut' : ''}`
  let hit = briefs.get(id)
  if (!hit) {
    hit = c.file === PLAIN ? { was: c.original.trim(), now: next.trim() } : cut ? { was: cut.map((p) => excerpt(p.text)).join(' … '), now: '' } : digest(c.original, dropped(c) ? '' : next)
    briefs.set(id, hit)
    if (briefs.size > 2000) briefs.delete(briefs.keys().next().value!)
  }
  return hit
}

export function digest(was: string, now: string): Digest {
  const table = tabled(was)
  if (table && (!now.trim() || tabular(now))) {
    const plain = (s: string) => {
      const t = tidied(written(s))
      // 只有几行时，环境的名字不是格子里的字
      return tablesIn(t).length ? t : t.replace(BOUND, ' ')
    }
    const cells = editedCells(plain(was), plain(now)).slice(0, 12)
    if (cells.length) return { was: '', now: '', cells }
  }
  const pictures = [was, now].map((s) => picturesIn(s).join(' · '))
  // 只有图的，写是哪张图
  const [a, b] = [was, now].map((s, i) => excerpt(table ? outside(s) : s) || pictures[i])
  if (a !== b) return { was: a, now: b }
  return pictures[0] === pictures[1] ? { was: a, now: tr('Layout', '排版', '排版') } : { was: pictures[0], now: pictures[1] }
}

/** 表格以外的字：标题、注。 */
const outside = (tex: string) => tablesIn(tex).reduceRight((s, t) => s.slice(0, t.start) + s.slice(t.end), tex)

const PICTURE = /\\includegraphics\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g
/** 用到的图片，只写文件名。 */
const picturesIn = (tex: string) => [...uncommented(tex).matchAll(PICTURE)].map((m) => m[1].trim().split('/').at(-1)!)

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
  return !ALIGNED.test(s) && /(?<!\\)&/.test(bare(s)) && !scripted(written(s))
}

/** 一句话里连着的几个词，公式里没有。 */
const PROSE = /(?<![^\s.,;])[a-z]{2,}\s+[a-z]{2,}\s+[a-z]{2,}/i
/** 命令和括号里的字盖住，长短不变。 */
function bare(tex: string): string {
  let s = tex.replace(/\\[a-zA-Z]+/g, (m) => '0'.repeat(m.length))
  for (let was = ''; was !== s; ) s = (was = s).replace(/\{[^{}]*\}/g, (m) => '0'.repeat(m.length))
  return s
}

/** 从公式中间截起、截到公式中间的，补上另一头。 */
function closed(tex: string): string {
  let [head, open, from] = ['', '', 0]
  for (const { 0: all, 1: mark, 2: side, 3: name, index } of tex.matchAll(EDGE)) {
    if (!mark && !side) continue
    if (open) open = open === (mark ?? `\\${side}{${name}}`) ? '' : open
    else if (side === 'end' || mark === '\\]' || mark === '\\)') head ||= mark === '\\]' ? '\\[' : mark ? '\\(' : `\\begin{${name}}`
    else [open, from] = [mark === '\\[' ? '\\]' : mark === '\\(' ? '\\)' : (mark ?? `\\end{${name}}`), index + all.length]
  }
  if (!open) return head + tex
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
/** 几行的公式排成一行；画不出来的只写字母和数字。 */
function line(tex: string): string {
  // \text 里夹着的公式换个记号，免得和外面的配成一对
  let s = opened(tex).replace(REFERENCE, '…').replace(/\0/g, '').replace(/(?<!\\)\$((?:\\.|[^$\\])*)\$/g, '\\($1\\)').replace(/\\(?:label|tag|vspace|hspace|href)\*?\s*\{[^{}]*\}|\\(?:nonumber|notag|qedhere|displaybreak|displaystyle)(?![a-zA-Z])/g, '').replace(/\\(?:short)?intertext(?![a-zA-Z])/g, '\\quad\\text')
  const row = (s: string, gap: string) => s.replace(/\\\\(?:\[[^\]]*\])?|\\&|&/g, (m) => (m === '\\&' ? m : m === '&' ? gap : ' \\quad '))
  for (let was = ''; was !== s; ) {
    was = s
    s = s.replace(INNER, (_, name: string, body: string) => {
      const [a, b] = FENCES[name.replace(/^[dr](?=cases)/, '')] ?? ['', '']
      return ` ${a} ${row(/array|at$/.test(name) ? body.replace(SPEC, '') : body, /matrix|cases|array/.test(name) ? '\\;' : ' ')} ${b} `
    })
  }
  s = row(s, ' ').replace(/\\(?:begin|end)\s*\{[^{}]*\}/g, ' ').replace(/^(?:\s|\\quad(?![a-zA-Z]))+|(?:\s|\\quad(?![a-zA-Z]))+$/g, '')
  const drawn = s && drawable(s)
  return drawn ? `$${drawn}$` : s.replace(/\\[a-zA-Z]+|[{}^_\\]/g, ' ')
}

const LENGTH = String.raw`-?(?:\d*\.?\d+\s*(?:pt|pc|in|cm|mm|em|ex|bp|sp|mu)|[\d.]*\s*\\[a-z]*(?:width|height))`
/** 只管大小和位置的参数：\vskip 2em、\rule{1cm}{2pt}、\resizebox{0.9\linewidth}{!}{…}。别处括号里的长度是印出来的字：\textbf{5 mm}。 */
const SIZE = new RegExp(String.raw`\\(?!(?:no)?indent|(?:small|med|big)skip)[a-zA-Z]*(?:skip|kern|width|height|sep|indent)\s*=?\s*${LENGTH}|\\[a-zA-Z]*(?:box\s*(?:\[[^\]]*\]\s*)*(?:\{\s*(?:!|-?[\d.]+|${LENGTH})\s*\}\s*)+(?=\{)|rule\s*(?:\[[^\]]*\]\s*)?(?:\{\s*${LENGTH}\s*\}\s*)+)`, 'g')
/** 标签、文件名一类的名字。 */
const LABEL = String.raw`\{[\w./-]*[_:/][\w:./-]*\}`
const TAGGED = new RegExp(String.raw`(\\([a-zA-Z]+)\*?|[}\]])${LABEL}`, 'g')
/** 环境的开头和结尾，连同后面的位置、列的格式、宽度、标签。 */
const BOUND = new RegExp(String.raw`\\(?:begin|end)\s*\{[^{}]*\}(?:\[[^\]]*\]|\{(?:[lcrpmbXSRLIO@|<>!*.\d\s]|\{[^{}]*\})*\}|\{\s*${LENGTH}\s*\}|${LABEL})*`, 'g')

/** 带下划线的名字，如颜色 my_red，不是下标。 */
const NAMED = /\\[a-zA-Z]+\*?\s*(?:\[[^\]]*\]\s*)*\{[a-zA-Z]{2,}[\w./:!-]*\}/g
const scripted = (tex: string) => formulaic(tidied(tex).replace(NAMED, ' '))

/** 从公式里截出来的一段，前后没有标记：有上下标，又没有几个词。 */
const loose = (tex: string) =>
  tex.search(EDGE) < 0 && !/\\begin\s*\{(?!array|split|[a-zA-Z]*(?:cases|matrix))/.test(tex) && scripted(tex) &&
  (tex.replace(REFERENCE, '').replace(/(?:\\(?:text|math|operator|mbox)[a-zA-Z]*\*?\s*|[_^])\{[^{}]*\}|\\[a-zA-Z]+/g, ' ').match(/[a-z]{2,}/gi) ?? []).length < 3

/** 夹在中间的定义，不印：\renewcommand\arraystretch{1.2}。 */
const DEFINED = /\\(?:(?:re)?new|provide)command\*?\s*(?:\{\s*\\[a-zA-Z]+\s*\}|\\[a-zA-Z]+)\s*(?:\[[^\]]*\]\s*)*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g
/** 程序清单里的符号照原样印。 */
const CODE = /\\begin\{(verbatim\*?|Verbatim|lstlisting|minted)\}(?:\[[^\]]*\]|\{[^{}]*\})*([^]*?)\\end\{\1\}|\\(?:verb\*?|lstinline(?:\[[^\]]*\])?)([^\w\s*{[])([^\n]*?)\3/g
const MARKS: Record<string, string> = { '\\': '\\textbackslash ', '~': '\\textasciitilde ', '^': '\\textasciicircum ' }
const literal = (tex: string) => tex.replace(CODE, (_, name, body, __, inline) => (name ? ` ${body} ` : inline).replace(/[\\{}$%&_^~]/g, (c: string) => MARKS[c] ?? `\\${c}`))

const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/gu
const ENTER = new RegExp(`(?<=${HAN.source})[^\\S\\n]*\\n\\s*(?=${HAN.source})`, 'gu')

/** 一段源码印出来大致的样子，只剩管字体的命令：图不算，公式排成一行。 */
export function styled(tex: string): string {
  // 换行后面紧跟着公式时隔开，免得当成 \$
  const read = uncommented(literal(tex)).replace(DEFINED, '\0').replace(/\\\\(?=\$)/g, '\\\\ ')
  const src = written(unset(framed(read), (m) => (/^\\\w*space/.test(m) ? ' \0 ' : '\0')))
  if (loose(src)) return line(src)
  const s = tidied(
    closed(src).replace(SHOWN, (m, a, b, name, c) => {
      if (!name) return line(a ?? b ?? m.replace(/^(?:\$|\\\()|(?:\$|\\\))$/g, ''))
      return PROSE.test(bare(c)) ? c : line(/alignat|IEEE/.test(name) ? c.replace(SPEC, '') : c)
    })
  )
  return settled(s.split(/((?<!\\)\$(?:\\.|[^$\\])*\$|\\(?:url|nolinkurl|path)\*?\s*\{[^{}]*\})/).map((p, i) => (i % 2 ? p : textOf(p))).join(''))
}

/** 一段源码里印出来的字，不管字体。 */
export const excerpt = (tex: string) => settled(flat(styled(tex))).replace(ENTER, '').replace(/\s+/g, ' ')

/** 去掉过东西的地方，两边的空格留不留。 */
const settled = (s: string) =>
  s
    .replace(/[\s~\0]*\0[\s~\0]*/g, (m, at: number) => {
      const [before, after] = [s.slice(Math.max(0, at - 1), at), s.slice(at + m.length, at + m.length + 9)]
      if (/^[([{\uff08]?$/.test(before) || /^\}*(?:$|[,.;:)\]\uff09])/.test(after)) return ''
      // 脚注一类紧跟在字后面的，隔开
      return /[\s~]/.test(m) || (after[0] === '{' && /[\p{Script=Latin}\d.,;:!?)\]}]/u.test(before)) ? (m.includes('\n') ? '\n' : ' ') : ''
    })
    .replace(/[(\uff08]\s*[)\uff09]/g, '')
    .trim()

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

/** 公式以外的字，去掉不印出来的；去掉的地方先记着 \0，两边的空格最后再看留不留。 */
const textOf = (s: string) =>
  s
    .replace(PICTURE, ' \0 ')
    .replace(BOUND, ' ')
    .replace(/\\\\(?:\[[^\]]*\])?|\\&|&/g, (m) => (m === '\\&' ? m : ' '))
    .replace(/\\label\*?\{[^{}]*\}/g, '\0')
    .replace(REFERENCE, '…')
    .replace(SIZE, ' \0 ')
    // 只当名字用的参数；前面没有命令的，是印出来的字
    .replace(TAGGED, (m, before: string, name?: string) => (!name ? `${before}\0` : looks(name) || silent(`\\${name}`) ? m : '\0'))
    .replace(/(\\[a-zA-Z]+)\*?(?:\[[^\]]*\])*(\{\})?(\s*)/g, (m, name: string, empty: string | undefined, gap: string) => {
      const char = Object.hasOwn(SPECIAL, name) ? SPECIAL[name] : ''
      // 印出来又是记号的，留着命令
      if (looks(name.slice(1)) || /[\\{}$~^]/.test(char)) return m
      return char ? char + (empty ? gap : '') : `\0${gap}`
    })
    .replace(/(?<!\\)\$/g, ' ')
    .replace(/\}(?=\{)/g, '} ')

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
