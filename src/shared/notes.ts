import type { Annotation, Group, Ink, Pen, Version } from './types'

export const PENS: Pen[] = ['highlight', 'underline', 'strike']
export const INKS: Ink[] = ['yellow', 'red', 'green', 'blue', 'purple', 'pink', 'orange', 'gray']

/** 在页面上的先后：先上后下，同一行从左到右。 */
const place = (a: Annotation) => {
  const r = a.rects[0] ?? a.parentRects?.[0]
  return r ? r.page * 10 + r.y + r.x * 0.01 : 0
}

/** 待提交的在前，各自按页面上的先后。序号就是在这里的位置。 */
export const inOrder = (list: Annotation[]): Annotation[] =>
  [...list].sort((a, b) => Number(a.submitted) - Number(b.submitted) || place(a) - place(b) || a.createdAt - b.createdAt)

/** 只留下 list 里还有的批注，空了的组去掉。 */
export const within = (groups: Group[] | undefined, list: Annotation[]): Group[] =>
  (groups ?? []).map((g) => ({ ...g, notes: g.notes.filter((id) => list.some((a) => a.id === id)) })).filter((g) => g.notes.length)

/** 还没有提交的各组，只列待提交的批注；空着的也在内。 */
export const openGroups = (v: Version): Group[] => {
  const pending = v.annotations.filter((a) => !a.submitted)
  return (v.groups ?? []).flatMap((g) => (g.notes.length ? within([g], pending) : [g]))
}

/** 从小到大的序号，三个以上相连的写成一段：1–3, 5。 */
export const spans = (numbers: number[]): string => {
  const runs: number[][] = []
  for (const n of numbers) {
    const last = runs.at(-1)
    if (last && n === last.at(-1)! + 1) last.push(n)
    else runs.push([n])
  }
  return runs.map((r) => (r.length > 2 ? `${r[0]}–${r.at(-1)}` : r.join(', '))).join(', ')
}

export const groupName = (g: Group) => g.name || g.letter

/** 第一个没有用到的字母。 */
export const nextLetter = (groups: Group[]): string => {
  for (let i = 0; ; i++) {
    const letter = String.fromCharCode(65 + (i % 26)).repeat(Math.floor(i / 26) + 1)
    if (!groups.some((g) => g.letter === letter)) return letter
  }
}

/** 几条批注所在各组的共同批注。 */
export const groupAsks = (groups: Group[] | undefined, ids: string[]): string[] => (groups ?? []).filter((g) => g.notes.some((id) => ids.includes(id))).map((g) => g.comment).filter(Boolean)

/** 这一条要几个方案；只是划掉、自己和组都没有写要求的，只有一种删法。 */
export const drawsIn = (groups: Group[] | undefined, a: Annotation): number => (a.pen === 'strike' && !a.comment && !groupAsks(groups, [a.id]).length ? 1 : a.draws)

/** 这些批注各自的和共同的要求。 */
export const askedOf = (v: Version, ids: string[]): string[] => [...v.request.filter((a) => ids.includes(a.id)).map((a) => a.comment), ...groupAsks(v.asked, ids)]
