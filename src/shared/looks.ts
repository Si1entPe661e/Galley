import { tablesIn } from './tables'
import type { Change } from './types'

export const PLAIN = 'document.txt'

/** 常见的带两个以上参数的命令，不算自定义的排版命令。 */
const INLINE = /^(?:begin|end|multicolumn|multirow|makecell|parbox|rule|textcolor|colorbox|fcolorbox|href|SI|SIrange|qty|qtyrange|texorpdfstring|frac|dfrac|tfrac|binom|setcounter|addtocounter|setlength|raisebox|resizebox|scalebox|adjustbox|fontsize|specialrule|hyperref|foreignlanguage|newcommand|renewcommand)$/
const GRAPHIC = /\\begin\{(?!itemize|enumerate|description|quote|quotation|abstract|center)|\\\[|\$\$|\\(?:includegraphics|input|include)\b|(?:^|[^\\])&|\\(?:top|mid|bottom|h)(?:rule|line)\b/
const CALL = /\\([a-zA-Z]+)\*?\s*(?:\[[^\]]*\]\s*)*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}\s*\{/g

const sourceOf = (c: Change) => [c.original, ...c.candidates].join('\n').replace(/(^|[^\\])%[^\n]*/g, '$1')

/** 用到了带两个以上参数的自定义排版命令。 */
export const called = (c: Change) => c.file !== PLAIN && [...sourceOf(c).replace(/(?<!\\)\$(?:\\.|[^$\\])*\$/g, '').matchAll(CALL)].some((m) => !INLINE.test(m[1]))

/** 开头是命令的定义，或者全文的版式设置。 */
export const DEFINES = /^\s*(?:%[^\n]*\n\s*)*\\(?:(?:re|provide)?newcommand|(?:New|Renew|Provide|Declare)[A-Z]\w*|(?:re)?newenvironment|def|let|definecolor|ExplSyntaxOn|usepackage|RequirePackage|documentclass|geometry|pagestyle|pagenumbering|fancyhf|fancyhead|fancyfoot|[lcr](?:head|foot)|title(?:format|spacing)|linespread|(?:one|two)column|captionsetup|hypersetup|set(?:length|counter|\w*font|stretch)|[a-zA-Z@]*_[a-zA-Z_]*:[a-zA-Z]*)(?![a-zA-Z])/

/** 管整篇版面的命令：纸张、页眉页脚、分栏、行距。 */
const PAGE = /^\s*\\(?:documentclass|usepackage|RequirePackage|geometry|pagestyle|pagenumbering|fancyhf|fancyhead|fancyfoot|[lcr](?:head|foot)|title(?:format|spacing)|linespread|setstretch|(?:single|onehalf|double)spacing|(?:one|two)column|captionsetup)(?![a-zA-Z])/

/** 选定的方案里增减的那些行。 */
function touched(c: Change): string[] {
  const [a, b] = [c.original, c.candidates[Math.max(0, c.chosen)] ?? ''].map((s) => s.split('\n').filter((l) => l.trim()))
  return [...a.filter((l) => !b.includes(l)), ...b.filter((l) => !a.includes(l))]
}

/** 改的是命令的定义或整篇的版式，页面上没有对应的位置。 */
export const defines = (c: Change) => c.file !== PLAIN && (DEFINES.test(c.original) || PAGE.test(touched(c)[0] ?? ''))

const PARTS = {
  columns: /\\(?:one|two)column\b|\\documentclass\[[^\]]*(?:one|two)column/,
  heads: /\\(?:pagestyle|pagenumbering|fancy(?:hf|head|foot)|[lcr](?:head|foot))\b/,
  margins: /\\geometry\b|\{geometry\}/,
  titles: /\\title(?:format|spacing)\b|\{titlesec\}/,
  spacing: /\\(?:linespread|setstretch|(?:single|onehalf|double)spacing)\b|\{setspace\}/,
  captions: /\\captionsetup\b|\{caption\}/
}

/** 整篇的版式改了哪几样。 */
export function partsOf(c: Change): (keyof typeof PARTS)[] {
  // 命令定义里面的不算，只看单独成行、管整篇的
  const lines = touched(c).filter((l) => PAGE.test(l)).map((l) => l.replace(/(?<!\\)%.*$/, '')).join('\n')
  return (Object.keys(PARTS) as (keyof typeof PARTS)[]).filter((k) => PARTS[k].test(lines))
}

/** 看排好的样子才看得懂的修改。 */
export const pictured = (c: Change) => c.file !== PLAIN && !defines(c) && (GRAPHIC.test(sourceOf(c)) || called(c))

/** 旧稿的版面装不下这些改动，要看重新排好的：改了全文的版式，或者大半是整张的表格。 */
export function relaid(changes: Change[]): boolean {
  const on = changes.filter((c) => c.chosen >= 0 && c.file !== PLAIN)
  if (on.some((c) => defines(c) || /\.(?:sty|cls)$/i.test(c.file) || touched(c).some((l) => PAGE.test(l) || /\\begin\{multicols\*?\}/.test(l)))) return true
  const tables = on.filter((c) => tablesIn(c.original).length).length
  return tables > 2 && tables * 2 >= changes.length
}
