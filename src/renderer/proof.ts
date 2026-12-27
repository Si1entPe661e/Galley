import { useEffect, useMemo, useRef, useState } from 'react'
import { diff, uncommented } from '../shared/text'
import type { Change, Doc, Version } from '../shared/types'
import { type Figure, covers, figureAt, figureOf, nameOf, variant, wordy } from './figure'
import { ordinary } from './formula'
import { gradually } from './later'
import { PLAIN, placed } from './locate'
import { type Mark, type Said, borrow, reworded, sayings } from './marks'
import { flat, moved, stylesOf } from './paragraph'
import { type PdfFile, type Region, fontsOn, typeOf } from './pdf'
import { cutOf } from './sound'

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

/** 排的这些字，新版上一字不差地依次印着，后面也没有多出来的；夹着的公式只看长短。粗体、斜体一类，两边也要一样。 */
export function agrees(said: Said[], there: Letter[]): boolean {
  const runs: { text: string; styled: boolean[]; gap: number }[] = [{ text: '', styled: [], gap: 0 }]
  for (const s of said) {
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

async function judge(doc: Doc, v: Version, c: Change, mark: Mark, old: PdfFile, regions: Region[], learnt: () => void): Promise<Verdict> {
  // 只划掉几个字的，划的就是原来印着的
  if (mark.cuts.length && !mark.blocks.length) {
    // 只看源码说是删了几句话的，和新版对一遍
    if (cutOf(c)) await figureOf(doc, v, c)
    return 'keep'
  }
  const text = c.candidates[c.chosen]
  const figure = await figureOf(doc, v, c)
  if (!figure?.text) return 'keep'
  if (mark.crop) return 'crop'
  const { own, pair, styled } = figure.text
  // 旁边的字要挪到另一行，嵌在旧稿里看不出来
  if (parted(c.original, text)) return 'crop'
  if (!reworded(c)) {
    const index = await figure.fresh.index
    const mine = new Set(own.flatMap((r) => index.inside(r)))
    const differs = [...styled].some((j) => mine.has(pair.y[j])) || (pair.ids.length === 1 && moved(pair, figure.old, figure.fresh))
    if (!differs && diff(c.original, text).every((p) => p.kind === 'same' || ordinary(p.text))) return 'same'
  }
  if (!ordinary(c.original) || !ordinary(text) || !mark.blocks.length) return 'crop'
  // 新加的引用，编号先从新版上读来
  if (await borrow(c, old, figure.fresh, regions).catch(() => false)) learnt()
  const said = sayings(c, old)
  // 没有文献库时，新版上的引用只印成问号；原处排的还留着旧稿上的编号
  if (said && !text.includes('?') && figure.text.words.some((w) => w.text.includes('?') && w.at.some((r) => covers(own, r)))) return 'keep'
  if (!said || !agrees(said, await lettersOf(figure.fresh, own))) return 'crop'
  // 旧稿的框偏高时，字号会估大
  const index = await figure.fresh.index
  const sizes = (await stylesOf(figure.fresh, own.flatMap((r) => index.inside(r)))).map((s) => s.size).sort((a, b) => a - b)
  const { font, ratio, face, look } = mark.blocks[0]
  if (sizes.length && Math.abs(font / ratio / sizes[sizes.length >> 1] - 1) > 0.1) return 'crop'
  // 整句的字体也要一样，如小型大写的标题；字体是照拉丁字母认的，没有几个就不比
  if ((said.map((x) => ('text' in x ? x.text : '')).join('').match(/[A-Za-z]/g)?.length ?? 0) < 8) return 'keep'
  const base = (s: string) => s.split(' ').filter((x) => /^t[bic]$/.test(x)).join(' ')
  const now = await typeOf(figure.fresh, own)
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
      async (x) => void verdicts.set(x.id, await judge(doc, x.at, x.c, x.mark, file, regions.get(x.c.id) ?? [], learnt).catch((): Verdict => 'keep')),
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
