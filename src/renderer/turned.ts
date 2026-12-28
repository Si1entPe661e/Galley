import type { PDFPageProxy } from 'pdfjs-dist'
import { type Stuck, linesOf, quoted, stick } from '../shared/sticky'
import { plainTex, words } from '../shared/text'
import type { Rect } from '../shared/types'
import { both } from './boxes'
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

export const sideways = (rs: Region[]) => rs.some((r) => r.lines.some((l) => l.turned))

type Matrix = number[]

/** TeX 先把原点移到旋转中心，再转动。SyncTeX 已经算过缩放，只补绕这个点的旋转。 */
export function pivot(view: Matrix, before: Matrix, op: Matrix): Matrix | null {
  const [a, b, c, d, x, y] = op
  if (x || y || a === 1 || Math.abs(a - d) + Math.abs(b + c) + Math.abs(a * a + b * b - 1) > 0.001) return null
  const { transform, inverseTransform } = pdfjsLib.Util
  return transform(transform(before, op), transform(inverseTransform(before), view))
}

export interface Sheet {
  size: Size
  top: number
  view: Matrix
  turns: Matrix[]
  pictures: Rect[]
}

/** 图内的纵轴标注不插到正文里。 */
export function axis(it: Item, pictures: Rect[]) {
  const [x, y] = centre(it, 0.5)
  return pictures.some((p) => x > p.x && x < p.x + p.w && y > p.y && y < p.y + p.h)
}

/** SyncTeX 从纸的左上角量，局部旋转在 PDF 的绘图指令里。 */
function project(r: Rect, [pw, ph]: Size, { top, size: [w, h] }: Sheet, matrix: Matrix): Rect {
  const box = [Infinity, Infinity, -Infinity, -Infinity]
  pdfjsLib.Util.axialAlignedBoundingBox([r.x * pw, top - (r.y + r.h) * ph, (r.x + r.w) * pw, top - r.y * ph], matrix, box)
  const [x, y, right, bottom] = box
  return { page: r.page, x: x / w, y: y / h, w: (right - x) / w, h: (bottom - y) / h }
}

type Page = { sheet?: Sheet; items: Item[] }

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

export function projected(page: Page | undefined, size: Size, actual: Size, r: Rect): Rect {
  if (!page?.sheet) {
    const [w, h] = actual
    if (w === size[0] && h === size[1]) return r
    return { page: r.page, x: r.x * size[0] / w, w: r.w * size[0] / w, y: r.y * size[1] / h, h: r.h * size[1] / h }
  }
  const { sheet } = page
  let best = project(r, size, sheet, sheet.view)
  if (!sheet.turns.length) return best
  let n = score(best, sheet.view, page)
  for (const m of sheet.turns) {
    const next = project(r, size, sheet, m)
    const fit = score(next, m, page)
    if (fit > n) best = next, n = fit
  }
  return best
}

/** 反查源码时也要绕同一个中心转回去。批注的框本身仍用屏幕坐标。 */
export function sourcePoint(pages: Page[], r?: Rect): [number, number] | undefined {
  const p = r && pages[r.page - 1]
  if (!r || !p?.sheet) return
  const { size: [w, h], turns, view, top } = p.sheet
  const m = turns.find((t) => score(r, t, p)) ?? view
  // 取靠近行首的一点，行首在哪边要转回去才知道。
  const box = [Infinity, Infinity, -Infinity, -Infinity]
  pdfjsLib.Util.axialAlignedBoundingBox([r.x * w, r.y * h, (r.x + r.w) * w, (r.y + r.h) * h], pdfjsLib.Util.inverseTransform(m), box)
  const [left, bottom, right, upper] = box
  const width = Math.hypot(view[0] * w, view[1] * h) / (view[0] ** 2 + view[1] ** 2)
  return [left + Math.min((right - left) / 2, 0.05 * width), top - (upper + bottom) / 2]
}

/** 浏览器会把整层的矩形也算入选区。又窄又长的那一块须确实盖着竖排字。 */
export function vertical(items: Item[] | undefined, r: Rect) {
  return r.w < 0.12 && r.h < 0.97 && items?.some((it) => it.advance?.dy && it.str.trim() && Math.abs(it.x + it.w / 2 - r.x - r.w / 2) < it.w / 2 && it.y < r.y + r.h && it.y + it.h > r.y)
}

/** 把便签旁边的字转正后沿用横排的分行和摘录规则。 */
export function turnedNote(items: Item[], page: number, [w, h]: Size, x: number, y: number) {
  const direction = (it: Item) => {
    if (!it.advance) return 0
    const { dx, dy } = it.advance
    return Math.abs(dx) > Math.abs(dy) ? 2 : dy < 0 ? 1 : 3
  }
  let rotate = 0
  let distance = Infinity
  for (const it of items) {
    if (!it.str.trim()) continue
    const d = Math.hypot(w * Math.max(0, it.x - x, x - it.x - it.w), h * Math.max(0, it.y - y, y - it.y - it.h))
    if (d < distance) distance = d, rotate = direction(it)
  }
  if (!rotate) return
  function turn<T extends Omit<Rect, 'page'>>(r: T, n: number) {
    for (let i = 0; i < n; i++) r = { ...r, x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w }
    return r
  }
  const rows = linesOf(items.filter((it) => direction(it) === rotate).map((it) => turn(it, rotate)))
  const at = turn({ x, y, w: 0, h: 0 }, rotate)
  const note = stick(rows, page, rotate === 2 ? [w, h] : [h, w], at.x, at.y)
  return { ...note, rects: note.rects.map((r) => turn(r, 4 - rotate)) }
}

/** 侧排的一行换了位置，便签跟着整行平移，不能只在上下找邻行。 */
export function movedNote(index: TextIndex, a: Stuck): Rect[] | undefined {
  const [own, line] = a.rects
  if (!line || !index.pages.some((p) => p.sheet)) return
  const needle = words(quoted({ ...a, kind: 'note' })).map((w) => w.t)
  const hit = needle.length && index.find(needle, own.page, 1)?.[0]
  if (!hit || !sideways([hit])) return
  const { x0: x, y0: y, x1, y1 } = hit.lines.reduce(both)
  const [w, h] = [x1 - x, y1 - y]
  const clamp = (n: number, size: number) => Math.max(0, Math.min(1 - size, n))
  return [{ ...own, page: hit.page, x: clamp(x + own.x - line.x, own.w), y: clamp(y + own.y - line.y, own.h) }, { page: hit.page, x, y, w, h }]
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
