import assert from 'node:assert/strict'
import { test } from 'node:test'

// 只用到找字的部分；同一个文件里的 PDF 查看器载入时要问浏览器，给它一个什么都答应的空壳
const shell: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : shell), apply: () => shell })
/** 应用给界面的接口，用到哪个给哪个。 */
const shellWindow: any = { api: {} }
Object.assign(globalThis, { Worker: class {}, document: shell, window: new Proxy(shellWindow, { get: (t, k) => t[k] ?? shell }) })
const { TextIndex, regionsToRects } = await import('../src/renderer/pdf')
const { locateChange } = await import('../src/renderer/locate')
const { marked } = await import('../src/renderer/marks')

const item = (str: string, transform: number[], width = 60) => ({ str, transform, width, height: 10, fontName: 'body', hasEOL: true })
const build = (transform: number[], items: ReturnType<typeof item>[], rotation = 0) => {
  const page = { view: [20, 30, 620, 830], rotate: rotation, getViewport: () => ({ transform, rotation }), getTextContent: async () => ({ items }) }
  return TextIndex.build({ getPage: async () => page } as any, [rotation % 180 ? [800, 600] : [600, 800]])
}
const points = (r: { x: number; y: number; w: number; h: number }, w = 600, h = 800) => [r.x * w, r.y * h, r.w * w, r.h * h].map((n) => Math.round(n * 10) / 10)

test('横页按裁切后的视口找字，页面和文字的转角相消', async () => {
  for (const [rotation, viewport, text] of [
    [90, [0, 1, 1, 0, -30, -20], [0, 10, -10, 0, 120, 130]],
    [180, [-1, 0, 0, 1, 620, -30], [-10, 0, 0, -10, 520, 130]],
    [270, [0, -1, -1, 0, 830, 620], [0, -10, 10, 0, 520, 730]]
  ] as const) {
    const it = await build([...viewport], [item('A short note', [...text])], rotation)
    const [r] = regionsToRects(it.findTex('A short note') ?? [])
    assert.ok(r, String(rotation))
    assert.deepEqual(points(r, ...(rotation === 180 ? [600, 800] : [800, 600])), [100, 92.4, 60, 10])
    assert.equal(it.textIn(r), 'A short note')
  }
})

const portrait = [1, 0, 0, -1, -20, 830]
test('侧排表格里的每个词沿基线取框、摘录和比对', async () => {
  const it = await build(portrait, [
    item('east west', [0, 10, -10, 0, 220, 230], 90),
    item('north', [0, -10, 10, 0, 320, 530]),
    item('south', [-10, 0, 0, -10, 420, 430])
  ])
  assert.deepEqual(it.words, ['east', 'west', 'north', 'south'])
  const box = (i: number) => it.strip(it.edge(i), it.edge(i, true))[0]
  const rect = (i: number) => regionsToRects([box(i)])[0]
  assert.deepEqual(points(rect(0)), [192.4, 560, 10, 40])
  assert.deepEqual(points(rect(1)), [192.4, 510, 10, 40])
  assert.deepEqual(points(rect(2)), [297.6, 300, 10, 60])
  assert.deepEqual(points(rect(3)), [340, 397.6, 60, 10])
  assert.equal(it.textIn(rect(1)), 'west')
  assert.deepEqual(it.inside(box(1)), [1])
  assert.equal(it.read(it.find(['west'])![0]), 'west')
  const c = { original: 'west', chosen: 0, candidates: ['left'], file: 'x.tex' }
  assert.equal((await marked(c as any, { index: Promise.resolve(it) } as any, [box(1)])).crop, true)
})

test('同一份文档中按命中的那页换算源码位置，横页上的数字不会落到空白处', async () => {
  const pages = [
    { rotate: 0, view: [0, 0, 600, 800], getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800] }), getTextContent: async () => ({ items: [] }) },
    { rotate: 90, view: [20, 30, 620, 830], getViewport: () => ({ transform: [0, 1, 1, 0, -30, -20] }), getTextContent: async () => ({ items: [item('42', [0, 10, -10, 0, 120, 130], 10)] }) }
  ]
  const doc = { getPage: async (n: number) => pages[n - 1] }
  const file = { doc, sizes: [[600, 800], [800, 600]] as [number, number][], index: TextIndex.build(doc as any, [[600, 800], [800, 600]]) }
  shellWindow.api = {
    sourceRects: async (_d: string, _v: string, _f: string, _a: number, _b: number, [w, h]: number[]) => [{ page: 2, x: 112.4 / w, y: 690 / h, w: 10 / w, h: 10 / h }],
    readSource: async () => '42'
  }
  const c = { id: 'c', file: 'x.tex', original: '42', offset: 0, candidates: ['43'], chosen: 0, annotationIds: [] }
  const v = { id: 'v', request: [], changes: [c] }
  const rs = await locateChange({ id: 'd' } as any, v as any, c as any, file as any, 'new', false)
  assert.equal(rs[0]?.page, 2)
  assert.deepEqual(points(regionsToRects(rs)[0], 800, 600), [100, 92.4, 10, 10])
})

test('只转动浮动体，页眉照旧，图中纵轴不混进正文', async () => {
  const { OPS } = (await import('../src/renderer/pdfjs')).pdfjsLib
  const page = {
    view: [0, 0, 600, 800],
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 }),
    getOperatorList: async () => ({
      fnArray: [OPS.save, OPS.transform, OPS.transform, OPS.transform, OPS.restore, OPS.paintFormXObjectBegin, OPS.paintFormXObjectEnd],
      argsArray: [[], [1, 0, 0, 1, 200, 100], [0, 1, -1, 0, 0, 0], [1, 0, 0, 1, -200, -100], [], [null, [300, 300, 500, 550]], []]
    }),
    getTextContent: async () => ({ items: [
      item('Header', [10, 0, 0, 10, 100, 750]),
      item('Axis', [0, 10, -10, 0, 310, 340]),
      item('Value', [0, 10, -10, 0, 200, 200])
    ] })
  }
  const it = await TextIndex.build({ getPage: async () => page } as any, [[600, 800]])
  assert.deepEqual(it.words, ['header', 'value'])
  const { projected, sourcePoint } = await import('../src/renderer/turned')
  const head = { page: 1, x: 100 / 600, y: 42 / 800, w: 60 / 600, h: 10 / 800 }
  const cell = { page: 1, x: 300 / 600, y: 692 / 800, w: 60 / 600, h: 10 / 800 }
  const [a, b] = [head, cell].map((r) => projected(it.pages[0], [600, 800], [600, 800], r))
  assert.deepEqual(points(a), points(head))
  assert.deepEqual(points(b), [192, 540, 10, 60])
  assert.equal(it.textIn(b), 'Value')
  assert.deepEqual(sourcePoint(it.pages, b)?.map(Math.round), [330, 697])
  assert.deepEqual(sourcePoint(it.pages, { ...b, y: b.y - b.h, h: 2 * b.h })?.map(Math.round), [330, 697])
})

test('侧排表格的外框包括两条竖着的表线', async () => {
  const { findTable } = await import('../src/renderer/tables')
  const it = await build(portrait, [
    item('one two', [0, 10, -10, 0, 220, 230]),
    item('three four', [0, 10, -10, 0, 236, 230])
  ])
  const canvas = { width: 0, height: 0, getContext: () => ({ getImageData: () => ({ data }) }) }
  const data = new Uint8Array(1800 * 2400 * 4).fill(255)
  for (let y = 530 * 3; y < 610 * 3; y++) for (const x of [188, 224]) data.fill(0, (1800 * y + x * 3) * 4, (1800 * y + x * 3 + 1) * 4)
  const page = { getViewport: () => ({ width: 1800, height: 2400 }), render: () => ({ promise: Promise.resolve() }) }
  const file = { doc: { getPage: async () => page }, index: Promise.resolve(it) }
  const was = globalThis.document
  try {
    Object.assign(globalThis, { document: { createElement: () => canvas } })
    const table = await findTable(file as any, { words: it.words, once: it.words })
    const [r] = regionsToRects(table?.regions ?? [])
    assert.ok(r && r.x * 600 <= 188 && (r.x + r.w) * 600 >= 224, JSON.stringify(r))
  } finally {
    Object.assign(globalThis, { document: was })
  }
})

test('侧排的长行能选中，便签按相同方向摘录附近几行', async () => {
  const { stickAt, followed } = await import('../src/renderer/sticky')
  const it = await build(portrait, [
    item('A first line', [0, 10, -10, 0, 220, 230], 180),
    item('A second line', [0, 10, -10, 0, 236, 230], 180),
    item('A third line', [0, 10, -10, 0, 252, 230], 180)
  ])
  const note = await stickAt({ sizes: [[600, 800]], index: Promise.resolve(it) } as any, { page: 1, x: 215 / 600, y: 505 / 800 })
  assert.equal(note.quote, 'A first line\nA second line\nA third line')
  assert.equal(it.textIn(note.rects[1]), 'A second line')
  const next = await build(portrait, [item('Heading', [10, 0, 0, 10, 100, 780]), item('A second line', [0, 10, -10, 0, 266, 230], 180)])
  const [icon, line] = followed(next, note)
  assert.ok(line)
  assert.equal(next.textIn(line), 'A second line')
  assert.equal(Math.round((icon.x - note.rects[0].x) * 600), 30)
  const { vertical } = await import('../src/renderer/turned')
  assert.ok(vertical(it.pages[0].items, note.rects[1]))
  assert.ok(!vertical(it.pages[0].items, { ...note.rects[1], x: 0 }))
  assert.ok(!vertical(it.pages[0].items, { ...note.rects[1], w: 1, h: 1 }))
})

const locate = async (page: any, original: string, rects: any[]) => {
  const doc = { getPage: async () => page }
  const sizes: [number, number][] = [[600, 800]]
  const file = { doc, sizes, index: TextIndex.build(doc as any, sizes) }
  shellWindow.api = { sourceRects: async () => rects, readSource: async () => original }
  const c = { id: 'c', file: 'x.tex', original, offset: 0, candidates: [original], chosen: 0, annotationIds: [] }
  const v = { id: 'v', request: [], changes: [c] }
  return regionsToRects(await locateChange({ id: 'd' } as any, v as any, c as any, file as any, 'new', false))
}

test('转过的图片没有题注，仍按绘图指令里的转轴取整张图', async () => {
  const { OPS } = (await import('../src/renderer/pdfjs')).pdfjsLib
  const page = {
    view: [0, 0, 600, 800],
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 }),
    getTextContent: async () => ({ items: [] }),
    getOperatorList: async () => ({
      fnArray: [OPS.transform, OPS.transform, OPS.transform, OPS.paintImageXObject],
      argsArray: [[1, 0, 0, 1, 200, 100], [0, 1, -1, 0, 0, 0], [240, 0, 0, 80, 0, 0], []]
    })
  }
  for (const code of ['\\rotatebox{90}{\\includegraphics{chart}}', '\\begin{sidewaysfigure}\\includegraphics{chart}\\end{sidewaysfigure}', '\\begin{landscape}\\includegraphics{chart}\\end{landscape}']) {
    const [r] = await locate(page, code, [{ page: 1, x: 200 / 600, y: 620 / 800, w: 240 / 600, h: 80 / 800 }])
    assert.ok(r)
    assert.deepEqual(points(r), [120, 460, 80, 240])
  }
})

test('转角不是印出来的字，单独转的标签不框进同一行的正文', async () => {
  const page = {
    view: [0, 0, 600, 800],
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800] }),
    getTextContent: async () => ({ items: [item('Frame', [0, 10, -10, 0, 200, 100]), item('Unchanged text', [10, 0, 0, 10, 230, 100])] })
  }
  const rs = await locate(page, '\\rotatebox{90}{Frame}', [{ page: 1, x: 180 / 600, y: 640 / 800, w: 200 / 600, h: 65 / 800 }])
  assert.deepEqual(rs.map((r) => points(r)), [[192.4, 640, 10, 60]])
  const small = { ...page, getTextContent: async () => ({ items: [item('X', [0, 10, -10, 0, 200, 100], 8), item('Unchanged text', [10, 0, 0, 10, 230, 100])] }) }
  const label = await locate(small, '\\rotatebox[origin=c]{90}{X}', [{ page: 1, x: 180 / 600, y: 690 / 800, w: 200 / 600, h: 15 / 800 }])
  assert.deepEqual(label.map((r) => points(r)), [[192.4, 692, 10, 8]])
})
