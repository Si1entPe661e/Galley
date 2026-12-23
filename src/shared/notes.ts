import type { Annotation, Ink, Pen } from './types'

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
