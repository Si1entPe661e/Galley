import { type Marked, align, counterpart, once, words } from '../shared/text'
import type { Region, TextIndex } from './pdf'

const whole = new WeakMap<TextIndex, Marked>()

/** 旧稿上 at 处的 quote，在原处重排的几段文字里印在哪里；已经没有这几个字了时为空。 */
export function resettle(quote: string, at: Region[], index: TextIndex, patches: HTMLElement[]): Region[] | null {
  const needle = words(quote).map((w) => w.t)
  const on = at.flatMap((r) => index.inside(r))
  const first = on.find((i) => index.words[i] === needle[0]) ?? on[0]
  if (!needle.length || first === undefined) return null
  const runs: { node: Text; from: number }[] = []
  let text = ''
  for (const p of patches) {
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
      // 划掉的字是旧的
      if (node.parentElement!.closest('.del')) continue
      runs.push({ node, from: text.length })
      text += node.data
    }
    text += '\n'
  }
  const list = words(text)
  const own = list.map((w) => w.t)
  const old = whole.get(index) ?? { words: index.words, once: once(index.words) }
  whole.set(index, old)
  // 一段太短，旁边没有可以对照的，就只看这几个字
  const alone = () => {
    const hit = needle.length > 2 ? align(needle, own) : null
    return hit && hit.ratio > 0.9 ? hit : null
  }
  const hit = counterpart(needle, first, old, { words: own, once: once(own) }) ?? alone()
  if (!hit) return null
  const [start, end] = [list[hit.start].s, list[hit.end - 1].e]
  const range = document.createRange()
  const out: Region[] = []
  for (const { node, from } of runs) {
    const [a, b] = [Math.max(0, start - from), Math.min(node.length, end - from)]
    if (a >= b) continue
    range.setStart(node, a)
    range.setEnd(node, b)
    const sheet = node.parentElement!.closest<HTMLElement>('.page')!
    const box = sheet.getBoundingClientRect()
    const page = Number(sheet.dataset.page)
    for (const r of range.getClientRects()) {
      if (r.width < 0.5) continue
      const line = { x0: (r.left - box.left) / box.width, x1: (r.right - box.left) / box.width, y0: (r.top - box.top) / box.height, y1: (r.bottom - box.top) / box.height }
      const last = out.at(-1)
      const prev = last?.page === page ? last.lines.at(-1) : undefined
      if (prev && Math.min(prev.y1, line.y1) - Math.max(prev.y0, line.y0) > 0.4 * Math.min(prev.y1 - prev.y0, line.y1 - line.y0)) Object.assign(prev, { x0: Math.min(prev.x0, line.x0), x1: Math.max(prev.x1, line.x1), y0: Math.min(prev.y0, line.y0), y1: Math.max(prev.y1, line.y1) })
      else if (prev) last!.lines.push(line)
      else out.push({ page, lines: [line] })
    }
  }
  return out.length ? out : null
}
