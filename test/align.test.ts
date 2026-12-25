import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Flow, GAP, Pin, lined, meet, pairs, starts } from '../src/renderer/flow'
import type { TextIndex } from '../src/renderer/pdf'

const SIZE: [number, number] = [595, 842]

/** 一段正文或一张表：几行、行距多少，字小不小。表不拆到两页，里面多是数字。 */
type Block = { id: string; lines: number; pitch?: number; whole?: boolean; small?: boolean; before?: number }
const text = (id: string, lines: number): Block => ({ id, lines })
const table = (id: string, lines: number, pitch = 10): Block => ({ id, lines, pitch, whole: true })

/** 排成一份 PDF；at 是每行的位置。 */
function paper(blocks: Block[]) {
  const words: string[] = []
  const spots: { page: number; y: number; h: number }[] = []
  const at = new Map<string, number>()
  let page = 0
  let y = 72
  for (const { id, lines, pitch = 14, whole, small, before = 0 } of blocks) {
    y += before
    if (whole && y + lines * pitch > 770) [page, y] = [page + 1, 72]
    for (let i = 0; i < lines; i++, y += pitch) {
      if (y + pitch > 770) [page, y] = [page + 1, 72]
      at.set(`${id} ${i}`, page * (SIZE[1] + GAP) + y)
      for (let k = 0; k < 10; k++) {
        words.push(whole ? `${id}${i}0${k}` : `${id}${i}${'abcdefghij'[k].repeat(4)}`)
        spots.push({ page, y: y / SIZE[1], h: (small ? 8 : 10) / SIZE[1] })
      }
    }
  }
  const sizes = Array.from({ length: page + 1 }, () => SIZE)
  return { index: { words, spot: (i: number) => spots[i] } as unknown as TextIndex, sizes, at, length: starts(sizes).at(-1)! }
}

function match(old: Block[], fresh: Block[], pin?: (a: Map<string, number>, b: Map<string, number>) => [number, number]) {
  const [a, b] = [paper(old), paper(fresh)]
  const base = new Flow(pairs(a.index, b.index, a.sizes, b.sizes))
  const flow = pin ? base.through(pin(a.at, b.at)) : base
  /** 两侧都有的行里，最多连着几行对不上。 */
  const missed = (only = /./) => {
    let [run, most] = [0, 0]
    for (const [id, u] of a.at) {
      const v = b.at.get(id)
      if (v === undefined || !only.test(id)) continue
      run = Math.abs(flow.cross(u, 0) - v) < 1 && Math.abs(flow.cross(v, 1) - u) < 1 ? 0 : run + 1
      most = Math.max(most, run)
    }
    return most
  }
  let was = -Infinity
  for (let u = 0; u <= a.length; u++) {
    const v = flow.cross(u, 0)
    assert.ok(v >= was, `旧稿往下走，新稿却往上：${u}`)
    was = v
  }
  return { a, b, base, flow, missed }
}

const T = table('t', 14)
const T2 = table('s', 10)

test('表格变高、行距变大、前面加页或删页：两侧同一行仍然对齐', () => {
  const old = [text('a', 60), T, text('b', 80), table('s', 10), text('c', 95)]
  // 只有三四行换了页时不来回跳
  const level = (a: Block[], b: Block[]) => { const n = match(a, b).missed(); assert.ok(n <= 4, `连着 ${n} 行对不上`) }
  assert.equal(match(old, old).missed(), 0)
  level(old, old.map((b) => (b === T ? table('t', 14, 24) : b)))
  level(old, old.map((b) => ({ ...b, pitch: (b.pitch ?? 14) * 1.3 })))
  level(old, [text('new', 150), ...old])
  level([text('gone', 150), ...old], old)
  // 从中间删去或加上几页，之后的照样对得上
  level(old, old.toSpliced(2, 1))
  level(old, old.toSpliced(3, 0, text('new', 200)))
})

test('表格挪到别处：正文不跟着它走', () => {
  const old = [text('a', 60), T, text('b', 80), text('c', 90)]
  const { missed } = match(old, [old[0], old[2], old[3], T])
  assert.equal(missed(/^[abc]/), 0)
})

test('表格与它前面的正文换了先后：正文行数少一些，也仍跟着正文', () => {
  for (const [rows, lines, note] of [[30, 12, 0], [14, 8, 0], [30, 12, 6]]) {
    const [a, b, t] = [text('a', 60), text('b', lines), [table('t', rows), { ...text('n', note), small: true }]]
    const [c, d] = [text('c', 60), text('d', 60)]
    for (const [old, fresh] of [[[a, b, ...t, c, d], [a, ...t, b, c, d]], [[a, ...t, b, c, d], [a, b, ...t, c, d]]]) {
      const n = match(old, fresh).missed(/^[a-d]/)
      assert.ok(n <= 4, `${rows} 行的表，${lines} 行正文，${note} 行注释：连着 ${n} 行正文对不上`)
    }
  }
  // 只有表时照样对着表
  const only = [table('t', 40), table('s', 40), table('r', 40)]
  assert.equal(match(only, [text('new', 30), ...only]).missed(), 0)
})

test('文献、注释这样的小字也照样跟着；注释写得比正文还多时，跟的仍是正文', () => {
  const small = (id: string, lines: number, pitch = 11): Block => ({ id, lines, pitch, small: true })
  const old = [text('a', 90), small('r', 130)]
  for (const fresh of [old.map((b) => ({ ...b, pitch: (b.pitch ?? 14) * 1.6 })), [text('new', 9), ...old], [text('new', 60), ...old]]) {
    const n = match(old, fresh).missed()
    assert.ok(n <= 4, `连着 ${n} 行对不上`)
  }
  // 每页下面都有注释。前面加了十行，正文往后挪，注释留在原来那一页
  const body = Array.from({ length: 60 }, (_, i) => text(`b${i}x`, 5))
  const page = (from: number, i: number) => [...body.slice(Math.max(0, i * 5 + from), i * 5 + 5 + from), small(`n${i}x`, 31)]
  const pages = Array.from({ length: 12 }, (_, i) => i)
  const { a, missed } = match(pages.flatMap((i) => page(0, i)), [text('new', 10), ...pages.flatMap((i) => page(-2, i))])
  assert.equal(a.sizes.length, 12)
  assert.ok(missed(/^b/) <= 4, `连着 ${missed(/^b/)} 行正文对不上`)
})

test('只有一侧多出一截空白，或图旁边多出几页：停在哪里都对得上面或下面，不停在半路', () => {
  const [a0, b0] = [text('a', 20), text('b', 20)]
  const figure = { ...b0, before: 100 }
  for (const [old, fresh, more] of [[[a0, b0], [a0, { ...b0, before: 200 }], 200], [[a0, figure], [a0, text('new', 150), figure], 2000]] as const) {
    const { a, b, flow } = match([...old], [...fresh])
    const [from, to] = [a.at.get('a 19')!, a.at.get('b 0')!]
    const [above, below] = [b.at.get('a 19')! - from, b.at.get('b 0')! - to]
    assert.equal(Math.round(above), 0)
    assert.ok(below >= more)
    const between = Array.from({ length: Math.round(to - from) * 10 }, (_, i) => from + i / 10).filter((u) => [above, below].every((d) => Math.abs(flow.cross(u, 0) - u - d) > 1))
    assert.ok(between.length <= 1, `${between}`)
  }
})

test('只多出一行时，挨着它的两行也各在各的位置上，不按比例分摊', () => {
  const [a0, b0] = [text('a', 20), text('b', 20)]
  const { a, b, flow } = match([a0, b0], [a0, text('new', 1), b0])
  for (const [id, by] of [['a 19', 6], ['b 0', -6], ['b 0', 6]] as const) {
    const [u, v] = [a.at.get(id)! + by, b.at.get(id)! + by]
    assert.deepEqual([flow.line(u, 0), flow.line(v, 1)].map(Math.round), [v, u].map(Math.round), `${id} ${by}`)
  }
})

test('用户摆齐的一处一定照它的，离开那里以后仍按内容对齐', () => {
  // 表格变高以后，把两侧表格下面的注释摆齐，或摆得差几 pt
  const old = [text('a', 60), T, text('b', 80), text('c', 90)]
  const fresh = old.map((b) => (b === T ? table('t', 14, 24) : b))
  for (const off of [0, 6, -6, 60]) {
    const { a, b, flow, missed } = match(old, fresh, (x, y) => [x.get('t 6')!, y.get('t 6')! + off])
    const [u, v] = [a.at.get('t 6')!, b.at.get('t 6')! + off]
    assert.deepEqual([flow.cross(u, 0), flow.cross(v, 1)].map(Math.round), [v, u].map(Math.round))
    assert.equal(missed(/^[ac]/), 0, `${off}`)
  }
  // 摆到毫不相干的地方也照做
  const { a, b, flow } = match(old, fresh, (x, y) => [x.get('a 5')!, y.get('c 20')!])
  assert.equal(Math.round(flow.cross(a.at.get('a 5')!, 0)), Math.round(b.at.get('c 20')!))
})

/** 视图多高；1 px 就是 1 pt，纸的上面有 74 px。 */
const TALL = 900
const VIEW = { tall: TALL, toU: (px: number) => px - 74, toPx: (u: number) => u + 74 }
/** 两侧一起滚动；pin 是摆齐的一行和它当时的高度。to(k, x)：第 k 侧滚到 x 时另一侧在哪里。 */
function scrolling(old: Block[], fresh: Block[], pin?: { id: string; low: number }) {
  const { a, b, base } = match(old, fresh)
  const at = (id: string): [number, number] => [a.at.get(id)!, b.at.get(id)!]
  const held = pin && new Pin(base, at(pin.id), pin.low)
  return { at, ends: [a, b].map((p) => p.length + 74 - TALL), to: (k: number, x: number, on = held ?? null) => meet([VIEW, VIEW], base, on, k as 0 | 1, x) }
}

/** 正文加了几页、表变高、另一张表挪走。 */
const OLD = [text('a', 60), T, text('b', 40), T2, text('c', 170)]
const FRESH = [text('new', 45), text('a', 60), table('t', 14, 24), text('b', 40), text('more', 130), text('c', 170), T2]

test('摆齐的一行看得到时两侧一直一样高；滚走以后按内容对，不往回走；都回得到顶端', () => {
  for (const id of ['a 50', 't 0', 't 13', 'b 39', 'c 0', 'c 90', 's 4']) for (const low of [0.1, 0.42, 0.9]) for (const k of [0, 1]) {
    const { at, ends, to } = scrolling(OLD, FRESH, { id, low })
    const [line, there] = [at(id)[k], at(id)[1 - k]].map((u) => u + 74)
    let was = 0
    for (let x = 0; x <= ends[k]; x += 7) {
      const y = to(k, x)
      // 挪走的那张表过去以后，回到正文所在的地方
      assert.ok(y >= was || (id === 's 4' && was - y > TALL), `${id}：往下滚，另一侧却退了 ${was - y}`)
      was = y
      // 离顶端近时先顾着一起回到顶端
      if (Math.min(x, y) < TALL * 0.08) continue
      if (x <= line && x >= line - TALL) assert.ok(Math.abs(line - x - (there - y)) < 1e-6, `${id}：一侧在 ${line - x}，另一侧在 ${there - y}`)
      else {
        const [plain, edge] = [to(k, x, null), there - (x > line ? 0 : TALL)]
        assert.ok(Math.abs(y - plain) < 25 || (Math.abs(y - edge) < 1e-6 && (plain - edge) * (x - line) < 0), `${id}：滚走以后在 ${y}，按内容是 ${plain}`)
      }
    }
    assert.equal(to(k, 0), 0)
    // 摆齐时停在哪里，再滚回那里还是那样
    const [x, y] = [line, there].map((z) => z - low * TALL)
    if (Math.min(x, y) >= 0) assert.ok(Math.abs(to(k, x) - y) < 1e-6)
  }
})

test('开头相同、后面才多出几页：从顶端起就一样高', () => {
  for (const n of [20, 30]) for (const [old, fresh] of [[[text('a', n), text('b', 60)], [text('a', n), text('new', 150), text('b', 60)]], [[text('a', n), text('gone', 150), text('b', 60)], [text('a', n), text('b', 60)]]]) {
    const { at, to } = scrolling(old, fresh)
    // 视线走到相同的末行为止
    const end = at(`a ${n - 1}`)[0] + 74 - TALL * 0.42
    assert.ok(end > 30)
    for (const k of [0, 1]) for (let x = 0; x <= end; x += 7) assert.ok(Math.abs(to(k, x) - x) < 1, `${x} → ${to(k, x)}`)
  }
})

test('前面加了一页：看着加的那页时，另一侧等在顶端附近，到了相同的开头就一起走', () => {
  const { at, to } = scrolling([text('a', 120)], [text('new', 49), text('a', 120)])
  const [u, v] = at('a 0')
  for (let y = 0; y < v - u + 900; y += 7) {
    const x = to(1, y)
    const off = v - y - (u - x)
    if (y < v - u) assert.ok(x < TALL * 0.1, `还在看加的那页，另一侧已经走了 ${x}`)
    else assert.ok(Math.abs(off) < TALL * (y < v - u + 100 ? 0.1 : 0.03), `滚到 ${y}，相差 ${off}`)
  }
})

test('换另一侧接着滚：两侧都不跳', () => {
  for (const pin of [undefined, { id: 't 13', low: 0.42 }, { id: 'b 39', low: 0.1 }, { id: 'c 90', low: 0.9 }]) for (const k of [0, 1]) {
    const { ends, to } = scrolling(OLD, FRESH, pin)
    for (let x = 0; x <= ends[k]; x += 7) {
      const y = to(k, x)
      const back = to(1 - k, y)
      // 这一侧多出一截、另一侧站着等的地方，只回得到其中一处
      assert.ok(Math.abs(back - x) < 1e-3 || Math.abs(to(k, back) - y) < 1e-3, `${x} → ${y} → ${back}`)
    }
  }
})

test('一章挪到了后面：摆齐其中一行，就跟着读完这一章，中间夹着别处的表也一样；出了这一章又按内容对', () => {
  const [A, B, B2, C, D, E] = [text('a', 90), text('b', 60), text('p', 60), text('c', 150), text('d', 100), text('e', 70)]
  const lines = ['b', 'p'].flatMap((id) => Array.from({ length: 60 }, (_, i) => `${id} ${i}`))
  for (const fresh of [[A, C, D, T2, B, B2, E], [A, C, D, B, T2, B2, E]]) for (const id of ['b 3', 'b 50', 'p 50']) for (const k of [0, 1]) {
    const { at, ends, to } = scrolling([A, B, B2, C, D, T2, E], fresh, { id, low: 0.42 })
    const [first, last] = [lines[0], lines.at(-1)!].map((x) => at(x)[k])
    let [level, all] = [0, 0]
    for (let x = 0; x <= ends[k]; x += 7) {
      const line = at(id)[k] + 74
      if (x <= line && x >= line - TALL) continue
      const u = x + 0.42 * TALL - 74
      if (u < first || u > last) {
        if (u < first - 20 || u > last + 20) assert.ok(Math.abs(to(k, x) - to(k, x, null)) < 25, `${id}：在 ${u} 仍跟着挪走的一章`)
        continue
      }
      // 眼前这一行在另一侧也在眼前；停在夹着的表里时，看它前后的行
      const near = lines.map(at).sort((p, q) => Math.abs(p[k] - u) - Math.abs(q[k] - u))[0]
      all++
      if (Math.abs(near[1 - k] + 74 - to(k, x) - 0.42 * TALL - (near[k] - u)) < 25) level++
    }
    // 两侧换页的地方不同，页边上会差一点
    assert.ok(all > 40 && level > all * 0.6, `${id}：这一章里 ${all} 处只有 ${level} 处一样高`)
  }
})

test('分开又锁定，用户摆齐的是哪一行：差不到半行，最齐的，离视线近的；行距变了的表格里碰巧齐的不算', () => {
  /** 眼前各行在左侧的高度，和右侧比它低多少：正文、一张 14 行的表、正文，表从 top 开始，每行比原来多占 4 px；右侧滚过了 dy。 */
  const seen = (top: number, dy: number) => [
    ...Array.from({ length: 40 }, (_, i) => [top - 24 - 14 * i, 0]),
    [top - 12, 0],
    ...Array.from({ length: 14 }, (_, i) => [top + 10 * i, 4 * i]),
    ...Array.from({ length: 40 }, (_, i) => [top + 150 + 14 * i, 56])
  ].map(([y, off]): [number, number] => [y, y + off - dy])
  const eye = TALL * 0.42
  for (let dy = 9; dy < 48; dy++) for (const top of [560, 700]) {
    // 正文被推开了一点，表里总有一行又是齐的：不是用户摆的
    assert.equal(lined(seen(top, dy), TALL), undefined, `${top} ${dy}`)
  }
  for (let dy = 9; dy < 48; dy++) {
    // 正看着这张表：摆的就是那一行
    const rows = seen(eye - 60, dy)
    const [y, z] = rows[lined(rows, TALL)!]
    assert.ok(Math.abs(y - z) <= 2 && y > eye - 61 && y < eye + 71, `${dy}：${[y, z]}`)
  }
  // 表后面的正文摆齐了，就照它，取离视线近的；差不到半行也算
  for (const slip of [0, 5, -7]) assert.equal(seen(100, 56 + slip)[lined(seen(100, 56 + slip), TALL)!][0], 376)
  assert.equal(lined(seen(100, 66), TALL), undefined)

  // 只有一行齐的：挪走的图表的标题，也照它；有更齐的就照更齐的；看不到的不算
  const text = Array.from({ length: 60 }, (_, i): [number, number] => [14 * i, 14 * i - 300])
  assert.equal(lined([...text, [705, 703]], TALL), 60)
  assert.equal(lined([...text, [380, 387], [705, 703]], TALL), 61)
  assert.equal(lined([...text, [380, 389]], TALL), undefined)
  assert.equal(lined([[-3, -3], [TALL + 2, TALL + 2]], TALL), undefined)
  assert.equal(lined([], TALL), undefined)
})

test('去一处修改或批注：另一侧还没有找到时照它上面的一行，找成了别处时照它旁边的文字', () => {
  const { a, b, base } = match([text('a', 60), text('b', 80)], [text('new', 70), text('a', 60), T, text('b', 80)])
  for (const id of ['a 5', 'b 40']) {
    const [u, v, wrong] = [a.at.get(id)!, b.at.get(id)!, b.at.get('b 70')!]
    assert.equal(base.beside(u, 0, v), v)
    assert.equal(base.beside(v, 1, u), u)
    assert.ok(Math.abs(base.beside(u, 0, wrong) - v) < 1)
  }
  // 表只有右侧有，左侧停在它上面那一行后面
  assert.ok(Math.abs(base.under(b.at.get('t 5')!, 1) - a.at.get('a 59')! - (b.at.get('t 5')! - b.at.get('a 59')!)) < 1)
  // 旁边没有对得上的文字：只能信它
  assert.equal(base.beside(b.at.get('new 30')!, 1, 500), 500)
})

test('没有相同的文字时按原位置对应', () => {
  const { flow } = match([text('a', 60)], [text('b', 60)])
  assert.deepEqual([flow.cross(300, 0), flow.cross(300, 1)], [300, 300])
})

test('一百多页也很快', () => {
  const old = Array.from({ length: 60 }, (_, i) => [text(`p${i}x`, 90), table(`t${i}x`, 14)]).flat()
  const [a, b] = [paper(old), paper(old.map((x) => (x.whole ? { ...x, pitch: 18 } : x)))]
  assert.ok(a.sizes.length > 100)
  const from = performance.now()
  const flow = new Flow(pairs(a.index, b.index, a.sizes, b.sizes))
  const took = performance.now() - from
  assert.ok(took < 3000, `${took}`)
  assert.equal(Math.round(flow.cross(a.at.get('p59x 80')!, 0)), Math.round(b.at.get('p59x 80')!))
})
