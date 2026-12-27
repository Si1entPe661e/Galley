import { Fragment, type MouseEvent, type PointerEvent, type ReactNode, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { many, series, tr } from '../../shared/i18n'
import { type Face, authorsOf, facesOf } from '../../shared/people'
import { above, flattened, inside } from '../../shared/layers'
import { plainTex, words } from '../../shared/text'
import type { Annotation, Change, Doc, Ink, Pen, Rect, Version } from '../../shared/types'
import { type Tone, colour, useTone } from '../dark'
import { type Figure, carried, figureAt, figureOf, landed, over, pictured, rowsOf, spread, useGrowth, variant } from '../figure'
import { GAP, flowOf, starts } from '../flow'
import { gradually, turn } from '../later'
import { union } from '../aim'
import { Before, SLOW, awake, leaving, onResize, settle, still, unsettle } from '../motion'
import { type PdfFile, type Region, type TextIndex, TextLayerBuilder, Unreadable, cutAt, openPdf, outline, pdfAt, rectsToRegions, regionsToRects, textOf } from '../pdf'
import { PLAIN, holding, placed, placedAt, touching } from '../locate'
import { spelled } from '../../shared/passages'
import { type Bent, back, down as sink, moved, up as rise } from '../../shared/warp'
import { type Block, type Mark, addedIn, borrow, cramped, markAt, marked, none, typeset } from '../marks'
import { pressedAt, useProofs } from '../proof'
import { between, quoted, read } from '../reading'
import { labelsOf, learn, learned, stale } from '../references'
import { LineKey, lineStyle } from './LineKey'
import { cutOf, fall, fell } from '../sound'
import { resettle } from '../resettle'
import { followed, stickAt } from '../sticky'
import { type Side, attempt, basis, comparable, comparisonOf, drafting, editing, get, groupingOf, groupsOf, laidOut, nameOf, numbersOf, penNow, proofed, reopened, revealChange, set, slidingOf, tintOf, toggleGrouped, tourStep, useApp, versionOf, viewable } from '../state'
import { passagesAt, passagesFor } from '../translation'
import { ChangePanel } from './ChangePanel'
import { Composer, moveNote } from './Composer'
import { Peek, Swap } from './Shot'
import { sweep } from './Selected'
import { Stickies } from './Sticky'
import { type Form, ToldText, bentKey, rewritten, useTelling } from './Told'
import { Who, facesFor } from './Who'
import { type Laid, aimed, arrive, bind, drive, ease, gone, halt, headOf, lone, panes, place, riding, scrolled, stay, topOf, turnOver, zoomTo } from './panes'
import { vertical } from '../turned'

const TOP = 74
const SIDE = 28

const unreadable = (err: unknown) => {
  const { doc } = get()
  if (!(err instanceof Unreadable) || !doc) throw err
  throw new Error(err.locked ? tr(`“${doc.name}” is password-protected`, `“${doc.name}”受密码保护`, `「${doc.name}」受密碼保護`) : tr(`Couldn’t show “${doc.name}”`, `无法显示“${doc.name}”`, `無法顯示「${doc.name}」`))
}

function usePdf(docId: string, sha: string | null): PdfFile | null {
  const [file, setFile] = useState<PdfFile | null>(null)
  useEffect(() => {
    let live = true
    // 打不开时也不再等
    if (sha) void attempt(openPdf(docId, sha).catch(unreadable)).then((f) => live && (f ? setFile(f) : set({ shown: docId })))
    return () => void (live = false)
  }, [docId, sha])
  // 打开过的当场就有，换过去时不空一帧
  return pdfAt(docId, sha) ?? file
}

/** 各页按 scale 排开，顶端在 tops。bent 是给译文分开以后的各页，u 仍按原来的算。 */
function lay(sizes: [number, number][], scale: number, bent?: Bent[] | null): Omit<Laid, 'file'> & { tops: number[] } {
  const tall = (i: number) => bent?.[i].height ?? sizes[i][1]
  const from = starts(sizes)
  const tops: number[] = []
  let height = TOP
  for (const i of sizes.keys()) {
    tops.push(height)
    height += tall(i) * scale + GAP
  }
  const page = (tops: number[], y: number) => Math.max(0, tops.findLastIndex((t) => t <= y))
  const toU = (px: number) => {
    const i = page(tops, px)
    const d = px - tops[i]
    const h = tall(i)
    const y = Math.min(d / scale, h)
    return from[i] + (d < 0 ? d : (bent ? rise(bent[i], y) : y) + Math.max(0, d - h * scale))
  }
  const toPx = (u: number) => {
    const i = Math.min(page(from, u), sizes.length - 1)
    const d = u - from[i]
    const h = sizes[i][1]
    const y = Math.min(d, h)
    return tops[i] + (d < 0 ? d : (bent ? sink(bent[i], y) : y) * scale + Math.max(0, d - h))
  }
  return { tops, height: height + 40, toU, toPx }
}

/** 换了一份更短的 PDF，原来的位置可能已经没有那一页。 */
const onPaper = (file: PdfFile | null, rs: Region[] = []) => rs.filter((r) => !file || r.page <= file.sizes.length)

/** 各处修改的位置，和其中在现在这份 PDF 里找到了的。找到过的直接用，其余从眼前的页开始，在后台补齐。 */
function useRegions(doc: Doc, v: Version, changes: Change[], file: PdfFile | null, side: Side, patched: boolean, here: () => number): [Map<string, Region[]>, { current: Map<string, Region[]> }] {
  const key = `${file?.sha} ${v.id} ${side} ${patched} ${(side === 'new' ? v : versionOf(doc, v.parentId))?.synctex} ${changes.map((c) => `${c.id}:${side === 'new' ? c.chosen : ''}:${c.offset}:${c.original.length}${cutOf(c) ? ':cut' : ''}`).join()}`
  const [found, setFound] = useState<{ from: Map<string, Region[]> | null; all: Map<string, Region[]> }>({ from: null, all: new Map() })
  const last = useRef(found.all)
  // 自己记着：大家共用的那一份放不下时，会丢掉最早找到的
  const sure = useRef(new Map<string, Region[]>())
  const ready = useMemo(() => {
    const out = new Map<string, Region[]>()
    sure.current = new Map()
    for (const c of changes) {
      const hit = file && placedAt(doc, v, c, file, side, patched)
      if (hit) sure.current.set(c.id, hit)
      // 还没有找到的先留在原来的位置
      const at = hit ?? onPaper(file, last.current.get(c.id))
      if (at) out.set(c.id, at)
    }
    return out
  }, [key])
  useEffect(() => {
    if (!file) return
    const rest = changes.filter((c) => !placedAt(doc, v, c, file, side, patched))
    if (!rest.length) return
    let live = true
    const [out, own] = [new Map(ready), sure.current]
    void (async () => {
      const index = await file.index
      if (!live) return
      const now = here()
      const far = (c: Change) => {
        const text = side === 'new' && !patched && c.chosen >= 0 ? c.candidates[c.chosen] : c.original
        const page = index.guess(words(c.file === PLAIN ? text : plainTex(text)).map((w) => w.t))
        return page ? Math.abs(page - now) : 1
      }
      await gradually(
        rest,
        far,
        () => live,
        async (c) => {
          const rs = await placed(doc, v, c, file, side, patched).catch(() => [])
          for (const m of [out, own]) m.set(c.id, rs)
        },
        () => setFound({ from: ready, all: new Map(out) })
      )
    })()
    return () => void (live = false)
  }, [key])
  // 上回没找完就走开了的不能接着用：里面还有留在原来位置的
  return [(last.current = found.from === ready ? found.all : ready), sure]
}

/** 批注的位置随 PDF 变化时，按所选文字重新定位。 */
function useNotes(docId: string, list: { a: Annotation; rects: Rect[]; pdf: string | null; ids?: string[] }[], file: PdfFile | null, changed: Map<string, Region[]>) {
  const [moved, setMoved] = useState<{ key: string; all: Map<string, Region[]> }>({ key: '', all: new Map() })
  const key = `${file?.sha} ${list.map((x) => x.a.id).join()}`
  useEffect(() => {
    if (!file) return
    let live = true
    const stale = list.filter((x) => x.pdf && x.pdf !== file.sha && (x.a.quote || x.a.kind === 'note'))
    void file.index.then(async (index) => {
      const out = new Map<string, Region[]>()
      for (const { a } of stale) {
        if (a.kind === 'note' && a.rects.length) {
          out.set(a.id, rectsToRegions(followed(index, a).slice(0, 1)))
          continue
        }
        const quote = words(a.quote).map((w) => w.t)
        const was = await textOf(docId, a.pdf!)
        const r = was ? index.same(quote, was, rectsToRegions(a.rects)) : index.find(quote, a.rects[0]?.page)
        if (r) out.set(a.id, r)
      }
      if (live) setMoved({ key, all: out })
    })
    return () => void (live = false)
  }, [key])
  return list.map(({ a, rects, pdf, ids }) => {
    /** 位置是在现在这份 PDF 里的，不是换之前留下的。 */
    const sure = !pdf || pdf === file?.sha || moved.key === key
    const found = moved.all.get(a.id)
    if (a.kind === 'note') return { a, sure, regions: onPaper(file, found ?? rectsToRegions(rects.slice(0, 1))) }
    // 所在的句子又换了方案时，跟到那处修改上
    const at = pdf && pdf !== file?.sha ? (ids ?? a.changeIds ?? []).flatMap((id) => changed.get(id) ?? []) : []
    return { a, sure, regions: onPaper(file, a.parentRects && at.length ? at : (found ?? (at.length ? at : rectsToRegions(rects)))) }
  })
}

/** 画好的页面，切换视图时接着用。 */
const drawn = new Map<string, HTMLCanvasElement>()
const PIXELS = 5e7

/** 等着一页画好。 */
const eager = new Map<string, ((canvas: HTMLCanvasElement) => void)[]>()

function keep(id: string, canvas: HTMLCanvasElement) {
  drawn.delete(id)
  drawn.set(id, canvas)
  eager.get(id)?.forEach((f) => f(canvas))
  eager.delete(id)
  let sum = [...drawn.values()].reduce((n, c) => n + c.width * c.height, 0)
  for (const [k, c] of drawn) {
    if (sum <= PIXELS || k === id) break
    drawn.delete(k)
    sum -= c.width * c.height
  }
}

/** 同一页正显示在另一侧时复制一份。 */
function reuse(id: string): HTMLCanvasElement | null {
  const canvas = drawn.get(id)
  if (!canvas) return null
  keep(id, canvas)
  return canvas.isConnected ? twin(canvas) : canvas
}

function twin(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas')
  copy.width = canvas.width
  copy.height = canvas.height
  copy.getContext('2d')!.drawImage(canvas, 0, 0)
  return copy
}

/** 一页画出来的样子，后面接上大小就是 drawn 里的名字。 */
const print = (file: PdfFile, n: number, tone: Tone | null) => `${file.sha} ${n} ${tone?.key} ${window.devicePixelRatio} `

/** 画一页；start 拿到正在画的，可以中途停下。 */
async function paint(file: PdfFile, n: number, scale: number, tone: Tone | null, start?: (task: { cancel(): void }) => void): Promise<HTMLCanvasElement> {
  const page = await file.doc.getPage(n)
  const [w, h] = file.sizes[n - 1]
  const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(2.4e7 / (w * h * scale * scale)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(w * scale * ratio)
  canvas.height = Math.floor(h * scale * ratio)
  const task = page.render({ canvas, viewport: page.getViewport({ scale: scale * ratio }), recordImages: !!tone?.dark } as any)
  start?.(task)
  await task.promise
  if (tone) colour(canvas, page.imageCoordinates, tone)
  return canvas
}

/** 正在等的几页，几块译文要同一页时只画一次。 */
const waited = new Map<string, Promise<HTMLCanvasElement>>()

/** 画好的一页，没有画的等它画好；译文里的公式从上面取。 */
function printed(file: PdfFile, n: number, scale: number, tone: Tone | null): Promise<HTMLCanvasElement> {
  const id = print(file, n, tone) + scale
  const hit = drawn.get(id)
  if (hit) return Promise.resolve(hit)
  let p = waited.get(id)
  if (!p) {
    p = (async () => {
      const own = await Promise.race([new Promise<HTMLCanvasElement>((r) => eager.set(id, [...(eager.get(id) ?? []), r])), new Promise<null>((r) => setTimeout(r, 1500, null))])
      if (own) return own
      const canvas = await paint(file, n, scale, tone)
      keep(id, canvas)
      return canvas
    })().finally(() => waited.delete(id))
    waited.set(id, p)
  }
  return p
}

/** 从段落下面分开的一页。 */
function stretch(canvas: HTMLCanvasElement, bent: Bent, [w]: [number, number], dark: boolean): HTMLCanvasElement {
  const k = canvas.width / w
  const out = document.createElement('canvas')
  out.width = canvas.width
  out.height = Math.round(bent.height * k)
  const ctx = out.getContext('2d')!
  for (const s of bent.slabs) {
    const [x, y, x1, y1] = [s.x0 * canvas.width, s.y0 * k, s.x1 * canvas.width, s.y1 * k].map(Math.round)
    if (x1 <= x || y1 <= y) continue
    const to = y + Math.round(s.dy * k)
    ctx.drawImage(canvas, x, y, x1 - x, y1 - y, x, to, x1 - x, y1 - y)
    // 让出来的地方接着上面的一行画：边框和底色不断开
    for (const next of bent.slabs) {
      const [a, z] = [Math.max(x, Math.round(next.x0 * canvas.width)), Math.min(x1, Math.round(next.x1 * canvas.width))]
      if (next.y0 !== s.y1 || next.y1 <= next.y0 || next.dy <= s.dy || z <= a) continue
      // 往上一整行里都有的才接：字和横线不会被拖长
      const [reach, deep] = [Math.round(13 * k), Math.round((next.dy - s.dy) * k) + 1]
      for (let r = -reach; r <= 0; r += Math.max(1, Math.round(k / 2))) {
        const at = Math.min(canvas.height - 1, Math.max(0, y1 + r))
        ctx.globalCompositeOperation = r > -reach ? (dark ? 'darken' : 'lighten') : 'source-over'
        ctx.drawImage(canvas, a, at, z - a, 1, a, to + y1 - y, z - a, deep)
      }
      ctx.globalCompositeOperation = 'source-over'
    }
  }
  return out
}

const heights = new WeakMap<HTMLElement, string>()

/** 拆成两截的几行接回去。 */
function rejoin(div: HTMLElement) {
  for (const s of div.querySelectorAll<HTMLElement>('span[data-half]')) {
    const first = s.previousElementSibling!
    first.firstChild!.nodeValue += s.textContent!
    s.remove()
  }
}

/** 页面从一行中间断开的，那一行的文字也拆成两截。 */
function part(div: HTMLElement, h: number, bent: Bent) {
  const turns = bent.slabs.filter((s) => s.x0 && s.y1 > s.y0 && bent.slabs.some((o) => o.x1 === s.x0 && o.y0 === s.y0 && o.y1 === s.y1 && o.dy !== s.dy)).sort((a, b) => b.x0 - a.x0)
  if (!turns.length) return
  const page = div.getBoundingClientRect()
  if (!page.width) return
  const at = (x: number) => (x - page.left) / page.width
  const range = document.createRange()
  for (const s of div.querySelectorAll<HTMLElement>('span[style*="top"]')) {
    const node = s.firstChild
    if (node?.nodeType !== 3 || s.childElementCount) continue
    const mid = (parseFloat(s.dataset.y ?? s.style.top) / 100) * h + parseFloat(s.style.getPropertyValue('--font-height')) / 2
    const text = node as Text
    const cuts = turns.filter((t) => mid > t.y0 && mid < t.y1)
    if (!cuts.length) continue
    const own = s.getBoundingClientRect()
    const run = { str: text.data, em: own.width / own.height }
    for (const t of cuts) {
      if (at(own.left) > t.x0 - 0.002 || at(s.getBoundingClientRect().right) < t.x0 + 0.004) continue
      const box = (i: number) => (range.setStart(text, i), range.setEnd(text, i + 1), range.getBoundingClientRect())
      let i = Math.max(1, cutAt(run, (page.left + t.x0 * page.width - own.left) / own.width))
      while (i < text.length && /\s/.test(text.data[i])) i++
      if (i >= text.length) continue
      const rest = s.cloneNode() as HTMLElement
      rest.dataset.half = String(t.x0)
      rest.style.left = `${at(box(i).left) * 100}%`
      rest.textContent = text.data.slice(i)
      text.data = text.data.slice(0, i)
      s.after(rest)
    }
  }
}

/** 文字层跟着页面分开；换成了译文的，原文不再能选。 */
function arrange(div: HTMLElement, h: number, bent: Bent | undefined, hidden: Region['lines']) {
  if (!heights.has(div)) {
    if (!bent && !hidden.length) return
    heights.set(div, div.style.height)
  }
  const tall = bent?.height ?? h
  rejoin(div)
  if (bent) part(div, h, bent)
  div.style.height = bent ? `calc(var(--total-scale-factor) * ${tall}px)` : heights.get(div)!
  for (const s of div.querySelectorAll<HTMLElement>('span[style*="top"]')) {
    s.dataset.y ??= s.style.top
    const [x, y] = [parseFloat(s.style.left) / 100, (parseFloat(s.dataset.y) / 100) * h]
    const mid = y + parseFloat(s.style.getPropertyValue('--font-height')) / 2
    s.style.top = bent ? `${((y + moved(bent, Math.max(x, Number(s.dataset.half ?? 0)) + 0.001, mid)) / tall) * 100}%` : s.dataset.y
    s.style.display = hidden.some((l) => x > l.x0 - 0.004 && x < l.x1 && mid / h > l.y0 - 0.002 && mid / h < l.y1 + 0.002) ? 'none' : ''
  }
}

const PageCanvas = memo(function PageCanvas({ file, n, scale, bent, hidden }: { file: PdfFile; n: number; scale: number; bent?: Bent; hidden: Region['lines'] }) {
  const host = useRef<HTMLDivElement>(null)
  const tone = useTone()
  /** 没有分开的那一张。 */
  const flat = useRef<HTMLCanvasElement | null>(null)
  const now = useRef({ bent, hidden })
  now.current = { bent, hidden }
  /** 放到页面上的样子。 */
  const faced = (canvas: HTMLCanvasElement) => {
    const { bent } = now.current
    if (bent) return stretch(canvas, bent, file.sizes[n - 1], !!tone?.dark)
    return canvas.isConnected && !host.current!.contains(canvas) ? twin(canvas) : canvas
  }
  const settleLayer = () => layer.current && arrange(layer.current.builder.div, file.sizes[n - 1][1], now.current.bent, now.current.hidden)
  const layer = useRef<{ builder: any; file: PdfFile } | null>(null)
  const page = print(file, n, tone)
  const id = page + scale
  /** 换上一张：同一页只是大小变了就直接换，内容变了则在原处淡过去；白纸上刚画好的（fresh）淡入，画过的直接在。 */
  const show = (canvas: HTMLCanvasElement, fresh = false) => {
    if (!host.current) return
    flat.current = canvas
    canvas = faced(canvas)
    const old = [...host.current.querySelectorAll(':scope > canvas')].filter((c) => c !== canvas)
    const same = shown.current.startsWith(page)
    old.length ? old.at(-1)!.after(canvas) : host.current.prepend(canvas)
    const clear = () => old.forEach((c) => c.remove())
    if (still() || (old.length ? same : !fresh)) return clear()
    canvas.animate([{ opacity: 0 }, { opacity: 1 }], old.length ? 200 : 140).finished.then(clear, clear)
  }
  // 画过的在第一帧就出现
  const shown = useRef('')
  const apart = bent && bentKey(bent)
  const first = useRef(true)
  useLayoutEffect(() => {
    if (first.current) return void (first.current = false)
    settleLayer()
    const was = host.current!.querySelectorAll(':scope > canvas')
    if (!flat.current || !was.length) return
    const next = faced(flat.current)
    was[0].before(next)
    was.forEach((c) => c !== next && c.remove())
  }, [apart, hidden.length])
  useLayoutEffect(() => {
    // 这个大小还没画过，先用同一页别的大小的
    const near = drawn.has(id) || shown.current.startsWith(page) ? id : [...drawn.keys()].findLast((k) => k.startsWith(page))
    const canvas = near && reuse(near)
    if (!canvas) return
    show(canvas)
    shown.current = near
  }, [id])
  useEffect(() => {
    let live = true
    let task: any = null
    const redraw = !!shown.current
    const draw = async () => {
      // 视图还在移动时先用原来的，停下再画清楚
      if (redraw) await panes.moving
      if (!live) return
      if (shown.current !== id) {
        const canvas = await paint(file, n, scale, tone, (t) => ((task = t), live || t.cancel()))
        if (!live) return
        show(canvas, true)
        keep(id, canvas)
        shown.current = id
      }
      const page = await file.doc.getPage(n)
      if (!live) return
      const viewport = page.getViewport({ scale })
      if (layer.current?.file !== file) {
        layer.current?.builder.cancel()
        layer.current?.builder.div.remove()
        const builder = new TextLayerBuilder({ pdfPage: page } as any)
        layer.current = { builder, file }
        host.current?.append(builder.div)
      }
      rejoin(layer.current.builder.div)
      await layer.current.builder.render({ viewport })
      if (live) settleLayer()
    }
    const timer = setTimeout(() => void draw().catch(() => {}), layer.current ? 120 : 0)
    return () => {
      live = false
      clearTimeout(timer)
      task?.cancel()
    }
  }, [id, file])
  useEffect(
    () => () => {
      layer.current?.builder.cancel()
      layer.current = null
    },
    []
  )
  return <div className="page-canvas" ref={host} />
}, (a, b) => a.file === b.file && a.n === b.n && a.scale === b.scale && a.bent === b.bent && a.hidden.length === b.hidden.length)

/** 各处修改在旧稿版面上的标记。idle 时只是提前备好，切过去就能用。 */
function useMarks(changes: (Change & { over?: boolean })[], file: PdfFile | null, regions: Map<string, Region[]>, here: () => number, idle: boolean, round: number) {
  const key = `${file?.sha} ${changes.map((c) => `${c.id}:${c.chosen}`).join()}`
  const [, setCount] = useState(0)
  const last = useRef(new Map<string, Mark>())
  useEffect(() => {
    if (!file) return
    const rest = changes.filter((c) => regions.get(c.id)?.length && !markAt(c, file, regions.get(c.id)!))
    if (!rest.length) return
    let live = true
    const now = here()
    void gradually(
      rest,
      (c) => Math.abs(regions.get(c.id)![0].page - now),
      () => live,
      (c) => marked(c, file, regions.get(c.id)!).catch(() => null),
      () => idle || setCount((n) => n + 1),
      idle
    )
    return () => void (live = false)
  }, [key, regions, idle, round])
  const out = new Map<string, Mark>()
  for (const c of changes) {
    const at = regions.get(c.id)
    const mark = (file && at?.length ? markAt(c, file, at) : null) ?? last.current.get(c.id)
    if (mark) out.set(c.id, mark)
  }
  return (last.current = out)
}

/** 第一行前面和最后一行后面空着的地方露出底下的字，点在那里选的是它们。 */
function clear({ bare: [before, after, tall], height }: Block): string | undefined {
  if (before < 2 && after < 2) return
  const [x, y, right, foot] = [before < 2 ? '-1em' : `${before - 1}px`, before < 2 ? '-1em' : `${tall}px`, after < 2 ? 'calc(100% + 1em)' : `calc(100% - ${after - 1}px)`, `${height - tall}px`]
  return `polygon(${x} -1em, calc(100% + 1em) -1em, calc(100% + 1em) ${foot}, ${right} ${foot}, ${right} calc(100% + 1em), -1em calc(100% + 1em), -1em ${y}, ${x} ${y})`
}

/** 原处排好的文字。 */
function Typeset({ blocks, page, scale, size }: { blocks: Block[]; page: number; scale: number; size: [number, number] }) {
  return blocks
    .filter((b) => b.page === page)
    .map((b, i) => (
      <Fragment key={i}>
        {b.cover.flatMap((l) => l.odd ?? []).map((l, k) => <span key={`o${k}`} className="patch-cover" style={{ left: `${l.x0 * 100 - 0.1}%`, top: `${l.y0 * 100 - 0.1}%`, width: `${(l.x1 - l.x0) * 100 + 0.2}%`, height: `${(l.y1 - l.y0) * 100 + 0.2}%` }} />)}
        {b.cover.map((l, k) => (
          <span
            key={k}
            className="patch-cover"
            style={{ left: `${l.x0 * 100 - 0.2}%`, top: `${l.y0 * 100}%`, width: `${(l.x1 - l.x0) * 100 + 0.25}%`, height: `${(l.y1 - l.y0) * 100}%` }}
          />
        ))}
        <div
          className={`patch ${b.look} ${b.clipped ? 'clipped' : ''}`}
          lang={b.lang}
          style={{ '--face': b.face, left: `${(b.left / size[0]) * 100}%`, top: `${(b.top / size[1]) * 100}%`, width: b.width, height: b.clipped ? b.height : undefined, fontSize: b.font, lineHeight: `${b.leading}px`, transform: `scale(${scale})`, clipPath: clear(b) } as any}
          dangerouslySetInnerHTML={b.html}
        />
      </Fragment>
    ))
}

/** 划掉：文字行从中间划过，图表划对角线。 */
const strike = (l: Region['lines'][number], [pw, ph]: [number, number]) => {
  const [x0, x1, y0, y1] = [l.x0 * pw, l.x1 * pw, l.y0 * ph, l.y1 * ph]
  const mid = (y0 + y1) / 2
  return y1 - y0 > 36 ? { x1: x0, y1, x2: x1, y2: y0 } : { x1: x0, y1: mid, x2: x1, y2: mid }
}

const hits = (r: Region, page: number, x: number, y: number) =>
  r.page === page && r.lines.some((l) => x >= l.x0 - 0.006 && x <= l.x1 + 0.006 && y >= l.y0 - 0.004 && y <= l.y1 + 0.004)

/** a 的中心部分在 b 里面。 */
const within = ({ lines: [a] }: Region, { lines: [b] }: Region) => {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
  return w > 0 && h > 0 && w * h > 0.9 * (a.x1 - a.x0) * (a.y1 - a.y0)
}

/** 往下加高多少 pt。 */
const grown = (r: Region, by: number, height: number): Region => (by ? { ...r, lines: r.lines.map((l, i) => (i === r.lines.length - 1 ? { ...l, y1: l.y1 + by / height } : l)) } : r)

/** 占的面积。 */
const area = (rs: Region[]) => rs.reduce((n, r) => n + r.lines.reduce((k, l) => k + (l.x1 - l.x0) * (l.y1 - l.y0), 0), 0)

/** 页边序号的字号（pt）：页面缩小时相对放大。 */
const lettering = (scale: number) => Math.max(7.4, Math.min(13, 10 / scale))
/** 页边头像的大小（屏幕像素），随序号一起变。 */
const faceSize = (scale: number) => lettering(scale) * scale * 1.5
/** 方案数随页面缩小。 */
const shrunk = (scale: number) => Math.min(1, 0.5 + scale * 0.4)

/** 页边的一处：谁改的，有几个方案。people 是头像占多宽，wide 是一共占多宽，at 是离正文多远（屏幕像素）。 */
interface Margin {
  c: Change
  y: number
  left: boolean
  badge: boolean
  people: number
  at: number
  wide: number
}

/** 是谁改的，以及有几个方案，标在同一行的页边；比较时，几个版本都改过的地方标出它们的线型；双栏时标在靠近的一侧，同一行有几处就依次排开。 */
function margins(changes: Change[], regions: Map<string, Region[]>, file: PdfFile, page: number, faces: Map<string, Face>, scale: number): Margin[] {
  const out: Margin[] = []
  if (!file.edges.length) return out
  for (const c of changes) {
    const r = regions.get(c.id)?.[0]
    const badge = (c.by ?? c.candidates).length > 1
    const heads = facesFor(faces, authorsOf(c)).length
    const people = heads && heads * (faceSize(scale) + 2) + 4
    if (r?.page !== page || !(badge || people)) continue
    const l = r.lines[0]
    const left = file.edges[page - 1].columns && Math.max(...r.lines.map((q) => q.x1)) < 0.53
    const y = (l.y0 + Math.min(l.y1, l.y0 + 0.02)) / 2
    const wide = people + (badge ? (c.by ? 44 : 26) * (people ? shrunk(scale) : 1) : 0)
    out.push({ c, y, left, badge, people, at: out.filter((o) => o.left === left && Math.abs(o.y - y) < 0.014).reduce((n, o) => n + o.wide, 0), wide })
  }
  return out
}

const NONE: Change[] = []

/** 示例论文里等着人来改的一句。 */
const FLAWED = words('This paper look at what happens to the housing prices when a new runway is opened.').map((w) => w.t)

/** 上级版本没有自己的 PDF 时，它的改动直接排成正文。 */
function Patch({ c, regions, file, page, scale, size, place }: { c: Change; regions: Region[]; file: PdfFile; page: number; scale: number; size: [number, number]; place: (b: Block) => Block }) {
  const labels = labelsOf(file)
  const blocks = useMemo(() => (learned(file) ? typeset([{ kind: 'same', text: c.candidates[c.chosen] }], c.file === PLAIN, regions, file) : []), [c.id, c.chosen, regions, file, labels])
  return <Typeset blocks={blocks.map(place)} page={page} scale={scale} size={size} />
}

/** 新版页面上，这处修改里多出来的字。 */
function Added({ doc, v, c, file, regions, page, size: [w, h], place }: { doc: Doc; v: Version; c: Change; file: PdfFile; regions: Region[]; page: number; size: [number, number]; place: (rs: Region[]) => Region[] }) {
  const [at, setAt] = useState<Region[]>([])
  useEffect(() => {
    let live = true
    const found = pictured(c) ? figureOf(doc, v, c).then((f) => f?.added ?? []) : addedIn(c, file, regions)
    void found.catch(() => []).then((rs) => live && setAt(rs))
    return () => void (live = false)
  }, [file, regions, c.id, c.chosen])
  return place(at)
    .filter((r) => r.page === page)
    .flatMap((r) => r.lines)
    .map((l, i) => <rect key={i} className="fresh" x={l.x0 * w - 0.6} y={l.y0 * h - 0.4} width={(l.x1 - l.x0) * w + 1.2} height={(l.y1 - l.y0) * h + 1.2} rx={1} style={{ '--tint': tintOf(c) } as any} />)
}

const TEXT = '.textLayer span, .patch, .print span'

/** 这一点上的字；没有正好点在字上时，算到同一行 reach 以内的那一头。原文和译文不混着选，like 是从哪里选起的。 */
function caretAt({ clientX: x, clientY: y }: MouseEvent, reach: number, like?: Node): [Node, number] | null {
  const spoken = (n: Node) => !!(n instanceof Element ? n : n.parentElement)?.closest('.told')
  for (let d = 0; d <= reach; d++)
    for (const at of d ? [x + d, x - d] : [x]) {
      const on = document.elementFromPoint(at, y)?.closest(TEXT)
      if (!on || (like && spoken(on) !== spoken(like))) continue
      const c = document.caretPositionFromPoint(at, y)
      if (c?.offsetNode.nodeType === Node.TEXT_NODE) return [c.offsetNode, c.offset]
    }
  return null
}

/** 选中的几行不是一行挨着一行。 */
const jumps = (lines: Rect[]) => lines.some((l, i) => i > 0 && (l.page !== lines[i - 1].page || l.y < lines[i - 1].y - l.h || l.y > lines[i - 1].y + 2.5 * l.h))

/** 没有打开翻译时，一切都在原来的地方。 */
const same = <T,>(x: T) => x
const VISIBLE: Region['lines'] = []
const NOWHERE: Region[] = []

/** side 是放在哪一侧，view 是看修改前还是修改后；form 是译文放在哪里，into 是译成什么。 */
export function Pane({ side, split, view = side, form = null, into }: { side: Side; split: boolean; view?: Side; form?: Form | null; into?: string | null }) {
  const { doc, comparison, whole, tool: brush, sliding, ink, zoom, draft, note: selected, open, hover, reveal, linked, preview: asked } = useApp(
    useShallow((s) => ({ doc: s.doc!, comparison: comparisonOf(s), whole: !!s.compare?.whole, tool: s.tool, sliding: slidingOf(s), ink: s.settings?.ink ?? 'yellow', zoom: s.zoom, draft: s.draft, note: s.draft ? s.draft.id : s.note, open: s.open, hover: s.hover, reveal: s.reveal, linked: s.linked, preview: s.preview }))
  )
  const current = versionOf(doc)!
  const compare = comparable(doc, current)
  /** 哪一篇，哪一版对着哪一版。 */
  const pair = `${doc.id} ${current.parentId} ${current.id}`
  /** 不跟着另一侧滚。 */
  const alone = !split || !linked
  // 开关预览时，自己滚的一侧等新的几页画好再换（见下面）；其余的当场就换
  const [held, hold] = useState({ pair, preview: asked })
  const waits = view === 'new' && alone && held.pair === pair
  if (!waits && (held.pair !== pair || held.preview !== asked)) hold({ pair, preview: asked })
  const preview = waits ? held.preview : asked
  const comparing = !!comparison
  // 比较时，框的线型表示这处是哪个版本改的；几个版本都改过时，用这一侧版本自己的
  const lineOf = (c: Change) => {
    if (!comparison || !c.by) return null
    const own = view === 'old' ? comparison.ids[0] : comparison.focus
    return lineStyle(comparison.lines[[own, comparison.focus].find((id) => c.by!.includes(id)) ?? c.by[0]])
  }
  // “修改后”沿用旧稿的版面，预览时才是重新排好的新版；改了全文版式的，两种都用新版，差别只在标不标出改动
  const clean = compare && view === 'new' && preview
  useApp((s) => s.checked)
  const laid = compare && view === 'new' && !preview && laidOut(doc, current)
  const fresh = clean || laid
  // 还在修改时，新版是后台最近排好的那份
  const v = fresh ? proofed(current) : current
  const after = compare && view === 'new' && !fresh
  const shown = compare && !fresh ? versionOf(doc, v.parentId)! : v
  const base = basis(doc, shown)
  const patched = base.version !== shown
  const file = usePdf(doc.id, base.pdf)
  // 要看的那一版还没到，等得久时原来的先变淡
  const late = useApp((s) => s.going?.kind === 'version') || (!!file && !!base.pdf && file.sha !== base.pdf) || preview !== asked
  const changes = compare && (viewable(v) || v.status === 'conflict') ? v.changes : NONE
  const tone = useTone()
  /** 眼前的页。 */
  const page = useRef((): number => 1)
  const here = () => page.current()
  const shows: Side = fresh || !compare ? 'new' : 'old'
  const layers = useMemo(() => flattened(base.over.map((x) => x.changes)), [doc, shown])
  // 上级没有自己的 PDF 时，这几处改在它的修改之上，印着的还是更早的文字
  const stacked = useMemo(() => {
    const under = changes.length && (!fresh || patched) ? basis(doc, versionOf(doc, v.parentId)!).over : []
    return under.length ? above(under.map((x) => x.changes), changes) : null
  }, [doc, v, changes, !fresh || patched])
  /** 从新排好的 PDF 上又读到了几次引用的编号。 */
  const [learnt, setLearnt] = useState(0)
  useEffect(() => void (file && learn(file).then(() => setLearnt((n) => n + 1))), [file, !!file && stale(file)])
  const [regions, sure] = useRegions(doc, v, stacked ? stacked.map((x) => x.at) : changes, file, shows, fresh && patched, here)
  const quiet = fresh || (split && !after)
  const drawnMarks = useMarks(quiet ? NONE : stacked ? stacked.map((x) => ({ ...x.look, over: x.over })) : changes, file, regions, here, !after, learnt)
  // 原处排的和新版核对过，拿不准、对不上的整段换掉
  const proofs = useProofs(doc, v, changes, drawnMarks, regions, file, here, !quiet && !patched && !stacked, !after, () => setLearnt((n) => n + 1))
  const marks = useMemo(() => {
    const out = new Map<string, Mark>()
    for (const [id, m] of drawnMarks) {
      const seen = proofs.get(id)
      out.set(id, seen === 'crop' ? { ...none, crop: true, dots: m.dots } : seen === null ? none : seen === 'same' ? { ...none, dots: m.dots } : m.blocks.length && m.dots.length ? { ...m, dots: NOWHERE } : m)
    }
    return out
  }, [drawnMarks, proofs])
  /** 整段换掉的各处。 */
  const pressed = useMemo(() => {
    const out = new Map<string, Figure>()
    if (after) for (const c of changes) {
      const figure = proofs.get(c.id) === 'crop' && pressedAt(doc, v, c)
      if (figure) out.set(c.id, figure)
    }
    return out
  }, [after, doc, v, changes, proofs])
  const [patches] = useRegions(doc, shown, layers, file, 'old', true, here)
  /** 盖在别的修改上面、已经重排好的各处；几处改在同一块上时，只排最后一处。 */
  const covers = after && stacked ? stacked.filter((x) => x.over && marks.get(x.at.id)?.blocks.length) : []
  const covered = (c: Change) => covers.some((x) => inside(c, x.at))
  const beneath = (c: Change) => {
    const own = covers.find((x) => x.at.id === c.id)
    return !!own && covers.findLast((x) => inside(own.at, x.at)) !== own
  }

  // 开关预览会换成的那份在后台打开，和现在这份的对应关系也先算好，切换、指向图表时不用再等
  const next = !compare || laid || v.building ? null : clean ? basis(doc, versionOf(doc, v.parentId)!).pdf : v.pdf
  useEffect(() => {
    if (!next || !file || !changes.length) return
    let live = true
    const timer = setTimeout(async () => {
      const other = await openPdf(doc.id, next).catch(() => null)
      if (other) await (clean ? flowOf(other, file) : flowOf(file, other)).catch(() => {})
      if (other && form) await passagesFor(other).catch(() => {})
      if (other && after) {
        const news = await Promise.all(changes.map((c) => borrow(c, file, other).catch(() => false)))
        if (live && news.some(Boolean)) setLearnt((n) => n + 1)
      }
      for (const c of changes) {
        if (!other || !live) return
        await turn(false)
        await placed(doc, v, c, other, clean ? 'old' : 'new', false).catch(() => {})
      }
    }, 900)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [next, file])

  const notes = useNotes(
    doc.id,
    useMemo(
      () =>
        compare && !fresh
          ? whole
            ? // 旧稿是这组之前的那一版：按文字找，找不到就跟到改写的那处
              v.annotations.map((a) => ({ a, rects: [], pdf: a.pdf, ids: holding(v.changes, a.quote) }))
            : [...(view === 'old' ? v.request.map((a) => ({ a, rects: a.rects, pdf: a.pdf })) : []), ...v.annotations.map((a) => ({ a, rects: a.parentRects ?? a.rects, pdf: a.parentRects ? null : a.pdf }))]
          : v.annotations.map((a) => ({ a, rects: a.rects, pdf: a.pdf })),
      [v, view, compare, fresh, whole]
    ),
    file,
    regions
  )

  /** 备好的几页，从 0 起。 */
  const [near, setNear] = useState<[number, number]>([0, 0])
  const rewrites = useMemo(() => {
    if (!form) return []
    const top = after ? (stacked ?? changes.map((c) => ({ at: c, look: c, over: false }))) : []
    // 又改过一次的地方，只译最后的样子
    const under = patched ? layers.filter((c) => !top.some((x) => x.over && inside(c, x.at))) : []
    // 下面几层是以前的修改，文字换成改过的，不标出来
    return [...rewritten(under.map((c) => ({ at: c, look: c, over: false })), patches).map((r) => ({ ...r, ids: [] })), ...rewritten(top, regions)]
  }, [form, patched, layers, patches, after, stacked, changes, regions])
  /** 译文里改过的句子用什么颜色。 */
  const tints = useMemo(() => (after && !clean ? Object.fromEntries(changes.map((c) => [`--c-${c.id}`, tintOf(c)])) : {}), [after, clean, changes])
  const reset = form === 'below' && after ? changes.filter((c) => marks.get(c.id)?.blocks.length).map((c) => c.id).join() : ''
  const solid = useMemo(() => reset.split(',').flatMap((id) => regions.get(id) ?? []), [reset, regions])
  const located = (!after || (stacked?.map((x) => x.at) ?? changes).every((c) => regions.has(c.id))) && (!patched || layers.every((c) => patches.has(c.id)))
  /** 整块都在另一处图表里面的，由外面那处一起画。 */
  const outer = useMemo(() => {
    const out = new Map<string, string>()
    const list = after ? changes.filter((c) => regions.get(c.id)?.length) : []
    for (const c of list) {
      const holds = (o: Change) => regions.get(c.id)!.every(({ page, lines }) => lines.every((l) => regions.get(o.id)!.some((q) => q.page === page && within({ page, lines: [l] }, q))))
      const o = list.find((x) => x !== c && marks.get(x.id)?.crop && holds(x) && area(regions.get(x.id)!) > area(regions.get(c.id)!))
      if (o) out.set(c.id, o.id)
    }
    // 同一段里的几处一起换
    const middle = (l: Region['lines'][number], page: number, rs: Region[]) => rs.some((r) => r.page === page && r.lines.some((b) => (l.x0 + l.x1) / 2 > b.x0 && (l.x0 + l.x1) / 2 < b.x1 && (l.y0 + l.y1) / 2 > b.y0 && (l.y0 + l.y1) / 2 < b.y1))
    for (const [id, { before }] of pressed) {
      if (out.has(id)) continue
      for (const c of changes) if (c.id !== id && !out.has(c.id) && regions.get(c.id)?.length && regions.get(c.id)!.every((r) => r.lines.every((l) => middle(l, r.page, before)))) out.set(c.id, id)
    }
    return out
  }, [after, changes, regions, marks, pressed])

  const crops = useMemo(() => changes.filter((c) => marks.get(c.id)?.crop && regions.get(c.id)?.length && !outer.has(c.id)), [outer])
  // 两张图互相盖着，在旧稿上放不下，直接看新版
  const clash = after && located && crops.some((c, i) => !pressed.has(c.id) && crops.slice(i + 1).some((o) => !pressed.has(o.id) && (sure.current.get(c.id) ?? []).some((r) => (sure.current.get(o.id) ?? []).some((q) => over(r, q)))))
  useEffect(() => {
    const { pdf } = proofed(current)
    if (!clash || !pdf || fell(pdf)) return
    fall(pdf)
    set((s) => ({ checked: s.checked + 1 }))
  }, [clash, current])
  // “修改后”直接看新版的，旧稿上不用给它让地方
  const growth = useGrowth(doc, v, laidOut(doc, current) ? NONE : crops)
  /** 改长了的文字按原来的大小排，后面的往下移；都算好了才让，页面只动一次。 */
  const longer = after && form !== 'only' && located && changes.every((c) => !regions.get(c.id)?.length || marks.has(c.id)) ? changes.flatMap((c) => (outer.has(c.id) || covered(c) ? [] : (marks.get(c.id)?.opened ?? []))) : []
  const rooms = useMemo(() => (longer.length ? [...growth, ...longer.map((o) => o.room)] : growth), [growth, longer.map(({ room: { region, need, turn } }) => `${region.page} ${region.lines[0].y0} ${need} ${turn?.x}`).join()])
  const told = useTelling(file, form, into ?? undefined, rewrites, located, solid, near, rooms)
  /** 这一处的文字怎样排。 */
  const setOf = (m?: Mark) => (m?.opened && told?.bent && longer.includes(m.opened) ? m.opened.blocks : (m?.blocks ?? []))
  /** 换上的图，第 k 块下面让出了多少地方。 */
  const taller = (id: string, k: number) => (told?.bent && form !== 'only' ? (growth.find((g) => g.id === id && g.k === k)?.need ?? 0) : 0)
  /** 分开以后各页的大小。 */
  const sizes = told?.sizes ?? file?.sizes ?? []
  // 下面三样把原来页面上的位置换成现在的
  const seat = useCallback((rs: Region[], id?: string) => told?.view(rs, id) ?? rs, [told])
  const shift = told?.shift ?? same
  const block = told?.block ?? same
  const swapped = (rs?: Region[]) => !!rs && !!told?.gone(rs)
  const seated = useMemo(() => (told ? new Map([...regions].map(([id, rs]) => [id, told.view(rs, id)])) : regions), [told, regions])
  /** 换成新版的那一段里，新版上的几行现在画在哪里。 */
  const settledAt = (id: string, figure: Figure, own: Region[]) =>
    figure.before.flatMap((b, k) => landed(figure, k, taller(id, k), shift([b])[0], sizes[b.page - 1], own))
  /** 只改了样子的：字体、大小没变，看不出是哪几个字的，用点线标出来。 */
  const dotted = (id: string, dots: Region[] = []) => {
    const figure = pressed.get(id)
    if (!figure) return shift(dots)
    const seen = figure.added.some((r) => figure.text!.own.some((o) => o.page === r.page && o.lines.some((a) => r.lines.some((b) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.5 * (b.y1 - b.y0) && Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0)))))
    return seen ? [] : settledAt(id, figure, carried(figure, dots, []))
  }
  /** 旧稿上的几行正好在换掉的一段里时，跟到新的字上。 */
  const through = (rs: Region[]): Region[] | null => {
    if (!pressed.size || !rs.length || swapped(rs)) return null
    for (const [id, figure] of pressed) {
      if (outer.has(id) || !rs.every((r) => r.lines.every((l) => figure.before.some((b) => b.page === r.page && l.y0 + l.y1 > 2 * b.lines[0].y0 && l.y0 + l.y1 < 2 * b.lines[0].y1 && l.x0 + l.x1 > 2 * b.lines[0].x0 && l.x0 + l.x1 < 2 * b.lines[0].x1)))) continue
      const ids = changes.filter((c) => (c.id === id || outer.get(c.id) === id) && regions.get(c.id)?.some((g) => rs.some((r) => g.page === r.page && g.lines.some((l) => r.lines.some((k) => Math.min(l.y1, k.y1) - Math.max(l.y0, k.y0) > 0.4 * (k.y1 - k.y0) && Math.min(l.x1, k.x1) - Math.max(l.x0, k.x0) > 0.004))))).map((c) => c.id)
      return settledAt(id, figure, carried(figure, rs, ids))
    }
    return null
  }
  /** 旧稿上写的批注，落在原处重排过的一段里时，那几个字现在的位置。 */
  const [resettled, setResettled] = useState(new Map<string, Region[]>())
  const noted = useMemo(() => (told || pressed.size || resettled.size ? notes.map((x) => ({ ...x, regions: resettled.get(x.a.id) ?? ((x.a.kind === 'text' && through(x.regions)) || (told ? (x.a.kind === 'text' ? told.view(x.regions) : told.shift(x.regions)) : x.regions)) })) : notes), [told, notes, pressed, outer, growth, sizes, resettled])

  const numbers = useMemo(() => numbersOf(doc, v), [doc, v])
  const names = useMemo(() => groupsOf(doc, v), [doc, v])
  const faces = useApp((s) => facesOf(s.saved))
  const [index, setIndex] = useState<TextIndex | null>(null)
  useEffect(() => {
    let on = true
    setIndex(null)
    void file?.index.then((x) => on && setIndex(x))
    return () => void (on = false)
  }, [file])
  const step = useApp(tourStep)
  const flawed = useMemo(() => (step === 'mark' && index?.find(FLAWED)) || [], [step === 'mark', index])
  const grouping = useApp(groupingOf)
  /** 分组时没有选中的。 */
  const leftOut = (a: Annotation) => !!grouping?.notes.length && !grouping.notes.includes(a.id)

  // 新图排好后，框跟着它变宽
  const [, setDrawn] = useState(0)
  const bump = useCallback(() => setDrawn((n) => n + 1), [])
  const scroller = useRef<HTMLDivElement>(null)
  // 重排以后没有那几个字了的，就算在整处修改上
  const loose = after ? notes.filter(({ a, regions: rs }) => a.kind === 'text' && !a.parentRects && rs.length) : []
  useLayoutEffect(() => {
    const out = new Map<string, Region[]>()
    const own = new Map([...regions].filter(([id]) => marks.get(id)?.blocks.length))
    if (index) for (const { a, regions: rs } of loose) {
      const { ids, inside } = touching(regionsToRects(rs), own)
      const patches = inside ? ids.flatMap((id) => [...scroller.current!.querySelectorAll<HTMLElement>(`.mark[data-change="${id}"] .patch`)]) : []
      if (patches.length) out.set(a.id, resettle(a.quote, rs, index, patches) ?? ids.flatMap((id) => seated.get(id) ?? []))
    }
    setResettled((was) => (JSON.stringify([...was]) === JSON.stringify([...out]) ? was : out))
  }, [JSON.stringify(loose.map(({ a, regions }) => [a.id, regions])), regions, marks, told, near, index])
  const [box, setBox] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = scroller.current!
    const fit = () => {
      const { paddingLeft, paddingRight } = el.style
      const [w, h] = [el.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0), el.clientHeight]
      setBox((b) => (b.w === w && b.h === h ? b : { w, h }))
    }
    // 第一帧就按实际大小排
    fit()
    panes.fit.add(fit)
    const off = onResize(el, fit)
    return () => {
      panes.fit.delete(fit)
      off()
      gone(side, doc.id)
    }
  }, [])

  const widest = (file: PdfFile) => Math.max(...file.sizes.map((s) => s[0]))
  const fitted = (w: number) => (zoom === 'fit' ? Math.min(1.7, Math.max(0.4, (box.w - SIDE * 2) / w)) : zoom)
  const maxW = file ? widest(file) : 612
  const scale = fitted(maxW)
  const layout = useMemo(() => lay(file?.sizes ?? [], scale, told?.bent), [file, scale, told?.bent])
  page.current = () => Math.max(0, layout.tops.findLastIndex((t) => t <= scrollTop() + box.h * 0.4)) + 1
  const width = Math.max(box.w, maxW * scale + SIDE * 2)
  const left = (page: number) => (file ? (width - file.sizes[page - 1][0] * scale) / 2 : 0)

  /** 一处修改或批注的位置，在现在这份 PDF 里找到了才有。 */
  const at = useRef((_: string): Region[] | undefined => undefined)
  at.current = (id) => (changes.some((c) => c.id === id) ? sure.current.get(id) : notes.find((x) => x.a.id === id && x.sure)?.regions)
  const listed = useRef(notes)
  listed.current = notes
  const before = useRef<(Laid & { scale: number; width: number }) | null>(null)
  /** 开关预览以前打开着的一处修改，和它的顶端。 */
  const mark = useRef<{ id: string; u?: number } | null>(null)
  const seen = useRef({ top: 0, left: 0, to: 0 })
  /** 记下停在了哪里，和本来要停在哪里。 */
  const stopped = () => {
    const { scrollTop: top, scrollLeft: left } = scroller.current!
    seen.current = { top, left, to: aimed(side, top) }
  }
  const scaled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useLayoutEffect(() => {
    if (!file || !box.w) return
    const el = scroller.current!
    const { height, toU, toPx } = layout
    const old = before.current
    // 换了 PDF，仍停在正在读的一行，从换之前停的地方算
    const [from, { id, u } = {}] = [seen.current, mark.current ?? undefined]
    const turn = old && old.file !== file ? () => turnOver(side, old, from, [u, topOf(side, id)]) : undefined
    panes.handles[side] = { el, file, height, toU, toPx, regions, look, stopped, turn, at: (id) => at.current(id), has: (id) => !!(regions.get(id) ?? listed.current.find((x) => x.a.id === id)?.regions)?.length }
    // 缩放时手指或视线所在的内容不动
    if (old?.file === file && old.toU !== toU) {
      const zoomed = old.scale !== scale
      if (zoomed) {
        // 大小还在变时，先不排看不见的文字层
        el.dataset.scaling = ''
        clearTimeout(scaled.current)
        scaled.current = setTimeout(() => delete el.dataset.scaling, 150)
      }
      const focus = zoomed && panes.focus
      const { x, y } = focus && focus.side === side ? focus : { x: box.w / 2, y: box.h * 0.42 }
      const { top, left, to } = seen.current
      const from = focus ? top : to
      place(side, from || focus ? toPx(old.toU(from + y)) - y : 0, ((left + x - old.width / 2) * scale) / old.scale + width / 2 - x)
    }
    before.current = { file, scale, width, height, toU, toPx }
    // 两侧都在的，等另一侧也换好了，由 bind 记下换之前的样子再停；只有这一侧，或者另一侧刚出现、要照着它的，这时就停好
    if (!split || lone()) turn?.()
    if (split) bind()
    return () => void delete panes.handles[side]
  }, [side, split, regions, layout, file, scale, width, box])
  useLayoutEffect(() => {
    if (preview === asked) mark.current = open && { id: open.change, u: topOf(side, open.change) }
  })

  // 要换成的那份先画好眼前的几页，位置与画面在同一帧里换；太久了就不等
  useEffect(() => {
    if (preview === asked) return
    let live = true
    const to = asked || laidOut(doc, current) ? proofed(current) : versionOf(doc, current.parentId)!
    const ahead = async () => {
      const { pdf } = basis(doc, to)
      const other = pdf && (await openPdf(doc.id, pdf))
      if (!file || !other || other === file) return
      await (asked ? flowOf(file, other) : flowOf(other, file))
      const c = changes.find((c) => c.id === mark.current?.id)
      const rs = c && (await placed(doc, asked ? to : v, c, other, asked ? 'new' : 'old', false))
      const scale = fitted(widest(other))
      const { tops, ...now } = lay(other.sizes, scale)
      const top = stay(side, { file, ...layout }, { file: other, ...now }, seen.current.to, box.h, [mark.current?.u, headOf(other, rs)]) ?? scrollTop()
      const from = Math.max(0, Math.min(top, now.height - box.h))
      await Promise.all(tops.map(async (y, i) => {
        const id = print(other, i + 1, tone) + scale
        if (y < from + box.h && y + other.sizes[i][1] * scale > from && !drawn.has(id)) keep(id, await paint(other, i + 1, scale, tone))
      }))
    }
    void Promise.race([ahead().catch(() => {}), new Promise((r) => setTimeout(r, 800))]).then(() => live && hold({ pair, preview: asked }))
    return () => void (live = false)
  }, [asked, preview])

  const extent = (rs: Region[]) => {
    const page = rs[0].page
    const same = rs.filter((r) => r.page === page).flatMap((r) => r.lines)
    const [pw, ph] = sizes[page - 1]
    return {
      top: layout.tops[page - 1] + Math.min(...same.map((l) => l.y0)) * ph * scale,
      bottom: layout.tops[page - 1] + Math.max(...same.map((l) => l.y1)) * ph * scale,
      left: left(page) + Math.min(...same.map((l) => l.x0)) * pw * scale,
      right: left(page) + Math.max(...same.map((l) => l.x1)) * pw * scale
    }
  }

  // 只备好附近的页；滚动时换了页才重新渲染
  const way = useRef<number | null>(null)
  /** 从哪一页选起的；按着往后滚时，中间的几页都留着。 */
  const began = useRef(-1)
  const look = (coming?: number) => {
    if (coming !== undefined) way.current = coming
    else if (!riding(side) && !panes.moving) way.current = null
    const now = scrollTop()
    const [from, end] = [Math.min(now, way.current ?? now) - box.h * 0.8, Math.max(now, way.current ?? now) + box.h * 1.8]
    let first = layout.tops.findIndex((t, i) => t + sizes[i][1] * scale > from)
    let last = layout.tops.findLastIndex((t) => t < end)
    if (began.current >= 0) [first, last] = [Math.min(first, began.current), Math.max(last, began.current)]
    setNear((o) => (o[0] === first && o[1] === last ? o : [first, last]))
  }

  // 切换视图后停在原来的位置
  const done = useRef(reveal?.n ?? 0)
  const settled = useRef(false)
  const waited = useRef(!file)
  useLayoutEffect(() => {
    if (settled.current || !file || !box.w) return
    settled.current = true
    // 新打开的一篇滑进来，读到了才有的一侧淡入
    const first = get().shown !== doc.id
    if ((first || waited.current) && !still()) settle(scroller.current!.querySelector('.pages')!, first ? { opacity: 0, translate: '0px 16px' } : { opacity: 0 }, 420)
    if (first) set({ shown: doc.id })
    arrive(side, done.current === (reveal?.n ?? 0) ? doc.id : undefined)
  })
  useLayoutEffect(() => {
    if (file && box.w) look()
  }, [layout, box, side])

  // 滚动到指定修改或批注
  useEffect(() => {
    if (!reveal || !file || done.current === reveal.n) return
    const rs = at.current(reveal.id)
    if (!rs?.length) return
    done.current = reveal.n
    if (split && linked) {
      // 只滚动一侧，另一侧跟随
      const lead: Side = open?.side === 'new' ? 'new' : 'old'
      if (side !== lead && panes.handles[lead]?.has(reveal.id)) return
    }
    const e = extent([(reveal.kind === 'change' && drawnAt(reveal.id)) || [], seat(rs, reveal.id), rs].find((x) => x.length)!)
    const el = scroller.current!
    const room = reveal.kind === 'change' && open?.side === side ? 380 : 80
    if (e.top < el.scrollTop + TOP || e.bottom + room > el.scrollTop + el.clientHeight || split) {
      ease(side, e.top - TOP - 26, e.top, reveal.id)
    }
  }, [reveal, regions, notes, file, layout])

  /** 指在哪一页的哪里，按现在的样子。 */
  const spot = (e: { clientX: number; clientY: number }) => {
    if (!file) return null
    const sheet = scroller.current!.querySelector('.pages')!.getBoundingClientRect()
    const [x, y] = [e.clientX - sheet.left, e.clientY - sheet.top]
    const i = layout.tops.findIndex((t, k) => y >= t && y <= t + sizes[k][1] * scale)
    if (i < 0) return null
    const [pw, ph] = sizes[i]
    return { page: i + 1, x: (x - left(i + 1)) / (pw * scale), y: (y - layout.tops[i]) / (ph * scale) }
  }

  /** 指在原来的页面上哪里；译文让出来的地方算上面那一行。 */
  const locate = (e: { clientX: number; clientY: number }) => {
    const p = spot(e)
    const bent = p && told?.bent?.[p.page - 1]
    return bent ? { ...p, y: back(bent, p.x, p.y * bent.height).y / file!.sizes[p.page - 1][1] } : p
  }

  const under = (e: { clientX: number; clientY: number }) => {
    const p = spot(e)
    if (!p) return null
    const own = told && document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.told [data-change]')?.dataset.change
    if (own && !grouping) return { change: own }
    const note = () => noted.find(({ a, regions: rs }) => rs.some((r) => hits(r, p.page, p.x, p.y)))?.a
    const picked = grouping && note()
    if (picked) return { note: picked }
    // 一处在另一处里面时，取小的
    const over = [...seated].filter(([id, rs]) => [...(pressed.has(outer.get(id) ?? id) ? [] : rs), ...framed(id)].some((r) => hits(r, p.page, p.x, p.y)))
    if (over.length) return { change: over.map(([id, rs]) => ({ id, size: area(rs) })).sort((a, b) => a.size - b.size)[0].id }
    const a = note()
    return a ? { note: a } : null
  }

  const canAnnotate = v.status === 'ready' && !comparing
  // 滑动翻译时，框选照样框，别的都只是选中文字
  const tool = sliding && brush !== 'area' ? 'select' : brush
  const canFrame = tool === 'area' && (canAnnotate || sliding)
  const start = useRef<{ page: number; x: number; y: number } | null>(null)
  const [lasso, setLasso] = useState<Rect | null>(null)
  const press = useRef({ x: 0, y: 0 })
  /** 由 begin 接手时，选中从哪里开始。 */
  const from = useRef<[Node, number] | null>(null)
  const inPopover = (e: MouseEvent) => !!(e.target as HTMLElement).closest('.popover, .sticky')
  /** 按下时正在写批注：这一下只是写完，不再贴新的便签。 */
  const writing = useRef(false)
  /** 刚写完的那条还在保存；再点开同一条时要等它，免得拿到旧的文字。 */
  const saving = useRef<Promise<unknown> | undefined>(undefined)

  const down = (e: PointerEvent) => {
    if (inPopover(e) || e.button) return
    halt(side)
    press.current = { x: e.clientX, y: e.clientY }
    began.current = (spot(e)?.page ?? 0) - 1
    if (file) void passagesFor(file).catch(() => {})
    writing.current = !!get().draft
    saving.current = drafting.commit()
    // 从译文选起的只选译文，从原文选起的只选原文
    if (told) scroller.current!.dataset.from = (e.target as HTMLElement).closest('.told') ? 'told' : 'page'
    else delete scroller.current!.dataset.from
    if (canFrame) {
      // 框的是另一块，先前选着的不算
      if (sliding) getSelection()?.removeAllRanges()
      start.current = locate(e)
      if (start.current) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      e.preventDefault()
    }
  }
  /** 从一行的开头或字的旁边选起时，浏览器常常什么也选不中，由这里来选。双击选词还是照常。 */
  const begin = (e: MouseEvent) => {
    from.current = null
    if (inPopover(e) || e.button || e.detail > 1 || tool === 'area' || tool === 'note') return
    const at = caretAt(e, 40)
    if (at && (!at[1] || !(e.target as HTMLElement).closest(TEXT))) {
      from.current = at
      if (told) scroller.current!.dataset.from = at[0].parentElement!.closest('.told') ? 'told' : 'page'
    }
  }
  useEffect(() => {
    const el = scroller.current!
    const own = (e: Event) => from.current && e.preventDefault()
    // 按住停一下再拖，浏览器会当成要拖走刚选中的字
    for (const kind of ['selectstart', 'dragstart']) el.addEventListener(kind, own)
    return () => ['selectstart', 'dragstart'].forEach((kind) => el.removeEventListener(kind, own))
  }, [])

  // 指针停在一处修改上时，浮现它重新排好的样子
  const [peek, setPeek] = useState<string | null>(null)
  const looking = useRef<{ id: string | null; timer?: ReturnType<typeof setTimeout> }>({ id: null })
  const hint = (id: string | null) => {
    if (looking.current.id === id) return
    clearTimeout(looking.current.timer)
    setPeek(null)
    looking.current = { id, timer: id ? setTimeout(() => setPeek(id), 160) : undefined }
  }
  useEffect(() => () => clearTimeout(looking.current.timer), [])

  const move = (e: PointerEvent) => {
    if (start.current) {
      const p = locate(e)
      const a = start.current
      if (p?.page !== a.page) return
      const clamp = (n: number) => Math.min(1, Math.max(0, n))
      const [x, y] = [clamp(p.x), clamp(p.y)]
      setLasso({ page: a.page, x: Math.min(a.x, x), y: Math.min(a.y, y), w: Math.abs(x - a.x), h: Math.abs(y - a.y) })
      return
    }
    if (from.current && e.buttons && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 4) {
      const to = caretAt(e, 400, from.current[0])
      if (to) getSelection()!.setBaseAndExtent(...from.current, ...to)
    }
    if (e.buttons) return
    began.current = -1
    const u = inPopover(e) ? null : under(e)
    const id = u?.change ?? null
    if (get().hover !== id) set({ hover: id })
    hint(id)
    scroller.current!.classList.toggle('pointing', !!u)
  }

  const up = (e: PointerEvent) => {
    from.current = null
    began.current = -1
    if (inPopover(e) || e.button) return
    if (start.current) {
      start.current = null
      const r = lasso
      setLasso(null)
      if (r && file && r.w * file.sizes[r.page - 1][0] > 8 && r.h * file.sizes[r.page - 1][1] > 6) {
        if (sliding) {
          const { x, y } = press.current
          const at = union([{ left: x, right: x, top: y, bottom: y }, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }])
          void file.index.then((index) => sweep(index.textIn(r), at))
          return
        }
        void file.index.then((index) => set({ draft: { id: null, side, kind: 'area', ...penNow(), pen: 'highlight', quote: index.textIn(r), rects: [r], comment: '' }, open: null, note: null }))
        return
      }
    }
    const still = Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) < 4
    const point = { clientX: e.clientX, clientY: e.clientY }
    const to = tool === 'note' && canAnnotate && still && !writing.current && !grouping ? locate(point) : null
    if (to && file) {
      void stickAt(file, to).then((stuck) => set({ draft: { id: null, side, kind: 'note', comment: '', ...penNow(), pen: 'highlight', ...stuck }, open: null, note: null }))
      return
    }
    setTimeout(async () => {
      const s = canAnnotate && tool !== 'area' && tool !== 'select' && tool !== 'note' ? getSelection() : null
      const range = s?.rangeCount ? s.getRangeAt(0).cloneRange() : null
      let picked = range && readSelection(range)
      // 跳到了别处才接着读的，等认出页眉、图注再读一次
      if (range && picked && file && !passagesAt(file) && jumps(picked.rects)) {
        const own = press.current
        await Promise.race([passagesFor(file).catch(() => {}), new Promise((r) => setTimeout(r, 2000))])
        if (press.current !== own) return
        picked = readSelection(range)
      }
      if (picked) {
        getSelection()?.removeAllRanges()
        set({ draft: { id: null, side, kind: 'text', comment: '', ...penNow(), ...picked }, open: null, note: null })
        return
      }
      if (!still) return
      const u = under(point)
      if (u?.change) revealChange(u.change, side)
      else if (u?.note) void openNote(u.note)
      else set({ open: null, note: null })
    })
  }

  /** 点开一条批注来改；分组时是选中它。 */
  const openNote = async ({ id, submitted }: Annotation) => {
    const own = v.annotations.some((x) => x.id === id)
    if (grouping) return void (own && !submitted && toggleGrouped([id]))
    if (!own) return set({ open: null, note: null })
    await saving.current
    const now = versionOf(get().doc)
    const a = now?.annotations.find((x) => x.id === id)
    const at = notes.find((x) => x.a.id === id)
    if (!a || !at) return
    set({
      open: null,
      note: a.id,
      tab: 'notes',
      ...reopened(now!, { side, kind: a.kind, quote: a.quote, spot: a.spot, rects: regionsToRects(at.regions), ...editing(now!, a) }, a)
    })
  }

  /** 在译文上选的，取它译的那几句原文。 */
  const readTold = (range: Range): { quote: string; rects: Rect[] } | null => {
    const from = range.startContainer.parentElement?.closest('.told')
    if (!from) return null
    const picked = new Map<string, { quote: string; at: Region[] }>()
    for (const s of scroller.current!.querySelectorAll<HTMLElement>('.told [data-s]')) {
      if (!range.intersectsNode(s)) continue
      const own = document.createRange()
      own.selectNodeContents(s)
      if (range.compareBoundaryPoints(Range.START_TO_START, own) > 0) own.setStart(range.startContainer, range.startOffset)
      if (range.compareBoundaryPoints(Range.END_TO_END, own) < 0) own.setEnd(range.endContainer, range.endOffset)
      if (own.collapsed) continue
      const { p } = s.closest<HTMLElement>('.told')!.dataset
      const of = told!.sheets.find((x) => x.id === Number(p))?.passage.sentences[Number(s.dataset.s)]
      if (of) picked.set(`${p} ${s.dataset.s}`, { quote: spelled(of), at: of.at })
    }
    const all = [...picked.values()]
    const aside = between(file!, all.map((x) => x.at))
    const list = all.filter((_, i) => !aside[i])
    return list.length ? { quote: list.map((x) => x.quote).join(' '), rects: regionsToRects(list.flatMap((x) => x.at)) } : null
  }

  const readSelection = (range: Range): { quote: string; rects: Rect[] } | null => {
    const el = scroller.current!
    if (!file || range.collapsed || !el.contains(range.startContainer) || !el.contains(range.endContainer)) return null
    const spoken = told && readTold(range)
    if (spoken) return spoken
    const pieces = read(range, el, file)
    const quote = quoted(pieces)
    /** 横着和竖着的字各成各的行。 */
    const [lines, upended]: Rect[][] = [[], []]
    const add = (r: Rect, down = false) => {
      const list = down ? upended : lines
      const last = list.at(-1)
      const [a, b, w, h] = down ? (['y', 'x', 'h', 'w'] as const) : (['x', 'y', 'w', 'h'] as const)
      const overlap = last && last.page === r.page ? Math.min(last[b] + last[h], r[b] + r[h]) - Math.max(last[b], r[b]) : 0
      if (last && overlap > 0.4 * Math.min(last[h], r[h]) && r[a] < last[a] + last[w] + 0.06 && r[a] + r[w] > last[a] - 0.06) {
        const x = Math.min(last.x, r.x)
        const y = Math.min(last.y, r.y)
        last.w = Math.max(last.x + last.w, r.x + r.w) - x
        last.h = Math.max(last.y + last.h, r.y + r.h) - y
        last.x = x
        last.y = y
      } else list.push(r)
    }
    const whole = new Set<string>()
    for (const { ranges, on, hidden } of pieces) {
      const own = on?.closest<HTMLElement>('.mark')?.dataset.change
      const words = own && pressed.get(own)?.text?.words
      const picked = words ? [...new Set(ranges.map((r) => (r.startContainer as HTMLElement).dataset.w))].map((w) => words[Number(w)]) : []
      // 换成新版的一段里选的，回到旧稿上那几个字；新写的字、新添的几行、换上的图原来的页面上没有，算在整处修改上
      const ids = [...picked.flatMap((w) => (!w.old && w.by ? [w.by] : [])), ...(own && !words && (on!.matches('.crop') || setOf(marks.get(own)).some((b) => b.opened)) ? [own] : [])]
      if (words || ids.length) {
        lines.push(...regionsToRects(ids.length ? ids.flatMap((id) => (whole.has(id) ? [] : (whole.add(id), regions.get(id) ?? []))) : rowsOf(picked.flatMap((w) => w.old ?? []))))
        continue
      }
      hidden.forEach((r) => add(r))
      for (const c of ranges.flatMap((r) => [...r.getClientRects()])) {
        if (c.width < 1 || c.height < 2) continue
        const p = locate({ clientX: c.left + c.width / 2, clientY: c.top + c.height / 2 })
        if (!p) continue
        const [pw, ph] = file.sizes[p.page - 1]
        const [w, h] = [c.width / (pw * scale), c.height / (ph * scale)]
        const r = { page: p.page, x: p.x - w / 2, y: p.y - h / 2, w, h }
        const down = vertical(index?.pages[p.page - 1]?.items ?? [], r)
        if (down || (h < 0.12 && (w < 0.97 || h < 0.05))) add(r, down)
      }
    }
    const rects = [...lines, ...upended].sort((a, b) => a.page - b.page)
    return quote && rects.length ? { quote, rects } : null
  }

  const wheel = useRef((_: WheelEvent) => {})
  wheel.current = (e) => {
    if (!e.ctrlKey && split && linked && !(e.target as HTMLElement).closest('.popover')) {
      e.preventDefault()
      return drive(side, e.deltaX, e.deltaY)
    }
    halt()
    if (e.ctrlKey) {
      e.preventDefault()
      const r = scroller.current!.getBoundingClientRect()
      zoomTo((zoom === 'fit' ? scale : (get().zoom as number)) * Math.exp(-e.deltaY * 0.01), { side, x: e.clientX - r.left, y: e.clientY - r.top })
    }
  }
  useEffect(() => {
    const el = scroller.current!
    const on = (e: WheelEvent) => wheel.current(e)
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  }, [])

  /** 右侧工具占的宽度。 */
  const rail = !comparing && (!split || side === 'new') ? 50 : 0
  /** 练习时底部提示占的高度。 */
  const foot = step ? 64 : 0
  /** 页面上没有对应的位置时放在眼前；打开后就不再跟着动。 */
  const eyes = useRef({ id: '', y: 0 })
  const popover = (id: string, rs: Region[], w: number, node: (maxHeight: number) => ReactNode, flip = 0) => {
    if (eyes.current.id !== id) eyes.current = { id, y: scrollTop() + TOP - 12 }
    const eye = eyes.current.y
    const e = rs.length ? extent(rs) : { left: 0, right: box.w, top: eye, bottom: eye }
    const height = e.bottom - e.top
    // 滚到底时，修改的下面和上面各还有多高；论文末尾下面放不下的，方案开在上面
    const end = Math.max(layout.height, box.h)
    const [under, over] = [end - foot - e.bottom - 22, e.top - 12 - (end - box.h) - TOP + 20]
    const last = !flip && under < 330 && over > under
    const max = Math.max(300, Math.min(box.h - TOP - 26 - foot - Math.min(height, box.h * 0.4) - 34, last ? over : under))
    const min = scroller.current ? scroller.current.scrollLeft + 12 : 12
    const x = Math.max(min, Math.min((e.left + e.right) / 2 - w / 2, min + box.w - w - 24 - rail))
    // 下方放不下时移到选区上方
    const above = last || (flip > 0 && e.bottom + flip > scrollTop() + box.h - foot && e.top - flip > scrollTop() + TOP - 20)
    return (
      <Popover key={flip ? id : 'change'} id={id} size={flip ? '' : `${opened?.candidates.length} ${opened?.rolling}`} at={x} width={w} from={(e.left + e.right) / 2 - x} above={above} top={e.top - 12} bottom={e.bottom + 12}>
        {node(max)}
      </Popover>
    )
  }

  /** 修改框：重排过的地方围住新文字，其余围住原文。 */
  const framed = (id: string): Region[] => {
    const own = outer.get(id) ?? id
    const whole = pressed.get(own)
    if (whole && !swapped(regions.get(own))) {
      const at = id === own ? v : variant(doc, v, changes.find((c) => c.id === id)!, changes.find((c) => c.id === id)!.chosen)
      const c = at?.changes.find((x) => x.id === id)
      const rs = settledAt(own, whole, id === own ? whole.text!.own : ((at && c && placedAt(doc, at, c, whole.fresh, 'new', false)) || []))
      // 整句删掉的，标在原来那里挨着的词上
      const near = rs.length || id === own ? rs : settledAt(own, whole, carried(whole, regions.get(id) ?? [], []))
      return near.length ? near : shift(whole.before).map((r, k) => grown(r, taller(own, k), sizes[r.page - 1][1]))
    }
    if (outer.has(id) && !whole) return []
    if (swapped(regions.get(id))) return seated.get(id)!
    const mark = after ? marks.get(id) : null
    const blocks = setOf(mark ?? undefined)
    const c = mark?.crop && changes.find((x) => x.id === id)
    const figure = c && figureAt(doc, v, c)
    if (figure) return shift(figure.before.map((_, k) => spread(figure, k, taller(id, k)))).map((r, k) => grown(r, taller(id, k), sizes[r.page - 1][1]))
    return blocks.length ? blocks.map(block).filter((b) => b.used.length).map((b) => ({ page: b.page, lines: b.used })) : (seated.get(id) ?? [])
  }

  /** 一页的页边上，方案数和序号占的位置（屏幕像素），便签不盖住它们。 */
  const taken = (n: number) => {
    const edge = file?.edges[n - 1]
    if (!edge) return []
    const [w, h] = sizes[n - 1].map((s) => s * scale)
    return [
      ...(clean ? [] : margins(changes, seats, file, n, faces, scale)).map((m) => ({ x: m.left ? edge.left * w - 8 - m.at - m.wide : edge.right * w + 8 + m.at, y: m.y * h - 10, width: m.wide, height: 20 })),
      ...noted.flatMap(({ a, regions: [r] }) => (a.kind !== 'note' && r?.page === n && numbers.has(a.id) ? [{ x: edge.left * w - (faces.has(a.author ?? '') ? 62 : 40), y: r.lines[0].y0 * h, width: faces.has(a.author ?? '') ? 50 : 28, height: 14 }] : []))
    ]
  }

  /** 各处修改现在的位置，页边的记号跟着它。 */
  const seats = pressed.size ? new Map([...seated].map(([id, rs]) => [id, pressed.has(outer.get(id) ?? id) ? framed(id) : rs])) : seated
  const scrollTop = () => scroller.current?.scrollTop ?? 0
  const opened = open?.side === side ? changes.find((c) => c.id === open.change) : undefined
  /** 一处修改现在画在哪里。 */
  const drawnAt = (id: string) => (framed(id).length ? framed(id) : seated.get(id))
  const openedAt = opened && drawnAt(opened.id)
  const peeked = fresh || open?.change === peek ? undefined : changes.find((c) => c.id === peek && !swapped(regions.get(c.id)) && c.candidates[c.chosen]?.trim() && (pictured(c) || cramped(setOf(marks.get(c.id)))))
  const peekAt = peeked && drawnAt(peeked.id)
  const drafted = useMemo(() => (draft ? (resettled.get(draft.id ?? '') ?? ((draft.kind === 'text' && through(rectsToRegions(draft.rects))) || (draft.kind === 'text' ? seat : shift)(rectsToRegions(draft.rects)))) : []), [draft?.id, draft?.rects, draft?.kind, seat, pressed, growth, resettled])
  const formulas = useCallback((n: number) => printed(file!, n, scale, tone), [file, scale, tone])
  const busy = v.status === 'writing' || v.status === 'compiling'

  return (
    <div
      ref={scroller}
      className={`pane ${canFrame || (tool === 'note' && canAnnotate) ? 'area' : ''} ${busy ? 'busy' : ''} ${late ? 'late' : ''}`}
      data-side={side}
      data-ink={ink}
      data-scale={scale}
      data-sha={file?.sha ?? ''}
      onScroll={() => {
        stopped()
        hint(null)
        scrolled(side)
      }}
      onPointerDown={down}
      onMouseDown={begin}
      onPointerMove={move}
      onPointerUp={up}
      onPointerLeave={() => hint(null)}
    >
      {file && box.w > 0 && (
        <div className="pages" style={{ width, height: layout.height }}>
          {sizes.map((size, i) => {
            const n = i + 1
            return (
              <div
                key={n}
                className="page"
                data-page={n}
                style={
                  { left: left(n), top: layout.tops[i], width: size[0] * scale, height: size[1] * scale, '--scale-factor': scale } as any
                }
              >
                {i >= near[0] && i <= near[1] && (
                  <>
                    <PageCanvas file={file} n={n} scale={scale} bent={told?.bent?.[i]} hidden={told?.hidden(n) ?? VISIBLE} />
                    {patched &&
                      layers.map((c) => {
                        if (covered(c)) return null
                        const rs = patches.get(c.id)?.filter((r) => r.page === n)
                        return rs?.length && !swapped(patches.get(c.id)) ? <Patch key={c.id} c={c} regions={patches.get(c.id)!} file={file} page={n} scale={scale} size={size} place={block} /> : null
                      })}
                    {after &&
                      changes.map((c) => {
                        const m = marks.get(c.id)
                        if (!m || !(pressed.get(c.id)?.before ?? regions.get(c.id))?.some((r) => r.page === n) || swapped(regions.get(c.id)) || outer.has(c.id)) return null
                        return (
                          <div key={c.id} className="mark" data-change={c.id} style={{ '--tint': tintOf(c) } as any}>
                            {!beneath(c) && <Typeset blocks={told ? setOf(m).map(block) : m.blocks} page={n} scale={scale} size={size} />}
                            {m.crop && (pressed.get(c.id)?.before ?? regions.get(c.id)!).map((r, k) => r.page === n && <Swap key={k} doc={doc} v={v} c={c} inner={changes.filter((x) => outer.get(x.id) === c.id)} k={k} scale={scale} size={size} place={told ? shift : undefined} tall={taller(c.id, k)} ready={bump} />)}
                          </div>
                        )
                      })}
                    {told && into && <div ref={awake} className="tolds" style={tints}><ToldText told={told} page={n} scale={scale} size={size} language={into} paint={formulas} /></div>}
                    <svg className="notes" viewBox={`0 0 ${size[0]} ${size[1]}`}>
                      {noted.map(({ a, regions: rs }) => a.kind !== 'note' && (
                        <Highlight key={a.id} regions={rs} page={n} size={size} on={a.id === selected && !grouping} out={leftOut(a)} soft={a.submitted || changes.length > 0} area={a.kind === 'area'} {...(draft?.id === a.id ? draft : { pen: a.pen, ink: a.ink })} />
                      ))}
                      {draft?.side === side && !draft.id && draft.kind !== 'note' && (
                        <Highlight regions={drafted} page={n} size={size} soft={false} area={draft.kind === 'area'} pen={draft.pen} ink={draft.ink} />
                      )}
                      {seat(flawed).filter((r) => r.page === n).flatMap((r) => r.lines).map((l, k) => <rect key={k} className="flawed" x={l.x0 * size[0] - 2} y={l.y0 * size[1] - 1.5} width={(l.x1 - l.x0) * size[0] + 4} height={(l.y1 - l.y0) * size[1] + 3} rx={3} />)}
                      {lasso && <Highlight regions={shift(rectsToRegions([lasso]))} page={n} size={size} soft={false} area ink={penNow().ink} />}
                    </svg>
                    <Numbers notes={noted} numbers={numbers} names={names} faded={leftOut} faces={faces} index={index} page={n} size={size} scale={scale} badges={clean ? [] : margins(changes, seats, file, n, faces, scale)} />
                    <svg ref={awake} className={`boxes ${after ? 'after' : ''} ${comparing ? 'by-line' : ''}`} viewBox={`0 0 ${size[0]} ${size[1]}`}>
                      {laid && changes.map((c) => regions.get(c.id)?.some((r) => r.page === n) && !swapped(regions.get(c.id)) && <Added key={`a${c.id}`} doc={doc} v={v} c={c} file={file} regions={regions.get(c.id)!} page={n} size={size} place={shift} />)}
                      {after &&
                        changes.map((c) => {
                          const m = swapped(regions.get(c.id)) || outer.has(c.id) ? undefined : marks.get(c.id)
                          const on = (list: Region[]) => list.filter((r) => r.page === n).flatMap((r) => r.lines)
                          return (
                            <g key={`m${c.id}`} data-mark={c.id} style={{ '--tint': tintOf(c) } as any}>
                              {on(shift(m?.cuts ?? [])).map((l, i) => (
                                <Fragment key={i}>
                                  <rect className="fade" x={l.x0 * size[0]} y={l.y0 * size[1]} width={(l.x1 - l.x0) * size[0]} height={(l.y1 - l.y0) * size[1]} />
                                  <line className="cut" {...strike(l, size)} />
                                </Fragment>
                              ))}
                              {on(dotted(c.id, m?.dots)).map((l, i) => (
                                <line key={`d${i}`} className="dots" x1={l.x0 * size[0]} x2={l.x1 * size[0]} y1={l.y1 * size[1]} y2={l.y1 * size[1]} />
                              ))}
                            </g>
                          )
                        })}
                      {after &&
                        changes.map((c) =>
                          marks.get(c.id)?.blocks.length && !swapped(regions.get(c.id)) && !outer.has(c.id)
                            ? seated
                                .get(c.id)
                                ?.filter((r) => r.page === n)
                                .map((r, m) => <path key={`r${c.id}${m}`} className="rest" data-change={c.id} d={outline(r, size)} style={{ '--tint': tintOf(c) } as any} />)
                            : null
                        )}
                      {changes.map((c) =>
                        framed(c.id)
                          .filter((r) => r.page === n && (!clean || hover === c.id || open?.change === c.id))
                          .map((r, m) => (
                            <path
                              key={`${c.id}${m}`}
                              data-change={c.id}
                              d={outline(r, size)}
                              style={{ '--tint': tintOf(c), ...lineOf(c) } as any}
                              className={`${hover === c.id ? 'hover' : ''} ${open?.change === c.id ? 'open' : ''}`}
                            />
                          ))
                      )}
                    </svg>
                    <Stickies
                      notes={noted.filter(({ a, regions: [r] }) => a.kind === 'note' && r?.page === n).map(({ a, regions }) => ({ a, at: regionsToRects(regions)[0] }))}
                      draft={draft?.side === side && draft.kind === 'note' ? (told ? { ...draft, rects: regionsToRects(drafted) } : draft) : null}
                      file={file}
                      page={n}
                      size={size}
                      bent={told?.bent?.[i]}
                      scale={scale}
                      covered={Math.max(0, left(n) + size[0] * scale - box.w + rail) + 4}
                      taken={taken(n)}
                      names={names}
                      numbers={numbers}
                      faces={faces}
                      tone={(a) => (leftOut(a) ? 'out' : a.id === selected && !grouping ? 'on' : a.submitted ? 'soft' : '')}
                      onOpen={(a) => {
                        saving.current = drafting.commit()
                        void openNote(a)
                      }}
                      onMove={(a, at) => {
                        const to = canAnnotate && !grouping && !a.submitted && v.annotations.includes(a) ? locate(at) : null
                        return to && drafting.commit().then(() => moveNote(a, side, file, to))
                      }}
                    />
                    {!clean &&
                      margins(changes, seats, file, n, faces, scale).map(({ c, y, left, badge, people, at }) => {
                        const from = (d: number) => ({ [left ? 'right' : 'left']: `calc(${(left ? 1 - file.edges[n - 1].left : file.edges[n - 1].right) * 100}% + ${8 + at + d}px)`, top: `${y * 100}%` })
                        return (
                          <Fragment key={c.id}>
                            {people > 0 && <span className="author" style={{ ...from(0), '--face': `${faceSize(scale)}px` } as any}><Who ids={authorsOf(c)} /></span>}
                            {badge && (
                              <button
                                className={`badge ${c.by ? 'keyed' : ''} ${hover === c.id ? 'hover' : ''} ${open?.change === c.id ? 'open' : ''}`}
                                aria-label={c.by ? series(c.by.map((id) => nameOf(doc, id))) : tr(many(c.candidates.length, 'option'), `${c.candidates.length} 个方案`, `${c.candidates.length} 個方案`)}
                                style={{ '--tint': tintOf(c), ...from(people), transformOrigin: left ? '100% 0' : undefined, scale: String(shrunk(scale)) } as any}
                                onPointerDown={(e) => e.stopPropagation()}
                                onPointerUp={(e) => e.stopPropagation()}
                                onPointerMove={(e) => (e.stopPropagation(), get().hover !== c.id && set({ hover: c.id }))}
                                onPointerLeave={() => set({ hover: null })}
                                onClick={() => revealChange(c.id, side)}
                              >
                                {c.by ? c.by.map((id) => <LineKey key={id} id={id} />) : c.candidates.length}
                              </button>
                            )}
                          </Fragment>
                        )
                      })}
                  </>
                )}
              </div>
            )
          })}
          {peeked && peekAt?.length ? (() => {
            const e = extent(peekAt)
            return <Peek key={peeked.id} doc={doc} v={v} c={peeked} scale={scale} left={e.left} top={e.top} room={box.w - 44 - rail} margin={rail} shown={(after || split) && !cramped(setOf(marks.get(peeked.id)))} />
          })() : null}
          {opened && openedAt
            ? popover(opened.id, openedAt, Math.min(pictured(opened) ? 680 : opened.candidates.length + opened.rolling > 1 && !split ? 760 : 460, box.w - 24 - rail), (h) => (
                <ChangePanel fresh={fresh || !!marks.get(opened.id)?.crop} doc={doc} version={v} change={opened} wide={!split && box.w > 700} maxHeight={h} />
              ))
            : null}
          {draft?.side === side && draft.rects.length ? popover(draft.id ?? `${draft.quote} ${draft.rects[0].page} ${draft.rects[0].y}`, drafted, 340, () => <Composer draft={draft} file={file} />, 200) : null}
        </div>
      )}
    </div>
  )
}

/** 从所指的地方长出来的浮层；内容换成另一处时，整块移过去并改变大小。 */
function Popover({ id, size, at, width, from, above, top, bottom, children }: { id: string; size: string; at: number; width: number; from: number; above: boolean; top: number; bottom: number; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null)
  const box = useCallback((e: HTMLDivElement | null) => ((el.current = e), leaving(e)), [])
  // 写批注的放在上面还是下面，打开时定下，滚动和打字时不再翻来翻去；方案的跟着所在的地方
  const [first] = useState(above)
  const up = size ? above : first
  const panel = () => el.current!.lastElementChild as HTMLElement
  const last = useRef(id)
  const play = (was: DOMRect) => {
    const p = panel()
    const other = last.current !== id
    last.current = id
    unsettle(el.current!)
    p.getAnimations().forEach((a) => a.cancel())
    const now = p.getBoundingClientRect()
    settle(el.current!, { translate: `${was.left - now.left}px ${up ? was.bottom - now.bottom : was.top - now.top}px` })
    // 里面按最后的宽度排好，只有外框在变
    p.style.setProperty('--final', `${now.width}px`)
    p.dataset.sizing = ''
    const box = p.animate([{ width: `${was.width}px`, height: `${was.height}px` }, { width: `${now.width}px`, height: `${now.height}px` }], { duration: SLOW, easing: getComputedStyle(p).getPropertyValue('--spring') })
    box.onfinish = box.oncancel = () => void delete p.dataset.sizing
    if (other) p.querySelector('.options')?.animate([{ opacity: 0 }, { opacity: 1 }], 220)
  }
  return (
    <div ref={box} className={`popover ${up ? 'above' : ''}`} style={{ left: at, top: up ? top : bottom, width, '--from': `${from}px` } as any}>
      <Before on={`${id} ${size}`} measure={() => panel().getBoundingClientRect()} play={play} />
      {children}
    </div>
  )
}

interface HighlightProps {
  regions: Region[]
  page: number
  size: [number, number]
  soft: boolean
  on?: boolean
  out?: boolean
  area: boolean
  pen?: Pen
  ink?: Ink
}

function Highlight({ regions, page, size: [w, h], soft, on, out, area, pen = 'highlight', ink = 'yellow' }: HighlightProps) {
  const lines = regions.filter((r) => r.page === page).flatMap((r) => r.lines)
  if (!lines.length) return null
  return (
    <g data-ink={ink} className={out ? 'out' : on ? 'on' : ''}>
      {lines.map((l, i) => {
        if (area || pen === 'highlight')
          return <rect key={i} className={`${soft ? 'soft' : ''} ${area ? 'area' : ''}`} x={l.x0 * w} y={l.y0 * h} width={(l.x1 - l.x0) * w} height={(l.y1 - l.y0) * h} rx={area ? 3 : 1.5} />
        const y = (pen === 'strike' ? l.y0 + (l.y1 - l.y0) * 0.58 : l.y1) * h
        return <line key={i} className={`${pen} ${soft ? 'soft' : ''}`} x1={l.x0 * w} x2={l.x1 * w} y1={y} y2={y} />
      })}
    </g>
  )
}

interface NumbersProps {
  notes: { a: Annotation; regions: Region[] }[]
  numbers: Map<string, number>
  names: Map<string, string[]>
  faded: (a: Annotation) => boolean
  faces: Map<string, Face>
  index: TextIndex | null
  page: number
  size: [number, number]
  scale: number
  /** 页边已有的作者和方案数，序号与组名让到它们外侧。 */
  badges: ReturnType<typeof margins>
}

/** 正文左侧的一列序号，与标注的第一行对齐，同一行的并排，前面是写的人；所在的组列在右侧页边，圆点是标注的颜色。 */
function Numbers({ notes, numbers, names, faded, faces, index, page, size: [w, h], scale, badges }: NumbersProps) {
  const font = lettering(scale)
  const here = notes
    .filter(({ a, regions }) => a.kind !== 'note' && numbers.has(a.id) && regions[0]?.page === page)
    .map(({ a, regions: [{ lines: [l] }] }) => ({
      a,
      n: numbers.get(a.id)!,
      y: a.kind === 'area' ? l.y0 * h + font * 0.6 : ((l.y0 + l.y1) / 2) * h,
      tone: `${a.submitted ? 'soft' : ''} ${faded(a) ? 'out' : ''}`,
      names: names.get(a.id) ?? []
    }))
    .sort((a, b) => a.n - b.n)
  if (!here.length) return null
  const [left, right] = index?.sides(page) ?? [0.12, 0.88]
  // 有头像时占得宽，只让开同一行的；没有时整列对齐
  const taken = (side: boolean, y: number) => Math.max(0, ...badges.filter((b) => b.left === side && (!faces.size || Math.abs(b.y * h - y) < font * 1.6)).map((b) => (12 + b.at + b.wide) / scale))
  const edge = (y: number) => left * w - Math.max(taken(true, y), Math.min(font * 2.6, left * w * 0.4))
  const start = (y: number) => right * w + Math.max(taken(false, y), Math.min(font * 1.6, (1 - right) * w * 0.25))
  const rows: (typeof here)[] = []
  for (const o of here) {
    const row = rows.find((r) => Math.abs(r[0].y - o.y) < font * 0.85)
    if (row) row.push(o)
    else rows.push([o])
  }
  // 一行一个组名，同一行上同组的合在一起；挤不下时依次往下排
  const tags: { y: number; name: string; notes: typeof here }[] = []
  for (const row of [...rows].sort((a, b) => a[0].y - b[0].y))
    for (const name of new Set(row.flatMap((o) => o.names)))
      tags.push({ y: Math.max(row[0].y, (tags.at(-1)?.y ?? -h) + font * 1.3), name, notes: row.filter((o) => o.names.includes(name)) })
  const dot = font * 0.27
  // 有头像的一行，从右往左排
  const digits = (n: number) => String(n).length * font * 0.64
  const spots = rows.map((row) => {
    let x = edge(row[0].y)
    return row.toReversed().map((o) => {
      const right = x
      const face = faces.has(o.a.author ?? '') ? right - digits(o.n) - font * 0.45 : null
      x = (face === null ? right - digits(o.n) : face - font * 1.5) - font * 0.5
      return { o, right, face }
    }).toReversed()
  })
  return <>
    <svg className="numbers" viewBox={`0 0 ${w} ${h}`} style={{ fontSize: font }}>
      {spots.map((row) => (
        <text key={row[0].o.n} x={edge(row[0].o.y)} y={row[0].o.y + font * 0.35} textAnchor="end">
          {row.map(({ o, right }, i) => (
            <tspan key={o.n} className={o.tone} {...(row.some((s) => s.face !== null) ? { x: right } : { dx: i ? font * 0.5 : 0 })}>{o.n}</tspan>
          ))}
        </text>
      ))}
      {tags.map(({ y, name, notes }) => {
        const from = start(y)
        const x = from + dot * 2 + (notes.length - 1) * dot * 2.6 + font * 0.45
        const text = clip(name, (w - font * 0.6 - x) / (font * 0.92))
        if (!text) return null
        return (
          <g key={`${notes[0].n} ${name}`}>
            {notes.map((o, i) => (
              <circle key={o.n} data-ink={o.a.ink ?? 'yellow'} className={o.tone} cx={from + dot + i * dot * 2.6} cy={y} r={dot} />
            ))}
            <text className={`name ${notes.every((o) => faded(o.a)) ? 'out' : notes.every((o) => o.a.submitted) ? 'soft' : ''}`} x={x} y={y + font * 0.33}>{text}</text>
          </g>
        )
      })}
    </svg>
    {spots.flat().map(({ o, face }) => face !== null && (
      <span key={o.n} className={`author ${o.tone}`} style={{ right: `${(1 - face / w) * 100}%`, top: `${(o.y / h) * 100}%`, '--face': `${faceSize(scale)}px` } as any}><Who ids={[o.a.author]} /></span>
    ))}
  </>
}

const ruler = document.createElement('canvas').getContext('2d')!

/** 按宽度（以字号计）截短；剩不下几个字的不显示。 */
function clip(text: string, room: number): string {
  ruler.font = `500 100px ${getComputedStyle(document.body).fontFamily}`
  const wide = (s: string) => ruler.measureText(s).width / 100
  if (wide(text) <= room) return text
  const kept = [...text]
  while (kept.length && wide(`${kept.join('').trimEnd()}…`) > room) kept.pop()
  return wide(kept.join('')) > 1.7 ? `${kept.join('').trimEnd()}…` : ''
}
