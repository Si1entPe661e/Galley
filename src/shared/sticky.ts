import type { Annotation, Rect } from './types'

// 便签贴在页面上的一点，记下旁边的几行字：交给 Codex 时说明在哪儿，重新排版后也跟着那几行走。

/** 便签图标的边长（pt）。 */
export const NOTE = 15
/** 上下各记几行。 */
const NEAR = 4
/** 交给 Codex 的文字里，便签所在的地方。 */
export const HERE = '⟦note⟧'

export interface Line {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
}

/** rects 的第一个是便签自己，第二个是旁边那一行。 */
export type Stuck = Pick<Annotation, 'quote' | 'spot' | 'rects'>

interface Item {
  str: string
  x: number
  y: number
  w: number
  h: number
}

const HAN = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u

/** 把一页上零散的文字连成行。 */
export function linesOf(items: Item[]): Line[] {
  const out: Line[] = []
  for (const it of items) {
    if (!it.str.trim()) continue
    const last = out.at(-1)
    const middle = it.y + it.h / 2
    if (last && it.x > last.x1 - 0.02 && Math.abs((last.y0 + last.y1) / 2 - middle) < 0.55 * Math.max(it.h, last.y1 - last.y0)) {
      const gap = it.x - last.x1 > 0.002 && !HAN.test(last.text.at(-1)!) && !HAN.test(it.str[0])
      last.text += (gap && !/\s$/.test(last.text) ? ' ' : '') + it.str
      last.x1 = Math.max(last.x1, it.x + it.w)
      last.y0 = Math.min(last.y0, it.y)
      last.y1 = Math.max(last.y1, it.y + it.h)
    } else out.push({ text: it.str, x0: it.x, y0: it.y, x1: it.x + it.w, y1: it.y + it.h })
  }
  return out.map((l) => ({ ...l, text: l.text.trim() })).filter((l) => /[\p{L}\p{N}]/u.test(l.text))
}

/** 每行所在的栏：双栏时左右分开，跨栏的标题自成一组。 */
function columns(lines: Line[]): { line: Line; column: number; from: number; to: number }[] {
  const wide = lines.filter((l) => l.x1 - l.x0 > 0.15)
  const across = (l: Line) => l.x0 < 0.47 && l.x1 > 0.53
  const two = wide.length > 3 && wide.filter(across).length < 0.3 * wide.length
  const [from, to] = [Math.min(...lines.map((l) => l.x0)), Math.max(...lines.map((l) => l.x1))]
  return lines.map((line) => {
    if (!two || across(line)) return { line, column: 0, from, to }
    return (line.x0 + line.x1) / 2 < 0.5 ? { line, column: 1, from, to: 0.5 } : { line, column: 2, from: 0.5, to }
  })
}

/** 页面转过几个直角以后，一块地方在哪里。 */
export function spun<T extends Omit<Rect, 'page'>>(r: T, turns: number): T {
  for (let i = 0; i < turns; i++) r = { ...r, x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w }
  return r
}

const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n))
const outside = (n: number, a: number, b: number) => Math.max(0, a - n, n - b)

/** 把便签贴在一点上，x、y 是图标的中心。 */
export function stick(lines: Line[], page: number, [w, h]: [number, number], x: number, y: number): Stuck {
  const own: Rect = { page, x: clamp(x - NOTE / w / 2, 1 - NOTE / w), y: clamp(y - NOTE / h / 2, 1 - NOTE / h), w: NOTE / w, h: NOTE / h }
  if (!lines.length) return { quote: '', rects: [own] }
  const all = columns(lines).map((o) => ({ ...o, cost: outside(y, o.line.y0, o.line.y1) * h + outside(x, o.from, o.to) * w + 0.02 * outside(x, o.line.x0, o.line.x1) * w }))
  const best = all.reduce((a, b) => (b.cost < a.cost ? b : a))
  const column = all.filter((o) => o.column === best.column).map((o) => o.line).sort((a, b) => a.y0 - b.y0)
  const i = column.indexOf(best.line)
  const l = best.line
  const near = column.slice(Math.max(0, i - NEAR), i + NEAR + 1).map((o) => o.text)
  const before = near.slice(0, i - Math.max(0, i - NEAR)).reduce((n, t) => n + t.length + 1, 0)
  // 行与行之间的窄缝算在这一行旁边，隔得更开的才算夹在中间
  const slack = 0.35 * (l.y1 - l.y0)
  return {
    quote: near.join('\n'),
    // 在这一行下面时，记在行末；其余记在行首
    spot: { at: before + (y > l.y1 + slack ? l.text.length : 0), beside: y >= l.y0 - slack && y <= l.y1 + slack },
    rects: [own, { page, x: l.x0, y: l.y0, w: l.x1 - l.x0, h: l.y1 - l.y0 }]
  }
}

const rowOf = (a: Pick<Stuck, 'quote' | 'spot'>) => a.quote.slice(0, a.spot?.at ?? 0).split('\n').length - 1

/** 列表里引用的文字：便签取旁边的那一行，其余就是所选的。 */
export const quoted = (a: Pick<Annotation, 'kind' | 'quote' | 'spot'>) => (a.kind === 'note' ? (a.quote.split('\n')[rowOf(a)] ?? '') : a.quote)

/** 附近的文字，标出便签的位置。 */
export const around = (a: Pick<Stuck, 'quote' | 'spot'>) => {
  const at = a.spot?.at ?? 0
  const [before, after] = [a.quote.slice(0, at), a.quote.slice(at)]
  return `${before}${before && !/\n$/.test(before) ? '\n' : ''}${HERE}${after && !/^\n/.test(after) ? '\n' : ''}${after}`
}

/** 批注碰到的文字；便签自己不算，取旁边那一行。 */
export const textRects = (a: Pick<Annotation, 'kind' | 'rects'>): Rect[] => (a.kind === 'note' ? a.rects.slice(1) : a.rects)

/** 换了一份排版后便签的位置：先找旁边那一行，改写了就找再往外的；都没有时留在原处。字朝着别的方向的那几页，turnOf 是转几个直角才正，linesOn 给的是转正以后的各行。 */
export function follow(a: Stuck, pages: number, find: (text: string, page: number) => { page: number; x: number; y: number } | null, linesOn: (page: number) => Line[], turnOf: (page: number) => number = () => 0): Rect[] {
  const [own, line] = a.rects
  const stay = [{ ...own, page: Math.min(own.page, pages) }]
  if (!line || !a.quote) return stay
  const all = a.quote.split('\n')
  const row = rowOf(a)
  for (const i of all.map((_, i) => i).sort((p, q) => Math.abs(p - row) - Math.abs(q - row))) {
    const hit = find(all[i], own.page)
    if (!hit) continue
    const lines = linesOn(hit.page)
    const turn = turnOf(hit.page)
    const at = spun({ x: hit.x, y: hit.y, w: 0, h: 0 }, turn)
    const far = (l: Line) => outside(at.y, l.y0, l.y1) + 0.1 * outside(at.x, l.x0, l.x1)
    const to = lines.length ? lines.reduce((p, q) => (far(q) < far(p) ? q : p)) : null
    if (!to) continue
    // 原来竖着的一行现在横过来了，或者反过来：离行首多远照旧
    const tall = line.h > 4 * line.w
    const was = tall === turn % 2 > 0 ? turn : Number(tall)
    const [o, l] = [spun(own, was), spun(line, was)]
    const back = <T extends Omit<Rect, 'page'>>(r: T) => ({ ...spun(r, (4 - turn) % 4), page: hit.page })
    const put = back({ ...o, x: was === turn ? o.x : clamp(to.x0 + o.x - l.x, 1 - o.w), y: clamp(to.y0 + (o.y - l.y) + (row - i) * 1.25 * l.h, 1 - o.h) })
    return [{ ...put, w: own.w, h: own.h }, back({ x: to.x0, y: to.y0, w: to.x1 - to.x0, h: to.y1 - to.y0 })]
  }
  return stay
}
