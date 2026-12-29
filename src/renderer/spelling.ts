// 正文里的命令印出来是什么。
import { ALT, MATH, SETTING, pieces } from '../shared/text'

const HIDDEN = /^(?:text(?:normal|up|md|rm)?|[mhf]box|(?:foot)?notesize|scriptsize|tiny|small|normalsize|[lL]arge|LARGE|huge|Huge|(?:no)?indent|centering|raggedright|par|left|right|protect|xspace|caption|captionof|title|author|date|footnotetext|thanks|newline|linebreak|pagebreak|clearpage|newpage|(?:big|med|small)skip|leavevmode|[hv]fill|rm|rmfamily|normalfont|mdseries|upshape|selectfont|allowbreak|nobreak|relax|unskip|ignorespaces|maketitle|and)$/

/** 自己不印出字来的命令。 */
export const silent = (p: string) => /^\\[,;:!/@-]$/.test(p) || (p[0] === '\\' && HIDDEN.test(p.slice(1).replace(/\*$/, '')))

/** 交叉引用与引文；花括号里的是名字。 */
export const REFERENCE = /\\(?!href|hyperref|refstepcounter)[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^{}]*)\}/g

/** 比较印文。编号还没读到时，两个省略号不算相同。 */
export function printOf(text: string, labels?: ReadonlyMap<string, string>, other?: string): string {
  let there: string | undefined
  return pieces(text).map((p, i, all) => {
    if (p === '~' || (other === undefined && !p.trim() && !/\n\s*\n/.test(p))) return ' '
    if (p.startsWith('\\(') && p.endsWith('\\)')) return '$' + p.slice(2, -2) + '$'
    // 命令展开成正文后，隔开字母的空括号不印。
    if (p === '{' && all[i + 1] === '}' && !all[i - 1]?.startsWith('\\')) return ''
    if (p === '}' && all[i - 1] === '{' && !all[i - 2]?.startsWith('\\')) return ''
    const label = p.startsWith('\\') && p.endsWith('}') && labels?.get(p)
    if (!label || label === '…' || label.includes('?')) return p
    // 只把另一边也印了的字写出来，新增的引用仍作一个整体，各版自己编号。
    if (other !== undefined && (other.includes(p) || !(there ??= printOf(other, labels)).includes(label))) return p
    return label
  }).join('')
}

/** 连着前后的字一起比，如 Figure~\ref 和 \Cref。 */
export function printedPair(a: string, b: string, labels: ReadonlyMap<string, string>): [string, string] {
  return [printOf(a, labels, b), printOf(b, labels, a)]
}

/** 命令 → 括号里的字的样子。 */
export const LOOKS: Record<string, string> = {
  textbf: 'tb', textit: 'ti', emph: 'ti', textsl: 'ti', textsc: 'tc', texttt: 'tt', textsf: 'ts', underline: 'tu', uline: 'tu', footnote: 'tn', url: 'tt', nolinkurl: 'tt', path: 'tt', textsuperscript: 'tp', textsubscript: 'tq',
  part: 'th', chapter: 'th', section: 'th', subsection: 'th', subsubsection: 'th', paragraph: 'th', subparagraph: 'th'
}
/** 从这里起，到所在的括号为止。 */
export const SWITCHES: Record<string, string> = { bf: 'tb', bfseries: 'tb', it: 'ti', itshape: 'ti', em: 'ti', sl: 'ti', slshape: 'ti', sc: 'tc', scshape: 'tc', tt: 'tt', ttfamily: 'tt', sf: 'ts', sffamily: 'ts' }

export const SPECIAL: Record<string, string> = {
  '``': '“', "''": '”', '`': '‘', "'": '’', '---': '—', '--': '–', '\\%': '%', '\\&': '&', '\\$': '$', '\\#': '#', '\\_': '_', '\\{': '{', '\\}': '}', '\\ ': ' ', '\\\n': ' ', '\\\\': ' ',
  '\\ldots': '…', '\\dots': '…', '\\textemdash': '—', '\\textendash': '–', '\\S': '§', '\\P': '¶', '\\quad': ' ', '\\qquad': ' ',
  '\\ss': 'ß', '\\o': 'ø', '\\O': 'Ø', '\\ae': 'æ', '\\AE': 'Æ', '\\oe': 'œ', '\\OE': 'Œ', '\\aa': 'å', '\\AA': 'Å', '\\l': 'ł', '\\L': 'Ł', '\\i': 'ı',
  '\\TeX': 'TeX', '\\LaTeX': 'LaTeX', '\\copyright': '©', '\\textregistered': '®', '\\texttrademark': '™', '\\textdegree': '°', '\\textasciitilde': '~', '\\textbackslash': '\\', '\\textbar': '|', '\\textless': '<', '\\textgreater': '>',
  '\\textquotedblleft': '“', '\\textquotedblright': '”', '\\textquoteleft': '‘', '\\textquoteright': '’', '\\lq': '‘', '\\rq': '’', '\\textquotesingle': "'", '\\textasciigrave': '`', '\\textquotedbl': '"', '\\textellipsis': '…', '\\textbullet': '•', '\\textperiodcentered': '·',
  '\\textunderscore': '_', '\\slash': '/', '\\nobreakspace': ' ', '\\dag': '†', '\\ddag': '‡', '\\pounds': '£', '\\euro': '€', '\\texteuro': '€',
  '\\textmu': 'µ', '\\textohm': 'Ω', '\\texttimes': '×', '\\textpm': '±', '\\textminus': '−', '\\textdollar': '$', '\\textpercent': '%', '\\textasciicircum': '^', '\\textbraceleft': '{', '\\textbraceright': '}', '\\textsection': '§', '\\textparagraph': '¶', '\\textdagger': '†', '\\textdaggerdbl': '‡',
  '\\textrightarrow': '→', '\\textleftarrow': '←', '\\textuparrow': '↑', '\\textdownarrow': '↓', '\\checkmark': '✓'
}

const ACCENTS: Record<string, string> = { "'": '\u0301', '`': '\u0300', '"': '\u0308', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030c', H: '\u030b', c: '\u0327', k: '\u0328', r: '\u030a', b: '\u0331', d: '\u0323' }
/** 带音标的字母。 */
export const SIGN = /\\(['`"^~=.])\s*(?:\{\s*\\?([a-zA-Z])\s*\}|\\?([a-zA-Z])(?:(?<=\\[a-zA-Z])\s+)?)/g
export const LETTER = /\\([uvHckrbd])(?:\s*\{\s*\\?([a-zA-Z])\s*\}| +([a-zA-Z]))/g

/** 只改 form 以外的字。 */
export function beyond(s: string, fn: (s: string) => string, form = MATH): string {
  let out = ''
  let at = 0
  for (const m of s.matchAll(form)) {
    out += fn(s.slice(at, m.index)) + m[0]
    at = m.index + m[0].length
  }
  return out + fn(s.slice(at))
}
/** 公式、引用和网址，照原样留着。 */
const KEPT = new RegExp(`${MATH.source}|\\\\(?!href|hyperref)[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\\*?(?:\\[[^\\]]*\\])*\\{[^{}]*\\}|\\\\(?:url|nolinkurl|path)\\*?\\s*\\{[^{}]*\\}`, 'g')

/** 打勾、打叉和带圈的数字；别的花样不印。 */
const ding = (n: number) => (n === 51 || n === 52 ? '✓' : n > 52 && n < 57 ? '✗' : n > 171 && n < 182 ? String.fromCodePoint(0x2460 + n - 172) : n > 181 && n < 192 ? String.fromCodePoint(0x2776 + n - 182) : '')

const accent = (_: string, a: string, x?: string, y?: string) => ((x ?? y ?? '') + ACCENTS[a]).normalize('NFC')

/** 印不出来的去掉，拼写的换成印出来的字；公式不动。 */
export const tidied = (text: string) =>
  beyond(text, (s) =>
    s
      .replace(/\\(?:begin|end)\s*\{(?:itemize|enumerate|description|quote|quotation|abstract|center|flushleft|flushright)\*?\}(?:\[[^\]]*\])?[ \t]*\n?/g, '')
      .replace(/\\(?:label|index|[hv]space\*?|(?:text|page|row|cell|column)?color)\s*(?:\[[^\]]*\])?\{[^{}]*\}/g, '')
      .replace(SETTING, '')
      .replace(/\\(?:href|hypertarget|hyperlink)\s*\{[^{}]*\}/g, '')
      .replace(/\\hyperref\s*\[[^\]]*\]/g, '')
      .replace(/\\footnotemark(?:\[[^\]]*\])?/g, '')
      // 目录和页眉里用的短标题
      .replace(/(\\(?:title|author|part|chapter|(?:sub)*(?:section|paragraph)|caption|footnote(?:text)?)\*?)\s*\[[^\]]*\](?=\s*\{)/g, '$1')
      .replace(ALT, '')
      .replace(/\\isotope\s*(?:\[([^\]]*)\])?(?:\[([^\]]*)\])?\s*\{([^{}]*)\}/g, (_, a = '', z = '', x) => `$^{${a}}_{${z}}\\mathrm{${x}}$`)
      // 自己写了是什么的，前面没有圆点
      .replace(/\\item\s*\[([^\]]*)\]/g, '\\item* {\\bf $1}')
      .replace(SIGN, accent)
      .replace(LETTER, accent)
      .replace(/\\ding\s*\{(\d+)\}/g, (_, n) => ding(Number(n)))
      .replace(/``?|''?|---?/g, (m) => SPECIAL[m])
      .replace(/\{,\}/g, ','),
    KEPT
  )
