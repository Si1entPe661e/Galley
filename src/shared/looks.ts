import { changesItems, focus, scopeOf } from './context'
import { DATED, DEFINES, INDIRECT, LABEL, PAGE, byline, cjk, code, commandsIn, group } from './tex'
import { tablesIn } from './tables'
import { ADDRESS, SETTING, lcs, uncommented } from './text'
import type { Change } from './types'

export const PLAIN = 'document.txt'

const NOTE = /\\(?:footnote(?:text)?|thanks)\b/
/** 原稿上该框正文还是脚注，也要看选中了哪个方案。 */
export const noteChoice = (c: Change) => NOTE.test(c.original) || NOTE.test(c.candidates[c.chosen] ?? '') ? c.chosen : ''
/** 脚注里的字另印。保留命令在源码中的位置，找页脚时要用。 */
export function footnotes(tex: string) {
  const s = code(tex.replace(ADDRESS, (m) => ' '.repeat(m.length)))
  const notes = []
  let end = 0
  for (const m of s.matchAll(/\\\\|\\(?:footnote(?:text)?|thanks)\b/g)) {
    if (m.index < end || m[0] === '\\\\') continue
    const at = m.index + m[0].length
    const g = group(s, group(s, at, '[]')?.end ?? at)
    if (!g) continue
    end = g.end
    notes.push({ start: m.index, end, head: s.slice(m.index, g.start).trimEnd(), text: tex.slice(m.index, end), body: tex.slice(g.start + 1, end - 1) })
  }
  return notes
}

/** 去掉脚注，只剩正文。 */
export const noteless = (tex: string) => footnotes(tex).reduceRight((s, n) => s.slice(0, n.start) + s.slice(n.end), tex)

/** 正文与脚注各改了哪几处。增删脚注时先对上没动过的，免得把后面的每条都算作改写。 */
export function noteParts(c: Change) {
  const [was, now] = [c.original, c.candidates[c.chosen]]
  if (c.file === PLAIN || now === undefined || was === now || noteChoice(c) === '' || scopeOf(c)) return null
  const [a, b] = [footnotes(was), footnotes(now)]
  if (!a.length && !b.length) return null
  const renumber = a.length !== b.length || a.some((n, i) => n.head !== b[i].head)
  const outside = (s: string, ns: typeof a) => ns.map((n, i) => s.slice(ns[i - 1]?.end ?? 0, n.start)).concat(s.slice(ns.at(-1)?.end ?? 0))
  const [x, y] = [outside(was, a), outside(now, b)]
  const anchor = renumber && x.join('') === y.join('')
  const show = renumber ? !!(x.join('').trim() || y.join('').trim()) : x.some((s, i) => s !== y[i])
  const body = show ? { original: x.join(' '), text: y.join(' ') } : null
  const paired = renumber ? lcs(a.map((n) => n.text), b.map((n) => n.text)) : a.map((_, i) => i)
  const notes = a.flatMap((old, i) => old.text === b[paired[i]]?.text ? [] : [{ old, new: b[paired[i]] }])
  const added = b.filter((_, i) => !paired.includes(i)).map((n) => ({ old: undefined, new: n }))
  return { body, anchor, notes: [...notes, ...added], whole: renumber || notes.length + Number(show) > 1 }
}

/** 常见的带两个以上参数的命令，不算自定义的排版命令。 */
const INLINE = /^(?:begin|end|multicolumn|multirow|makecell|parbox|rule|textcolor|colorbox|fcolorbox|href|SI|SIrange|qty|qtyrange|texorpdfstring|frac|dfrac|tfrac|binom|setcounter|addtocounter|setlength|raisebox|resizebox|scalebox|adjustbox|fontsize|specialrule|hyperref|foreignlanguage|newcommand|renewcommand)$/
const GRAPHIC = /\\begin\{(?!itemize|enumerate|description|quote|quotation|abstract|center)|\\\[|\$\$|\\(?:includegraphics|input|include|ctable)\b|(?:^|[^\\])&|\\(?:top|mid|bottom|h)(?:rule|line)\b/
/** 整个列表，或者连着几条。 */
const LIST = /\\begin\{(?:itemize|enumerate|description)\}|\\item\b[\s\S]*\\item\b/
const CALL = /\\([a-zA-Z]+)\*?\s*(?:\[[^\]]*\]\s*)*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}\s*\{/g

/** 公式环境常用自己起的短名字，如 \be … \ee：去掉行内公式还有上下标的，里面有公式。 */
const INNER = /(?<!\\)\$(?:\\.|[^$\\])*\$|\\\((?:[^\\]|\\[^)])*\\\)|\\(?:verb\*?|lstinline(?:\[[^\]]*\])?|mintinline(?:\[[^\]]*\])?\{[^{}]*\})([^\w\s*{[])[^\n]*?\1|\\(?:url|path|nolinkurl|href|lstinline|texttt|code|email|ensuremath|bibitem|[gG]ls[a-zA-Z]*|[aA]c(?:[slf]?p?|r(?:short|long|full)(?:pl)?)|mintinline\s*\{[^{}]*\}|[a-zA-Z]*(?:[cC]ite|ref|label|graphics|input|include|file)[a-zA-Z]*)\*?\s*(?:\[[^\]]*\]\s*)*\{[^{}]*\}/g
const SCRIPT = /(?<!\\)[_^](?=[{\\a-zA-Z0-9*])/
export const formulaic = (s: string) => SCRIPT.test(s.replace(INNER, ''))

const sourceOf = (c: Change) => uncommented([c.original, ...c.candidates].join('\n'))

const calls = (s: string) => [...s.replace(/(?<!\\)\$(?:\\.|[^$\\])*\$|\\\((?:[^\\]|\\[^)])*\\\)/g, '').matchAll(CALL)].some((m) => !INLINE.test(m[1]))
/** 用到了带两个以上参数的自定义排版命令。 */
export const called = (c: Change) => c.file !== PLAIN && !scopeOf(c) && calls(cjk(sourceOf(c)))

/** 换成文字读不通的：表格、图、单独成行的公式、自定义的排版。 */
export const complex = (s: string) => {
  const text = cjk(s)
  return GRAPHIC.test(text.replace(ADDRESS, '')) || calls(text) || formulaic(text)
}

/** 只有标签和注释，排出来什么都不变。 */
const idle = (s: string) => !uncommented(s).replace(LABEL, '').trim()

/** 原文和选定的方案里会印出来的那些行。 */
const seen = (c: Change) => [c.original, c.candidates[Math.max(0, c.chosen)] ?? ''].map((s) => s.split('\n').filter((l) => !idle(l)))
/** 只动了标签和注释，版面不变。 */
function still(c: Change) {
  const kind = scopeOf(c)?.kind
  if (kind === 'comment') return true
  // 只改了标签的一截也要看完整的命令，后面可能接着新增的正文。
  if (kind === 'label') return idle(focus(c, c.chosen).text)
  const [a, b] = seen(c)
  return a.join('\n') === b.join('\n')
}

/** 选定的方案里增减的那些行。 */
function touched(c: Change): string[] {
  const [a, b] = seen(c)
  return [...a.filter((l) => !b.includes(l)), ...b.filter((l) => !a.includes(l))]
}

/** 整行只设置长度、计数。 */
const sets = (l: string) => /\S/.test(l) && !uncommented(l).replace(SETTING, '').trim()

/** 在别处才印出来的内容、手动分页等，不能拿这一行的 SyncTeX 位置。 */
const elsewhere = (s: string) => {
  const text = uncommented(s).replace(LABEL, '')
  return text.search(INDIRECT) >= 0 && !text.replace(INDIRECT, '').replace(/\\(?:footnotesize|small|normalsize)\b|[{}\s]/g, '')
}

/** 改的是命令的定义、整篇的版式或标签，页面上没有对应的位置。 */
export function defines(c: Change): boolean {
  if (c.file === PLAIN) return false
  const scope = scopeOf(c)
  const lines = touched(c)
  // 读入文件的那几行，只有前后加的是版面设置时才算
  if (scope) return scope.kind === 'layout' || scope.kind === 'label' || scope.kind === 'comment' || (scope.kind === 'input' && PAGE.test(lines[0] ?? ''))
  const next = c.candidates[Math.max(c.chosen, 0)] ?? ''
  if (idle(c.original) && idle(next)) return true
  // 旧稿上印着日期的，在原处换；印的是 \today 一类，找不到它
  const unseen = (s: string) => elsewhere(s) && !(DATED.test(s) && DATED.test(c.original))
  const printed = (s: string) => s.replace(/(\\(?:author|title))\s*(?:\[[^\]]*\])?\s*(?=\{)/g, '$1')
  if (/\\(?:author|title)\b/.test(c.original) && printed(c.original) === printed(next) && c.original !== next) return true
  // 版面设置后面接着正文的，看改的是哪一行
  if ((DEFINES.test(c.original) && !PAGE.test(c.original)) || PAGE.test(lines[0] ?? '')) return true
  if (lines.length && lines.every((l) => sets(l) || unseen(l) || DEFINES.test(l))) {
    return !/\\begin\s*\{(?!document\})/.test(c.original) && (!complex(c.original) || /\\begin\s*\{document\}/.test(c.original))
  }
  return unseen(c.original) && (!next.trim() || unseen(next))
}

const PARTS = {
  columns: /\\(?:one|two)column(?:grid)?\b|\\documentclass\[[^\]]*(?:one|two)column/,
  heads: /\\(?:short(?:title|authors?)|(?:left|right)head|pagestyle|pagenumbering|fancy(?:hf|head|foot)|[lcr](?:head|foot))\b/,
  margins: /\\geometry\b|\{geometry\}|length\*?\s*\{?\\(?:text(?:width|height)|(?:odd|even)sidemargin|topmargin|columnsep)\b/,
  titles: /\\title(?:format|spacing)\b|\{titlesec\}/,
  spacing: /\\(?:linespread|setstretch|(?:single|onehalf|double)spacing)\b|\{setspace\}|length\*?\s*\{?\\(?:baselineskip|lineskip)\b/,
  paragraphs: /length\*?\s*\{?\\parskip\b/,
  captions: /\\captionsetup\b|\{caption\}/
}

/** 整篇的版式改了哪几样。 */
export function partsOf(c: Change): (keyof typeof PARTS)[] {
  // 命令定义里面的不算，只看单独成行、管整篇的
  if (scopeOf(c)?.kind === 'layout') {
    const line = (i?: number) => uncommented(focus(c, i).text).replace(/\s+/g, ' ')
    c = { ...c, original: line(), candidates: c.candidates.map((_, i) => line(i)) }
  }
  const original = c.original.trim()
  const [definition] = commandsIn(original)
  if (/^\\title\s*\[/.test(original) || (definition?.start === 0 && definition.end === original.length && PARTS.heads.test(definition.name))) return ['heads']
  const lines = touched(c).filter((l) => PAGE.test(l) || sets(l) || elsewhere(l)).map((l) => l.replace(/(?<!\\)%.*$/, '')).join('\n')
  return (Object.keys(PARTS) as (keyof typeof PARTS)[]).filter((k) => PARTS[k].test(lines))
}

/** 整段是一个标题。 */
export const heading = (tex: string) => /^\s*\\(?:part|chapter|(?:sub)*(?:section|paragraph))\*?\s*[[{]/.test(tex)

/** 不是一段话：图、表格、列表、单独成行的公式。 */
export const staged = (s: string) => LIST.test(s) || complex(s)

/** 看排好的样子才看得懂的修改。 */
export function pictured(c: Change): boolean {
  if (c.file === PLAIN || defines(c)) return false
  if (scopeOf(c)) return true
  return [c.original, ...c.candidates].map(uncommented).some(staged) || changesItems(c)
}

/** 署名和单位要一起换。只改作者注时仍然只看页脚。 */
export function authorBlock(c: Change): boolean {
  if (c.chosen < 0 || c.file === PLAIN) return false
  const n = noteParts(c)
  if (n && !n.whole && !n.body) return false
  const names = [c.original, c.candidates[c.chosen]].map(byline)
  return !!names[0].length && names.some((a) => a.length !== 1 || /[\\$]/.test(a[0]))
}

/** 旧稿的版面装不下这些改动，要看重新排好的：改了全文的版式，或者大半是整张的表格。 */
export function relaid(changes: Change[]): boolean {
  const on = changes.filter((c) => c.chosen >= 0 && c.file !== PLAIN)
  // 单独改了编号，又没有正文可对照，找不到该换的上标。
  if (on.some((c) => {
    const n = noteParts(c)
    return n?.whole && !n.body && n.notes.some((p) => !p.old || !p.new) && !!c.candidates[c.chosen].trim()
  })) return true
  if (on.some((c) => (defines(c) && !still(c)) || /\.(?:sty|cls)$/i.test(c.file) || !scopeOf(c) && touched(c).some((l) => PAGE.test(l) || /\\begin\{multicols\*?\}/.test(l)))) return true
  const tables = on.filter((c) => tablesIn(c.original).length).length
  return tables > 2 && tables * 2 >= changes.length
}
