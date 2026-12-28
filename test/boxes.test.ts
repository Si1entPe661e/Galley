import assert from 'node:assert/strict'
import { test } from 'node:test'
import { divided, joined, numbered, owned, strays } from '../src/renderer/boxes'
import { PLAIN } from '../src/shared/looks'
import { cutOf, dropped, leaking, refute } from '../src/renderer/sound'
import type { Change } from '../src/shared/types'

const word = (x: number, w: number, row: number) => ({ str: 'text', x, w, y: 0.1 + row / 50 })
const rows = (n: number, cells: [number, number][]) => Array.from({ length: n }, (_, i) => cells.map(([x, w]) => word(x, w, i))).flat()

test('满页是三栏的表，不当作双栏；别的页是双栏的，跟着算双栏', () => {
  const prose = rows(30, [[0.12, 0.76]])
  const table = [...rows(24, [[0.13, 0.2], [0.68, 0.04]]), ...rows(3, [[0.12, 0.76]])]
  const columns = rows(40, [[0.1, 0.38], [0.52, 0.38]])
  assert.deepEqual(divided([prose, table, prose]), [false, false, false])
  assert.deepEqual(divided([table]), [false])
  assert.deepEqual(divided([columns, table, columns]), [true, true, true])
  assert.deepEqual(divided([columns, prose, []]), [true, false, false])
})

test('审稿用的行号是正文外面挨着数的一列；表里的一列数、公式的编号不是', () => {
  const text = rows(40, [[0.12, 0.76]])
  const column = (x: number, n: number, by = 1, from = 0) => Array.from({ length: n }, (_, i) => ({ str: String(5 + by * i), x, w: 0.02, y: 0.1 + (from + i) / 50 }))
  const margin = column(0.05, 40)
  assert.deepEqual([...numbered([...text, ...margin])], margin)
  assert.equal(numbered([...text, ...column(0.4, 40)]).size, 0)
  assert.equal(numbered([...text, ...column(0.9, 9, 1, 3)]).size, 0)
  assert.equal(numbered([...text, ...column(0.9, 40).map((it, i) => ({ ...it, str: String((i * 7) % 11) }))]).size, 0)
})

test('叠在一起的几块并成一块，连着并进来的再看一遍', () => {
  const box = (x0: number, x1: number, y0: number, y1: number) => ({ x0, x1, y0, y1 })
  assert.deepEqual(joined([box(0, 0.4, 0, 1), box(0.6, 1, 0, 1), box(0.3, 0.7, 0.2, 0.3)]), [box(0, 1, 0, 1)])
  assert.equal(joined([box(0, 1, 0, 0.4), box(0, 1, 0.5, 1)]).length, 2)
})

test('框外的横线离谁的字近就是谁的：上一张表的底线不算进来', () => {
  // 第 10 行是横线，上面 3 行外有字，下面 12 行外才有
  const ink = (near: number, far: number) => (y: number) => (y === 10 ? 1 : y === 10 - near || y === 10 + far ? 0.3 : 0)
  // 往上走碰到的
  assert.equal(owned(ink(3, 12), 10, -1, 40), false)
  assert.equal(owned(ink(12, 3), 10, -1, 40), true)
  // 往下走碰到的
  assert.equal(owned(ink(3, 12), 10, 1, 40), true)
  assert.equal(owned(ink(12, 3), 10, 1, 40), false)
})

test('图里多出旁边的字看得出来；源码里本来就加了的不算', () => {
  const old = 'the last row of the first table 3 2 table two title group count sample a 1 b 2 the next paragraph starts here'.split(' ')
  const from = old.indexOf('two') - 1
  const own = old.map((_, i) => i).slice(from, from + 10)
  const fresh = [...old.slice(3, 9), ...old.slice(from, from + 10)]
  const all = fresh.map((_, i) => i)
  const same = (j: number) => j > 5
  assert.equal(leaking({ words: old, own }, { words: fresh, own: all }, same, ' '), true)
  assert.equal(leaking({ words: old, own }, { words: fresh, own: all }, same, ` ${fresh.join(' ')} `), false)
  assert.equal(leaking({ words: old, own }, { words: fresh, own: all.slice(6) }, () => true, ' '), false)
  // 夹在中间的一行，只是正文里也提到过
  const middle = [...old.slice(from, from + 8), ...'the last row of the first'.split(' '), ...'c 3 d 4 e 5 f 6'.split(' ')]
  assert.equal(leaking({ words: old, own }, { words: middle, own: middle.map((_, i) => i) }, (j) => j < 8 || j > 13, ' '), false)
})

test('新加的公式和旁边的公式有一截一样，不算带进来的', () => {
  const near = 'the loss is 1 n n i 1 l x i here'.split(' ')
  const fresh = 's 1 n n i 1 x i x 2 this gives the spread'.split(' ')
  assert.equal(leaking({ words: near, own: [near.length - 1] }, { words: fresh, own: fresh.map((_, i) => i) }, () => false, ' '), false)
})

test('只删了几句的按删除显示；和新版对不上时换整块', () => {
  const change = (candidate: string, more: Partial<Change> = {}): Change => ({ id: 'c', file: 'main.tex', offset: 0, original: '\\begin{table}\\caption{Prices by year}\\input{prices}\\fignote{Prices are in 2020 dollars.}\\end{table}', candidates: [candidate], chosen: 0, note: '', annotationIds: [], rolling: 0, seen: false, ...more })
  const c = change('\\begin{table}\\caption{Prices by year}\\input{prices}\\end{table}')
  assert.deepEqual(cutOf(c)!.map((x) => x.text), ['Prices are in 2020 dollars.'])
  assert.equal(cutOf({ ...c, chosen: -1 }), null)
  assert.equal(cutOf({ ...c, file: PLAIN }), null)
  refute(c)
  assert.equal(cutOf(c), null)
})

test('整行都是上文末尾的字，不算进框里；行里有自己的字就留下', () => {
  const row = (s: string) => s.split(' ')
  const before = row('proof of proposition 3 1 recall that l θ λ is the miscoverage loss')
  const own = row('l θ λ pr s z λ')
  // 符号在源码和页面上写法不同
  assert.equal(strays([row('recall that lscp θ λ is the miscoverage loss'), row('lscp θ λ 2 pr s')], before, own), 1)
  // 上文占了两行
  assert.equal(strays([row('proof of proposition 3 1 recall that'), row('lscp θ λ is the miscoverage loss'), row('lscp θ λ 2')], before, own), 2)
  assert.equal(strays([row('where'), row('q 1 α')], row('by lei et al where'), row('q 1 α')), 1)
  // 行末起是自己的
  assert.equal(strays([row('is the miscoverage loss based on this one'), row('would predict that')], before, row('based on this one would predict that')), 0)
  assert.equal(strays([row('is the miscoverage loss x'), row('lies in the set')], before, row('x lies in the set')), 0)
  // 自己的开头恰好和上文的末尾一样
  assert.equal(strays([row('is the miscoverage loss'), row('of the rule')], before, row('is the miscoverage loss of the rule')), 0)
  // 整块不会一行不剩
  assert.equal(strays([row('is the miscoverage loss')], before, own), 0)
})

test('换上的写法只剩括号和换行，也是删除', () => {
  const c = (original: string, now: string) => ({ id: 'c', file: 'main.tex', original, candidates: [now], chosen: 0 }) as any as Change
  assert.ok(dropped(c('A sentence goes.', '')))
  assert.ok(dropped(c(' The last sentence of the note.}}{\\FL', '}}{\\FL')))
  assert.ok(dropped(c('\\caption{A sentence goes.}\\label{fig}', '\\caption{}\\label{fig}')))
  assert.ok(!dropped(c('$\\beta\\neq 2$ always', '$\\beta\\neq$')))
  assert.ok(!dropped(c('{\\alpha and more}', '{\\alpha}')))
  assert.ok(!dropped(c('One. Two.', 'One.')))
  assert.ok(!dropped(c('two', '$2$')))
  assert.ok(!dropped(c('Yes.', '\\checkmark~done.')))
})

test('保留下来的公式、命令和标点仍然印出来，不算删除', () => {
  for (const [original, now] of [
    ["$\\beta,\\beta'$", '$\\beta$'], ['$\\pi/2$', '$\\pi$'], ['\\ours{} model', '\\ours{}'],
    ['\\checkmark & \\checkmark', '\\checkmark'], ['Really?', '?'], ['Word and \\&', '\\&'],
    ['\\maketitle More words', '\\maketitle']
  ]) assert.equal(dropped({ file: 'main.tex', original, candidates: [now], chosen: 0 } as Change), false, now)
})

test('通栏的图注很长、下面两栏没有排满的一页，仍是双栏；绕着图排的一页不是', () => {
  const columns = rows(40, [[0.1, 0.38], [0.52, 0.38]])
  const prose = rows(30, [[0.12, 0.76]])
  const down = (n: number, items: ReturnType<typeof rows>) => items.map((it) => ({ ...it, y: it.y + n / 50 }))
  const figure = [...rows(24, [[0.1, 0.8]]), ...down(25, rows(12, [[0.1, 0.38]])), word(0.49, 0.02, 42)]
  assert.deepEqual(divided([columns, figure, prose]), [true, true, false])
  const wrapped = [...rows(10, [[0.12, 0.76]]), ...down(10, rows(12, [[0.12, 0.37]])), ...down(22, rows(10, [[0.12, 0.76]]))]
  assert.deepEqual(divided([columns, wrapped, prose]), [true, false, false])
  assert.deepEqual(divided([prose, figure, prose]), [false, false, false])
})

test('一行字在正中断成两截、又夹着许多上下标的一页，不是双栏', () => {
  const math = [...rows(20, [[0.12, 0.374], [0.501, 0.379]]), ...rows(40, [[0.2, 0.006]]).map((it) => ({ ...it, y: it.y / 2 + 0.057 }))]
  const short = rows(5, [[0.12, 0.35]]).map((it) => ({ ...it, y: it.y + 0.42 }))
  assert.deepEqual(divided([[...math, ...short]]), [false])
  // 上面是整行的字和表，下面绕着一张窄表排：跟着别的页
  const wrapped = [...rows(9, [[0.12, 0.76]]), ...rows(14, [[0.2, 0.05], [0.6, 0.05]]).map((it) => ({ ...it, y: it.y + 0.2 })), ...rows(14, [[0.12, 0.37], [0.51, 0.37]]).map((it) => ({ ...it, y: it.y + 0.5 }))]
  assert.deepEqual(divided([rows(30, [[0.12, 0.76]]), wrapped]), [false, false])
  assert.deepEqual(divided([rows(30, [[0.12, 0.37], [0.51, 0.37]])]), [true])
})

test('版心不在正中的双栏：右栏贴着页面的中线开始，也是双栏', () => {
  const main = rows(40, [[0.09, 0.383], [0.502, 0.385]])
  // 附录是通栏的，多半是公式：不跟着正文算成双栏
  const proofs = [...rows(12, [[0.09, 0.797]]), ...rows(26, [[0.3, 0.1], [0.42, 0.02]]).map((it) => ({ ...it, y: it.y + 0.3 }))]
  assert.deepEqual(divided([main, main, main, proofs]), [true, true, true, false])
})
