import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parse, view } from '../src/main/synctex'

// 照着 TeX 记的写几页：长度写 bp，换成它的单位
const sp = (n: number) => Math.round(n * 65781.76)
type Kids = string[]
const box = (open: '[' | '(', line: number, x: number, y: number, w: number, h: number, d: number, kids: Kids) => [`${open}1,${line}:${sp(x)},${sp(y)}:${sp(w)},${sp(h)},${sp(d)}`, ...kids, open === '[' ? ']' : ')']
const vbox = (line: number, x: number, y: number, w: number, h: number, kids: Kids[]) => box('[', line, x, y, w, h, 0, kids.flat())
const hbox = (line: number, x: number, y: number, w: number, kids: Kids, h = 8, d = 2) => box('(', line, x, y, w, h, d, kids)
/** 印到 x 为止的几个字，和后面的空白：空白记的是读到它的那一行，at 是下一个字的开头。 */
const ink = (line: number, x: number) => `x1,${line}:${sp(x)},0`
const glue = (line: number, at: number) => `g1,${line}:${sp(at)},0`
/** 一段的末行，字后面一直空到右边。 */
const fill = (line: number, x: number, from: number) => [`k1,${line}:${sp(x)},0:${sp(x - from)}`, glue(line, x)]
const page = (n: number, last: number, kids: Kids[]) => [`{${n}`, ...vbox(last, 60, 740, 480, 700, [hbox(last, 60, 40, 480, [ink(last, 200)]), vbox(last, 60, 700, 480, 640, kids), hbox(last, 60, 730, 480, [ink(last, 300)])]), `}${n}`]
const file = (...pages: string[][]) => parse(['SyncTeX Version:1', 'Input:1:/tmp/build/./main.tex', 'Magnification:1000', 'Unit:1', 'X Offset:0', 'Y Offset:0', 'Content:', ...pages.flat(), 'Postamble:'].join('\n'))
const at = (sync: ReturnType<typeof file>, from: number, to = from) => view(sync, ['/tmp/build/./main.tex'], from, to).map((b) => [b.page, b.x0, b.x1, b.y0].map((v) => Math.round(v)))

test('一行源码只占它自己的那几个字：换行、公式上面的一行、页眉页脚都不算', () => {
  // 一段话写在第 4、5 行，第 6 行起是公式；整段排完才读到第 6 行
  const sync = file(
    page(1, 9, [
      hbox(6, 60, 100, 480, [ink(4, 90), glue(4, 94), ink(4, 300), glue(4, 304), ink(5, 540)]),
      hbox(6, 60, 112, 480, [ink(5, 100), glue(5, 104), ink(5, 160), ...fill(6, 540, 160)]),
      hbox(8, 200, 140, 340, [ink(8, 300), glue(8, 500), ink(8, 540)]),
      hbox(9, 60, 170, 480, [ink(9, 120), glue(9, 124), ink(9, 400), ...fill(9, 540, 400)])
    ])
  )
  assert.deepEqual(at(sync, 4), [[1, 60, 540, 92]])
  assert.deepEqual(at(sync, 5), [[1, 304, 540, 92], [1, 60, 160, 104]])
  assert.deepEqual(at(sync, 6, 8), [[1, 200, 540, 132]])
  // 翻页时读到第 9 行，页眉和页码也记着它
  assert.deepEqual(at(sync, 9), [[1, 60, 400, 162]])
})

test('写在参数里的几行没有记，算在参数结束的那一行上，不往前找', () => {
  const sync = file(page(1, 3, [hbox(3, 60, 100, 480, [ink(3, 90), glue(3, 94), ink(3, 200), ...fill(3, 540, 200)])]), page(2, 12, [hbox(9, 100, 200, 300, [ink(9, 180), glue(9, 184), ink(9, 400)])]))
  assert.deepEqual(at(sync, 7), [[2, 100, 400, 192]])
})

test('缩放过的表格，记的是原来的大小，照外面的框缩回去', () => {
  // 原来 200 宽，缩成 100
  const row = hbox(5, 100, 180, 200, [ink(5, 140), glue(5, 200), ink(5, 300)], 16, 4)
  const sync = file(page(1, 9, [hbox(6, 100, 180, 100, hbox(5, 100, 180, 0, vbox(5, 100, 184, 200, 20, [row]).map((l) => l.replace(`${sp(184)}:${sp(200)},${sp(20)},0`, `${sp(180)}:${sp(200)},${sp(16)},${sp(4)}`)), 8, 2), 8, 2)]))
  assert.deepEqual([...new Set(at(sync, 5).map(String))], ['1,100,200,172'])
})

test('一行生成上万个框，逐个追加时不反复复制已有的框', () => {
  const n = 30000
  const sheet = page(1, 9, Array.from({ length: n }, (_, i) => hbox(7, 60, 100 + i % 500, 100, [ink(7, 150)])))
  const start = process.cpuUsage()
  const sync = file(sheet)
  const { user, system } = process.cpuUsage(start)
  assert.equal(at(sync, 7).length, n)
  assert.ok(user + system < 1_000_000, '解析耗费了一秒以上的 CPU 时间')
})
