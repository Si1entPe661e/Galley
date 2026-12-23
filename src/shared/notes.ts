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

/** 几条批注所在各组的共同批注。 */
export const groupAsks = (groups: Group[] | undefined, ids: string[]): string[] => (groups ?? []).filter((g) => g.notes.some((id) => ids.includes(id))).map((g) => g.comment)

/** 这些批注各自的和共同的要求。 */
export const askedOf = (v: Version, ids: string[]): string[] => [...v.request.filter((a) => ids.includes(a.id)).map((a) => a.comment), ...groupAsks(v.asked, ids)]
