import { fragment } from '../shared/context'
import { type DiffPart, FOOTNOTE, align, diff, footed, lcs, normalize, pieces, plainTex, settle, uncommented, words } from '../shared/text'
import { authorBlock, heading, noteParts, pictured } from '../shared/looks'
import type { Change } from '../shared/types'
import { footOf } from './bands'
import { ahead, hand, render } from './components/TexText'
import { written } from './formula'
import { PLAIN, separateText } from './locate'
import { type PdfFile, type Region, type Run, type Spot, type TextIndex, between, inked, ready, snug, typeOf, widen } from './pdf'
import { borrowed, labelsOf, learn, lend } from './references'
import { cutOf } from './sound'
import { REFERENCE, printOf, printedPair, tidied } from './spelling'
import type { Room } from './told'
import { passagesFor } from './translation'
import { sideways } from './turned'

// “修改后”沿用旧稿的版面，只在原处标出改动：
//   删除        原字保留，划掉
//   替换、新增  在框内重排，删去的字划掉，新的字着色；放不下时只排新文字
//   公式、图表  框内换成新版的样子
// 原处排的字和新版对不上、或者拿不准的，整段换成新版的样子，见 proof.ts。

/** 框内重排的一段，长度单位为 pt。 */
export interface Block {
  page: number
  /** 需要盖住的原文。 */
  cover: Region['lines']
  /** 排进去的文字占到的范围。 */
  used: Region['lines']
  left: number
  top: number
  width: number
  height: number
  font: number
  leading: number
  html: { __html: string }
  lang: string
  face: string
  /** 粗体、斜体或小型大写。 */
  look: string
  clipped: boolean
  /** 相对原文的字号。 */
  ratio: number
  /** 按原来的大小排，占到后面让出来的几行里。 */
  opened?: boolean
  /** 第一行前面和最后一行后面空着多宽，那里仍是原来的字；一行多高。 */
  bare: [before: number, after: number, tall: number]
}

export interface Mark {
  cuts: Region[]
  /** 只改了样子的地方；排得出来时在 blocks 里已经看得见。 */
  dots: Region[]
  blocks: Block[]
  /** 换成重新排好的样子。 */
  crop: boolean
  /** 排的时候还不知道编号、只好写成代号的引用。 */
  missing?: string[]
  /** 原处放不下时，后面让出 room 以后的排法。 */
  opened?: { blocks: Block[]; room: Room }
}

export const none: Mark = { cuts: [], dots: [], blocks: [], crop: false }
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

/** 手动换行；公式里的不算。 */
const BREAK = /(\$(?:\\.|[^$\\])*\$|\\\((?:[^\\]|\\[^)])*\\\))|\\\\(?:\[[^\]]*\])?\s*(?=\S)/g
/** 注释去掉，自定义的命令换成定义。 */
export const legible = (s: string) => written(uncommented(s))
/** 排进原处的文字：脚注印在别处，没有改到的不排；标题自成一行，手动换行的地方照样换行。 */
function patched(s: string, other: string): string {
  if (footed(s)) return s.trim().replace(/^\\footnote(?:text)?\s*(?:\[[^\]]*\]\s*)?\{([^]*)\}$/, '$1')
  return s.replace(FOOTNOTE, (m) => (other.includes(m) ? '' : m)).replace(/(\\(?:sub)*section\*?\s*\{(?:[^{}]|\{[^{}]*\})*\})(?:\s*\\label\s*\{[^{}]*\})?[ \t]*\n(?=\s*\S)/g, '$1\n\n').replace(BREAK, (m, math?: string) => math ?? '\n\n')
}
/** 读者看得见的部分。 */
const visible = (s: string) => tidied(uncommented(s).replace(FOOTNOTE, '')).replace(/\\(?![a-zA-Z]*(?:cite|ref))[a-zA-Z]+\*?/g, '').replace(/[{}~\s]/g, '')

const made = new WeakMap<Region[], Map<string, Mark>>()
/** 留着原文和换成空白不是一回事。 */
const looks = (c: Change) => JSON.stringify([c.original, c.chosen < 0 ? null : c.candidates[c.chosen]])

/** 已经排过的标记；那时还不知道的编号后来读到了，就要重新排。 */
export function markAt(c: Change, file: PdfFile, regions: Region[]): Mark | undefined {
  const mark = made.get(regions)?.get(looks(c))
  return mark?.missing?.some((r) => labelsOf(file).has(r)) ? undefined : mark
}

/** 只改了写法，旧稿上印着的字原样留着。 */
async function unchanged(c: Change, file: PdfFile, text: string) {
  const [a, b] = [legible(c.original), legible(text)]
  const [x, y] = [a.match(REFERENCE), b.match(REFERENCE)]
  if (x && y && x.join() !== y.join()) await learn(file)
  return printOf(a, labelsOf(file)) === printOf(b, labelsOf(file))
}

/** over 是页面上印的不是它的原文，不能在原处标，都要重排。 */
export async function marked(c: Change & { over?: boolean }, file: PdfFile, regions: Region[]): Promise<Mark> {
  const own = made.get(regions) ?? new Map<string, Mark>()
  made.set(regions, own)
  const hit = markAt(c, file, regions) ?? (await markOf(c, file, regions))
  own.set(looks(c), hit)
  return hit
}

/** 原来的地方放不下：缩小了，或者没有排完。 */
export const tight = (blocks: Block[]) => blocks.some((b) => b.clipped || b.ratio < 0.9)
/** 挤得太小、不好读的，另外浮现重新排好的样子。 */
export const cramped = (blocks: Block[]) => blocks.some((b) => b.clipped || b.ratio < 0.8)

/** 只改一条注，像单独改注里的文字那样排。其余情形连同正文里的上标一起从新版取。 */
export function printedChange(c: Change) {
  const split = noteParts(c)
  if (!split) return c
  if (split.body || split.whole || split.notes.length !== 1) return null
  const { old, new: next } = split.notes[0]
  return old && next ? { ...c, original: old.body, candidates: [next.body], chosen: 0 } : null
}

async function markOf(c: Change & { over?: boolean }, file: PdfFile, regions: Region[]): Promise<Mark> {
  if (c.chosen < 0 || !regions.length) return none
  if (authorBlock(c)) return { ...none, crop: true }
  if (!c.candidates[c.chosen].trim() && noteParts(c)) return { ...none, cuts: regions }
  const print = printedChange(c)
  if (!print) return { ...none, crop: true }
  c = print
  const text = c.candidates[c.chosen]
  if (fragment(c)) return { ...none, crop: true }
  if (!c.over && (!text.trim() || cutOf(c))) return { ...none, cuts: regions }
  if (sideways(regions)) return { ...none, crop: true }
  const raw = c.file === PLAIN
  const picture = pictured(c)
  if (!raw && !c.over && !picture && (await unchanged(c, file, text))) return none
  const parts = diff(c.original, text, picture)
  const set = async (parts: DiffPart[], regions: Region[], type: { face: string; look: string }): Promise<Mark> => {
    await ready(type.face)
    const covers = await Promise.all(regions.map((r) => Promise.all(r.lines.map((l) => snug(file, r.page, l)))))
    const over = (blocks: Block[]) => blocks.map((b, i) => ({ ...b, cover: covers[i] ?? b.cover }))
    let blocks = typeset(parts, raw, regions, file, type)
    const opened = !c.over && tight(blocks) ? await open(parts, raw, regions, file, type, heading(c.original)).catch(() => null) : null
    // 后面让不出地方：带着删去的字要缩小，只排新文字也许就不用
    if (tight(blocks) && !opened) {
      const clean = typeset(parts.filter((p) => p.kind !== 'del'), raw, regions, file, type)
      if (!tight(clean)) blocks = clean
    }
    return { ...none, blocks: over(blocks), opened: opened ? { ...opened, blocks: over(opened.blocks) } : undefined }
  }
  let same: Region[] = []
  const changed = parts.filter((p) => p.kind !== 'same' && (raw ? p.text.trim() : visible(p.text)))
  if (!c.over && changed.every((p) => p.kind === 'del')) {
    const spots = inPlace(await file.index, c.original, raw, parts, regions, changed.length > 0, separateText.has(regions))
    // 加粗一类的改动，照改后的样子排出来
    const shown = !changed.length && (picture ? slight(c.original) !== slight(text) : restyled(parts))
    if (!changed.length && !shown) return { ...none, dots: spots ?? regions }
    if (spots && changed.length) return { ...none, cuts: spots }
    if (!changed.length) same = spots ?? regions
  }
  if (picture) return { ...none, crop: true }
  if (raw) return set(settle(parts), regions, { face: file.face, look: '' })
  const [was, now] = [legible(c.original), legible(text)]
  const index = await file.index
  // 位置只由源码估出来，那里印着的字比原文多得多：不能把别的话盖住
  if (!c.over && regions.flatMap((r) => index.inside(r)).length > 2 * words(c.original).length + 15) return { ...none, dots: regions }
  await learn(file)
  const [wide, type] = await Promise.all([c.over ? regions : widen(file, regions), typeOf(file, regions, runsOf(saying(patched(was, now), file)))])
  const missing = [...`${was}\n${now}`.matchAll(REFERENCE)].flatMap(([r]) => (labelsOf(file).has(r) ? [] : [r]))
  const shown = printedPair(patched(was, now), patched(now, was), labelsOf(file))
  return { ...(await set(settle(diff(...shown)), wide, type)), dots: same, missing }
}

const CITED = /\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}/
/** 这几个词各印在页面文字的哪里到哪里；对不上的为空。 */
function seats(index: TextIndex, own: string[], start: number, end: number, here?: number[]): ([from: Spot, to: Spot] | null)[] {
  const pair = here ? lcs(own, here.map((i) => index.words[i])).map((j) => j < 0 ? -1 : here[j] - start) : lcs(own, index.words.slice(start, end))
  const out = pair.map((j): [Spot, Spot] | null => (j < 0 ? null : [index.edge(start + j), index.edge(start + j, true)]))
  let free = start
  own.forEach((w, i) => {
    if (pair[i] >= 0) return void (free = start + pair[i] + 1)
    if (out[i]) return
    const next = pair.findIndex((j, k) => k > i && j >= 0)
    const stop = next < 0 ? end : start + pair[next]
    for (let j = free; j < stop; j++) {
      const [a, b] = [index.edge(j), index.edge(j, true)]
      if (pair[i + 1] < 0 && index.words[j] === w + own[i + 1]) {
        // 词自己的连字符断在行末，前后两截连成了一个词
        const { text } = index.pages[a.page]
        let c = a.c + 1
        while (c < b.c && normalize(text.slice(a.c, c)).length < w.length) c++
        out[i] = [a, { ...a, c }]
        out[i + 1] = [{ ...a, c }, b]
        free = j + 1
        return
      }
      // 换页时断开的词，成了两个
      if (j + 1 < stop && index.words[j] + index.words[j + 1] === w) {
        out[i] = [a, index.edge(j + 1, true)]
        free = j + 2
        return
      }
    }
  })
  return out
}
/** 原文中改动的部分在页面上的位置。 */
function inPlace(index: TextIndex, original: string, raw: boolean, parts: DiffPart[], regions: Region[], cuts: boolean, separate = false): Region[] | null {
  // 注中常在网址前添一句。留下网址的词，标到网址前为止。
  const sourceText = separate ? original.replace(/\\url\b/g, '    ') : original
  const own = words(raw ? original : plainTex(sourceText))
  // 同行也可能有几处一样的话，只在已经找到的这一处对词
  const here = index.most(regions)
  if (!here.length) return null
  const tokens = own.map((w) => w.t)
  // 页脚的编号在 PDF 里常连在第一个词上，对词时带上，标记时去掉。
  const first = index.words[here[0]]
  const lead = separate && tokens.length && first.endsWith(tokens[0]) ? first.length - tokens[0].length : 0
  if (lead) tokens[0] = first
  // 单独找好的几行可以跨页。只对框里的词，不让中间一页正文挤掉前半条注。
  const [start, end] = [Math.min(...here), Math.max(...here) + 1]
  const aligned = separate ? null : align(tokens, index.words, start, end)
  if (!separate && (!aligned || aligned.ratio < 0.5)) return null
  const hit = aligned ?? { start, end }
  const seat = seats(index, tokens, hit.start, hit.end, separate ? here : undefined)
  if (lead && seat[0] && hit.start === here[0]) seat[0][0] = index.cut(hit.start, lead)
  const before = (at: number) => own.findLastIndex((w, i) => w.e <= at && seat[i])
  const after = (at: number) => own.findIndex((w, i) => w.s >= at && seat[i])
  // 句末是公式的，最后几个字母不在词里
  const final = regions.length ? index.inside({ page: regions.at(-1)!.page, lines: regions.at(-1)!.lines.slice(-1) }).at(-1) ?? -1 : -1
  const range = (s: number, e: number): Region[] => {
    const body = original.slice(s, e)
    const lead = s + body.length - body.trimStart().length
    const tail = s + body.trimEnd().length
    // 以文字开头或结尾时精确到该词，否则（标点、引文、公式）取到相邻的词为止
    const first = own.findIndex((w, i) => w.s === lead && seat[i])
    const last = own.findIndex((w, i) => w.e === tail && seat[i])
    const [p, n] = [before(s), after(e)]
    const from = { ...(first >= 0 ? seat[first]![0] : p >= 0 ? seat[p]![1] : index.edge(hit.start)) }
    const to = last >= 0 ? { ...seat[last]![1] } : n >= 0 ? { ...seat[n]![0] } : index.edge(final < hit.end + 12 ? Math.max(final, hit.end - 1) : hit.end - 1, true)
    // 挨着删掉的字、自己还留着的引文，不跟着划掉
    const [kept, later] = [first < 0 && p >= 0 ? original.slice(own[p].e, s) : '', last < 0 ? original.slice(e, own[n]?.s) : '']
    if (CITED.test(kept)) from.c += /^[\s.,;:]*(?:\[[^\]]{1,90}\]|\([^()]{1,160}\))/.exec(index.pages[from.page].text.slice(from.c, from.c + 200))?.[0].length ?? 0
    if (CITED.test(later)) to.c -= /(?:\[[^\]]{1,90}\]|\([^()]{1,160}\))[\s.,;:]*$/.exec(index.pages[to.page].text.slice(Math.max(0, to.c - 200), to.c))?.[0].length ?? 0
    else if (last < 0 && n < 0 && /^[)\]]/.test(index.pages[to.page].text.slice(to.c))) to.c++
    if (from.page > to.page || (from.page === to.page && from.c >= to.c)) return []
    // 不带上另一栏、页码和页眉
    return index
      .strip(from, to)
      .map((r) => ({ ...r, lines: r.lines.filter((l) => regions.some((g) => g.page === r.page && g.lines.some((x) => x.x0 < l.x1 && x.x1 > l.x0 && Math.min(x.y1, l.y1) - Math.max(x.y0, l.y0) > 0.4 * (l.y1 - l.y0)))) }))
      .filter((r) => r.lines.length)
  }
  const out: Region[] = []
  // 相同部分的空白长度可能与原文不同，按词数推进
  const source = pieces(original)
  let k = 0
  let at = 0
  let [low, high] = [Infinity, -1]
  for (const p of parts) {
    const size = p.kind === 'add' ? 0 : pieces(p.text).reduce((n) => n + (source[k++]?.length ?? 0), 0)
    if (p.kind === 'del' && cuts && (raw ? p.text.trim() : visible(p.text))) {
      const r = range(at, at + size)
      if (!r.length) return null
      out.push(...r)
    }
    if (p.kind !== 'same' && p.text.trim()) {
      low = Math.min(low, at)
      high = Math.max(high, at + (p.kind === 'del' ? size : 0))
    }
    at += size
  }
  if (cuts) return out
  const r = high > low ? range(low, high) : []
  return r.length ? r : null
}

/** 新版里多出来的字，在新版页面上的位置；几乎整段换掉时不逐字标。 */
export async function addedIn(c: Change, file: PdfFile, regions: Region[]): Promise<Region[]> {
  const split = separateText.get(regions)
  const list = split ?? [{ original: c.original, text: c.candidates[c.chosen] ?? '', regions }]
  const index = await file.index
  const raw = c.file === PLAIN
  const out: Region[] = []
  for (const { original, text, regions } of list) {
    if (!text.trim() || !regions.length) continue
    if (!raw && (await unchanged({ ...c, original }, file, text))) continue
    const [now, was] = raw ? [text, original] : printedPair(text, original, labelsOf(file))
    const parts = diff(now, was)
    const size = (kind?: DiffPart['kind']) => parts.reduce((n, p) => n + (p.kind === 'add' || (kind && p.kind !== kind) ? 0 : p.text.length), 0)
    if (size('del') > 0.85 * size()) out.push(...(split ? regions : []))
    else out.push(...(inPlace(index, now, raw, parts, regions, true, !!split) ?? []))
  }
  return out
}

/** 排在原处的一截：印着的字，中间隔着的公式（大约几个字），或者认不出来的命令和引用。 */
export type Said = Run | { gap: number } | null

/** 一段源码在原处排成了哪些字。 */
function saying(tex: string, file: PdfFile): Said[] {
  return render(tex, labelsOf(file)).flatMap((node): Said[] => {
    if (node === null) return []
    if (typeof node === 'string') return [{ text: node, styled: false }]
    const { className = '', children = '', dangerouslySetInnerHTML: inner } = node.props as { className?: string; children?: string; dangerouslySetInnerHTML?: { __html: string } }
    if (/\b(?:cite|command)\b/.test(className)) return [null]
    if (inner || node.type === 'sup' || className === 'bullet') return [{ gap: inner ? inner.__html.replace(/<[^>]*>/g, '').length : 3 }]
    return [{ text: children, styled: /\bt[bitcs]\b/.test(className) }]
  })
}
/** 选中的方案排成了哪些字。 */
export function sayings(c: Change, file: PdfFile) {
  const own = printedChange(c) ?? c
  return saying(patched(legible(own.candidates[own.chosen] ?? ''), legible(own.original)), file)
}
/** 其中认得的字。 */
export const runsOf = (said: Said[]) => said.filter((s): s is Run => !!s && 'text' in s)

const notesOf = (s: string) => uncommented(s).match(FOOTNOTE)?.length ?? 0
/** 字改了，不只是样子；多了或少了一条脚注也算。 */
export const reworded = (c: Change) => diff(c.original, c.candidates[c.chosen] ?? '').some((p) => p.kind !== 'same' && visible(p.text)) || notesOf(c.original) !== notesOf(c.candidates[c.chosen] ?? '')

/** 新加的引用原来的 PDF 上没有，照新排好的那份读。读到了没有。 */
export async function borrow(c: Change, file: PdfFile, fresh: PdfFile): Promise<boolean> {
  if (c.file === PLAIN) return false
  const refs = legible(c.candidates[c.chosen] ?? '').match(REFERENCE) ?? []
  await lend(refs, fresh, file)
  return borrowed(refs, file)
}

let bench: HTMLElement | null = null

const escape = (s: string) => s.replace(/[&<>]/g, (m) => `&#${m.charCodeAt(0)};`)

export function html(node: ReturnType<typeof render>[number]): string {
  if (typeof node === 'string') return escape(node.trim() ? node : ' ')
  if (node!.type === 'sup') return '<sup>*</sup>'
  const { className = '', children = '', dangerouslySetInnerHTML: inner } = node!.props as { className?: string; children?: string; dangerouslySetInnerHTML?: { __html: string } }
  return `<b class="${className}">${inner ? inner.__html : escape(children)}</b>`
}

/** 引用的记号和空白印不出来。 */
const slight = (s: string) => legible(s).replace(/\\label\s*\{[^{}]*\}|\s+/g, '')
/** 只是换了字体的部分算作改过。 */
function restyle(parts: DiffPart[], labels?: Map<string, string>) {
  // 删去的与留下的各读各的，粗体一类的括号才配得上
  const [old, now] = [hand(), hand()]
  return parts.flatMap((p, k) => {
    const next = ahead(parts[k + 1]?.text)
    if (p.kind !== 'same') return render(p.text, labels, p.kind === 'del' ? old : now, next).map((node) => ({ kind: p.kind, node }))
    const was = render(p.text, labels, old, next)
    return render(p.text, labels, now, next).map((node, i) => ({ kind: lookOf(node) === lookOf(was[i]) ? p.kind : ('add' as const), node }))
  })
}
const lookOf = (node: ReturnType<typeof render>[number]) => (typeof node === 'object' && node ? node.props.className ?? '' : '')
const restyled = (parts: DiffPart[]) => restyle(parts).some((x) => x.kind === 'add' && lookOf(x.node))

/** 每个词一个元素，便于按位置断开。 */
function tokens(parts: DiffPart[], raw: boolean, labels: Map<string, string>): string[] {
  const all = raw ? parts.flatMap((p) => (p.text.match(/\s+|\p{Script=Han}|[^\s\p{Script=Han}]+/gu) ?? []).map((s) => ({ kind: p.kind, node: s as ReturnType<typeof render>[number] }))) : restyle(parts, labels)
  const out = all.filter((x) => x.node !== null)
  const blank = (x: (typeof out)[number]) => typeof x.node === 'string' && !x.node.trim()
  const [first, last] = [out.findIndex((x) => !blank(x)), out.findLastIndex((x) => !blank(x))]
  // 另起一段的地方换行
  const breaks = (x: (typeof out)[number], i: number) => !raw && x.kind !== 'del' && i > first && i < last && blank(x) && /\n[ \t]*\n/.test(x.node as string)
  return out.map((x, i) => `<span class="${x.kind}">${breaks(x, i) ? '<br>' : html(x.node)}</span>`)
}

interface Frame {
  page: number
  cover: Region['lines']
  /** 页宽。 */
  paper: number
  left: number
  top: number
  width: number
  height: number
  pitch: number
  size: number
  /** 首行缩进与末行右侧留给下一句的宽度。 */
  indent: number
  rest: number
  /** 下面多让出来几行。 */
  extra?: number
}

/** 字体的上、下伸部与字号之比。 */
const metrics = new Map<string, { up: number; down: number }>()
export function metricsOf(face: string) {
  let m = metrics.get(face)
  if (!m) {
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.font = `100px ${face}`
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('x')
    metrics.set(face, (m = { up: up / 100, down: down / 100 }))
  }
  return m
}

function frame({ page, lines }: Region, [pw, ph]: [number, number], face: string): Frame {
  const { up, down } = metricsOf(face)
  const x0 = Math.min(...lines.map((l) => l.x0))
  const x1 = Math.max(...lines.map((l) => l.x1))
  const heights = lines.map((l) => (l.y1 - l.y0) * ph).sort((a, b) => a - b)
  const size = heights[heights.length >> 1]
  const pitch = lines.length > 1 ? Math.max(size * 1.1, ((lines.at(-1)!.y0 - lines[0].y0) / (lines.length - 1)) * ph) : size * 1.3
  return {
    page,
    cover: lines,
    paper: pw,
    left: x0 * pw,
    // 使首行基线与原文重合
    top: lines[0].y0 * ph + (0.76 - (up - down) / 2) * size - pitch / 2,
    width: (x1 - x0) * pw,
    height: pitch * lines.length,
    pitch,
    size,
    indent: (lines[0].x0 - x0) * pw,
    rest: lines.length > 1 ? (x1 - lines.at(-1)!.x1) * pw : 0
  }
}

const shape = (f: Frame) =>
  // 接在行末的一两个词，字体稍宽一点就会被挤到下一行
  (f.indent > 1 ? `<i style="float:left;width:${f.width - f.indent < 0.25 * f.width ? f.indent - 0.12 * f.size : f.indent}px;height:${f.pitch * 0.8}px"></i>` : '') +
  (f.rest > 1 ? `<i style="float:right;width:0;height:${f.height - f.pitch * 0.9}px"></i><i style="float:right;clear:right;width:${f.rest}px;height:${f.pitch * 0.8}px"></i>` : '')

/** 文字比原文短时，框只围住排到的几行。 */
function fill(f: Frame, el: HTMLElement, spans: Element[], last: DOMRect, leading: number, centre: boolean): Region['lines'] {
  const { top, left } = el.getBoundingClientRect()
  const rows = Math.max(1, Math.round((last.top + last.height / 2 - top) / leading + 0.5))
  if (f.extra) {
    const [{ x0, y0, y1 }] = f.cover
    const [from, to, step] = [f.left / f.paper, (f.left + f.width) / f.paper, (y1 - y0) * (f.pitch / f.size)]
    return Array.from({ length: rows }, (_, i) => ({ x0: i ? from : x0, x1: i < rows - 1 ? to : Math.min(to, (f.left + last.right - left) / f.paper), y0: y0 + i * step, y1: y1 + i * step }))
  }
  const n = Math.min(f.cover.length, Math.max(1, Math.ceil((rows * leading) / f.pitch - 0.2)))
  const lines = f.cover.slice(0, n)
  // 居中的几行，两边都贴着字
  if (centre) {
    const rects = spans.filter((s) => s.textContent!.trim()).flatMap((s) => [...s.getClientRects()])
    const at = (x: number) => (f.left + x - left) / f.paper
    return lines.map((l) => ({ ...l, x0: at(Math.min(...rects.map((r) => r.left))), x1: at(Math.max(...rects.map((r) => r.right))) }))
  }
  // 行与原文一一对应时，末行到文字结束为止
  if (Math.abs(leading - f.pitch) > 0.1 && f.cover.length > 1) return lines
  const end = lines[n - 1]
  return [...lines.slice(0, -1), { ...end, x1: Math.min(end.x1, (f.left + last.right - left) / f.paper) }]
}

/** 在给定字号下依次排进各框；放不下返回 null，force 时截断。dense 时行数可以多于原文，否则逐行对齐。 */
function flowInto(frames: Frame[], list: string[], face: string, look: string, ratio: number, dense: boolean, force: boolean): Block[] | null {
  const out: Block[] = []
  const { up, down } = metricsOf(face)
  let from = 0
  for (const [i, f] of frames.entries()) {
    const font = f.size * ratio
    const rows = Math.round(f.height / f.pitch)
    const leading = f.height / (dense ? Math.max(rows, Math.floor(f.height / (font * 1.12))) : rows)
    const head = shape(f)
    const el = bench!
    el.style.cssText = `--face:${face};width:${f.width}px;font-size:${font}px;line-height:${leading}px`
    el.innerHTML = head + list.slice(from).join('')
    const skip = el.children.length - (list.length - from)
    // 文字底边距所在行底边的距离
    const under = (leading - font * (up + down)) / 2
    const limit = el.getBoundingClientRect().top + f.height + leading * 0.1 - under
    let n = list.length - from
    const spans = [...el.children].slice(skip)
    if (n && spans.at(-1)!.getBoundingClientRect().bottom > limit) {
      let [lo, hi] = [0, n - 1]
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (spans[mid].getBoundingClientRect().bottom > limit) hi = mid
        else lo = mid + 1
      }
      n = lo
    }
    const last = spans.slice(0, n).findLast((e) => e.textContent!.trim())
    const end = from + n === list.length
    const final = i === frames.length - 1
    // 截断时文字占满整处
    const used = final && !end ? f.cover : last ? fill(f, el, spans.slice(0, n), last.getBoundingClientRect(), leading, /\btm\b/.test(look)) : []
    if (final && !end && !force) return null
    out.push({ page: f.page, cover: f.cover.map((l) => ({ ...l, y0: l.y0 - 0.0028, y1: l.y1 + 0.0015 })), used, left: f.left, top: f.top, width: f.width, height: f.height, font, leading, html: { __html: head + list.slice(from, final && !end ? undefined : from + n).join('') }, lang: el.lang, face, look, clipped: final && !end, ratio, opened: !!f.extra || undefined, bare: [f.indent, f.rest, f.pitch] })
    from += n
  }
  return out
}

/** 备好排字用的地方，把文字拆开；clean 是不含删去的字的。 */
function prepare(parts: DiffPart[], raw: boolean, file: PdfFile, look: string): { full: string[]; clean: string[] } {
  const labels = labelsOf(file)
  if (!bench) {
    bench = document.createElement('div')
    bench.className = 'patch bench'
    document.body.append(bench)
  }
  bench.className = `patch bench ${look}`
  bench.lang = HAN.test(parts.map((p) => p.text).join('')) ? 'zh' : 'en'
  // 只删了空白的，没有什么可划
  parts = parts.filter((p) => p.kind !== 'del' || p.text.trim())
  const full = tokens(parts, raw, labels)
  return { full, clean: parts.some((p) => p.kind === 'del') ? tokens(parts.filter((p) => p.kind !== 'del'), raw, labels) : full }
}

/** 一行的旁边并排着图表，往下还没有完：从这一行下面分开，就把它切断了。左右各从 near 起往外看。 */
export async function flanked(file: PdfFile, page: number, last: Region['lines'][number], near: [number, number], column: 0 | 1 | 2): Promise<boolean> {
  const { left, right } = file.edges[page - 1]
  const tall = 2 * (last.y1 - last.y0)
  for (const [x0, x1] of [[column === 2 ? 0.505 : left, near[0]], [near[1], column === 1 ? 0.495 : right]]) {
    const at = (y0: number) => inked(file, page, { x0, x1, y0, y1: y0 + tall })
    if (x1 > x0 && (await at(last.y1 - tall)) !== null && (await at(last.y1)) !== null) return true
  }
  return false
}

/** 绕图排的几行齐到同一处，末行右边仍有图注：沿用这几行的宽度，在两边都排完的地方让空。 */
export async function wrappedEnd(file: PdfFile, region: Region, right: number) {
  const { page, lines } = region
  const last = lines.at(-1)!
  const edge = Math.max(...lines.map((l) => l.x1))
  if (lines.length < 2 || edge > right - 0.06 || lines.some((l) => edge - l.x1 > 0.006)) return null
  if ((await inked(file, page, { ...last, x0: edge + 0.02, x1: right })) === null) return null
  const cut = await footOf(file, region)
  return cut && { edge, cut }
}

/** 在后面让出几行，照原来的大小排；不在成段的文字里（例如表格的一格）时为空。 */
async function open(parts: DiffPart[], raw: boolean, regions: Region[], file: PdfFile, { face, look }: { face: string; look: string }, hang = false): Promise<Mark['opened'] | null> {
  const region = regions.at(-1)!
  const [first, last] = [region.lines[0], region.lines.at(-1)!]
  const at = (l: Region['lines'][number]) => Math.min(l.y1, last.y1) - Math.max(l.y0, last.y0) > 0.5 * (last.y1 - last.y0) && l.x0 < last.x0 + 0.01 && l.x1 > last.x0 + 0.01
  const home = (await passagesFor(file)).flatMap((p) => p.parts.map((part) => ({ p, part }))).find(({ part }) => part.page === region.page && part.lines.some(at))
  if (!home) return null
  const { p, part } = home
  const [pw, ph] = file.sizes[region.page - 1]
  const row = part.lines.findLast(at)!
  const base = frame(region, [pw, ph], face)
  const centre = /\btm\b/.test(look)
  /** 后面还有别的话。 */
  const under = part.lines.slice(1)
  // 并排的两块，左边那块是别人的
  const side = (await file.index).beside(region.page, first)
  const x0 = centre ? base.left / pw : hang ? first.x0 : Math.max(side, Math.min(first.x0, last.x0, ...(under.length ? under.map((l) => l.x0) : [part.left + (p.hang + p.indent) / pw])))
  // 比一栏窄的一段（如摘要），几行都齐到同一处、右边又一直空着：到那里为止
  const edge = Math.max(...part.lines.map((l) => l.x1))
  const narrow = part.lines.filter((l) => l.x1 > edge - 0.006).length > 1 && (await inked(file, region.page, { x0: edge + 0.005, x1: part.right, y0: part.lines[0].y0, y1: part.lines.at(-1)!.y1 })) === null
  const wrapped = centre || narrow || row.x1 > last.x1 + 1.2 / pw ? null : await wrappedEnd(file, region, part.right)
  const x1 = centre ? (base.left + base.width) / pw : wrapped?.edge ?? Math.max(narrow ? edge : part.right, last.x1)
  // 绕着图表排的，下面几行窄一截；句子的第一行本来就可能从半行起
  const beside = (l: Region['lines'][number]) => !centre && (l.x1 < x1 - 0.06 || (l !== first && l.x0 > x0 + 0.06))
  const from = part.lines.findIndex((l) => l.y0 > first.y0 - 0.002)
  if ([...region.lines.slice(0, -1), ...part.lines.slice(from + 1, -1)].some(beside)) return null
  // 行末右边还有东西：证毕的方块、公式的编号跟着往下移，图表就不能从旁边切开
  const more = centre ? null : await inked(file, region.page, { x0: row.x1 + 0.02, x1, y0: last.y0, y1: last.y1 })
  if (more !== null && more < x1 - 24 / pw) return null
  if (await flanked(file, region.page, last, [x0 - 0.08, x1 + 0.02], part.column)) return null
  const on = !centre && (more !== null || row.x1 > last.x1 + 1.2 / pw)
  const pitch = region.lines.length > 1 ? base.pitch : p.pitch || base.pitch
  const wide: Frame = { ...base, left: x0 * pw, width: (x1 - x0) * pw, top: base.top + (base.pitch - pitch) / 2, pitch, indent: (first.x0 - x0) * pw, rest: on ? (x1 - last.x1) * pw : 0 }
  const before = regions.slice(0, -1).map((r) => frame(r, file.sizes[r.page - 1], face))
  const turn = on ? { x: last.x1, y: await between(file, region.page, last, x1) } : undefined
  const own = late(region) ? `${look} eased` : look
  const list = prepare(parts, raw, file, own)
  try {
    for (let extra = 1; extra < 60; extra += extra < 12 ? 1 : 4) {
      const blocks = flowInto([...before, { ...wide, extra, height: pitch * (region.lines.length + extra) }], list.full, face, own, 1, false, false)
      if (blocks) return { blocks, room: { region, need: extra * pitch, turn, column: part.column, ...wrapped?.cut } }
    }
    return null
  } finally {
    bench!.textContent = ''
  }
}

/** 从一行的后半截起头的：那里放得下几个词要和原来一样，字距可以收一点。 */
const late = (r?: Region) => {
  if (!r || r.lines.length < 2) return false
  const [x0, x1] = [Math.min(...r.lines.map((l) => l.x0)), Math.max(...r.lines.map((l) => l.x1))]
  return x1 - r.lines[0].x0 < 0.6 * (x1 - x0)
}

/** 把一段文字排进原来的位置。 */
export function typeset(parts: DiffPart[], raw: boolean, regions: Region[], file: PdfFile, { face, look } = { face: file.face, look: '' }): Block[] {
  const { sizes } = file
  if (late(regions[0])) look = `${look} eased`
  const { full, clean } = prepare(parts, raw, file, look)
  const frames = regions.map((r) => frame(r, sizes[r.page - 1], face))
  try {
    for (const [list, least] of [[full, 0.76], [clean, 0.6]] as const) {
      const fit = (r: number) => flowInto(frames, list, face, look, r, false, false) ?? flowInto(frames, list, face, look, r, true, false)
      const whole = fit(1)
      if (whole) return whole
      // 二分找放得下的最大字号
      let best: Block[] | null = null
      for (let [lo, hi] = [1, Math.round((1 - least) / 0.02) - 1]; lo <= hi; ) {
        const mid = (lo + hi + 1) >> 1
        const done = fit(least + mid * 0.02)
        if (done) best = done
        if (done) lo = mid + 1
        else hi = mid - 1
      }
      if (best) return best
    }
    return flowInto(frames, clean, face, look, 0.6, true, true)!
  } finally {
    bench!.textContent = ''
  }
}
