import { focus, fragment, scopeOf, separate } from '../shared/context'
import { FOOTNOTE, MATH, align, everywhere, once, plainTex, uncommented, words } from '../shared/text'
import { textRects } from '../shared/sticky'
import { PLAIN, called, defines, heading, noteChoice, noteParts, pictured } from '../shared/looks'
import { cellsIn, tablesIn } from '../shared/tables'
import { group } from '../shared/tex'
import type { Passage } from '../shared/trim'
import type { Change, Doc, Rect, Version } from '../shared/types'
import { asPrinted, unfolded, written } from './formula'
import { both, strays } from './boxes'
import { around } from './printed'
import { type Hint, type PdfFile, type Region, type Spot, type TextIndex, besides, cutBetween, enclose, lined, pageOf, rectsToRegions, regionsToRects, rowsIn, snap } from './pdf'
import { type Side, basis, versionOf } from './state'
import { cutOf, gone, refute } from './sound'
import { tableRegions } from './tables'
import { projected, rotatedLabel } from './turned'

export { PLAIN }

const FLOAT = /\\begin\{((?:sideways|wrap|long)?table\*?|threeparttable)\}[^]*?\\end\{\1\}/g
/** 在这几处切开的一段。 */
const cutAt = (from: number, to: number, at: number[]) => {
  const all = [from, ...at.filter((x) => x > from && x < to).sort((a, b) => a - b), to]
  return all.slice(1).map((end, i) => [all[i], end])
}

/** 源码里的一段（从这处修改的开头量起）在 SyncTeX 里印在哪里，前后写着什么。 */
type Ask = (from: number, to: number) => Promise<Hint>

/** 含有整张表格的一段：表格按页面上的横线认，表前表后的文字另找。 */
async function aroundTables(file: PdfFile, text: string, near: number | undefined, ask: Ask): Promise<Region[] | null> {
  const tables = tablesIn(text)
  if (!tables.length) return null
  const seen = (await Promise.all(tables.map(async (t) => tableRegions(file, t, near, (await ask(t.start, t.end)).at)))).flat()
  if (!seen.length) return null
  const index = await file.index
  const pages = new Set(seen.map((r) => r.page))
  const far = (r: Region) => [...pages].every((p) => Math.abs(p - r.page) > 2)
  // 没有源码位置时，题注和表注就在表格的上面或下面
  const beside = regionsToRects(seen).map((r) => ({ ...r, y: r.y - 0.06, h: r.h + 0.12 }))
  const floats = [...text.matchAll(FLOAT)].map((m) => [m.index, m.index + m[0].length])
  let at = 0
  for (const t of [...tables, { start: text.length, end: text.length }]) {
    for (const [from, to] of cutAt(at, t.start, floats.flat())) {
      // 浮动体放在哪里、多宽，不印出来
      const said = text.slice(from, to).replace(/^\\begin\{[^{}]*\}(?:\[[^\]]*\]|\{[^{}]*\})*/, '')
      const list = words(plainTex(said))
      // 只有数字的，像行距设成多少，到处都碰得上
      if (!list.some((w) => /\p{L}/u.test(w.t))) continue
      const hint = await ask(from, to)
      // 题注和表注跟着表格；正文可能和浮动的表格不在一页，字少的要在源码位置说的那页
      const loose = !floats.some(([a, b]) => from >= a && to <= b)
      const long = loose && list.length > 12
      const own = { ...hint, at: hint.at!.length || long ? hint.at : beside }
      const fits = (r: Region) => pages.has(r.page) || (long ? !far(r) : loose && hint.at!.some((h) => h.page === r.page))
      seen.push(...(index.findTex(asPrinted(said), seen[0].page, /\\caption/.test(said), false, own) ?? few(index, said, seen[0].page, true, own) ?? []).filter(fits))
    }
    at = t.end
  }
  return seen.sort((a, b) => a.page - b.page)
}

/** 只有一两个词的，全文里到处都有，要一字不差，并且靠源码位置和前后的文字认；整块换掉的，连同印在一起的编号。 */
function few(index: TextIndex, tex: string, near: number | undefined, whole: boolean, hint: Hint): Region[] | null {
  const own = words(plainTex(tex)).map((w) => w.t)
  // 只有数字的到处都有，照字母对
  if (own.length > 2 || !own.some((w) => /\p{L}/u.test(w))) return null
  const row = hint.at?.find((r) => { const there = index.held([r]).map((i) => index.words[i]); return there.length < own.length + 4 && own.every((w) => there.includes(w)) })
  if (whole && row) return rectsToRegions([row])
  if (heading(tex) && !row && hint.at?.length === 1) {
    const title = index.within(rectsToRegions(hint.at), own)
    if (title) return title
  }
  const hit = index.span(own, near, 0.99, hint)
  return hit && hit.end - hit.start <= own.length ? index.strip(index.edge(hit.start), index.edge(hit.end - 1, true)) : null
}

/** 作者栏的单位编号常连在姓后面，不能因此选到正文里同名的地方。 */
function author(index: TextIndex, full: string, start: number, text: string) {
  const at = full.lastIndexOf('\\author', start)
  if (at < 0 || !full.startsWith(text, start)) return null
  const arg = group(full, group(full, at + 7, '[]')?.end ?? at + 7)
  if (!arg || start + text.length > arg.end) return null
  const name = start === at && start + text.length === arg.end ? arg.text : start > arg.start ? text : ''
  // 带作者注的一串姓名，单位上标也按紧挨着姓的数字对。
  if (/\\thanks\b/.test(name) && /\$\^/.test(name)) return index.findTex(asPrinted(text.replace(/\$\^([^$]*)\$/g, '$1')), 1)
  if (!/^[\p{L}\p{M}\s~.'’-]+$/u.test(name)) return null
  const own = words(name).map((w) => w.t)
  if (own.length < 2) return null
  const first = index.wordsOn(1).map((w) => w.replace(/\d+$/, ''))
  const i = once(first, own.length).get(own.join(' '))
  if (i === undefined || i < 0) return null
  const last = i + own.length - 1
  if (index.words[last] === first[last] || own.slice(0, -1).some((w, k) => index.words[i + k] !== w)) return null
  return index.strip(index.edge(i), index.cut(last, first[last].length))
}

/** 源码位置得出的范围里没有几个字对得上，多半指到了别处。 */
function astray(index: TextIndex, tex: string, regions: Region[]): boolean {
  // 公式里的字母到处都有，不算
  const real = (w: string) => w.length > 2 || /\p{Script=Han}/u.test(w)
  const own = new Set(words(plainTex(tex)).map((w) => w.t).filter(real))
  const there = regions.flatMap((r) => index.inside(r)).map((i) => index.words[i]).filter(real)
  return own.size >= 8 && there.length >= 8 && there.filter((w) => own.has(w)).length < 0.3 * there.length
}

const GREEK = new Map('alpha α beta β gamma γ delta δ epsilon ε varepsilon ε zeta ζ eta η theta θ vartheta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ varrho ρ sigma σ varsigma σ tau τ upsilon υ phi φ varphi φ chi χ psi ψ omega ω'.match(/(\w+) (\S)/g)!.map((s) => s.split(' ') as [string, string]))
/** 一条公式印出来的字母和数字。 */
const signs = (tex: string) =>
  unfolded(tex.replace(/(?<!\\)%[^\n]*/g, ''))
    .replace(/\\(?:label|tag|[a-z]*ref|cite\w*|begin|end|[hv]space|color)\*?\s*(?:\[[^\]]*\])?\{[^{}]*\}/g, ' ')
    .replace(/\\([a-zA-Z]+)/g, (_, n: string) => GREEK.get(n.toLowerCase()) ?? (/^(?:log|ln|exp|max|min|sup|inf|lim|sin|cos|tan|det|dim|arg|argmax|argmin|Pr)$/.test(n) ? n : ' '))
const letters = (s: string) => [...s.normalize('NFKD').toLowerCase().replace(/ς/g, 'σ').replace(/ϵ/g, 'ε').replace(/[^\p{L}\p{N}]/gu, '')]
/** 两处的字母和数字有多大一部分相同，不论先后；太短的分不出来。 */
function alike(a: string[], b: string[], least = 5): number | null {
  return a.length < least ? null : (2 * common(a, b)) / (a.length + b.length)
}
function common(a: string[], b: string[]): number {
  const left = [...b]
  return a.filter((c) => { const i = left.indexOf(c); return i >= 0 && left.splice(i, 1) }).length
}
const lettersIn = (index: TextIndex, rs: Region[]) => letters(rs.flatMap((r) => index.inside(r)).map((i) => index.words[i]).join(''))

/** 印着的字是不是这条公式：字母和数字有多大一部分相同，不到 least 个的分不出来。 */
export const resembling = (tex: string, said: string, least?: number) => alike(letters(signs(tex)), letters(said), least)

/** 从旁边 a 变成 b 时少了的字，大多是框里从 x 变成 y 时多出来的：同一句话，两边切在不同的地方。旁边另一条公式也改了的不算。 */
export function crossed([a, b]: [string, string], [x, y]: [string, string]): boolean {
  const less = (p: string, q: string) => { const left = letters(q); return letters(p).filter((c) => { const i = left.indexOf(c); return i < 0 || !left.splice(i, 1) }) }
  const gone = less(a, b)
  return gone.length > 0 && common(gone, less(y, x)) >= 0.7 * gone.length
}

/** 源码位置只记着公式里的分式、根号一类，开头末尾的几个字常漏在外面：这几行上还有别的字，大多是公式里还没有找到的字母，也是它的。 */
async function filled(file: PdfFile, tex: string, regions: Region[]): Promise<Region[]> {
  const [index, said] = [await file.index, letters(signs(tex))]
  let out = regions
  for (const [k, { page, lines }] of regions.entries()) {
    const l = lines.reduce(both)
    const { near } = await besides(file, { page, lines: [l] })
    for (const side of [near.filter((it) => it.x < l.x0), near.filter((it) => it.x >= l.x0)]) {
      if (!side.length) continue
      const more = out.with(k, { page, lines: [side.map((it) => ({ x0: it.x, x1: it.x + it.w, y0: it.y, y1: it.y + it.h })).reduce(both, out[k].lines.reduce(both))] })
      const [was, now] = [lettersIn(index, out), lettersIn(index, more)]
      if (common(said, now) - common(said, was) >= 0.7 * (now.length - was.length)) out = more
    }
  }
  return out
}

/** 表体作为一个参数排版时，各行都记在同一处。相同的一行印了几次、写了几次，两边数得齐才按顺序认。 */
function repeatedRow(index: TextIndex, at: Rect[], full: string, start: number, text: string): Region[] | null {
  if (!at.length || !/(?<!\\)&/.test(text)) return null
  const table = tablesIn(full).find(({ body: [a, b] }) => start >= a && start + text.trimEnd().length <= b)
  if (!table) return null
  const key = (s: string) => words(plainTex(cellsIn(s).join(' '))).map((w) => w.t)
  const needle = key(text)
  if (needle.length < 3) return null
  const [a, b] = table.body
  const hits = everywhere(needle, key(full.slice(a, b)), 1).filter((m) => m.end - m.start === needle.length)
  if (hits.length < 2) return null
  const n = key(full.slice(a, start)).length
  const which = hits.findIndex((m) => m.start === n)
  return which < 0 ? null : index.within(rectsToRegions(at), needle, { which, total: hits.length })
}

type Line = Region['lines'][number]
/** 词对不上的，在源码位置说的那几行里逐个字母地对：算法或表格的一行，公式的一截。 */
function spelled(index: TextIndex, tex: string, at: Rect[], { before = '', after = '' }: Hint): Region[] | null {
  const own = letters(signs(tex))
  const there = index.held(at).flatMap((i) => letters(index.words[i]).map((c) => ({ c, i })))
  if (own.length < 2 || !there.length) return null
  const list = there.map((x) => x.c)
  // 一样的几处看前后的字母
  const [head, tail] = [letters(signs(before)).slice(-12), letters(signs(after)).slice(0, 12)]
  const beside = (s: string[], from: number, to: number) => (s.length ? (align(s, list, Math.max(0, from), Math.min(list.length, to))?.ratio ?? 0) : 0)
  const hits = everywhere(own, list, 0.6).map((m) => ({ m, n: m.ratio + 0.15 * beside(head, m.start - 16, m.start) + 0.15 * beside(tail, m.end, m.end + 16) }))
  if (!hits.length) return null
  const { start, end } = hits.reduce((a, b) => (b.n > a.n ? b : a)).m
  // 两头的等号、括号一类也是它的
  const edges = [/^[^\p{L}\p{N}]*/u, /[^\p{L}\p{N}]*$/u].map((r) => signs(tex).replace(/\\[{}]/g, '|').replace(/\\[^a-zA-Z]|[\s{}$^_&~]/g, '').match(r)![0].length)
  const past = ({ page, c }: Spot, n: number, step: 1 | -1): Spot => {
    const said = index.pages[page].text
    for (let k = step > 0 ? c : c - 1; n > 0 && said[k] && !/[\p{L}\p{N}]/u.test(said[k]); k += step) if (said[k].trim()) n--, (c = step > 0 ? k + 1 : k)
    return { page, c }
  }
  // 上下标、分子分母各自成一截，挨着的并成一块；从左边另起的是下一行
  const touch = (a: Line, b: Line) => b.x0 > a.x0 - 0.02 && b.x0 < a.x1 + 0.05 && b.y0 < a.y1 + 0.005 && b.y1 > a.y0 - 0.005
  // 换了页的，页脚和页眉夹在中间，一页一页地框
  const ids = there.slice(start, end).map((x) => x.i)
  const pages = ids.reduce<number[][]>((out, i) => (out.length && index.edge(out.at(-1)![0]).page === index.edge(i).page ? out.at(-1)!.push(i) : out.push([i]), out), [])
  const out = pages.flatMap((p, n) => index.strip(past(index.edge(p[0]), n ? 0 : edges[0], -1), past(index.edge(p.at(-1)!, true), n < pages.length - 1 ? 0 : edges[1], 1))).map(({ page, lines }) => {
    const rows: Line[] = []
    for (const l of lines.filter((l) => l.x1 > l.x0)) {
      rows.push(l)
      while (rows.length > 1 && touch(rows.at(-2)!, rows.at(-1)!)) {
        const [a, b] = rows.splice(-2)
        rows.push({ x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y0: Math.min(a.y0, b.y0), y1: Math.max(a.y1, b.y1) })
      }
    }
    // 大括号在 PDF 里可能高出一行。合并后连别行的字也圈住了，才用源码位置限制高度。
    const here = at.filter((r) => r.page === page)
    const top = Math.min(...here.map((r) => r.y)), bottom = Math.max(...here.map((r) => r.y + r.h))
    for (const l of rows) {
      if (l.y1 <= top || l.y0 >= bottom || (l.y0 >= top && l.y1 <= bottom)) continue
      if (index.inside({ page, lines: [l] }).some((i) => i < there[start].i || i > there[end - 1].i)) {
        l.y0 = Math.max(l.y0, top)
        l.y1 = Math.min(l.y1, bottom)
      }
    }
    return { page, lines: rows }
  }).filter((r) => r.lines.length)
  return out.length ? out : null
}

type Shift = { page: number; x: number; y: number }
const shifted = (r: Rect, by: Shift | null) => (by ? { ...r, page: r.page + by.page, x: r.x + by.x, y: r.y + by.y } : r)

/** 打开的 PDF 和重新排的可能差几行：拿旁边的几行正文，比它们实际印在哪里、源码位置说在哪里。有一行对得上就没有差，两行说的一样才算差。中间隔着插图时各行差得不一样多，公式就挑挪过去以后字母对得最齐的，fits 是对齐了多少。 */
async function drift(index: TextIndex, whole: string, from: number, to: number, near: number | undefined, source: (from: number, to: number) => Promise<Rect[]>, fits: (by: Shift | null) => number | null): Promise<Shift | null> {
  const rows = [...whole.matchAll(/[^\n]+/g)].map((m) => ({ at: m.index, end: m.index + m[0].length, text: m[0] }))
  const prose = (l: { text: string }) => !/\\(?:begin|end|item|caption|[a-zA-Z]*section|\[|\])|\$\$|(?<!\\)&/.test(l.text) && words(plainTex(l.text)).filter((w) => w.t.length > 2).length > 5
  const notes = [...whole.matchAll(FOOTNOTE)].map((m) => [m.index, m.index + m[0].length])
  const [below, above] = [rows.filter((l) => l.at >= to && l.at < to + 2500), rows.filter((l) => l.end <= from && l.end > from - 2500).reverse()].map((ls) => ls.filter((l) => prose(l) && !notes.some(([a, b]) => l.at < b && l.end > a)).slice(0, 3))
  const told: Shift[] = []
  const agree = (a: Shift, b: Shift) => a.page === b.page && Math.abs(a.x - b.x) < 0.02 && Math.abs(a.y - b.y) < 0.006
  const zero = { page: 0, x: 0, y: 0 }
  const signed = fits(null) !== null
  for (const l of [below[0], above[0], ...below.slice(1), ...above.slice(1)]) {
    if (!l) continue
    const hit = index.span(words(plainTex(l.text)).slice(0, 12).map((w) => w.t), near, 0.8)
    if (!hit) continue
    const [there] = index.strip(index.edge(hit.start), index.edge(hit.start, true))
    if (!there) continue
    const [line] = there.lines
    // 先记着的是这一句的头一行；上下标一类的另有自己的小块
    const said = (await source(l.at, l.end)).find((r) => r.h < 1.8 * (line.y1 - line.y0) && r.w > 0.1)
    if (!said) continue
    // 换了一栏的，左右也差着；缩进差一点不算
    const [page, x, y] = [there.page - said.page, Math.abs(line.x0 - said.x) > 0.2 ? line.x0 - said.x : 0, line.y1 - said.y - said.h]
    const by = !page && !x && Math.abs(y) <= 0.006 ? zero : { page, x, y }
    if (!signed && by === zero) return null
    if (!signed && told.some((t) => agree(t, by))) return by
    told.push(by)
    // 上面和下面的都对得上，中间的也没有差
    if (told.length === 2 && told.every((t) => t === zero)) return null
  }
  if (!signed) return null
  const all = [...told, zero].map((by) => ({ by, n: fits(by)!, near: told.filter((t) => agree(t, by)).length }))
  const best = all.sort((a, b) => b.n + 0.04 * b.near - a.n - 0.04 * a.near)[0]
  if (best.n > 0.8) return best.by === zero ? null : best.by
  // 差在段落中间的，旁边几行都说不准：在这一页上下找字母对得最齐的地方，取离得最近的
  // 挪过去那里没有字的，是换了页：到下一页的开头、上一页的末尾找
  const over = told.filter((t) => t.y && fits(t) === 0).map((t) => ({ ...t, page: t.page + Math.sign(t.y) }))
  const across = [...told, zero, ...over].filter((t, i, all) => all.findIndex((o) => o.page === t.page && Math.abs(o.x - t.x) < 0.02) === i)
  const scan = across.flatMap(({ page, x }) => Array.from({ length: 361 }, (_, i) => ({ page, x, y: (i - 180) / 200 })).map((by) => ({ by, n: fits(by)!, far: Math.min(...[...told, zero].map((t) => (t.page === page ? Math.abs(t.y - by.y) : 1 + Math.sign(page - t.page) * by.y))) })))
  const top = Math.max(...scan.map((x) => x.n))
  if (top > 0.75 && top > best.n + 0.1) {
    const [at] = scan.filter((x) => x.n > top - 0.03).sort((a, b) => a.far - b.far)
    // 上下挪一点都对得上，取中间
    const same = scan.filter((x) => x.by.page === at.by.page && x.by.x === at.by.x && x.n > top - 0.03 && Math.abs(x.by.y - at.by.y) < 0.02)
    return { ...at.by, y: (same[0].by.y + same.at(-1)!.by.y) / 2 }
  }
  if (best.n > 0.6) return best.by === zero ? null : best.by
  // 字母太少，看不出来：离得最近、又有两行都这么说的
  const sure = told.find((t) => told.filter((x) => agree(t, x)).length > 1)
  return sure && sure !== zero ? sure : null
}

const tokensOf = (file: string, text: string) => (file === PLAIN ? words(text).map((w) => w.t) : null)

/** 另起一行的公式；DISPLAY 是整段就是一条的。 */
const APART = /\\begin\s*\{(?:equation|align|gather|multline|eqnarray|displaymath|flalign|alignat)\*?\}|(?<!\\)\\\[|\$\$/
export const DISPLAY = new RegExp(`^\\s*(?:${APART.source})`)

const GRAPHICS = /\\includegraphics\*?\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}/g
/** 整段说的就是图，不是夹着图的正文。 */
const FRAMED = /^\s*(?:%[^\n]*\n\s*)*\\(?:begin\s*\{(?:[a-zA-Z]*figure|sub|minipage|center|landscape)|includegraphics|centering|[hv]space|resizebox|scalebox|adjustbox|rotatebox|setlength)/

/** 留在页面里的部分。图按原来的大小记的，会伸到页面外面，有别的就不要它。 */
function onPage(rects: Rect[]): Rect[] {
  const good = rects.filter((r) => r.x > -0.02 && r.y > -0.02 && r.x + r.w < 1.02 && r.y + r.h < 1.02)
  if (good.length) return good
  return rects.flatMap((r) => {
    const [x, y] = [Math.max(0, r.x), Math.max(0, r.y)]
    const [w, h] = [Math.min(1, r.x + r.w) - x, Math.min(1, r.y + r.h) - y]
    return w > 0 && h > 0 ? [{ ...r, x, y, w, h }] : []
  })
}

/** 图的下边不切到挨着它的图注，也不切掉图里最下面的字。 */
function trimmed(p: Rect, index: TextIndex): Rect {
  const cut = index.pages[p.page - 1].level.filter((it) => it.str.trim() && it.y < p.y + p.h - 0.0005 && it.y + it.h > p.y + p.h && it.y > p.y + 0.6 * p.h && it.x < p.x + p.w && it.x + it.w > p.x)
  const [own, other] = [cut.filter((it) => inner(it, p)), cut.filter((it) => !inner(it, p))]
  if (other.length) return { ...p, h: Math.min(...other.map((it) => it.y)) - p.y }
  return own.length ? { ...p, h: Math.max(...own.map((it) => it.y + it.h)) - p.y } : p
}
/** 大半在图里面的短标注。 */
const inner = (it: { x: number; y: number; w: number; h: number }, p: Rect) => p.y + p.h - it.y > 0.5 * it.h && it.x > p.x - 0.005 && it.x + it.w < p.x + p.w + 0.005 && it.w < 0.4 * p.w

/** 前面只有“注：”“Notes:”一类的，连着它一起。 */
const LEAD = /(?:^|\s)([\p{L}]{1,8}[.:：]\s*)$/u

/** 图表里删掉的那几句在旧稿上的位置；有一句找不到就没有。 */
async function trimmedAt(file: PdfFile, cut: Passage[], near: number | undefined, ask: Ask): Promise<Region[] | null> {
  const index = await file.index
  const out: Region[] = []
  for (const { at, text } of cut) {
    const found = index.findTex(asPrinted(text), near, false, false, await ask(at, at + text.length))
    if (!found?.length) return null
    const own = await snap(file, found).catch(() => found)
    const l = own[0].lines[0]
    const items = index.pages[own[0].page - 1].level.filter((it) => it.str.trim() && Math.abs(it.y + it.h / 2 - (l.y0 + l.y1) / 2) < 0.4 * (l.y1 - l.y0) && it.x < l.x0 - 0.002).sort((a, b) => a.x - b.x)
    // 同一行前面的字：每个字占多宽是估的，只要它自己成一截
    const before = items.map((it) => (it.x + it.w > l.x0 + 0.002 ? it.str.slice(0, Math.round((it.str.length * (l.x0 - it.x)) / it.w)) : it.str)).join('')
    if (items.length && LEAD.test(before) && before.trim().length < 10) own[0] = { ...own[0], lines: [{ ...l, x0: items[0].x }, ...own[0].lines.slice(1)] }
    out.push(...own)
  }
  return out
}

/** 一块命令、一段话在这里开始或结束：空行、括号的里外、行首的命令。 */
const OPENED = /(?:^|\n\s*\n|\{|\\[a-zA-Z]+\*?(?:\{[^{}]*\})*)\s*$/
const CLOSED = /^\s*(?:$|\n\s*\n|\}|\\(?!\(|(?:text|emph|math)[a-z]*\b|[a-zA-Z]*(?:cite|ref)))/

/** 删掉以后接着的地方：同一段话里后一句的前面；后面没有了，就在前一句的后面。 */
async function seam(index: TextIndex, full: string, start: number, end: number, near: number | undefined, ask: Ask): Promise<Region[] | null> {
  // 注释不印，后面跟着它的也是段末
  const tidy = (s: string) => s.replace(/(?<!\\)%[^\n]*(?:\n[ \t]*(?=%))?/g, (m) => ' '.repeat(m.length))
  const lead = tidy(full.slice(full.lastIndexOf('\n', Math.max(0, start - 500)) + 1, start))
  const rest = tidy(full.slice(end, end + 500))
  const before = async () => {
    const own = lead.split(/\n\s*\n/).findLast((s) => s.trim())?.trimEnd() ?? ''
    const last = words(plainTex(own)).at(-12)?.s ?? 0
    // 不从公式的中间切开
    const from = [...own.matchAll(MATH)].find((m) => m.index < last && m.index + m[0].length > last)?.index ?? last
    const to = lead.trimEnd().length - lead.length
    const hint = await ask(to - (own.length - from), to)
    const found = index.findTex(asPrinted(own.slice(from)), near, false, false, hint)?.at(-1) ?? rectsToRegions(hint.at!.toSorted((a, b) => a.page - b.page || a.y + a.h - b.y - b.h || a.x + a.w - b.x - b.w)).at(-1)
    const l = found?.lines.at(-1)
    return l ? [{ page: found!.page, lines: [{ ...l, x0: l.x1 + 0.003, x1: l.x1 + 0.006 }] }] : null
  }
  const after = async () => {
    const own = rest.split(/\n\s*\n/).find((s) => s.trim()) ?? ''
    const [from, to] = [rest.indexOf(own), Math.min(own.length, words(plainTex(own))[24]?.s ?? Infinity)]
    const [found] = index.findTex(asPrinted(own.slice(0, to)), near, false, false, await ask(end - start + from, end - start + from + to)) ?? []
    const l = found?.lines[0]
    return l ? [{ page: found.page, lines: [{ ...l, x0: l.x0 - 0.007, x1: l.x0 - 0.004 }] }] : null
  }
  return CLOSED.test(rest) && !OPENED.test(lead) ? ((await before()) ?? (await after())) : ((await after()) ?? (await before()))
}

/** 同一页上的几块：挨着的并在一起，隔着别的字或在另一栏的各是一块。 */
function gathered(index: TextIndex, rects: Rect[]): Region[] {
  const out: Rect[] = []
  const own = new Set(index.held(rects))
  for (const r of [...rects].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)) {
    const joined = (o: Rect) => { const [x, y] = [Math.min(o.x, r.x), Math.min(o.y, r.y)]; return { page: r.page, x, y, w: Math.max(o.x + o.w, r.x + r.w) - x, h: Math.max(o.y + o.h, r.y + r.h) - y } }
    const i = out.findIndex((o) => o.page === r.page && r.y < o.y + o.h + 0.03 && index.held([joined(o)]).every((w) => own.has(w)))
    if (i < 0) out.push({ ...r })
    else out[i] = joined(out[i])
  }
  return rectsToRegions(out)
}

/** 找到以后取整块的外框；整块删掉的，新版上只标一条接续处。 */
const boxed = (c: Change, whole: boolean, printed: unknown) => pictured(c) && !noteParts(c) && (whole || !cutOf(c)) && (!!printed || !gone(c))

/** 同一处修改印在不同地方，标新字时也要分开对词。 */
export const separateText = new WeakMap<Region[], { original: string; text: string; regions: Region[] }[]>()

/** 一处修改在旧版或新版 PDF 中的位置；图表里只删了几句话的，只算那几句，whole 时算整块。 */
export async function locateChange(doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean, whole = false, box = false): Promise<Region[]> {
  if (defines(c)) return []
  const pos = sourceOf(doc, v, c, side, patched)
  const split = noteParts(c)
  if (split) {
    const list = []
    for (const note of split.notes) {
      const own = pos.printed ? note.old : note.new
      if (!own) continue
      const { start, text } = own
      const regions = await locateOne(doc, v, c, file, side, patched, true, { ...pos, start: pos.start + start, text, length: text.length }, true)
      list.push({ original: note.old?.body ?? '', text: note.new?.body ?? '', regions })
    }
    if (split.body && pos.text.trim()) {
      const regions = await locateOne(doc, v, c, file, side, patched, true, pos, true)
      // 只增删了注，正文里只改了上标，点列表先去页脚。
      if (split.anchor) list.push({ ...split.body, regions })
      else list.unshift({ ...split.body, regions })
    }
    if (list.length) {
      const rs = list.flatMap((p) => p.regions)
      separateText.set(rs, list)
      return rs
    }
  }
  // 删掉的那几句按整处修改找，不必逐个图表再找一遍
  const parts = !whole && cutOf(c) ? [pos] : separate(pos)
  const out: Region[] = []
  for (const part of parts) {
    const rs = await locateOne(doc, v, c, file, side, patched, whole, { ...pos, ...part })
    // TikZ 已经给出整幅图的外框，再找周围的横线会带上图外的文字。
    const drawn = scopeOf(c)?.kind === 'drawing' && rs.length === 1 && rs[0].lines.length === 1
    out.push(...(box && !drawn && rs.length && boxed(c, whole, pos.printed) ? await enclose(file, rs, apart(c)) : rs))
  }
  return out
}

async function locateOne(doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean, whole: boolean, pos: ReturnType<typeof sourceOf>, prose = false): Promise<Region[]> {
  const index = await file.index
  // 找的是印着的原文：上级没有自己的 PDF 时，在更早的那份里
  const { printed, target, start, text, length, file: path } = pos
  // 命令换成了定义、读入的换成了内容的，里面的几处没有自己的源码位置，都看整条
  const opened = length !== text.length
  const notes = [v, ...(printed?.over ?? [])].flatMap((x) => x.request).filter((a, i, all) => c.annotationIds.includes(a.id) && all.findIndex((b) => b.id === a.id) === i)
  let near: number | undefined = notes.flatMap((a) => a.rects)[0]?.page
  const size = file.sizes[0]
  const full = c.file === PLAIN ? '' : await window.api.readSource(doc.id, target, path).catch(() => '')
  const raw = (from: number, to: number) => window.api.sourceRects(doc.id, target, path, start + from, start + to, size, file.sha).catch(() => [] as Rect[])
  const source = async (from: number, to: number) => (c.file === PLAIN ? [] : Promise.all((await raw(from, to)).map(async (r) => (index.pages[r.page - 1] ? projected(await pageOf(file, r.page), size, file.sizes[r.page - 1], r) : r))))
  const real = (from: number, to: number): [number, number] => (opened ? [0, length] : [from, to])
  /** 两头的空白不算；另起一行的公式排完才记一处，里面的几行没有自己的位置，要看整条。 */
  const block = (a: number, b: number): [number, number] => {
    const [from, to] = real(a, b)
    const said = full.slice(start + from, start + to)
    ;[a, b] = said.trim() ? [start + from + said.length - said.trimStart().length, start + from + said.trimEnd().length] : [start + from, start + to]
    const m = [...full.matchAll(MATH)].find((m) => m.index <= a && m.index + m[0].length >= b && !/^(?:\$[^$]|\\\()/.test(m[0]))
    return m ? [m.index - start, m.index + m[0].length - start] : [a - start, b - start]
  }
  const ask: Ask = async (from, to) => {
    // 源码和这处修改对不上时，前后写着什么说不准
    const { before, after } = full.startsWith(text, start) ? around(full, start + from, start + to) : { before: '', after: '' }
    return { at: onPage(await source(...block(from, to))), before: asPrinted(before), after: asPrinted(after) }
  }
  const cut = whole ? null : cutOf(c)
  if (cut) {
    if (printed) {
      const found = await trimmedAt(file, cut, near, ask)
      if (found) return found
      refute(c)
    } else {
      // 新版上已经没有了，标在这一块的末尾
      const last = (await placed(doc, v, c, file, side, patched, true)).at(-1)
      const l = last?.lines.at(-1)
      return l ? [{ page: last!.page, lines: [{ x0: l.x0, x1: l.x0 + 0.003, y0: l.y1 - 0.016, y1: l.y1 }] }] : []
    }
  }
  if (c.file !== PLAIN) {
    // 删除的内容在新版中没有实体，标出接续处
    if (!printed && gone(c)) {
      const at = await seam(index, full, start, start + length, near, ask)
      if (at) return at
    }
    const tables = await aroundTables(file, text, near, ask)
    if (tables) return tables
  }
  if (c.file !== PLAIN && FRAMED.test(text)) {
    // 图照页面上画着的取：左下角和源码位置对得上的那张
    const shots: Rect[] = []
    const code = text.replace(/(?<!\\)%[^\n]*/g, (m) => ' '.repeat(m.length))
    const drawn = [...code.matchAll(GRAPHICS)]
    for (const m of drawn.slice(0, 12)) {
      const hints = await raw(...real(m.index, m.index + m[0].length))
      for (const n of new Set(hints.map((r) => r.page))) {
        if (!index.pages[n - 1]) continue
        const page = await pageOf(file, n, true)
        const [pw, ph] = file.sizes[n - 1]
        const rects = hints.filter((r) => r.page === n).map((r) => projected(page, size, [pw, ph], r))
        const near = page.sheet!.pictures.flatMap((p) => rects.filter((r) => Math.abs(p.x - r.x) * pw < 3).map((r) => ({ p, r })))
        const exact = near.filter(({ p, r }) => Math.abs(p.y + p.h - r.y - r.h) * ph < 3)
        // 和旁边的字居中对齐的，上下挪过
        const off = ({ p, r }: { p: Rect; r: Rect }) => Math.abs(p.y + p.h / 2 - r.y - r.h / 2)
        const own = (exact.length ? exact : near.filter((x) => off(x) < x.r.h / 2).sort((a, b) => off(a) - off(b)).slice(0, 1)).map((x) => x.p)
        shots.push(...own.filter((p) => !shots.some((q) => q.page === p.page && q.x === p.x && q.y === p.y)))
      }
    }
    if (shots.length) {
      // 图注可能在图的上面、下面或两张图之间，各找各的
      const said: Region[] = []
      for (const [i, from] of [0, ...drawn.map((m) => m.index + m[0].length)].entries()) {
        const part = code.slice(from, drawn[i]?.index)
        // 放在哪里、多宽，不印出来，不能拿去正文里找
        const own = part.replace(/\\begin\{[^{}]*\}(?:\[[^\]]*\]|\{[^{}]*\})*/g, '')
        if (!words(plainTex(own)).length) continue
        const hint = await ask(from, from + part.length)
        said.push(...(index.findTex(asPrinted(own), shots[0].page, true, false, hint) ?? few(index, own, shots[0].page, true, hint) ?? []).filter((r) => shots.some((p) => p.page === r.page)))
      }
      return [...said, ...onPage(shots.map((p) => trimmed(p, index))).flatMap((r) => rectsToRegions([r]))].sort((a, b) => a.page - b.page)
    }
  }
  const hint = await ask(0, text.length)
  const label = rotatedLabel(index, text, hint)
  if (label) return label
  const at = hint.at!
  if (!near && !at.length) near = index.guess(words(plainTex(written(text))).map((w) => w.t))
  const tokens = tokensOf(c.file, text)
  // 换成图的，项目的编号一起换
  const picture = !prose && pictured(c)
  const call = !prose && called(c)
  const byWords = () => (tokens ? index.find(tokens, near) : (index.findTex(asPrinted(text), near, picture, call, hint) ?? few(index, text, near, picture, hint)))
  // 公式里的字母到处都有，先在这条公式里逐个字母地对
  const [from, to] = block(0, text.length)
  const piece = !opened && at.length > 0 && from <= 0 && to - from > text.trim().length
  const found = piece ? null : (author(index, full, start, text) ?? repeatedRow(index, at, full, start, text) ?? byWords())
  const display = DISPLAY.test(text)
  const line = (rs: Region[]) => (display ? filled(file, text, rs) : rs)
  if (found && !call) return line(await snap(file, found).catch(() => found))
  const said = letters(signs(opened ? text : full.slice(start + from, start + to)))
  const fits = (by: Shift | null) => alike(said, letters(index.held(at.map((r) => shifted(r, by))).map((i) => index.words[i]).join('')))
  const by = printed && at.length ? await drift(index, full, start, start + length, near, (from, to) => source(from - start, to - start), fits) : null
  const moved = at.map((r) => shifted(r, by))
  if (found) {
    // 自定义的排版命令，正文里找得到的往往只是标题或注，整块的范围由源码位置得出
    const near = (r: Rect) => found.some((f) => Math.abs(f.page - r.page) < 2)
    // 标签、文件名一类的参数也会在旁边的正文里碰巧找到，落在范围外的不要
    const within = (page: number, l: Line) => moved.some((r) => r.page === page && Math.min(l.y1, r.y + r.h) - Math.max(l.y0, r.y) > 0.3 * (l.y1 - l.y0) && l.x0 < r.x + r.w && l.x1 > r.x)
    const own = found.map((f) => ({ ...f, lines: f.lines.filter((l) => within(f.page, l)) })).filter((f) => f.lines.length)
    return [...(own.length ? own : found), ...rectsToRegions(moved.filter(near))].sort((a, b) => a.page - b.page)
  }
  // 挪过去上下都没有字，不会在那里
  let rects = by && !index.held(moved.map((r) => ({ ...r, y: r.y - 0.02, h: r.h + 0.04 }))).length ? [] : onPage(moved)
  // 整条的公式连着编号，照源码位置取；说得太宽的，像写在命令的参数里的，和别的一样逐个字母地对
  if (display && rects.length > 1 && hint.before) {
    // 公式上面的末行也可能记在公式名下。只去掉确实属于上文的字，保留公式和编号。
    const rows = rects.map((r) => {
      // 版面稍有出入时，一行字可能只有上沿或下沿落在框里。
      const ids = index.held([r])
      return (ids.length ? ids : index.held([{ ...r, y: r.y - r.h / 2, h: 2 * r.h }])).map((i) => index.words[i])
    })
    rects = rects.slice(strays(rows, words(plainTex(hint.before)).map((w) => w.t), words(signs(text)).map((w) => w.t)))
  }
  // 图里标的几个字不是整幅图
  const part = scopeOf(c)?.kind === 'drawing' || (display && index.held(rects).flatMap((i) => letters(index.words[i])).length < 1.5 * said.length + 12) ? null : spelled(index, text, rects, hint)
  if (part && !display) return part
  if (part) return line(gathered(index, rects.filter((r) => part.some((p) => p.page === r.page && p.lines.some((l) => Math.min(l.y1, r.y + r.h) - Math.max(l.y0, r.y) > 0.5 * Math.min(l.y1 - l.y0, r.h))))))
  const guessed = await line(gathered(index, rects))
  // 所选区域比源码行的范围更准，但修改可能不在批注处；换成图的，旧的范围要和新的一样由源码得出，换下来的才是换上去的那一块，除非只找到了框里的一截
  const area = side === 'old' ? notes.filter((a) => a.kind === 'area' || (a.kind === 'text' && notes.length === 1)) : []
  const marked = v.changes.filter((x) => x.annotationIds.some((id) => area.some((a) => a.id === id))).length === 1 ? area.flatMap((a) => a.rects) : []
  const close = (a: Rect, b: Rect) => a.page === b.page && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > -0.02
  const cropped = async () => (await Promise.all(guessed.map(async (r) => (await besides(file, r)).near.some((it) => marked.some((a) => a.page === r.page && it.x + it.w / 2 > a.x && it.x + it.w / 2 < a.x + a.w))))).some(Boolean)
  if (marked.length && (!rects.length || (marked.some((a) => rects.some((b) => close(a, b))) && (!pictured(c) || (await cropped()))))) return rectsToRegions(marked)
  if (guessed.length && !astray(index, text, guessed)) return guessed
  return side === 'new' ? [] : rectsToRegions(notes.flatMap(textRects))
}

/** 这一处在哪一版的源码里，从哪里开始，写的是什么。 */
function sourceOf(doc: Doc, v: Version, c: Change, side: Side, patched: boolean) {
  const printed = side === 'old' || patched ? basis(doc, side === 'old' ? versionOf(doc, v.parentId)! : v) : null
  return { printed, target: printed?.version.id ?? v.id, ...focus(c, printed ? undefined : c.chosen, v.changes) }
}

/** 整块的范围由源码的行得出，常带上前一段的末行或后一段的首行：整行都是别人的，不算在内。 */
async function alone(doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean, regions: Region[]): Promise<Region[]> {
  if (c.file === PLAIN || !regions.length) return regions
  const { target, start, text, length, file: path } = sourceOf(doc, v, c, side, patched)
  const whole = await window.api.readSource(doc.id, target, path)
  // 命令换成了定义的，源码里还是命令
  if (length === text.length && whole.slice(start, start + length) !== text) return regions
  const said = (s: string) => words(plainTex(uncommented(s))).map((w) => w.t)
  // 从整行开始读，不把命令切成两半
  const [before, own, after] = [said(whole.slice(Math.max(0, whole.lastIndexOf('\n', Math.max(0, start - 800))), start)), said(text), said(whole.slice(start + length, start + length + 800))]
  const out = [...regions]
  const top = await rowsIn(file, out[0])
  const over = strays(top.map((r) => r.words), before, own)
  if (over) out[0] = (await cutBetween(file, out[0], top[over - 1].y1, top[over].y0, true)) ?? out[0]
  const low = (await rowsIn(file, out.at(-1)!)).reverse()
  const under = strays(low.map((r) => r.words.toReversed()), after.toReversed(), own.toReversed())
  if (under) out[out.length - 1] = (await cutBetween(file, out.at(-1)!, low[under].y1, low[under - 1].y0, false)) ?? out.at(-1)!
  return out
}

/** 除了表格还有整段的话：两栏里各框各的。 */
const apart = (c: Change) => [c.original, ...c.candidates].every((s) => !/(^|[^\\])&/.test(s) || words(plainTex(tablesIn(s).reduceRight((t, { start, end }) => t.slice(0, start) + t.slice(end), s).replace(FLOAT, ''))).length > 30)

const known = new Map<string, Region[]>()
const looking = new Map<string, Promise<Region[]>>()

// SyncTeX 生成得比 PDF 晚，有了以后重新找一次
const spotOf = (doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean, whole = false) =>
  `${whole || !cutOf(c) ? '' : 'cut '}` + (side === 'old' ? `${file.sha} ${versionOf(doc, v.parentId)?.synctex} ${c.id} ${c.offset} ${c.original.length} ${noteChoice(c)}` : `${file.sha} ${v.synctex} ${v.id} ${patched} ${c.id} ${v.changes.map((x) => x.chosen).join()}`)

/** 已经找到过的位置。 */
export const placedAt = (doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean) => known.get(spotOf(doc, v, c, file, side, patched))

/** 修改的位置，每处只找一次；表格一类的取整块的外框。 */
export function placed(doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean, whole = false): Promise<Region[]> {
  const id = spotOf(doc, v, c, file, side, patched, whole)
  const hit = known.get(id)
  if (hit) return Promise.resolve(hit)
  let p = looking.get(id)
  if (!p) {
    p = locateChange(doc, v, c, file, side, patched, whole, true)
      .then((rs) => (rs.length && boxed(c, whole, sourceOf(doc, v, c, side, patched).printed) ? alone(doc, v, c, file, side, patched, rs).catch(() => rs) : rs))
      .then((rs) => (pictured(c) && !separateText.has(rs) && !cutOf(c) && !gone(c) && (fragment(c) || c.candidates.some((s) => s.trim())) && APART.test(sourceOf(doc, v, c, side, patched).text) ? lined(file, rs) : rs))
      .then((rs) => {
        // 没找到的下次再找：SyncTeX 可能还没有生成
        if (rs.length) known.set(id, rs)
        if (known.size > 4000) known.delete(known.keys().next().value!)
        return rs
      })
      .finally(() => looking.delete(id))
    looking.set(id, p)
  }
  return p
}

/** 所选区域碰到了哪些修改，以及是否完全落在其中。 */
export function touching(rects: Rect[], regions: Map<string, Region[]>): { ids: string[]; inside: boolean } {
  const ids = new Set<string>()
  let covered = 0
  for (const r of rects) {
    let hit = false
    for (const [id, list] of regions)
      for (const g of list)
        if (g.page === r.page)
          for (const l of g.lines) {
            const h = Math.min(l.y1, r.y + r.h) - Math.max(l.y0, r.y)
            const w = Math.min(l.x1, r.x + r.w) - Math.max(l.x0, r.x)
            if (w < 0.004 || h < 0.4 * Math.min(l.y1 - l.y0, r.h)) continue
            ids.add(id)
            hit = true
          }
    if (hit) covered++
  }
  return { ids: [...ids], inside: covered > 0 && covered === rects.length }
}

/** 这段话落在哪几处改写后的文字里。 */
export function holding(changes: Change[], quote: string): string[] {
  const flat = (s: string) => ` ${words(s).map((w) => w.t).join(' ')} `
  const needle = flat(quote)
  return needle.trim() ? changes.filter((c) => c.chosen >= 0 && flat(plainTex(c.candidates[c.chosen])).includes(needle)).map((c) => c.id) : []
}
