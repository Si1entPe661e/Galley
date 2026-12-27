import assert from 'node:assert/strict'
import { test } from 'node:test'
import { familiar, languageOf, legible, targetOf, tongueOf } from '../src/shared/language'
import { type Glyphs, passagesOf, sentencesIn, spelled } from '../src/shared/passages'
import { covers, revise, spoken } from '../src/shared/revise'
import { back, bend, down, halves, moved, shifted, stepped, up } from '../src/shared/warp'

const [W, H] = [600, 800]
/** 一行字，从 (x, y) 起，y 是基线，字宽一律半个字号。 */
const line = (str: string, x: number, y: number, size = 10, font = 'body'): Glyphs => ({ str, x: x / W, y: (y - size * 0.76) / H, w: (str.length * size * 0.5) / W, h: size / H, font })
const cut = (...pages: Glyphs[][]) => passagesOf(pages.map((items) => ({ items })), pages.map(() => [W, H]), (font) => font ?? '')
/** 几段字接着写在一行上：[文字, 字体, 字号, 比基线高多少]。 */
const row = (x: number, y: number, ...runs: [string, string?, number?, number?][]) => runs.map(([str, font, size = 10, rise = 0]) => {
  const it = line(str, x, y - rise, size, font)
  x += it.w * W
  return it
})
const said = (ps: ReturnType<typeof cut>) => ps.map((p) => [p.kind, ...p.sentences.map(spelled)])

const LONG = 'We study how airport noise affects the price of homes that are close to a runway'
const NEXT = 'and we find a small effect. It is concentrated among homes that were quiet before'

test('段落：标题单独一段，折行接起来，页脚不算，跨页的一段连上', () => {
  const all = cut(
    [line('1 Introduction', 100, 100, 14, 'bold'), line(LONG, 100, 130), line(NEXT, 100, 142), line('the opening.', 100, 154), line(`${LONG}`, 112, 166), line(NEXT, 100, 178), line('1', 300, 760)],
    [line('the opening of it.', 100, 100), line(LONG, 112, 112), line('1 It ends here.', 100, 124), line('2', 300, 760)]
  )
  const texts = said(all)
  assert.deepEqual(texts[0], ['heading', '1 Introduction'])
  assert.deepEqual(texts[1], ['text', `${LONG} and we find a small effect.`, 'It is concentrated among homes that were quiet before the opening.'])
  assert.equal(texts[2].at(-1), 'It is concentrated among homes that were quiet before the opening of it.')
  assert.deepEqual(all[2].parts.map((p) => p.page), [1, 2])
  assert.ok(!texts.flat().some((t) => t === '1' || t === '2'))
})

test('公式：连着的符号算一处，句末的标点和上下两行都不带进来，指数带上前面的数字', () => {
  const [p] = cut([
    line(LONG, 100, 100),
    ...row(100, 112, ['We assume that '], ['n', 'CMMI10'], [' ≥ ', 'CMSY10'], ['100. Then the sum is ']),
    ...row(100, 124, ['at most '], ['∑', 'CMEX10', 10, 7], ['x', 'CMMI10'], [' and about 10'], ['9', 'body', 7, 4], [' in every one of the many samples we have.'])
  ])
  const [first, second] = p.sentences
  assert.equal(first.text.slice(-16), 'assume that ⟦1⟧.')
  assert.equal(second.text, 'Then the sum is at most ⟦1⟧ and about ⟦2⟧ in every one of the many samples we have.')
  const boxes = [...first.formulas, ...second.formulas].map((f) => ('text' in f ? f : assert.fail()))
  assert.deepEqual(boxes.map((f) => f.text.replace(/\s/g, '')), ['n≥100', '∑x', '109'])
  // “100”之后就停下；求和号不带上一行的字
  assert.ok(Math.abs(boxes[0].x1 * W - 210) < 0.1)
  assert.ok(boxes[1].y0 * H > 112 + 2 && boxes[1].y0 * H < 124 - 7)
})

test('居中与列表：几行的中点对齐就是居中；圆点后面缩进多少记下来；图注不当成作者', () => {
  const ps = cut([
    line('A Method for Training Very Large Models on Many Machines', 76, 60, 16), line('with Limited Memory', 224, 80, 16),
    line('Jane Doe', 280, 110),
    line('Fig. 1. Throughput of the three methods on the same hardware.', 178, 150, 8),
    line('Abstract', 280, 190, 10, 'bold'),
    line(LONG, 100, 220), line(LONG, 100, 232), line('the opening.', 100, 244),
    line('1) We split the state and we show how it can be trained.', 110, 268), line('2) We release the code.', 110, 292)
  ])
  assert.deepEqual(ps.map((p) => [p.kind, p.centered, Math.round(p.hang)]), [['heading', true, 0], ['caption', true, 0], ['heading', true, 0], ['text', false, 0], ['text', false, 15], ['text', false, 15]])
})

test('写着“2.”的标题排在正中，也认得出居中；列表的一条不算', () => {
  const ps = cut([line(LONG, 100, 100), line(LONG, 100, 112), line('the opening.', 100, 124), line('2. THE THERMAL CASE', 250, 156), line(LONG, 100, 188), line(LONG, 100, 200), line('the opening.', 100, 212), line('3. Loss Of The Whole Sample At Every Step Of The Runs With Every Seed Used', 114, 236)])
  assert.deepEqual(ps.map((p) => [spelled(p.sentences[0]).slice(0, 6), p.centered]), [['We stu', false], ['2. THE', true], ['We stu', false], ['3. Los', false]])
})

test('分句：缩写、小数、编号后面的点不断开', () => {
  const at = (s: string) => sentencesIn(s).map(([a, b]) => s.slice(a, b))
  assert.deepEqual(at('See Fig. 2 and Smith et al. (2019). It is 0.05, e.g. small. Done.'), ['See Fig. 2 and Smith et al. (2019).', 'It is 0.05, e.g. small.', 'Done.'])
  assert.deepEqual(at('Fig. 1. Throughput of three methods. Higher is better.'), ['Fig. 1. Throughput of three methods.', 'Higher is better.'])
  assert.deepEqual(at('Am 3. Oktober war es laut, vgl. Abb. 1. Heute nicht.'), ['Am 3. Oktober war es laut, vgl. Abb. 1.', 'Heute nicht.'])
  assert.deepEqual(at('我们研究噪声。结果很小！'), ['我们研究噪声。', '结果很小！'])
})

test('修改并进段落：只换那一句，其余的原样，公式跟着走', () => {
  const [p] = cut([line(LONG, 100, 130), line(NEXT, 100, 142), line('the opening.', 100, 154)])
  const was = 'It is concentrated among homes that were quiet before the opening.'
  const [now] = revise([p], [{ ids: ['c1'], was, now: 'The effect $\\hat\\beta$ is \\emph{concentrated}. It fades \\cite{a}.', raw: false, at: p.sentences[1].at }], new Map([['\\cite{a}', '[2]']]))
  assert.deepEqual(now.sentences.map((s) => [s.text, s.by]), [[p.sentences[0].text, undefined], ['The effect ⟦1⟧ is concentrated.', ['c1']], ['It fades [2].', ['c1']]])
  assert.deepEqual(now.sentences[1].formulas, [{ tex: '\\hat\\beta' }])
  assert.ok(covers(now.sentences[1], p.sentences[1].at) && !covers(now.sentences[0], p.parts.map((q) => ({ page: q.page, lines: q.lines.slice(2) }))))
  // 整句删掉，这一段少一句
  assert.deepEqual(revise([p], [{ ids: ['c1'], was, now: '', raw: false, at: p.sentences[1].at }])[0].sentences.map((s) => s.text), [p.sentences[0].text])
  assert.equal(revise([p], [])[0], p)
  // 删掉的标在它前后两句之间；只删句子里的几个词，标的还是那一句
  const drop = (was: string, now = '') => revise([p], [{ ids: ['c1'], was, now, raw: true, at: p.sentences.filter((s) => s.text.includes(was)).flatMap((s) => s.at) }])[0]
  assert.deepEqual(drop(p.sentences[0].text).cuts, [{ id: 'c1', after: -1 }])
  assert.deepEqual(drop(p.sentences[1].text).cuts, [{ id: 'c1', after: 0 }])
  const less = drop('that are close to a runway')
  assert.deepEqual([less.cuts, less.sentences[0].by], [undefined, ['c1']])
  // 换成截图的表格，上面的题注不译；没有读到编号的引文写出它的名字
  assert.deepEqual(revise([p], [{ ids: ['c1'], was, now: null, raw: false, at: p.parts }]), [])
  assert.equal(spoken('as in \\citet{nelson2004}.').text, 'as in nelson2004.')
  assert.deepEqual(spoken("Na\\\"ive ``work'' costs 5\\% --- see~\\ref{x}.", new Map([['\\ref{x}', '3']])).text, 'Naïve “work” costs 5% — see 3.')
  assert.equal(spoken('na\\"{\\i}ve Stra\\ss e, hy\\-phen, \\textcolor{red}{new} {\\color{blue} words}').text, 'naïve Straße, hyphen, new words')
  assert.equal(spoken('see \\href{https://a.b}{the site}\\nocite{x} and \\url{https://a.b}, as in \\citep{a,b}.').text, 'see the site and https://a.b, as in a, b.')
  assert.deepEqual(spoken('one \\\\[2pt] $\\begin{matrix} a \\\\ b \\end{matrix}$ two'), { text: 'one \uE000 two', formulas: [{ tex: '\\begin{matrix} a \\\\ b \\end{matrix}' }] })
})

test('引点：连到右边的点后面不论写着什么，都不译，也不卡住', () => {
  const from = performance.now()
  const texts = said(cut([line(LONG, 100, 100), line('the opening.', 100, 112), line(`Number of homes ${'. '.repeat(60)}1,234.5`, 100, 160, 5)])).flat()
  assert.ok(performance.now() - from < 1000)
  assert.ok(!texts.some((t) => t.startsWith('Number')))
})

test('行内的分式：分母写在分子后面，仍是同一行', () => {
  const [p, more] = cut([
    line(LONG, 100, 100),
    ...row(100, 112, ['the ratio ']), ...row(152, 112, ['a + b', 'CMMI7', 7, 4]), ...row(152, 112, ['2', 'CMR7', 7, -4]), ...row(172, 112, ['is small for all of the many homes that we have in the sample']),
    line('of this paper.', 100, 124)
  ])
  assert.equal(more, undefined)
  assert.equal(p.sentences.length, 1)
  assert.match(p.sentences[0].text, /the ratio ⟦1⟧ is small for all/)
  const [f] = p.sentences[0].formulas
  assert.ok('text' in f && f.text.includes('2') && f.y1 * H > 116)
})

test('行号与页眉：审稿用的行号不算正文，页眉不译', () => {
  const page = (from: number, head: string) => [line(head, 100, 120), ...Array.from({ length: 12 }, (_, i) => [line(String(from + i), 60, 160 + 12 * i, 6), line(i % 6 === 5 ? 'the opening of the runway.' : LONG, 100, 160 + 12 * i)]).flat()]
  const all = said(cut(page(1, 'Cost of Noise'), page(13, 'Cost of Noise'), page(25, 'Cost of Noise')))
  assert.equal(all.length, 6)
  assert.ok(all.flat().every((t) => t === 'text' || (t.startsWith('We study') && t.endsWith('runway.') && !/\d/.test(t))))
  // 开头的标题和另一栏图里的数字一样高，不当成页眉
  const short = 'We study how the noise of an airport'
  const [head] = said(cut([line('1 Results', 60, 90, 14, 'CMBX12'), ...Array.from({ length: 12 }, (_, i) => [line(short, 60, 120 + 12 * i), line(short, 330, 120 + 12 * i)]).flat(), line('1.0', 330, 91, 8)]))
  assert.deepEqual(head, ['heading', '1 Results'])
})

test('字母隔开印的程序不译', () => {
  const texts = said(cut([line(LONG, 100, 100), line('the opening.', 100, 112), line('d e f t r a i n ( model , data ) :', 100, 140), line(LONG, 100, 170), line('the opening.', 100, 182)]))
  assert.deepEqual(texts.map((t) => t[1].slice(0, 8)), ['We study', 'We study'])
})

test('修改跨着几段：各归各的一段，条目的圆点留着', () => {
  const items = ['We split the state and we show how it can be trained', 'We release the code and the data to everybody', 'We report the cost of each run']
  const ps = cut([line(LONG, 100, 100), line('the opening.', 100, 112), ...items.map((t, i) => line(`• ${t}.`, 110, 136 + 24 * i))])
  const was = items.map((t) => `\\item ${t}.`).join('\n')
  const now = revise(ps, [{ ids: ['c1'], was, now: was.replace('the data', 'the figures').replace('each run', 'every run'), raw: false, at: ps.slice(1).flatMap((p) => p.sentences.flatMap((s) => s.at)) }])
  assert.deepEqual(now.slice(1).map((p) => p.sentences.map((s) => s.text)), [[`• ${items[0]}.`], ['• We release the code and the figures to everybody.'], ['• We report the cost of every run.']])
  // 一处修改连着下面的标题：编号留着
  const [, head] = revise(cut([line(LONG, 100, 100), line('the opening.', 100, 112), line('2.1 A theoretical result', 100, 140, 14, 'CMBX12'), line(LONG, 100, 170), line('the end.', 100, 182)]), [{ ids: ['c1'], was: `${LONG} the opening.\n\n\\subsection{A theoretical result}`, now: `${LONG} the closing.\n\n\\subsection{A formal result}`, raw: false, at: [{ page: 1, x0: 0.1, x1: 0.9, y0: 0.1, y1: 0.19, lines: [{ x0: 0.16, x1: 0.8, y0: 0.115, y1: 0.128 }, { x0: 0.16, x1: 0.5, y0: 0.16, y1: 0.18 }] } as never] }])
  assert.deepEqual(head.sentences.map((s) => s.text), ['2.1 A formal result'])
  // 纯文字稿里圆点也写在修改里，不重复
  const [, own] = revise(ps, [{ ids: ['c1'], was: `• ${items[0]}.`, now: '• We split the state twice.', raw: true, at: ps[1].sentences.flatMap((s) => s.at) }])
  assert.deepEqual(own.sentences.map((s) => s.text), ['• We split the state twice.'])
})

test('列挨得近的小表格：表头和各行都不译，图注照译', () => {
  const cells = (y: number, ...at: [string, number][]) => at.map(([t, x]) => line(t, x, y))
  const texts = said(cut([
    line(LONG, 100, 100), line('the opening.', 100, 112),
    line('Table 1. Homes by distance to the runway.', 180, 150),
    // 表头两列之间只有一个多字宽
    ...cells(170, ['Distance in miles', 180], ['Number of homes', 276], ['Mean price', 362]),
    ...cells(182, ['Under one', 180], ['1,204', 276], ['310', 362]), ...cells(194, ['One to three', 180], ['3,410', 276], ['295', 362]), ...cells(206, ['Over three', 180], ['9,875', 276], ['288', 362]),
    line(LONG, 100, 250), line('the opening.', 100, 262)
  ])).map((t) => t.slice(1).join(' '))
  assert.ok(texts.some((t) => t.startsWith('Table 1.')))
  assert.ok(!texts.some((t) => /Distance in|Mean price|Under one/.test(t)), texts.join(' | '))
  assert.equal(texts.filter((t) => t.startsWith('We study')).length, 2)
})

test('写到一半换了页，下一页顶上是表格：越过它接着上一段', () => {
  const texts = said(cut([line(LONG, 100, 700), line(NEXT, 100, 712)], [
    line('Table 1. Homes by distance to the runway.', 180, 80),
    ...[100, 112, 124].flatMap((y) => [line('Exposed', 180, y), line('0.042', 276, y), line('0.040', 362, y)]),
    line('the runway opened. We then look at how many homes were sold in each of the quarters', 100, 160), line('after the opening.', 100, 172)
  ]))
  assert.deepEqual(texts.map((t) => t.length - 1), [3, 1])
  assert.match(texts[0][2], /quiet before the runway opened\.$/)
})

test('表格下面的注释：窄栏里句子之间拉得很宽，不当成表格的一行', () => {
  const texts = said(cut([
    line(LONG, 100, 100), line('the opening.', 100, 112),
    ...[150, 162, 174].flatMap((y) => [line('Exposed', 180, y), line('0.042', 276, y), line('0.040', 362, y)]),
    line('Notes:', 180, 188, 8), line('Standard errors clustered by', 214, 188, 8), line('neighborhood are in parentheses.', 180, 198, 8), line('The', 318, 198, 8), line('sample includes all the sales we have.', 180, 208, 8)
  ]))
  assert.deepEqual(texts.at(-1)?.slice(1), ['Notes: Standard errors clustered by neighborhood are in parentheses.', 'The sample includes all the sales we have.'])
})

test('横线隔开的两行不接成一段；算法只译标题', () => {
  const items = [line('Algorithm 1: Bootstrap of the estimator', 100, 100), line('Draw neighborhoods with replacement and keep the sales', 100, 114), line('Estimate the model on the new data', 100, 126), line(LONG, 100, 150), line('the opening.', 100, 162)]
  const rules = [90, 104, 132].map((y) => ({ x: 100 / W, y: y / H, w: 400 / W }))
  const texts = said(passagesOf([{ items, rules }], [[W, H]], (font) => font ?? ''))
  assert.deepEqual(texts.map((t) => t[1].slice(0, 12)), ['Algorithm 1:', 'We study how'])
})

test('求和号的上下限写在上面和下面：还是一行', () => {
  const [p, more] = cut([
    line(LONG, 100, 100),
    line('five years. The weights satisfy', 100, 124), line('K', 268, 111, 7, 'CMMI7'), line('∑', 264, 116, 10, 'CMEX10'), line('k=1', 262, 134, 7, 'CMMI7'), line('w', 278, 124, 10, 'CMMI10'), line(' and we hold them fixed in all of it.', 284, 124),
    line('It ends here.', 100, 148)
  ])
  assert.equal(more, undefined)
  assert.match(p.sentences[1].text, /^The weights satisfy ⟦1⟧ and we hold them fixed/)
})

test('双栏页上通栏的标题：以两栏的外沿为边界，认得出居中', () => {
  const half = 'We study how airport noise affects prices of homes'
  const column = (x: number) => Array.from({ length: 8 }, (_, i) => line(i === 7 ? 'the opening.' : half, x, 200 + 12 * i))
  const [title] = cut([line('Airport Noise and Home Prices', 184, 80, 16), ...column(40), ...column(310)])
  assert.equal(title.kind, 'heading')
  assert.equal(title.centered, true)
})

test('让出空位：下面的往下移，两边的坐标能来回换算', () => {
  const one = bend(800, [{ id: 0, column: 0, end: 100, next: 106, need: 30 }, { id: 1, column: 0, end: 300, next: 320, need: 50 }], [[0, 800]])
  assert.equal(one.height, 880)
  assert.deepEqual([moved(one, 0.5, 90), moved(one, 0.5, 200), moved(one, 0.5, 400)], [0, 30, 80])
  for (const y of [0, 50, 99, 150, 299, 330, 799]) {
    assert.ok(Math.abs(back(one, 0.5, y + moved(one, 0.5, y)).y - y) < 1e-6)
    assert.ok(Math.abs(up(one, down(one, y)) - y) < 1e-6)
  }
  assert.deepEqual([back(one, 0.5, 120).gap, back(one, 0.5, 200).gap], [true, false])
  let last = -1
  for (let y = 0; y <= 800; y += 5) assert.ok(down(one, y) > last && (last = down(one, y)) >= 0)
  // 双栏各让各的，通栏的一截重新对齐
  const two = bend(800, [{ id: 0, column: 1, end: 200, next: 210, need: 40 }, { id: 1, column: 2, end: 250, next: 260, need: 10 }], [[0, 100], [600, 800]])
  assert.deepEqual([moved(two, 0.2, 400), moved(two, 0.7, 400), moved(two, 0.2, 700), moved(two, 0.7, 700)], [40, 10, 40, 40])
  const box = shifted(one, { x0: 0.1, x1: 0.9, y0: 110 / 800, y1: 120 / 800 }, 800)
  assert.ok(Math.abs(box.y0 * 880 - 140) < 1e-6 && Math.abs((box.y1 - box.y0) * 880 - 10) < 1e-6)
  // 从一行中间断开：后面的话跟着往下移；同一行可以断开两处
  const turned = bend(800, [{ id: 0, column: 0, end: 110, next: 112, need: 24, turn: { x: 0.3, y: 99 } }, { id: 1, column: 0, end: 110, next: 112, need: 12, turn: { x: 0.6, y: 99 } }], [[0, 800]])
  assert.equal(turned.height, 836)
  assert.deepEqual([[0.2, 90], [0.2, 105], [0.4, 105], [0.7, 105], [0.7, 90], [0.2, 118], [0.7, 118]].map(([x, y]) => moved(turned, x, y)), [0, 0, 24, 36, 0, 36, 36])
  for (const [x, y] of [[0.2, 105], [0.4, 105], [0.7, 105], [0.7, 118]]) assert.ok(Math.abs(back(turned, x, y + moved(turned, x, y)).y - y) < 1e-6)
  // 滚动时，同一行里的两处都算上
  assert.equal(down(turned, 200), 236)
  // 同一行的底边量得差一点，后面没有话的那处也排在后面；译文放在新添的几行下面
  const ended = bend(800, [{ id: 0, column: 0, end: 109, next: 122, need: 20 }, { id: -1, column: 0, end: 111, next: 122, need: 36, turn: { x: 0.4, y: 99 } }], [[0, 800]])
  assert.deepEqual([[0.2, 105], [0.7, 105], [0.2, 130]].map(([x, y]) => moved(ended, x, y)), [0, 36, 56])
  assert.ok(ended.tops.get(0)! > 145)
  // 挨着的两行各有一处，不当作同一行切两次
  const next = bend(800, [{ id: -1, column: 0, end: 543, next: 545, need: 29, turn: { x: 0.29, y: 530 } }, { id: -2, column: 0, end: 557, next: 559, need: 29, turn: { x: 0.41, y: 542 } }], [[0, 800]])
  assert.deepEqual([[0.6, 535], [0.2, 550], [0.6, 550], [0.2, 565]].map(([x, y]) => moved(next, x, y)), [29, 29, 58, 58])
  // 表的旁边排着字：切口绕开那一行，表下面的和它下面的都往下移，哪一行也不切断
  const lines = (x: number, w: number) => [0, 1, 2, 3].map((k) => ({ x, w, y: 100 + 12 * k, h: 10 }))
  for (const [x0, x1, rows, was] of [[0.1, 0.4, lines(0.45, 0.45), [0, 24, 24, 24]], [0.6, 0.9, lines(0.1, 0.45), [0, 0, 24, 24]]] as const) {
    const { end, turn } = stepped([...rows], x0, x1, 118)
    const by = bend(800, [{ id: -1, column: 0, end, next: end + 2, need: 24, turn }], [[0, 800]])
    for (const [k, it] of rows.entries()) for (const x of [it.x, it.x + it.w - 0.01]) for (const y of [it.y, it.y + it.h - 0.1]) assert.equal(moved(by, x, y), was[k])
    assert.deepEqual([moved(by, x0, 117), moved(by, x0, 124)], [0, 24])
  }
  assert.deepEqual(stepped([{ x: 0.85, y: 110, w: 0.04, h: 10 }], 0.3, 0.7, 118), { end: 118 })
  // 跨在切口上的一行，前后两截分开走
  const cut = halves(ended, { x0: 0.2, x1: 0.8, y0: 100 / 800, y1: 110 / 800 }, 800)
  assert.deepEqual(cut.map((l) => [l.x0, l.x1]), [[0.2, 0.4], [0.4, 0.8]])
  assert.equal(halves(ended, { x0: 0.5, x1: 0.8, y0: 100 / 800, y1: 110 / 800 }, 800).length, 1)
})

test('认得出是什么语言写的；看不出来就不当是母语', () => {
  const english = `${LONG} ${NEXT} the opening of the airport.`
  assert.equal(languageOf(english), 'en')
  assert.equal(languageOf('我们研究机场噪声如何影响附近住宅的价格，并利用一条新跑道启用前后的交易数据来估计这一影响，发现价格下降了。'), 'zh')
  assert.equal(languageOf('0.05 12'), null)
  assert.deepEqual([familiar(english, 'en'), familiar(english, 'zh-Hant'), familiar('', 'en')], [true, false, false])
  assert.deepEqual(['noise', '噪声', '42', 'x'].map(legible), [true, true, false, false])
  // 公式多的论文
  assert.equal(languageOf(`${'We bound the loss of the model and the sum is finite for all steps. '}${'x i y j θ α β f g n k T '.repeat(12)}`.repeat(8)), 'en')
})

test('译成哪种：特意选过的在先，再是母语、界面语言、英文；和原文一样的跳过，都一样时得先问', () => {
  const zh = { native: 'zh', language: 'en' } as const
  assert.deepEqual(['en', 'de', '', 'zh'].map((from) => targetOf(from, zh)), ['zh', 'zh', 'zh', 'en'])
  assert.deepEqual([targetOf('zh', { ...zh, targets: { zh: 'ja' } }), targetOf('en', { ...zh, targets: { zh: 'ja' } })], ['ja', 'zh'])
  // 没有选母语时，按界面语言
  assert.deepEqual([targetOf('en', { language: 'zh-Hant' }), targetOf('zh', { language: 'zh-Hant' }), targetOf('de', {}), targetOf('en', {})], ['zh-Hant', 'en', 'en', null])
  assert.equal(targetOf('en', { native: 'en', language: 'zh' }), 'zh')
  // 选中的几个字看不出是哪种语言时，照它前后的；文字对不上的除外
  assert.deepEqual([tongueOf('noise', 'en', zh), tongueOf('噪声', 'zh', zh), tongueOf('噪声', 'en', zh), tongueOf('noise', 'zh', zh)], ['en', 'zh', 'zh', 'en'])
  assert.deepEqual([tongueOf('騒音', 'ja', zh), tongueOf('bruit', 'fr', { native: 'en' }), tongueOf('noise', '', zh)], ['ja', 'fr', ''])
})
