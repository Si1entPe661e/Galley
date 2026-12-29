// 滚动位置在换版本、换到另一边时怎样保持：不启动应用，页面只有大小和滚动位置，按 Pane 的次序调用。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { EYE, GAP, starts } from '../src/renderer/flow'
import type { PdfFile } from '../src/renderer/pdf'
import type { Side } from '../src/renderer/state'

Object.assign(globalThis, {
  matchMedia: () => ({ matches: true }),
  requestAnimationFrame: (f: () => void) => setTimeout(f),
  window: { api: { setSettings: async () => ({}) } }
})
const { aimed, arrive, bind, drive, gone, link, lone, panes, place, scrolled, topOf, turnOver, zoomTo } = await import('../src/renderer/components/panes')
const later = () => new Promise((r) => setTimeout(r, 5))

/** 一份 PDF：每个名字是一段，十行，每行十个词；一页高 tall。 */
function pdf(sha: string, ids: string[], tall = 800): PdfFile {
  const words: string[] = []
  const spots: { page: number; y: number; h: number }[] = []
  let [page, y] = [0, 70]
  for (const id of ids)
    for (let i = 0; i < 10; i++, y += 14) {
      if (y > tall - 80) [page, y] = [page + 1, 70]
      for (let k = 0; k < 10; k++) {
        words.push(`${id}${'abcdefghij'[i]}${'abcdefghij'[k].repeat(4)}`)
        spots.push({ page, y: y / tall, h: 10 / tall })
      }
    }
  const sizes = Array.from({ length: page + 1 }, (): [number, number] => [600, tall])
  const text = { words, spot: (i: number) => spots[i] }
  return { sha, sizes, text, index: Promise.resolve(text) } as unknown as PdfFile
}

/** 滚动的那一层：滚不出里面的大小 width、height。 */
class El {
  clientHeight = 0
  clientWidth = 0
  height = 0
  width = 0
  private at = { top: 0, left: 0 }
  get scrollTop() { return (this.at.top = Math.max(0, Math.min(this.at.top, this.height - this.clientHeight))) }
  set scrollTop(top: number) { this.at.top = top }
  get scrollLeft() { return (this.at.left = Math.max(0, Math.min(this.at.left, this.width - this.clientWidth))) }
  set scrollLeft(left: number) { this.at.left = left }
  querySelector() { return null }
  querySelectorAll() { return [] }
}

let n = 0
/** 开着的窗口：view 是各侧现在看哪一份。 */
function open() {
  const doc = `paper ${++n}`
  const size = { w: 900, h: 600, scale: 1 }
  type State = { file: PdfFile; el: El; layout: any; seen: { top: number; left: number; to: number }; settled: boolean; split: boolean; deps: string }
  const now: Partial<Record<Side, State>> = {}
  const lay = ({ sizes }: PdfFile, scale: number) => {
    const from = starts(sizes)
    const [[, PAGE]] = sizes
    const tops = sizes.map((_, i) => 74 + i * (PAGE * scale + GAP))
    const page = (list: number[], x: number) => Math.max(0, list.slice(0, sizes.length).findLastIndex((t) => t <= x))
    return {
      height: tops.at(-1)! + PAGE * scale + GAP + 40,
      toU: (px: number) => { const i = page(tops, px); const d = px - tops[i]; return from[i] + (d < 0 ? d : Math.min(d / scale, PAGE) + Math.max(0, d - PAGE * scale)) },
      toPx: (u: number) => { const i = page(from, u); const d = u - from[i]; return tops[i] + (d < 0 ? d : Math.min(d, PAGE) * scale + Math.max(0, d - PAGE)) }
    }
  }
  /** 照 Pane 里的次序：先收起不在了的、要重排的，再依次摆好。 */
  const show = (view: Partial<Record<Side, PdfFile>>) => {
    const sides = (['old', 'new'] as Side[])
    const split = !!view.old && !!view.new
    const w = split ? size.w / 2 : size.w
    const width = Math.max(w, 600 * size.scale + 56)
    const deps = `${split} ${size.scale} ${w} ${size.h}`
    for (const side of sides) {
      const s = now[side]
      if (s && !view[side]) (gone(side, doc), delete now[side])
      if (s && (!view[side] || s.file !== view[side] || s.deps !== deps)) delete panes.handles[side]
    }
    for (const side of sides) {
      const file = view[side]
      if (!file) continue
      const old = now[side]
      if (old?.file === file && old.deps === deps) continue
      const s: State = { file, deps, split, el: old?.el ?? new El(), layout: old?.file === file && old.layout.scale === size.scale ? old.layout : { ...lay(file, size.scale), scale: size.scale, width }, seen: old?.seen ?? { top: 0, left: 0, to: 0 }, settled: old?.settled ?? false }
      now[side] = s
      const { el, layout } = s
      Object.assign(el, { clientHeight: size.h, clientWidth: w, height: layout.height, width })
      const from = s.seen
      const stopped = () => { s.seen = { top: el.scrollTop, left: el.scrollLeft, to: aimed(side, el.scrollTop) } }
      const was = old && { file: old.file, ...old.layout }
      const turn = old && old.file !== file ? () => turnOver(side, was!, from, [undefined, topOf(side)]) : undefined
      panes.handles[side] = { el: el as unknown as HTMLElement, file, height: layout.height, toU: layout.toU, toPx: layout.toPx, regions: new Map(), look() {}, stopped, turn, at: () => undefined, has: () => false }
      if (old?.file === file && old.layout !== layout) {
        const focus = panes.focus
        const { x, y } = focus?.side === side ? focus : { x: w / 2, y: size.h * EYE }
        const top = focus ? from.top : from.to
        place(side, top || focus ? layout.toPx(old.layout.toU(top + y)) - y : 0, ((from.left + x - old.layout.width / 2) * size.scale) / old.layout.scale + width / 2 - x)
      }
      if (!split || lone()) turn?.()
      if (split) bind()
      if (!s.settled) ((s.settled = true), arrive(side, doc))
    }
  }
  const view = () => Object.fromEntries(Object.entries(now).map(([side, s]) => [side, s!.file]))
  const wait = async () => {
    await later()
    for (const [side, s] of Object.entries(now)) (s!.seen = { top: s!.el.scrollTop, left: s!.el.scrollLeft, to: aimed(side as Side, s!.el.scrollTop) }, scrolled(side as Side))
    await later()
  }
  return {
    show: async (view: Partial<Record<Side, PdfFile>>) => (show(view), wait()),
    /** 窗口变成多高，页面放大多少。 */
    size: async (to: Partial<typeof size>) => (Object.assign(size, to), show(view()), wait()),
    zoom: async (scale: number, focus?: typeof panes.focus) => (zoomTo(scale, focus), (size.scale = scale), show(view()), wait()),
    wheel: async (side: Side, dx: number, dy: number) => (drive(side, dx, dy), wait()),
    top: (side: Side) => Math.round(now[side]!.el.scrollTop),
    left: (side: Side) => Math.round(now[side]!.el.scrollLeft),
    /** 视线处是哪里。 */
    eye: (side: Side) => Math.round(now[side]!.layout.toU(now[side]!.el.scrollTop + size.h * EYE)),
    /** 视线处是哪一行，在什么高度。 */
    line: (side: Side) => {
      const { file, el, layout } = now[side]!
      const y = ({ page, y }: { page: number; y: number }) => Math.round(layout.toPx(starts(file.sizes)[page] + y * file.sizes[page][1]) - el.scrollTop)
      const { words, spot } = (file as any).text
      const i = words.findIndex((_: string, i: number) => y(spot(i)) >= size.h * EYE)
      return `${words[i]} ${y(spot(i))}`
    },
    close: () => show({})
  }
}

const many = (from: number, to: number, name = 'p') => Array.from({ length: to - from }, (_, i) => name + [...String(from + i)].map((d) => 'klmnopqrst'[+d]).join(''))
const LONG = pdf('long', many(0, 60))
const MORE = pdf('more', [...many(0, 12), ...many(0, 3, 'new'), ...many(12, 60)])
const SHORT = pdf('short', many(0, 2), 450)
/** 开头少了几段的，和中间多了几段的。 */
const LATE = pdf('late', many(4, 60))
const MID = pdf('mid', [...many(0, 30), ...many(0, 2, 'new'), ...many(30, 60)])

test('经过一份一屏就放得下的 PDF，回来仍在读到的地方', async () => {
  const w = open()
  await w.show({ old: LONG })
  await w.wheel('old', 0, 5600)
  const at = w.top('old')
  await w.show({ old: SHORT })
  assert.equal(w.top('old'), 0)
  await w.show({ new: LONG })
  assert.equal(w.top('new'), at)
  // 滚了滚，纸没有动；并排着经过它，也一样
  await w.show({ old: SHORT })
  await w.wheel('old', 0, 120)
  await w.show({ old: SHORT, new: SHORT })
  await w.show({ new: SHORT })
  await w.wheel('new', 0, -120)
  await w.show({ new: LONG })
  assert.equal(w.top('new'), at)
  w.close()
})

test('读到的一行在这一份里就在开头，换到别的一份仍是它', async () => {
  const w = open()
  link(true)
  await w.show({ old: LONG })
  await w.wheel('old', 0, 420)
  const at = w.line('old')
  for (const zoom of [1, 1.2]) {
    await w.show({ old: LATE })
    assert.equal(w.top('old'), 0)
    if (zoom > 1) await w.zoom(zoom)
    await w.show({ new: MID })
    assert.equal(w.line('new').split(' ')[0], at.split(' ')[0])
    await w.show({ old: LONG })
  }
  // 两侧一起经过它
  await w.show({ old: LONG, new: LONG })
  await w.show({ old: LATE, new: LATE })
  await w.show({ new: LATE })
  await w.show({ new: MID })
  assert.equal(w.line('new').split(' ')[0], at.split(' ')[0])
  w.close()
})

test('一点一点慢慢滚的，也算滚过', async () => {
  const w = open()
  await w.show({ old: LONG })
  await w.wheel('old', 0, 3000)
  for (let i = 0; i < 400; i++) drive('old', 0, 0.5)
  await w.show({ new: LONG })
  assert.equal(w.top('new'), 3200)
  w.close()
})

test('换到另一边，只左右挪过的也记得', async () => {
  const w = open()
  await w.show({ old: LONG })
  await w.zoom(2)
  await w.wheel('old', 100, 800)
  const [at, left] = [w.top('old'), w.left('old')]
  await w.show({ new: MORE })
  await w.wheel('new', 50, 0)
  await w.show({ old: LONG })
  assert.deepEqual([w.top('old'), w.left('old')], [at, left + 50])
  w.close()
})

test('看过的 PDF 不一直占着内存', async () => {
  setFlagsFromString('--expose-gc')
  const w = open()
  const seen: WeakRef<PdfFile>[] = []
  for (let i = 0; i < 25; i++) {
    const file = pdf(`v${i}`, many(i, 60))
    seen.push(new WeakRef(file))
    await w.show({ old: file })
  }
  w.close()
  await later()
  runInNewContext('gc')()
  const left = seen.filter((x) => x.deref()).length
  assert.ok(left < 4, `还留着 ${left} 份`)
})

for (const linked of [true, false])
  test(`窗口变矮以后再换回去，正在读的一行仍在原处，${linked ? '一起滚' : '分开滚'}`, async () => {
    const w = open()
    await w.show({ old: LONG, new: LONG })
    link(linked)
    await w.wheel('old', 0, 5600)
    if (!linked) await w.wheel('new', 0, 2000)
    await w.show({ old: MORE, new: MORE })
    await w.size({ h: 400 })
    const at = [w.line('old'), w.line('new')]
    await w.show({ old: LONG, new: LONG })
    assert.deepEqual([w.line('old'), w.line('new')], at)
    w.close()
  })

test('捏着放大以后再换回去，两侧仍在放大后读到的一行', async () => {
  const w = open()
  await w.show({ old: LONG, new: LONG })
  link(true)
  await w.wheel('old', 0, 5600)
  await w.show({ old: MORE, new: MORE })
  await w.zoom(1.6, { side: 'new', x: 200, y: 20 })
  const at = [w.line('old'), w.line('new')]
  await w.show({ old: LONG, new: LONG })
  assert.deepEqual([w.line('old'), w.line('new')], at)
  w.close()
})

test('短稿在放大窗口后刚好放得下，换回长稿仍读到原来那一行', async () => {
  for (const both of [false, true]) {
    const w = open()
    const view = (file: PdfFile) => both ? { old: file, new: file } : { new: file }
    await w.size({ h: 420 })
    await w.show(view(LONG))
    await w.wheel('new', 0, 5600)
    const at = w.eye('new')
    await w.show(view(SHORT))
    assert.ok(w.top('new') > 0)
    await w.size({ h: 600 })
    assert.equal(w.top('new'), 0)
    await w.show({ new: LONG })
    assert.equal(w.eye('new'), at)
    w.close()
  }
})
