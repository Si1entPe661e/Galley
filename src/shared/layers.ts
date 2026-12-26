import type { Change } from './types'

// 没有自己的 PDF 的版本，几次修改叠在同一份 PDF 上。这里把它们合成一层：每处的原文都是那份 PDF 上印着的，互不重叠。

interface Spot {
  file: string
  /** 在那份 PDF 的文字里从哪里开始，原来是什么，现在是什么。 */
  offset: number
  original: string
  text: string
  ids: string[]
  notes: string[]
}

const now = (c: Change) => c.candidates[c.chosen] ?? c.original

/** c 改在现在的文字的 at 处：碰到了 all 里的第 i 到 j 处，合成 spot；before、after 是合进来的几处里，它前后没有碰的字。 */
function meet(all: Spot[], c: Change, at: number) {
  const end = at + c.original.length
  let [i, j, moved, grown] = [0, 0, 0, 0]
  let [before, after, original, p] = ['', '', '', at]
  let offset: number | undefined
  const [ids, notes] = [[] as string[], [] as string[]]
  all.forEach((s, k) => {
    if (s.file !== c.file) return
    const from = s.offset + grown
    const to = from + s.text.length
    grown += s.text.length - s.original.length
    if (from < end && to > at) {
      if (offset === undefined) [i, offset, before] = [k, from < at ? s.offset : undefined, s.text.slice(0, Math.max(0, at - from))]
      original += c.original.slice(p - at, Math.max(p, from) - at) + s.original
      p = Math.max(p, to)
      after = s.text.slice(Math.min(s.text.length, end - from))
      ids.push(...s.ids)
      notes.push(...s.notes)
      j = k + 1
      offset ??= at - moved
    } else if (to <= at) {
      moved = grown
      i = j = k + 1
    }
  })
  const spot: Spot = { file: c.file, offset: offset ?? at - moved, original: original + c.original.slice(Math.min(p, end) - at), text: before + now(c) + after, ids: [...ids, `${c.id}:${c.chosen}`], notes: [...new Set([...notes, ...c.annotationIds])] }
  return { i, j, spot, before, after }
}

/** 同一次的各处都按它前一次的文字标位置，从后往前放，前面的不受影响。 */
const backward = (changes: Change[]) => changes.filter((c) => c.chosen >= 0).sort((a, b) => b.offset - a.offset)

function put(all: Spot[], c: Change, at = c.offset) {
  const { i, j, spot } = meet(all, c, at)
  all.splice(i, j - i, spot)
}

function stack(layers: Change[][]): Spot[] {
  const all: Spot[] = []
  for (const layer of layers) for (const c of backward(layer)) put(all, c)
  return all
}

/** 从最早到最近的几次修改合成一层；改回了原样的不算。 */
export const flattened = (layers: Change[][]): Change[] =>
  stack(layers)
    .filter((s) => s.text !== s.original)
    .map(({ file, offset, original, text, ids, notes }) => ({ id: `${ids.join()} ${offset} ${original.length}`, annotationIds: notes, file, offset, original, candidates: [text], chosen: 0, seen: true, rolling: 0 }))

/** 改在这几次之上的一处：at 是它在那份 PDF 上的位置和印着的原文；look 是标出来时的原文和改后，连着碰到的那几处剩下的字。 */
export interface Laid {
  at: Change
  look: Change
  /** 碰到了先前改过的地方，页面上印的不是它的原文。 */
  over: boolean
}

/** layers 是上级的几次，changes 改在它们之上。 */
export function above(layers: Change[][], changes: Change[]): Laid[] {
  const under = stack(layers)
  return changes.map((c) => {
    if (meet(under, c, c.offset).spot.ids.length < 2) {
      const { offset } = meet(under, c, c.offset).spot
      return { at: { ...c, offset }, look: c, over: false }
    }
    // 同一处里还改了别的，先算改好了
    const all = [...under]
    const others = changes.filter((x) => x !== c && x.chosen >= 0)
    for (const x of backward(others)) put(all, x)
    const moved = others.reduce((n, x) => (x.file === c.file && x.offset < c.offset ? n + now(x).length - x.original.length : n), 0)
    const { spot, before, after } = meet(all, c, c.offset + moved)
    const whole = (s: string) => before + s + after
    return { at: { ...c, offset: spot.offset, original: spot.original }, look: { ...c, original: whole(c.original), candidates: c.candidates.map(whole) }, over: true }
  })
}

/** a 完全在 b 里面。 */
export const inside = (a: Change, b: Change) => a.file === b.file && a.offset >= b.offset && a.offset + a.original.length <= b.offset + b.original.length
