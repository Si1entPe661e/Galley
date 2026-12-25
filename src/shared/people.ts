import type { Change, Compared, Doc } from './types'

/** 一个人的头像：小圆里的字和底色。都从 author 算出来，不存。 */
export interface Face {
  name: string
  mark: string
  color: string
}

/** 头像的底色，浅色时配白字，深色时配黑字；避开标注的颜色和表示改动的蓝、红。 */
export const HUES: [light: string, dark: string][] = [
  ['#6d4bd1', '#a994f6'],
  ['#0b7a82', '#4cc4cb'],
  ['#b1481c', '#f09a6c'],
  ['#b02a6b', '#f08abb'],
  ['#4f6f1d', '#a9c96a'],
  ['#4d5c70', '#a5b4c8']
]

/** 同一个人在两台 Mac 上有两个编号，名字一样就是同一个人。 */
const same = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

const letters = (s: string) => [...new Intl.Segmenter().segment(s)].map((x) => x.segment)

/** 小圆里可以写的字，先用前面的：名字第一个字，姓名各一个字，再往后找。 */
function* marks(name: string) {
  const [first = [], ...rest] = name.trim().split(/\s+/).map((w) => letters(w.replace(/^[^\p{L}\p{N}]+(?=[\p{L}\p{N}])/u, '')))
  const [head = '?', ...more] = first
  const big = head.toUpperCase()
  yield big
  // 汉字一个字就分得清，圆里也只放得下一个
  if (/\p{Script=Han}/u.test(head)) yield* [...more, ...rest.flat()]
  else {
    if (rest.length) yield big + (rest.at(-1)![0] ?? '').toUpperCase()
    yield* more.map((x) => big + x)
  }
  for (let n = 2; ; n++) yield big + n
}

const hash = (id: string) => [...id].reduce((h, c) => Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0, 2166136261)

/** 做过事的人，按第一次做事的先后。 */
function* signed(doc: Doc) {
  const all = doc.versions.flatMap((v) => [
    { id: v.author, at: v.createdAt },
    ...[...v.changes, ...(v.groups ?? []), ...(v.asked ?? [])].map((x) => ({ id: x.author, at: v.createdAt })),
    ...[...v.annotations, ...v.request].map((a) => ({ id: a.author, at: a.createdAt }))
  ])
  const first = new Map<string, number>()
  for (const { id, at } of all) if (id && at < (first.get(id) ?? Infinity)) first.set(id, at)
  yield* [...first].sort(([a, x], [b, y]) => x - y || (a < b ? -1 : 1)).map(([id]) => id)
}

const NOBODY: Map<string, Face> = new Map()
const known = new WeakMap<Doc, Map<string, Face>>()

/** 编号 → 头像。先来的先选字和颜色，后来的和他重了就换一个。只有一个人时都没有；不知道是谁的，也没有。 */
export function facesOf(doc: Doc | null): Map<string, Face> {
  if (!doc) return NOBODY
  const hit = known.get(doc)
  if (hit) return hit
  const people = new Map<string, Face>()
  const out = new Map<string, Face>()
  for (const id of signed(doc)) {
    const name = doc.people?.[id]?.name
    if (!name) continue
    const all = [...people.values()]
    let face = people.get(same(name))
    if (!face) {
      const from = hash(id) % HUES.length
      const colors = HUES.map((_, i) => `light-dark(${HUES[(from + i) % HUES.length].join(', ')})`)
      const color = colors.find((c) => !all.some((f) => f.color === c)) ?? colors[0]
      let mark = ''
      for (mark of marks(name)) if (!all.some((f) => f.mark === mark)) break
      people.set(same(name), (face = { name, mark, color }))
    }
    out.set(id, face)
  }
  const faces = people.size > 1 ? out : NOBODY
  known.set(doc, faces)
  return faces
}

/** 一处修改是谁做的。 */
export const authorsOf = (c: Change | Compared): (string | undefined)[] => ('authors' in c ? c.authors : [c.author])
