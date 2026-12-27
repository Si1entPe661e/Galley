import { useEffect, useMemo, useState } from 'react'
import { closing } from '../shared/macros'
import { joinAccents, lcs, plainTex, uncommented, words } from '../shared/text'
import type { Numbers } from '../shared/types'
import { render } from './components/TexText'
import { written } from './formula'
import { type PdfFile, type TextIndex, openPdf, pdfAt } from './pdf'
import { get } from './state'

// 交叉引用与引文在一份 PDF 上印成什么。
// 编号在编译时留下的 .aux 里，这一份排的是几就是几；前面的“Fig.”、引文的括号和逗号，看页面上同一个命令是怎样印的。
// 没有 .aux 的（在别处排的、以前的版本），照着源码前后的字，从页面上读。

export const REFERENCE = /\\(?!href|hyperref|refstepcounter)[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}/g

interface Ref {
  /** 命令，带星号。 */
  name: string
  /** 方括号里的，例如页码。 */
  notes: string[]
  keys: string[]
  cites: boolean
}
function parsed(ref: string): Ref | null {
  const m = /^\\([a-zA-Z]+\*?)((?:\[[^\]]*\])*)\{([^{}]*)\}$/.exec(ref)
  return m && { name: m[1], notes: [...m[2].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1]), keys: m[3].split(',').map((k) => k.trim()).filter(Boolean), cites: /cite/i.test(m[1]) }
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
  /** 按编号重新排过，还是照源码的次序。 */
  sorts?: boolean
}

/** 编号里印出来的字；有的上标写成公式。 */
const said = (tex: string) =>
  render(tex.replace(/\$\^?\{?([^${}]*)\}?\$/g, '$1'))
    .map((x) => (typeof x === 'string' ? x : (x?.props.children ?? '')))
    .join('')
    .replace(/\s+(?=[.,])/g, '')
    .replace(/\s+/g, ' ')
    .trim()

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
    const plain = /\s/.test(c) ? (s.endsWith(' ') ? '' : ' ') : /["'`“”‘’´¨ˆ˜ˇ˘˙˝¸]/.test(c) ? '' : /[-‐‑‒–—−]/.test(c) ? '-' : c.normalize('NFKD').replace(/\p{M}/gu, '')
    for (const x of plain) s += x, at.push(i)
  }
  return { s, at }
}
/** 照字面比，字之间的空白可有可无。 */
const literal = (s: string) => [...folded(s).s.replace(/ /g, '')].map((c) => (c === '-' ? '-?' : c.replace(/[.*+?^${}()|[\]\\/]/, '\\$&'))).join(' ?')
const number = (n: string) => `(?<![\\p{L}\\d.])${literal(n)}(?!\\d)`

const WORD = String.raw`[\p{L}§]{1,20}\.? ?`
const NAMED = String.raw`(?:[\p{L}§]{1,20} )?${WORD}`
const NUMBER = String.raw`(?:[A-Z]{1,2}[.-])?\d+(?:[.-]\d+)*(?:\([a-z]\)|[a-z](?!\p{L}))?|[A-Z](?:\.\d+)*(?!\p{L})|[IVXL]+(?!\p{L})`
const JOIN = ' ?(?:, ?and|,|and|&|to|-) ?'
const AUTHOR = String.raw`(?:\p{Lu}[^\s()\[\]]*|\p{Ll}{1,3}\.?|&)`
/** 印的是标题，或者“3 on page 5”，不只是编号。 */
const wordy = ({ name }: Ref) => /^(?:name|full|title|v)ref/i.test(name)
/** 不知道编号时，一个引用大致的样子。 */
const loose = (r: Ref) => {
  if (wordy(r)) return '.{1,200}?'
  if (r.cites) return String.raw`(?:\[[^\[\]]{1,160}\]|\((?:[^()]|\([^()]*\)){1,300}\)|${AUTHOR}(?: ${AUTHOR}){0,12} ?[\[(][^()\[\]]{1,80}[\])]|\d+(?: ?[,-] ?\d+)*)`
  const one = String.raw`\(?(?:${NUMBER})\)?`
  return /^(?:eq|page|sub)?ref\*?$/.test(r.name) ? one : `(?:${NAMED})?${one}(?:${JOIN}(?:${NAMED})?${one})*`
}

/** 源码里的一处引用。 */
interface Spot {
  ref: string
  file: string
  at: number
}
const remembered = <K, V>(fn: (key: K) => V) => {
  const all = new Map<K, V>()
  return (key: K): V => (all.has(key) || all.set(key, fn(key)), all.get(key)!)
}

const EDGE = /\n\s*\n|\\(?:begin|end)\s*\{[^{}]*\}(?:\[[^\]]*\])?|\\item\b|\\(?:(?:sub)*section|chapter|paragraph|caption)\*?\s*(?:\[[^\]]*\]\s*)?\{|(?<!\\)&|\\\\/g

/** 一份 PDF 上各处引用印成了什么，用到时才读。lent 是这一份上没有的，从别的 PDF 读来。 */
export class Printed extends Map<string, string> {
  private spots: Spot[] | null = null
  private codes: Record<string, string>
  own = remembered((ref: string) => this.look(ref))

  constructor(private index: TextIndex | null, private numbers: Numbers | null, sources: Record<string, string>, readonly lent = new Map<string, string>()) {
    super()
    this.codes = Object.fromEntries(Object.entries(sources).map(([p, s]) => [p, uncommented(s.slice(Math.max(0, s.indexOf('\\begin{document}'))))]))
  }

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
    if (!values) return this.read(ref, r)?.text
    const [{ n }] = values
    if (/^(?:sub)?ref\*?$/.test(r.name)) return n
    if (r.name === 'eqref') return `(${n})`
    if (r.name === 'pageref') return this.numbers!.refs[r.keys[0]].page
    const seen = r.notes.length ? undefined : this.read(ref, r)
    return seen?.sure ? seen.text : (this.compose(r, values) ?? seen?.text)
  }

  private printed(r: Ref): Value[] | null {
    if (wordy(r)) return null
    const { name, keys, cites } = r
    const all = cites ? this.numbers?.cites : this.numbers?.refs
    const list = keys.map((k) => (name.startsWith('subref') && all?.[`sub@${k}`]) || all?.[k])
    return list.every((x) => !!x) ? list.map((x) => ({ n: said(x.n), by: said(('by' in x && x.by) || ''), year: said(('year' in x && x.year) || ''), kind: ('kind' in x && x.kind) || undefined })) : null
  }

  private all() {
    return (this.spots ??= Object.entries(this.codes).flatMap(([file, s]) => [...s.matchAll(REFERENCE)].map((m) => ({ ref: m[0], file, at: m.index }))))
  }

  /** 从页面上读；知道编号的，读到的要和它一致。sure 是分得清从哪里开始、到哪里为止。 */
  private read(ref: string, r: Ref): { text: string; sure: boolean } | undefined {
    const same = this.all().filter((s) => s.ref === ref)
    // 论文自己的命令，展开了才是它
    const list = same.length ? same : this.all().filter((s) => r.keys.every((k) => s.ref.includes(k)) && written(s.ref).includes(ref))
    const values = this.printed(r)
    const shaped = new RegExp(`^${loose(r)}$`, 'u')
    let spare: { text: string; sure: boolean } | undefined
    for (const s of list.slice(0, 8)) {
      const got = this.at(s, ref, r, !!values, (text) => (values ? !!this.style(text, r, values) : shaped.test(folded(text).s)))
      if (got?.sure) return got
      spare ??= got ?? undefined
    }
    return spare
  }

  /** 源码里这一处引用前后的字，不跨到别的段落；脚注印在别处，里外各算各的。 */
  private around({ ref, file, at }: Spot): { before: string; after: string } {
    const s = this.codes[file]
    const note = this.notes(file).findLast(([a, b]) => a <= at && at < b)
    const before = s.slice(Math.max(0, at - 1200, note?.[0] ?? 0), at)
    const after = s.slice(at + ref.length, Math.min(at + ref.length + 1200, note?.[1] ?? Infinity))
    const last = [...before.matchAll(EDGE)].at(-1)
    return { before: before.slice(last ? last.index + last[0].length : 0), after: after.split(EDGE, 1)[0] }
  }

  private notes = remembered((file: string) =>
    [...this.codes[file].matchAll(/\\(?:footnote(?:text)?|thanks)\s*(?:\[[^\]]*\]\s*)?(?=\{)/g)].map((m) => {
      const from = m.index + m[0].length
      return [from + 1, closing(this.codes[file], from) - 1]
    })
  )

  /** 比对源码与页面上的同一段，读出夹在前后两个词之间的。 */
  private at(spot: Spot, ref: string, r: Ref, known: boolean, fits: (text: string) => boolean): { text: string; sure: boolean } | null {
    const { index } = this
    if (!index) return null
    const place = this.around(spot)
    const [lead, rest] = written(spot.ref).split(ref, 2)
    // 太长的一段只看附近几句
    const before = (written(place.before) + lead).slice(-700)
    const tex = before + ref + (rest + written(place.after)).slice(0, 700)
    const own = words(plainTex(tex))
    const needle = own.map((w) => w.t)
    const hit = own.length > 2 ? index.span(needle, index.guess(needle)) : null
    if (!hit) return null
    const pair = new Map(lcs(needle, index.words.slice(hit.start, hit.end)).flatMap((j, i) => (j < 0 ? [] : [[own[i], j + hit.start]])))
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
      const [open, shut] = [this.pattern(head), this.pattern(whole || !p ? tail : tail.slice(0, 1 + tail.search(/[\p{L}\p{N}\\$]|$/u)))]
      if (there.length > 900 || open === null || shut === null) continue
      // 段首的引用前面没有字，名称只认一个词，不带上标题的
      const alone = whole && !/[\\$]/.test(`${head}${tail}`.replace(/\\[,;:! ]/g, ''))
      const fold = folded(there)
      const m = new RegExp(`${p ? '^ ?' : '(?<![\\p{L}\\p{N}])'}${open}(?<it>${alone ? '.+?' : p ? this.shape(r) : this.shape(r).replace(NAMED, WORD)}) ?${shut}${whole || !p ? ' ?$' : ''}`, 'du').exec(fold.s)
      const [x, y] = m?.indices!.groups!.it ?? [0, 0]
      const found = y > x && joinAccents(there.slice(fold.at[x], fold.at[y - 1] + 1).replace(/\s+/g, ' ').trim())
      if (found && /[\p{L}\p{N}]/u.test(found) && found.length < 400 && fits(found)) return { text: found, sure: whole || (known && !!p) }
    }
    return null
  }

  /** 夹在中间的别的字：标点照字面，别的引用照它的样子，公式一类不论；不论的太多就不比了。 */
  private pattern(tex: string): string | null {
    const out: string[] = []
    const any = '.{0,80}?'
    const plain = (s: string) => {
      for (const x of render(s)) {
        const text = typeof x === 'string' ? x : x?.props.className !== 'command' && x?.props.children
        const one = x === null ? '' : typeof text === 'string' ? literal(text) : any
        if (one && !(one === any && out.at(-1) === any)) out.push(one)
      }
    }
    let at = 0
    for (const m of tex.matchAll(REFERENCE)) {
      plain(tex.slice(at, m.index))
      out.push(this.shape(parsed(m[0])!))
      at = m.index + m[0].length
    }
    plain(tex.slice(at))
    return out.filter((x) => x === any).length > 2 ? null : out.map((x) => `${x} ?`).join('')
  }

  /** 一个引用在页面上大致的样子；知道编号的就照编号。 */
  private shape(r: Ref): string {
    const values = r.notes.length ? null : this.printed(r)
    if (!values) return loose(r)
    const one = `(?:${values.flatMap((v) => (r.cites ? [v.by && literal(v.by), v.year && `${literal(v.year.replace(/[a-z]$/, ''))}[a-z]?`, number(v.n)] : [number(v.n)])).filter(Boolean).join('|')})`
    return r.cites ? `(?:[\\[(] ?)?${one}(?:(?:[ ,;&()\\[\\]-]|and )*${one})*(?: ?[\\])])?` : `(?:${NAMED})?\\(?${one}\\)?(?:${JOIN}(?:${NAMED})?\\(?${one}\\)?)*`
  }

  /** 印出来的这几个字是照什么格式排的；和编号对不上时为空。 */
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
    for (const v of values) {
      const by = r.cites && v.by ? seek(literal(v.by), 0) : null
      const year = r.cites && v.year ? seek(`${literal(v.year.replace(/[a-z]$/, ''))}(?:[a-z](?![a-z]))?`, by?.to ?? 0, by ? 12 : Infinity) : null
      const n = year ? null : seek(number(v.n), by?.to ?? 0, by ? 12 : Infinity)
      const end = year ?? n
      const at = by ?? end
      if (!at) {
        // 同一个作者的只再写年份，连着的几条只写两头
        if (r.cites ? /\d\s*[-–]\s*\d/.test(text) || !!v.year : /\d\s*(?:to|[-–])\s*\D{0,6}\d/.test(text)) continue
        return null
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
      else if (!r.cites && text[f.from - 1] === '(' && shut === ')') (f.item = ['(', ...f.item, ')']), f.from--, f.to++
    }
    const seps = found.slice(1).map((f, i) => text.slice(found[i].to, f.from))
    const [open, close] = [text.slice(0, found[0].from), text.slice(found.at(-1)!.to)]
    const [head, foot, between] = r.cites
      ? [/^[\[(]?\s*$/, /^\s*[\])]?$/, /^[\s,;&–-]*(?:and\s*)?$/]
      : [/^(?:[\p{L}§][\p{L}.§]*\s*){0,3}\(?$/u, /^\)?$/, /^[\s,&–-]*(?:(?:and|to)\s*)?(?:\p{L}[\p{L}.]*\s*)?$/u]
    if (!head.test(open) || !foot.test(close) || !seps.every((x) => between.test(x)) || (r.cites && !!open.trim() !== !!close.trim())) return null
    const dash = seps.find((x) => /^\s*(?:to|[-–])\s*$/.test(x))
    const joins = seps.filter((x) => x !== dash)
    const mid = joins.find((x, i) => i < joins.length - 1 || !/\p{L}|&/u.test(x))
    return { open, item: found[0].item, close, mid, last: joins.at(-1), dash, many: values.length > 1, sorts: !kept || (sorted(values).every((v, i) => v === values[i]) ? undefined : false) }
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
      const seen = this.read(ref, r)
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
      const style = { ...base, ...(name === r.name ? {} : adapted(base, r.name)) }
      // 没有记下作者或年份的，只有编号
      if (values.some((v) => (style.item.includes('S') && !v.by) || (style.item.includes('Y') && !v.year))) Object.assign(style, { open: '[', item: ['N'], close: ']' })
      const mid = several?.mid ?? (style.item.includes('Y') ? '; ' : ', ')
      return filled({ ...style, mid, last: several?.last ?? mid, dash: several?.dash, sorts: several?.sorts }, values, r.notes)
    }
  }

  /** 几张图、几张表一类，前面带着名称。 */
  private named(name: string, kind: string | undefined, values: Value[]): string {
    const many = values.length > 1
    const { one, several } = this.styles(name, kind)
    const style = (many ? several : one) ?? one ?? several ?? { open: kind ? `${kind[0].toUpperCase()}${kind.slice(1)} ` : '', item: kind === 'equation' ? ['(', 'N', ')'] : ['N'], close: '', many: false }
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
function filled({ open, item, close, mid, last, dash, sorts }: Style, values: Value[], notes: string[] = []): string {
  const write = (v: Value) => item.map((x) => (x === 'N' ? v.n : x === 'S' ? v.by : x === 'Y' ? v.year : x)).join('')
  const list = sorts ? sorted(values) : values
  const [stem, end] = [(v: Value) => v.n.replace(/\d+$/, ''), (v: Value) => Number(/\d+$/.exec(v.n)?.[0])]
  const follows = (i: number) => stem(list[i]) === stem(list[i - 1]) && end(list[i]) === end(list[i - 1]) + 1
  let body = ''
  for (let i = 0; i < list.length; i++) {
    // 连着三条以上的写成一段
    let e = i
    while (dash && !item.includes('S') && e + 1 < list.length && follows(e + 1)) e++
    if (e < i + 2) e = i
    // 同一个作者的只再写年份
    if (i && item[0] === 'S' && item.length > 1 && list[i].by === list[i - 1].by) body = body.replace(/[\])]?$/, `, ${item.includes('Y') ? list[i].year : list[i].n}$&`)
    else body += (i ? (e < list.length - 1 ? mid : last) : '') + write(list[i]) + (e > i ? dash + write(list[e]) : '')
    i = e
  }
  const out = open + body + close
  const [pre, post] = (notes.length > 1 ? notes : ['', notes[0] ?? '']).map(said)
  const noted = !post ? out : /[\])]$/.test(out) ? `${out.slice(0, -1)}, ${post}${out.slice(-1)}` : `${out}, ${post}`
  return !pre ? noted : /[\[(]/.test(noted) ? noted.replace(/[\[(]/, `$&${pre} `) : `${pre} ${noted}`
}

/** 还没有读出来时都是省略号，不露出代号。 */
const waiting = new (class extends Map<string, string> {
  override has = () => true
  override get = () => '…'
})()

const known = new WeakMap<PdfFile, { labels: Map<string, string>; lent: Map<string, string>; done?: Promise<void>; sure?: boolean }>()
const entry = (file: PdfFile) => known.get(file) ?? known.set(file, { labels: waiting, lent: new Map() }).get(file)!
/** 这份 PDF 的编号存下来了。原稿的要等后台编译完。 */
const kept = (sha: string) => !!get().doc?.versions.some((v) => [v, ...Object.values(v.builds)].some((x) => x.pdf === sha && x.numbers))

/** 交叉引用与引文在这份 PDF 上印成了什么。先等 learn 读好。 */
export const labelsOf = (file: PdfFile): Map<string, string> => entry(file).labels
/** 读过了。 */
export const learned = (file: PdfFile) => labelsOf(file) !== waiting
/** 只从页面上读过，后来编号存下来了，要再读一次。 */
export const stale = (file: PdfFile) => !entry(file).sure && kept(file.sha)

export function learn(file: PdfFile): Promise<void> {
  const own = entry(file)
  if (own.done && !stale(file)) return own.done
  own.sure = kept(file.sha)
  return (own.done = Promise.all([file.index.catch(() => null), window.api.numbers(file.docId, file.sha).catch(() => null)]).then(([index, r]) => void (own.labels = new Printed(index, r?.numbers ?? null, r?.texts ?? {}, own.lent))))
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

/** 一段话里的引用印成什么：在这几份 PDF 里依次找，前一份没有的才看后一份。 */
export function usePrinted(docId: string, pdfs: (string | null | undefined)[], text: string): Map<string, string> {
  const list = [...new Set(pdfs)].filter((x): x is string => !!x)
  const refs = [...new Set(text.match(REFERENCE))]
  const key = [docId, ...list.map((x) => `${x}${kept(x)}`), ...refs].join(' ')
  const take = (out: Map<string, string>, file: PdfFile) => refs.forEach((r) => !out.has(r) && labelsOf(file).has(r) && out.set(r, labelsOf(file).get(r)!))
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
