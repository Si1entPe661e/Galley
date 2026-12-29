import assert from 'node:assert/strict'
import { test } from 'node:test'

// 只用到找字的部分；同一个文件里的 PDF 查看器载入时要问浏览器，给它一个什么都答应的空壳
const shell: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : shell), apply: () => shell })
/** 应用给界面的接口，用到哪个给哪个。 */
const shellWindow: any = { api: {} }
const page: any = { fonts: Object.assign([], { load: async () => [] }) }
Object.assign(globalThis, { Worker: class {}, document: new Proxy(page, { get: (t, k) => t[k] ?? shell }), window: new Proxy(shellWindow, { get: (t, k) => t[k] ?? shell }) })
const { words } = await import('../src/shared/text')
const { INK, TextIndex, enclose, legible, lined, outline, ready, snap, typeOf } = await import('../src/renderer/pdf')
const { around } = await import('../src/renderer/printed')
const { pdfjsLib } = await import('../src/renderer/pdfjs')
const { tidy } = await import('../src/renderer/told')
const { locateChange, placed } = await import('../src/renderer/locate')
const { numbersIn } = await import('../src/renderer/captions')
const { addedIn, html, markAt, marked, runsOf, sayings, tight } = await import('../src/renderer/marks')
const { render } = await import('../src/renderer/components/TexText')
const { learn } = await import('../src/renderer/references')
const { agrees } = await import('../src/renderer/proof')
const { lacking, misplaced, sizeIn } = await import('../src/renderer/figure')
const { scaled, wordsOf } = await import('../src/renderer/paragraph')

const [W, H] = [600, 800]
/** 印好的几页，每行 [文字, x, 基线]，字宽一律半个字号，汉字是一个字号。 */
const index = (...pages: [string, number, number][][]) =>
  new TextIndex(
    pages.map((rows) => {
      const out = { text: '', item: [] as number[], at: [] as number[], items: [] as any[] }
      rows.forEach(([str, x, y], id) => {
        const w = [...str].reduce((n, c) => n + (/\p{Script=Han}|[，。“”]/u.test(c) ? 10 : 5), 0)
        out.items.push({ str, x: x / W, y: (y - 7.6) / H, w: w / W, h: 10 / H, em: w / 10, font: 'body' })
        for (let k = 0; k < str.length; k++) out.item.push(id), out.at.push(k)
        out.text += str + '\n'
        out.item.push(-1)
        out.at.push(0)
      })
      return out
    })
  )
/** 同样的几页，连同印出来的墨：每个字占着自己那一格的中间，两边各空着一点；积分号往下长出一截。 */
const printed = (...pages: [string, number, number][][]) => {
  const it = index(...pages)
  const canvas = () => { const own = { width: 0, height: 0, ink: new Uint8ClampedArray(), getContext: () => ({ getImageData: () => ({ data: own.ink }) }) }; return own }
  page.createElement = canvas
  const getPage = async (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: W * scale, height: H * scale }),
    render: ({ canvas }: { canvas: { width: number; height: number; ink: Uint8ClampedArray } }) => {
      const ink = (canvas.ink = new Uint8ClampedArray(4 * canvas.width * canvas.height).fill(255))
      for (const [str, x, y] of pages[n - 1]) [...str].forEach((c, k) => {
        if (c !== ' ') for (let v = (y - 6) * INK; v < (c === '∫' ? y + 9 : y) * INK; v++) ink.fill(0, 4 * (v * canvas.width + (x + 5 * k) * INK + 2), 4 * (v * canvas.width + (x + 5 * k + 5) * INK - 2))
      })
      return { promise: Promise.resolve() }
    }
  })
  return { doc: { getPage }, sizes: pages.map(() => [W, H]), index: Promise.resolve(it), edges: pages.map(() => ({ left: 0, right: 1, columns: false })) } as any
}
/** 框住的每一行：[左, 右, 顶]。 */
const found = (it: InstanceType<typeof TextIndex>, tex: string, whole = false) => (it.findTex(tex, undefined, whole) ?? []).flatMap((r) => r.lines.map((l) => [Math.round(l.x0 * W), Math.round(l.x1 * W), Math.round(l.y0 * H)]))

test('整张表放大缩小了的，字大小跟着变不算改过；只有一行、一列变了的算', () => {
  /** 三列四行，列距 60，行距 12，字宽 20；k 是整张表放大几倍，small 是哪几格的字另外缩小几倍。 */
  const table = (k: number, small = (_row: number, _col: number) => 1) =>
    Array.from({ length: 12 }, (_, i) => {
      const [row, col] = [Math.floor(i / 3), i % 3]
      const size = 10 * k * small(row, col)
      return { size, at: { page: 0, x0: 60 * k * col, x1: 60 * k * col + 2 * size, y0: 12 * k * row, y1: 12 * k * row + size } }
    })
  const by = (fresh: ReturnType<typeof table>) => {
    const old = table(1)
    const out = scaled(old.map((s, i) => fresh[i].size / s.size), old.map((_, i) => i), old.map((s) => s.at), fresh.map((s) => s.at), old.map((s) => s.size))
    return old.flatMap((_, i) => (out.has(i) ? [`${i} ${out.get(i)!.toFixed(1)}`] : []))
  }
  const all = (k: string) => Array.from({ length: 12 }, (_, i) => `${i} ${k}`)
  assert.deepEqual(by(table(0.8)), all('0.8'))
  assert.deepEqual(by(table(1)), [])
  // 每一格的字都小了，列距没有变
  assert.deepEqual(by(table(1, () => 0.7)), all('0.7'))
  assert.deepEqual(by(table(1, (row) => (row === 2 ? 0.7 : 1))), [])
  assert.deepEqual(by(table(1, (_, col) => (col === 2 ? 0.7 : 1))), [])
  // 整张表缩小了，其中一行又另外小了一号
  assert.deepEqual(by(table(0.8, (row) => (row === 2 ? 0.7 : 1))), all('0.8').filter((_, i) => i < 6 || i > 8))
})

test('图里末一个词和图注连成了一个，只算框里的几个字', () => {
  const [figure, caption] = [{ str: 'mean score', x: 0.1, y: 0.2, w: 0.1, h: 0.01, em: 5 }, { str: 'Figure 2', x: 0.1, y: 0.215, w: 0.1, h: 0.015, em: 4 }]
  const text = figure.str + caption.str
  const it = new TextIndex([{ text, item: [...text].map((_, k) => (k < 10 ? 0 : 1)), at: [...text].map((_, k) => (k < 10 ? k : k - 10)), items: [figure, caption] }])
  const box = (y1: number) => [{ page: 1, lines: [{ x0: 0, x1: 1, y0: 0.1, y1 }] }]
  const read = (y1: number) => wordsOf(it, it.inside(box(y1)[0]), box(y1))
  assert.deepEqual(read(0.216), ['mean', 'score'])
  assert.deepEqual(read(0.3), ['mean', 'scorefigure', '2'])
  // 挨着框边的上标还是这个词的
  const [base, power] = [{ str: 'x', x: 0.1, y: 0.2, w: 0.01, h: 0.012, em: 1 }, { str: '4', x: 0.11, y: 0.196, w: 0.01, h: 0.008, em: 1 }]
  const raised = new TextIndex([{ text: 'x4', item: [0, 1], at: [0, 0], items: [base, power] }])
  assert.deepEqual(wordsOf(raised, [0], [{ page: 1, lines: [{ x0: 0, x1: 1, y0: 0.202, y1: 0.215 }] }]), ['x4'])
})

test('公式结尾的句子不去别处找一个数字', () => {
  const it = index([
    ['The value of the register is a positive integer that must satisfy p + q < 2m.', 60, 100],
    ['2.2 Reversible computation', 60, 300],
    ['Reversible circuits are studied below in detail.', 60, 320]
  ])
  const at = found(it, 'The value of the register is a positive integer that must satisfy $p + q < 2^m$.')
  assert.deepEqual(at.map((l) => l[2]), [92])
  assert.ok(at[0][1] > 420, String(at))
})

test('中文句子不带上前一句', () => {
  const it = index([['小。我们的结果支持后一种看法。“单调性假设”在这里是关键的识别条件。', 60, 100]])
  const [[x0]] = found(it, '“单调性假设”在这里是关键的识别条件。')
  assert.ok(x0 >= 60 + 14 * 10, String(x0))
})

test('引号结尾的句子到此为止，不带上下一句的头一个词', () => {
  const it = index([['This is the object that we will refer to as a “pinwheel.” A second one is needed', 60, 100]])
  const [[, x1]] = found(it, "This is the object that we will refer to as a ``pinwheel.''")
  assert.ok(x1 < 360, String(x1))
})

test('外面套着的命令自己不印字，不带上前面的标题', () => {
  const it = index([
    ['Acknowledgements', 60, 100],
    ['The authors would like to thank the anonymous reviewers for helpful comments.', 60, 120]
  ])
  assert.deepEqual(found(it, '\\rev{The authors would like to thank the anonymous reviewers for helpful comments.}').map((l) => l[2]), [112])
})

test('行末画的横线不印字，不带上下一行', () => {
  const it = index([
    ['12288 240 17 31 110 120', 60, 100],
    ['16384 272 17 31 215 255', 60, 116],
    ['1024 80 15 25 0.2 0.2', 60, 132]
  ])
  for (const line of ['\\cline{1-18}', '\\cmidrule(lr){1-18}', '\\hline\\hline']) assert.deepEqual(found(it, `16384 & 272 & 17 & 31 & $215$ & $255$ \\\\\n${line}`).map((l) => l[2]), [108], line)
})

test('表格的定义两头只管排版的命令不印字，不带上旁边的行', () => {
  const it = index([['Table 3: Counts by month', 60, 100], ['Name Count', 60, 130], ['West 31', 60, 145], ['Note: Counts are daily means over a year.', 60, 170], ['Table 4: Shares by month', 60, 200]])
  assert.deepEqual(found(it, '\\par\\medskip\\parbox{\\linewidth}{\\footnotesize Note: Counts are daily means over a year.}\\medskip\\end{table}'), [[60, 265, 162]])
  assert.deepEqual(found(it, '\\begin{table}[t]\\centering\\small\\caption{Counts by month}\\vspace{2pt}\\resizebox{\\linewidth}{!}{', true), [[60, 180, 92]])
})

test('图表两头直接写的间距不去邻行找，题注长短和表注里的长度照原样', () => {
  for (const caption of ['Average county prices.', 'Average prices over the first two years by county and year.']) {
    const it = index([['Table 2: Prices in March', 60, 80], ['Figure 3: ' + caption, 60, 100], ['4.2 In regional markets', 60, 124]])
    assert.deepEqual(found(it, '\\vskip -.2in\\caption{' + caption + '}\\end{center}\\vskip -0.3in\\end{figure*}', true), [[60, 110 + 5 * caption.length, 92]])
  }
  const it = index([['Note: The gap was 2 mm.', 60, 100], ['Table 4: Prices in June', 60, 120]])
  assert.deepEqual(found(it, 'Note: The gap was 2 mm.\\vskip 2pt plus 1pt minus .5pt'), [[60, 175, 92]])
})

test('短标题在正文里找，不认页眉里的同样几个字', () => {
  const it = index([
    ['Conformal Prediction as Bayesian Quadrature', 200, 40],
    ['Some words of the text come first and they are long enough to be a line.', 60, 100],
    ['Bayesian Quadrature.', 60, 140],
    ['It treats an integral as a random quantity of its own.', 60, 160]
  ])
  const r = it.within([{ page: 1, lines: [{ x0: 0, x1: 1, y0: 0, y1: 1 }] }], ['bayesian', 'quadrature'])
  assert.equal(Math.round(r![0].lines[0].y0 * H), 132)
})

test('列表从它自己的编号起，不带上一段的句号', () => {
  const it = index([
    ['This direction proceeds in 3 steps.', 60, 100],
    ['1. Let the machine be deterministic and let it halt on every input.', 80, 124],
    ['2. Build the network that simulates one step of the machine.', 80, 144]
  ])
  const at = found(it, '\\begin{enumerate}[leftmargin=1.5em]\n\\item Let the machine be deterministic and let it halt on every input.\n\\item Build the network that simulates one step of the machine.\n\\end{enumerate}', true)
  assert.deepEqual(at.map((l) => l[2]), [116, 136])
  assert.equal(at[0][0], 80)
})

test('人名开头的引用连名字一起框', () => {
  const it = index([['Malaviya et al. [53] highlighted the importance of supporting context in evaluation.', 60, 100]])
  assert.equal(found(it, '\\citet{malaviya2024} highlighted the importance of supporting context in evaluation.')[0][0], 60)
})

test('公式两边的半句连着公式一起框', () => {
  const it = index([
    ['2. for each value the function has Fourier expansion', 80, 100],
    ['f(z) = c(n) e z', 200, 124],
    ['for some nα ∈ N and Fourier coefficients cf ∈ C are used.', 92, 148],
    ['We denote the space of these forms by the same letter.', 60, 180]
  ])
  assert.deepEqual(found(it, 'for each value the function has Fourier expansion $$f(z)=c(n)\\,e^{z}$$ for some $n_\\alpha\\in N$ and Fourier coefficients $c_f\\in C$ are used.').map((l) => l[2]), [92, 116, 140])
})

test('公式结尾、带脚注的句子到编号为止', () => {
  const it = index([
    ['This action has an extremum at the point where x = c/24p2.27 This is analogous', 60, 100],
    ['to the quantum extremal surface of the earlier work.', 60, 120]
  ])
  const at = found(it, 'This action has an extremum at the point where $x = c/24p^2$.\\footnote{See the appendix.}')
  assert.deepEqual(at.map((l) => l[2]), [92])
  assert.ok(at[0][1] < 60 + 62 * 5, String(at))
})

test('只写了一个网址的脚注，照网址找', () => {
  const it = index([
    ['An agent is needed for the whole of this rather long body of text.3', 60, 100],
    ['https://www.example.org/r/cursor/comments/when_to_start/', 72, 704]
  ])
  assert.deepEqual(found(it, '\\footnote{\\url{https://www.example.org/r/cursor/comments/when_to_start/}}').map((l) => [l[0], l[2]]), [[72, 696]])
})

test('一条网址脚注排成两行，只框到自己的末尾', () => {
  const url = 'https://example.org/data/seasonal-records'
  const first = `3${url}. For the`
  const it = index([[first, 72, 688], ['full list see the supplement.', 60, 700], ['4https://example.org/data/annual-records', 72, 712]])
  assert.deepEqual(found(it, `\\footnote{\\url{${url}}. For the full list see the supplement.}`), [[77, 72 + first.length * 5, 680], [60, 205, 692]])
})

test('量网址的宽度之前要等到等宽字体载入，否则末尾几个字会挤到下一条脚注上', async () => {
  const loaded = Promise.withResolvers<void>()
  page.fonts.push({ family: 'Galley Mono', load: () => loaded.promise })
  try {
    const done = ready('Footnote').then(() => true)
    assert.equal(await Promise.race([done, new Promise((r) => setImmediate(() => r(false)))]), false)
    loaded.resolve()
    assert.ok(await done)
  } finally {
    page.fonts.pop()
  }
})

test('页脚里碰巧有同样的一个词，跨页的半句照样找得到', () => {
  const it = index(
    [
      ['The last optimization is the use of runways that stop a carry early.', 60, 680],
      ['Runways make it possible for large additions to be performed piecewise, with each piece being worked', 60, 700],
      ['Accepted in Quantum 2021, click title to verify. Published under a free license.', 60, 770]
    ],
    [
      ...Array.from({ length: 12 }, (_, k): [string, number, number] => [`register ${k} input runway output register ${k} lookup target`, 80, 60 + 14 * k]),
      ['Figure 3: How to reduce the runways to a single qubit for use as a factor.', 60, 240],
      ['on in parallel, by terminating carries into runways at the end of each piece.', 60, 280],
      ['As with the first representation, circuits of this kind are only approximate.', 60, 300]
    ]
  )
  const at = it.findTex('Runways make it possible for large additions to be performed piecewise, with each piece being worked on in parallel, by terminating carries into runways at the end of each piece.')!
  assert.deepEqual(at.map((r) => [r.page, ...r.lines.map((l) => Math.round(l.y0 * H))]), [[1, 692], [2, 272]])
})

test('跨页的几句，不带上第二页挨着正文的页眉', () => {
  const it = index(
    [['A. Author', 270, 50], ['We match each home under the flight path to three homes on the other side.', 60, 100], ['We drop sales between', 60, 112], ['1', 300, 760]],
    [['A. Author', 270, 50], ['relatives because their prices say little about the market.', 60, 74], ['The rest of the sample is kept as it is.', 60, 86], ['2', 300, 760]]
  )
  const at = it.find(words('We drop sales between relatives because their prices say little about the market. The rest of the sample is kept as it is.').map((w) => w.t))!
  assert.deepEqual(at.map((r) => [r.page, r.lines.map((l) => Math.round(l.y0 * H))]), [[1, [104]], [2, [66, 78]]])
})

test('并排的两块，右边那块的左边界是它自己的开头', () => {
  const it = index([['Algorithm 1: Encoding', 60, 100], ['Algorithm 2: Decoding', 320, 100], ['A sentence that begins', 60, 140], ['here and goes on.', 175, 140]])
  const line = (x: number, y: number) => ({ x0: x / W, x1: (x + 40) / W, y0: (y - 7.6) / H, y1: (y + 2.4) / H })
  assert.equal(Math.round(it.beside(1, line(385, 100)) * W), 320)
  assert.equal(it.beside(1, line(175, 140)), 0)
})

/** 重新排的那份里各行的位置，和打开的那份差着几行；源码每行是一处：[顶, 高, 左, 宽]。drawn 是批注框选的一块：[左, 右, 顶, 底]。返回框住的 [左, 右, 顶]。 */
const formulaIn = async (rows: [string, number, number][], source: string[], said: Record<number, [y: number, h: number, x?: number, w?: number][]>, drawn?: [number, number, number, number]) => {
  const it = index(rows)
  const starts = source.map((_, i) => source.slice(0, i).join('\n').length + (i ? 1 : 0))
  const rects = (from: number, to: number) => source.flatMap((l, i) => (starts[i] < to && starts[i] + l.length > from ? (said[i] ?? []) : [])).map(([y, h, x = 60, w = 480]) => ({ page: 1, x: x / W, y: (y - 7.6) / H, w: w / W, h: h / H }))
  shellWindow.api = { sourceRects: async (_d: string, _v: string, _f: string, from: number, to: number) => rects(from, to), readSource: async () => source.join('\n') }
  const at = source.findIndex((l) => l.startsWith('\\['))
  const c = { id: 'c', file: 'main.tex', offset: starts[at], original: source[at], candidates: [source[at]], chosen: 0, annotationIds: drawn ? ['a'] : [] }
  const v0 = { id: 'v0', parentId: null, pdf: 'a.pdf', request: [], changes: [] }
  const request = drawn ? [{ id: 'a', kind: 'area', rects: [{ page: 1, x: drawn[0] / W, y: drawn[2] / H, w: (drawn[1] - drawn[0]) / W, h: (drawn[3] - drawn[2]) / H }] }] : []
  const v1 = { id: 'v1', parentId: 'v0', pdf: null, request, changes: [c] }
  const file = { index: Promise.resolve(it), sizes: [[W, H]], edges: [], sha: 'x' }
  const found = await locateChange({ id: 'd', versions: [v0, v1] } as any, v1 as any, c as any, file as any, 'old', false)
  return found.flatMap((r) => r.lines.map((l) => [l.x0 * W, l.x1 * W, l.y0 * H].map(Math.round)))
}
const formulaAt = async (...given: Parameters<typeof formulaIn>) => (await formulaIn(...given)).map((l) => l[2])

test('打开的 PDF 差了几行，旁边几句说法不一时，公式照字母对', async () => {
  const [up, down, more] = ['The first of these sentences stands right above the display and gives the law.', 'From this relation it follows that the energy of every particle is bounded.', 'Another sentence comes later and the distance has changed once more by then.']
  const at = await formulaAt(
    [[up, 60, 300], ['n k = 1 + e β e k μ 1 (29)', 200, 324], [down, 60, 400], [more, 60, 430]],
    [up, '\\[ n_k = 1 + e^{\\beta e_k \\mu} 1 \\]', down, more],
    // 上面那行正文也记在公式名下
    { 0: [[200, 10]], 1: [[200, 10], [224, 10]], 2: [[240, 10]], 3: [[270, 10]] }
  )
  assert.deepEqual(at, [316])
})

test('源码位置只记着公式的一截，这一行上余下的也是它的；编号和正文不是', async () => {
  const prose = 'Every one of these sentences reaches from the left edge of the column to the right edge of the page'.slice(0, 96)
  const page = (row: [string, number, number][]): [string, number, number][] => [...[100, 114, 128, 142, 350, 364].map((y): [string, number, number] => [prose, 60, y]), ...row]
  const tex = '\\[ \\rho = \\frac{q_1}{q_2} \\ge 3 - \\tau. \\]'
  const formula: [string, number, number][] = [['ρ =', 200, 246], ['q1', 220, 240], ['q2', 220, 252], ['≥ 3 − τ .', 235, 246], ['(7)', 525, 246]]
  const part: [number, number, number, number][] = [[240, 22, 220, 10]]
  assert.deepEqual(await formulaIn(page(formula), [tex], { 0: part }), [[200, 280, 232]])
  // 找到了一句话的末尾：那句话不是它的
  assert.deepEqual(await formulaIn(page([['The proof follows at once from the proposition', 60, 246], ['□', 300, 246]]), [tex], { 0: [[246, 10, 300, 5]] }), [[300, 305, 238]])
  // 框选的批注：找到了整条就照整条的，只找到一截、余下的认不出来，就照画的框
  const drawn: [number, number, number, number] = [180, 420, 220, 262]
  assert.deepEqual(await formulaIn(page(formula), [tex], { 0: part }, drawn), [[200, 280, 232]])
  assert.deepEqual(await formulaIn(page([...formula, ['for every price of the week', 285, 246]]), [tex.replace(' \\]', ' \\always \\]')], { 0: part }, drawn), [[180, 420, 220]])
})

test('旧公式只找到一截、或者找到了别处，不往上贴图', async () => {
  const prose = 'Every one of these sentences reaches from the left edge of the column to the right edge of the page'.slice(0, 96)
  const file = (...row: [string, number, number][]) => ({ sha: '', sizes: [[W, H]], index: Promise.resolve(index([...[100, 114, 128, 142, 350, 364].map((y): [string, number, number] => [prose, 60, y]), ...row])) })
  const box = (x0: number, x1: number) => ({ page: 1, lines: [{ x0: x0 / W, x1: x1 / W, y0: 236 / H, y1: 250 / H }] })
  type Row = [string, number, number][]
  const change = (more = '', tex = ['\\[ a_1 = b_2 + c_3 \\]', `\\[ a_1 = b_2 + c_3 ${more} \\]`]) => ({ id: 'c', file: 'main.tex', offset: 0, original: tex[0], candidates: [tex[1]], chosen: 0, annotationIds: [], seen: true, rolling: 0 })
  /** 旧稿、新稿这一行上的字，各框了哪里到哪里；room 是旧的左右各空多少。 */
  const wrong = ([was, a0, a1]: [Row, number, number], [now, b0, b1]: [Row, number, number], more = '', room: [number, number] = [a0 - 60, 540 - a1], tex?: string[]) =>
    misplaced({ old: file(...was), before: [box(a0, a1)], fresh: file(...now), after: [box(b0, b1)], gone: [], added: [], room: [room], seat: [[b0 - a0]], foot: [{ column: 0, foot: 1 }] } as any, null, change(more, tex), [])
  const [short, number]: Row = [['a1 = b2 + c3', 270, 246], ['(3)', 525, 246]]
  const [add, long]: [string, [Row, number, number]] = ['+ d_4 + e_5 + f_6 + g_7 + h_8', [[['a1 = b2 + c3 + d4 + e5 + f6 + g7 + h8', 208, 246]], 208, 393]]
  assert.equal(await wrong([[short, number], 270, 330], [[['a1 = b2 + c3 + d4', 258, 246], number], 258, 343], '+ d_4'), false)
  // 变得很宽，两旁空着，正好放在新版上的位置
  assert.equal(await wrong([[short], 270, 330], long, add), false)
  // 只有一边空着，挤到了一旁
  assert.equal(await wrong([[short], 270, 330], long, add, [200, 0]), true)
  // 框住的是证明末尾的方块
  assert.equal(await wrong([[['□', 300, 246]], 300, 305], long, add), true)
  // 找到了两处，一处是上一页的方块：真的那一处不能替它作数
  const square = { old: file(['□', 535, 200], short), before: [{ page: 1, lines: [{ x0: 535 / W, x1: 540 / W, y0: 190 / H, y1: 204 / H }] }, box(270, 330)], fresh: file(...long[0]), after: [box(208, 393)], gone: [], added: [], room: [[475, 0], [210, 210]], foot: [{ column: 0, foot: 1 }, { column: 0, foot: 1 }], seat: [[-327], [-62]] }
  assert.equal(await misplaced(square as any, null, change(add), []), true)
  // 只有三四个字母的公式也认得出来
  assert.equal(await wrong([[['b ≥ γ', 285, 246]], 285, 315], [[['w0 + y0 = b ≥ γ', 263, 246]], 263, 338], '', undefined, ['\\[ b \\geq \\gamma \\]', '\\[ w_0 + y_0 = b \\geq \\gamma \\]']), false)
  // 差得不多，末尾的字留在旁边：换上去就印了两遍
  assert.equal(await wrong([[['a1 = b2 +', 270, 246], ['c3', 320, 246]], 270, 315], [[short], 270, 330]), true)
  assert.equal(await wrong([[short], 270, 330], [[['a1 = b2 +', 270, 246], ['c3', 320, 246]], 270, 315]), true)
  // 上面那行正文框进了一半，新的多框了一个词：换上去这个词就印了两遍
  const lead: Row[number] = ['Suppose for each of them', 60, 246]
  assert.equal(await wrong([[lead, short], 140, 330], [[lead, short], 121, 330]), true)
  assert.equal(await wrong([[lead, short], 140, 330], [[lead, short], 140, 330]), false)
  // 旁边另一条公式也改了，不是切错了地方
  const [other, changed]: [Row[number], Row[number]] = [['p = q', 440, 246], ['p = q + r + s', 420, 246]]
  assert.equal(await wrong([[short, other], 270, 330], [[['a1 = b2 + c3 + d4', 258, 246], changed], 258, 343], '+ d_4'), false)
  // 一样宽的另一条公式
  assert.equal(await wrong([[['x7 y8 > z9 w', 270, 246]], 270, 330], [[short], 270, 330]), true)
  // 两边旁边都排着别的
  const figure: Row[number] = ['Figure', 440, 246]
  assert.equal(await wrong([[short, figure], 270, 330], [[['a1 = b2 + c3 + d4', 258, 246], figure], 258, 343], '+ d_4'), false)
})

test('公式里连写的几个字母不当成上一行的正文', async () => {
  const up = 'The first of these sentences stands right above the display and gives the law.'
  const at = await formulaAt(
    [[up, 60, 300], ['sij fij 0 sij fij 1 sijk fijk', 200, 324]],
    [up, '\\[ s_{ij} f_{ij} 0 \\quad s_{ij} f_{ij} 1 \\quad s_{ijk} f_{ijk} \\]'],
    { 0: [[300, 10]], 1: [[300, 10], [324, 10]] }
  )
  assert.deepEqual(at, [316])
})

test('只标改动的部分：留着的引文不算，句末的公式和括号都算', async () => {
  const marked = async (line: string, was: string, now: string) => {
    const it = index([['An earlier sentence of the paragraph stands on the line above.', 60, 80], [line, 60, 100], ['The next sentence begins on a line of its own here.', 60, 120]])
    const c = { id: 'c', file: 'main.tex', original: was, candidates: [now], chosen: 0 }
    const [{ lines }] = await addedIn(c as any, { index: Promise.resolve(it) } as any, it.findTex(now)!)
    return line.slice(Math.round((lines[0].x0 * W - 60) / 5), Math.round((lines.at(-1)!.x1 * W - 60) / 5))
  }
  assert.equal(
    await marked('We follow the method outlined in Refs. [17, 38], and estimate the share of errors in 1/Λ.', 'We follow the method outlined in Refs.~\\cite{a,b}.', 'We follow the method outlined in Refs.~\\cite{a,b}, and estimate the share of errors in $1/\\Lambda$.'),
    ', and estimate the share of errors in 1/Λ'
  )
  assert.equal(
    await marked('To measure the limits of these models, we adopt the metric (Chen et al., 2021).', 'To measure the limits of these models.', 'To measure the limits of these models, we adopt the metric \\citep{chen}.'),
    ', we adopt the metric (Chen et al., 2021)'
  )
})

test('公式上面只有两三个词的一行，不带进来，也不因此挪开', async () => {
  const [one, two] = ['The metric evaluates the boundary consensus between masks at a given tolerance, which', 'where the two sets denote the border region of the expert mask and of the segmentation.']
  const at = await formulaAt(
    [[one, 60, 300], ['is defined by', 60, 312], ['n s d g s b s t s b g t g s', 200, 336], [two, 60, 360]],
    [`${one} is defined by`, '\\[ NSD(G, S) = B_S^{t} S B_G^{t} G S \\]', two],
    { 0: [[300, 10], [312, 10]], 1: [[312, 10], [336, 10]], 2: [[360, 10]] }
  )
  assert.deepEqual(at, [328])
})

test('公式上下两句都在源码说的地方，它也在；别处更像的一条不是它', async () => {
  const [up, down] = ['The first of these sentences stands right above the display and gives the law.', 'From this relation it follows that the energy of every particle is bounded.']
  const at = await formulaAt(
    [[up, 60, 300], ['h i j i = d', 200, 324], [down, 60, 350], ['a b c d g h i j k', 200, 500]],
    [up, '\\[ a_b c_d g_h i_j k \\]', down],
    { 0: [[300, 10]], 1: [[324, 10]], 2: [[350, 10]] }
  )
  assert.deepEqual(at, [316])
})

test('脚注记在公式名下时，哪怕碰巧有公式里的字母也不带进来', async () => {
  const up = 'The first of these sentences stands right above the display and gives the law.'
  const at = await formulaAt(
    [[up, 60, 600], ['s f 0 s f 1 s f', 200, 624], ['2 For a given value of s the total over all states stays bounded from above.', 60, 760]],
    [up, '\\[ s f 0 \\quad s f 1 \\quad s f \\]'],
    { 0: [[600, 10]], 1: [[624, 10], [760, 10]] }
  )
  assert.deepEqual(at, [616])
})

test('没有换行标记的下一行字，不和上一行末尾的词连成一个', async () => {
  const at = (str: string, x: number, y: number, size: number) => ({ str, transform: [size, 0, 0, size, x, H - y], width: str.length * size * 0.5, height: size, hasEOL: false, fontName: 'body' })
  const items = [at('Figure 1: Group-Time Average Treatment Effects', 60, 100, 10), at('l', 200, 128, 3), at('E = mc', 60, 300, 10), at('2', 90, 296, 7)]
  const it = await TextIndex.build({ getPage: async () => ({ view: [0, 0, W, H], getTextContent: async () => ({ items }) }) } as any, [[W, H]])
  assert.deepEqual(found(it, 'Group-Time Average Treatment Effects').map((l) => l[2]), [92])
  assert.ok(it.pages[0].text.endsWith('mc2'), it.pages[0].text)
})

test('一行以分式开头，分子不另算一行', async () => {
  const at = (str: string, x: number, y: number, size: number) => ({ str, transform: [size, 0, 0, size, x, H - y], width: str.length * size * 0.5, height: size, hasEOL: false, fontName: 'body' })
  const items = [at('Plot of the functions in both of the cases, where the first is given by the sum of', 60, 100, 10), at('8640', 62, 107.6, 7), at('n', 68, 117, 7), at('t and the second one by its limit.', 78, 112, 10)]
  const it = await TextIndex.build({ getPage: async () => ({ view: [0, 0, W, H], getTextContent: async () => ({ items }) }) } as any, [[W, H]])
  assert.deepEqual(found(it, 'Plot of the functions in both of the cases, where the first is given by the sum of $\\frac{8640}{n}t$ and the second one by its limit.').map(([x0, , y]) => [x0, y]), [[60, 92], [62, 104]])
})

test('一条公式里的分式、上下限、角标上的根号都在同一行上，整条是一块', async () => {
  const at = (str: string, x: number, y: number, size: number) => ({ str, transform: [size, 0, 0, size, x, H - y], width: str.length * size * 0.5, height: size, hasEOL: false, fontName: 'body' })
  const items = [
    at('Whenever the bound holds we have the estimate', 60, 100, 10),
    // 积分号不在文字里，下限先读到
    ...[at('i', 200, 142, 7), at('g(z)e', 212, 126, 10), at('√', 237, 119, 7), at('2z', 243, 121.5, 7), at('dz = ', 252, 126, 10), at('lim', 280, 126, 10), at('n→∞', 278, 134, 7), at('1', 302, 119, 10), at('n', 302, 133, 10), at('h(n).', 312, 126, 10)],
    at('Here the constant depends on the function.', 60, 170, 10)
  ]
  const it = await TextIndex.build({ getPage: async () => ({ view: [0, 0, W, H], getTextContent: async () => ({ items }) }) } as any, [[W, H]])
  const source = 'Whenever the bound holds we have the estimate \\[\\int_i g(z)e^{\\sqrt{2}z}dz = \\lim_{n\\to\\infty} \\frac{1}{n}h(n).\\] Here the constant depends on the function.'
  assert.deepEqual(between(it, source, source.slice(source.indexOf('\\['), source.indexOf(' Here'))), [[1, 200, 337, 118]])
  assert.equal(it.findTex(source)!.length, 1)
})

test('根号和大号的运算符挂在基线下面，不算到上一行去', async () => {
  const at = (str: string, x: number, y: number, fontName = 'body') => ({ str, transform: [10, 0, 0, 10, x, H - y], width: str.length * 5, height: 10, hasEOL: false, fontName })
  const items = [at('√', 60, 92), at('2x', 65, 100), at('∑', 80, 90.5, 'large'), at('ˆ', 105, 100, 'large')]
  const it = await TextIndex.build({ getPage: async () => ({ view: [0, 0, W, H], getTextContent: async () => ({ items, styles: { body: { ascent: 0.7, descent: -0.2 }, large: { ascent: 0.04, descent: -2.96 } } }) }) } as any, [[W, H]])
  assert.deepEqual(it.pages[0].items.map((o) => Math.round(o.y * H * 10) / 10), [91.6, 92.4, 90.1, 92.4])
})

test('从分式读起的一行，高低照后面的正文；分子分母算在里面，框也盖得住', async () => {
  const at = (str: string, x: number, y: number) => ({ str, transform: [10, 0, 0, 10, x, H - y], width: str.length * 5, height: 10, hasEOL: str === 'area', fontName: 'body' })
  const items = [at('The remaining area term is interpreted as', 60, 100), at('area', 200, 124), at('4ab', 202, 138), at('→ c + 2 far away.', 225, 131), at('Here the constant depends on the function.', 60, 170)]
  const it = await TextIndex.build({ getPage: async () => ({ view: [0, 0, W, H], getTextContent: async () => ({ items }) }) } as any, [[W, H]])
  const source = 'The remaining area term is interpreted as \\[\\frac{area}{4ab} \\to c + 2 far away.\\] Here the constant depends on the function.'
  const tex = source.slice(source.indexOf('\\['), source.indexOf(' Here'))
  const [region] = it.findTex(tex, undefined, false, false, around(source, source.indexOf(tex), source.indexOf(tex) + tex.length))!
  assert.deepEqual(region.lines.map((l) => Math.round(l.y0 * H)), [116, 123])
  assert.deepEqual(it.inside(region).map((i) => it.words[i]), ['area', '4ab', 'c', '2', 'far', 'away'])
  const low = Math.max(...[...outline(region, [W, H]).matchAll(/-?[\d.]+ (-?[\d.]+)/g)].map((m) => +m[1]))
  assert.ok(low >= 140, `框底在 ${low}`)
})

test('原处排的和新 PDF 逐字核对：字、粗斜都要一样，公式只看大概多长', () => {
  const print = (...runs: [string, string][]) => runs.flatMap(([text, font]) => [...text.replace(/\W/g, '').toLowerCase()].map((c) => ({ c, font })))
  const plain = (text: string) => ({ text, styled: false })
  const there = [...print(['It is known that ', 'R'], ['prices fall', 'B'], [' by ', 'R'], ['x2', 'M'], [' each year.', 'R']), ...print([' Then', 'R']).map((l) => ({ ...l, beyond: true }))]
  assert.ok(agrees([{ text: 'prices fall', styled: true }, plain(' by '), { gap: 2 }, plain(' each year.')], there))
  assert.ok(!agrees([plain('prices fall by '), { gap: 2 }, plain(' each year.')], there), '新版是粗的')
  assert.ok(!agrees([{ text: 'prices fall', styled: true }, plain(' by '), { gap: 2 }, plain(' each month.')], there), '字不一样')
  assert.ok(!agrees([{ text: 'prices fall', styled: true }, plain(' by each year.')], there), '少了一条公式')
  // 句尾多印了年份，就不是这样排的；外面的字不算
  const tail = (beyond: boolean) => [...print(['agroupabadie', 'R']), ...print(['2005', 'R']).map((l) => ({ ...l, beyond }))]
  assert.ok(!agrees([plain('a group Abadie.')], tail(false)), '句尾少了字')
  assert.ok(agrees([plain('a group Abadie.')], tail(true)))
  assert.ok(agrees([plain('a group Abadie '), { gap: 2 }], tail(false)), '句尾是公式')
  // 认不出时很快就停
  const many = Array.from({ length: 60 }, () => [plain('a'), { gap: 1 }]).flat()
  assert.ok(!agrees([...many, plain('b')], print(['a'.repeat(400), 'R'])))
})

type Row = [string, number, number]
/** 源码写了什么、各行印在第几页的哪里；改的是 was，换成 now，side 是在旧稿还是新稿上找。 */
const place = async (pages: Row[][], source: string, said: (from: number, to: number) => [page: number, x: number, y: number, w: number, h?: number][], was: string, now = 'x', side: 'old' | 'new' = 'old', nth = 0, wide = false, picture = false) => {
  let offset = -1
  for (let i = 0; i <= nth; i++) offset = source.indexOf(was, offset + 1)
  const text = side === 'old' ? source : source.slice(0, offset) + now + source.slice(offset + was.length)
  const line = (o: number) => text.slice(0, o).split('\n').length
  shellWindow.api = {
    sourceRects: async (_d: string, _v: string, _f: string, from: number, to: number) => said(line(from), line(to)).map(([page, x, y, w, h = 10]) => ({ page, x: x / W, y: (y - 7.6) / H, w: w / W, h: h / H })),
    readSource: async () => text
  }
  const c = { id: 'c', file: 'main.tex', offset, original: was, candidates: [now], chosen: 0, annotationIds: [] }
  const v0 = { id: 'v0', parentId: null, pdf: 'a.pdf', request: [], changes: [] }
  const v1 = { id: 'v1', parentId: 'v0', pdf: 'b.pdf', request: [], changes: [c] }
  const doc = { getPage: async () => ({ view: [0, 0, W, H], getViewport: () => picture ? { width: W, height: H, transform: [1, 0, 0, -1, 0, H] } : { width: 60, height: 80 }, render: () => ({ promise: Promise.resolve() }), getOperatorList: async () => picture ? { fnArray: [pdfjsLib.OPS.paintFormXObjectBegin], argsArray: [[null, [60, H - 180, 240, H - 80]]] } : { fnArray: [], argsArray: [] } }), getMetadata: async () => ({ info: {} }) }
  const file = { index: Promise.resolve(index(...pages)), sizes: pages.map(() => [W, H]), edges: [], sha: 'x', doc }
  const at = await locateChange({ id: 'd', versions: [v0, v1] } as any, v1 as any, c as any, file as any, side, false)
  return at.flatMap((r) => r.lines.map((l) => [r.page, Math.round(l.x0 * W), Math.round(l.y0 * H), ...(wide ? [Math.round(l.x1 * W)] : [])]))
}
/** 只看在第几页的哪一行。 */
const rowsOf = (at: number[][]) => at.map(([page, , y]) => [page, y])

const TWICE = 'No packing of equal balls fills more of the space than this one.'
const twice: Row[][] = [
  [['Abstract', 60, 60], [TWICE, 60, 80], ['We also explain where the constant comes from.', 60, 100]],
  [['Our main theorem is the following.', 60, 60], [TWICE, 60, 80], ['The proof takes up the rest of the paper.', 60, 100]]
]
const TWICE_TEX = `\\begin{abstract}\n${TWICE}\nWe also explain where the constant comes from.\n\\end{abstract}\nOur main theorem is the following.\n${TWICE}\nThe proof takes up the rest of the paper.`

test('一样的句子印了两遍，标的是源码位置说的那一遍', async () => {
  const at = await place(twice, TWICE_TEX, () => [[2, 60, 80, 320]], TWICE, 'x', 'old', 1)
  assert.deepEqual(rowsOf(at), [[2, 72]])
})

test('打开的 PDF 差着几行，一样的句子看前后写着什么', async () => {
  // 源码位置说在第 1 页末尾，其实印在第 2 页
  const at = await place(twice, TWICE_TEX, () => [[1, 60, 700, 320]], TWICE, 'x', 'old', 1)
  assert.deepEqual(rowsOf(at), [[2, 72]])
  assert.deepEqual(rowsOf(await place(twice, TWICE_TEX, () => [], TWICE, 'x', 'old', 1)), [[2, 72]])
})

test('一个词的标题不认正文和页眉里同样的词', async () => {
  const pages: Row[][] = [
    [['Outlook', 250, 40], ['The outlook of this field has changed a great deal.', 60, 100]],
    [['Outlook', 250, 40], ['It is time to say what comes next.', 60, 100], ['VI. Outlook', 60, 140], ['Larger machines will need fewer controls.', 60, 160]]
  ]
  const source = 'The outlook of this field has changed a great deal.\n\nIt is time to say what comes next.\n\\section{Outlook}\nLarger machines will need fewer controls.'
  assert.deepEqual(await place(pages, source, () => [[2, 60, 140, 55]], '\\section{Outlook}'), [[2, 80, 132]])
  // 差着几行，说的那一行没有它
  assert.deepEqual(await place(pages, source, () => [[2, 60, 100, 200]], '\\section{Outlook}'), [[2, 80, 132]])
})

test('夹着别的字的，不如一字不差的；标题挪到了下一页也认得', async () => {
  const pages: Row[][] = [
    [['Counted pages have the most useful metrics.', 60, 100], ['Something else is written here instead.', 60, 120]],
    [['Counted Metrics', 60, 700]]
  ]
  const source = 'Something else is written here instead.\n\\subsection{Counted Metrics}\n\\caption{Counted Metrics}'
  for (const was of ['\\subsection{Counted Metrics}', '\\caption{Counted Metrics}']) assert.deepEqual(rowsOf(await place(pages, source, () => [[1, 60, 100, 300]], was)), [[2, 692]])
})

test('不全像的一句，不去别的页上找', async () => {
  const pages: Row[][] = [
    [['The tool reads the words of every page.', 60, 100]],
    [['Nothing of interest is printed on this page at all.', 60, 100]],
    [['Galley opens each sheet.', 60, 100], ['Something else.', 60, 120]]
  ]
  const was = '\\ours{} tool reads the \\sheet{} of every page before it starts.'
  const at = await place(pages, `${was}\nSomething else.`, () => [[3, 60, 100, 200]], was)
  assert.deepEqual(rowsOf(at), [[3, 92]])
})

test('打开的 PDF 差着几行，公式换到了下一页的开头', async () => {
  // 只有上面的几行说得准差多少，照着挪就出了这一页
  const above = ['We first look at every function of this one kind.', 'Each of them satisfies the condition that is written below.']
  const pages: Row[][] = [
    [[above[0], 60, 720], [above[1], 60, 740]],
    [['gx > 0k y2z', 200, 60], ['Done.', 60, 80]]
  ]
  const source = `${above.join('\n')}\n\\[g_x > 0_k y_{2 z}\\]\nDone.`
  const at = await place(pages, source, (from, to) => [660, 680, 700, 720].flatMap((y, i) => (i + 1 >= from && i + 1 <= to ? [[1, i === 2 ? 200 : 60, y, 300] as [number, number, number, number]] : [])), '\\[g_x > 0_k y_{2 z}\\]')
  assert.deepEqual(rowsOf(at), [[2, 52]])
})

test('表格里的一行，词分得和源码不一样，照字母对', async () => {
  const rows: Row[] = [['Method Count Depth', 60, 100], ['Earlier 2n3 144n3', 60, 120], ['Ours 3n2 12n2', 60, 140]]
  const source = '\\begin{tabular}{lll}\nMethod & Count & Depth \\\\\nEarlier & $2n^3$ & $144n^3$ \\\\\nOurs & $3n^2$ & $12n^2$ \\\\\n\\end{tabular}'
  const at = await place([rows], source, () => [[1, 60, 120, 200, 50]], 'Ours & $3n^2$ & $12n^2$')
  assert.deepEqual(rowsOf(at), [[1, 132]])
})

test('公式里的一截只在这条公式里找', async () => {
  const rows: Row[] = [['a x y b x z', 200, 100], ['We now sum over all of the terms.', 60, 120], ['a x y b x z', 200, 140]]
  const source = '\\[\na_{x y} + b_{x z}\n\\]\nWe now sum over all of the terms.\n\\[\na_{x y} - b_{x z}\n\\]'
  const asked: number[][] = []
  const at = await place([rows], source, (from, to) => (asked.push([from, to]), [[1, 200, from > 4 ? 140 : 100, 60]]), 'b_{x z}', 'x', 'old', 1)
  assert.deepEqual(at.map(([, , y]) => y), [132])
  // 里面的行没有自己的位置，问的是整条
  assert.deepEqual(asked[0], [5, 7])
})

test('公式里的一截，末尾的等号和括号也是它的', async () => {
  const rows: Row[] = [['f = E(im), R', 60, 100], ['= [];', 125, 100], ['4 for k in K do', 60, 120]]
  const at = await place([rows], '$f=E(im)$, $R=[]$\\;', () => [[1, 60, 100, 240]], '$f=E(im)$, $R=[]$', 'x', 'old', 0, true)
  assert.deepEqual(at, [[1, 60, 92, 145]])
})

test('开头是上标的一行，高矮照后面的字', () => {
  const it = index([['4', 60, 97], ['University', 65, 100]])
  it.pages[0].items[0].h = 6 / H
  const [{ lines }] = it.strip(it.edge(0), it.edge(it.words.length - 1, true))
  assert.deepEqual(lines.map((l) => [l.y0, l.y1].map((y) => Math.round(y * H))), [[92, 102]])
})

test('源码位置落在两栏里的，不并成横跨两栏的一块', async () => {
  const rows: Row[] = [['left column words are here', 60, 100], ['right column words are here', 330, 400], ['between them other words stand', 60, 250]]
  const at = await place([rows], '\\foo\nbar', () => [[1, 60, 100, 130], [1, 330, 400, 135]], '\\foo')
  assert.deepEqual(at.sort((a, b) => a[2] - b[2]), [[1, 60, 92], [1, 330, 392]])
})

test('删掉的话标在原来的地方：段末、图注末尾、列表一项的末尾都在前一句后面', async () => {
  const rows: Row[] = [
    ['The first figure shows depth.', 60, 100],
    ['The second figure shows matched points.', 60, 200],
    ['A closing sentence ends the paragraph.', 60, 300],
    ['The next paragraph starts here.', 60, 320],
    ['One short item.', 60, 400],
    ['Another short item.', 60, 420]
  ]
  const lines: Record<number, number> = { 2: 100, 5: 200, 7: 300, 10: 320, 12: 400, 13: 420 }
  const source = [
    '\\begin{figure}', '\\caption{The first figure shows depth. DROP}', '\\end{figure}',
    '\\begin{figure}', '\\caption{The second figure shows matched points.}', '\\end{figure}',
    'A closing sentence ends the paragraph. DROP', '% a note to ourselves', '',
    'The next paragraph starts here.', '\\begin{itemize}', '\\item One short item. DROP', '\\item Another short item.', '\\end{itemize}'
  ].join('\n')
  const said = (from: number, to: number): [number, number, number, number][] => Object.entries(lines).flatMap(([l, y]) => (+l >= from && +l <= to ? [[1, 60, y, 300]] : []))
  const at: number[] = []
  for (const n of [0, 1, 2]) at.push(...(await place([rows], source, said, ' DROP', '', 'new', n)).map(([, , y]) => y))
  assert.deepEqual(at, [92, 292, 392])
})

test('新加的表浮到了下一页，标题留在原处，很短的题注连着编号', async () => {
  const pages: Row[][] = [
    [['Decoding stays fast enough for every distance.', 60, 100], ['VI. Outlook', 60, 140], ['Larger machines come next.', 60, 160]],
    [['Table 1: Notation.', 200, 60], ['Symbol Meaning', 200, 80], ['alpha Packing constant', 200, 100], ['omega Root lattice', 200, 120], ['The notation of the outlook is explained here.', 60, 300]]
  ]
  const table = ['\\begin{table}[h]', '\\caption{Notation.}', '\\begin{tabular}{ll}', 'Symbol & Meaning \\\\', 'alpha & Packing constant \\\\', 'omega & Root lattice \\\\', '\\end{tabular}', '\\end{table}', '\\section{Outlook}'].join('\n')
  const lines: Record<number, [number, number, number, number]> = { 3: [2, 200, 60, 90], 5: [2, 200, 80, 70], 6: [2, 200, 100, 110], 7: [2, 200, 120, 90], 10: [1, 60, 140, 55] }
  const at = await place(pages, `Decoding stays fast enough for every distance.\n\\section{Outlook}\nLarger machines come next.`, (from, to) => Object.entries(lines).flatMap(([l, r]) => (+l >= from && +l <= to ? [r] : [])), '\\section{Outlook}', table, 'new')
  assert.deepEqual(rowsOf(at).sort(([a, b], [c, d]) => a - c || b - d), [[1, 132], [2, 52], [2, 72]])
})

test('浮动表的题注在源码前后的正文里也出现，认表上方带编号的那一行', async () => {
  const caption = 'Relative frequency of trials for which the decision rule exceeded the specified target risk threshold.'
  const before = 'We now describe the results of the experiment in detail.'
  const after = 'The results do not depend on the choice of the threshold.'
  const table = ['\\begin{table}', '\\caption{' + caption + '}', '\\begin{tabular}{ll}', 'Symbol & Meaning \\\\', 'alpha & Packing constant \\\\', 'omega & Root lattice \\\\', '\\end{tabular}', '\\end{table}'].join('\n')
  const rows: Row[] = [['Table 1: ' + caption, 60, 60], ['Symbol Meaning', 60, 80], ['alpha Packing constant', 60, 100], ['omega Root lattice', 60, 120], [before, 60, 300], [caption, 60, 320], [after, 60, 340]]
  const at = await place([rows], [before, caption, table, after].join('\n'), (from) => from < 5 ? [[1, 60, 60, 560]] : [[1, 60, 80, 110, 50]], table)
  assert.deepEqual(rowsOf(at).sort((a, b) => a[1] - b[1]), [[1, 52], [1, 72]])
})

test('表格前面设了行距：别处碰巧一样的数字不算进来', async () => {
  const pages: Row[][] = [
    [['2 4 2 4', 60, 50], ['Symbol Meaning', 200, 80], ['alpha Packing constant', 200, 104], ['omega Root lattice', 200, 128], ['The notation of the outlook is explained here.', 60, 300]],
    [['2', 540, 40], ['4 of the 2 tables follow.', 60, 60], ['Larger machines come next.', 60, 90]]
  ]
  const table = ['\\begin{tabular}{ll}', 'Symbol & Meaning \\\\', 'alpha & Packing constant \\\\', 'omega & Root lattice \\\\', '\\end{tabular}'].join('\n')
  const set = `\\renewcommand{\\arraystretch}{2.4}\n\\renewcommand{\\baselinestretch}{2.4}\n${table}`
  const lines: Record<number, [number, number, number, number]> = { 1: [1, 200, 80, 110], 2: [1, 200, 80, 110], 4: [1, 200, 80, 70], 5: [1, 200, 104, 110], 6: [1, 200, 128, 90] }
  const at = await place(pages, table, (from, to) => Object.entries(lines).flatMap(([l, r]) => (+l >= from && +l <= to ? [r] : [])), table, set, 'new')
  assert.deepEqual([...new Set(at.map(([page]) => page))], [1])
  assert.ok(at.every(([, , y]) => y >= 72), String(at))
})

test('换页或换栏时，图前图后的两截都在，夹着的图注不在', async () => {
  const was = 'Our survey includes many independent field observations collected under different conditions.'
  const a: Row = ['Our survey includes many inde-', 60, 700]
  const b: Row = ['pendent field observations collected under different conditions.', 320, 300]
  const fig: Row = ['Figure 1. Many independent field observations appear in the survey.', 320, 240]
  for (const page of [1, 2]) {
    const pages = page === 1 ? [[a, fig, b]] : [[a], [fig, b]]
    const at = await place(pages, was, () => [[1, 60, 700, 200], [page, 320, 300, 260]], was)
    assert.deepEqual(rowsOf(at), [[1, 692], [page, 292]])
  }
})

/** 一段话被一张满是字的图隔在两页上，前半两行，后半四行；fig 是图里的字。 */
const split = (cited: boolean) => {
  const head: Row[] = [['Although early attempts sought to adapt the formulation', 60, 684], [cited ? 'directly (Zhao et al., 2025; Yang' : 'directly,', 60, 700]]
  const fig = Array.from({ length: 6 }, (_, i): Row => [`Curve ${i} shows how the loss of one more model falls when its size grows by a step`, 60, 60 + 16 * i])
  const tail: Row[] = [[(cited ? 'et al., 2025), ' : '') + 'they were often limited by states', 60, 240], ['that nobody had defined, which made rough', 60, 256], ['approximations necessary, and the field has moved', 60, 272], ['towards other objectives since then.', 60, 288]]
  const tex = `Although early attempts sought to adapt the formulation directly${cited ? '~\\cite{a,b}' : ''}, they were often limited by states that nobody had defined, which made rough approximations necessary, and the field has moved towards other objectives since then.`
  const said = ([text, x, y]: Row, page: number): [number, number, number, number] => [page, x, y, 5 * text.length]
  const rows = (page: number, list: Row[]) => list.map(([text, x, y]) => [page, x, y - 8, x + 5 * text.length])
  return { pages: [head, [...fig, ...tail]], tex, at: [...head.map((r) => said(r, 1)), ...tail.map((r) => said(r, 2))], lines: [...rows(1, head), ...rows(2, tail)] }
}

test('被图隔成两半的一段，源码位置漏说了一行也不缺；隔开处的引文仍是这句话的', async () => {
  const { pages, tex, at, lines } = split(true)
  assert.deepEqual(await place(pages, tex, () => at, tex, 'x', 'old', 0, true), lines)
  assert.deepEqual(await place(pages, tex, () => at.filter((_, i) => i !== 3), tex, 'x', 'old', 0, true), lines)
})

test('只有两个词，换页时隔着图：各框各的，图和页码不带进来', async () => {
  const { pages, tex, at } = split(false)
  const near = (from: number, to: number) => at.filter(() => from === to)
  assert.deepEqual(rowsOf(await place(pages, tex, near, 'directly, they')), [[1, 692], [2, 232]])
  // 只有数字的，逐个字母地对
  const said = tex.replace('directly, they', 'by $12$ $34$')
  const print = [[pages[0][0], ['by 12', 60, 700], ['24', 300, 760]], [...pages[1].slice(0, 6), ['34 were often limited by states', 60, 240], ...pages[1].slice(7)]] as Row[][]
  assert.deepEqual(rowsOf(await place(print, said, near, '$12$ $34$')), [[1, 692], [2, 232]])
  // 旁边没有几个词可以认的，只剩字母
  const bare = print.map((rows) => rows.map(([text, x, y]): Row => [text.replace(/ were often.*/, ' more'), x, y]))
  const only = [[bare[0][1], bare[0][2]], bare[1].slice(0, 7)]
  assert.deepEqual(rowsOf(await place(only, 'by $12$ $34$ more', () => at.slice(1, 3), '$12$ $34$')), [[1, 692], [2, 232]])
})

test('换页前的最后一行是公式，也是这段话的；页码不是', async () => {
  const was = 'Under the same assumptions the band covers every effect with the probability\n\\[ P_{2} = 1 - a \\]\nwhere the critical value comes from the bootstrap that was described above in detail.'
  const pages: Row[][] = [
    [['Under the same assumptions the band covers every effect with the probability', 60, 660], ['P2 = 1 a', 250, 700], ['24', 300, 760]],
    [...split(true).pages[1].slice(0, 6), ['where the critical value comes from the bootstrap that was described above in detail.', 60, 240]]
  ]
  const at = await place(pages, was, () => [[1, 60, 660, 380], [1, 250, 700, 40], [2, 60, 240, 420]], was)
  assert.deepEqual(rowsOf(at), [[1, 652], [1, 692], [2, 232]])
})

test('打开的 PDF 差着几页，被图隔成两半的一段靠只有那里写着的词认出来', async () => {
  const { pages, tex, lines } = split(false)
  const later: Row[][] = [[['A later page speaks of other things entirely.', 60, 400]], [['The last page has nothing that matters to us.', 60, 400]]]
  assert.deepEqual(await place([...pages, ...later], tex, () => [[4, 60, 400, 220]], tex, 'x', 'old', 0, true), lines)
})

test('插图的排版参数不在正文里找，短图注仍在图下', async () => {
  const rows: Row[] = [['Figure 2: Sample.', 60, 200], ['At time t the sample is ready, and r 0 5 is the last of its labels.', 60, 450]]
  for (const [env, setup] of [['figure*', '[t]'], ['wrapfigure', '[9]{r}{0.5\\textwidth}'], ['wrapfigure', '{r}{0.5\\textwidth}']]) {
    const was = `\\begin{${env}}${setup}\n\\centering\n\\includegraphics{plot}\n\\caption{Sample.}\n\\end{${env}}`
    const at = await place([rows], was, (from, to) => (from <= 3 && to >= 3 ? [[1, 60, 88, 180, 100]] : [[1, 60, 200, 90]]), was, 'x', 'old', 0, false, true)
    assert.deepEqual(rowsOf(at).sort((a, b) => a[1] - b[1]), [[1, 80], [1, 192]], setup)
  }
})

test('图注没有印完，不去另一栏正文接上几个相同的词', async () => {
  const caption = 'The change in prices by county and year.'
  const body = 'We show results by season for each county.'
  const rows: Row[] = [['Figure 1: ' + caption, 60, 200], [body, 320, 150]]
  const was = ['\\begin{wrapfigure}{l}{0.4\\textwidth}', '\\includegraphics{plot}', '\\caption{' + caption + ' ' + body + '}', '\\end{wrapfigure}'].join('\n')
  const at = await place([rows], was, (from, to) => from <= 2 && to >= 2 ? [[1, 60, 88, 180, 100]] : [[1, 60, 200, 250]], was, 'x', 'old', 0, false, true)
  assert.deepEqual(rowsOf(at).sort((a, b) => a[1] - b[1]), [[1, 80], [1, 192]])
})

test('同一表里的几组数据完全一样，按源码顺序分辨', async () => {
  const rows: Row[] = []
  const data = ['1024 & 15 & 26 & 30', '2048 & 19 & 34 & 45', '4096 & 23 & 46 & 57']
  const body = [...data, ...data].map((s, i) => {
    rows.push([s.replaceAll(' & ', ' '), 60, 100 + i * 16])
    return s + ' \\\\'
  })
  const source = ['\\begin{tabular}{rrrr}', ...body, '\\end{tabular}'].join('\n')
  for (const [i, row] of body.entries()) {
    const at = await place([rows], source, () => [[1, 60, 100, 250, 100]], row, 'x', 'old', Number(i >= data.length))
    assert.deepEqual(rowsOf(at), [[1, 92 + i * 16]])
  }
})

test('同一份 PDF 的页面大小不同，每个框按所在页的纸张换算', async () => {
  const eq = '\\[y = ax^2 + bx + c\\]'
  const it = index([], [['y ax2 bx c', 300, 200]])
  shellWindow.api = {
    readSource: async () => eq,
    sourceRects: async (_d: string, _v: string, _f: string, _a: number, _b: number, [w, h]: number[]) => [{ page: 2, x: 600 / w, y: 96 / h, w: 100 / w, h: 5 / h }]
  }
  const c = { id: 'c', file: 'main.tex', offset: 0, original: eq, candidates: [eq], chosen: 0, annotationIds: [] }
  const v0 = { id: 'v0', parentId: null, pdf: 'a.pdf', request: [], changes: [] }
  const v1 = { id: 'v1', parentId: 'v0', request: [], changes: [c] }
  const file = { index: Promise.resolve(it), sizes: [[W, H], [W * 2, H / 2]], edges: [], sha: 'x' }
  const at = await locateChange({ id: 'd', versions: [v0, v1] } as any, v1 as any, c as any, file as any, 'new', false)
  assert.deepEqual(at.map((r) => [r.page, ...r.lines.map((l) => [l.x0, l.y0, l.x1, l.y1].map((n) => Math.round(n * 1200)))]), [[2, [600, 288, 700, 303]]])
})

test('重复的表格行带上最后一格的百分号', async () => {
  const row = 'Small & 22 & 45\\% \\\\'
  const source = ['\\begin{tabular}{lrr}', row, row, '\\end{tabular}'].join('\n')
  const rows: Row[] = [['Small 22 45%', 60, 100], ['Small 22 45%', 60, 116]]
  const at = await place([rows], source, () => [[1, 60, 100, 120, 35]], row, 'x', 'old', 1, true)
  assert.deepEqual(at, [[1, 60, 108, 120]])
})

test('换页的段落开头另有小标题，和第一句排在同一行', async () => {
  const was = '\\paragraph{Field survey.} We collected many independent observations under matching conditions and compared the results across all regions.'
  const pages: Row[][] = [
    [['Field survey. We collected many independent observations', 60, 700]],
    [['Figure 1. A diagram showing how the survey was conducted in each of the regions.', 60, 180], ['under matching conditions and compared the results across all regions.', 60, 240]]
  ]
  const at = await place(pages, was, () => [[1, 130, 700, 250], [2, 60, 240, 360]], was)
  assert.deepEqual(at, [[1, 60, 692], [2, 60, 232]])
})

test('行内公式的高括号在 PDF 里记到了上一行，合并时不把上文圈进来', async () => {
  const rows: Row[] = [['Some other words on the preceding line.', 60, 108], ['Ours 3n2', 60, 120], ['\x10', 102, 109], ['12n2', 109, 120]]
  const was = 'Ours & $3n^2$ & $(12n^2)$'
  const at = await place([rows], was, () => [[1, 60, 120, 120]], was)
  assert.deepEqual(rowsOf(at), [[1, 112]])
})

test('公式上面的短句只落在源码框下沿，仍然属于上文', async () => {
  const at = await formulaAt(
    [['Hence', 60, 312], ['n s d g s b s t s b g t g s', 200, 336]],
    ['Hence', '\\[ NSD(G, S) = B_S^{t} S B_G^{t} G S \\]'],
    { 1: [[304, 10], [336, 10]] }
  )
  assert.deepEqual(at, [328])
})

test('脚注的序号碰巧也在公式里出现，不算跨页的另一截', () => {
  const it = index([['We now study the isolated system x1.', 60, 120], ['Several unrelated sentences come before the notes.', 60, 180], ['1 See the definition.', 60, 720]])
  const at = [{ page: 1, x: 60 / W, y: 112 / H, w: 180 / W, h: 10 / H }, { page: 1, x: 60 / W, y: 712 / H, w: 8 / W, h: 10 / H }]
  const rs = it.findTex('We now study the isolated system $x_{1}$.', 1, false, false, { at })!
  assert.deepEqual(rs.flatMap((r) => r.lines.map((l) => Math.round(l.y0 * H))), [112])
})

test('脚注开头重复时，不从正文里同样的一个词框起', async () => {
  const text = 'When rates remain stable over winter'
  const pages: Row[][] = [
    [['This holds when costs rise.', 60, 680], ['2' + text, 60, 710]],
    [['3' + text + ' and spring', 60, 710]]
  ]
  const at = await place(pages, `\\footnote{${text}}`, () => [[1, 60, 710, 250]], text)
  assert.deepEqual(at, [[1, 65, 702]])
})

test('行末断词后换到小一号的脚注，不把脚注拼进这个词', async () => {
  const line = (str: string, y: number, size: number) => ({ str, transform: [size, 0, 0, size, 60, H - y], width: str.length * size * 0.5, height: size, hasEOL: true, fontName: 'body' })
  const items = [line('Study the inde-', 100, 12), line('pendent obser-', 115, 12), line('note on estimates', 136, 10)]
  const it = await TextIndex.build({ getPage: async () => ({ view: [0, 0, W, H], getTextContent: async () => ({ items }) }) } as any, [[W, H]])
  assert.deepEqual(it.words, 'study the independent obser note on estimates'.split(' '))
})

/** 源码里的一段印在哪几行：连同它前后的源码一起找。 */
const between = (it: InstanceType<typeof TextIndex>, source: string, tex: string) => {
  const from = source.indexOf(tex)
  const rs = it.findTex(tex, undefined, false, false, around(source, from, from + tex.length))
  return (rs ?? []).flatMap((r) => r.lines.map((l) => [r.page, Math.round(l.x0 * W), Math.round(l.x1 * W), Math.round(l.y0 * H)]))
}

test('一段从前面印完的地方起，到后面开始印的地方止：句末的编号、引文连着括号都算', () => {
  const said = 'The pressure is shown in Fig.~\\ref{eos}.'
  const source = `Matter is squeezed there.\n${said}\n\\cite{lee,kim} measured the same curve in the laboratory. It agrees well.`
  const it = index([['Matter is squeezed there. The pressure is shown in Fig. 10. [4, 12] measured', 60, 100], ['the same curve in the laboratory. It agrees well.', 60, 112]])
  assert.deepEqual(between(it, source, said), [[1, 60 + 26 * 5, 60 + 59 * 5, 92]])
  assert.deepEqual(between(it, source, '\\cite{lee,kim} measured the same curve in the laboratory.'), [[1, 60 + 60 * 5, 60 + 76 * 5, 92], [1, 60, 60 + 33 * 5, 104]])
})

test('一行里只剩一个词也算；没选中的标点留在外面', () => {
  const it = index([['The two systems start apart. We', 60, 100], ['would like to introduce a coupling between', 60, 112], ['them. After that they move together, slowly.', 60, 124]])
  const source = 'The two systems start apart. We would like to introduce a coupling between them. After that they move together, slowly.'
  assert.deepEqual(between(it, source, 'We would like to introduce a coupling between them.'), [[1, 60 + 29 * 5, 60 + 31 * 5, 92], [1, 60, 60 + 42 * 5, 104], [1, 60, 65 + 4 * 5, 116]])
  assert.deepEqual(between(it, source, 'After that they move together'), [[1, 60 + 6 * 5, 60 + 35 * 5, 116]])
})

test('框外紧接着的句号认得出来，隔着空白的词不算', () => {
  const it = index([['They get lost in talk. For users this matters.', 60, 100]])
  const line = (from: number, to: number) => ({ x0: (60 + from * 5) / W, x1: (60 + to * 5) / W, y0: 92 / H, y1: 102 / H })
  assert.deepEqual([it.tight(1, line(0, 21), true), it.tight(1, line(0, 22), true), it.tight(1, line(23, 46), false), it.tight(1, line(24, 46), false)].map((w) => Math.round(w * W)), [5, 0, 0, 5])
})

test('两头落在两个字之间：字宽是估的，差一点也不盖住后面的句号，不碰相邻的字', async () => {
  const file = printed([['(They get lost in talk. For users this matters.', 60, 100]])
  const at = (from: number, to: number) => [{ page: 1, lines: [{ x0: (60 + from) / W, x1: (60 + to) / W, y0: 92 / H, y1: 102 / H }] }]
  const ends = async (from: number, to: number) => (await snap(file, at(from, to)))[0].lines.flatMap((l) => [l.x0, l.x1]).map((x) => Math.round((x * W - 60) / 5 * 10) / 10)
  // 从 They 到 talk，两头各差一两点；隔着空白的 For 到 users
  for (const off of [-1.5, 0, 1.5]) {
    const [x0, x1] = await ends(5 + off, 22 * 5 + off)
    assert.ok(Math.abs(x0 - 1) < 0.2 && Math.abs(x1 - 22) < 0.2, `${off}: ${x0} ${x1}`)
    const [y0, y1] = await ends(24 * 5 + off, 33 * 5 + off)
    assert.ok(y0 > 23.1 && y0 < 24.2 && y1 > 32.8 && y1 < 33.9, `${off}: ${y0} ${y1}`)
  }
})

test('公式里的积分号往下长出一大截，外框也把它框全；下一行的字不算', async () => {
  const file = printed([['The integrated risk is', 60, 100], ['r = ∫ f(x) dx', 200, 120], ['where the prior measures the relative importance.', 60, 138]])
  const [{ lines: [l] }] = await enclose(file, [{ page: 1, lines: [{ x0: 200 / W, x1: 265 / W, y0: 112.4 / H, y1: 122.4 / H }] }])
  assert.ok(l.y1 * H > 129 && l.y1 * H < 132 && l.y0 * H > 100, `${l.y0 * H} ${l.y1 * H}`)
  // 下一行顶着边的字，不顺着它往下
  const list = printed([['Physics, Zurich', 60, 100], ['Research, Cambridge', 60, 108]])
  const [{ lines: [m] }] = await enclose(list, [{ page: 1, lines: [{ x0: 60 / W, x1: 135 / W, y0: 92.4 / H, y1: 103 / H }] }])
  assert.ok(m.y1 * H < 104, String(m.y1 * H))
})

test('另起一行的公式框到一栏的两边；旁边有别的字的只框自己', async () => {
  const rows = (own: [string, number, number][]): [string, number, number][] => [['The words of a paragraph reach from one side to the other side.', 60, 100], ['They do so on every line of it, up to the last line of them all.', 60, 112], ['And there are more than two such lines on the page to look at..', 60, 124], ...own]
  const box = (x: number) => ({ x0: x / W, x1: (x + 45) / W, y0: 150 / H, y1: 164 / H })
  const wide = async (file: any, page: number, x: number) => (await lined(file, [{ page, lines: [box(x)] }]))[0].lines.flatMap((l) => [Math.round(l.x0 * 100), Math.round(l.x1 * 100)])
  const file = printed(rows([['a + b = c', 200, 160]]), rows([['a + b = c', 200, 160], ['beside', 100, 160]]))
  assert.deepEqual([await wide(file, 1, 200), await wide(file, 2, 200)], [[10, 64], [33, 41]])
  // 左边的邻行往框里伸进来一点，照样框满，上面收到它为止
  const close = printed(rows([['a + b = c', 200, 160], ['beside', 100, 151]]))
  assert.deepEqual(await wide(close, 1, 200), [10, 64])
  const [{ lines: [l] }] = await lined(close, [{ page: 1, lines: [box(200)] }])
  assert.ok(l.y0 * H >= 151 && l.y0 * H < 154 && Math.abs(l.y1 * H - 164) < 0.1, `${l.y0 * H} ${l.y1 * H}`)
  // 两栏各占各的
  const column = (x: number) => [100, 112, 124, 136, 190, 202, 214, 226].map((y): [string, number, number] => ['a line of this column goes to its very right end', x, y])
  const two = printed([...column(48), ...column(312), ['a + b = c', 150, 160], ['c = d + e', 400, 160]])
  assert.deepEqual([await wide(two, 1, 150), await wide(two, 1, 400)], [[8, 48], [52, 92]])
})

test('接到下一页的一句：页脚的注、页码和页眉都不算', () => {
  const page = (n: number, ...rows: [string, number, number][]): [string, number, number][] => [['A Short Title', 200, 30], ...rows, [String(n), 300, 780]]
  const it = index(
    page(1, ['The walls are thin. The heat that enters through the', 60, 700], ['1 Measured with a thermometer that was calibrated in March.', 60, 750]),
    page(2, ['window is lost during the night. The floor stays cold.', 60, 60]),
    page(3, ['Another page has some other words of its own.', 60, 60])
  )
  const source = 'The walls are thin.\\footnote{Measured with a thermometer that was calibrated in March.} The heat that enters through the window is lost during the night. The floor stays cold.'
  assert.deepEqual(between(it, source, 'The heat that enters through the window is lost during the night.'), [[1, 60 + 20 * 5, 60 + 52 * 5, 692], [2, 60, 60 + 32 * 5, 52]])
})

test('另写的脚注不打断正文跨页的一句', () => {
  const note = 'See the separate report for the full record of local temperatures in March.'
  const it = index([['We recorded daily', 60, 680], ['7 ' + note, 60, 710]], [['temperatures at three stations.', 60, 80]])
  const text = 'We recorded daily temperatures at three stations.'
  assert.deepEqual(between(it, `\\footnotetext[7]{${note}} ${text}`, text), [[1, 60, 145, 672], [2, 60, 215, 72]])
})

test('另写的脚注里的短语，只用这条注的上下文', () => {
  const note = 'Please send further questions about this study to the listed authors.'
  const body = 'Our study compares two groups of houses in the same town.'
  const it = index([[body, 60, 100], ['1 ' + note, 60, 710]])
  assert.deepEqual(between(it, `\\footnotetext{${note}} ${body}`, 'further questions'), [[1, 130, 215, 702]])
})

test('脚注开头手写的上标运算符，单独改也框得住', () => {
  const note = 'Both authors contributed equally to the design of the study and the analysis.'
  const it = index([['∗' + note, 60, 710]])
  const source = `\\footnote{$^\\ast$${note}}`
  assert.deepEqual(between(it, source, '$^\\ast$'), [[1, 60, 65, 702]])
  assert.deepEqual(between(it, source, '$^\\ast$Both authors'), [[1, 60, 125, 702]])
})

test('前后两条公式，后一条开头的运算符不归前一条', () => {
  const before = 'The following inequalities describe our three sets of samples.'
  const after = 'These examples all satisfy the conditions outlined in this section.'
  const it = index([[before, 60, 90], ['X ≥ 5', 150, 110], [after, 60, 130]])
  assert.deepEqual(between(it, before + '\n$X$ $\\ge 5$\n' + after, '$X$'), [[1, 150, 155, 102]])
})

test('公式里的集合名认不出时，按关系符找到整条公式', () => {
  const math = '\\[\\first \\subseteq \\second \\subseteq \\third.\\]'
  const after = 'These examples all satisfy the conditions outlined in this section.'
  const it = index([['AAA ⊆ BBB ⊆ CCC.', 150, 110], [after, 60, 130]])
  assert.deepEqual(between(it, math + ' ' + after, math), [[1, 150, 230, 102]])
})

test('改动只含一个词的一部分，按字截取两头', () => {
  const source = 'The central heating system in this house needs repairs before winter.'
  const it = index([[source, 60, 100]])
  assert.deepEqual(between(it, source, 'ing system'), [[1, 140, 190, 92]])
  assert.deepEqual(between(it, source, 'ing'), [[1, 140, 155, 92]])
  assert.deepEqual(between(it, source, 'heat'), [[1, 120, 140, 92]])
})

test('自动印的编号不归这一段：条目、脚注、定理、公式', () => {
  const it = index([
    ['Some text is here for a start.', 60, 100],
    ['Lemma 3. Every bounded path has an end.', 60, 130],
    ['1. Take the shortest path and remove it.', 60, 160],
    ['2. Repeat until no path is left.', 60, 172],
    ['a + b = c (7)', 200, 200]
  ])
  const source = 'Some text is here for a start.\n\\begin{lemma}\nEvery bounded path has an end.\n\\end{lemma}\n\\begin{enumerate}\n\\item Take the shortest path and remove it.\n\\item Repeat until no path is left.\n\\end{enumerate}\n\\begin{equation}\na + b = c\n\\end{equation}'
  assert.deepEqual(between(it, source, 'Every bounded path has an end.'), [[1, 60 + 9 * 5, 60 + 39 * 5, 122]])
  assert.deepEqual(between(it, source, 'Repeat until no path is left.'), [[1, 60 + 3 * 5, 60 + 32 * 5, 164]])
  assert.deepEqual(between(it, source, 'a + b = c'), [[1, 200, 200 + 9 * 5, 192]])
})

test('几条写法一样的条目，各找各的：两三个一样的词不拿来定位置', () => {
  const rows = [
    '1. down(t(i, 1)) = up(t(i, M)) for all 1 < i < N,',
    '2. left(t(1, j)) = right(t(N, j)) for all 1 < j < M,',
    '3. right(t(i, j)) = left(t(i + 1, j)) for all 1 < i < N and 1 < j < M, and',
    '4. up(t(i, j)) = down(t(i, j + 1)) for all 1 < i < N and 1 < j < M.'
  ]
  const it = index([['We look for a function such that', 60, 100], ...rows.map((s, k): [string, number, number] => [s, 80, 120 + 12 * k]), ['A configuration of tiles is a candidate for the function.', 60, 176]])
  const items = ['$down(t(i,1)) = up(t(i,M))$ for all $1 < i < N$,', '$left(t(1,j)) = right(t(N,j))$ for all $1 < j < M$,', '$right(t(i,j)) = left(t(i+1,j))$ for all $1 < i < N$ and $1 < j < M$, and', '$up(t(i,j)) = down(t(i,j+1))$ for all $1 < i < N$ and $1 < j < M$.']
  const source = `We look for a function such that\n\\begin{enumerate}\n${items.map((s) => `\\item ${s}\n`).join('')}\\end{enumerate}\nA configuration of tiles is a candidate for the function.`
  assert.deepEqual(items.map((s) => between(it, source, s)), rows.map((s, k) => [[1, 80 + 3 * 5, 80 + s.length * 5, 112 + 12 * k]]))
})

test('命令印出来的一段不在源码里，也和这一句同样开头：不从那里框起', () => {
  const it = index([
    ['Proof of the corollary', 60, 100],
    ['Corollary 4. For any desired level b in the unit interval, define c = inf b.', 60, 120],
    ['Then the bound is valid for any b > c.', 60, 132],
    ['Proof. For any b > c, P(L < b) > q. Substitution into (28) provides the desired result.', 60, 152]
  ])
  const source = '\\subsection*{Proof of the corollary}\n\\again\n\\begin{proof}\nFor any $b > c$, $P(L < b) > q$. Substitution into \\eqref{a} provides the desired result.\n\\end{proof}'
  assert.deepEqual(between(it, source, 'For any $b > c$, $P(L < b) > q$. Substitution into'), [[1, 60 + 7 * 5, 60 + 53 * 5, 144]])
})

test('编号开头的一条，编号是它的，前面的圆点不是；挨着的两处引文各是各的', () => {
  const it = index([['These results read as follows:', 60, 100], ['• (42) states that the risk is low, and', 80, 120], ['• Lee and Park (2019) and Kim and Cho (2021) also use the same units.', 80, 132], ['Therefore the claim holds.', 60, 150]])
  const source = 'These results read as follows:\n\\begin{itemize}\n\\item \\eqref{risk} states that the risk is low, and\n\\item \\cite{lee} and \\cite{kim} also use the same units.\n\\end{itemize}\nTherefore the claim holds.'
  assert.deepEqual(between(it, source, '\\eqref{risk} states that the risk is low, and'), [[1, 80 + 2 * 5, 80 + 39 * 5, 112]])
  assert.deepEqual(between(it, source, '\\cite{kim} also use the same units.'), [[1, 80 + 26 * 5, 80 + 69 * 5, 124]])
})

test('公式末尾认不出的符号后面紧接着引文：符号归公式，引文不算', () => {
  const it = index([['The loss is normalized by the limit L∞ [35]. A linear relation follows.', 60, 100]])
  const source = 'The loss is normalized by the limit $L_{\\infty}$~\\cite{laws}. A linear relation follows.'
  assert.deepEqual(between(it, source, 'by the limit $L_{\\infty}$'), [[1, 60 + 23 * 5, 60 + 38 * 5, 92]])
})

test('引文开头、引文收尾的脚注：两头的引文都框在里面，编号和下一条脚注不算', () => {
  const it = index([
    ['We follow the usual definition of the comparison group.7 It is simple.8', 60, 100],
    ['The rest of the page goes on with the estimator.', 60, 112],
    ['7Lee and Park (2019) and Kim and Cho (2021) also use the same units, as in [8]', 60, 700],
    ['8A partial exception is [40], but it does not apply to this case.', 60, 712]
  ])
  const source = 'We follow the usual definition of the comparison group.\\footnote{\\cite{lee} and \\cite{kim} also use the same units, as in \\cite{ho}} It is simple.\\footnote{A partial exception is \\cite{may}, but it does not apply to this case.}\nThe rest of the page goes on with the estimator.'
  assert.deepEqual(between(it, source, '\\cite{lee} and \\cite{kim} also use the same units, as in \\cite{ho}'), [[1, 60 + 5, 60 + 78 * 5, 692]])
})

test('小字脚注以引文起头，不从隔开的正文末行读起', async () => {
  const at = (str: string, x: number, y: number, size: number) => ({ str, transform: [size, 0, 0, size, x, H - y], width: str.length * size / 2, height: size, hasEOL: false, fontName: 'body' })
  const text = ' report the same estimate for all years.'
  const items = [at('The final group contains', 60, 680, 10), at('3', 60, 699, 6), at('Lee et al. [4]' + text, 63, 702, 8)]
  const it = await TextIndex.build({ getPage: async () => ({ view: [0, 0, W, H], getTextContent: async () => ({ items }) }) } as any, [[W, H]])
  const note = '\\citet{lee}' + text
  assert.deepEqual(between(it, '\\footnotetext{' + note + '}', note), [[1, 63, 63 + 4 * (14 + text.length), 696]])
})

test('全文里到处都有的两三个词，照前后的文字找到是哪一处', () => {
  const it = index([['In this case we stop early. The budget is spent.', 60, 100], ['When the budget is large, in this case we go on.', 60, 300]])
  const source = 'In this case we stop early. The budget is spent.\n\nWhen the budget is large, in this case we go on.'
  assert.deepEqual(between(it, source, 'in this case'), [[1, 60 + 26 * 5, 60 + 38 * 5, 292]])
})

test('行末的连字符：别处连着写的接成一个词，别处带着连字符的留着', () => {
  const it = index([
    ['The transformer reads a well-known text. A trans-', 60, 100],
    ['former is large. This is a well-', 60, 112],
    ['known fact. The end of the page is here.', 60, 124]
  ])
  const source = 'The transformer reads a well-known text. A transformer is large. This is a well-known fact. The end of the page is here.'
  assert.deepEqual(between(it, source, 'A transformer is large.'), [[1, 60 + 41 * 5, 60 + 49 * 5, 92], [1, 60, 60 + 16 * 5, 104]])
  assert.ok(it.pages[0].text.includes('transformer is large') && it.pages[0].text.includes('well-known fact'))
})

test('只选中半个词，在另一版里也只画那一半', () => {
  const [old, now] = [index([['The untested method is described here in full.', 60, 100]]), index([['First of all, the untested method is described here in full.', 60, 100]])]
  const at = [{ page: 1, lines: [{ x0: (60 + 6 * 5) / W, x1: (60 + 19 * 5) / W, y0: 92 / H, y1: 102 / H }] }]
  assert.deepEqual((now.same(['tested', 'method'], old, at) ?? []).flatMap((r) => r.lines.map((l) => [Math.round(l.x0 * W), Math.round(l.x1 * W)])), [[60 + 20 * 5, 60 + 33 * 5]])
})

test('段落绕着旁边的表排：框跟着窄下来，不盖住表', () => {
  const lines = [0.5, 0.5, 0.5, 0.5, 0.9, 0.9, 0.9, 0.9].map((x1, i) => ({ x0: 0.1, x1, y0: 0.1 + 0.015 * i, y1: 0.112 + 0.015 * i }))
  const path = outline({ page: 1, lines }, [W, H])
  const at = [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [+m[1], +m[2]])
  assert.equal(path.split('M').length, 2)
  assert.deepEqual([...new Set(at.filter(([, y]) => y < 0.155 * H).map(([x]) => x))].filter((x) => x > 0.51 * W), [], path)
})

test('大号符号的字体里只有号码的，换成它印的符号；写明了是什么字的照原样', async () => {
  // 两种字体印的都是 (∑)，一种读出来是号码，一种读出来就是它们
  const fonts: Record<string, string> = { bare: '\x10X\x11', named: '(∑)' }
  const { OPS } = pdfjsLib
  const page = (...names: string[]) => ({
    streamTextContent: () => new ReadableStream({ start: (c) => (c.enqueue({ items: names.map((fontName) => ({ str: fonts[fontName] ?? 'XZb', fontName })), styles: Object.fromEntries(names.map((n) => [n, n in fonts ? { ascent: 0.04, descent: -2.96 } : { ascent: 0.7, descent: -0.2 }])) }), c.close()) }),
    getOperatorList: async () => ({ fnArray: names.flatMap(() => [OPS.setFont, OPS.showText]), argsArray: names.flatMap((n) => [[n, 10], [[...(fonts[n] ?? 'XZb')].map((unicode, k) => ({ unicode, originalCharCode: (fonts[n] ? fonts.bare : 'XZb').charCodeAt(k) }))]]) })
  })
  const known = new Map()
  const read = async (...names: string[]) => (await new Response((legible(page(...names) as any, known) as any).streamTextContent({}).pipeThrough(new TransformStream({ transform: (some: any, out) => out.enqueue(new TextEncoder().encode(some.items.map((it: any) => it.str).join(' '))) }))).text())
  assert.equal(await read('named', 'body', 'bare'), '(∑) XZb (∑)')
  assert.equal(await read('bare', 'named'), '(∑) (∑)')
  assert.equal(tidy('so that |ˆf (x)|'), 'so that |f\u0302 (x)|')
})

test('只划掉删去的词：词自己的连字符断在行末，前后两截都还留着', async () => {
  const rows: [string, number][] = [['Every mask was drawn by hand, but this process is time-', 100], ['consuming, labor-intensive, and it often needs an expert.', 112]]
  const items = rows.map(([str, y]) => ({ str, transform: [10, 0, 0, 10, 60, H - y], width: str.length * 5, height: 10, hasEOL: true, fontName: 'body' }))
  const it = await TextIndex.build({ getPage: async () => ({ view: [0, 0, W, H], getTextContent: async () => ({ items }) }) } as any, [[W, H]])
  assert.ok(it.words.includes('timeconsuming'), String(it.words))
  const print = 'Every mask was drawn by hand, but this process is time-consuming, labor-intensive, and it often needs an expert.'
  const c = { id: 'c', file: 'main.tex', original: 'Every mask was drawn by hand, but this process is time-consuming and it often needs an expert.', candidates: [print], chosen: 0 }
  const rs = await addedIn(c as any, { index: Promise.resolve(it) } as any, it.findTex(print)!)
  const struck = rs.flatMap((r) => r.lines.map((l) => rows.find(([, y]) => Math.abs(l.y0 * H + 7.6 - y) < 3)![0].slice(Math.round((l.x0 * W - 60) / 5), Math.round((l.x1 * W - 60) / 5))))
  assert.deepEqual(struck, [', labor-intensive,'])
})

test('同行两处措辞一样，删字和添字都认框里的那一处', async () => {
  const text = 'prices near the port'
  const file = printed([[text, 60, 100], [text, 320, 100]])
  const it = await file.index
  const c = { id: 'repeat', file: 'main.tex', original: text, candidates: ['prices near the'], chosen: 0 } as any
  for (const i of [0, 4]) {
    const at = it.strip(it.edge(i), it.edge(i + 3, true))
    const expected = it.strip(it.edge(i + 3), it.edge(i + 3, true))
    assert.deepEqual((await marked(c, file, at)).cuts, expected)
    assert.deepEqual(await addedIn({ ...c, original: c.candidates[0], candidates: [text] }, file, at), expected)
  }
})

test('换行处的框从第一个字母中间起，仍认得行末那个词', async () => {
  const file = printed([['average change in prices and average', 60, 100], ['change in prices', 60, 112]])
  const it = await file.index
  const at = it.strip(it.edge(5), it.edge(8, true))
  at[0].lines[0].x0 += 4 / W
  const c = { file: 'main.tex', original: 'change in prices', candidates: ['average change in prices'], chosen: 0 } as any
  assert.deepEqual(await addedIn(c, file, at), it.strip(it.edge(5), it.edge(5, true)))
})

test('删去和留着原文是两回事，标记不混用', async () => {
  const at = [{ page: 1, lines: [{ x0: 0.1, x1: 0.5, y0: 0.1, y1: 0.12 }] }]
  const c: any = { id: 'c', file: 'main.tex', original: 'This sentence can go.', candidates: ['', 'This can go.'], chosen: 0 }
  const file: any = {}
  assert.deepEqual((await marked(c, file, at)).cuts, at)
  assert.ok(markAt(c, file, at))
  assert.equal(markAt({ ...c, chosen: -1 }, file, at), undefined)
})

/** 印好的一页，每行 [文字, x, 基线, 字体, 字号]；一行可以由几截拼成。 */
const typed = async (rows: [string, number, number, string, number?][], tex: string, said: { text: string; styled: boolean }[], columns = false, cut = 0) => {
  const out = { text: '', item: [] as number[], at: [] as number[], items: [] as any[] }
  rows.forEach(([str, x, y, font, size = 10], id) => {
    out.items.push({ str, x: x / W, y: (y - 0.76 * size) / H, w: (str.length * size) / 2 / W, h: size / H, em: size / 2, font })
    for (let k = 0; k < str.length; k++) out.item.push(id), out.at.push(k)
    const joined = rows[id + 1]?.[2] === y
    out.text += str + (joined ? '' : '\n')
    if (!joined) out.item.push(-1), out.at.push(0)
  })
  const it = new TextIndex([out])
  const names = new Map(rows.map((r) => [r[3], { name: r[3] }]))
  const doc = { getPage: async () => ({ getOperatorList: async () => {}, commonObjs: names }) }
  return (await typeOf({ index: Promise.resolve(it), doc, face: 'serif', edges: [{ left: 0.1, right: 0.9, columns }] } as any, (it.findTex(tex) ?? it.find([tex.toLowerCase()]))!.map((r) => ({ ...r, lines: r.lines.map((l) => ({ ...l, x0: l.x0 + cut / W })) })), said)).look
}
const plain = (text: string) => ({ text, styled: false })
const body: [string, number, number, string][] = [300, 312, 324, 336].map((y) => ['Words of the text run from one side of the page to the other side of it, line by line.', 60, y, 'CMR10'])

test('粗体的开头不把后面的字也变粗', async () => {
  const lead = 'Samples drawn from the model at a high resolution.'
  const rows: [string, number, number, string][] = [[lead, 60, 100, 'CMBX10'], [' We show', 60 + 5 * lead.length, 100, 'CMR10'], ...body]
  assert.equal(await typed(rows, `\\textbf{${lead}} We show`, [{ text: lead, styled: true }, plain(' We show')]), '')
  // 整句都是粗的标题，源码里没有写，就是粗的
  assert.equal(await typed([[lead, 60, 100, 'CMBX10'], ...body], lead, [plain(lead)]), 'tb')
})

test('印成大写的标题：大小一样的是大写，头一个字母大的是小型大写', async () => {
  const title = 'Quantum memories below'
  assert.equal(await typed([['QUANTUM MEMORIES BELOW', 60, 100, 'CMR10'], ...body], title, [plain(title)]), 'tk')
  const small: [string, number, number, string, number?][] = [['Q', 60, 100, 'CMR10', 12], ['UANTUM MEMORIES BELOW', 66, 100, 'CMR10', 9], ...body]
  assert.equal(await typed(small, title, [plain(title)]), 'tc')
  // 本来就写成大写的缩写不算
  assert.equal(await typed([['GPT AND LLAMA', 60, 100, 'CMR10'], ...body], 'GPT AND LLAMA', [plain('GPT AND LLAMA')]), '')
  // 源码里就是大写的标题，看别处同样的字：后面跟着小一号的大写，就是小型大写；一行没有完的缩写不算
  const heads: [string, number, number, string, number?][] = [['R', 60, 200, 'CMR10', 12], ['ESULTS', 66, 200, 'CMR10', 9], ...body]
  assert.equal(await typed([['ACKNOWLEDGMENT', 60, 100, 'CMR10', 12], ...heads], 'ACKNOWLEDGMENT', [plain('ACKNOWLEDGMENT')]), 'tc')
  assert.equal(await typed([['GPT AND LLAMA', 60, 100, 'CMR10', 12], [' are models.', 140, 100, 'CMR10', 12], ...heads], 'GPT AND LLAMA', [plain('GPT AND LLAMA')]), '')
})

test('几行都对着同一条中线的标题是居中的，两边估不准时也一样', async () => {
  const title = 'Autoregressive modeling of images: scalable generation by predicting the next scale'
  const rows: [string, number, number, string][] = [['Autoregressive modeling of images: scalable generation by', 160, 100, 'CMR10'], ['predicting the next scale', 240, 112, 'CMR10'], ['Some One', 60, 160, 'CMR10']]
  assert.equal(await typed(rows, title, [plain(title)]), 'tm')
})

test('缩小了或没有排完的，算放不下', () => {
  const block = (ratio: number, clipped = false): any => ({ ratio, clipped })
  assert.deepEqual([[block(1)], [block(0.92)], [block(0.8)], [block(1), block(1, true)]].map(tight), [false, false, true, true])
})

test('新 PDF 上认不得的地方，不能算对上了', () => {
  assert.ok(!agrees([plain('prices fall '), null], [...'pricesfall'].map((c) => ({ c, font: 'R' }))))
})

test('编号和标题印成一截、框偏了一点，也认得出标题的样子', async () => {
  const rows: [string, number, number, string][] = [['E. Conclusion', 60, 100, 'CMTI10'], ...body]
  assert.equal(await typed(rows, 'Conclusion', [plain('Conclusion')], false, 4), 'ti')
  // 编号连着标题的头一个字母：标题不是单独居中的一行
  const head: [string, number, number, string, number?][] = [['V. E', 250, 100, 'CMR10', 12], ['XPERIMENTS', 274, 100, 'CMR10', 9], ...body]
  assert.equal(await typed(head, 'Experiments', [plain('Experiments')]), 'tc')
})

test('换上的一段变高了：旁边空着就让地方，旁边有东西就缩小一点，不把它切开', () => {
  const box = (tall: number) => ({ page: 1, lines: [{ x0: 0.1, x1: 0.5, y0: 0.1, y1: 0.1 + tall }] })
  const file: any = { sizes: [[W, H]] }
  const figure = (tall: number, hemmed: boolean): any => ({ old: file, fresh: file, before: [box(0.1)], after: [box(tall)], room: [[0, 0]], foot: [hemmed ? null : { column: 0, foot: 0.2 }], text: { share: [[box(tall)]] } })
  const round = (x: number) => Math.round(x * 100) / 100
  assert.deepEqual([lacking(figure(0.11, false), 0), sizeIn(figure(0.11, false))].map(round), [8, 1])
  assert.deepEqual([lacking(figure(0.11, true), 0), sizeIn(figure(0.11, true))].map(round), [0, 0.91])
  // 缩到看不清也放不下的，不算放得下
  assert.equal(sizeIn(figure(0.15, true)), 0)
})
test('在原处排字时，认不出的引文、编号和命令都要看新版', async () => {
  const read = async (s: string, refs = {}) => {
    const file: any = { docId: 'd', sha: 's', index: Promise.resolve(index([])) }
    shellWindow.api = { numbers: async () => ({ texts: {}, numbers: { refs, cites: {} } }) }
    await learn(file)
    return sayings({ original: s + ' grew.', candidates: [s + ' fell.'], chosen: 0 } as any, file)
  }
  for (const s of ['\\citet{tree}', '\\ref{fig:a}', '\\unknown{Sales}']) assert.ok((await read(s)).includes(null), s)
  // 换上新版之前，原处也不露出命令的名字
  assert.doesNotMatch(render('We chose \\unknown{Sales}.').filter((x) => x !== null).map(html).join(''), /unknown/)
  const said = await read('\\ref{fig:a}', { 'fig:a': { n: '2' } })
  assert.ok(!said.includes(null))
  assert.equal(runsOf(said).map((x) => x.text).join(''), '2 fell.')
})

test('标题相同的图和表各用自己的编号，标题里的字体和公式照页面读', () => {
  const it = index([['Figure 2. Visits over time', 60, 100], ['Table 1. Visits over time', 60, 160], ['Table A.2: Effects of size on hours', 60, 220]])
  const figure = { kind: 'figure', tex: '\\textbf{Visits} over time' }
  const table = { ...figure, kind: 'table' }
  const hours = { kind: 'table', tex: 'Effects of size on $h$ hours' }
  for (const all of [[figure, table, hours], [hours, table, figure]]) {
    const numbers = numbersIn(all, it)
    assert.equal(numbers.get({ ...figure }), 'Figure 2')
    assert.equal(numbers.get({ ...table }), 'Table 1')
    assert.equal(numbers.get({ ...hours }), 'Table A.2')
  }
})

test('作者姓名后面连着单位编号，不跳到后面的同名处或摘要', async () => {
  const file = printed([['A short title', 160, 80], ['Ann Bell1 and Leo Park2', 170, 120], ['Abstract', 200, 180]], [['Leo Park wrote the code.', 50, 200]])
  const index = await file.index
  for (const original of ['Leo Park', '\\author{Leo Park}']) {
    const source = original.startsWith('\\') ? original : '\\author{Ann Bell$^1$ and Leo Park$^2$}'
    const c = { id: 'c', file: 'a.tex', offset: source.indexOf(original), original, candidates: ['Lee Park'], chosen: 0, annotationIds: [] }
    const v = { id: 'b', parentId: 'a', changes: [c], request: [] }
    shellWindow.api.readSource = async () => source
    shellWindow.api.sourceRects = async () => [{ page: 1, x: 0.3, y: 0.21, w: 0.3, h: 0.02 }]
    const at = await locateChange({ id: 'd', versions: [{ id: 'a', pdf: 'a.pdf', request: [] }, v] } as any, v as any, c as any, file, 'old', false)
    assert.deepEqual(at.map((r) => [r.page, index.read(r)]), [[1, 'Leo Park2']])
    assert.equal(Math.round(at[0].lines[0].x1 * W), 170 + 'Ann Bell1 and Leo Park'.length * 5)
  }
})

test('姓名、合用或新增的单位各框各的，署名顺序和单位顺序不同也不带进摘要', async () => {
  const name = '\\author{Ari Snow}\\affiliation{West Hill College}'
  for (const school of ['East Bay Institute', 'New Lake University']) {
    const text = name + '\n\\author[0000-0000]{Jo Reed}\\affiliation{' + school + '}'
    const who = school.startsWith('East') ? 'Jo Reed1' : 'Jo Reed3'
    const file = printed([['Ada Grey1, Ari Snow2 and ' + who, 60, 100], ['1East Bay Institute', 60, 120], ['2West Hill College', 60, 134], ['3New Lake University', 60, 148], ['Submitted for publication', 60, 170], ['Abstract', 60, 190]])
    const c = { id: 'by', file: 'a.tex', offset: 0, original: name, candidates: [text], chosen: 0, annotationIds: [] }
    const v = { id: 'b', parentId: 'a', changes: [c], request: [] }
    shellWindow.api.readSource = async () => text
    shellWindow.api.sourceRects = async () => [{ page: 1, x: 0.1, y: 0.2, w: 0.45, h: 0.05 }]
    const rs = await locateChange({ id: 'd', versions: [v] } as any, v as any, c as any, file, 'new', false, false, true)
    const it = await file.index
    assert.deepEqual(rs.map((r) => it.read(r)), ['Ari Snow2', who, ...(school.startsWith('East') ? ['1East Bay Institute', '2West Hill College'] : ['2West Hill College', '3New Lake University'])])
  }
})

test('分栏的署名和页脚的单位分开框，重音符、上标和紧接的下一行不截断姓名', async () => {
  const { author } = await import('../src/renderer/authors')
  const it = index([['Eva M¨uller', 60, 100], ['Jo Reed', 280, 100], ['Abstract', 60, 140], ['East Bay College', 60, 700]])
  for (const text of ['\\author{Eva Müller\\thanks{East Bay College}\\and Jo Reed}', '\\author{\\IEEEauthorblockN{Eva Müller}\\IEEEauthorblockA{East Bay College}\\And\\IEEEauthorblockN{Jo Reed}}']) {
    const rs = author(it, text, 0, text)!
    assert.deepEqual(rs.map((r) => it.read(r)), ['Eva M uller', 'Jo Reed', 'East Bay College'])
    assert.ok(rs.every((r) => r.lines.length === 1))
  }
})

test('末位作者删掉后标在上一位姓名后，不在摘要里找接续处', async () => {
  const { authorSeam } = await import('../src/renderer/authors')
  const it = index([['Ari Snow1', 60, 100], ['1West Hill College', 60, 130], ['Abstract', 60, 180]])
  const kept = '\\author[1]{Ari Snow}\\affil[1]{West Hill College}'
  const [r] = authorSeam(it, kept + '\\begin{abstract}', kept.length)
  assert.equal(Math.round(r.lines[0].y0 * H), 92)
  assert.ok(r.lines[0].x0 * W > 95)
})

test('只改居中标题的一部分，首行位置没变也要把两行一起居中', async () => {
  const { recenter } = await import('../src/renderer/proof')
  const file = printed([['A Study of the Cost', 250, 80], ['of Noise', 280, 96]])
  const index = await file.index
  const lines = index.find(['a', 'study', 'of', 'the', 'cost', 'of', 'noise'])[0].lines
  const p = { kind: 'heading', centered: true, parts: [{ page: 1, left: 0.1, lines }], size: 14, pitch: 16 }
  const text = { pair: { old: [p], fresh: [p] }, own: index.find(['cost', 'of', 'noise']) }
  const figure = { old: file, fresh: file, text } as any
  assert.ok(await recenter(figure, 'Benefit of Noise', 'tb'))
  assert.ok(!(await recenter(figure, 'Benefit of Noise', 'tb tm')))
})

test('一段里有两条注，只改第二条时，两版都只框第二条，原处只排注里的字', async () => {
  for (const cmd of ['footnote', 'footnotetext[2]', 'thanks']) {
    const body = 'We saw the river'
    const note = 'The north bank remained closed.'
    const s = body + '\\footnote{First note.} in winter.\\' + cmd + '{' + note + '} Then we went home.'
    const next = s.replace('north', 'south')
    const rows = (text: string): Row[][] => [[[body + '1 in winter.2 Then we went home.', 60, 100], ['1First note.', 60, 680], ['2' + text, 60, 700]]]
    for (const side of ['old', 'new'] as const) {
      const text = side === 'old' ? note : note.replace('north', 'south')
      assert.deepEqual(rowsOf(await place(rows(text), s, () => [], s, next, side)), [[1, 692]], cmd)
    }
    const c = { file: 'p.tex', original: s, candidates: [next], chosen: 0 } as any
    assert.equal(runsOf(sayings(c, {} as any)).map((r) => r.text).join(''), note.replace('north', 'south'))
  }
})

test('正文和脚注一起改，两处各框各的，脚注可以续到下一页', async () => {
  const old = 'We crossed the river in March.\\footnote{The path was closed during the storm and opened again in April.}'
  const next = old.replace('March', 'May').replace('April', 'June')
  for (const side of ['old', 'new'] as const) {
    const pages: Row[][] = [
      [['We crossed the river in ' + (side === 'old' ? 'March' : 'May') + '.3', 60, 100], ['Other unrelated text appears below the sentence.', 60, 200], ['3The path was closed during the storm', 60, 712]],
      [['The discussion continues on the next page.', 60, 100], ['and opened again in ' + (side === 'old' ? 'April' : 'June') + '.', 60, 690]]
    ]
    assert.deepEqual(rowsOf(await place(pages, old, () => [], old, next, side)), [[1, 92], [1, 704], [2, 682]])
  }
})

test('同一原文换方案要重新选框，单改正文保留上标，两处改字各自标，连在词首的编号不标', async () => {
  const original = 'Rain fell in spring.\\footnote{Heavy snow fell in April.}'
  const body = original.replace('spring', 'summer')
  const both = body.replace('Heavy', 'Light')
  const c: any = { id: 'season', file: 'p.tex', offset: 0, original, candidates: [original.replace('Heavy ', ''), body, both], chosen: 0, annotationIds: [] }
  const v: any = { id: 'next', parentId: 'base', changes: [c], request: [] }
  const doc: any = { versions: [{ id: 'base', pdf: 'base.pdf' }, v] }
  const pdf = (s: string, t: string) => printed([['Rain fell in ' + s + '.4', 60, 100], ['4' + t + ' snow fell in April.', 60, 710]])
  const old = pdf('spring', 'Heavy')
  const fresh = pdf('summer', 'Light')
  shellWindow.api = { sourceRects: async () => [], readSource: async (_: string, id: string) => id === 'base' ? original : both }
  const note = await placed(doc, v, c, old, 'old', false)
  assert.equal(Math.round(note[0].lines[0].y0 * H), 702)
  const cut = (await marked(c, old, note)).cuts
  assert.deepEqual(cut.flatMap((r) => r.lines.map((l) => [Math.round(l.x0 * W), Math.round(l.x1 * W)])), [[65, 90]])
  c.chosen = 1
  const sentence = await placed(doc, v, c, old, 'old', false)
  assert.equal(Math.round(sentence[0].lines[0].y0 * H), 92)
  assert.ok((await marked(c, old, sentence)).crop)
  c.chosen = 2
  const at = await placed(doc, v, c, fresh, 'new', false)
  const ink = await addedIn(c, fresh, at)
  assert.deepEqual(ink.flatMap((r) => r.lines.map((l) => [Math.round(l.x0 * W), Math.round(l.x1 * W), Math.round(l.y0 * H)])), [[125, 155, 92], [65, 90, 702]])
})

test('在已有脚注前增删一条，先去增删的那条，下一条只换编号', async () => {
  const one = 'The paths crossed in May. Then it rained.\\footnote{Rain continued overnight.}'
  const two = one.replace('May.', 'May.\\footnote{See the map.}')
  const rows: Row[][] = [[['The paths crossed in May.1 Then it rained.2', 60, 100], ['1See the map.', 60, 680], ['2Rain continued overnight.', 60, 700]]]
  assert.deepEqual(rowsOf(await place(rows, one, () => [], one, two, 'new')), [[1, 672], [1, 92]])
  assert.deepEqual(rowsOf(await place(rows, two, () => [], two, one)), [[1, 672], [1, 92]])
})

test('正文与页脚同时改，注里的引言标到原网址之前，页脚编号也不染色', async () => {
  const url = 'https://example.org/long/path'
  const original = 'Rivers rise in spring.\\footnote{\\url{' + url + '}}'
  const next = original.replace('spring', 'summer').replace('\\url', 'See also: \\url')
  const c: any = { id: 'link', file: 'p.tex', offset: 0, original, candidates: [next], chosen: 0, annotationIds: [] }
  const v: any = { id: 'v', request: [], changes: [c] }
  const file = printed([['Rivers rise in summer.7', 60, 100], ['7See also: ' + url, 60, 690]])
  shellWindow.api = { sourceRects: async () => [], readSource: async () => next }
  const regions = await locateChange({ id: 'd' } as any, v, c, file, 'new', false)
  const ink = await addedIn(c, file, regions)
  const lines = ink.flatMap((r) => r.lines).filter((l) => l.y0 > 0.8)
  assert.deepEqual(lines.map((l) => [Math.round(l.x0 * W), Math.round(l.x1 * W)]), [[65, 110]])
})

test('只改带单位上标的作者名，框住作者栏，页脚的致谢照旧', async () => {
  const names = 'Ana Lee$^{1,2}$, Bo Li$^2$, Eve Roy$^1$, Jo Sun$^1$, Ali Fox$^2$\\thanks{Correspondence goes to the last author.}'
  const source = '\\author{' + names + '}'
  const rows: Row[][] = [[['Ana Lee1,2, Bo Li2, Eve Roy1, Jo Sun1, Ali Fox2*', 60, 90], ['*Correspondence goes to the last author.', 60, 720]]]
  assert.deepEqual(rowsOf(await place(rows, source, () => [], names, names.replace('Ana', 'Anna'))), [[1, 82]])
})

test('表格新列里的横线和改过的符号都标出来，原有的勾和数字前的负号不标', async () => {
  const { symbolMarks } = await import('../src/renderer/tables')
  const table = (rows: string[]) => index(rows.flatMap((row, i) => row.split(' ').map((s, k): [string, number, number] => [s, 60 + 70 * k, 80 + 12 * i])))
  const region = [{ page: 1, lines: [{ x0: 0, x1: 1, y0: 0, y1: 0.3 }] }]
  const was = table(['Site A B', 'North ✓ ✗', 'South ✓ ✓'])
  const marks = (rows: string[]) => {
    const { gone, added } = symbolMarks(was, region, table(rows), region)
    return [gone, added].map((rs) => rs.flatMap((r) => r.lines.map((l) => [Math.round(l.x0 * W), Math.round(l.y0 * H)])))
  }
  assert.deepEqual(marks(['Site A B Note', 'North ✓ ✗ –', 'South ✓ ✓ –']), [[], [[270, 84], [270, 96]]])
  assert.deepEqual(marks(['Site A Note B', 'North ✓ ✗ ✗', 'South ✓ ✓ ✓']), [[], [[200, 84], [200, 96]]])
  assert.deepEqual(marks(['Site A B', 'North ✓ ✓', 'South ★ ✓']), [[[200, 84], [130, 96]], [[200, 84], [130, 96]]])
  assert.deepEqual(marks(['Site A B', 'North ✓ ✗', 'South ✓ ✓']), [[], []])
  const signed = index([['A', 60, 80], ['−', 130, 80], ['2', 135, 80]])
  assert.deepEqual(symbolMarks(table(['A 2']), region, signed, region).added, [])
})

test('多了一位作者时只标新名字和新单位，早就印着的单位不标', async () => {
  const { newcomers } = await import('../src/renderer/authors')
  const page = (rows: [string, number][]) => printed(rows.map(([s, y]) => [s, 60, y]))
  const old = page([['Ana Lee1 and Bo Li2', 90], ['1North College, Oslo', 110], ['2South College, Rome', 122]])
  const fresh = page([['Ana Lee1 Bo Li2 and', 90], ['Eve Roy1', 102], ['1North College, Oslo', 122], ['2South College, Rome', 134], ['3West College, Bonn', 146]])
  const lines = [90, 102, 122, 146].map((y) => ({ page: 1, lines: [{ x0: 0.05, x1: 0.95, y0: (y - 8) / H, y1: (y + 3) / H }] }))
  const at = newcomers(await old.index, await fresh.index, lines.slice(1))
  assert.deepEqual(at, [lines[1], lines[3]])
})

test('新加的单位在行末断了词，两行都框上', async () => {
  const one = '\\icmlaffiliation{a}{North College, Oslo}'
  const two = one + '\n\\icmlaffiliation{b}{Lake Institution}'
  const rows: Row[][] = [[['Ana Lee1 Eve Roy2', 60, 90], ['1North College, Oslo 2Lake Institu-', 60, 700], ['tion. Correspondence to: Ana Lee.', 60, 712]]]
  assert.deepEqual(rowsOf(await place(rows, two, () => [], one, two, 'new')), [[1, 692], [1, 692], [1, 704]])
})
