import katex from 'katex'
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
let inPrint: Macros = {}
/** 公式的开头、结尾自己起的短名字，如 \be\ba … \ea\ee。 */
let frames: Macros = {}
/** 公式里先换回来再排成一行的：引用、整个的矩阵。 */
let inner: Macros = {}
/** KaTeX 自己不认得的那些；像 \dots 这样另外定义过的不在里面。用到时才算。 */
let foreign: Macros | null = null
/** 换过几次，据此重写已经写好的字。 */
export let edition = 0

const REFERS = /\\(?!href|hyperref)[a-zA-Z]*(?:cite|ref)/
const count = (body: string, side: string) => body.split(new RegExp(`\\\\${side}(?![a-zA-Z])`)).length - 1
/** 换成这篇论文自己定义的命令。 */
export function use(every: Macros) {
  edition++
  foreign = null
  const whole = Object.entries(every).map(([name, m]): [string, Macros[string]] => [name, { ...m, body: expand(m.body, every, [name]) }])
  const pick = (ok: (body: string, name: string) => boolean) => Object.fromEntries(whole.filter(([name, m]) => ok(m.body, name)))
  const shown = pick((body) => body.search(FRAME) >= 0)
  frames = { ...shown, ...pick((body) => count(body, 'begin') !== count(body, 'end')) }
  // 名字像引用的，也照定义看是不是
  inner = pick((body, name) => count(body, 'begin') > 0 || REFERS.test(body) || REFERS.test(`\\${name}`))
  const all = (own = Object.fromEntries(Object.entries(every).filter(([name]) => !Object.hasOwn(shown, name))))
  // 标题、引用一类，正文里照平常的样子显示
  const known = (name: string) => name === 'item' || name in LOOKS || name in SWITCHES || `\\${name}` in SPECIAL || silent(`\\${name}`) || /cite|ref$/.test(name)
  // 定义里是图标、整块排版的，留着命令本身
  const block = (name: string) => /\\(?:includegraphics|begin)(?![a-zA-Z])/.test(expand(all[name].body, all, [name]))
  inPrint = Object.fromEntries(Object.entries(every).filter(([name]) => !known(name)))
  inText = Object.fromEntries(Object.entries(all).filter(([name]) => !known(name) && !block(name)))
}

/** 正文里自定义的命令换成它们的定义；公式里的到画的时候才换，只换一次。 */
export const written = (tex: string) => beyond(expand(tex, inText, [], true), formulas)

/** 照着印出来的字找的时候：公式里的、整块排版的也换。 */
export const asPrinted = (tex: string) => expand(tex, inPrint)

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
  const text = uncommented(tex).replace(FOOTNOTE, '').replace(ALT, '').replace(ADDRESS, '').replace(REFERENCE, '').replace(MATH, (m) => {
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

/** 一条行内公式。 */
export function drawn(tex: string): string {
  return attempt(expand(tex, own)) ?? attempt(tex) ?? katex.renderToString(tex, { throwOnError: false, errorColor: 'inherit', output: 'html', strict: false, macros: { ...KATEX } })
}

/** 第一个不认识的命令；别的错写成空的。 */
const unknown = (tex: string) => {
  try {
    katex.renderToString(tex, { output: 'html', strict: false, macros: { ...KATEX } })
    return null
  } catch (err) {
    return /Undefined control sequence: \\([a-zA-Z]+)/.exec(String(err))?.[1] ?? ''
  }
}
/** 一条公式画得出来的写法：不认识的命令，带参数的只留参数，不带的照名字印；怎么也画不出来的没有。 */
export function drawable(tex: string): string | null {
  if (attempt(expand(tex, own)) ?? attempt(tex)) return tex
  foreign ??= Object.fromEntries(Object.entries(own).filter(([name]) => unknown(`\\${name}`)))
  let s = expand(tex, foreign)
  for (let i = 0; i < 12; i++) {
    const name = unknown(s)
    if (!name) return name === null ? s : null
    const quiet = silent(`\\${name}`) || Object.hasOwn(SWITCHES, name)
    s = s.replace(new RegExp(`\\\\${name}(?![a-zA-Z])\\*?(?:\\s*\\[[^\\]]*\\])?(?=(\\s*\\{)?)`, 'g'), (_, args?: string) => (quiet || args ? ' ' : `\\mathrm{${name}}`))
  }
  return null
}

function attempt(src: string): string | null {
  const known = { ...KATEX }
  for (let i = 0; i < 6; i++)
    try {
      return katex.renderToString(src, { output: 'html', strict: false, macros: { ...known } })
    } catch (err) {
      // 宏包里的缩写，如 \NP、\EXPSPACE，照名字印
      const name = /Undefined control sequence: \\([A-Z]{2,})\b/.exec(String(err))?.[1]
      if (!name) return null
      known[`\\${name}`] = `\\mathsf{${name}}`
    }
  return null
}
