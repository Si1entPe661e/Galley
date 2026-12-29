import { useEffect, useMemo, useRef, useState } from 'react'
import { heading } from '../shared/looks'
import { byline } from '../shared/tex'
import { FOOTNOTE, MATH, diff, matched, plainTex, rejoined, uncommented, words } from '../shared/text'
import type { Change, Doc, Version } from '../shared/types'
import { type Figure, covers, figureAt, figureOf, nameOf, sizeIn, variant, wordy } from './figure'
import { ordinary } from './formula'
import { gradually } from './later'
import { PLAIN, placed } from './locate'
import { type Mark, type Said, borrow, printedChange, reworded, runsOf, sayings, tight } from './marks'
import { flat, moved, stylesOf } from './paragraph'
import { type PdfFile, type Region, fontsOn, regionsToRects, typeOf } from './pdf'
import { learn } from './references'
import { cutOf, fall } from './sound'
import { set } from './state'

// 原处排的字要和新排好的 PDF 核对：对得上的才留着，拿不准、对不上的，整段换成新 PDF 上的样子。
// 认不得的命令不必再教它认；以前全靠认命令时的那些表，存在 docs/archive/command-tables.md。

/** keep 留着原处排的，crop 换成新版的整段，same 是新版上看不出差别。 */
export type Verdict = 'keep' | 'crop' | 'same'

interface Letter {
  c: string
  font: string
  /** 在这一处外面，两头多看的。 */
  beyond?: boolean
}
/** 新版上这几行印着的字母和数字；两头各多看几个词。 */
async function lettersOf(file: PdfFile, at: Region[]): Promise<Letter[]> {
  const index = await file.index
  const own = at.flatMap((r) => index.inside(r))
  if (!own.length) return []
  const [a, b] = [Math.min(...own), Math.max(...own)]
  const near = [a - 2, a - 1, b + 1, b + 2]
  const list = [...own, ...near].filter((i) => index.words[i] !== undefined).sort((x, y) => x - y)
  const out: Letter[] = []
  for (const i of list) {
    const names = await fontsOn(file, index.edge(i).page + 1)
    for (const { c, item } of index.bits(i)) for (const k of flat(c)) out.push({ c: k, font: names.get(item.font ?? '') ?? '', beyond: near.includes(i) })
  }
  return out
}

/** 排的这些字都认得，新版上一字不差地依次印着，后面也没有多出来的；夹着的公式只看长短。粗体、斜体一类，两边也要一样。 */
export function agrees(said: Said[], there: Letter[]): boolean {
  const runs: { text: string; styled: boolean[]; gap: number }[] = [{ text: '', styled: [], gap: 0 }]
  for (const s of said) {
    if (!s) return false
    if ('gap' in s) {
      if (runs.at(-1)!.text) runs.push({ text: '', styled: [], gap: 0 })
      runs.at(-1)!.gap += s.gap + 4
      continue
    }
    const t = flat(s.text)
    runs.at(-1)!.text += t
    runs.at(-1)!.styled.push(...[...t].map(() => s.styled))
  }
  const list = runs.filter((r) => r.text)
  const all = there.map((l) => l.c).join('')
  const seat: number[] = []
  // 句尾是公式时，后面才可以有别的
  const last = runs.at(-1)!
  const spare = last.text ? 0 : 3 * last.gap + 12
  const failed = new Set<string>()
  const walk = (k: number, from: number): boolean => {
    if (k === list.length) return there.slice(from).filter((l) => !l.beyond).length <= spare
    if (failed.has(`${k} ${from}`)) return false
    const far = k || list[k].gap ? from + 3 * list[k].gap + 12 : from + 40
    for (let i = all.indexOf(list[k].text, from); i >= 0 && i <= far; i = all.indexOf(list[k].text, i + 1)) {
      seat[k] = i
      if (walk(k + 1, i + list[k].text.length)) return true
    }
    failed.add(`${k} ${from}`)
    return false
  }
  if (!list.length) return true
  if (!walk(0, 0)) return false
  const pairs = list.flatMap((r, k) => r.styled.map((styled, i) => ({ styled, font: there[seat[k] + i].font })))
  const count = new Map<string, number>()
  for (const p of pairs) if (!p.styled) count.set(p.font, (count.get(p.font) ?? 0) + 1)
  const [plain] = [...count].sort((x, y) => y[1] - x[1])[0] ?? []
  return plain === undefined || pairs.filter((p) => p.styled === (p.font === plain)).length <= Math.max(1, 0.02 * pairs.length)
}

/** 头上或末尾多了换行：和源码里本来的换行合在一起，从这里另起一段。 */
const parted = (was: string, now: string) => [/^\s*\n/, /\n\s*$/].some((re) => re.test(uncommented(now)) && !re.test(uncommented(was)))

/** 这几行上，同一栏里没有别的字。 */
async function alone(file: PdfFile, rs: Region[]): Promise<boolean> {
  const index = await file.index
  return rs.every(({ page, lines }) => {
    const own = new Set(index.inside({ page, lines }))
    const [low, high] = [Math.min(...lines.map((l) => l.x0)), Math.max(...lines.map((l) => l.x1))]
    const [x0, x1] = !file.edges[page - 1]?.columns ? [0, 1] : high < 0.51 ? [0, 0.5] : low > 0.49 ? [0.5, 1] : [0, 1]
    return index.inside({ page, lines: lines.map((l) => ({ ...l, x0, x1 })) }).every((i) => own.has(i))
  })
}

/** 新版上这几处印成了几截：换了行，或者隔开一大段（如并排的作者），都另算一截。 */
async function piecesIn(file: PdfFile, rs: Region[]): Promise<number> {
  const index = await file.index
  const own = rs.flatMap((r) => index.inside(r))
  const at = own.flatMap((i, k) => {
    const [a, b] = [index.edge(own[k - 1] ?? i, true), index.edge(i)]
    // 两个词之间夹着的标点也占地方
    const marks = index.pages[b.page].text.slice(a.c, b.c).replace(/\s/g, '').length
    return index.strip(b, index.edge(i, true)).map(({ page, lines: [l] }) => ({ ...l, page, wide: ((1.5 + marks) * (l.y1 - l.y0) * file.sizes[page - 1][1]) / file.sizes[page - 1][0] }))
  })
  return at.filter((l, i) => !i || l.page !== at[i - 1].page || Math.abs(l.y0 - at[i - 1].y0) > 0.5 * (l.y1 - l.y0) || l.x0 - at[i - 1].x1 > l.wide).length
}

/** 旧稿上要换掉的地方有没改到的话，新版上换来的里面却没有：框大了，或者认成了另一处相像的话。 */
async function strayed(f: Figure, changes: Change[]): Promise<boolean> {
  const [a, b] = [await f.old.index, await f.fresh.index]
  const { x, y, pair } = f.text?.pair ?? { x: f.before.flatMap((r) => a.inside(r)), y: f.after.flatMap((r) => b.inside(r)), pair: null }
  const [xs, ys] = [x.map((i) => a.words[i]), y.map((j) => b.words[j])]
  const met = pair ?? matched(xs, ys)
  const [split] = rejoined(xs, ys, met)
  const own = new Set(changes.flatMap((c) => words(plainTex(c.original)).map((w) => w.t)))
  return xs.filter((w, i) => met[i] < 0 && !split.has(i) && !own.has(w) && /\p{L}{3}|\p{Script=Han}/u.test(w)).length > 2
}

/** 居中的标题，前面的编号要跟着字的长短一起挪；不止一行的，原处排不成居中。 */
export async function recenter(figure: Figure, original: string, look: string): Promise<boolean> {
  const { pair, own } = figure.text!
  if (/\btm\b/.test(look) || !pair.old.some((p) => p.centered)) return false
  // 只改了标题里的几个字，源码里没有标题命令，首行也可能没动。
  return moved(pair, figure.old, figure.fresh) || pair.old.some((p) => p.centered && p.kind === 'heading' && p.parts[0].lines.length > 1) || (heading(original) && (await piecesIn(figure.fresh, own)) > 1)
}

/** 认不全的命令在两份 PDF 上印得一样。逐行比，标点也要一样，公式和脚注另算。 */
export async function sameLines(f: Figure, was: string, now: string): Promise<boolean> {
  const pair = f.text?.pair
  if (!pair?.x.length || pair.x.length !== pair.y.length || pair.ids.length !== 1 || f.text!.styled.size || f.gone.length || f.added.length || moved(pair, f.old, f.fresh)) return false
  if ([MATH, FOOTNOTE].some((re) => was.match(re)?.join('\n') !== now.match(re)?.join('\n'))) return false
  const read = async (file: PdfFile, rows: Region[]) => {
    const index = await file.index
    return regionsToRects(rows).map((r) => index.textIn(r)).join('\n')
  }
  const a = await read(f.old, f.before)
  return !!a.trim() && a === (await read(f.fresh, f.after))
}

async function judge(doc: Doc, v: Version, source: Change, mark: Mark, old: PdfFile, learnt: () => void): Promise<Verdict> {
  // 只划掉几个字的，划的就是原来印着的
  if (mark.cuts.length && !mark.blocks.length) {
    // 只看源码说是删了几句话的，和新版对一遍
    if (cutOf(source)) await figureOf(doc, v, source)
    return 'keep'
  }
  const figure = await figureOf(doc, v, source)
  const clipped = mark.blocks.some((b) => b.clipped)
  // 原处放不下，后面又让不出地方
  const stuck = tight(mark.blocks) && !mark.opened
  const size = figure ? sizeIn(figure) : 0
  /** 换上的图更好认：比原处排的大；原处没有排完、排得不对的，小一点也算。 */
  const better = (wrong = clipped) => size > (wrong ? 0.6 : Math.min(0.9, ...mark.blocks.map((b) => b.ratio)))
  /** 原处没有排完、字排得不对，又换不了：整页直接看新版。 */
  const give = (wrong = stuck && clipped): Verdict => {
    if (wrong) {
      fall(v.pdf!)
      set((s) => ({ checked: s.checked + 1 }))
    }
    return 'keep'
  }
  // 正文和页脚不能接着排，切不出完整的几行就看新版。
  const c = printedChange(source)
  if (!c) return figure?.text ? 'crop' : give(true)
  const text = c.candidates[c.chosen]
  // 署名的居中、分栏和图标随整行一起换；不能切开时看新版。只有一个名字的，照样在原处标。
  const names = [c.original, text].map(byline)
  if (names[0].length && names.some((n) => n.length !== 1 || /[\\$]/.test(n[0]))) return figure?.text ? 'crop' : give(true)
  const plain = ordinary(c.original) && ordinary(text)
  // 新加的引用，编号先从新版上读来
  const lent = !!figure && (await borrow(c, old, figure.fresh).catch(() => false))
  if (lent) learnt()
  const said = sayings(c, old)
  /** 新版上这几行印的就是这些字。只用到旧稿上有的，编号两边可以不同，照新版上的来比；新旧编号混在一句里，就要和新版印的一样。 */
  const matches = async (at: Region[]) => {
    await learn(figure!.fresh)
    return !said.includes(null) && agrees(lent ? said : sayings(c, figure!.fresh), await lettersOf(figure!.fresh, at))
  }
  if (!figure?.text?.pair.old.length) {
    if (!figure || !mark.blocks.length) return figure?.text ? 'crop' : 'keep'
    // 切不出几行来换的，和不成段的作者、单位、日期：字都排得出来，也没有分成更多截，就留着
    const own = await placed(doc, v, source, figure.fresh, 'new', false)
    const right = plain || (await matches(own))
    const fine = plain || (right && (await piecesIn(figure.fresh, own)) <= mark.blocks.reduce((n, b) => n + b.used.length, 0))
    if (fine && !stuck) return 'keep'
    if (figure.text) return 'crop'
    // 自己占着整行的，才换得了
    return better(clipped || !fine) && (await alone(figure.old, figure.before)) && (await alone(figure.fresh, figure.after)) && !(await strayed(figure, [c])) ? 'crop' : give(!right || (stuck && clipped))
  }
  if (mark.crop) return 'crop'
  const { own, pair, styled } = figure.text
  // 旁边的字要挪到另一行，嵌在旧稿里看不出来
  if (parted(c.original, text)) return 'crop'
  if (mark.blocks.length && !mark.dots.length && /\\[a-zA-Z]/.test(c.original + text) && (await sameLines(figure, c.original, text))) return 'same'
  if (!reworded(c)) {
    const index = await figure.fresh.index
    const mine = new Set(own.flatMap((r) => index.inside(r)))
    const differs = [...styled].some((j) => mine.has(pair.y[j])) || (pair.ids.length === 1 && moved(pair, figure.old, figure.fresh))
    if (!differs && diff(c.original, text).every((p) => p.kind === 'same' || ordinary(p.text))) return 'same'
  }
  if (!plain || !mark.blocks.length) return 'crop'
  if (stuck && (better() || clipped) && !(await strayed(figure, v.changes.filter((x) => pair.ids.includes(x.id))))) return better() ? 'crop' : give()
  const { font, ratio, face, look } = mark.blocks[0]
  if (await recenter(figure, c.original, look)) return 'crop'
  // 没有文献库时，新版上的引用只印成问号；原处排的还留着旧稿上的编号
  if (!said.includes(null) && !text.includes('?') && figure.text.words.some((w) => w.text.includes('?') && w.at.some((r) => covers(own, r)))) return 'keep'
  if (!(await matches(own))) return 'crop'
  // 旧稿的框偏高时，字号会估大
  const index = await figure.fresh.index
  const sizes = (await stylesOf(figure.fresh, own.flatMap((r) => index.inside(r)))).map((s) => s.size).sort((a, b) => a - b)
  if (sizes.length && Math.abs(font / ratio / sizes[sizes.length >> 1] - 1) > 0.1) return 'crop'
  // 整句的字体也要一样，如小型大写的标题；字体是照拉丁字母认的，没有几个就不比
  const runs = runsOf(said)
  if ((runs.map((x) => x.text).join('').match(/[A-Za-z]/g)?.length ?? 0) < 8) return 'keep'
  const base = (s: string) => s.split(' ').filter((x) => /^t[bick]$/.test(x)).join(' ')
  const now = await typeOf(figure.fresh, own, runs)
  return now.face === face && base(now.look) === base(look) ? 'keep' : 'crop'
}

const verdicts = new Map<string, Verdict>()

/** 新版还没有排好、或者还没有核对完的，不在里面；拿不准又正要核对的记作 null。 */
export function useProofs(doc: Doc, v: Version, changes: Change[], marks: Map<string, Mark>, regions: Map<string, Region[]>, file: PdfFile | null, here: () => number, on: boolean, idle: boolean, learnt: () => void): Map<string, Verdict | null> {
  const [, bump] = useState(0)
  const list = on
    ? changes.flatMap((c) => {
        const mark = marks.get(c.id)
        if (!mark || (mark.crop && !wordy(c)) || c.chosen < 0 || c.file === PLAIN || !c.candidates[c.chosen]?.trim() || !(mark.crop || mark.blocks.length || mark.dots.length || cutOf(c))) return []
        const at = variant(doc, v, c, c.chosen)
        const own = at?.changes.find((x) => x.id === c.id)
        return at && own ? [{ c: own, at, mark, id: nameOf(doc, at, own) }] : []
      })
    : []
  const key = list.map((x) => x.id).join()
  const now = useRef(list)
  now.current = list
  useEffect(() => {
    const rest = now.current.filter((x) => !verdicts.has(x.id))
    if (!file || !rest.length) return
    let live = true
    const page = here()
    void gradually(
      rest,
      (x) => Math.abs((regions.get(x.c.id)?.[0]?.page ?? page) - page),
      () => live,
      async (x) => void verdicts.set(x.id, await judge(doc, x.at, x.c, x.mark, file, learnt).catch((): Verdict => 'keep')),
      () => idle || bump((n) => n + 1),
      idle
    )
    return () => void (live = false)
  }, [key, file, idle])
  return useMemo(() => {
    const out = new Map<string, Verdict | null>()
    for (const { c, at, id } of list) {
      const known = verdicts.get(id)
      // 图久不用会丢掉，要重新备好
      if (known === 'crop' && !figureAt(doc, at, c)) void figureOf(doc, at, c).then((f) => f && bump((n) => n + 1), () => {})
      const hit = known === 'crop' && !figureAt(doc, at, c) ? null : known
      if (hit) out.set(c.id, hit)
      else if (cutOf(c)) continue
      else if (known === 'crop' || !ordinary(c.original) || !ordinary(c.candidates[c.chosen])) out.set(c.id, null)
    }
    return out
  }, [key, list.map((x) => `${verdicts.get(x.id)} ${!!figureAt(doc, x.at, x.c)}`).join()])
}

/** 换成新版的那一段。 */
export function pressedAt(doc: Doc, v: Version, c: Change): Figure | null {
  const at = variant(doc, v, c, c.chosen)
  const own = at?.changes.find((x) => x.id === c.id)
  const figure = at && own ? figureAt(doc, at, own) : null
  return figure?.text ? figure : null
}
