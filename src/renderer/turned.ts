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

/** TeX 先把原点移到旋转中心，再转动。SyncTeX 已经算过缩放，只补绕这个点的旋转。只认直角：斜着的水印盖着整页的字，会被当成是它们转过。 */
export function pivot(view: Matrix, before: Matrix, op: Matrix): Matrix | null {
  const [a, b, c, d, x, y] = op
  if (x || y || a > 0.001 || Math.abs(a * b) > 0.001 || Math.abs(a - d) + Math.abs(b + c) + Math.abs(a * a + b * b - 1) > 0.001) return null
  const { transform, inverseTransform } = pdfjsLib.Util
  return transform(transform(before, op), transform(inverseTransform(before), view))
}

/** 几个变换都从没有转过的纸的左上角换到页面上：view 是整页的，turns 是局部转过的。 */
export interface Sheet {
  size: Size
  view: Matrix
  turns: Matrix[]
  pictures: Rect[]
}

function project(r: Rect, [pw, ph]: Size, [w, h]: Size, matrix: Matrix): Rect {
  const box = [Infinity, Infinity, -Infinity, -Infinity]
  pdfjsLib.Util.axialAlignedBoundingBox([r.x * pw, r.y * ph, (r.x + r.w) * pw, (r.y + r.h) * ph], matrix, box)
  const [x, y, right, bottom] = box
  return { page: r.page, x: x / w, y: y / h, w: (right - x) / w, h: (bottom - y) / h }
}

export type Page = { sheet?: Sheet; items: Item[] }

/** 同一页上的页眉、正文和浮动体可能转角不同，只认实际压在字或图上的变换。 */
function score(r: Rect, m: Matrix, page: Page) {
  const { pictures, size: [w, h] } = page.sheet!
  if (pictures.some((p) => Math.abs(p.x - r.x) * w < 3 && Math.abs(p.y + p.h - r.y - r.h) * h < 3)) return 2
  return Number(page.items.some((it) => {
    if (!it.str.trim()) return false
    const [dx, dy] = it.advance ? [it.advance.dx * w, it.advance.dy * h] : [1, 0]
    if (dx * m[0] + dy * m[1] < 0.99 * Math.hypot(dx, dy) * Math.hypot(m[0], m[1])) return false
    return Math.min(it.x + it.w, r.x + r.w) - Math.max(it.x, r.x) > 0.4 * Math.min(it.w, r.w) && Math.min(it.y + it.h, r.y + r.h) - Math.max(it.y, r.y) > 0.4 * Math.min(it.h, r.h)
  }))
}

/** 是哪个变换；分不出来的，算没有局部转过。 */
const under = (page: Page, { view, turns }: Sheet, at: (m: Matrix) => Rect) => [view, ...turns].map((m) => ({ m, n: score(at(m), m, page) })).reduce((a, b) => (b.n > a.n ? b : a)).m

export function projected(page: Page, size: Size, actual: Size, r: Rect): Rect {
  if (!page.sheet) {
    const [w, h] = actual
    if (w === size[0] && h === size[1]) return r
    return { page: r.page, x: r.x * size[0] / w, w: r.w * size[0] / w, y: r.y * size[1] / h, h: r.h * size[1] / h }
  }
  const at = (m: Matrix) => project(r, size, page.sheet!.size, m)
  return at(under(page, page.sheet, at))
}

/** 反查源码时也要绕同一个中心转回去。批注的框本身仍用屏幕坐标；没有转过的，有框就够了。 */
export function sourcePoint(page: Page, r: Rect): [number, number] | undefined {
  if (!page.sheet) return
  const { size: [w, h], view } = page.sheet
  const m = under(page, page.sheet, () => r)
  if (m[0] === 1) return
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
