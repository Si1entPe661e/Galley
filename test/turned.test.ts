import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { compile, pdfToSource } from '../src/main/tex'

// 只用到找字的部分；同一个文件里的 PDF 查看器载入时要问浏览器，给它一个什么都答应的空壳
const shell: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : shell), apply: () => shell })
/** 应用给界面的接口，用到哪个给哪个。 */
const shellWindow: any = { api: {} }
Object.assign(globalThis, { Worker: class {}, scheduler: { postTask: async (f: () => void) => f() }, document: shell, window: new Proxy(shellWindow, { get: (t, k) => t[k] ?? shell }) })
const { TextIndex, pageOf, regionsToRects } = await import('../src/renderer/pdf')
const { projected, sourcePoint } = await import('../src/renderer/turned')
const { OPS } = (await import('../src/renderer/pdfjs')).pdfjsLib
const { locateChange } = await import('../src/renderer/locate')
const { marked } = await import('../src/renderer/marks')
const { stickAt, followed } = await import('../src/renderer/sticky')
const { passagesFor } = await import('../src/renderer/translation')

const item = (str: string, transform: number[], width = 60) => ({ str, transform, width, height: 10, fontName: 'body', hasEOL: true })
const build = (transform: number[], items: ReturnType<typeof item>[], rotation = 0) => {
  const page = { view: [20, 30, 620, 830], rotate: rotation, getViewport: () => ({ transform, rotation }), getTextContent: async () => ({ items }) }
  return TextIndex.build({ getPage: async () => page } as any, [rotation % 180 ? [800, 600] : [600, 800]])
}
/** 一页上的绘图指令。 */
const drawn = (...ops: [keyof typeof OPS, ...any][]) => async () => ({ fnArray: ops.map(([k]) => OPS[k]), argsArray: ops.map(([, ...args]) => args) })
/** 没有画图、也没有局部转过的一页。 */
const bare = drawn()
/** 用哪个程序排的。 */
const by = (Producer: string) => async () => ({ info: { Producer } })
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
    { rotate: 90, view: [20, 30, 620, 830], getViewport: () => ({ transform: [0, 1, 1, 0, -30, -20], width: 800, height: 600 }), getTextContent: async () => ({ items: [item('42', [0, 10, -10, 0, 120, 130], 10)] }), getOperatorList: bare }
  ]
  const doc = { getPage: async (n: number) => pages[n - 1], getMetadata: by('pdfTeX') }
  const file = { doc, sizes: [[600, 800], [800, 600]] as [number, number][], index: TextIndex.build(doc as any, [[600, 800], [800, 600]]) }
  shellWindow.api = {
    sourceRects: async (_d: string, _v: string, _f: string, _a: number, _b: number, [w, h]: number[]) => [{ page: 2, x: 92.4 / w, y: 690 / h, w: 10 / w, h: 10 / h }],
    readSource: async () => '42'
  }
  const c = { id: 'c', file: 'x.tex', original: '42', offset: 0, candidates: ['43'], chosen: 0, annotationIds: [] }
  const v = { id: 'v', request: [], changes: [c] }
  const rs = await locateChange({ id: 'd' } as any, v as any, c as any, file as any, 'new', false)
  assert.equal(rs[0]?.page, 2)
  assert.deepEqual(points(regionsToRects(rs)[0], 800, 600), [100, 92.4, 10, 10])
})

test('只转动浮动体，页眉照旧，图中的纵轴不当成转过的正文', async () => {
  const page = {
    view: [0, 0, 600, 800],
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 }),
    getOperatorList: drawn(
      ['save'], ['transform', 1, 0, 0, 1, 200, 100], ['transform', 0, 1, -1, 0, 0, 0], ['transform', 1, 0, 0, 1, -200, -100], ['beginText'], ['moveText', 300, 100], ['restore'],
      ['paintFormXObjectBegin', null, [300, 300, 500, 550]], ['beginText'], ['setTextMatrix', [0, 1, -1, 0, 310, 340]], ['paintFormXObjectEnd']
    ),
    getTextContent: async () => ({ items: [
      item('Header', [10, 0, 0, 10, 100, 750]),
      item('Axis', [0, 10, -10, 0, 310, 340]),
      item('Value', [0, 10, -10, 0, 200, 200])
    ] })
  }
  const doc = { getPage: async () => page, getMetadata: by('pdfTeX') } as any
  const it = await TextIndex.build(doc, [[600, 800]])
  const own = await pageOf({ doc, index: Promise.resolve(it) } as any, 1)
  const head = { page: 1, x: 100 / 600, y: 42 / 800, w: 60 / 600, h: 10 / 800 }
  const cell = { page: 1, x: 300 / 600, y: 692 / 800, w: 60 / 600, h: 10 / 800 }
  const [a, b] = [head, cell].map((r) => projected(own, [600, 800], [600, 800], r))
  assert.deepEqual(points(a), points(head))
  assert.deepEqual(points(b), [192, 540, 10, 60])
  assert.equal(it.textIn(b), 'Value')
  assert.equal(sourcePoint(own, a), undefined)
  assert.deepEqual(sourcePoint(own, b)?.map(Math.round), [330, 697])
  assert.deepEqual(sourcePoint(own, { ...b, y: b.y - b.h, h: 2 * b.h })?.map(Math.round), [330, 697])
})

test('侧排表格的外框包括两条竖着的表线；竖线之间多是横排的字就不是', async () => {
  const { findTable } = await import('../src/renderer/tables')
  const it = await build(portrait, [
    item('one two', [0, 10, -10, 0, 220, 230]),
    item('three four', [0, 10, -10, 0, 236, 230])
  ])
  const upright = await build(portrait, [item('one', [0, 10, -10, 0, 220, 230], 20), item('two three four', [10, 0, 0, 10, 212, 280], 30)])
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
    assert.equal(await findTable({ ...file, index: Promise.resolve(upright) } as any, { words: it.words, once: it.words }), null)
  } finally {
    Object.assign(globalThis, { document: was })
  }
})

test('侧排的长行能选中，便签按相同方向摘录附近几行', async () => {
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
  const slanted = await build(portrait, [item('DRAFT', [70, 70, -70, 70, 220, 330], 300)])
  assert.ok(!vertical(slanted.pages[0].items, { page: 1, x: 0.45, y: 0.5, w: 0.05, h: 0.0125 }))
})

test('竖着的一行长了许多，让地方会切开旁边那一行的，不拼到旧稿上；横排的照旧', async () => {
  const { severing } = await import('../src/renderer/figure')
  const old = { sizes: [[600, 800]], index: build(portrait, [item('A turned caption', [0, 10, -10, 0, 220, 230], 200), item('A longer line beside it', [0, 10, -10, 0, 250, 130], 400), item('An upright line', [10, 0, 0, 10, 320, 700], 200)]) }
  const box = (x: number, y: number, w: number, h: number) => ({ page: 1, lines: [{ x0: x / 600, x1: (x + w) / 600, y0: y / 800, y1: (y + h) / 800 }] })
  const grown = (from: ReturnType<typeof box>, to: ReturnType<typeof box>) => severing({ old, fresh: old, before: [from], after: [to], room: [[0, 0]], hemmed: [true] } as any)
  assert.equal(await grown(box(190, 398, 14, 204), box(190, 338, 14, 264)), true)
  assert.equal(await grown(box(190, 398, 14, 204), box(190, 388, 14, 214)), false)
  assert.equal(await grown(box(290, 110, 220, 30), box(290, 110, 220, 60)), false)
  // 只改了一行里的半句
  assert.equal(await grown(box(220, 460, 14, 150), box(220, 420, 14, 190)), true)
  // 最长的一行下面没有别的字
  assert.equal(await grown(box(220, 298, 14, 404), box(220, 98, 14, 604)), false)
})

const locate = async (page: any, original: string, rects: any[]) => {
  const doc = { getPage: async () => page, getMetadata: by('pdfTeX') }
  const sizes: [number, number][] = [[600, 800]]
  const file = { doc, sizes, index: TextIndex.build(doc as any, sizes) }
  shellWindow.api = { sourceRects: async () => rects, readSource: async () => original }
  const c = { id: 'c', file: 'x.tex', original, offset: 0, candidates: [original], chosen: 0, annotationIds: [] }
  const v = { id: 'v', request: [], changes: [c] }
  return regionsToRects(await locateChange({ id: 'd' } as any, v as any, c as any, file as any, 'new', false))
}

test('转过的图片没有题注，仍按绘图指令里的转轴取整张图', async () => {
  const page = {
    view: [0, 0, 600, 800],
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 }),
    getTextContent: async () => ({ items: [] }),
    getOperatorList: drawn(['transform', 1, 0, 0, 1, 200, 100], ['transform', 0, 1, -1, 0, 0, 0], ['transform', 240, 0, 0, 80, 0, 0], ['paintImageXObject'])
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
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 }),
    getOperatorList: bare,
    getTextContent: async () => ({ items: [item('Frame', [0, 10, -10, 0, 200, 100]), item('Unchanged text', [10, 0, 0, 10, 230, 100])] })
  }
  const rs = await locate(page, '\\rotatebox{90}{Frame}', [{ page: 1, x: 180 / 600, y: 640 / 800, w: 200 / 600, h: 65 / 800 }])
  assert.deepEqual(rs.map((r) => points(r)), [[192.4, 640, 10, 60]])
  const small = { ...page, getTextContent: async () => ({ items: [item('X', [0, 10, -10, 0, 200, 100], 8), item('Unchanged text', [10, 0, 0, 10, 230, 100])] }) }
  const label = await locate(small, '\\rotatebox[origin=c]{90}{X}', [{ page: 1, x: 180 / 600, y: 690 / 800, w: 200 / 600, h: 15 / 800 }])
  assert.deepEqual(label.map((r) => points(r)), [[192.4, 692, 10, 8]])
})

/** 横排的几行，从纸的上边往下 y 处起，一行 14pt。 */
const lines = (y: number, ...rows: string[]) => rows.map((r, i) => item(r, [10, 0, 0, 10, 100, 800 - y - 14 * i], 400))
/** 一篇横排的论文，各页是给的这些字。 */
async function paper(...pages: ReturnType<typeof item>[][]) {
  const all = pages.map((items) => ({ view: [0, 0, 600, 800], rotate: 0, getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 }), getTextContent: async () => ({ items }), getOperatorList: bare, commonObjs: { has: () => false } }))
  const doc = { getPage: async (n: number) => all[n - 1] } as any
  const sizes = pages.map((): [number, number] => [600, 800])
  const index = await TextIndex.build(doc, sizes)
  return { doc, sizes, index: Promise.resolve(index) } as any
}
const FIRST = ['We asked every town for its ledger and most of them sent one back to us within', 'a month of the letter being posted to the clerk who keeps the books in order,', 'so the counts below are taken from the ledgers and from nothing else, and the']
const REST = ['few towns that never wrote back are left out of every table and of every figure', 'that this paper prints, which we think is fair to the towns that did write to us.']
const STAMP = item('arXiv:2401.01234v2 [cs.DL] 3 Jan 2024', [0, 20, -20, 0, 36, 240], 340)

test('印在页边的竖排编号不当成标题，不移动正文的边，也不插进跨页的一段', async () => {
  const [page, next] = [[STAMP, ...lines(300, ...FIRST)], lines(80, ...REST)]
  for (const first of [page, [...page.slice(1), STAMP]]) {
    const [bare, file] = [await paper(page.slice(1), next), await paper(first, next)]
    const [a, b]: InstanceType<typeof TextIndex>[] = [await bare.index, await file.index]
    const said = async (f: any) => (await passagesFor(f)).map((p) => [p.kind, Math.round(p.size), p.sentences.map((s) => s.text).join(' ')])
    assert.deepEqual(await said(file), await said(bare))
    assert.deepEqual(b.sides(1), a.sides(1))
    const at = (x: any) => x.findTex([...FIRST, ...REST].join(' '))
    assert.deepEqual(at(b), at(a))
    // 贴在编号旁边的便签，说的是正文的那一行
    const spot = { page: 1, x: 50 / 600, y: 312 / 800 }
    assert.deepEqual(await stickAt(file, spot), await stickAt(bare, spot))
  }
  // 编号自己仍找得到
  const file = await paper(page, next)
  assert.deepEqual(points(regionsToRects((await file.index).find(['cs', 'dl', '3', 'jan', '2024']))[0]).slice(0, 3), [20.8, 220, 20])
})

test('横排的表格里有竖着的行名：跨页的一段和便签都照横排的来', async () => {
  const label = (s: string, y: number) => item(s, [0, 10, -10, 0, 120, 800 - y], 40)
  const cells = lines(500, 'Folded 27.9 11.8', 'Open 31.2 12.4', 'Rolled 22.0 10.1')
  const table = (labels: ReturnType<typeof item>[]) => paper([...lines(300, ...FIRST), ...cells, ...labels], lines(80, ...REST))
  const [bare, file] = [await table([]), await table([label('Readers', 540), label('Clerks', 620)])]
  const texts = async (f: any) => (await passagesFor(f)).map((p) => p.sentences.map((s) => s.text).join(' '))
  assert.deepEqual(await texts(file), await texts(bare))
  const index: InstanceType<typeof TextIndex> = await file.index
  const [first, rest] = index.findTex([...FIRST, ...REST].join(' '))!
  assert.deepEqual([first.lines.length, rest.lines.length], [3, 2])
  const { quote, rects } = await stickAt(file, { page: 1, x: 105 / 600, y: 520 / 800 })
  assert.match(quote, /Folded 27\.9 11\.8\nOpen/)
  assert.equal(points(rects[1])[2], 400)
  // 整张表的框里有它，半截伸进来的不算
  const box = (y0: number, y1: number) => index.inside({ page: 1, lines: [{ x0: 0.1, x1: 0.9, y0: y0 / 800, y1: y1 / 800 }] }).map((i) => index.words[i])
  assert.ok(box(480, 560).includes('readers'))
  assert.ok(!box(480, 530).includes('readers'))
})

test('斜着的水印不进它压着的那几行', async () => {
  const mark = item('DRAFT', [70, 70, -70, 70, 180, 380], 300)
  const [bare, file] = [await paper(lines(300, ...FIRST)), await paper([...lines(300, ...FIRST.slice(0, 2)), mark, ...lines(328, FIRST[2])])]
  const index: InstanceType<typeof TextIndex> = await file.index
  const rs = index.findTex(FIRST.join(' '))!
  assert.deepEqual(rs, (await bare.index).findTex(FIRST.join(' ')))
  assert.ok(!index.inside(rs[0]).some((i) => index.words[i] === 'draft'))
  assert.doesNotMatch(index.textIn(regionsToRects(rs)[1]), /[DRAFT]{2}/)
})

/** 只有一页的一份，和这一页上转过的地方。 */
const single = async (page: any, size: [number, number], producer: string) => {
  const doc = { getPage: async () => ({ rotate: 0, ...page }), getMetadata: by(producer) } as any
  const index = await TextIndex.build(doc, [size])
  return { index, own: await pageOf({ doc, index: Promise.resolve(index) } as any, 1) }
}
const round = (p?: number[]) => p?.map(Math.round)

test('横过来的一页，转角和 /Rotate 相消，位置仍要换回去；水印和页码不改它', async () => {
  // pdflscape：整页 /Rotate 90，正文绕 (100, 100) 转 90 度，看上去是正的
  const { index, own } = await single({
    rotate: 90,
    view: [0, 0, 600, 800],
    getViewport: () => ({ transform: [0, 1, 1, 0, 0, 0], width: 800, height: 600 }),
    getOperatorList: drawn(
      ['beginText'], ['moveText', 300, 40],
      ['save'], ['transform', 0.7, 0.7, -0.7, 0.7, 100, 100], ['beginText'], ['moveText', 0, 0], ['restore'],
      ['save'], ['transform', 1, 0, 0, 1, 100, 100], ['transform', 0, 1, -1, 0, 0, 0], ['transform', 1, 0, 0, 1, -100, -100], ['beginText'], ['moveText', 120, 60], ['restore']
    ),
    getTextContent: async () => ({ items: [item('7', [10, 0, 0, 10, 300, 40], 5), item('DRAFT', [70, 70, -70, 70, 100, 100], 300), item('Total 10', [0, 10, -10, 0, 140, 120], 60)] })
  }, [800, 600], 'pdfTeX')
  const cell = regionsToRects(index.find(['total', '10'])!)[0]
  assert.deepEqual(points(cell, 800, 600), [120, 132.4, 60, 10])
  // 纸上没有转过时，这一行从 (120, 60) 写起
  assert.deepEqual(round(sourcePoint(own, cell)), [150, 737])
  assert.deepEqual(points(projected(own, [800, 600], [800, 600], { page: 1, x: 120 / 800, y: 732.4 / 600, w: 60 / 800, h: 10 / 600 }), 800, 600), points(cell, 800, 600))
  // 页码没有跟着正文转
  assert.deepEqual(round(sourcePoint(own, regionsToRects(index.find(['7'])!)[0])), [303, 757])
})

test('一页上几处各转各的，转过的里面还有转的，都绕自己的中心换算', async () => {
  const label = (x: number, y: number): Parameters<typeof drawn> => [['save'], ['transform', 1, 0, 0, 1, x, y], ['transform', 0, 1, -1, 0, 0, 0], ['transform', 1, 0, 0, 1, -x, -y], ['beginText'], ['moveText', x, y], ['restore']]
  const { index, own } = await single({
    view: [0, 0, 600, 800],
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 }),
    getOperatorList: drawn(...label(100, 500), ...label(200, 500), ['transform', 1, 0, 0, 1, 300, 100], ['transform', 0, 1, -1, 0, 0, 0], ['transform', 1, 0, 0, 1, -300, -100], ...label(340, 80)),
    getTextContent: async () => ({ items: [item('Apples', [0, 10, -10, 0, 100, 500]), item('Cherries', [0, 10, -10, 0, 200, 500]), item('Inner', [-10, 0, 0, -10, 320, 140])] })
  }, [600, 800], 'pdfTeX')
  const at = (w: string) => round(sourcePoint(own, regionsToRects(index.find([w])!)[0]))
  assert.deepEqual([at('apples'), at('cherries'), at('inner')], [[130, 297], [230, 297], [370, 717]])
})

test('XeLaTeX 把转动和中心写成一个变换；pgf 倒两次只是移回原点，不算转过', async () => {
  const { index, own } = await single({
    view: [0, 0, 600, 800],
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 }),
    getOperatorList: drawn(
      ['save'], ['transform', 0, 1, -1, 0, 300, -100], ['beginText'], ['moveText', 200, 100], ['restore'],
      ['save'], ['transform', 1, 0, 0, 1, 150, 400], ['transform', -1, 0, 0, -1, 0, 0], ['transform', 1, 0, 0, 1, 150, 400], ['transform', -1, 0, 0, -1, 0, 0], ['transform', 0, 1, -1, 0, 550, 250], ['beginText'], ['moveText', 150, 400], ['restore']
    ),
    getTextContent: async () => ({ items: [item('Cell', [0, 10, -10, 0, 200, 100]), item('Axis', [0, 10, -10, 0, 150, 400])] })
  }, [600, 800], 'xdvipdfmx (20260317)')
  const at = (w: string) => round(sourcePoint(own, regionsToRects(index.find([w])!)[0]))
  assert.deepEqual([at('cell'), at('axis')], [[230, 697], [180, 397]])
})

const SHEETS = String.raw`\documentclass{article}
\usepackage{graphicx,rotating,pdflscape}
\begin{document}
A short paragraph comes first.

\begin{tabular}{lll}
Kind &
\rotatebox{90}{Apples} &
\rotatebox{90}{Cherries} \\
Upright & 10 & 12 \\
\end{tabular}

\begin{sidewaystable}
\begin{tabular}{lll}
Fruit &
\rotatebox{90}{Lemons} &
\rotatebox{90}{Melons} \\
Sideways & 31 & 32 \\
\end{tabular}
\end{sidewaystable}

\begin{landscape}
The spring table is on the wide page.

\begin{tabular}{lll}
Owls & 4 & 5 \\
Total & 10 & 12 \\
\end{tabular}

The autumn table is on the same page.

\begin{tabular}{lll}
Mice & 6 & 7 \\
Total & 10 & 12 \\
\end{tabular}
\end{landscape}
\end{document}
`

test('横页、侧排的表格和竖着的标签，在哪个字上写批注就问到源码的哪一行', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhupi-'))
  const pdfjs = await import(pathToFileURL(resolve('node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href)
  try {
    for (const engine of ['pdflatex', 'xelatex'] as const) {
      const key = `test-turned-${engine}-${process.pid}`
      const made = await compile(key, dir, 'main.tex', engine, { 'main.tex': SHEETS })
      assert.ok(made.pdf && made.synctex, made.errors.join('\n'))
      const [pdfFile, synctexFile] = ['pdf', 'gz'].map((x) => join(dir, `${engine}.${x}`))
      writeFileSync(pdfFile, made.pdf)
      writeFileSync(synctexFile, made.synctex)
      const doc = await pdfjs.getDocument({ data: new Uint8Array(made.pdf), verbosity: 0 }).promise
      const sizes: [number, number][] = []
      for (let n = 1; n <= doc.numPages; n++) {
        const { width, height } = (await doc.getPage(n)).getViewport({ scale: 1 })
        sizes.push([width, height])
      }
      const index = await TextIndex.build(doc, sizes)
      const file = { doc, sizes, index: Promise.resolve(index) } as any
      for (const word of ['Upright', 'Apples', 'Cherries', 'Lemons', 'Melons', 'Sideways', 'Owls', 'autumn', 'Mice', 'Total']) {
        const lines = SHEETS.split('\n').flatMap((l, i) => (l.includes(word) ? [i + 1] : []))
        const told: (number | undefined)[] = []
        for (const [i, w] of index.words.entries()) {
          if (w !== word.toLowerCase()) continue
          const [at] = regionsToRects(index.strip(index.edge(i), index.edge(i, true)))
          const src = { sha: engine, pdfFile, synctexFile, buildKey: key, root: dir, up: 0, main: 'main.tex' }
          told.push((await pdfToSource(src, at, sizes[at.page - 1], sourcePoint(await pageOf(file, at.page), at)))?.line)
        }
        assert.deepEqual(told, lines, `${engine} ${word}`)
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
