import { useEffect, useMemo, useState } from 'react'
import { closing } from '../shared/macros'
import { joinAccents, lcs, plainTex, uncommented, words } from '../shared/text'
import type { Numbers } from '../shared/types'
import { render } from './components/TexText'
import { unfolded, written } from './formula'
import { turn } from './later'
import { type PdfFile, type TextIndex, openPdf, pdfAt } from './pdf'
import { REFERENCE } from './spelling'
import { get } from './state'

// 交叉引用与引文在一份 PDF 上印成什么。
// 照着源码前后的字，从页面上读；编译时留下的 .aux 里记着编号，读到的要和它一致。
// 读不到的（前后没有字，或者这一份上没有印过），拿 .aux 里的编号，照同一个命令在别处的样子写。

interface Ref {
  tex: string
  /** 命令，带星号。 */
  name: string
  /** 方括号里的，例如页码。 */
  notes: string[]
  keys: string[]
  cites: boolean
}
function parsed(ref: string): Ref | null {
  const m = /^\\([a-zA-Z]+\*?)((?:\[[^\]]*\])*)\{([^{}]*)\}$/.exec(ref)
  return m && { tex: ref, name: m[1], notes: [...m[2].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1]), keys: m[3].split(',').map((k) => k.trim()).filter(Boolean), cites: /cite/i.test(m[1]) }
}

/** 一条编号印出来的样子。 */
interface Value {
  n: string
  by: string
  year: string
  kind?: string
}

/** 一个命令怎样印。 */
interface Style {
  /** 几条的两头，例如“Fig. ”、“(”。 */
  open: string
  close: string
  /** 一条的样子，其中 N、S、Y 处填编号、作者和年份。 */
  item: string[]
  many: boolean
  /** 两条之间、最后两条之间，和连着的几条写成一段时中间的字。 */
  mid?: string
  last?: string
  dash?: string
  /** 同一个作者的几条，年份之间是什么；short 是同一年的只写后面的字母。 */
  again?: string
  short?: boolean
  /** 按编号重新排过，还是照源码的次序。 */
  sorts?: boolean
}

/** 编号、作者里印出来的字，有的上标写成公式；有认不出来的命令或公式时为空。 */
function said(tex: string, labels?: Map<string, string>): string | null {
  const nodes = render(tex.replace(/\$\^?\{?([^${}\\]*)\}?\$/g, (_, x) => x.replaceAll("'", '′')), labels)
  if (nodes.some((x) => typeof x === 'object' && x && (/\b(?:command|cite)\b/.test(x.props.className) || typeof x.props.children !== 'string'))) return null
  return nodes.map((x) => (typeof x === 'string' ? x : (x?.props.children ?? ''))).join('').replace(/\s+(?=[.,])/g, '').replace(/\s+/g, ' ').trim()
}

/** 有的字体没有这几个字，是拼出来的，读到的只有字母。 */
const BASE: Record<string, string> = { ı: 'i', ȷ: 'j', ł: 'l', Ł: 'L' }
/** 比对用的样子：空白只留一个，音标和引号不论，横线都一样；at 是每个字在原文里的位置。 */
function folded(text: string): { s: string; at: number[] } {
  let s = ''
  const at: number[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    // 行末断开的词
    const cut = /[-‐]/.test(c) && /^[^\S\n]*\n\s*\p{Ll}/u.exec(text.slice(i + 1, i + 9))
    if (cut) {
      i += cut[0].length - 1
      continue
    }
    const plain = /\s/.test(c) ? (s.endsWith(' ') ? '' : ' ') : /["'`“”‘’´¨ˆ˜ˇ˘˙˝¸]/.test(c) ? '' : /[-‐‑‒–—−]/.test(c) ? '-' : BASE[c] ?? c.normalize('NFKD').replace(/\p{M}/gu, '')
    for (const x of plain) s += x, at.push(i)
  }
  return { s, at }
}
/** 照字面比，字之间的空白可有可无。 */
const literal = (s: string) => [...folded(s).s.replace(/ /g, '')].map((c) => (c === '-' ? '-?' : c.replace(/[.*+?^${}()|[\]\\/]/, '\\$&'))).join(' ?')
const number = (n: string) => `(?:(?<![\\p{L}\\d.])|(?<=\\p{Script=Han}))${literal(n)}(?!\\d)`

const WORD = String.raw`[\p{L}§]{1,20}\.? ?`
const NAMED = String.raw`(?:[\p{L}§]{1,20} )?${WORD}`
const NUMBER = String.raw`(?:[A-Z]{1,2}[.-])?\d+(?:[.-]\d+)*(?:\([a-z]\)|[a-z](?!\p{L}))?|(?:[A-Z]|[IVXL]+)(?:[.-](?:\d+|[A-Z]))*(?!\p{L})|(?<=\p{Ps})[\p{L}\d]{1,6}(?=\p{Pe})`
/** 两条之间：标点，或者一个词，是哪种语言的都行。 */
const JOIN = String.raw` ?(?:(?:, ?)?\p{L}{1,10}(?!\p{L})|[,&、-]) ?`
const AUTHOR = String.raw`(?:\p{Lu}[^\s()\[\]]*|\p{Ll}{1,3}\.?|&)`
const AUTHORS = `${AUTHOR}(?: ${AUTHOR}){0,12}`
const YEAR = String.raw`\d{4}[a-z]?(?!\p{L})`
/** 几条连着印的：[1], [2]，A (2020) and B (2021)，A 2020; B 2021a, b */
const CITED = [String.raw`\[[^\[\]]{1,160}\]`, String.raw`${AUTHORS} ?[\[(][^()\[\]]{1,80}[\])]`, String.raw`${AUTHORS},? ?${YEAR}(?:[,;] ?(?:${YEAR}|[a-z](?!\p{L})))*`].map((one) => `${one}(?:[,;-]? ?${one})*`)
/** 印的是标题、页码，或者“3 on page 5”，不是编号。 */
const wordy = ({ name }: Ref) => /^(?:(?:lc)?name|full|title|v)c?ref|.page/i.test(name)
/** 平常只印编号，前面不带名称。 */
const nameless = (name: string) => /^(?:eq|page|sub|labelc)?ref\*?$/.test(name)
/** 方括号里的，写在引文前面和后面。 */
const beside = ({ notes }: Pick<Ref, 'notes'>) => (notes.length > 1 ? notes : ['', notes[0] ?? '']).map((x) => said(x) ?? x)
/** 限定条数，免得把后面的话也当作连词和编号。 */
function listed(r: Ref, n: string, clean = false) {
  // 公式旁边的方括号属于公式编号，不属于里面的 \ref。
  if (/^ref\*?$/.test(r.name)) return String.raw`\(?(?:${n})\)?`
  const tag = String.raw`\p{Ps}?(?:${n})\p{Pe}?`
  if (nameless(r.name) && !(clean && r.name === 'eqref')) return tag
  const one = `(?:${NAMED})?${tag}`
  const count = /range/.test(r.name) ? 2 : r.keys.length
  return count > 1 ? `${one}(?:${JOIN}${one}){0,${count - 1}}` : one
}
/** 不知道编号时，一个引用大致的样子。clean 是前后的字都对得上，编号是什么写法都行。 */
const loose = (r: Ref, clean = false) => {
  // 整个的词，挨着的两个引用才分得开
  if (wordy(r)) return String.raw`(?<![\p{L}\p{N}]).{1,200}?(?![\p{L}\p{N}])`
  if (/^cite\w*author/i.test(r.name)) return AUTHORS
  if (r.cites) {
    const [pre, post] = beside(r).map(literal)
    return String.raw`(?:${pre} )?(?:\((?:[^()]|\([^()]*\)){1,300}\)|${CITED.join('|')}|\d+(?: ?[,;-] ?\d+)*)(?:,? ?${post})?`
  }
  return listed(r, clean ? String.raw`[^\s\p{Ps}\p{Pe}]{1,12}` : NUMBER, clean)
}

/** 印的这几个字说的就是这几条，没有别的字。 */
function tells(text: string, r: Ref, values: Value[]): boolean {
  let left = folded(text).s
  const take = (what: string) => {
    const m = what ? new RegExp(what, 'u').exec(left) : null
    if (m) left = `${left.slice(0, m.index)}#${left.slice(m.index + m[0].length)}`
    return !!m
  }
  for (const note of r.notes) take(literal(said(note) ?? ''))
  // 连着的几条只写两头
  const run = r.cites ? /\d\]? ?- ?\[?\d/.test(left) : /\d\p{Pe}? ?(?:-|\p{L}{1,10}) ?\p{Ps}?\d/u.test(left)
  const named = new Set<string>()
  const told = ({ n, by, year }: Value) => {
    if (!r.cites) return take(number(n))
    const [, y, letter] = /^(.*?)([a-z]?)$/.exec(year)!
    // 作者都写出来的，开头那个总是一样；同一个作者的只再写年份，同一年的只再写字母
    const [who, when] = [
      take(literal(by)) || take(literal(/^[\p{L}\p{M}-]*/u.exec(by)![0])) || named.has(by),
      take(y && `${literal(y)}[a-z]?(?!\\p{L})`) || (!!letter && named.has(by) && take(`[,;] ?[a-z](?!\\p{L})`))
    ]
    if (who && by) named.add(by)
    return /author/i.test(r.name) ? who : /year/i.test(r.name) ? when : (who && when) || take(number(n))
  }
  const missing = values.filter((v) => !told(v))
  if (/\d/.test(left) || (missing.length && !run)) return false
  if (!r.cites) {
    if (missing.length) {
      const order = sorted(values)
      if (missing.includes(order[0]) || missing.includes(order.at(-1)!)) return false
    }
    left = left.replace(/\p{Ps}/gu, '(').replace(/\p{Pe}/gu, ')')
  }
  if ([...left].reduce((d, c) => (d < 0 ? d : d + (/[\[(]/.test(c) ? 1 : /[\])]/.test(c) ? -1 : 0)), 0)) return false
  return left.split('#').every((x) => (r.cites ? new RegExp(`^(?:[\\s\\[\\](),;&.-]|${AUTHOR}(?![\\p{L}]))*$`, 'u').test(x) : /^[\s(),&、.-]*(?:[\p{L}§?]+[\s(),&、.-]*){0,3}$/u.test(x)))
}

/** 源码里的一处引用。 */
interface Spot {
  ref: string
  file: string
  at: number
}
/** 从页面上读到的。sure 是分得清从哪里开始、到哪里为止。 */
interface Seen {
  text: string
  sure: boolean
  spot: Spot
}
const remembered = <K, V>(fn: (key: K) => V) => {
  const all = new Map<K, V>()
  return (key: K): V => (all.has(key) || all.set(key, fn(key)), all.get(key)!)
}

const EDGE = /\n\s*\n|\\(?:begin|end)\s*\{[^{}]*\}(?:\[[^\]]*\])?|\\item\b|\\(?:(?:sub)*section|chapter|paragraph|caption)\*?\s*(?:\[[^\]]*\]\s*)?\{|(?<!\\)&|\\\\/g

/** 一份 PDF 上各处引用印成了什么，用到时才读。lent 是这一份上没有的，从别的 PDF 读来。 */
export class Printed extends Map<string, string> {
  private spots: Spot[] | null = null
  own = remembered((ref: string) => this.look(ref))

  constructor(private index: TextIndex | null, private numbers: Numbers | null, private sources: Record<string, string>, readonly lent = new Map<string, string>()) {
    super()
  }

  /** 一个文件的正文，论文自己的命令一段一段地展开。 */
  private code = remembered((file: string) => {
    const s = this.sources[file]
    return uncommented(s.slice(Math.max(0, s.indexOf('\\begin{document}')))).split(/(\n\s*\n)/).map((p) => written(p)).join('')
  })

  override has(ref: string) {
    return this.get(ref) !== undefined
  }

  override get(ref: string): string | undefined {
    return this.own(ref) ?? this.lent.get(ref)
  }

  private look(ref: string): string | undefined {
    const r = parsed(ref)
    if (!r?.keys.length) return
    const values = this.printed(r)
    const body = this.definition(r)
    if (values && !body && /^ref\*?$/.test(r.name)) return values[0].n
    if (values && !body && r.name === 'pageref') return this.numbers!.refs[r.keys[0]].page
    const seen = this.read(ref, r, values)
    if (seen?.sure || (seen && !values)) return seen.text
    // 源码里的定义未必生效，先看这份 PDF 上有没有同样的印法。
    if (body && !(values && this.styles(r.name, values[0].kind).one)) {
      const own = this.defined(body)
      if (own) return own
    }
    return (values && this.compose(r, values)) ?? seen?.text
  }

  /** 只认由文字和引用组成的定义。 */
  private definition({ tex, cites }: Ref): string | null {
    const own = cites ? tex : unfolded(tex)
    return own !== tex && own.search(REFERENCE) >= 0 && said(own.replace(REFERENCE, '0')) !== null ? own : null
  }

  /** 展开过的定义里，\let 保存的原命令不能再展开一次。 */
  private defined(body: string): string | null {
    const labels = new Map<string, string>()
    for (const ref of body.match(REFERENCE)!) {
      const r = parsed(ref)!
      const n = /^ref\*?$/.test(r.name) ? this.printed(r)?.[0]?.n : undefined
      const text = n ?? (unfolded(ref) === ref ? this.own(ref) : undefined)
      if (text === undefined) return null
      labels.set(ref, text)
    }
    return said(body, labels)
  }

  /** 编号是照源码另排一遍得来的，源码却可能在 PDF 之后又改过：页面上清清楚楚印着别的编号的，就不是这一份的，不能用。 */
  async checked(): Promise<Printed> {
    const bare = new Printed(this.index, null, this.sources, this.lent)
    // 同样的话在别处也有，说的正是印着的那一条：读错了地方，不算
    const near = remembered((s: Spot) => {
      const { before, after } = this.around(s)
      return `${words(plainTex(before)).at(-1)?.t} ${words(plainTex(after))[0]?.t}`
    })
    const says = ({ ref }: Spot, text: string) => {
      const r = parsed(ref)
      const values = r && this.printed(r)
      return !!values && tells(text, r, values)
    }
    for (const ref of new Set(this.all().map((s) => s.ref))) {
      const r = parsed(ref)
      const seen = r && this.printed(r) && this.read(ref, r, null)
      if (seen?.sure && !this.all().some((s) => (s.ref === ref || near(s) === near(seen.spot)) && says(s, seen.text))) return bare
      await turn(true)
    }
    return this
  }

  /** 这几条的编号；有一条不知道，或者记的不是印出来的字，就都算不知道。 */
  private printed(r: Ref): Value[] | null {
    if (wordy(r)) return null
    const { name, keys, cites } = r
    const out: Value[] = []
    for (const k of keys) {
      const x: { n: string; by?: string; year?: string; kind?: string } | undefined = cites ? this.numbers?.cites[k] : ((name.startsWith('subref') && this.numbers?.refs[`sub@${k}`]) || this.numbers?.refs[k])
      const [n, by, year] = [x?.n, x?.by ?? '', x?.year ?? ''].map((s) => (s === undefined ? null : said(s)))
      if (n === null || by === null || year === null || (cites && ((/author/i.test(name) && !by) || (/year/i.test(name) && !year)))) return null
      out.push({ n, by, year, kind: name === 'eqref' ? 'equation' : x!.kind })
    }
    return out
  }

  private all() {
    return (this.spots ??= Object.keys(this.sources).flatMap((file) => [...this.code(file).matchAll(REFERENCE)].map((m) => ({ ref: m[0], file, at: m.index }))))
  }

  /** 从页面上读；知道编号的，读到的要和它一致。 */
  private read(ref: string, r: Ref, values: Value[] | null): Seen | undefined {
    let spare: Seen | undefined
    for (const s of this.all().filter((s) => s.ref === ref).slice(0, 8)) {
      const got = this.at(s, r, values)
      if (got?.sure) return got
      spare ??= got ?? undefined
    }
    return spare
  }

  /** 源码里这一处引用前后的字，不跨到别的段落；脚注印在别处，里外各算各的。 */
  private around({ ref, file, at }: Spot): { before: string; after: string } {
    const s = this.code(file)
    const note = this.notes(file).findLast(([a, b]) => a <= at && at < b)
    const before = s.slice(Math.max(0, at - 1200, note?.[0] ?? 0), at)
    const after = s.slice(at + ref.length, Math.min(at + ref.length + 1200, note?.[1] ?? Infinity))
    const last = [...before.matchAll(EDGE)].at(-1)
    return { before: before.slice(last ? last.index + last[0].length : 0), after: after.split(EDGE, 1)[0] }
  }

  private notes = remembered((file: string) =>
    [...this.code(file).matchAll(/\\(?:footnote(?:text)?|thanks)\s*(?:\[[^\]]*\]\s*)?(?=\{)/g)].map((m) => {
      const from = m.index + m[0].length
      return [from + 1, closing(this.code(file), from) - 1]
    })
  )

  /** 比对源码与页面上的同一段，读出夹在前后两个词之间的。 */
  private at(spot: Spot, r: Ref, values: Value[] | null): Seen | null {
    const { index } = this
    const { ref } = spot
    if (!index) return null
    const place = this.around(spot)
    // 太长的一段只看附近几句
    const before = place.before.slice(-700)
    const tex = before + ref + place.after.slice(0, 700)
    const own = words(plainTex(tex))
    const needle = own.map((w) => w.t)
    // 同一句短话在别处也说过，要看上下文在哪一页
    const near = () => index.guess(words(plainTex(this.code(spot.file).slice(Math.max(0, spot.at - 1200), spot.at + 1200))).map((w) => w.t))
    const hit = own.length > 2 ? index.span(needle, index.guess(needle) ?? near()) : null
    if (!hit) return null
    // 末尾的几个词隔着很长的引文时，没有算进来
    const pair = new Map(lcs(needle, index.words.slice(hit.start, hit.end + 30)).flatMap((j, i) => (j < 0 ? [] : [[own[i], j + hit.start]])))
    const [from, to] = [before.length, before.length + ref.length]
    const [left, right] = [[...pair.keys()].filter((w) => w.e <= from).reverse(), [...pair.keys()].filter((w) => w.s >= to)]
    // 先多带几个词，免得常见的词对到别处去了
    for (const more of [3, 0]) {
      const [a, b] = [left[Math.min(more, left.length - 1)], right[Math.min(more, right.length - 1)]]
      const [p, q] = [a && index.edge(pair.get(a)!, true), b && index.edge(pair.get(b)!)]
      if (!p && !q) return null
      const whole = !!p && !!q && p.page === q.page
      const { text } = index.pages[(p ?? q).page]
      const there = whole ? text.slice(p.c, q.c) : p ? text.slice(p.c, p.c + 400) : text.slice(Math.max(0, q.c - 300), q.c)
      const [head, tail] = [p ? tex.slice(a.e, from) : '', whole || !p ? tex.slice(to, b.s) : tex.slice(to)]
      const [open, shut] = [this.pattern(head), this.pattern(whole || !p ? tail : /^[^\p{L}\p{N}\\$]*[\p{L}\p{N}]?/u.exec(tail)![0])]
      if (there.length > 900 || open === null || shut === null) continue
      const alone = whole && !/[\\$]/.test(`${head}${tail}`.replace(/\\[,;:! ]/g, ''))
      const fold = folded(there)
      // 先单独试定义，否则宽松的写法可能把前面的公式也当作名称。
      for (const shape of alone ? ['.+?'] : this.shapes(r)) {
        // 段首的引用前面没有字，名称只认一个词，不带上标题的
        const it = p ? shape : shape.replace(NAMED, WORD)
        const m = new RegExp(`${p ? '^ ?' : '(?<![\\p{L}\\p{N}])'}${open}(?<it>${it}) ?${shut}${whole || !p ? ' ?$' : ''}`, 'du').exec(fold.s)
        const [x, y] = m?.indices!.groups!.it ?? [0, 0]
        const found = y > x && joinAccents(there.slice(fold.at[x], fold.at[y - 1] + 1).replace(/\s+/g, ' ').trim())
        if (!found || !/[^\s()[\],.;:]/.test(found) || found.length >= 400) continue
        const valid = values ? tells(found, r, values) : this.shapes(r, false, alone).some((s) => new RegExp(`^${s}$`, 'u').test(folded(found).s))
        if (!valid) continue
        // 挨着公式一类的，只认得出编号，它自己有没有带名称要看别处
        const vague = !!values && r.name === 'eqref' && !alone && !this.definition(r)
        return { text: found, sure: !vague && (whole || (!!values && !!p)), spot }
      }
    }
    return null
  }

  /** 夹在中间的别的字：标点照字面，别的引用照它的样子，公式一类不论；不论的太多就不比了。 */
  private pattern(tex: string, shape = (r: Ref) => `(?:${this.shapes(r).join('|')})`): string | null {
    const out: string[] = []
    const any = '.{0,80}?'
    const plain = (s: string) => {
      for (const x of render(s)) {
        const text = typeof x === 'string' ? x : x?.props.children
        const one = x === null ? '' : typeof text === 'string' ? literal(text) : any
        if (one && !(one === any && out.at(-1) === any)) out.push(one)
      }
    }
    let at = 0
    for (const m of tex.matchAll(REFERENCE)) {
      plain(tex.slice(at, m.index))
      out.push(shape(parsed(m[0])!))
      at = m.index + m[0].length
    }
    plain(tex.slice(at))
    return out.filter((x) => x === any).length > 2 ? null : out.map((x) => `${x} ?`).join('')
  }

  /** 一个引用在页面上大致的样子：先照论文自己的定义，PDF 用的也可能不是那个定义。known 时照编号。 */
  private shapes(r: Ref, known = true, clean = false): string[] {
    const own = this.definition(r)
    const usual = (r: Ref) => (known && this.numbered(r)) || loose(r, clean)
    const pattern = own && this.pattern(own, usual)
    return pattern ? [pattern, usual(r).replace(NAMED, WORD)] : [usual(r)]
  }
  private numbered(r: Ref): string | null {
    const values = r.notes.length ? null : this.printed(r)
    if (!values) return null
    const one = `(?:${values.flatMap((v) => (r.cites ? [v.by && literal(v.by), v.year && `${literal(v.year.replace(/[a-z]$/, ''))}[a-z]?`, number(v.n)] : [number(v.n)])).filter(Boolean).join('|')})`
    return r.cites ? `(?:[\\[(] ?)?${one}(?:(?:[ ,;&()\\[\\]-]|and )*${one})*(?: ?[\\])])?` : listed(r, one)
  }

  /** 印出来的这几个字是照什么格式排的；看不出来时为空。 */
  private style(text: string, r: Ref, values: Value[]): Style | null {
    const found: { from: number; to: number; item: string[] }[] = []
    const fold = folded(text)
    const seek = (what: string, from: number, near = Infinity) => {
      const re = new RegExp(what, 'gu')
      const start = fold.at.findIndex((i) => i >= from)
      re.lastIndex = start
      const m = what && start >= 0 ? re.exec(fold.s) : null
      return m && m.index - start <= near ? { from: fold.at[m.index], to: fold.at[m.index + m[0].length - 1] + 1 } : null
    }
    let again: Pick<Style, 'again' | 'short'> = {}
    for (const v of values) {
      const by = r.cites && v.by ? seek(literal(v.by), 0) : null
      // 同一个作者的只再写年份
      const own = by && found.find((f) => f.from === by.from)
      if (own) {
        const m = /^\s*([,;])\s*(?:(\d+)[a-z]?|[a-z])(?![\p{L}\d])/u.exec(text.slice(own.to))
        if (!m) return null
        const before = /(\d+)[a-z]?$/.exec(text.slice(0, own.to))?.[1]
        again = { again: m[1], short: !m[2] || (m[2] === before ? false : again.short) }
        own.to += m[0].length
        continue
      }
      const year = r.cites && v.year ? seek(`${literal(v.year.replace(/[a-z]$/, ''))}(?:[a-z](?![a-z]))?`, by?.to ?? 0, by ? 12 : Infinity) : null
      const end = year ?? seek(number(v.n), by?.to ?? 0, by ? 12 : Infinity)
      const at = by ?? end
      if (!at) {
        if (r.cites && !/\d\s*[-–]\s*\d/.test(text)) return null
        continue
      }
      if (found.some((f) => f.from <= at.from && at.from < f.to)) continue
      const mark = year ? 'Y' : 'N'
      found.push(by && end ? { from: by.from, to: end.to, item: ['S', text.slice(by.to, end.from), mark] } : { ...at, item: [by ? 'S' : mark] })
    }
    if (!found.length) return null
    const kept = found.every((f, i) => !i || f.from > found[i - 1].from)
    found.sort((x, y) => x.from - y.from)
    // 括号只套着一条的，算在这一条里：Smith (2020)、Eq. (3)
    for (const f of found) {
      const inner = text.slice(f.from, f.to)
      const [open, shut] = [/[\[(]/.exec(inner)?.[0], text[f.to]]
      if (open && !/[\])]/.test(inner) && /[\])]/.test(shut ?? '')) f.item.push(text[f.to++])
      else if (!r.cites && /\p{Ps}/u.test(text[f.from - 1] ?? '') && /\p{Pe}/u.test(shut ?? '')) (f.item = [text[f.from - 1], ...f.item, shut]), f.from--, f.to++
    }
    const seps = found.slice(1).map((f, i) => text.slice(found[i].to, f.from))
    const [open, close] = [text.slice(0, found[0].from), text.slice(found.at(-1)!.to)]
    const [head, foot, between] = r.cites
      ? [/^[\[(]?\s*$/, /^\s*[\])]?$/, /^[\s,;&–-]*(?:and\s*)?$/]
      : [/^(?:[\p{L}§][\p{L}.§]*\s*){0,3}\(?$/u, /^\)?$/, /^[\s,&、–-]*(?:\p{L}[\p{L}.]*\s*){0,2}$/u]
    if (!head.test(open) || !foot.test(close) || !seps.every((x) => between.test(x)) || (r.cites && !!open.trim() !== !!close.trim())) return null
    // 三条以上只印两头，夹在中间的词表示范围。
    const range = !r.cites && values.length > 2 && found.length === 2
    const dash = seps.find((x) => /^\s*(?:to|[-–])\s*$/.test(x) || (range && /^\s*\p{L}+\s*$/u.test(x)))
    const joins = seps.filter((x) => x !== dash)
    const mid = joins.find((x, i) => i < joins.length - 1 || !/\p{L}|&/u.test(x))
    return { open, item: found[0].item, close, mid, last: joins.at(-1), dash, ...again, many: values.length > 1, sorts: !kept || (sorted(values).every((v, i) => v === values[i]) ? undefined : false) }
  }

  /** 论文里同一个命令是怎样印的，看前几处。kind 是图、表还是公式，many 是有没有写着好几个。 */
  private sample = remembered((id: string): Style | null => {
    const [name, kind, many] = id.split(' ')
    let style: Style | null = null
    let spare: Style | null = null
    let tries = 8
    for (const { ref } of this.all()) {
      const r = parsed(ref)
      if (!r || r.name !== name || r.notes.length || r.keys.length > 1 !== !!many) continue
      const values = this.printed(r)
      if (!values || (!r.cites && values.some((v) => v.kind !== kind))) continue
      const seen = this.read(ref, r, values)
      const next = seen ? this.style(seen.text, r, values) : null
      if (next && !seen!.sure) spare ??= next
      else if (next) style = { ...next, ...Object.fromEntries(Object.entries(style ?? {}).filter(([, x]) => x !== undefined)) }
      if ((style && !many) || !--tries) break
    }
    return style ?? spare
  })
  private styles(name: string, kind = '') {
    return { one: this.sample(`${name} ${kind} `), several: this.sample(`${name} ${kind} many`) }
  }

  /** 同一个作者的几条连着时，年份之间怎样写。 */
  private again = remembered((_: ''): Pick<Style, 'again' | 'short'> => {
    let tries = 8
    let out: Pick<Style, 'again' | 'short'> = {}
    for (const { ref } of this.all()) {
      const r = parsed(ref)
      const values = r?.cites && r.keys.length > 1 ? this.printed(r) : null
      if (!values?.some((v, i) => v.by && v.by === values[i + 1]?.by) || !tries--) continue
      const { again, short } = this.style(this.read(ref, r!, values)?.text ?? '', r!, values) ?? {}
      if (again) out = { again, short }
      if (short !== undefined) break
    }
    return out
  })

  /** 页面上没有印过的，照同一个命令的样子写。 */
  private compose(r: Ref, values: Value[]): string | undefined {
    if (!r.cites) {
      const kinds = [...new Set(values.map((v) => v.kind))]
      return kinds.map((kind) => this.named(r.name, kind, values.filter((v) => v.kind === kind))).join(' and ')
    }
    for (const name of [r.name, ...new Set(this.all().map((s) => parsed(s.ref)!).filter((x) => x?.cites).map((x) => x.name))]) {
      const { one, several } = this.styles(name)
      const base = one ?? several
      if (!base) continue
      // natbib 的 \cite 带着页码一类时，作者也套进括号里
      const style = { ...base, ...(name !== r.name ? adapted(base, r.name) : r.notes.length && name === 'cite' && base.item.includes('S') ? adapted(base, 'citep') : {}) }
      if (style.item.includes('S') && values.some((v) => !v.by)) continue
      const mid = several?.mid ?? (style.item.includes('Y') ? '; ' : ', ')
      return filled({ ...style, mid, last: several?.last ?? mid, dash: several?.dash, sorts: several?.sorts, ...this.again('') }, values, r.notes)
    }
  }

  /** 几张图、几张表一类，前面带着名称。 */
  private named(name: string, kind: string | undefined, values: Value[]): string {
    const many = values.length > 1
    const { one, several } = this.styles(name, kind)
    // 别的都是小写的，它也小写
    const small = () => this.all().some(({ ref }) => {
      const r = parsed(ref)
      return r?.name === name && /^\p{Ll}/u.test(this.sample(`${name} ${this.printed(r)?.[0].kind} `)?.open ?? '')
    })
    const style = (many ? several : one) ?? one ?? several ?? { open: kind && !nameless(name) ? `${small() ? kind[0] : kind[0].toUpperCase()}${kind.slice(1)} ` : '', item: kind === 'equation' ? ['(', 'N', ')'] : ['N'], close: '', many: false }
    const open = style.many === many ? style.open : many ? style.open.replace(/(\p{Ll})(\.?\s*)$/u, (_, c, end) => (c === 'y' ? 'ies' : `${c}s`) + end).replace(/ixs(?=\s*$)/, 'ices') : style.open.replace(/s(\.?\s*)$/, '$1')
    return filled({ ...style, open, mid: several?.mid ?? ', ', last: several?.last ?? ' and ', dash: several ? several.dash : ' to ', sorts: several?.sorts ?? true }, values)
  }
}

const sorted = (values: Value[]) => [...values].sort((a, b) => (a.by || a.n).localeCompare(b.by || b.n, 'en', { numeric: true }))

/** 论文没有用过的引文命令：照用过的那个改。 */
function adapted({ open, item }: Style, name: string): Partial<Style> {
  const [a, b] = /\[/.test(open + item.join('')) ? '[]' : '()'
  const year = item.includes('Y') ? 'Y' : 'N'
  const bare = { open: '', close: '' }
  if (/author/i.test(name)) return { ...bare, item: ['S'] }
  if (/year/i.test(name)) return /par/i.test(name) ? { open: a, item: ['Y'], close: b } : { ...bare, item: ['Y'] }
  if (/cite(?:al)?t|textcite/i.test(name)) return { ...bare, item: ['S', ` ${a}`, year, b] }
  return { open: a, item: year === 'Y' ? ['S', ', ', 'Y'] : ['N'], close: b }
}

/** 照样子填上编号。 */
function filled({ open, item, close, mid, last, dash, sorts, again = ',', short = true }: Style, values: Value[], notes: string[] = []): string {
  const write = (v: Value) => item.includes('Y') && !v.year ? v.by : item.map((x) => (x === 'N' ? v.n : x === 'S' ? v.by : x === 'Y' ? v.year : x)).join('')
  const list = sorts ? sorted(values) : values
  const [stem, end] = [(v: Value) => v.n.replace(/\d+$/, ''), (v: Value) => Number(/\d+$/.exec(v.n)?.[0])]
  const follows = (i: number) => stem(list[i]) === stem(list[i - 1]) && end(list[i]) === end(list[i - 1]) + 1
  let body = ''
  for (let i = 0; i < list.length; i++) {
    // 连着三条以上的写成一段
    let e = i
    while (dash && !item.includes('S') && e + 1 < list.length && follows(e + 1)) e++
    if (e < i + 2) e = i
    // 同一个作者的只再写年份，同一年的只再写字母
    const [was, now] = [list[i - 1], list[i]].map((v) => /^(.*?)([a-z]?)$/.exec((item.includes('Y') ? v?.year : v?.n) ?? '')!)
    if (i && item[0] === 'S' && item.length > 1 && list[i].by === list[i - 1].by) body = body.replace(/[\])]?$/, `${again}${short && was[2] && now[2] && was[1] === now[1] ? now[2] : ` ${now[0]}`}$&`)
    else body += (i ? (e < list.length - 1 ? mid : last) : '') + write(list[i]) + (e > i ? dash + write(list[e]) : '')
    i = e
  }
  const out = open + body + close
  const [pre, post] = beside({ notes })
  const noted = !post ? out : /[\])]$/.test(out) ? `${out.slice(0, -1)}, ${post}${out.slice(-1)}` : `${out}, ${post}`
  return !pre ? noted : /[\[(]/.test(noted) ? noted.replace(/[\[(]/, `$&${pre} `) : `${pre} ${noted}`
}

/** 还没有读出来时都是省略号，不露出代号。 */
const waiting = new (class extends Map<string, string> {
  override has = () => true
  override get = () => '…'
})()

const known = new WeakMap<PdfFile, { labels?: Printed; lent: Map<string, string>; done?: Promise<void>; sure?: boolean }>()
const entry = (file: PdfFile) => known.get(file) ?? known.set(file, { lent: new Map() }).get(file)!
/** 这份 PDF 的编号存下来了。原稿的要等后台编译完。 */
const kept = (sha: string) => !!get().doc?.versions.some((v) => [v, ...Object.values(v.builds)].some((x) => x.pdf === sha && x.numbers))

/** 交叉引用与引文在这份 PDF 上印成了什么。先等 learn 读好。 */
export const labelsOf = (file: PdfFile): Map<string, string> => entry(file).labels ?? waiting
/** 读过了。 */
export const learned = (file: PdfFile) => !!entry(file).labels
/** 只从页面上读过，后来编号存下来了，要再读一次。 */
export const stale = (file: PdfFile) => !entry(file).sure && kept(file.sha)

export function learn(file: PdfFile): Promise<void> {
  const own = entry(file)
  if (own.done && !stale(file)) return own.done
  own.sure = kept(file.sha)
  return (own.done = Promise.all([file.index.catch(() => null), window.api.numbers(file.docId, file.sha).catch(() => null)]).then(async ([index, r]) => {
    const labels = new Printed(index, r?.numbers ?? null, r?.texts ?? {}, own.lent)
    own.labels = r?.numbers?.rebuilt ? await labels.checked() : labels
  }))
}

/** 新加的引用这份 PDF 上没有，照新排好的那份印；已经有的不变，和这份 PDF 上别处的编号一致。 */
export async function lend(refs: string[], from: PdfFile, to: PdfFile): Promise<void> {
  await learn(to)
  const left = refs.filter((r) => !labelsOf(to).has(r))
  if (!left.length) return
  await learn(from)
  const { lent } = entry(to)
  for (const r of left) if (labelsOf(from).has(r)) lent.set(r, labelsOf(from).get(r)!)
}

/** 有几处是从别的 PDF 上读来的。 */
export const borrowed = (refs: string[], file: PdfFile) => refs.some((r) => entry(file).lent.has(r) && entry(file).labels?.own(r) === undefined)

/** 一段话里的引用印成什么：在这几份 PDF 里依次找，前一份没有的才看后一份。one 时只照其中一份，新旧编号不混在一句话里；哪一份都不全时才混着看。 */
export function usePrinted(docId: string, pdfs: (string | null | undefined)[], text: string, one = false): Map<string, string> {
  const list = [...new Set(pdfs)].filter((x): x is string => !!x)
  const refs = [...new Set(text.match(REFERENCE))]
  const key = [docId, one, ...list.map((x) => `${x}${kept(x)}`), ...refs].join(' ')
  const take = (out: Map<string, string>, file: PdfFile) => {
    const own = refs.map((r) => entry(file).labels?.own(r))
    const all = one && own.every((x) => x !== undefined)
    refs.forEach((r, i) => own[i] !== undefined && (all || !out.has(r)) && out.set(r, own[i]))
  }
  // 读过的当场就有
  const now = useMemo(() => {
    const out = new Map<string, string>()
    for (const sha of list) {
      if (out.size === refs.length) break
      const file = pdfAt(docId, sha)
      if (!file || !learned(file) || stale(file)) return null
      take(out, file)
    }
    return out
  }, [key])
  const [found, setFound] = useState<{ key: string; labels: Map<string, string> } | null>(null)
  useEffect(() => {
    if (now) return
    let live = true
    void (async () => {
      const out = new Map<string, string>()
      for (const sha of list) {
        if (!live || out.size === refs.length) break
        const file = await openPdf(docId, sha).catch(() => null)
        if (!file) continue
        await learn(file)
        take(out, file)
      }
      if (live) setFound({ key, labels: out })
    })()
    return () => void (live = false)
  }, [key])
  return now ?? (found?.key === key ? found.labels : waiting)
}
