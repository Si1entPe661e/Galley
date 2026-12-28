import type { PDFPageProxy } from 'pdfjs-dist'
import { plainTex, words } from '../shared/text'
import type { Rect } from '../shared/types'
import type { Hint, Item, Region, TextIndex } from './pdf'
import { pdfjsLib } from './pdfjs'

/** 一段字在视口中的基线方向和长度。横排向右时省略。 */
export interface Advance {
  dx: number
  dy: number
  size: number
}

type Size = [number, number]

export function viewport(page: PDFPageProxy): number[] {
  const [x, , , y] = page.view
  return page.getViewport?.({ scale: 1 }).transform ?? [1, 0, 0, -1, -x, y]
}

/** PDF 的文字矩阵已经含有局部转角，页面的 /Rotate 还要再算一次。top 是顶上高出基线几个字号。 */
export function itemOf(matrix: number[], [pw, ph]: Size, it: { str: string; transform: number[]; width: number; height: number; fontName: string }, top: number): Item {
  const [a, b, c, d, x, y] = pdfjsLib.Util.transform(matrix, it.transform)
  const size = Math.hypot(c, d) || it.height
  const width = it.width * Math.hypot(matrix[0], matrix[1])
  const base = { str: it.str, em: width / size, font: it.fontName }
  if (a >= 0 && Math.abs(b) <= a * 0.1) return { ...base, x: x / pw, y: (y - size * top) / ph, w: width / pw, h: size / ph }
  const length = Math.hypot(a, b)
  const [u, v] = [a / length, b / length]
  const [dx, dy] = [width * u / pw, width * v / ph]
  const [w, h] = [Math.abs(dx) + size * Math.abs(v) / pw, Math.abs(dy) + size * Math.abs(u) / ph]
  return { ...base, advance: { dx, dy, size }, x: (x + (top - 0.5) * size * v) / pw + (dx - w) / 2, y: (y - (top - 0.5) * size * u) / ph + (dy - h) / 2, w, h }
}

export function centre(it: Item, at: number): [number, number] {
  const { x, y, w, h, advance } = it
  return advance ? [x + w / 2 + (at - 0.5) * advance.dx, y + h / 2 + (at - 0.5) * advance.dy] : [x + w * at, y + h / 2]
}

/** 沿基线截取一部分，再取四角的外框。 */
export function sliceOf(it: Item, from: number, to: number) {
  const { x, y, w, h, advance } = it
  if (!advance) return { x0: x + w * from, x1: x + w * to, y0: y, y1: y + h }
  const { dx, dy } = advance
  const trim = (d: number) => d > 0 ? d * from : d * (to - 1)
  return { x0: x + trim(dx), x1: x + w - trim(-dx), y0: y + trim(dy), y1: y + h - trim(-dy), turned: true }
}

/** 要转几个直角才正：竖着往上的是 1，倒着的是 2，往下的是 3。斜着的哪边都不是。 */
export function facing({ advance }: Item): number {
  if (!advance) return 0
  const { dx, dy } = advance
  return Math.abs(dx) < 0.1 * Math.abs(dy) ? (dy < 0 ? 1 : 3) : Math.abs(dy) < 0.1 * Math.abs(dx) && dx < 0 ? 2 : -1
}
/** 这些字大多朝哪边。横排的一页上，印章、水印和竖着的标签改不了它。 */
export function mostly(items: Item[]): number {
  const n = [0, 0, 0, 0]
  for (const it of items) if (facing(it) >= 0) n[facing(it)] += it.str.trim().length
  return n.indexOf(Math.max(...n))
}

export const sideways = (rs: Region[]) => rs.some((r) => r.lines.some((l) => l.turned))

type Matrix = number[]

/** 画到这里又转了一次，纸上的位置改到哪里：turn 是转之前的。SyncTeX 已经算过缩放，只补旋转。只认直角：斜着的水印盖着整页的字，会被当成是它们转过。 */
export function pivot(turn: Matrix, before: Matrix, op: Matrix): Matrix | null {
  const [a, b, c, d] = op
  if (a > 0.001 || Math.abs(a * b) > 0.001 || Math.abs(a - d) + Math.abs(b + c) + Math.abs(a * a + b * b - 1) > 0.001) return null
  const { transform, inverseTransform } = pdfjsLib.Util
  return transform(transform(before, op), transform(inverseTransform(before), turn))
}

/** 一行字从哪里写起，朝哪边，当时是哪个变换。 */
export interface Start {
  x: number
  y: number
  dx: number
  dy: number
  turn: Matrix
}

/** 几个变换都从没有转过的纸的左上角换到页面上：view 是整页的，turns 是局部转过的，own 是每段字各自的。 */
export interface Sheet {
  size: Size
  view: Matrix
  turns: Matrix[]
  own: Matrix[]
  pictures: (Rect & { turn: Matrix })[]
}

/** 每段字是在哪个变换下写的：看同一条基线上、朝同一边、在它前面最近的起点。 */
export function written(items: Item[], starts: Start[], [w, h]: Size, view: Matrix): Matrix[] {
  if (starts.every((s) => s.turn === view)) return items.map(() => view)
  return items.map((it) => {
    const [x, y] = centre(it, 0)
    const { dx, dy, size } = it.advance ?? { dx: 1, dy: 0, size: it.h * h }
    const length = Math.hypot(dx * w, dy * h) || 1
    const [u, v] = [(dx * w) / length, (dy * h) / length]
    let [turn, near] = [view, Infinity]
    for (const s of starts) {
      const [p, q] = [x * w - s.x, y * h - s.y]
      const along = p * u + q * v
      if (along < -1 || along >= near || Math.abs(p * v - q * u) > size / 2 || s.dx * u + s.dy * v < 0.99 * Math.hypot(s.dx, s.dy)) continue
      turn = s.turn
      near = along
    }
    return turn
  })
}

function project(r: Rect, [pw, ph]: Size, [w, h]: Size, matrix: Matrix): Rect {
  const box = [Infinity, Infinity, -Infinity, -Infinity]
  pdfjsLib.Util.axialAlignedBoundingBox([r.x * pw, r.y * ph, (r.x + r.w) * pw, (r.y + r.h) * ph], matrix, box)
  const [x, y, right, bottom] = box
  return { page: r.page, x: x / w, y: y / h, w: (right - x) / w, h: (bottom - y) / h }
}

export type Page = { sheet?: Sheet; items: Item[] }

/** 两块重叠的宽和高。 */
const common = (a: Omit<Rect, 'page'>, b: Rect): Size => [Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)]

/** 同一页上的页眉、正文和浮动体可能转角不同，换过去以后要压着在这个变换下画的字或图。斜着的水印压着整页，不算。 */
function score(r: Rect, m: Matrix, { items, sheet }: Page) {
  const { own, pictures, size: [w, h] } = sheet!
  if (pictures.some((p) => p.turn === m && Math.abs(p.x - r.x) * w < 3 && Math.abs(p.y + p.h - r.y - r.h) * h < 3)) return 2
  return Number(items.some((it, i) => {
    if (own[i] !== m || !it.str.trim() || facing(it) < 0) return false
    const [x, y] = common(it, r)
    return x > 0.4 * Math.min(it.w, r.w) && y > 0.4 * Math.min(it.h, r.h)
  }))
}

export function projected(page: Page, size: Size, actual: Size, r: Rect): Rect {
  if (!page.sheet) {
    const [w, h] = actual
    if (w === size[0] && h === size[1]) return r
    return { page: r.page, x: r.x * size[0] / w, w: r.w * size[0] / w, y: r.y * size[1] / h, h: r.h * size[1] / h }
  }
  const { view, turns, size: paper } = page.sheet
  // 分不出来的，算没有局部转过
  return [view, ...turns]
    .map((m) => {
      const at = project(r, size, paper, m)
      return { at, n: score(at, m, page) }
    })
    .reduce((a, b) => (b.n > a.n ? b : a)).at
}

/** 这一块盖住的字大多是在哪个变换下写的；没有字的，看图。 */
function under({ items, sheet }: Page, r: Rect): Matrix {
  const { own, pictures, view } = sheet!
  const n = new Map<Matrix, number>()
  items.forEach((it, i) => {
    const [x, y] = common(it, r)
    if (x > 0 && y > 0) n.set(own[i], (n.get(own[i]) ?? 0) + (it.str.trim().length * x * y) / (it.w * it.h))
  })
  const [x, y] = [r.x + r.w / 2, r.y + r.h / 2]
  return [...n].filter(([, k]) => k).sort((a, b) => b[1] - a[1])[0]?.[0] ?? pictures.find((p) => x > p.x && x < p.x + p.w && y > p.y && y < p.y + p.h)?.turn ?? view
}

/** 反查源码时也要绕同一个中心转回去。批注的框本身仍用屏幕坐标；没有转过的，有框就够了。 */
export function sourcePoint(page: Page, r: Rect): [number, number] | undefined {
  if (!page.sheet) return
  const { size: [w, h], view } = page.sheet
  const m = under(page, r)
  // 横页里的字转过来又转回去，方向没有变，位置变了
  if (m === view && view[0] === 1) return
  // 取靠近行首的一点，行首在哪边要转回去才知道。
  const box = [Infinity, Infinity, -Infinity, -Infinity]
  pdfjsLib.Util.axialAlignedBoundingBox([r.x * w, r.y * h, (r.x + r.w) * w, (r.y + r.h) * h], pdfjsLib.Util.inverseTransform(m), box)
  const [left, top, right, bottom] = box
  const width = Math.hypot(view[0] * w, view[1] * h) / (view[0] ** 2 + view[1] ** 2)
  return [left + Math.min((right - left) / 2, 0.05 * width), (top + bottom) / 2]
}

/** 选区里的这一块是竖排的字。浏览器会把整层的矩形也算进来，那不是。 */
export function vertical(items: Item[], r: Rect) {
  return r.w < 0.12 && r.h < 0.97 && items.some((it) => facing(it) % 2 === 1 && Math.abs(it.x + it.w / 2 - r.x - r.w / 2) < it.w / 2 && it.y < r.y + r.h && it.y + it.h > r.y)
}

/** 转角和旋转中心不印在纸上。只改了短标签时，源码位置常常给出一整行。 */
export function rotatedLabel(index: TextIndex, text: string, hint: Hint) {
  const label = /^\s*\\rotatebox\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}\s*\{([^]*)\}\s*$/.exec(text)
  if (!label) return
  const hit = index.span(words(plainTex(label[1])).map((w) => w.t), undefined, 1, hint)
  if (!hit) return
  const rs = index.strip(index.edge(hit.start), index.edge(hit.end - 1, true))
  if (sideways(rs)) return rs
}
