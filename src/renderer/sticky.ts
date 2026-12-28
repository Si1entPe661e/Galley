import { type Line, type Stuck, follow, linesOf, spun, stick } from '../shared/sticky'
import { words } from '../shared/text'
import type { Rect } from '../shared/types'
import type { Bent } from '../shared/warp'
import { INK, type PdfFile, type TextIndex, cropPng, type inkOf } from './pdf'
import { facing, mostly } from './turned'

interface Read {
  /** 这一页转几个直角，大多数字才正。 */
  turn: number
  /** 转正以后的各行；朝着别的方向的字不算。 */
  lines: Line[]
}
const known = new WeakMap<TextIndex, Map<number, Read>>()

/** 一页上的各行文字，页从 1 起。 */
function linesOn(index: TextIndex, page: number): Read {
  const pages = known.get(index) ?? new Map<number, Read>()
  known.set(index, pages)
  let own = pages.get(page)
  if (!own) {
    const items = index.pages[page - 1]?.items ?? []
    const turn = mostly(items)
    pages.set(page, (own = { turn, lines: linesOf(items.filter((it) => facing(it) === turn).map((it) => spun(it, turn))) }))
  }
  return own
}

export const stickAt = async (file: PdfFile, { page, x, y }: { page: number; x: number; y: number }): Promise<Stuck> => {
  const { turn, lines } = linesOn(await file.index, page)
  const [w, h] = file.sizes[page - 1]
  const at = spun({ x, y, w: 0, h: 0 }, turn)
  const note = stick(lines, page, turn % 2 ? [h, w] : [w, h], at.x, at.y)
  return { ...note, rects: note.rects.map((r) => spun(r, (4 - turn) % 4)) }
}

/** 便签在另一份排版里的位置。 */
export const followed = (index: TextIndex, a: Stuck): Rect[] =>
  follow(
    a,
    index.pages.length,
    (text, near) => {
      const needle = words(text).map((w) => w.t)
      const r = needle.length > 2 ? index.find(needle, near, 0.75)?.[0] : null
      if (!r) return null
      const [l] = r.lines
      return { page: r.page, x: l.turned ? (l.x0 + l.x1) / 2 : l.x0, y: (l.y0 + l.y1) / 2 }
    },
    (page) => linesOn(index, page).lines,
    (page) => linesOn(index, page).turn
  )

/** 旁边没有正文，多半贴在图表上：附一张图，圈出位置。 */
export async function sight(file: PdfFile, { quote, spot, rects: [own, line] }: Stuck): Promise<Uint8Array | undefined> {
  const h = file.sizes[own.page - 1][1]
  const row = quote.slice(0, spot?.at ?? 0).split('\n').length - 1
  const prose = (quote.split('\n').slice(Math.max(0, row - 1), row + 2).join(' ').match(/\p{Script=Han}|\p{L}{2,}/gu)?.length ?? 0) > 10
  const away = line ? Math.max(0, line.y - own.y - own.h, own.y - line.y - line.h) * h : Infinity
  if (prose && away < 16) return
  const y = Math.max(0, Math.min(0.6, own.y + own.h / 2 - 0.2))
  return cropPng(file, { page: own.page, x: 0, y, w: 1, h: 0.4 }, { x: own.x + own.w / 2, y: own.y + own.h / 2 })
}

/** 给译文分开以后的一页；译文占的地方都算有墨。 */
export function apart(ink: Awaited<ReturnType<typeof inkOf>>, bent: Bent, h: number): Awaited<ReturnType<typeof inkOf>> {
  const k = ink.height / h
  const { width } = ink
  const height = Math.ceil(bent.height * k)
  const dark = new Uint8Array(width * height).fill(1)
  for (const s of bent.slabs) {
    const [x0, x1, y0, y1, dy] = [s.x0 * width, s.x1 * width, s.y0 * k, s.y1 * k, s.dy * k].map(Math.round)
    for (let y = y0; y < Math.min(y1, ink.height); y++) if (y + dy < height) dark.set(ink.dark.subarray(y * width + x0, y * width + x1), (y + dy) * width + x0)
  }
  return { width, height, dark }
}

const ruler = document.createElement('canvas').getContext('2d')!
/** 便签上字的行高、四周的空、最窄与最宽（屏幕像素）。 */
const [ROW, PAD, LEAST, MOST, ROWS] = [15, 7, 70, 176, 4]

/** 便签显示的样子（屏幕像素）；width 为 0 时只放图标。 */
export interface Card {
  x: number
  y: number
  width: number
  height: number
  rows: number
}

/** 旁边空着的地方够不够直接写出文字。taken 是已经占用的位置（屏幕像素）。 */
export function card(ink: Awaited<ReturnType<typeof inkOf>> | undefined, own: Rect, text: string, scale: number, taken: Omit<Card, 'rows'>[]): Card {
  const k = INK / scale
  const [w, h] = ink ? [ink.width / k, ink.height / k] : [0, 0]
  const size = own.w * w
  const small = { x: own.x * w, y: own.y * h, width: 0, height: 0, rows: 0 }
  if (!ink || !text) return small
  ruler.font = `11px ${getComputedStyle(document.body).fontFamily}`
  const long = Math.max(...text.split('\n').map((s) => ruler.measureText(s).width))
  const rowsFor = (width: number) => text.split('\n').reduce((n, s) => n + Math.max(1, Math.ceil((ruler.measureText(s).width * 1.06) / (width - 2 * PAD))), 0)
  let best: Card = small
  for (let rows = 1; rows <= ROWS; rows++) {
    const height = rows * ROW + 2 * PAD
    const top = Math.max(4, Math.min(small.y, h - height - 4))
    const busy = (x: number) => {
      if (x < 5 || x > w - 5 || taken.some((t) => x > t.x - 4 && x < t.x + t.width + 4 && top < t.y + t.height + 3 && top + height > t.y - 3)) return true
      const c = Math.floor(x * k)
      for (let r = Math.floor(top * k); r < (top + height) * k; r += 2) if (ink.dark[r * ink.width + c]) return true
      return false
    }
    const middle = small.x + size / 2
    let [a, b] = [middle, middle]
    if (busy(middle)) break
    const step = 1 / k
    while (middle - a < MOST && !busy(a - step)) a -= step
    while (b - middle < MOST && !busy(b + step)) b += step
    const room = b - a - 8
    if (room < LEAST) break
    const width = Math.min(MOST, room, Math.max(LEAST, Math.ceil(long * 1.03) + 2 * PAD + 2))
    best = { x: Math.max(a + 4, Math.min(small.x, b - 4 - width)), y: top, width, height, rows }
    if (rowsFor(width) <= rows) break
  }
  return best
}
