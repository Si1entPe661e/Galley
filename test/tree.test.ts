import assert from 'node:assert/strict'
import { test } from 'node:test'
import { entire } from '../src/shared/steps'
import { type Row, called, folded, graph, joinable, keyOf, lineOf, rounds, rowsOf } from '../src/shared/tree'
import type { Version } from '../src/shared/types'

type V = { id: string; parentId: string | null; merged?: string[]; status: 'ready' | 'writing' | 'conflict' | 'compiling' | 'failed'; name?: string; starts?: boolean }
const v = (id: string, parentId: string | null, more: Partial<V> = {}): V => ({ id, parentId, status: 'ready', ...more })
const show = (list: V[], current: string, open: string[] = [], whole: string | null = null) =>
  rowsOf(list, current, new Set(open), whole)
    .map((r) => (r.kind === 'version' ? r.v.id : `${r.open ? '[-' : '['}${r.ids.join('')}]`))
    .join(' ')
const groups = (list: V[]) => rounds(list).map((r) => r.map((v) => v.id).join('')).join(' ')
/** 原稿之后一版接一版。 */
const line = (n: number, more: Record<string, Partial<V>> = {}) => 'abcdefgh'.slice(0, n).split('').map((id, i, all) => v(id, all[i - 1] ?? null, more[id]))

test('合并的结果和合并前的各版归成一组，没合并进来的、原稿和共同来源留在外面', () => {
  const list = [v('a', null), v('b', 'a'), v('c', 'b'), v('d', 'b'), v('e', 'b'), v('f', 'c', { merged: ['d'] })]
  assert.equal(show(list, 'f'), 'a b [cdf] e')
  assert.equal(show(list, 'f', ['f']), 'a b [-cdf] c d f e')
  // 正在看合并前的一版时是展开的
  assert.equal(show(list, 'c'), 'a b [-cdf] c d f e')
  // 还没合并好的不收；拆开以后不收，还能收回去
  assert.equal(show(list.map((x) => (x.id === 'f' ? { ...x, status: 'conflict' as const } : x)), 'f'), 'a [bc] d e f')
  const apart = list.map((x) => (x.id === 'f' ? { ...x, starts: true } : x))
  assert.equal(show(apart, 'f'), 'a [bc] d e f')
  assert.deepEqual([joinable(apart, 'f'), joinable(list, 'f')], [true, false])
  // 合并的结果再合并，连里面的一起收；同一版合并过两次，留在先合并的那组
  const again = [...list, v('g', 'f'), v('h', 'g', { merged: ['e'] })]
  assert.equal(groups(again), 'a b cdefgh')
  const twice = [...list, v('h', 'e', { merged: ['d'] })]
  assert.equal(groups(twice), 'a b cdf eh')
  assert.equal(graph(twice, rowsOf(twice, 'h', new Set())).edges.length, 4)
})

test('连续的修改自动归成一组：原稿、合并和分支都另算', () => {
  assert.equal(groups(line(5)), 'a bcde')
  // 从中间另开一支：先改出的那版接着算，后来的另起一组
  assert.equal(groups([...line(4), v('x', 'c'), v('y', 'x')]), 'a bcd xy')
  // 合并连同之前的各版归成一组，之后的再另起
  const merged = [v('a', null), v('b', 'a'), v('c', 'b'), v('d', 'a'), v('e', 'd'), v('m', 'c', { merged: ['e'] }), v('n', 'm'), v('o', 'n')]
  assert.equal(groups(merged), 'a bcdem no')
  assert.equal(show(merged, 'o'), 'a [bcdem] [no]')
  assert.deepEqual(rounds(merged).map(keyOf), ['a', 'm', 'n'])
  // 失败的一版总看得见：后面的另起一组，手动也接不上
  assert.equal(groups(line(5, { c: { status: 'failed' } })), 'a bc de')
  assert.equal(groups(line(5, { c: { status: 'failed' }, d: { starts: false } })), 'a bc de')
  assert.equal(lineOf(line(5, { c: { status: 'failed' } }), ['b', 'd']), null)
  // 起过名字的一版是一组的结尾；默认的名字不算
  assert.equal(groups(line(5, { b: { name: '版本 2' }, c: { name: '投稿' }, d: { name: 'Version 4' } })), 'a bc de')
})

test('收起时只有一行；看中间的就展开，合起来看不影响', () => {
  const list = line(5)
  assert.equal(show(list, 'e'), 'a [bcde]')
  assert.equal(show(list, 'a'), 'a [bcde]')
  assert.equal(show(list, 'e', [], 'b'), 'a [bcde]')
  assert.equal(show(list, 'c'), 'a [-bcde] b c d e')
  assert.equal(show(list, 'e', ['b'], 'b'), 'a [-bcde] b c d e')
})

test('组的名字写明是哪几版', () => {
  assert.equal(called(['Version 2', '版本 3', 'Version 4']), 'Versions 2–4')
  assert.equal(called(['Version 2', 'Version 3', 'Version 5', 'Version 7', 'Version 8']), 'Versions 2–3, 5, 7–8')
  assert.equal(called(['Version 2', 'Draft', 'Version 4']), 'Versions 2, 4, Draft')
})

test('手动调整：另起一组、并入上一组、把几版折成一组', () => {
  assert.equal(groups(line(6, { d: { starts: true } })), 'a bc def')
  const cut = line(6, { d: { starts: true } })
  assert.deepEqual(cut.map((x) => joinable(cut, x.id)), [false, false, false, true, false, false])
  // 起过名字、更新过源文件之后，也能并回去
  assert.equal(groups(line(4, { c: { name: '投稿' }, d: { starts: false } })), 'a bcd')
  const fold = (list: V[], ids: string[]) => {
    const to = folded(list, lineOf(list, ids)!)
    return groups(list.map((x) => (to.has(x.id) ? { ...x, starts: to.get(x.id) } : x)))
  }
  // 选两头，中间的也算；前后各成一组
  assert.equal(fold(line(7), ['e', 'c']), 'a b cde fg')
  assert.equal(fold(line(6, { d: { starts: true } }), ['c', 'd']), 'a b cd ef')
  const fork = [...line(4), v('x', 'c')]
  assert.equal(fold(fork, ['c', 'x']), 'a b cx d')
  assert.equal(lineOf(fork, ['d', 'x']), null)
  assert.equal(lineOf(fork, ['a', 'b']), null)
  assert.equal(lineOf([...line(3), v('x', 'a'), v('m', 'c', { merged: ['x'] })], ['c', 'm']), null)
})

const drawn = (r: Row<V>) => r.kind === 'version' || !r.open

/** 主线上不断分出三支，合并两支再接着改。 */
function many(n: number) {
  const list = [v('0', null)]
  let main = '0'
  while (list.length < n) {
    const add = (p: string, more = {}) => (list.push(v(String(list.length), p, more)), list.at(-1)!.id)
    const a = add(add(main))
    const b = add(add(main))
    add(main)
    main = add(a, { merged: [b] })
  }
  return list
}

test('版本很多时，轨道用完让给后面的，线与别的版本不相叠', () => {
  for (const [list, open] of [[many(200), []], [many(200), many(200).filter((x) => x.merged).map((x) => x.id)]] as const) {
    const rows = rowsOf(list, list.at(-1)!.id, new Set(open))
    const { lane, lanes, edges } = graph(list, rows)
    assert.ok(lanes <= (open.length ? 5 : 3), `${lanes} 条轨道`)
    for (const e of edges) {
      assert.ok(e.from < e.to)
      // 竖线所在的轨道上，中间不能有别的版本；展开了的标题不画点，线从旁边过去
      const at = e.joins ? lane[e.from] : lane[e.to]
      if (!e.aside) for (let i = e.from + 1; i < e.to; i++) if (drawn(rows[i])) assert.notEqual(lane[i], at, `${e.from}→${e.to} 压在第 ${i} 行上`)
    }
  }
  // 只算自己用掉的时间，机器忙时不受影响
  const start = process.cpuUsage()
  const list = many(1000)
  graph(list, rowsOf(list, '0', new Set()))
  assert.ok(process.cpuUsage(start).user < 3e6)
})

test('上级后来又在原地改过的，不接在它正下方', () => {
  const list = [{ id: 'a', parentId: null, status: 'ready' as const }, { id: 'b', parentId: 'a', status: 'ready' as const }, { id: 'c', parentId: 'b', status: 'ready' as const, behind: ['b'] }]
  const lanes = (l: typeof list) => graph(l, rowsOf(l, 'c', new Set())).lane
  assert.deepEqual(lanes(list), [0, 0, 1])
})

test('收起来的一组接上前后的版本，展开后不留断线', () => {
  const list = [v('a', null), v('b', 'a'), v('c', 'a'), v('d', 'b', { merged: ['c'] }), v('e', 'd')]
  const closed = graph(list, rowsOf(list, 'e', new Set()))
  assert.deepEqual(closed.edges.map((e) => [e.from, e.to]), [[0, 1], [1, 2]])
  assert.equal(closed.lanes, 1)
  const open = graph(list, rowsOf(list, 'e', new Set(['d'])))
  assert.deepEqual(open.edges.map((e) => [e.from, e.to]).sort(), [[0, 2], [0, 3], [2, 4], [3, 4], [4, 5]])
})

test('随意分支、合并、拆开，线总是从上往下，每一版都在，最新的不会收起来看不见', () => {
  let seed = 7
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  for (let t = 0; t < 3000; t++) {
    const list: V[] = [v('0', null)]
    const above = [new Set(['0'])]
    for (let i = 1, n = 4 + Math.floor(rnd() * 14); i < n; i++) {
      const p = rnd() < 0.6 ? i - 1 : Math.floor(rnd() * i)
      const q = 1 + Math.floor(rnd() * i)
      const joins = i > 2 && rnd() < 0.3 && q < i && !above[p].has(String(q))
      list.push(v(String(i), String(p), { status: rnd() < 0.05 ? 'failed' : 'ready', ...(joins && { merged: [String(q)] }), ...(rnd() < 0.08 && { starts: rnd() < 0.7 }) }))
      above.push(new Set([String(i), ...above[p], ...(joins ? above[q] : [])]))
    }
    const all = rounds(list)
    const what = JSON.stringify(list.map((x) => [x.id, x.parentId, x.merged, x.starts, x.status]))
    assert.equal(all.flat().length, list.length, what)
    const used = new Set(list.flatMap((x) => [x.parentId, ...(x.merged ?? [])]))
    for (const r of all) for (const x of r.slice(0, -1)) assert.ok(used.has(x.id), `${x.id} ${what}`)
    for (const open of [[], all.map(keyOf)]) {
      const rows = rowsOf(list, String(list.length - 1), new Set(open))
      const { edges } = graph(list, rows)
      assert.ok(edges.every((e) => e.from < e.to), what)
      const met = new Set(edges.flatMap((e) => [e.from, e.to]))
      if (rows.length > 1) rows.forEach((r, i) => assert.equal(met.has(i), drawn(r), `第 ${i} 行 ${what}`))
    }
  }
})

test('合并过的版本又在原地改，再和同一版合并：两次合并互相交错，列表照样画得出来', () => {
  const base = [v('1', null), v('2', '1', { name: 'Version 2' }), v('3', '2'), v('4', '1')]
  for (const [a, b] of [['4', '3'], ['3', '4']])
    for (const [c, d] of [['4', '2b'], ['2b', '4']]) {
      const all = entire([...base, v('5', a, { merged: [b] }), { ...v('2b', '2', { name: 'Version 2' }), stays: true }, v('6', c, { merged: [d] })] as Version[])
      for (const current of all) for (const open of [[], rounds(all).map(keyOf)]) assert.doesNotThrow(() => graph(all, rowsOf(all, current.id, new Set(open))))
    }
})
