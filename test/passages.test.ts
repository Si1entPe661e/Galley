import assert from 'node:assert/strict'
import { test } from 'node:test'
import { familiar, languageOf, legible, targetOf, tongueOf } from '../src/shared/language'
import { type Glyphs, layoutOf, passagesOf, sentencesIn, spelled, strays } from '../src/shared/passages'
import { covers, revise, spoken } from '../src/shared/revise'
import { back, bend, down, halves, moved, shifted, up } from '../src/shared/warp'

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

/** 从第一页开头写着 from 的，选到最后一页写着 to 的，中间绕开了什么。 */
const skipped = (from: string, to: string, ...pages: Glyphs[][]) => {
  const { asides, edges } = layoutOf(pages.map((items) => ({ items })), pages.map(() => [W, H]), (font) => font ?? '')
  const all = pages.flatMap((items, i) => items.map((it) => ({ it, at: { page: i + 1, x: it.x + it.w / 2, y: it.y + it.h / 2 } })))
  const [a, b] = [all.findIndex(({ it }) => it.str.startsWith(from)), all.findLastIndex(({ it, at }) => at.page === pages.length && it.str.startsWith(to))]
  const off = strays(asides, [all[a].at, all[b].at])
  return all.slice(a, b + 1).filter(({ it, at }) => edges.has(it) || off(at)).map(({ it }) => it.str)
}

test('页码：纸比排版的大，离纸边还远时也认得', () => {
  const page = (n: number) => [...Array.from({ length: 12 }, (_, i) => line(LONG, 100, 200 + 12 * i)), line(String(n), 300, 352)]
  const pages = [page(1), page(2), page(3)].map((items) => ({ items }))
  assert.deepEqual([...layoutOf(pages, pages.map(() => [W, H])).edges].map((it) => it.str), ['1', '2', '3'])
  assert.ok(!said(cut(...pages.map((p) => p.items))).flat().some((t) => /\d/.test(t)))
  // 每页都一样的数不是页码
  const same = pages.map(({ items }) => ({ items: items.map((it) => (/^\d$/.test(it.str) ? { ...it, str: '7' } : it)) }))
  assert.equal(layoutOf(same, same.map(() => [W, H])).edges.size, 0)
})

test('从一页选到下一页：页眉、页码、插在中间的图注和脚注都绕开，两头所在的留着', () => {
  const one = [
    line('A. Author', 280, 60), line(LONG, 100, 100), line(NEXT, 100, 112), line(LONG, 100, 124),
    line('0.5', 200, 300, 7), line('Figure 1: Prices before and after the opening of the runway.', 150, 420, 9),
    line('1', 100, 676, 6), line('The data are described in the appendix.', 106, 680, 8), line('1', 300, 760)
  ]
  const two = [line('A. Author', 280, 60), line('Table 1: Homes near the runway.', 220, 100, 9), line('48,112', 280, 116, 9), line(NEXT, 100, 150), line('the opening.', 100, 162), line('2', 300, 760)]
  const last = [line('A. Author', 280, 60), line(LONG, 100, 100), line('the opening.', 100, 112), line('3', 300, 760)]
  const [figure, note, table] = [['0.5', one[5].str], ['1', one[7].str], [two[1].str, '48,112']]
  assert.deepEqual(skipped('We study', 'the opening', one, two).sort(), ['1', 'A. Author', ...figure, ...note, ...table].sort())
  assert.deepEqual(skipped('We study', 'the opening', one, two, last).sort(), ['1', '2', 'A. Author', 'A. Author', ...figure, ...note, ...table].sort())
  // 从图注选起，留着的只有它
  assert.deepEqual(skipped('Figure 1', 'the opening', one, two).sort(), ['1', 'A. Author', ...note, ...table].sort())
  assert.deepEqual(skipped('We study', 'Table 1', one, two).sort(), ['1', 'A. Author', ...figure, ...note].sort())
})

/** 一行居中的公式，右边带着编号。 */
test('没写完的脚注在下一页接着，也绕开；附录里小一号的正文留着', () => {
  const one = [line(LONG, 100, 100), line(NEXT, 100, 112), line(LONG, 100, 124)]
  const two = [line(NEXT, 100, 100), line(LONG, 100, 112), line('the opening.', 100, 124)]
  const foot = [line('1', 100, 666, 6), line('The data are described in the appendix, where we', 106, 670, 8), line('give the source of every price and size, and we', 100, 680, 8)]
  const rest = line('also list the homes that were sold twice.', 100, 660, 8)
  const next = [line('2', 100, 668, 6), line('We thank the county.', 106, 672, 8)]
  const last = [line(LONG, 100, 100), line('the opening.', 100, 112)]
  assert.deepEqual(skipped('We study', 'the opening', [...one, ...foot], [...two, rest, ...next], last), [...foot, rest, ...next].map((it) => it.str))
  // 前一页没有脚注
  assert.deepEqual(skipped('We study', 'the opening', [...one, line('the opening.', 100, 136), line(LONG, 100, 680, 9)], [...two, line(NEXT, 100, 660, 9)], last), [])
})

const formula = (y: number, n = '(1)') => [...row(250, y, ['p', 'CMMI10'], [' = ', 'CMR10'], ['a', 'CMMI10'], [' + ', 'CMR10'], ['b', 'CMMI10']), line(n, 490, y)]

test('绕开的只有图表自己：挨着它的公式、文献和正文都留着', () => {
  const caption = 'Figure 1: Prices before and after the opening of the runway.'
  const figure = (y: number) => [line('before', 180, y, 7), line('after', 360, y, 7), line(caption, 150, y + 90, 9)]
  const labels = ['before', 'after', caption]
  // 公式下面、上面就是图
  assert.deepEqual(skipped('We study', 'the opening', [line(LONG, 100, 100), ...formula(122), ...figure(156), line(NEXT, 100, 270), line('the opening.', 100, 282)]), labels)
  assert.deepEqual(skipped('We study', 'the opening', [line(LONG, 100, 100), ...figure(130), ...formula(244), line(NEXT, 100, 266), line('the opening.', 100, 278)]), labels)
  // 几行的公式，只有一行带着编号；图在下一页的最上面
  const long = [...row(250, 122, ['p', 'CMMI10'], [' = ', 'CMR10'], ['a', 'CMMI10']), ...row(263, 137, ['+ ', 'CMR10'], ['b', 'CMMI10']), line('(1)', 490, 137)]
  assert.deepEqual(skipped('We study', 'the opening', [line(LONG, 100, 100), ...long], [...figure(100), ...formula(214, '(2)'), line(NEXT, 100, 236), line('the opening.', 100, 248)]), labels)
  // 文献里插着一幅图
  const works = ['[1] A. Author. The cost of noise. Journal of Homes, 2020.', '[2] B. Author. The price of quiet. Journal of Homes, 2021.']
  assert.deepEqual(skipped('We study', '[2]', [line(LONG, 100, 100), line('References', 100, 130, 12, 'bold'), line(works[0], 100, 150, 9), ...figure(180), line(works[1], 100, 300, 9)]), labels)
})

test('表注算在表里，离得远的小字不算；加粗的图注后面几行也是图注', () => {
  const table = [line('Table 1: Homes near the runway.', 220, 200, 9), line('Quiet', 100, 216, 9), line('412', 460, 216, 9), line('Noisy', 100, 228, 9), line('208', 460, 228, 9)]
  const notes = 'Notes: The table shows how many homes there are in each of the groups that we compare here.'
  const small = 'The proofs are set in small type, which is still a part of the text that one reads here.'
  const text = Array.from({ length: 6 }, (_, i) => line(LONG, 100, 100 + 12 * i))
  assert.deepEqual(skipped('We study', 'and we find', [...text, ...table, line(notes, 100, 242, 8), line(small, 100, 272, 8), line(NEXT, 100, 290)]), [...table.map((it) => it.str), notes])
  const caption = [...row(100, 300, ['Figure 1: Prices fall after the opening of the new runway in every year', 'bold'], [' and stay']), line('Each dot is a home. The line shows the average of all of the homes in the same year.', 100, 312)]
  assert.deepEqual(skipped('We study', 'the opening', [line(LONG, 100, 100), line('0.5', 200, 200, 7), ...caption, line(NEXT, 100, 340), line('the opening.', 100, 352)]), ['0.5', ...caption.map((it) => it.str)])
})

test('正文里的一段以 Algorithm 1. 或 Figure 3. 开头，留着', () => {
  const own = 'Algorithm 1. We draw the homes at random and compute the price of each home here'
  const ps = [line(LONG, 100, 100), line('the opening.', 100, 112), line(own, 100, 132), line('and we repeat it as', 100, 144), ...formula(166), line('for all of the homes that are close to a runway.', 100, 188), line(LONG, 100, 208), line('the opening.', 100, 220)]
  assert.deepEqual(skipped('We study', 'the opening', ps), [])
  // 一栏的第一行碰巧是图的编号
  const column = (first: string, x: number) => [line(first, x, 100), ...Array.from({ length: 12 }, (_, i) => line('of the homes that are close to a runway', x, 112 + 12 * i))]
  const [a, b] = [column('The prices of the homes are as shown in', 60), column('Figure 3. Then we compare the prices', 330)]
  assert.deepEqual(skipped('The prices', 'of the homes', [...a, ...b]), [])
  // 一段的最后一行只剩图的编号，下面就是这幅图
  const figure = [line('0.5', 200, 160, 7), line('Figure 3: Prices of the homes.', 220, 220, 9)]
  assert.deepEqual(skipped('We study', 'the opening', [line(LONG, 100, 100), line('Figure 3.', 100, 112), ...figure, line(NEXT, 100, 250), line('the opening.', 100, 262)]), figure.map((it) => it.str))
})

test('图注旁边的正文和公式留着；竖着印的字跟着它的图', () => {
  const beside = (text: string, y: number) => line(text, 100, y)
  const items = [
    line(LONG, 100, 100), line('0.5', 340, 130, 7), line('Figure 1: Prices of the homes', 330, 190), line('before and after.', 330, 202),
    ...[124, 136, 148, 160].map((y) => beside('We compare the homes on both banks', y)), ...row(150, 182, ['p', 'CMMI10'], [' = ', 'CMR10'], ['a', 'CMMI10']), beside('of the river, and we do so by year', 206), line(NEXT, 100, 230), line('the opening.', 100, 242)
  ]
  assert.deepEqual(skipped('We study', 'the opening', items), ['0.5', 'Figure 1: Prices of the homes', 'before and after.'])
  const { asides } = layoutOf([{ items }], [[W, H]], (font) => font ?? '')
  const [text, label, stamp] = [{ page: 1, x: 0.3, y: 99 / H }, { page: 1, x: 0.56, y: 0.19, turned: true }, { page: 1, x: 0.03, y: 0.19, turned: true }]
  const inside = { page: 1, x: 345 / W, y: 128 / H }
  assert.deepEqual([label, stamp].map(strays(asides, [text, { ...text, y: 241 / H }])), [true, true])
  assert.deepEqual([label, stamp].map(strays(asides, [inside, text])), [false, true])
  // 选到转过来的表格里为止
  assert.deepEqual([label, { ...stamp, page: 2 }].map(strays(asides, [text, { page: 2, x: 0.5, y: 0.5, turned: true }])), [true, false])
})

test('整页宽的图下面是两栏小字的摘要，认不出两栏：图注去掉，摘要留着', () => {
  const caption = [line('Figure 1: Homes on both of the banks of the river that crosses the town, before and after the opening', 60, 260, 9), line('of the new runway.', 60, 271, 9)]
  const column = (x: number, first: Glyphs) => [first, ...['of homes that are close to a runway. We go', 'over every sale from the county and compare', 'the streets on both of the banks. We ask how'].map((t, i) => line(t, x, 311 + 11 * i, 9, 'bold'))]
  const one = [line('The Cost of Noise', 200, 60, 17), ...[90, 104, 118, 132].map((y) => line('A. Author, B. Author, C. Author, D. Author, E. Author, F. Author', 116, y, 11)), ...caption, ...column(60, line('Abstract—We study how noise affects the', 70, 300, 9, 'bold')), ...column(320, line('large it is for each year. We use the price', 320, 300, 9, 'bold'))]
  const two = [...Array.from({ length: 8 }, (_, i) => line(LONG, 60, 100 + 12 * i)), line('the opening.', 60, 196)]
  assert.deepEqual(skipped('A. Author', 'the opening', one, two), caption.map((it) => it.str))
})

test('一句隔着图表接着写：并排的图注、写着公式的表格都整个绕开', () => {
  const [one, end] = [[line(LONG, 100, 100), line(NEXT, 100, 112)], [line('the opening of the runway in the same year.', 100, 300), line(LONG, 100, 312), line('the opening.', 100, 324)]]
  // 第一条中间的一行以分号结束，下一行以编号开头
  const captions = [['Figure 1: Prices before and after; (a) the', 'homes that are close to the new runway;', '(b) the homes on the other bank of the', 'river. Each dot is a home.'], ['Figure 2: Prices of the homes that were', 'sold twice. Each dot is a home and the', 'line is the average of them.']]
    .flatMap((ts, k) => ts.map((t, i) => line(t, 100 + 220 * k, 230 + 12 * i)))
  assert.deepEqual(skipped('We study', 'the opening', one, [line('0.5', 180, 110, 7), ...captions, ...end]), ['0.5', ...captions.map((it) => it.str)])
  const table = [line('Table 1: The weights of the homes in each of the groups.', 160, 100), line('Group of the homes', 130, 116), line('Weight of one home', 260, 116), ...[130, 144, 158].flatMap((y) => [line('i', 160, y, 10, 'CMMI10'), ...row(250, y, ['w', 'CMMI10'], [' = ', 'CMR10'], ['a', 'CMMI10'], [' + ', 'CMR10'], ['b', 'CMMI10'], [' + ', 'CMR10'], ['c', 'CMMI10'])])]
  assert.deepEqual(skipped('We study', 'the opening', one, [...table, ...end]), table.map((it) => it.str))
})

test('图表到哪里为止拿不准，整个留着', () => {
  const lines = (y: number, n: number, size = 10, x = 100) => Array.from({ length: n }, (_, i) => line(LONG, x, y + 1.2 * size * i, size))
  const last = line('the opening.', 100, 700)
  // 图注下面紧挨着一样大的字
  assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 3), line('0.5', 200, 200, 7), line('Figure 1: Prices of the homes near the runway.', 100, 260), ...lines(274, 4), last]), [])
  // 表格下面紧挨着比它宽的小字
  const table = [line('Table 1: Homes near the runway.', 220, 200, 9), line('Quiet', 240, 216, 9), line('412', 340, 216, 9)]
  assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 3), ...table, ...lines(230, 6, 9), last]), [])
  // 图里有整句的话
  assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 3), line('We ask each owner to name a price for the home', 220, 180), line('and to say when it was sold.', 220, 192), line('Step 1', 240, 230, 7), line('Figure 1: The questions that we ask.', 100, 260, 9), ...lines(290, 4), last]), [])
})

test('图表旁边很短的标题和条目不当成图里的字，留着', () => {
  const lines = (y: number, n: number) => Array.from({ length: n }, (_, i) => line(LONG, 100, y + 12 * i))
  const plot = (y: number) => [line('0.5', 220, y, 7), line('Figure 1: Prices of the homes near the runway.', 100, y + 60, 9)]
  const last = line('the opening.', 100, 700)
  for (const short of [['2.1 Data'], ['• Fast training', '• Small models'], ['Thus we get']]) {
    const above = short.map((t, i) => line(t, 100, 182 + 12 * i))
    assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 6), ...above, ...plot(240), ...lines(330, 4), last]), [], short[0])
  }
  // 论文最后一页只有几个字，认不出两栏：右边一栏的不算图里的
  assert.deepEqual(skipped('We study', 'the opening', [line('We study homes.', 100, 100), line('0.5', 180, 160, 7), line('Figure 1: Prices of the homes.', 100, 220, 9), line('• Small models', 330, 150), last]).filter((t) => t.includes('Small')), [])
  // 图里的字离正文的左边很远，照样绕开
  assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 6), line('Quiet homes', 220, 190), ...plot(240), ...lines(330, 4), last]), ['Quiet homes', '0.5', 'Figure 1: Prices of the homes near the runway.'])
})

test('没认出来的公式挨着图表：不当成图表里的字，留着；图里零散的符号和表格照样绕开', () => {
  const lines = (y: number, n: number) => Array.from({ length: n }, (_, i) => line(LONG, 100, y + 12 * i))
  const last = line('the opening.', 100, 700)
  const sign = (str: string, x: number, y: number, size = 10) => line(str, x, y, size, str === '∑' ? 'CMEX10' : 'CMMI10')
  const forms: [string, (y: number) => Glyphs[]][] = [
    ['大的运算符隔成几行', (y) => [sign('G', 273, y + 7, 7), line('min', 268, y, 10, 'CMR10'), sign('D', 292, y + 7, 7), line('max', 286, y, 10, 'CMR10'), ...row(306, y, ['V', 'CMMI10'], ['(', 'CMR10'], ['D, G', 'CMMI10'], [')', 'CMR10'])]],
    ['编号在左边', (y) => [line('(7)', 100, y), ...formula(y).slice(0, -1)]],
    ['靠左，没有编号', (y) => row(125, y, ['p', 'CMMI10'], [' = ', 'CMR10'], ['a', 'CMMI10'])],
    ['没有等号', (y) => row(285, y, ['f', 'CMMI10'], ['(', 'CMR10'], ['x', 'CMMI10'], [')', 'CMR10'])],
    ['只有数字和运算符', (y) => row(285, y, ['2 + 3 = 5', 'CMR10'])],
    ['居中的小数', (y) => row(288, y, ['0', 'CMR10'], ['.', 'CMMI10'], ['75', 'CMR10'])]
  ]
  const figure = (y: number) => [line('before', 180, y, 7), line('after', 360, y, 7), line('Figure 1: Prices of the homes near the runway.', 150, y + 90, 9)]
  const table = (y: number) => [line('Table 1: Homes near the runway.', 220, y, 9), line('Quiet', 240, y + 16, 9), line('412', 340, y + 16, 9)]
  for (const [name, of] of forms) {
    assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 6), ...of(182), ...figure(220), ...lines(330, 4), last]), [], `${name}，下面是图`)
    assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 6), ...table(190), ...of(236), ...lines(258, 4), last]), [], `${name}，上面是表`)
    // 一句隔着一页，在图下面接着写
    assert.deepEqual(skipped('We study', 'the opening', lines(100, 6), [...of(100), ...figure(130), line(NEXT, 100, 240), ...lines(252, 5), last]), [], `${name}，在一页的开头`)
  }
  // 两栏认不出来时，左边一栏的公式和右边的脚注一样低
  const note = [line('1', 320, 676, 6), line('The data are described in the appendix of this paper.', 326, 680, 8)]
  assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 6), ...row(150, 690, ['p', 'CMMI10'], [' = ', 'CMR10'], ['a', 'CMMI10']), ...note], [...lines(100, 2), last]), note.map((it) => it.str))
  // 图里的符号
  const marks = [sign('t', 180, 190), sign('t', 380, 190), ...figure(220)]
  assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 6), ...marks, ...lines(330, 4), last]), marks.map((it) => it.str))
  for (const label of [line('0.75', 135, 190), line('2 + 3 = 5', 285, 190, 7)]) {
    const plot = [label, ...figure(220)]
    assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 6), ...plot, ...lines(330, 4), last]), plot.map((it) => it.str))
  }
  // 表格的几行
  const cells = [line('Table 1: Homes near the runway.', 220, 190, 9), ...['Quiet homes', 'Noisy homes', 'All homes'].flatMap((t, i) => [line(t, 220, 212 + 12 * i), sign('n', 300, 212 + 12 * i), line('412', 330, 212 + 12 * i)])]
  assert.deepEqual(skipped('We study', 'the opening', [...lines(100, 6), ...cells, ...lines(260, 4), last]), cells.map((it) => it.str))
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
  // 上下紧挨着的两块，框叠着一点：上面的不拉长，下面的整个往下移；中间断开的才拉长
  assert.deepEqual([[40, 103], [98, 160], [40, 160]].map(([y0, y1]) => { const l = shifted(one, { x0: 0.1, x1: 0.9, y0: y0 / 800, y1: y1 / 800 }, 800); return [l.y0, l.y1].map((y) => Math.round(y * 880)) }), [[40, 103], [128, 190], [40, 190]])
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

test('左边带编号的公式和上一条之间只有一个词，选区仍包括两条', () => {
  const eq = (y: number) => row(280, y, ['p', 'CMMI10'], [' = ', 'CMR10'], ['a', 'CMMI10'], [' + ', 'CMR10'], ['b', 'CMMI10'])
  const caption = 'Figure 1: Prices before and after the opening of the runway.'
  const items = [...Array.from({ length: 7 }, (_, i) => line(LONG, 100, 28 + 12 * i)), ...eq(124), line('and', 100, 148), line('(2)', 100, 172), ...eq(172), line(caption, 150, 280), line(NEXT, 100, 304), line('the opening.', 100, 316)]
  assert.deepEqual(skipped('We study', 'the opening', items), [caption])
})
