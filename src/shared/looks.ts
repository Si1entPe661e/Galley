import type { Change } from './types'

export const PLAIN = 'document.txt'

/** 常见的带两个以上参数的命令，不算自定义的排版命令。 */
const INLINE = /^(?:begin|end|multicolumn|multirow|makecell|parbox|rule|textcolor|colorbox|fcolorbox|href|SI|SIrange|qty|qtyrange|texorpdfstring|frac|dfrac|tfrac|binom|setcounter|addtocounter|setlength|raisebox|hyperref|foreignlanguage|newcommand|renewcommand)$/
const GRAPHIC = /\\begin\{(?!itemize|enumerate|description|quote|quotation|abstract|center)|\\\[|\$\$|\\(?:includegraphics|input|include)\b|(?:^|[^\\])&|\\(?:top|mid|bottom|h)(?:rule|line)\b/
const CALL = /\\([a-zA-Z]+)\*?\s*(?:\[[^\]]*\]\s*)*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}\s*\{/g

const sourceOf = (c: Change) => [c.original, ...c.candidates].join('\n').replace(/(^|[^\\])%[^\n]*/g, '$1')

/** 用到了带两个以上参数的自定义排版命令。 */
export const called = (c: Change) => c.file !== PLAIN && [...sourceOf(c).replace(/(?<!\\)\$(?:\\.|[^$\\])*\$/g, '').matchAll(CALL)].some((m) => !INLINE.test(m[1]))

/** 开头是命令的定义或设置。 */
export const DEFINES = /^\s*(?:%[^\n]*\n\s*)*\\(?:(?:re|provide)?newcommand|(?:New|Renew|Provide|Declare)[A-Z]\w*|(?:re)?newenvironment|def|let|definecolor|ExplSyntaxOn|usepackage|set(?:length|counter|\w*font)|[a-zA-Z@]*_[a-zA-Z_]*:[a-zA-Z]*)(?![a-zA-Z])/

/** 改的是命令的定义，页面上没有对应的位置。 */
export const defines = (c: Change) => c.file !== PLAIN && DEFINES.test(c.original)

/** 看排好的样子才看得懂的修改。 */
export const pictured = (c: Change) => c.file !== PLAIN && !defines(c) && (GRAPHIC.test(sourceOf(c)) || called(c))
