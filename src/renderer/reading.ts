import { type Area, type Point, strays } from '../shared/passages'
import type { Rect } from '../shared/types'
import { type Item, type PdfFile, cutAt } from './pdf'
import { pdfjsLib } from './pdfjs'
import { tidy } from './told'
import { passagesAt } from './translation'

// 在页面上从一处选到另一处，选中的是哪些字：照文字层的顺序接着读，被改过的字盖住的读上面的，
// 页眉、页码和插在正文中间的图注、脚注不算。浏览器只看节点的先后，会把前一页上盖着的字都带进来。

/** 连着的一截。 */
export interface Piece {
  text: string
  ranges: Range[]
  /** 盖在原文上的那一块。 */
  on?: HTMLElement
  /** 换成了译文、现在看不见的字在哪里。 */
  hidden: Rect[]
  /** 和前一截之间隔着别的字，或换了一页。 */
  apart: boolean
}

/** 文字层里连着的几个字，或一个换行。 */
interface Atom {
  node: Text | HTMLBRElement
  from: number
  to: number
  /** 是这一页的第几块字。 */
  at?: number
  /** 被哪一块盖住。 */
  on?: HTMLElement
  cut?: boolean
}

/** 第几页的第几截、第几个字。盖着的一块算一截，at 是 1，在它前面和后面是 0 和 2；point 是在它里面的哪里。 */
interface Spot {
  p: number
  k: number
  at: number
  point?: [Node, number]
}

const PRINT = '.print span'

/** 盖着的各块盖住哪里，后画的在后面；划掉的字没有东西盖着。 */
function coversOn(page: HTMLElement): { on?: HTMLElement; boxes: DOMRect[] }[] {
  const cuts = [...page.querySelectorAll('.boxes .fade')].map((e) => ({ boxes: [e.getBoundingClientRect()] }))
  return [...cuts, ...[...page.querySelectorAll<HTMLElement>('.patch:not(.told), .crop:has(.print, canvas)')].map((on) => {
    const boxes = on.matches('.crop') ? [on.getBoundingClientRect()] : []
    for (let e = on.previousElementSibling; e?.matches('.patch-cover'); e = e.previousElementSibling) boxes.push(e.getBoundingClientRect())
    return { on, boxes }
  })]
}

function atomsOn(page: HTMLElement, items: Item[]): Atom[] {
  const covers = coversOn(page)
  const cells: Atom[] = []
  let next = 0
  /** 一块字可能拆成了几截：整块写着什么，这一截从第几个字起，下一截又从哪里起。 */
  let [whole, start, end] = ['', 0, 0]
  const sheet = page.getBoundingClientRect()
  const walk = document.createTreeWalker(page.querySelector('.textLayer')!, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  while (walk.nextNode()) {
    const node = walk.currentNode
    if (node instanceof HTMLBRElement) cells.push({ node, from: 0, to: 0 })
    if (!(node instanceof Text) || !node.length) continue
    const span = node.parentElement!
    // items 里没有竖着印的字，也没有审稿用的行号
    const at = span.dataset.half ? next - 1 : Math.abs((items[next]?.x ?? -1) - parseFloat(span.style.left) / 100) < 5e-4 ? next++ : undefined
    const it = items[at ?? -1]
    start = span.dataset.half ? end : 0
    end = start + node.length
    if (!start) {
      whole = node.data
      for (let e = span.nextElementSibling; e instanceof HTMLElement && e.dataset.half; e = e.nextElementSibling) whole += e.textContent
    }
    const own = Array.from(node.data, (_, i): Atom => ({ node, from: i, to: i + 1, at }))
    const box = span.getBoundingClientRect()
    const y = box.top + box.height / 2
    // 按印出来的位置算：文字层用的不是印的那种字体
    const [left, width, run, skip] = it ? [sheet.left + it.x * sheet.width, it.w * sheet.width, { str: whole, em: it.em }, start] : [box.left, box.width, { str: node.data, em: box.width / box.height }, 0]
    const past = (x: number, snapped: boolean) => Math.max(0, cutAt(run, (x - left) / width, snapped) - skip)
    for (const { on, boxes } of box.width ? covers : [])
      for (const b of boxes) if (y > b.top && y < b.bottom && box.right > b.left && box.left < b.right) for (const x of own.slice(past(b.left, !!on), past(b.right, !!on))) Object.assign(x, { on, cut: !on })
    cells.push(...own)
  }
  // 两边的字被同一块盖住的空白和换行也算盖住，靠外的不算
  let last: Atom | undefined
  let gap: Atom[] = []
  for (const x of [...cells, undefined]) {
    if (x && blank(x)) {
      gap.push(x)
      continue
    }
    for (const g of gap) Object.assign(g, { on: x?.on === last?.on ? x?.on : undefined, cut: !!x?.cut && !!last?.cut })
    last = x
    gap = []
  }
  return cells.reduce<Atom[]>((out, x) => {
    const o = out.at(-1)
    if (o && o.node === x.node && o.on === x.on && !o.cut === !x.cut) o.to = x.to
    else out.push(x)
    return out
  }, [])
}

const said = (x: Atom) => (x.node instanceof Text ? x.node.data.slice(x.from, x.to) : '\n')
const blank = (x: Atom) => !said(x).trim()

/** 盖着的一块里选中了什么：排好的文字、图上的词，或整张图。 */
function inside(on: HTMLElement, own: Range): { text: string; ranges: Range[] } {
  if (on.matches('.patch')) {
    const part = own.cloneContents()
    part.querySelectorAll('.del, .command, .bullet').forEach((e) => e.remove())
    return { text: part.textContent!, ranges: [own] }
  }
  const spans = [...on.querySelectorAll<HTMLElement>(PRINT)]
  const picked = new Set(spans.filter((s) => own.intersectsNode(s) && !(s.contains(own.endContainer) && !own.endOffset) && !(s.contains(own.startContainer) && own.startOffset >= s.textContent!.trimEnd().length)).map((s) => s.dataset.w))
  const words = spans.filter((s) => picked.has(s.dataset.w))
  return {
    text: words.length ? words.map((s) => s.textContent).join('') : [...on.querySelectorAll('canvas')].map((c) => c.dataset.text ?? '').join(' '),
    ranges: words.map((s) => {
      const r = document.createRange()
      r.selectNodeContents(s)
      return r
    })
  }
}

/** 从 range 的一头读到另一头。 */
export function read(range: Range, pane: HTMLElement, file: PdfFile): Piece[] {
  const plain: Piece[] = [{ text: range.toString(), ranges: [range], hidden: [], apart: false }]
  const known = passagesAt(file)
  const pages = [...pane.querySelectorAll<HTMLElement>('.page')].filter((p) => p.querySelector('.textLayer'))
  const itemsOn = (p: number) => known?.items[Number(pages[p].dataset.page) - 1] ?? []
  const all: Atom[][] = []
  const atoms = (p: number) => (all[p] ??= atomsOn(pages[p], itemsOn(p)))

  const spot = (node: Node, offset: number): Spot | null => {
    const el = node instanceof Element ? node : node.parentElement!
    const home = Math.max(0, pages.indexOf(el.closest<HTMLElement>('.page')!))
    const over = el.closest('.patch, .crop')
    if (over) {
      const k = pages.length ? atoms(home).findIndex((x) => x.on === over) : -1
      return k < 0 ? null : { p: home, k, at: 1, point: [node, offset] }
    }
    const here = document.createRange()
    here.setStart(node, offset)
    for (let p = home; p < pages.length; p++) {
      const k = atoms(p).findIndex((x) => (x.node === node ? offset <= x.to : here.comparePoint(x.node, 0) >= 0))
      const x = atoms(p)[k]
      if (!x) continue
      const at = x.node === node ? offset : 0
      if (!x.on) return { p, k, at }
      // 落在盖住的字上，靠近哪一头就算哪一头
      const own = atoms(p).filter((o) => o.on === x.on)
      const long = (list: Atom[]) => list.reduce((n, o) => n + o.to - o.from, 0)
      return { p, k: atoms(p).indexOf(own[0]), at: 2 * (long(own.slice(0, own.indexOf(x))) + at - x.from) < long(own) ? 0 : 2 }
    }
    return pages.length ? { p: pages.length - 1, k: atoms(pages.length - 1).length, at: 0 } : null
  }
  const ends = [spot(range.startContainer, range.startOffset), spot(range.endContainer, range.endOffset)]
  if (!ends[0] || !ends[1]) return plain
  // 从改过的字上选到它下面，在节点里是倒着的
  const [a, b] = (ends as Spot[]).sort((a, b) => a.p - b.p || a.k - b.k || a.at - b.at)
  const over = (s: Spot) => (s.point ? undefined : atoms(s.p)[s.k]?.on)
  if (over(a) && over(a) === over(b)) return plain
  // 图里的字选不了，碰到了就算整张
  if (over(a)?.matches('.crop:not(:has(.print))')) a.at = 0
  if (over(b)?.matches('.crop:not(:has(.print))')) b.at = 2

  const parts = Array.from({ length: b.p - a.p + 1 }, (_, i) => a.p + i).map((p) => ({ p, from: p === a.p ? a.k : 0, to: Math.min(p === b.p ? b.k : Infinity, atoms(p).length - 1) }))
  /** 第 k 截里选中了哪几个字；盖着的一块要么在里面，要么不在。 */
  const taken = (p: number, k: number): [number, number] => {
    const x = atoms(p)[k]
    const [from, to] = [p === a.p && k === a.k ? a.at : 0, p === b.p && k === b.k ? b.at : Infinity]
    return x.on ? (from === 2 || to === 0 ? [0, 0] : [x.from, x.to]) : [Math.max(x.from, from), Math.min(x.to, to)]
  }
  const turned = (x: Atom) => !!x.node.parentElement!.style.getPropertyValue('--rotate')
  const point = (p: number, x: Atom): Point => {
    const page = Number(pages[p].dataset.page)
    const it = itemsOn(p)[x.at ?? -1]
    if (it) return { page, x: it.x + it.w / 2, y: it.y + it.h / 2 }
    const span = x.node.parentElement!
    const [own, sheet] = [span, pages[p]].map((e) => e.getBoundingClientRect())
    return { page, x: (own.left + own.width / 2 - sheet.left) / sheet.width, y: (own.top + own.height / 2 - sheet.top) / sheet.height, turned: turned(x) }
  }
  const edge = (p: number, x: Atom) => !!known && (x.at === undefined ? /^\s*\d+\s*$/.test(said(x)) && !turned(x) : known.edges.has(itemsOn(p)[x.at]))
  const inked = parts.flatMap(({ p, from, to }) =>
    atoms(p).slice(from, to + 1).flatMap((x, i) => {
      const [u, v] = taken(p, from + i)
      return blank(x) || u >= v || edge(p, x) ? [] : [{ p, x }]
    })
  )
  const aside = known && inked.length ? strays(known.asides, [inked[0], inked.at(-1)!].map(({ p, x }) => point(p, x))) : () => false

  /** whole 是绕开的、划掉的也都要。 */
  const gather = (whole: boolean): Piece[] => {
    const out: Piece[] = []
    let [apart, open] = [false, false]
    const add = (x: Omit<Piece, 'hidden' | 'apart'>) => {
      out.push({ ...x, hidden: [], apart })
      apart = false
    }
    for (const { p, from, to } of parts) {
      const [list, items] = [atoms(p), itemsOn(p)]
      const off = (x: Atom) => !whole && !blank(x) && (edge(p, x) || aside(point(p, x)))
      if (p > a.p) [apart, open] = [true, false]
      for (let k = from; k <= to; k++) {
        const x = list[k]
        const [i, j] = taken(p, k)
        if (x.on) {
          open = false
          const own = list.filter((o) => o.on === x.on && !blank(o))
          if (own[0] !== x || i === j) continue
          if (own.every(off)) {
            apart = true
            continue
          }
          const part = document.createRange()
          part.selectNodeContents(x.on)
          if (a.point && p === a.p && k === a.k) part.setStart(...a.point)
          if (b.point && p === b.p && k === b.k) part.setEnd(...b.point)
          const { text, ranges } = inside(x.on, part)
          add({ text, ranges: ranges.length ? ranges : own.map((o) => stretch(o.node, o.from, o.to)), on: x.on })
          continue
        }
        if (off(x)) {
          ;[apart, open] = [true, false]
          continue
        }
        if (i > j || (apart && blank(x))) continue
        if (!open) add({ text: '', ranges: [] })
        open = true
        const now = out.at(-1)!
        if (!x.cut || whole) now.text += said({ ...x, from: i, to: j })
        if (!(x.node instanceof Text) || i === j) continue
        const it = x.node.parentElement!.style.display === 'none' && items[x.at ?? -1]
        if (it) now.hidden.push({ page: Number(pages[p].dataset.page), x: it.x + (it.w * i) / x.node.length, y: it.y, w: (it.w * (j - i)) / x.node.length, h: it.h })
        else if (now.ranges.length) now.ranges[0].setEnd(x.node, j)
        else if (!blank(x)) now.ranges.push(stretch(x.node, i, j))
      }
    }
    return out
  }
  const out = gather(false)
  return out.some((x) => x.text.trim()) ? out : gather(true)
}

function stretch(node: Node, from: number, to: number): Range {
  const r = document.createRange()
  r.setStart(node, from)
  r.setEnd(node, to)
  return r
}

/** 各截连起来的文字；连字拆开，没有对应文字的字形去掉。 */
export const joined = (all: Piece[]) => pdfjsLib.normalizeUnicode(all.reduce((s, x) => (x.apart ? `${s.trimEnd()}\n${x.text.trimStart()}` : s + x.text), '')).replace(/[\0-\x08\x0e-\x1f]/g, '').trim()
export const quoted = (all: Piece[]) => tidy(joined(all))

/** 连着选的几句译文里，哪几句译的是插在正文中间的图注、脚注。 */
export function between(file: PdfFile, all: Area[][]): boolean[] {
  const points = all.map((at) => at.flatMap(({ page, lines }) => lines.map((l): Point => ({ page, x: (l.x0 + l.x1) / 2, y: (l.y0 + l.y1) / 2 }))))
  const flat = points.flat()
  const aside = strays(passagesAt(file)?.asides ?? [], flat.length ? [flat[0], flat.at(-1)!] : [])
  return points.map((own) => own.length > 0 && own.every(aside))
}
