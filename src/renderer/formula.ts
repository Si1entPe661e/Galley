import { cjk } from '../shared/tex'
import katex from 'katex'
import renderA11yString from 'katex/contrib/render-a11y-string'
import { FRAME, type Macros, closing, expand } from '../shared/macros'
import { ADDRESS, ALT, FOOTNOTE, MATH, uncommented } from '../shared/text'
import { LETTER, LOOKS, SIGN, SPECIAL, SWITCHES, beyond, silent } from './spelling'

/** 宏包里常用、KaTeX 没有的命令。 */
export const KATEX: Record<string, string> = {
  '\\ensuremath': '#1', '\\xspace': '', '\\bigskip': '', '\\mbox': '\\text{#1}', '\\textsc': '\\text{#1}',
  '\\mathds': '\\mathbb{#1}', '\\mathbbm': '\\mathbb{#1}', '\\mathbbmss': '\\mathbb{#1}', '\\mathpzc': '\\mathcal{#1}',
  '\\nicefrac': '{#1}/{#2}', '\\sfrac': '{#1}/{#2}', '\\num': '{#1}', '\\unit': '\\mathrm{#1}', '\\si': '\\mathrm{#1}', '\\SI': '{#1}\\,\\mathrm{#2}', '\\qty': '{#1}\\,\\mathrm{#2}',
  '\\textmu': '\\mu', '\\upmu': '\\mu', '\\upsigma': '\\sigma', '\\uprho': '\\rho', '\\Hat': '\\hat', '\\Bar': '\\bar', '\\Tilde': '\\tilde', '\\Vec': '\\vec'
}

let own: Macros = {}
let inText: Macros = {}
/** 连定义里有图标、整块排版的也在内。 */
let inFull: Macros = {}
/** 公式的开头、结尾自己起的短名字，如 \be\ba … \ea\ee。 */
let frames: Macros = {}
/** 公式里先换回来再排成一行的：引用、整个的矩阵。 */
let inner: Macros = {}
/** 用得上的那些：定义画不出来、KaTeX 自己又认得的，如另外定义过的 \dots，不在里面。用到时才算。 */
let fit: Macros | null = null
/** 换过几次，据此重写已经写好的字。 */
export let edition = 0

const REFERS = /\\(?!href|hyperref)[a-zA-Z]*(?:cite|ref)/
const count = (body: string, side: string) => body.split(new RegExp(`\\\\${side}(?![a-zA-Z])`)).length - 1
/** 换成这篇论文自己定义的命令。 */
export function use(every: Macros) {
  edition++
  fit = null
  const whole = Object.entries(every).map(([name, m]): [string, Macros[string]] => [name, m.end ? m : { ...m, body: expand(m.body, every, [name]) }])
  const pick = (ok: (body: string, name: string) => boolean) => Object.fromEntries(whole.filter(([name, m]) => ok(m.body, name)))
  const shown = pick((body) => body.search(FRAME) >= 0)
  frames = { ...shown, ...pick((body) => count(body, 'begin') !== count(body, 'end')) }
  // 看展开后的定义来挑，实际只展开一次，免得 \let 留下的旧命令又换成新定义。
  inner = Object.fromEntries(whole
    .filter(([name, { body }]) => /\\(?:begin|label)(?![a-zA-Z])/.test(body) || REFERS.test(body) || REFERS.test(`\\${name}`))
    .map(([name]) => [name, every[name]]))
  const all = (own = Object.fromEntries(Object.entries(every).filter(([name]) => !Object.hasOwn(shown, name))))
  // 标题、引用一类，正文里照平常的样子显示
  const known = (name: string) => name === 'item' || name in LOOKS || name in SWITCHES || `\\${name}` in SPECIAL || silent(`\\${name}`) || /cite|ref$/.test(name)
  // 定义里是图标、整块排版的，留着命令本身
  const block = (name: string) => /\\(?:includegraphics|begin)(?![a-zA-Z])/.test(expand(all[name].body, all, [name]))
  inFull = Object.fromEntries(Object.entries(every).filter(([name]) => !known(name)))
  inText = Object.fromEntries(Object.entries(all).filter(([name]) => !known(name) && !block(name)))
}

/** 正文里自定义的命令换成它们的定义；公式里的到画的时候才换，只换一次。full 时有图标的也换。 */
export const written = (tex: string, full = false) => beyond(expand(cjk(framed(tex)), full ? inFull : inText, [], true), formulas)

/** 照着印出来的字找的时候：公式里的、整块排版的也换。 */
export const asPrinted = (tex: string) => expand(tex, inFull)

/** 公式的开头、结尾，自己起的短名字换回原来的环境。 */
export const framed = (tex: string) => expand(tex, frames)

/** 公式里自己起了名字的引用和矩阵换回来。 */
export const opened = (tex: string) => expand(tex, inner)

/** 连公式里的也一起换。 */
export const unfolded = (tex: string) => expand(tex, own)

/** 正文里也用得到的公式命令，换成行内公式。 */
function formulas(s: string): string {
  const at = s.indexOf('\\ensuremath')
  if (at < 0) return s
  const from = at + 11 + /^\s*/.exec(s.slice(at + 11))![0].length
  const end = closing(s, from)
  return end < 0 ? s : `${s.slice(0, at)}\\(${s.slice(from + 1, end - 1)}\\)${formulas(s.slice(end))}`
}

/** 除了字体，不改变别的样子的命令。 */
const USUAL = new Set(['label', 'item', 'par', 'textnormal', 'textrm', 'mbox', 'caption', 'title', 'nobreak', 'allowbreak'])
const usual = (name: string) => USUAL.has(name) || Object.hasOwn(LOOKS, name) || Object.hasOwn(SWITCHES, name) || Object.hasOwn(SPECIAL, `\\${name}`)
const REFERENCE = /\\(?!href|hyperref)[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}/g

/** 只有普通的文字、常见的格式和通用的公式：在原处照着排，和 TeX 排的一样。别的都要看新排好的 PDF。 */
export function ordinary(tex: string): boolean {
  const mine = (s: string) => [...s.matchAll(/\\([a-zA-Z]+)/g)].some((m) => Object.hasOwn(own, m[1]))
  let fine = true
  const text = cjk(uncommented(tex)).replace(FOOTNOTE, '').replace(ALT, '').replace(ADDRESS, '').replace(REFERENCE, '').replace(MATH, (m) => {
    const body = /^\$([^$]+)\$$/.exec(m)?.[1] ?? /^\\\(([^]+)\\\)$/.exec(m)?.[1]
    fine &&= !!body && !mine(body) && plainly(body)
    return ''
  })
  if (!fine) return false
  const bare = text.replace(SIGN, '').replace(LETTER, '')
  return [...bare.matchAll(/\\([a-zA-Z]+)|\\([^a-zA-Z])/g)].every(([all, name]) => (name ? usual(name) && !Object.hasOwn(own, name) : Object.hasOwn(SPECIAL, all) || silent(all)))
}
const known = new Map<string, boolean>()
/** 不靠任何定义就排得出来。 */
function plainly(tex: string): boolean {
  let ok = known.get(tex)
  if (ok === undefined) {
    try {
      katex.renderToString(tex, { output: 'html', strict: false })
      ok = true
    } catch {
      ok = false
    }
    if (known.size > 2000) known.clear()
    known.set(tex, ok)
  }
  return ok
}

/** 用得上的命令换成定义。 */
function fitted(tex: string): string {
  fit ??= Object.fromEntries(Object.entries(own).filter(([name, m]) => unknown(`\\${name}`) || attempt(expand(`\\${name}${'{x}'.repeat(m.args)}`, own))))
  return expand(tex, fit)
}

/** 一条行内公式。上下标挪了多少另记成变量：清单里截断时，定位过的字会盖在省略号上，那里改用边距挪。 */
export function drawn(tex: string): string {
  let done = attempt(expand(tex, own)) ?? attempt(fitted(tex))
  if (!done) {
    const s = drawable(tex)
    done = s ? attempt(s) : null
  }
  const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  if (!done) return escape(bareOf(tex))
  // KaTeX 的字对读屏隐藏。在外层写读法，保留原有的字数和排版。
  const { html, src, macros } = done
  let label = src
  try {
    label = renderA11yString(src, { strict: false, macros }) || src
  } catch { /* 有些式子能画，读不出来，留着公式本身。 */ }
  return html.replace(/(style="(?:[^"]*;)?)top:([^;"]+)/g, '$1--top:$2;top:$2')
    .replace(/^<span class="katex"/, (tag) => `${tag} role="math" aria-label="${escape(label)}"`)
}

/** 画不出来的公式只写字母和数字。 */
export const bareOf = (tex: string) => tex.replace(/\\[a-zA-Z]+|[{}^_~\\]/g, ' ').replace(/\s+/g, ' ').trim()

/** 第一个不认识的命令；别的错写成空的。 */
const unknown = (tex: string) => {
  try {
    katex.renderToString(tex, { output: 'html', strict: false, macros: { ...KATEX } })
    return null
  } catch (err) {
    return /Undefined control sequence: \\([a-zA-Z]+)/.exec(String(err))?.[1] ?? ''
  }
}

const only = new Map<string, boolean>()
/** 用到了只有公式里才写的命令，如 \left、\alpha。 */
export const mathy = (tex: string) =>
  [...tex.matchAll(/\\[a-zA-Z]+/g)].some(([name]) => {
    if (!only.has(name)) only.set(name, /^\\(?:left|right|frac)$/.test(name) || (unknown(name) === null && unknown(`\\text{${name}}`) !== null))
    return only.get(name)
  })

/** 截断的公式：缺一半的括号、\left、\begin 补上或去掉。 */
function mended(tex: string): string {
  const open: { at: number; close: string }[] = []
  const out: string[] = []
  for (const t of tex.match(/\\(?:begin|end)\s*\{[^{}]*\}|\\(?:left|right)(?![a-zA-Z])\s*(?:\\[a-zA-Z]+|\\?[^])?|\\[a-zA-Z]+|\\?[^]/g) ?? []) {
    const env = /^\\(begin|end)\s*(\{[^{}]*\})/.exec(t)
    const opens = t === '{' ? '}' : env?.[1] === 'begin' ? `\\end${env[2]}` : /^\\left(?![a-zA-Z])/.test(t) ? '\\right.' : ''
    if (opens) open.push({ at: out.length, close: opens })
    else if (t === '}' || env || /^\\right(?![a-zA-Z])/.test(t)) {
      const close = t === '}' ? t : env ? `\\end${env[2]}` : '\\right.'
      const k = open.findLastIndex((o) => o.close === close)
      if (k < 0) {
        out.push(close === '\\right.' ? t.replace(/^\\right\s*\.?/, '') : ' ')
        continue
      }
      // 夹在里面还没有合上的，先合上
      out.push(...open.splice(k).slice(1).reverse().map((o) => o.close))
    }
    out.push(t)
  }
  return out.join('') + open.reverse().map((o) => o.close).join('')
}

/** 一条公式画得出来的写法：不认识的命令，带参数的只留参数，不带的照名字印；怎么也画不出来的没有。 */
export function drawable(tex: string): string | null {
  if (attempt(expand(tex, own)) ?? attempt(fitted(tex))) return tex
  let s = fitted(tex)
  let whole = false
  for (const seen = new Set<string>(); ; ) {
    const name = unknown(s)
    if (name === null) return s
    if (!name) {
      if (whole) return null
      whole = true
      s = mended(s)
      continue
    }
    if (seen.has(name)) return null
    seen.add(name)
    const quiet = silent(`\\${name}`) || Object.hasOwn(SWITCHES, name)
    s = s.replace(new RegExp(`\\\\${name}(?![a-zA-Z])\\*?(?:\\s*\\[[^\\]]*\\])?(?=(\\s*\\{)?)`, 'g'), (_, args?: string) => (quiet || args ? ' ' : `\\mathrm{${name}}`))
  }
}

function attempt(src: string) {
  const known = { ...KATEX }
  for (;;)
    try {
      const html = katex.renderToString(src, { output: 'html', strict: false, macros: { ...known } })
      return { html, src, macros: known }
    } catch (err) {
      // 宏包里的缩写，如 \NP、\EXPSPACE，照名字印
      const name = /Undefined control sequence: \\([A-Z]{2,})\b/.exec(String(err))?.[1]
      if (!name || known[`\\${name}`]) return null
      known[`\\${name}`] = `\\mathsf{${name}}`
    }
}
