import { useEffect, useMemo, useState } from 'react'
import { focus } from '../shared/context'
import { authorBlock, called, noteParts, pictured, staged } from '../shared/looks'
import { tabular } from '../shared/tables'
import { byline } from '../shared/tex'
import { byRow, plainTex, rejoined, uncommented, words } from '../shared/text'
import type { Change, Doc, Rect, Version } from '../shared/types'
import { newcomers } from './authors'
import { unfolded } from './formula'
import { type Foot, footOf, severed } from './bands'
import { DISPLAY, crossed, placed, resembling } from './locate'
import { addedIn } from './marks'
import { type Pair, firsts, paired, restyled, wordsOf } from './paragraph'
import { INK, type PdfFile, type Region, type TextIndex, besides, columnOf, enclose, inkOf, openPdf, regionsToRects } from './pdf'
import { cutOf, fall, leaking, refute } from './sound'
import { attempt, basis, get, partway, set, versionOf } from './state'
import { symbolMarks } from './tables'
import type { Room } from './told'
import { sideways } from './turned'

// 表格、公式、图和自定义的排版命令无法用文字重排，改为截取重新排好的 PDF。

export interface Figure {
  old: PdfFile
  before: Region[]
  fresh: PdfFile
  after: Region[]
  /** 两边各自独有的文字。 */
  gone: Region[]
  added: Region[]
  /** 旧版面上各块左右各空着多少：到这一栏的边缘，或者碰到别的字为止。单位 pt。 */
  room: [left: number, right: number][]
  /** 新的第 i 块照它在新版上的横向位置放进旧的第 k 块，在那一块左边以右多远。单位 pt。 */
  seat: number[][]
  /** 换的是几行文字：它在新版上的句子、旧的每块里放新的哪几行、新旧各段怎样对上。 */
  text?: { own: Region[]; share: Region[][]; pair: Pair; styled: Set<number>; words: Word[] }
  /** 各块下面要让地方时从哪里切开；旁边还印着别的、一切就切断的为空。 */
  foot: (Foot | null)[]
}
/** 新版上的一个词，连同它后面的标点和空白；old 是它在旧稿上的位置，by 是哪一处写的。 */
export interface Word {
  text: string
  /** 行末断开的，两行各占一处。 */
  at: Rect[]
  old?: Rect[]
  by?: string
}

/** 旧的一块左右各空着多少。wide 是换上去的照新版上的位置从哪里到哪里：本来就印到了栏外的，也让它到那里。 */
async function roomOf(file: PdfFile, r: Region, wide: [number, number]): Promise<[number, number]> {
  const [l] = r.lines
  const [column, { width, height, dark }] = await Promise.all([columnOf(file, r), inkOf(file, r.page)])
  const [left, right] = [Math.max(0, Math.min(column[0], wide[0])), Math.min(1, Math.max(column[1], wide[1]))]
  const blank = (x: number) => {
    for (let y = Math.floor(l.y0 * height); y < Math.min(height, l.y1 * height); y++) if (dark[y * width + x]) return false
    return true
  }
  const free = (from: number, step: 1 | -1, end: number) => {
    let n = 0
    while ((end - from) * step > n && blank(from + n * step)) n++
    // 碰到公式的编号一类，留一点空
    return Math.max(0, (end - from) * step > n ? n / INK - 4 : n / INK)
  }
  return [free(Math.floor(l.x0 * width) - 1, -1, Math.floor(left * width)), free(Math.ceil(l.x1 * width), 1, Math.ceil(right * width))]
}

/** 公式的编号：连着它一起框是哪一块，本来框没框进来，离上边多远（pt）。 */
async function numberOf(file: PdfFile, r: Region) {
  const [l] = r.lines
  const { tag: it } = await besides(file, r)
  if (!it) return null
  const all: Region = { page: r.page, lines: [{ ...l, x0: Math.min(l.x0, it.x), x1: Math.max(l.x1, it.x + it.w) }] }
  return { all, within: it.x > l.x0 && it.x < l.x1, top: (it.y - l.y0) * file.sizes[r.page - 1][1] }
}
/** 换下来的才是换上去的：公式太宽，编号挤到了下一行，一边就框进来了；公式高矮变了，编号也跟着上下挪。两边都连着编号框。 */
async function numbered(old: PdfFile, before: Region[], fresh: PdfFile, after: Region[]): Promise<[Region[], Region[]]> {
  if (before.length !== 1 || after.length !== 1) return [before, after]
  const [a, b] = await Promise.all([numberOf(old, before[0]), numberOf(fresh, after[0])])
  if (!a || !b) return [before, after]
  // 矮了的放在正中
  const slack = Math.max(0, sizeOf(old, before[0]).h - sizeOf(fresh, after[0]).h) / 2
  return a.within !== b.within || Math.abs(slack + b.top - a.top) > 1 ? [[a.all], [b.all]] : [before, after]
}

/** 新的一块放进旧的这一块：和它在新版上的横向位置一样。换了栏的跟着栏走，两栏宽窄不同的放在正中。 */
async function seatOf(old: PdfFile, b: Region, fresh: PdfFile, r: Region): Promise<number> {
  const [w, u] = [old.sizes[b.page - 1][0], fresh.sizes[r.page - 1][0]]
  const [from, to] = [await columnOf(old, b), await columnOf(fresh, r)]
  if (Math.abs((from[1] - from[0]) * w - (to[1] - to[0]) * u) > 0.1 * w) return (sizeOf(old, b).w - sizeOf(fresh, r).w) / 2
  const by = from[0] * w - to[0] * u
  // 栏的边缘是估的，差一点就是同一处
  return r.lines[0].x0 * u + (Math.abs(by) > 0.02 * w ? by : 0) - b.lines[0].x0 * w
}

/** 图片里变动的字多到这个程度就不再标出。 */
const MOST = 0.85

/** 两边各有哪些字，怎样对上；太多的不对。 */
async function met(old: PdfFile, ra: Region[], fresh: PdfFile, rb: Region[]): Promise<Pick<Pair, 'x' | 'y' | 'pair'> | null> {
  const [a, b] = [await old.index, await fresh.index]
  const [x, y] = [ra.flatMap((r) => a.inside(r)), rb.flatMap((r) => b.inside(r))]
  return x.length * y.length > 2e7 ? null : { x, y, pair: byRow(wordsOf(a, x, ra), wordsOf(b, y, rb), firsts(a, old.sizes, x), firsts(b, fresh.sizes, y)) }
}

async function marksOf(old: PdfFile, ra: Region[], fresh: PdfFile, rb: Region[], known: Pick<Pair, 'x' | 'y' | 'pair'> | null, whole = false): Promise<Pick<Figure, 'gone' | 'added'> & { styled: Set<number> }> {
  if (!known?.x.length || !known.y.length) return { gone: [], added: [], styled: new Set() }
  const { x, y, pair } = known
  const [a, b] = [await old.index, await fresh.index]
  const [sx, sy] = rejoined(x.map((i) => a.words[i]), y.map((i) => b.words[i]), pair)
  // 字没有变、换了字体或大小的，也算改过
  const styled = await restyled(old, x, fresh, y, pair, whole ? [ra, rb] : undefined).catch(() => new Set<number>())
  const kept = new Set(pair.filter((j) => j >= 0 && !styled.has(j)))
  const runs = (index: TextIndex, list: number[], same: (k: number) => boolean, all: Region[]) => {
    const out: Region[] = []
    let n = 0
    for (let k = 0; k < list.length; k++) {
      if (same(k)) continue
      let e = k
      while (e + 1 < list.length && !same(e + 1) && list[e + 1] === list[e] + 1 && index.turned(list[e + 1]) === index.turned(list[k])) e++
      n += e - k + 1
      out.push(...index.strip(index.edge(list[k]), index.edge(list[e], true)).filter((r) => all.some((q) => q.page === r.page)))
      k = e
    }
    return n > list.length * MOST ? [] : out
  }
  return { gone: runs(a, x, (k) => kept.has(pair[k]) || sx.has(k), ra), added: runs(b, y, (k) => kept.has(k) || sy.has(k), rb), styled }
}

async function wordsIn(old: PdfFile, fresh: PdfFile, { x, y, pair, by }: Pair): Promise<Word[]> {
  const [a, b] = [await old.index, await fresh.index]
  const home = new Map(pair.flatMap((j, i): [number, number][] => (j >= 0 ? [[j, x[i]]] : [])))
  return y.flatMap((k, j) => {
    const [from, end] = [b.edge(k), b.edge(k, true)]
    const next = y[j + 1] === k + 1 ? b.edge(k + 1) : null
    const text = b.pages[from.page].text.slice(from.c, next?.page === from.page ? next.c : end.c + (/^[^\s\p{L}\p{N}]*/u.exec(b.pages[end.page].text.slice(end.c, end.c + 4))?.[0].length ?? 0)).replace(/\s+/g, ' ') + (next?.page !== from.page && j < y.length - 1 ? ' ' : '')
    const at = regionsToRects(b.strip(from, end))
    const i = home.get(j)
    return at.length ? [{ text, at, old: i === undefined ? undefined : regionsToRects(a.strip(a.edge(i), a.edge(i, true))), by: by.get(j) }] : []
  })
}

const flat = (list: string[]) => ` ${list.join(' ')} `
/** 两块互相盖着。 */
export const over = ({ page: p, lines: [a] }: Region, { page: q, lines: [b] }: Region) => p === q && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.01 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.005

/** 照这样换上去会错位：几块互相盖着，大小差得太多，或者框进了旁边的字、漏掉了自己的字。 */
export async function misplaced(f: Figure, both: Pick<Pair, 'x' | 'y' | 'pair'> | null, c: Change, changes: Change[]): Promise<boolean> {
  for (const list of [f.before, f.after]) if (list.some((r, i) => list.slice(i + 1).some((q) => over(r, q)))) return true
  const sides = [{ file: f.old, at: f.before, tex: c.original }, { file: f.fresh, at: f.after, tex: c.candidates[c.chosen] ?? '' }]
  const display = sides.every((s) => DISPLAY.test(s.tex))
  const [old, fresh] = [await f.old.index, await f.fresh.index]
  // 框里印的有几成是这条公式
  const read = (k: 0 | 1, rs: Region[]) => rs.map((r) => (k ? fresh : old).read(r)).join(' ')
  const like = (k: 0 | 1, rs: Region[], least?: number) => resembling(sides[k].tex, read(k, rs), least) ?? NaN
  if (f.before.some((b, k) => {
    const { regions, fit } = fitting(f, k, lacking(f, k))
    if (fit < (f.foot[k] === null ? 0.8 : 0.6)) return regions.length > 0
    if (regions.every((r) => sizeOf(f.old, b).w > 0.6 * sizeOf(f.fresh, r).w)) return false
    // 宽出这么多的，旧的那一块多半找错了：除非印的就是它，两旁又空着，正好照新版上的样子放
    const at = seated(f, k, fit)
    return (display && !(like(0, [b], 1) > 0.5 && like(1, regions, 1) > 0.5)) || fit < 0.97 || regions.some((r, i) => Math.abs(at[i] - f.seat[k][f.after.indexOf(r)] - (sizeOf(f.fresh, r).w * (1 - fit)) / 2) > 3)
  })) return true
  if (display) {
    // 只有一边印的是它，或者只有一边旁边还有别的字：找到了别处，或者漏掉了自己的一截
    const [was, now] = [like(0, f.before), like(1, f.after)]
    if (Math.min(was, now) < 0.35 && Math.max(was, now) > 0.5) return true
    const [a, b] = await Promise.all(sides.map(async ({ file, at }) => { const list = await Promise.all(at.map((r) => besides(file, r))); return { near: list.some((x) => x.near.length), said: list.map((x) => x.said).join(' ') } }))
    const [x, y] = [read(0, f.before), read(1, f.after)]
    if (a.near !== b.near || crossed([a.said, b.said], [x, y]) || crossed([b.said, a.said], [y, x])) return true
  }
  if (!both) return false
  const { x, y, pair } = both
  const kept = new Set(pair)
  // 表格在另一个文件里时，字是那一处改的
  const said = (list: string[]) => list.map((s) => flat(words(plainTex(s)).map((w) => w.t))).join('|')
  return leaking({ words: old.words, own: x }, { words: fresh.words, own: y }, (j) => kept.has(j), said(changes.flatMap((x) => x.candidates[x.chosen] ?? []))) || leaking({ words: fresh.words, own: y }, { words: old.words, own: x }, (i) => pair[i] >= 0, said(changes.map((x) => x.original)))
}

/** 竖着的一块长了，要在下面让出地方，旁边竖着的几行会从中间切开。 */
export async function severing(f: Figure): Promise<boolean> {
  const index = await f.old.index
  return f.before.some((r, k) => {
    if (fitting(f, k).fit > 0.8) return false
    const own = index.inside(r)
    const { y1 } = r.lines[0]
    return own.filter((i) => index.turned(i)).length * 2 > own.length && index.pages[r.page - 1].items.some((it) => it.advance && it.y < y1 - 0.005 && it.y + it.h > y1 + 0.005)
  })
}

/** 这样切不干净：边上切到了笔画，带进了没改到的话，和别的改动叠着，或者要让地方的那里还印着别的。 */
async function ragged(f: Figure, both: Pick<Pair, 'x' | 'y' | 'pair'> | null, c: Change, doc: Doc, v: Version): Promise<boolean> {
  for (const [file, rs] of [[f.old, f.before], [f.fresh, f.after]] as const) for (const r of rs) if (await severed(file, r)) return true
  if (f.before.some((_, k) => f.foot[k] === null && excess(f, k))) return true
  for (const o of v.changes) {
    if (o.id === c.id || o.chosen < 0) continue
    // 两边都整个在里面，或者都不沾边
    const at = await Promise.all(([[f.old, 'old', f.before], [f.fresh, 'new', f.after]] as const).map(async ([file, side, rs]) => {
      const lines = (await placed(doc, v, o, file, side, false).catch(() => [])).flatMap((q) => q.lines.map((l): Region => ({ page: q.page, lines: [l] })))
      return !lines.length ? null : lines.every((q) => rs.some((r) => r.page === q.page && inside(q.lines[0], r.lines[0]))) ? 1 : lines.some((q) => rs.some((r) => over(r, q))) ? 2 : 0
    }))
    if (at.includes(2) || (at.includes(0) && at.includes(1))) return true
  }
  if (!both) return false
  const [a, b] = [await f.old.index, await f.fresh.index]
  const [xs, ys] = [both.x.map((i) => a.words[i]), both.y.map((j) => b.words[j])]
  const [[sx, sy], met] = [rejoined(xs, ys, both.pair), new Set(both.pair)]
  const said = (list: string[]) => new Set(list.flatMap((s) => words(plainTex(s)).map((w) => w.t)))
  const [was, now] = [said(v.changes.map((x) => x.original)), said(v.changes.flatMap((x) => x.candidates[x.chosen] ?? []))]
  const real = (w: string) => /\p{L}{3}/u.test(w)
  return xs.some((w, i) => both.pair[i] < 0 && !sx.has(i) && real(w) && !was.has(w)) || ys.some((w, j) => !met.has(j) && !sy.has(j) && real(w) && !now.has(w))
}
const inside = (l: Region['lines'][number], r: Region['lines'][number]) => l.x0 > r.x0 - 0.004 && l.x1 < r.x1 + 0.004 && l.y0 > r.y0 - 0.004 && l.y1 < r.y1 + 0.004

/** 除了删掉的那几句，新版上还有别的不同；或者找到的那几句不在这一块里，是别处一样的话。 */
async function beyondCut(f: Figure, styled: number, c: Change, struck: Region[]): Promise<boolean> {
  if (f.added.length || styled) return true
  const inside = (page: number, y: number) => f.before.some((r) => r.page === page && y > r.lines[0].y0 - 0.01 && y < r.lines[0].y1 + 0.01)
  if (!struck.every((r) => r.lines.every((l) => inside(r.page, (l.y0 + l.y1) / 2)))) return true
  const index = await f.old.index
  const cut = new Set(words(cutOf(c)!.map((p) => plainTex(p.text)).join(' ')).map((w) => w.t))
  // “注：”是命令自己印的，也跟着没了
  return f.gone.flatMap((r) => index.inside(r)).filter((i) => !cut.has(index.words[i])).length > 3
}

/** 脚注、署名和展开后仍是一段话的排版命令，都照整行换、逐行核对。 */
export const wordy = (c: Change) => !!noteParts(c) || byline(c.original).length > 0 || (called(c) && ![c.original, ...c.candidates].some((s) => staged(unfolded(uncommented(s)))))

const figures = new Map<string, Promise<Figure | null>>()
const ready = new Map<string, Figure>()

/** 哪一处、哪个方案，新旧各是哪份 PDF。 */
export const nameOf = (doc: Doc, v: Version, c: Change) => `${basis(doc, versionOf(doc, v.parentId)!).pdf} ${versionOf(doc, v.parentId)?.synctex} ${v.pdf} ${v.synctex} ${c.id} ${c.chosen}`

/** 已经截好的图。 */
export const figureAt = (doc: Doc, v: Version, c: Change) => ready.get(nameOf(doc, v, c))

/** v 里选中的方案在新旧两份 PDF 上的样子。 */
export function figureOf(doc: Doc, v: Version, c: Change): Promise<Figure | null> {
  const base = basis(doc, versionOf(doc, v.parentId)!).pdf
  if (!base || !v.pdf) return Promise.resolve(null)
  const id = nameOf(doc, v, c)
  let p = figures.get(id)
  if (!p) {
    const mine = (p = (async () => {
      const [old, fresh] = await Promise.all([openPdf(doc.id, base), openPdf(doc.id, v.pdf!)])
      let [before, after] = [await placed(doc, v, c, old, 'old', false, true), await placed(doc, v, c, fresh, 'new', false, true)]
      const split = authorBlock(c) || noteParts(c)?.whole
      if (!split && (!before.length || !after.length)) return null
      /** 换的是几行字：一块一块照新版上的样子放。 */
      const prose = async (pair: Pair): Promise<Figure> => {
        const { before, after, share, foot } = pair
        const { styled, ...marks } = await marksOf(old, before, fresh, after, pair)
        const own = await placed(doc, v, c, fresh, 'new', false)
        // 编号和首词印成一个词时，整行对不上也能照注里的改字标。
        if (split || !marks.added.length) {
          const extra = authorBlock(c) ? newcomers(await old.index, await fresh.index, own).filter((r) => !regionsToRects(marks.added).some((m) => covers([r], m))) : noteParts(c) ? await addedIn(c, fresh, own) : []
          marks.added.push(...extra.filter((r) => !regionsToRects([r]).some((l) => covers(marks.added, l))))
        }
        const figure: Figure = { old, fresh, before, after, ...marks, room: before.map(() => [0, 0]), seat: [], text: { own, share, pair, styled, words: await wordsIn(old, fresh, pair) }, foot }
        ready.set(id, figure)
        return figure
      }
      const turned = sideways(before) || sideways(after)
      const pair = turned || (pictured(c) && !wordy(c)) ? null : await paired(doc, v, c, old, fresh).catch(() => null)
      if (pair) return prose(pair)
      if (split) return null
      if (!pictured(c)) [before, after] = await Promise.all([enclose(old, before, true), enclose(fresh, after, true)])
      ;[before, after] = await numbered(old, before, fresh, after)
      const both = await met(old, before, fresh, after)
      const { styled, ...marks } = await marksOf(old, before, fresh, after, both, true)
      if (tabular(focus(c).text)) {
        const symbols = symbolMarks(await old.index, before, await fresh.index, after)
        // 整行新增时，两个词之间的符号已经在底色里。
        for (const side of ['gone', 'added'] as const) marks[side].push(...symbols[side].filter((r) => !covers(marks[side], regionsToRects([r])[0])))
      }
      const seat = await Promise.all(before.map((b) => Promise.all(after.map((r) => seatOf(old, b, fresh, r)))))
      const room = await Promise.all(before.map((b, k) => {
        const from = seat[k].map((x) => x / old.sizes[b.page - 1][0] + b.lines[0].x0)
        return roomOf(old, b, [Math.min(...from), Math.max(...from.map((x, i) => x + sizeOf(fresh, after[i]).w / old.sizes[b.page - 1][0]))])
      }))
      const figure: Figure = { old, before, fresh, after, room, seat, ...marks, foot: await Promise.all(before.map((r) => footOf(old, r))) }
      const wrong = (await severing(figure)) || (pictured(c) && (await misplaced(figure, both, c, v.changes)))
      const band = pictured(c) && !turned && (wrong || (await ragged(figure, both, c, doc, v))) ? await paired(doc, v, c, old, fresh).catch(() => null) : null
      if (wrong && !band) fall(v.pdf!)
      const more = !!cutOf(c) && (wrong || (await beyondCut(figure, styled.size, c, await placed(doc, v, c, old, 'old', false))))
      if (more) refute(c)
      if (band) await prose(band)
      else ready.set(id, figure)
      if (wrong || more || band) set((s) => ({ checked: s.checked + 1 }))
      return ready.get(id)!
    })())
    figures.set(id, p)
    const drop = () => void (figures.get(id) === mine && (figures.delete(id), ready.delete(id)))
    // 位置可能要等 SyncTeX 生成后才找得到
    p.then((f) => f || drop(), drop)
    // 一次改很多处时，眼前要用的不能互相挤掉
    if (figures.size > 1200) {
      const old = figures.keys().next().value!
      figures.delete(old)
      ready.delete(old)
    }
    return p
  }
  // PDF 久不用会释放，重新打开后要用新的那份
  return p.then(async (f) => {
    if (!f) return f
    const [old, fresh] = await Promise.all([openPdf(doc.id, base), openPdf(doc.id, v.pdf!)])
    return old === f.old && fresh === f.fresh ? f : { ...f, old, fresh }
  })
}

const choices = (v: Version, c: Change, i: number) => v.changes.map((x) => (x.id === c.id ? i : x.chosen))

/** 改选第 i 个方案时的版本；还没有排版过则为 null。 */
export function variant(doc: Doc, v: Version, c: Change, i: number): Version | null {
  if (partway(v)) {
    const p = i === c.chosen ? v.proofs?.find((x) => (x.only ?? x.ids).includes(c.id)) : undefined
    return p ? { ...v, pdf: p.pdf, synctex: p.synctex, changes: v.changes.filter((x) => p.ids.includes(x.id)) } : null
  }
  if (i === c.chosen) return v.building || !v.pdf ? null : v
  const changes = v.changes.map((x) => (x.id === c.id ? { ...x, chosen: i } : x))
  if (get().compare) {
    const other = versionOf(doc, c.from?.[i]?.[0])
    return other?.pdf ? { ...v, id: other.id, changes, pdf: other.pdf, building: false } : null
  }
  const built = v.builds[choices(v, c, i).join()]
  return built?.pdf ? { ...v, changes, ...built, building: false } : null
}

/** 第 i 个方案还要等排版。 */
export const waiting = (v: Version, c: Change, i: number) => !get().compare && v.status === 'ready' && !!v.pdf && !!c.candidates[i]?.trim() && i !== c.chosen && !(choices(v, c, i).join() in v.builds)

/** 第 i 个方案的图片；重新排版期间保留原来的。没有时为 null，还没有截好时没有值。 */
export function useFigure(doc: Doc, v: Version, c: Change, i: number, on = true): Figure | null | undefined {
  const [{ of, figure }, setFigure] = useState<{ of: string; figure: Figure | null }>({ of: '', figure: null })
  const at = on && i >= 0 ? variant(doc, v, c, i) : null
  const key = at ? `${at.pdf} ${at.synctex} ${versionOf(doc, v.parentId)?.synctex} ${c.id} ${i}` : ''
  useEffect(() => {
    if (!at) return
    let live = true
    void figureOf(doc, at, at.changes.find((x) => x.id === c.id)!).catch(() => null).then((figure) => live && setFigure({ of: key, figure }))
    return () => void (live = false)
  }, [key])
  return figure ?? (!key || of === key ? null : undefined)
}

/** 一处换上的图，第 k 块要在下面让出地方。 */
export interface Growth extends Room {
  id: string
  k: number
}
const LEVEL: Growth[] = []

/** 各处换上的图要让出多少地方。 */
export function useGrowth(doc: Doc, v: Version, changes: Change[]): Growth[] {
  const [seen, setSeen] = useState(0)
  const drawn = changes.flatMap((c) => {
    const at = variant(doc, v, c, c.chosen)
    return at ? [{ at, c: at.changes.find((x) => x.id === c.id)! }] : []
  })
  const key = drawn.map(({ at, c }) => nameOf(doc, at, c)).join()
  useEffect(() => {
    let live = true
    // 一起算好再让，页面只动一次
    if (drawn.length) void Promise.all(drawn.map(({ at, c }) => figureOf(doc, at, c).catch(() => null))).then(() => live && setSeen((n) => n + 1))
    return () => void (live = false)
  }, [key])
  return useMemo(() => {
    const out = drawn.flatMap(({ at, c }) => {
      const figure = figureAt(doc, at, c)
      return figure ? figure.before.map((region, k) => ({ id: c.id, k, region, need: lacking(figure, k), ...figure.foot[k] })).filter((g) => g.need) : []
    })
    return out.length ? out : LEVEL
  }, [key, seen])
}

/** 打开一处修改时，在后台把没有选中的方案也排出来。 */
export function usePreviews(doc: Doc, v: Version, c: Change, on: boolean) {
  // 还没收尾时要不到，等它就绪
  const next = on && !get().compare && doc.main && v.status === 'ready' && !v.building && v.pdf ? c.candidates.findIndex((t, i) => t.trim() && i !== c.chosen && !(choices(v, c, i).join() in v.builds)) : -1
  useEffect(() => {
    if (next < 0) return
    const timer = setTimeout(() => void attempt(window.api.preview(doc.id, v.id, c.id, next)), 400)
    return () => clearTimeout(timer)
  }, [next, v.id, c.id, choices(v, c, next).join()])
}

const span = (r: Region) => ({ w: r.lines[0].x1 - r.lines[0].x0, h: r.lines[0].y1 - r.lines[0].y0 })
export const sizeOf = (file: PdfFile, r: Region) => ({ w: span(r).w * file.sizes[r.page - 1][0], h: span(r).h * file.sizes[r.page - 1][1] })

/** 第 k 块连同两旁的空白有多宽。 */
const widest = ({ old, before, room }: Figure, k: number) => sizeOf(old, before[k]).w + room[k][0] + room[k][1]

/** 差这么一点看不出来，不缩小，也不另外让地方。 */
const LITTLE = 0.5
export const headroom = (figure: Figure, k: number) => figure.foot?.[k]?.rule ? 8 : 0
/** 换上的图照原来的大小放，比第 k 块高出多少（pt）。 */
function excess(figure: Figure, k: number): number {
  const need = fitting(figure, k).regions.map((r) => sizeOf(figure.fresh, r))
  const all = headroom(figure, k) + need.reduce((n, s) => n + s.h, 0) * Math.min(1, widest(figure, k) / Math.max(1, ...need.map((s) => s.w)))
  const has = sizeOf(figure.old, figure.before[k]).h
  return all > has + LITTLE ? all - has : 0
}
/** 第 k 块下面要另外让出多少地方。旁边的东西不能切开，那里只缩小一点。 */
export const lacking = (figure: Figure, k: number) => (figure.foot[k] === null ? 0 : excess(figure, k))

/** 换上的图在旧稿里有多大，1 是原来的大小；要切开旁边的东西才放得下的是 0。 */
export const sizeIn = (figure: Figure) => Math.min(...figure.before.map((_, k) => {
  const { fit } = fitting(figure, k, lacking(figure, k))
  return fit > 0.8 || figure.foot[k] !== null ? fit : 0
}))

const shares = new WeakMap<Figure, Region[][]>()

/** 新旧块数不同时，新的依次分到旧的各块里，高矮尽量相称；第一块里总有东西。 */
function shared(figure: Figure): Region[][] {
  const { old, before, fresh, after } = figure
  if (figure.text) return figure.text.share
  if (before.length === after.length) return after.map((r) => [r])
  const known = shares.get(figure)
  if (known) return known
  const has = before.map((r) => sizeOf(old, r).h)
  const need = after.map((r) => sizeOf(fresh, r).h)
  let best = { off: Infinity, at: after.map(() => 0) }
  const walk = (at: number[]) => {
    if (at.length < Math.min(after.length, 8)) {
      for (let k = at.at(-1) ?? 0; k < (at.length ? before.length : 1); k++) walk([...at, k])
      return
    }
    const off = has.reduce((n, h, k) => n + Math.abs(h - need.reduce((m, x, i) => m + ((at[i] ?? at.at(-1)) === k ? x : 0), 0)), 0)
    if (off < best.off - 1) best = { off, at }
  }
  if (before.length < 6) walk([])
  const out = before.map((_, k) => after.filter((_, i) => (best.at[i] ?? best.at.at(-1)) === k))
  shares.set(figure, out)
  return out
}

/** 旧版面第 k 块里放哪几块新的，以及要缩到多小。more 是下面另外让出来的高度。 */
export function fitting(figure: Figure, k: number, more = 0): { regions: Region[]; fit: number } {
  const { old, before, fresh } = figure
  const regions = shared(figure)[k]
  const room = sizeOf(old, before[k])
  const need = regions.map((r) => sizeOf(fresh, r))
  return { regions, fit: Math.min(1, widest(figure, k) / Math.max(1, ...need.map((s) => s.w)), Math.max(0, room.h + more + LITTLE - headroom(figure, k)) / (need.reduce((n, s) => n + s.h, 0) || 1)) }
}

/** 第 k 块里的各块新的放在旧块左边以右多远：照新版上的位置，伸到别的字上了才往里挪。单位 pt。 */
export function seated(figure: Figure, k: number, fit: number): number[] {
  const { old, before, fresh, after, room, seat, text } = figure
  const [[left, right], has] = [room[k], sizeOf(old, before[k]).w]
  return shared(figure)[k].map((r) => {
    if (text) return 0
    const { w } = sizeOf(fresh, r)
    return Math.max(-left, Math.min(seat[k][after.indexOf(r)] + (w - w * fit) / 2, has + right - w * fit))
  })
}

/** 换上新图以后，旧版面第 k 块实际占到的范围。 */
export function spread(figure: Figure, k: number, tall = 0): Region {
  const { page, lines: [l] } = figure.before[k]
  const { regions, fit } = fitting(figure, k, tall)
  const [at, pw] = [seated(figure, k, fit), figure.old.sizes[page - 1][0]]
  const ends = regions.map((r, i) => l.x0 + (at[i] + sizeOf(figure.fresh, r).w * fit) / pw)
  return { page, lines: [{ ...l, x0: Math.min(l.x0, ...at.map((x) => l.x0 + x / pw)), x1: Math.max(l.x1, ...ends) }] }
}

/** 新版上的几行，跟着第 k 块换上的图落在页面的哪里；box 是这一块现在占的地方。 */
export function landed(figure: Figure, k: number, tall: number, { page, lines: [box] }: Region, [pw, ph]: [number, number], own: Region[]): Region[] {
  const { regions, fit } = fitting(figure, k, tall)
  const out: Region = { page, lines: [] }
  let top = box.y0 + headroom(figure, k) / ph
  for (const { page: n, lines: [r] } of regions) {
    const [w, h] = figure.fresh.sizes[n - 1]
    const at = (l: Region['lines'][number]) => ({ x0: box.x0 + ((l.x0 - r.x0) * w * fit) / pw, x1: box.x0 + ((l.x1 - r.x0) * w * fit) / pw, y0: top + ((l.y0 - r.y0) * h * fit) / ph, y1: top + ((l.y1 - r.y0) * h * fit) / ph })
    const mid = (l: Region['lines'][number]) => (l.y0 + l.y1) / 2
    out.lines.push(...own.filter((o) => o.page === n).flatMap((o) => o.lines).filter((l) => mid(l) > r.y0 && mid(l) < r.y1 && l.x1 > r.x0 && l.x0 < r.x1).map(at))
    top += ((r.y1 - r.y0) * h * fit) / ph
  }
  return out.lines.length ? [out] : []
}

/** 这几行里有没有这个字。 */
export const covers = (rs: Region[], o: Rect) => rs.some((r) => r.page === o.page && r.lines.some((l) => o.x + o.w / 2 > l.x0 && o.x + o.w / 2 < l.x1 && o.y + o.h / 2 > l.y0 && o.y + o.h / 2 < l.y1))
/** 一行一行地并起来。 */
export function rowsOf(rects: Rect[]): Region[] {
  const out: Region[] = []
  for (const r of rects) {
    const last = out.at(-1)
    const l = last?.page === r.page ? last.lines.at(-1) : undefined
    const line = { x0: r.x, x1: r.x + r.w, y0: r.y, y1: r.y + r.h }
    if (l && Math.min(l.y1, line.y1) - Math.max(l.y0, line.y0) > 0.4 * Math.min(l.y1 - l.y0, r.h) && line.x0 > l.x0 - 0.01) Object.assign(l, { x1: Math.max(l.x1, line.x1), y0: Math.min(l.y0, line.y0), y1: Math.max(l.y1, line.y1) })
    else if (l && line.y0 > l.y0 && line.y0 - l.y1 < 2 * r.h) last!.lines.push(line)
    else out.push({ page: r.page, lines: [line] })
  }
  return out
}
/** 旧稿上的几行，新版的这一段里是哪几行；写的字换掉了的，算在那处修改上。 */
export function carried({ text }: Figure, rs: Region[], ids: string[]): Region[] {
  const list = text!.words.filter((w) => w.old?.some((o) => covers(rs, o)) || (w.by && ids.includes(w.by)))
  if (list.length || !rs.length) return rowsOf(list.flatMap((w) => w.at))
  // 那几个字都删掉了：标在挨着的那个词上
  const [{ page, lines: [l] }] = rs
  const far = (w: Word) => Math.min(...(w.old ?? []).map((o) => (o.page === page ? 0 : 9) + 3 * Math.abs(o.y - l.y0) + Math.abs(o.x + o.w - l.x0)))
  const near = text!.words.filter((w) => w.old?.length).sort((a, b) => far(a) - far(b))[0]
  return near ? rowsOf(near.at) : []
}

export { called, defines, pictured } from '../shared/looks'
