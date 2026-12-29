import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SourceContext } from '../src/shared/context'
import type { Change } from '../src/shared/types'

const shell: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : shell), apply: () => shell })
const page: any = { api: {} }
Object.assign(globalThis, { Worker: class {}, document: shell, window: new Proxy(page, { get: (t, k) => t[k] ?? shell }) })
const { locateChange } = await import('../src/renderer/locate')
const { marked } = await import('../src/renderer/marks')
const { contextual } = await import('../src/renderer/context')
const { defines } = await import('../src/shared/looks')
const { pdfjsLib } = await import('../src/renderer/pdfjs')

const tex = String.raw
const fig = tex`\begin{figure}\includegraphics[width=2cm]{plot.pdf}\end{figure}`
const tbl = tex`\begin{longtable}{lr}\caption{Daily totals over time}\\ Name & Count \\ West & 3 \\ \end{longtable}`
const change = (original: string, next: string) => ({ file: 'main.tex', offset: 0, id: 'c', original, candidates: [next], chosen: 0, annotationIds: [], seen: false, rolling: 0 }) as Change

test('重开的改动仍按上级源码认出导言区，保留原记录', async () => {
  const old = tex`\documentclass[old]{sample}\begin{document}Body.`
  const c = { ...change('old', 'new'), offset: old.indexOf('old') }
  const doc: any = { id: 'd', main: c.file, current: 'b', versions: [{ id: 'a', sources: { [c.file]: 'old' } }, { id: 'b', parentId: 'a', sources: { [c.file]: 'new' }, changes: [c] }] }
  page.api.readSource = async (_: string, v: string) => v === 'a' ? old : ''
  const view = await contextual(doc)
  assert.ok(defines(view.versions[1].changes[0]))
  assert.equal(JSON.stringify(view), JSON.stringify(doc))
  assert.ok(!defines(c))
})

test('图后添表，两页各找各的，表体上面的题注也在内', async () => {
  Object.assign(globalThis, { document: { createElement: () => ({}) } })
  const c = change(fig, fig + '\n' + tbl)
  new SourceContext(c.file, { [c.file]: fig }).attach(c)
  const v: any = { id: 'b', parentId: 'a', changes: [c], request: [] }
  const at = (page: number, y: number) => ({ page, lines: [{ x0: 0.1, x1: 0.7, y0: y, y1: y + 0.05 }] })
  const index = {
    pages: [{ items: [], level: [] }, { items: [], level: [] }], wordsOn: (p: number) => p === 2 ? ['name', 'count', 'west', '3'] : [],
    inside: () => [0, 1, 2, 3], words: ['name', 'count', 'west', '3'], textIn: () => '',
    findTex: (s: string) => s.includes('Daily totals') ? [at(2, 0.1)] : null
  }
  const pdf = {
    getViewport: () => ({ width: 300, height: 300, transform: [1, 0, 0, -1, 0, 300] }),
    view: [0, 0, 300, 300],
    getOperatorList: () => ({ fnArray: [pdfjsLib.OPS.transform, pdfjsLib.OPS.paintImageXObject], argsArray: [[150, 0, 0, 60, 30, 210], []] }),
    render: ({ canvas }: any) => {
      const data = new Uint8Array(300 * 300 * 4).fill(255)
      for (const y of [60, 120]) data.fill(0, 4 * (300 * y + 30), 4 * (300 * y + 210))
      canvas.getContext = () => ({ getImageData: () => ({ data }) })
      return { promise: Promise.resolve() }
    }
  }
  page.api.sourceRects = async () => [{ page: 1, x: 0.1, y: 0.1, w: 0.5, h: 0.2 }]
  const file: any = { index: Promise.resolve(index), sizes: [[300, 300], [300, 300]], doc: { getPage: async () => pdf, getMetadata: async () => ({ info: {} }) } }
  const rs = await locateChange({ versions: [v] } as any, v, c, file, 'new', false)
  assert.ok(rs.some((r) => r.page === 1 && r.lines[0].x1 === 0.6), '图')
  assert.ok(rs.some((r) => r.page === 2 && r.lines[0].y0 === 0.1), '题注')
  assert.ok(rs.some((r) => r.page === 2 && r.lines[0].y1 >= 0.4), '表体')
})

test('删除图的设置不会划掉整张图', async () => {
  const c = change('[width=2cm]', '')
  c.offset = fig.indexOf(c.original)
  new SourceContext(c.file, { [c.file]: fig }).attach(c)
  const m = await marked(c, {} as any, [{ page: 1, lines: [{ x0: 0.1, x1: 0.4, y0: 0.1, y1: 0.4 }] }])
  assert.ok(m.crop && !m.cuts.length)
})

test('整表都是公式时，在同一页用题注和表注框住表体', async () => {
  const s = tex`\ctable[caption={Daily costs of $g(x)$ over time}]{lr}{\tnote[]{Notes on all the daily totals}}{\FL $x$ & $y$ \LL}`
  const c = change(s, s.replace('$y$', '$z$'))
  const v: any = { id: 'b', parentId: 'a', changes: [c], request: [] }
  const at = (y: number) => [{ page: 1, lines: [{ x0: 0.2, x1: 0.8, y0: y, y1: y + 0.05 }] }]
  const index = {
    guess: () => undefined, findTex: (s: string) => s.startsWith('\\caption') ? at(0.1) : s.startsWith('\\tnote') ? at(0.6) : null
  }
  page.api.sourceRects = async () => []
  const file: any = { index: Promise.resolve(index), sizes: [[300, 300]] }
  const rs = await locateChange({ versions: [v] } as any, v, c, file, 'new', false)
  assert.deepEqual(rs.flatMap((r) => r.lines.map((l) => l.y0)), [0.1, 0.6])
})

test('TikZ 的外框由整幅图给出，不能像表格一样再往外找横线', async () => {
  Object.assign(globalThis, { document: { createElement: () => ({}) } })
  const s = tex`\begin{tikzpicture}\draw[red] (0,0) -- (1,1);\end{tikzpicture}`
  const c = { ...change('red', 'blue'), offset: s.indexOf('red') }
  new SourceContext(c.file, { [c.file]: s }).attach(c)
  const v: any = { id: 'b', parentId: 'a', changes: [c], request: [] }
  const index = { guess: () => undefined, findTex: () => null, within: () => null, inside: () => [], held: () => [], words: [], pages: [{ items: [], level: [] }] }
  const pdf = {
    getViewport: () => ({ width: 300, height: 300 }),
    render: ({ canvas }: any) => {
      const data = new Uint8Array(300 * 300 * 4).fill(255)
      data.fill(0, 4 * (300 * 48 + 30), 4 * (300 * 48 + 240))
      canvas.getContext = () => ({ getImageData: () => ({ data }) })
      return { promise: Promise.resolve() }
    }
  }
  const file: any = { index: Promise.resolve(index), edges: [], sizes: [[100, 100]], doc: { getPage: () => pdf } }
  page.api.sourceRects = async () => [{ page: 1, x: 0.1, y: 0.2, w: 0.7, h: 0.4 }]
  const [r] = await locateChange({ versions: [v] } as any, v, c, file, 'new', false, true, true)
  assert.equal(r.lines[0].y0, 0.2)
})

test('两张图里只删了一句图注，只划一次', async () => {
  const two = (note: string) => ['one', 'two'].map((f) => tex`\begin{figure}\includegraphics{${f}}\caption{Totals of set ${f}.${f === 'one' ? note : ''}}\end{figure}`).join('\n')
  const c = change(two(' The dashed line marks the mean of all years.'), two(''))
  const v: any = { id: 'b', parentId: 'a', changes: [c], request: [] }
  const at = [{ page: 1, lines: [{ x0: 0.2, x1: 0.8, y0: 0.3, y1: 0.32 }] }]
  const index = { guess: () => 1, findTex: (s: string) => s.includes('dashed') ? structuredClone(at) : null, pages: [{ items: [], level: [] }] }
  const file: any = { index: Promise.resolve(index), sizes: [[300, 300]] }
  assert.deepEqual(await locateChange({ versions: [{ id: 'a', pdf: 'a.pdf', request: [] }, v] } as any, v, c, file, 'old', false), at)
})

test('退出时反查源码超时，框选的截图已经画好，仍随批注保存', async (t) => {
  Object.assign(globalThis, { addEventListener() {}, matchMedia: shell, document: shell })
  const { saveDraft } = await import('../src/renderer/components/Composer')
  const { set, drafting } = await import('../src/renderer/state')
  const v = { id: 'a', changes: [] }
  set({ doc: { id: 'd', current: 'a', versions: [v] } as any })
  const rects = [{ page: 1, x: 0.1, y: 0.2, w: 0.4, h: 0.3 }]
  const image = new Uint8Array([1, 2, 3])
  const pdf = { getViewport() {}, render: () => ({ promise: Promise.resolve() }) }
  const file = { sha: 'pdf', sizes: [[600, 800]], doc: { getPage: async () => pdf }, index: new Promise(() => {}) }
  Object.assign(globalThis, { document: { createElement: () => ({ toBlob: (f: BlobCallback) => f(new Blob([image])) }) } })
  let saved: any
  page.api.addAnnotation = async (_: string, __: string, a: any) => (saved = a, 'note')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const saving = saveDraft({ side: 'new', kind: 'area', comment: 'Move', rects, quote: '', groups: [] } as any, file as any)
  drafting.hurry()
  await new Promise((done) => setImmediate(done))
  t.mock.timers.tick(5000)
  assert.equal(await saving, 'note')
  assert.deepEqual(saved.rects, rects)
  assert.deepEqual(saved.imageData, image)
})
