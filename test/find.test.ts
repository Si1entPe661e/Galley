import assert from 'node:assert/strict'
import { test } from 'node:test'

// 只用到找字的部分；同一个文件里的 PDF 查看器载入时要问浏览器，给它一个什么都答应的空壳
const shell: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : shell), apply: () => shell })
/** 应用给界面的接口，用到哪个给哪个。 */
const shellWindow: any = { api: {} }
Object.assign(globalThis, { Worker: class {}, document: shell, window: new Proxy(shellWindow, { get: (t, k) => t[k] ?? shell }) })
const { TextIndex } = await import('../src/renderer/pdf')
const { locateChange } = await import('../src/renderer/locate')
const { addedIn } = await import('../src/renderer/marks')
const { agrees } = await import('../src/renderer/proof')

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
/** 框住的每一行：[左, 右, 顶]。 */
const found = (it: InstanceType<typeof TextIndex>, tex: string, whole = false) => (it.findTex(tex, undefined, whole) ?? []).flatMap((r) => r.lines.map((l) => [Math.round(l.x0 * W), Math.round(l.x1 * W), Math.round(l.y0 * H)]))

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

test('并排的两块，右边那块的左边界是它自己的开头', () => {
  const it = index([['Algorithm 1: Encoding', 60, 100], ['Algorithm 2: Decoding', 320, 100], ['A sentence that begins', 60, 140], ['here and goes on.', 175, 140]])
  const line = (x: number, y: number) => ({ x0: x / W, x1: (x + 40) / W, y0: (y - 7.6) / H, y1: (y + 2.4) / H })
  assert.equal(Math.round(it.beside(1, line(385, 100)) * W), 320)
  assert.equal(it.beside(1, line(175, 140)), 0)
})

/** 重新排的那份里各行的位置，和打开的那份差着几行；源码每行是一处。 */
const formulaAt = async (rows: [string, number, number][], source: string[], said: Record<number, [number, number][]>) => {
  const it = index(rows)
  const starts = source.map((_, i) => source.slice(0, i).join('\n').length + (i ? 1 : 0))
  const rects = (from: number, to: number) => source.flatMap((l, i) => (starts[i] < to && starts[i] + l.length > from ? (said[i] ?? []) : [])).map(([y, h]) => ({ page: 1, x: 60 / W, y: (y - 7.6) / H, w: 480 / W, h: h / H }))
  shellWindow.api = { sourceRects: async (_d: string, _v: string, _f: string, from: number, to: number) => rects(from, to), readSource: async () => source.join('\n') }
  const at = source.findIndex((l) => l.startsWith('\\['))
  const c = { id: 'c', file: 'main.tex', offset: starts[at], original: source[at], candidates: [source[at]], chosen: 0, annotationIds: [] }
  const v0 = { id: 'v0', parentId: null, pdf: 'a.pdf', request: [], changes: [] }
  const v1 = { id: 'v1', parentId: 'v0', pdf: null, request: [], changes: [c] }
  const file = { index: Promise.resolve(it), sizes: [[W, H]], edges: [], sha: 'x' }
  const found = await locateChange({ id: 'd', versions: [v0, v1] } as any, v1 as any, c as any, file as any, 'old', false)
  return found.flatMap((r) => r.lines.map((l) => Math.round(l.y0 * H)))
}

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
