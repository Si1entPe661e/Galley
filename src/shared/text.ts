export interface Token {
  t: string
  s: number
  e: number
}

const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{N}\p{M}])+/gu

export function normalize(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
}

const ACCENTS: Record<string, string> = { '`': '\u0300', '´': '\u0301', 'ˆ': '\u0302', '˜': '\u0303', '¯': '\u0304', '˘': '\u0306', '˙': '\u0307', '¨': '\u0308', '˚': '\u030a', '˝': '\u030b', 'ˇ': '\u030c', '¸': '\u0327', '˛': '\u0328' }

/** TeX 的 PDF 里重音常是单独一个字，排在字母前面；合成一个字：N¨uesch → Nüesch。 */
export function joinAccents(s: string): string {
  return s.replace(/([`´ˆ˜¯˘˙¨˚˝ˇ¸˛])(\p{L})/gu, (_, a: string, c: string) => ((c === 'ı' ? 'i' : c === 'ȷ' ? 'j' : c) + ACCENTS[a]).normalize('NFC'))
}

export function words(text: string): Token[] {
  const out: Token[] = []
  for (const m of text.matchAll(WORD)) out.push({ t: normalize(m[0]), s: m.index, e: m.index + m[0].length })
  return out
}

const blank = (s: string) => s.replace(/[^\n]/g, ' ')
const MATH_ENV = 'equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat|tikzpicture'

const ARG = String.raw`\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}`
const OPT = String.raw`(?:\s*\[[^\]]*\])*`
export const LENGTH = String.raw`[-+]?(?:\d*\.?\d+\s*(?:pt|pc|in|cm|mm|em|ex|bp|sp|mu|fil+)(?![a-z])|[\d.]*\s*\\[a-zA-Z]*(?:width|height|skip|sep|size|space|indent)(?![a-zA-Z]))`
/** 直接写在间距命令后面的长度，可带伸缩量。 */
export const GLUE = String.raw`${LENGTH}(?:\s*(?:plus|minus)\s*${LENGTH})*`
/** 只管排版的命令，参数也不印出来。 */
const UNSEEN = new RegExp(
  [
    String.raw`\\(?:[vh]skip|kern)\s*${GLUE}`,
    String.raw`\\begin\s*\{(?:minipage|adjustbox|spacing)\*?\}${OPT}${ARG}`,
    String.raw`\\(?:fontsize|addtolength|setlength|setcounter|addtocounter)\*?(?:${ARG}){2}`,
    String.raw`\\(?:captionof|captionsetup|caption@?type|linespread|setstretch|zihao|SetTbl[a-zA-Z]*|Set[A-Z][a-zA-Z]*|tblrset|vskip|(?:add)?[vh]space|stepcounter|refstepcounter|label|pagestyle|thispagestyle|usefont|selectlanguage)\*?${OPT}${ARG}`
  ].join('|'),
  'g'
)
/** 去掉只管排版的命令，字的位置不变；fill 是留在那里的。 */
export const unset = (tex: string, fill = blank) => tex.replace(UNSEEN, fill)

/** 一条脚注，印在页脚，不在这段话里。 */
export const FOOTNOTE = /\\footnote(?:text)?\s*(?:\[[^\]]*\]\s*)?\{(?:[^{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*\}/g
/** 一处公式，行内的和单独成行的。 */
export const MATH = /(?<!\\)\$\$[^]*?\$\$|(?<!\\)\$(?:\\.|[^$\\])*\$|\\\((?:[^\\]|\\[^)])*\\\)|\\\[(?:[^\\]|\\[^\]])*\\\]|\\begin\{((?:equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat)\*?)\}[^]*?\\end\{\1\}/g
/** 网址，里面的符号照原样印。 */
export const ADDRESS = /\\(?:url|nolinkurl|path|href)\*?\s*\{[^{}]*\}/g
/** 逐字印出的行内命令。 */
export const INLINE = /(\\(?:url|nolinkurl|path|href)\*?\s*\{[^{}]*\}|\\(?:verb\*?|lstinline(?:\[[^\]]*\])?|mintinline(?:\[[^\]]*\])?\{[^{}]*\})(?:(?<delimiter>[^\w\s*{])[^\n]*?\k<delimiter>|\{(?:[^{}\n]|\{[^{}\n]*\})*\}))/y
const COMMENT = new RegExp(INLINE.source + String.raw`|(?<!\\)((?:\\\\)*)%[^\n]*(\n[ \t]*(?:\n\s*)?)?`, 'g')
/** 去掉注释：连同行末的换行；后面空着一行的，仍旧另起一段。 */
export const uncommented = (s: string) => s.replace(COMMENT, (_, kept: string | undefined, __, before = '', after = '') => kept ?? before + (/\n[^]*\n/.test(after) ? '\n\n' : ''))
/** 照原样印的环境，如代码：里面的 % 也印出来。 */
const LITERAL = /\\begin\{((?:[a-zA-Z]*[vV]erbatim|lstlisting|minted|alltt)\*?)\}/g
export const VERBATIM = new RegExp(LITERAL.source + String.raw`[^]*?\\end\{\1\}`, 'y')
const literal = (head: string) => {
  const last = [...head.matchAll(LITERAL)].at(-1)
  return !!last && !head.includes(`\\end{${last[1]}}`, last.index)
}
/** 第 at 个字符所在的那一行，到它为止。 */
export const lineTo = (source: string, at: number) => source.slice(source.lastIndexOf('\n', at - 1) + 1, at)
/** 把 [at, end) 换成 more，写到这里的最后一行从第几个字符起是注释，没有时为 -1。 */
export function remarkIn(source: string, at: number, more = '', end = at): number {
  const line = (lineTo(source, at) + more).split('\n').at(-1)!
  if (!line.includes('%')) return -1
  // 行内代码的结束符可能在后面；后面的 % 不算。
  const next = source.indexOf('\n', end)
  const whole = line + source.slice(end, next < 0 ? undefined : next)
  for (const m of whole.matchAll(COMMENT)) if (!m[1] && m.index + m[3].length < line.length) return literal(source.slice(0, at) + more) ? -1 : m.index + m[3].length
  return -1
}
/** 图的替代文字，不印出来。 */
export const ALT = /\\Description\s*(?:\[[^\]]*\]\s*)?\{(?:[^{}]|\{[^{}]*\})*\}/g
/** 设置长度、计数，后面两个参数都不印。 */
export const SETTING = /\\(?:set|addto)(?:length|counter)\*?\s*(?:\{[^{}]*\}|\\[a-zA-Z]+)\s*\{[^{}]*\}/g
/** 整段就是一条脚注。 */
export const footed = (tex: string) => /^\\footnote/.test(tex.trimStart()) && !tex.replace(FOOTNOTE, '').trim()

/** 去掉 TeX 标记，只留正文；输出与输入等长，偏移量可以直接对应。 */
export function plainTex(tex: string): string {
  let s = tex
  s = s.replace(/(\\(?:url|nolinkurl|path|href)\*?\s*\{[^{}]*\})|(^|[^\\])(%[^\n]*)/g, (_, kept: string | undefined, a: string, b: string) => kept ?? a + blank(b))
  s = s.replace(new RegExp(`\\\\begin\\{(${MATH_ENV})\\*?\\}[\\s\\S]*?\\\\end\\{\\1\\*?\\}`, 'g'), blank)
  s = s.replace(SETTING, blank)
  s = unset(s)
  const math = (m: string) => m.replace(/\\[a-zA-Z]+/g, blank).replace(/[^0-9\n]/g, ' ')
  s = s.replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]/g, blank)
  s = s.replace(/(?<!\\)\$(?:\\.|[^$\\])*\$|\\\([\s\S]*?\\\)/g, math)
  s = s.replace(
    /\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|input|include|includegraphics|bibliography|bibliographystyle|usepackage|documentclass|vspace|hspace|setlength|url|begin|end)\*?(?:\s*\[[^\]]*\])*\s*\{[^{}]*\}/g,
    blank
  )
  if (!footed(s)) s = s.replace(FOOTNOTE, blank)
  s = s.replace(ALT, blank)
  s = s.replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, blank)
  s = s.replace(/\\[^a-zA-Z]/g, '  ')
  return s.replace(/[{}~&#^_]/g, ' ')
}

export interface Match {
  start: number
  end: number
  ratio: number
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
export const weight = (t: string) => (CJK.test(t) ? 1.2 : t.length <= 3 ? 1 : 2)

/** 在 hay 中寻找与 needle 最相近的一段（局部比对），返回词下标区间 [start, end)。 */
export function align(needle: string[], hay: string[], from = 0, to = hay.length): Match | null {
  const n = to - from
  if (!needle.length || n <= 0) return null
  const HAY_GAP = 0.35
  const NEEDLE_GAP = 0.6
  const MISS = 1
  let H = new Float32Array(n + 1)
  let S = new Int32Array(n + 1)
  let G = new Float32Array(n + 1)
  let H2 = new Float32Array(n + 1)
  let S2 = new Int32Array(n + 1)
  let G2 = new Float32Array(n + 1)
  let best = 0
  let bestStart = 0
  let bestEnd = 0
  let bestGain = 0
  let total = 0
  for (const word of needle) {
    const w = weight(word)
    total += w
    H2[0] = 0
    for (let j = 1; j <= n; j++) {
      const same = hay[from + j - 1] === word
      const diag = H[j - 1] + (same ? w : -MISS)
      const up = H[j] - NEEDLE_GAP
      const left = H2[j - 1] - HAY_GAP
      let h = diag
      let st = H[j - 1] > 0 ? S[j - 1] : j - 1
      let g = (H[j - 1] > 0 ? G[j - 1] : 0) + (same ? w : 0)
      if (up > h) {
        h = up
        st = S[j]
        g = G[j]
      }
      if (left > h) {
        h = left
        st = S2[j - 1]
        g = G2[j - 1]
      }
      if (h <= 0) {
        H2[j] = 0
        G2[j] = 0
        S2[j] = j
        continue
      }
      H2[j] = h
      S2[j] = st
      G2[j] = g
      if (h > best) {
        best = h
        bestStart = st
        bestEnd = j
        bestGain = g
      }
    }
    ;[H, H2] = [H2, H]
    ;[S, S2] = [S2, S]
    ;[G, G2] = [G2, G]
  }
  if (!best) return null
  return { start: from + bestStart, end: from + bestEnd, ratio: bestGain / total }
}

/** 每一处像它的，互不重叠。 */
export function everywhere(needle: string[], hay: string[], least: number, from = 0, to = hay.length): Match[] {
  const hit = align(needle, hay, from, to)
  return hit && hit.ratio >= least ? [...everywhere(needle, hay, least, from, hit.start), hit, ...everywhere(needle, hay, least, hit.end, to)] : []
}

/** 每个只出现一次的词串（连着 run 个词）从第几个词起；出现过几次的为 -1。 */
export function once(words: string[], run = 6): Map<string, number> {
  const m = new Map<string, number>()
  for (let i = 0; i + run <= words.length; i++) {
    const k = words.slice(i, i + run).join(' ')
    m.set(k, m.has(k) ? -1 : i)
  }
  return m
}

/** 一份文字与其中只出现一次的词串。 */
export interface Marked {
  words: string[]
  once: Map<string, number>
}

/** a 里从第 i 个词起的 needle 在 b 的哪里。一样的有好几处时，取旁边的文字也对得上的那处；找不到时为 null。 */
export function counterpart(needle: string[], i: number, a: Marked, b: Marked): Match | null {
  /** 前面（后面）最近的几处、两份都只出现一次的词串，说它在哪里。 */
  const say = (step: 1 | -1) => {
    const out: number[] = []
    for (let j = i; j >= 0 && j < a.words.length && Math.abs(j - i) < 400 && out.length < 12; j += step) {
      const run = a.words.slice(j, j + 6).join(' ')
      const at = a.once.get(run) === j ? (b.once.get(run) ?? -1) : -1
      if (at >= 0) out.push(at + i - j)
    }
    return out
  }
  // 带着编号的一串，加了一张表以后说的是另一张；多数说在哪里才算
  const all = [...say(-1), ...say(1)]
  const votes = (x: number) => all.filter((y) => Math.abs(y - x) < 60).length
  const near = [...new Set(all)].sort((p, q) => votes(q) - votes(p))
  const at = near.find((x) => needle.every((w, n) => b.words[x + n] === w))
  if (at !== undefined) return { start: at, end: at + needle.length, ratio: 1 }
  // 这里改过几个字，就在附近找；长的一段里可能隔着注释，没有找全就看远一点
  const long = needle.length > 20
  let best: Match | null = null
  for (const room of long ? [8, 25, 60, 160] : [8, 25, 60]) {
    for (const x of near) {
      const hit = align(needle, b.words, Math.max(0, x - room), Math.min(b.words.length, x + needle.length + room))
      if (hit && hit.ratio >= 0.7 && hit.ratio > (best?.ratio ?? 0) + 0.005) best = hit
    }
    if (best && (!long || best.ratio > 0.995)) break
  }
  return best
}

export type DiffPart = { kind: 'same' | 'add' | 'del'; text: string }

/** 小数、版本号、带分隔的数是一个词：0.115、GPT-3.5、10,000。 */
const PIECE =
  /(?<!\\)\$(?:\\.|[^$\\])*\$|\\\((?:[^\\]|\\[^)])*\\\)|\\[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}|\\(?:url|nolinkurl|path)\*?\s*\{[^{}]*\}|\\[a-zA-Z]+\*?|\\[^]|\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{N}\p{M}’'-]|(?<=\p{N})(?:[.,:/]|\{,\})(?=\p{N}))+|[\s\S]/gu

export function pieces(s: string): string[] {
  return s.match(PIECE) ?? []
}

/** 公式里的空格不印，隔开命令和字母的、\text 里面的除外。 */
const SPACES = /\\(?:text[a-z]*|[mhf]box)\s*\{[^{}]*\}|(\\[a-zA-Z]+)\s+(?=[a-zA-Z])|\\\s|\s+/g
/** 印出来一样的，写法也变成一样。 */
const printed = (p: string) => (!p.trim() ? ' ' : /^(?:\$|\\\()[^]/.test(p) ? p.replace(SPACES, (s, name?: string) => (name ? `${name} ` : s.trim() && s)) : p)

/** 词级差异，空白差异视为相同。rows 是表格一类一行一行写的，去掉的、加上的尽量是整行。 */
export function diff(a: string, b: string, rows = false): DiffPart[] {
  const x = pieces(a)
  const y = pieces(b)
  const [p, q] = [x.map(printed), y.map(printed)]
  const first = (l: string[]) => l.map((_, i) => !i || l[i - 1].includes('\n'))
  const pair = rows ? byRow(p, q, first(x), first(y)) : null
  const n = x.length
  const m = y.length
  const w = m + 1
  const L = new Uint16Array(pair ? 0 : (n + 1) * w)
  if (!pair)
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        L[i * w + j] = p[i] === q[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1])
  const raw: DiffPart[] = []
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (pair ? pair[i] === j : i < n && j < m && p[i] === q[j]) {
      raw.push({ kind: 'same', text: y[j] })
      i++
      j++
    } else if (j >= m || (i < n && (pair ? pair[i] < 0 : L[(i + 1) * w + j] >= L[i * w + j + 1]))) raw.push({ kind: 'del', text: x[i++] })
    else raw.push({ kind: 'add', text: y[j++] })
  }
  return tidy(raw)
}

/** 两处改动之间只隔着空白或标点时合并成一处，避免碎片化。 */
function tidy(parts: DiffPart[]): DiffPart[] {
  const groups: { same: boolean; items: DiffPart[] }[] = []
  for (const p of parts) {
    const same = p.kind === 'same'
    const last = groups.at(-1)
    if (last && last.same === same) last.items.push(p)
    else groups.push({ same, items: [p] })
  }
  const out: DiffPart[] = []
  let del = ''
  let add = ''
  const flush = () => {
    if (del) out.push({ kind: 'del', text: del })
    if (add) out.push({ kind: 'add', text: add })
    del = add = ''
  }
  groups.forEach((g, k) => {
    const text = g.items.map((p) => p.text).join('')
    if (g.same) {
      const weak = k > 0 && k < groups.length - 1 && !/[\p{L}\p{N}\\$]/u.test(text)
      if (weak) {
        del += text
        add += text
      } else {
        flush()
        out.push({ kind: 'same', text })
      }
    } else
      for (const p of g.items) {
        if (p.kind === 'del') del += p.text
        else add += p.text
      }
  })
  flush()
  return out
}

const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
/** 一段相同文字有多少分量：一个汉字算 1，一个词算 2，三个字母以内的词算 1。 */
const heft = (s: string) => (s.match(HAN)?.length ?? 0) + (s.replace(HAN, ' ').match(/[\p{L}\p{N}]+|\$/gu) ?? []).reduce((n, w) => n + (w.length > 3 ? 2 : 1), 0)

/** 公式、引用、别的命令和数，不是连着读的词。 */
const QUIET = /\\[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}|\\[a-zA-Z]+\*?|(?<![\p{L}\p{N}])\p{N}(?:[\p{L}\p{N}]|(?:[.,:/]|\{,\})(?=\p{N}))*/gu
const prose = (s: string) => heft(s.replace(MATH, ' ').replace(QUIET, ' '))

/** 供连读的差异：两处改动之间零星相同的字并入改动，只改了公式和数的不并；改动过大时视为整段换掉。 */
export function settle(parts: DiffPart[]): DiffPart[] {
  const text = (kind: DiffPart['kind']) => parts.filter((p) => p.kind !== kind).map((p) => p.text).join('')
  const [before, after] = [text('add'), text('del')]
  const out: DiffPart[] = []
  let [del, add, kept] = ['', '', 0]
  const flush = () => {
    if (del) out.push({ kind: 'del', text: del })
    if (add) out.push({ kind: 'add', text: add })
    del = add = ''
  }
  parts.forEach((p, i) => {
    if (p.kind === 'del') del += p.text
    else if (p.kind === 'add') add += p.text
    else if (i > 0 && i < parts.length - 1 && del && add && heft(p.text) < 4 && prose(del + add)) {
      del += p.text
      add += p.text
    } else {
      flush()
      out.push(p)
      kept += prose(p.text)
    }
  })
  flush()
  if (before.trim() && after.trim() && kept < 0.5 * Math.min(prose(before), prose(after))) return [{ kind: 'del', text: before + ' ' }, { kind: 'add', text: after }]
  return out
}

export interface Edit {
  file: string
  offset: number
  original: string
  text: string
}

export function applyEdits(source: string, edits: Edit[]): string {
  let s = source
  for (const e of [...edits].sort((a, b) => b.offset - a.offset))
    s = s.slice(0, e.offset) + e.text + s.slice(e.offset + e.original.length)
  return s
}

/** 定位模型返回的原文：先精确匹配，再忽略空白差异；重复出现时不算注释里的，再取离 near 最近的一处。 */
export function locate(source: string, original: string, near?: number): { offset: number; text: string } | null {
  if (!original.trim()) return null
  const pick = (all: { offset: number; text: string }[]) => {
    if (near !== undefined) all.sort((a, b) => Math.abs(a.offset - near) - Math.abs(b.offset - near))
    const live = (h: { offset: number }) => remarkIn(source, h.offset) < 0
    const i = all.findIndex(live)
    const alone = i < 0 ? all.length === 1 : !all.slice(i + 1).some(live)
    return near !== undefined || alone ? (all[Math.max(0, i)] ?? null) : null
  }
  const exact: { offset: number; text: string }[] = []
  for (let i = source.indexOf(original); i >= 0; i = source.indexOf(original, i + 1)) exact.push({ offset: i, text: original })
  if (exact.length) return pick(exact)
  const pattern = original
    .trim()
    .split(/\s+/)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+')
  return pick([...source.matchAll(new RegExp(pattern, 'g'))].map((m) => ({ offset: m.index, text: m[0] })))
}

/** 去掉开头的 t 也不会是一个词的命令。ext 开头的有不少是词：extend、external、extra、extreme。 */
const TABBED = /^(ext(?!en(d(?!ash)|[stu])|er|in[cg]|ort|ra(?!ngle)|rem|ri[cn]|ru)[a-z]*|abular[a-z]*|abcolsep|ableofcontents|anh|au|frac|binom|heta|herefore|hanks|hispagestyle|ilde|imes|iny|itle|oprule|riangle[a-z]*|ikz[a-z]*)$/

/** 模型在 JSON 里漏写一层反斜杠时，\textbf 会变成 Tab + extbf，这里还原。源文件自己用 Tab 缩进或分列时，原来的 Tab 不动。 */
export function restoreEscapes(s: string, original = ''): string {
  const columns = /\S[^\S\n]*\t[a-zA-Z]/.test(original)
  return s
    .replace(/\t([a-zA-Z]+)/g, (tab, word, at) => {
      const before = s.slice(s.lastIndexOf('\n', at) + 1, at)
      // 一行开头的是缩进；整段开头的，原文开头也有才是
      const own = before.trim() ? columns : at > before.length || /^\s*\t/.test(original)
      // 原文里就有的 Tab 和词，是照抄的
      if (own && new RegExp(`\\t${word}(?![a-zA-Z])`).test(original)) return tab
      return own && !TABBED.test(word) && !original.includes(`\\t${word}`) ? tab : `\\t${word}`
    })
    .replace(/[\b](?=[a-zA-Z])/g, '\\b')
    .replace(/\f(?=[a-zA-Z])/g, '\\f')
    .replace(/\r(?=[a-zA-Z])/g, '\\r')
}

/** a 中每个词对应 b 的第几个，没有则为 -1。 */
export function lcs(a: string[], b: string[]): number[] {
  const w = b.length + 1
  const L = new Uint16Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1])
  const out = a.map(() => -1)
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) out[i++] = j++
    else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++
    else j++
  }
  return out
}

/** 同 lcs，只是新加的字尽量连成一片：两处新字之间夹着的几个字，在后面那处的末尾也有一样的，就对到那里去。 */
export function matched(a: string[], b: string[]): number[] {
  const out = lcs(a, b)
  for (let i = 0; i < out.length; ) {
    if (out[i] < 0) {
      i++
      continue
    }
    let e = i
    while (e + 1 < out.length && out[e + 1] === out[e] + 1) e++
    const last = out.slice(0, i).findLast((j) => j >= 0) ?? -1
    const next = out.slice(e + 1).find((j) => j >= 0) ?? -1
    const n = e - i + 1
    if (out[i] > last + 1 && next - n > out[e] && b.slice(next - n, next).every((w, k) => w === b[out[i] + k])) for (let k = 0; k < n; k++) out[i + k] = next - n + k
    i = e + 1
  }
  return out
}

/** 同 lcs，用在表格一类一行一行的地方：对上的字差不多一样多时，从行首断到行末，删掉的、加上的是整行。firstA、firstB 是各个词是不是一行的头一个。 */
export function byRow(a: string[], b: string[], firstA: boolean[], firstB: boolean[]): number[] {
  const w = b.length + 1
  /** 走到这里该怎么走：4 是能接着上一对往下对；余下的 0 是从这里起头对，1、2 是跳过左边、右边的一个。 */
  const way = new Uint8Array((a.length + 1) * w)
  // 各从这里往后最多得多少分：on 是正接着上一对，off 是断开着。对上一个得 10 分，断在行中间扣 3 分，两边都是末尾的多 1 分
  let [on, off, on1, off1] = Array.from({ length: 4 }, () => new Int32Array(w))
  for (let i = a.length; i >= 0; i--) {
    ;[on, off, on1, off1] = [on1, off1, on, off]
    for (let j = b.length; j >= 0; j--) {
      const cut = firstA[i] === false || firstB[j] === false ? 3 : 0
      const hit = i < a.length && a[i] === b[j] ? 10 + on1[j + 1] + (i + 1 === a.length && j + 2 === w ? 1 : 0) : -Infinity
      const [down, right] = [i < a.length ? off1[j] : 0, j < b.length ? off[j + 1] : 0]
      off[j] = Math.max(hit - cut, down, right)
      on[j] = Math.max(hit, off[j] - cut)
      way[i * w + j] = (hit >= off[j] - cut ? 4 : 0) + (hit - cut === off[j] ? 0 : down === off[j] ? 1 : 2)
    }
  }
  const out = a.map(() => -1)
  for (let i = 0, j = 0, run = false; i < a.length && j < b.length; ) {
    const at = way[i * w + j]
    if ((run && at & 4) || !(at & 3)) (out[i++] = j++), (run = true)
    else (at & 3) === 1 ? i++ : j++, (run = false)
  }
  return out
}

/** 带连字符的词断在行末，就成了一个词；翻页时断开的一个词成了两个，断在哪里两边可能不同。两边各有哪几个其实没有变。 */
export function rejoined(a: string[], b: string[], pair: number[]): [Set<number>, Set<number>] {
  const back = new Array<number>(b.length).fill(-1)
  pair.forEach((j, i) => j >= 0 && (back[j] = i))
  const out: [Set<number>, Set<number>] = [new Set(), new Set()]
  const find = (p: string[], q: string[], to: number[], from: number[], [one, two]: Set<number>[]) => {
    let j = 0
    p.forEach((w, i) => {
      if (to[i] >= 0) return void (j = to[i] + 1)
      for (let k = j; k + 1 < q.length && from[k] < 0 && from[k + 1] < 0; k++) {
        const whole = q[k] + q[k + 1]
        const split = to[i + 1] < 0 && whole === w + p[i + 1]
        if (whole !== w && !split) continue
        one.add(i)
        if (split) one.add(i + 1)
        two.add(k).add(k + 1)
        return void (j = k + 2)
      }
    })
  }
  find(a, b, pair, back, out)
  find(b, a, back, pair, [out[1], out[0]])
  return out
}
