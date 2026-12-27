import { FOOTNOTE, plainTex, uncommented, words } from '../shared/text'
import { textRects } from '../shared/sticky'
import { PLAIN, called, defines, heading, pictured } from '../shared/looks'
import { tablesIn } from '../shared/tables'
import type { Change, Doc, Rect, Version } from '../shared/types'
import { unfolded, written } from './formula'
import { strays } from './boxes'
import { type PdfFile, type Region, type TextIndex, cutBetween, enclose, picturesOf, rectsToRegions, rowsIn, snap } from './pdf'
import { type Side, basis, versionOf } from './state'
import { cutOf, refute } from './sound'
import { findTable } from './tables'

export { PLAIN }

const FLOAT = /\\begin\{((?:sideways|wrap|long)?table\*?|threeparttable)\}[^]*?\\end\{\1\}/g
/** 在这几处切开的一段。 */
const cutAt = (from: number, to: number, at: number[]) => {
  const all = [from, ...at.filter((x) => x > from && x < to).sort((a, b) => a - b), to]
  return all.slice(1).map((end, i) => [all[i], end])
}

/** 含有整张表格的一段：表格按页面上的横线认，表前表后的文字另找。 */
async function aroundTables(file: PdfFile, text: string, near?: number): Promise<Region[] | null> {
  const tables = tablesIn(text)
  if (!tables.length) return null
  const seen = (await Promise.all(tables.map((t) => findTable(file, t, near)))).flatMap((s) => s?.regions ?? [])
  if (!seen.length) return null
  const index = await file.index
  const pages = new Set(seen.map((r) => r.page))
  const far = (r: Region) => [...pages].every((p) => Math.abs(p - r.page) > 2)
  const floats = [...text.matchAll(FLOAT)].map((m) => [m.index, m.index + m[0].length])
  let at = 0
  for (const t of [...tables, { start: text.length, end: text.length }]) {
    for (const [from, to] of cutAt(at, t.start, floats.flat())) {
      const said = text.slice(from, to)
      // 正文可能和浮动的表格不在一页；题注和表注跟着表格
      const prose = words(plainTex(said)).length > 12 && !floats.some(([a, b]) => from >= a && to <= b)
      seen.push(...(index.findTex(written(said), seen[0].page) ?? []).filter((r) => (prose ? !far(r) : pages.has(r.page))))
    }
    at = t.end
  }
  return seen.sort((a, b) => a.page - b.page)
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
function alike(a: string[], b: string[]): number | null {
  return a.length < 5 ? null : (2 * common(a, b)) / (a.length + b.length)
}
function common(a: string[], b: string[]): number {
  const left = [...b]
  return a.filter((c) => { const i = left.indexOf(c); return i >= 0 && left.splice(i, 1) }).length
}

/** 翻页时页眉、页脚也记在这几行名下；另起一行的公式名下还有它上面那行正文。 */
function aside(index: TextIndex, tex: string, { page, x, y, w, h }: Rect): boolean {
  if (y > 0.1 && y + h < 0.88) {
    if (!DISPLAY.test(tex) || h > 0.03) return false
    const own = new Set([...words(plainTex(tex)), ...words(written(tex))].map((t) => t.t))
    const there = index.inside({ page, lines: [{ x0: x, y0: y, x1: x + w, y1: y + h }] }).map((i) => index.words[i])
    const [prose, said] = [there.filter((t) => /\p{L}{4}|\p{Script=Han}/u.test(t)), letters(there.join(''))]
    return prose.length > 0 && said.length > 5 && !prose.some((t) => own.has(t)) && common(said, letters(signs(tex))) < (prose.length > 2 ? 0.7 : 0.5) * said.length
  }
  const there = index.inside({ page, lines: [{ x0: x, y0: y - 0.004, x1: x + w, y1: y + h + 0.004 }] }).map((i) => index.words[i])
  // 公式里的 max、log 也是自己的字
  const own = new Set([...words(plainTex(tex)), ...words(tex)].map((t) => t.t))
  return there.length > 0 && (there.length === 1 ? /^\d+$/.test(there[0]) : there.filter((t) => t.length > 2).length > 1) && !there.some((t) => own.has(t))
}

type Shift = { page: number; y: number }
const shifted = (r: Rect, by: Shift | null) => (by ? { ...r, page: r.page + by.page, y: r.y + by.y } : r)

/** 打开的 PDF 和重新排的可能差几行：拿旁边的几行正文，比它们实际印在哪里、源码位置说在哪里。有一行对得上就没有差，两行说的一样才算差。中间隔着插图时各行差得不一样多，公式就挑挪过去以后字母对得最齐的，fits 是对齐了多少。 */
async function drift(index: TextIndex, whole: string, from: number, to: number, near: number | undefined, source: (from: number, to: number) => Promise<Rect[]>, fits: (by: Shift | null) => number | null): Promise<Shift | null> {
  const rows = [...whole.matchAll(/[^\n]+/g)].map((m) => ({ at: m.index, end: m.index + m[0].length, text: m[0] }))
  const prose = (l: { text: string }) => !/\\(?:begin|end|item|caption|[a-zA-Z]*section|\[|\])|\$\$|(?<!\\)&/.test(l.text) && words(plainTex(l.text)).filter((w) => w.t.length > 2).length > 5
  const notes = [...whole.matchAll(FOOTNOTE)].map((m) => [m.index, m.index + m[0].length])
  const [below, above] = [rows.filter((l) => l.at >= to && l.at < to + 2500), rows.filter((l) => l.end <= from && l.end > from - 2500).reverse()].map((ls) => ls.filter((l) => prose(l) && !notes.some(([a, b]) => l.at < b && l.end > a)).slice(0, 3))
  const told: Shift[] = []
  const agree = (a: Shift, b: Shift) => a.page === b.page && Math.abs(a.y - b.y) < 0.006
  const zero = { page: 0, y: 0 }
  const signed = fits(null) !== null
  for (const l of [below[0], above[0], ...below.slice(1), ...above.slice(1)]) {
    if (!l) continue
    const hit = index.span(words(plainTex(l.text)).slice(0, 12).map((w) => w.t), near, 0.8)
    if (!hit) continue
    const [there] = index.strip(index.edge(hit.start), index.edge(hit.start, true))
    if (!there) continue
    const [line] = there.lines
    // 段落跨了栏或页时，别的栏里也有它的几行，还会有整栏的大框
    const said = (await source(l.at, l.end)).filter((r) => r.h < 1.8 * (line.y1 - line.y0) && line.x0 > r.x - 0.02 && line.x0 < r.x + r.w).sort((a, b) => a.page - b.page || a.y - b.y)[0]
    if (!said) continue
    const [page, y] = [there.page - said.page, line.y1 - said.y - said.h]
    const by = !page && Math.abs(y) <= 0.006 ? zero : { page, y }
    if (!signed && by === zero) return null
    if (!signed && told.some((t) => agree(t, by))) return by
    told.push(by)
  }
  if (!signed) return null
  const all = [...told, zero].map((by) => ({ by, n: fits(by)!, near: told.filter((t) => agree(t, by)).length }))
  const best = all.sort((a, b) => b.n + 0.04 * b.near - a.n - 0.04 * a.near)[0]
  if (best.n > 0.8) return best.by === zero ? null : best.by
  // 差在段落中间的，旁边几行都说不准：在这一页上下找字母对得最齐的地方，取离得最近的
  const scan = [...new Set([0, ...told.map((t) => t.page)])].flatMap((page) => Array.from({ length: 361 }, (_, i) => ({ page, y: (i - 180) / 200 })).map((by) => ({ by, n: fits(by)!, far: Math.min(...[...told, zero].map((t) => (t.page === page ? Math.abs(t.y - by.y) : 1))) })))
  const top = Math.max(...scan.map((x) => x.n))
  if (top > 0.75 && top > best.n + 0.1) {
    const [at] = scan.filter((x) => x.n > top - 0.03).sort((a, b) => a.far - b.far)
    // 上下挪一点都对得上，取中间
    const same = scan.filter((x) => x.by.page === at.by.page && x.n > top - 0.03 && Math.abs(x.by.y - at.by.y) < 0.02)
    return { page: at.by.page, y: (same[0].by.y + same.at(-1)!.by.y) / 2 }
  }
  if (best.n > 0.6) return best.by === zero ? null : best.by
  return told.includes(zero) ? null : (told.find((t) => told.filter((x) => agree(t, x)).length > 1) ?? null)
}

const tokensOf = (file: string, text: string) => (file === PLAIN ? words(text).map((w) => w.t) : null)

/** 整段是一条另起一行的公式。 */
const DISPLAY = /^\s*(?:\\begin\s*\{(?:equation|align|gather|multline|eqnarray|displaymath|flalign|alignat)\*?\}|\\\[|\$\$)/

const GRAPHICS = /\\includegraphics\*?\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}/g
/** 整段说的就是图，不是夹着图的正文。 */
const FRAMED = /^\s*(?:%[^\n]*\n\s*)*\\(?:begin\s*\{(?:[a-zA-Z]*figure|sub|minipage|center)|includegraphics|centering|[hv]space|resizebox|scalebox|adjustbox|setlength)/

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
  const cut = index.pages[p.page - 1].items.filter((it) => it.str.trim() && it.y < p.y + p.h - 0.0005 && it.y + it.h > p.y + p.h && it.y > p.y + 0.6 * p.h && it.x < p.x + p.w && it.x + it.w > p.x)
  const [own, other] = [cut.filter((it) => inner(it, p)), cut.filter((it) => !inner(it, p))]
  if (other.length) return { ...p, h: Math.min(...other.map((it) => it.y)) - p.y }
  return own.length ? { ...p, h: Math.max(...own.map((it) => it.y + it.h)) - p.y } : p
}
/** 大半在图里面的短标注。 */
const inner = (it: { x: number; y: number; w: number; h: number }, p: Rect) => p.y + p.h - it.y > 0.5 * it.h && it.x > p.x - 0.005 && it.x + it.w < p.x + p.w + 0.005 && it.w < 0.4 * p.w

/** 前面只有“注：”“Notes:”一类的，连着它一起。 */
const LEAD = /(?:^|\s)([\p{L}]{1,8}[.:：]\s*)$/u

/** 图表里删掉的那几句在旧稿上的位置；有一句找不到就没有。 */
async function trimmedAt(file: PdfFile, cut: { text: string }[], near?: number): Promise<Region[] | null> {
  const index = await file.index
  const out: Region[] = []
  for (const { text } of cut) {
    const found = index.findTex(written(text), near ?? index.guess(words(plainTex(text)).map((w) => w.t)))
    if (!found?.length) return null
    const own = await snap(file, found).catch(() => found)
    const l = own[0].lines[0]
    const items = index.pages[own[0].page - 1].items.filter((it) => it.str.trim() && Math.abs(it.y + it.h / 2 - (l.y0 + l.y1) / 2) < 0.4 * (l.y1 - l.y0) && it.x < l.x0 - 0.002).sort((a, b) => a.x - b.x)
    // 同一行前面的字：每个字占多宽是估的，只要它自己成一截
    const before = items.map((it) => (it.x + it.w > l.x0 + 0.002 ? it.str.slice(0, Math.round((it.str.length * (l.x0 - it.x)) / it.w)) : it.str)).join('')
    if (items.length && LEAD.test(before) && before.trim().length < 10) own[0] = { ...own[0], lines: [{ ...l, x0: items[0].x }, ...own[0].lines.slice(1)] }
    out.push(...own)
  }
  return out
}

/** 一处修改在旧版或新版 PDF 中的位置；图表里只删了几句话的，只算那几句，whole 时算整块。 */
export async function locateChange(doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean, whole = false): Promise<Region[]> {
  if (defines(c)) return []
  const cut = whole ? null : cutOf(c)
  if (cut) {
    if (side === 'old' || patched) {
      const from = [v, versionOf(doc, v.parentId)].flatMap((x) => x?.request ?? []).find((a) => c.annotationIds.includes(a.id))
      const found = await trimmedAt(file, cut, from?.rects[0]?.page)
      if (found) return found
      refute(c)
    } else {
      // 新版上已经没有了，标在这一块的末尾
      const last = (await placed(doc, v, c, file, side, patched, true)).at(-1)
      const l = last?.lines.at(-1)
      return l ? [{ page: last!.page, lines: [{ x0: l.x0, x1: l.x0 + 0.003, y0: l.y1 - 0.016, y1: l.y1 }] }] : []
    }
  }
  const index = await file.index
  // 找的是印着的原文：上级没有自己的 PDF 时，在更早的那份里
  const { printed, target, start, text } = sourceOf(doc, v, c, side, patched)
  const notes = [v, ...(printed?.over ?? [])].flatMap((x) => x.request).filter((a, i, all) => c.annotationIds.includes(a.id) && all.findIndex((b) => b.id === a.id) === i)
  let near: number | undefined = notes.flatMap((a) => a.rects)[0]?.page
  const replaced = !printed && c.chosen >= 0
  const find = (s: string) => {
    const t = tokensOf(c.file, s)
    // 换成图的，项目的编号一起换
    return t ? index.find(t, near) : index.findTex(written(s), near, pictured(c), called(c))
  }
  if (c.file !== PLAIN) {
    const tables = await aroundTables(file, text, near)
    if (tables) return tables
  }
  const source = (from: number, to: number, size: [number, number]) => window.api.sourceRects(doc.id, target, c.file, start + from, start + to, size, file.sha).catch(() => [] as Rect[])
  if (c.file !== PLAIN && FRAMED.test(text)) {
    // 图照页面上画着的取：左下角和源码位置对得上的那张
    const shots: Rect[] = []
    const code = text.replace(/(?<!\\)%[^\n]*/g, (m) => ' '.repeat(m.length))
    for (const m of [...code.matchAll(GRAPHICS)].slice(0, 12)) {
      const rects = await source(m.index, m.index + m[0].length, file.sizes[(near ?? 1) - 1] ?? file.sizes[0])
      for (const n of new Set(rects.map((r) => r.page))) {
        const [pw, ph] = file.sizes[n - 1] ?? file.sizes[0]
        const near = (await picturesOf(file, n)).flatMap((p) => rects.filter((r) => r.page === n && Math.abs(p.x - r.x) * pw < 3).map((r) => ({ p, r })))
        const exact = near.filter(({ p, r }) => Math.abs(p.y + p.h - r.y - r.h) * ph < 3)
        // 和旁边的字居中对齐的，上下挪过
        const off = ({ p, r }: { p: Rect; r: Rect }) => Math.abs(p.y + p.h / 2 - r.y - r.h / 2)
        const own = (exact.length ? exact : near.filter((x) => off(x) < x.r.h / 2).sort((a, b) => off(a) - off(b)).slice(0, 1)).map((x) => x.p)
        shots.push(...own.filter((p) => !shots.some((q) => q.page === p.page && q.x === p.x && q.y === p.y)))
      }
    }
    if (shots.length) {
      // 图注可能在图的上面、下面或两张图之间，各找各的
      const said = code.split(GRAPHICS).flatMap((s) => (words(plainTex(s)).length ? (index.findTex(s, shots[0].page, true) ?? []) : [])).filter((r) => shots.some((p) => p.page === r.page))
      return [...said, ...onPage(shots.map((p) => trimmed(p, index))).flatMap((r) => rectsToRegions([r]))].sort((a, b) => a.page - b.page)
    }
  }
  // 不是由批注产生的短句可能重复出现，标题在目录里也有，先由源码位置得出在哪一页
  if (!near && c.file !== PLAIN && text.trim() && (words(plainTex(text)).length < 9 || heading(text)))
    near = (await source(0, text.trimEnd().length, file.sizes[0]))[0]?.page
  if (!near && c.file !== PLAIN) near = index.guess(words(plainTex(written(text))).map((w) => w.t))
  const found = find(text)
  if (found && called(c)) {
    // 自定义的排版命令，正文里找得到的往往只是标题或注，整块的范围由源码位置得出
    const near = (r: Rect) => found.some((f) => Math.abs(f.page - r.page) < 2)
    const rects = onPage(await source(0, text.trimEnd().length, file.sizes[found[0].page - 1]))
    // 标签、文件名一类的参数也会在旁边的正文里碰巧找到，落在范围外的不要
    const within = (page: number, l: Region['lines'][number]) => rects.some((r) => r.page === page && Math.min(l.y1, r.y + r.h) - Math.max(l.y0, r.y) > 0.3 * (l.y1 - l.y0) && l.x0 < r.x + r.w && l.x1 > r.x)
    const own = found.map((f) => ({ ...f, lines: f.lines.filter((l) => within(f.page, l)) })).filter((f) => f.lines.length)
    return [...(own.length ? own : found), ...rectsToRegions(rects.filter(near))].sort((a, b) => a.page - b.page)
  }
  if (found) return snap(file, found).catch(() => found)
  if (replaced && !text.trim()) {
    // 删除的内容在新版中没有实体，标出接续处
    const whole = await window.api.readSource(doc.id, target, c.file)
    // 删在段末时标在前一句之后，其余标在后一句之前
    const before = /^\s*(\n\s*\n|$)/.test(whole.slice(start)) ? find(whole.slice(Math.max(0, start - 200), start).split(/\n\s*\n/).at(-1)!)?.at(-1) : null
    if (before) {
      const l = before.lines.at(-1)!
      return [{ page: before.page, lines: [{ ...l, x0: l.x1 + 0.003, x1: l.x1 + 0.006 }] }]
    }
    const after = find(whole.slice(start, start + 400))
    if (after) {
      const l = after[0].lines[0]
      return [{ page: after[0].page, lines: [{ ...l, x0: l.x0 - 0.007, x1: l.x0 - 0.004 }] }]
    }
  }
  let marked: Rect[] = []
  if (side === 'old') {
    const area = notes.filter((a) => a.kind === 'area' || (a.kind === 'text' && notes.length === 1))
    if (area.length && v.changes.filter((x) => x.annotationIds.some((id) => area.some((a) => a.id === id))).length === 1)
      marked = area.flatMap((a) => a.rects)
  }
  const size = file.sizes[(near ?? 1) - 1] ?? file.sizes[0]
  const own = await source(0, text.trimEnd().length, size)
  const said = DISPLAY.test(text) ? letters(signs(text)) : []
  const fits = (by: Shift | null) => {
    const lines = own.map((r) => shifted(r, by)).filter((r) => index.pages[r.page - 1] && !aside(index, text, r))
    const there = new Set(lines.flatMap((r) => index.inside({ page: r.page, lines: [{ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h }] })))
    return alike(said, letters([...there].map((i) => index.words[i]).join('')))
  }
  const by = printed && own.length ? await drift(index, await window.api.readSource(doc.id, target, c.file), start, start + text.length, near, (from, to) => source(from - start, to - start, size), fits) : null
  const told = own.map((r) => shifted(r, by))
  // 一条公式只在一处；翻页时上一页里别的公式也记在这几行名下
  const single = words(plainTex(text)).length < 9
  const kept = onPage(told).filter((r) => !aside(index, text, r) && !(single && r.page < told[0].page))
  const rects = kept.length ? kept : onPage(told)
  // 所选区域比源码行的范围更准，但修改可能不在批注处
  const close = (a: Rect, b: Rect) => a.page === b.page && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > -0.02
  if (marked.length && (!rects.length || marked.some((a) => rects.some((b) => close(a, b))))) return rectsToRegions(marked)
  const pages = new Map<number, Rect>()
  for (const r of rects) {
    const u = pages.get(r.page)
    if (!u) pages.set(r.page, { ...r })
    else {
      const x = Math.min(u.x, r.x)
      const y = Math.min(u.y, r.y)
      pages.set(r.page, { page: r.page, x, y, w: Math.max(u.x + u.w, r.x + r.w) - x, h: Math.max(u.y + u.h, r.y + r.h) - y })
    }
  }
  const guessed = [...pages.values()].flatMap((r) => rectsToRegions([r]))
  if (guessed.length && !astray(index, text, guessed)) {
    // 只有一两个词的标题，不连编号和后面的空白一起框
    const few = c.file === PLAIN || pictured(c) ? [] : words(plainTex(text)).map((w) => w.t)
    const own = few.length < 3 ? index.within(guessed, few) : null
    return own ? snap(file, own).catch(() => own) : guessed
  }
  return side === 'new' ? [] : rectsToRegions(notes.flatMap(textRects))
}

/** 这一处在哪一版的源码里，从哪里开始，写的是什么。 */
function sourceOf(doc: Doc, v: Version, c: Change, side: Side, patched: boolean) {
  const printed = side === 'old' || patched ? basis(doc, side === 'old' ? versionOf(doc, v.parentId)! : v) : null
  const others = v.changes.filter((x) => x.file === c.file && x.offset < c.offset && x.chosen >= 0)
  return {
    printed,
    target: printed?.version.id ?? v.id,
    start: printed ? c.offset : c.offset + others.reduce((n, x) => n + x.candidates[x.chosen].length - x.original.length, 0),
    text: !printed && c.chosen >= 0 ? c.candidates[c.chosen] : c.original
  }
}

/** 整块的范围由源码的行得出，常带上前一段的末行或后一段的首行：整行都是别人的，不算在内。 */
async function alone(doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean, regions: Region[]): Promise<Region[]> {
  if (c.file === PLAIN || !regions.length) return regions
  const { target, start, text } = sourceOf(doc, v, c, side, patched)
  const whole = await window.api.readSource(doc.id, target, c.file)
  if (whole.slice(start, start + text.length) !== text) return regions
  const said = (s: string) => words(plainTex(uncommented(s))).map((w) => w.t)
  // 从整行开始读，不把命令切成两半
  const [before, own, after] = [said(whole.slice(Math.max(0, whole.lastIndexOf('\n', Math.max(0, start - 800))), start)), said(text), said(whole.slice(start + text.length, start + text.length + 800))]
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
  `${whole || !cutOf(c) ? '' : 'cut '}` + (side === 'old' ? `${file.sha} ${versionOf(doc, v.parentId)?.synctex} ${c.id} ${c.offset} ${c.original.length}` : `${file.sha} ${v.synctex} ${v.id} ${patched} ${c.id} ${v.changes.map((x) => x.chosen).join()}`)

/** 已经找到过的位置。 */
export const placedAt = (doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean) => known.get(spotOf(doc, v, c, file, side, patched))

/** 修改的位置，每处只找一次；表格一类的取整块的外框。 */
export function placed(doc: Doc, v: Version, c: Change, file: PdfFile, side: Side, patched: boolean, whole = false): Promise<Region[]> {
  const id = spotOf(doc, v, c, file, side, patched, whole)
  const hit = known.get(id)
  if (hit) return Promise.resolve(hit)
  let p = looking.get(id)
  if (!p) {
    p = locateChange(doc, v, c, file, side, patched, whole)
      .then((rs) => (rs.length && pictured(c) && (whole || !cutOf(c)) ? enclose(file, rs, apart(c)).then((rs) => alone(doc, v, c, file, side, patched, rs).catch(() => rs)) : rs))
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
