import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Row, folded, graph, hidden, joinable, lineOf, roundKey, rounds, rowsOf } from '../src/shared/tree'

type V = { id: string; parentId: string | null; merged?: string[]; status: 'ready' | 'writing' | 'conflict' | 'compiling' | 'failed'; name?: string; starts?: boolean }
const v = (id: string, parentId: string | null, more: Partial<V> = {}): V => ({ id, parentId, status: 'ready', ...more })
const show = (list: V[], current: string, open: string[] = [], whole: string | null = null) =>
  rowsOf(list, current, new Set(open), whole)
    .map((r) => (r.kind === 'version' ? r.v.id : r.kind === 'round' ? `${r.open ? '[-' : '['}${r.ids.join('')}]` : `${r.open ? '-' : '+'}${r.ids.join('')}`))
    .join(' ')
const groups = (list: V[]) => rounds(list).map((r) => r.map((v) => v.id).join('')).join(' ')
/** 原稿之后一版接一版。 */
const line = (n: number, more: Record<string, Partial<V>> = {}) => 'abcdefgh'.slice(0, n).split('').map((id, i, all) => v(id, all[i - 1] ?? null, more[id]))

test('合并后收起中间的版本，没合并进来的、原稿和共同来源留在外面', () => {
  const list = [v('a', null), v('b', 'a'), v('c', 'b'), v('d', 'b'), v('e', 'b'), v('f', 'c', { merged: ['d'] })]
  assert.deepEqual([...hidden(list)], ['c', 'd'])
  assert.equal(show(list, 'f'), 'a b +cd e f')
  assert.equal(show(list, 'f', ['c', 'd']), 'a b -cd c d e f')
  // 正在看的那一版总看得见
  assert.equal(show(list, 'c'), 'a b c +d e f')
  // 还没合并好的不收
  assert.equal(hidden(list.map((x) => (x.id === 'f' ? { ...x, status: 'conflict' as const } : x))).size, 0)
})

test('连续的修改自动归成一组：原稿、合并和分支都另算', () => {
  assert.equal(groups(line(5)), 'a bcde')
  // 从中间另开一支：先改出的那版接着算，后来的另起一组
  assert.equal(groups([...line(4), v('x', 'c'), v('y', 'x')]), 'a bcd xy')
  // 合并的结果自成一组，之后的再另起
  const merged = [v('a', null), v('b', 'a'), v('c', 'b'), v('d', 'a'), v('e', 'd'), v('m', 'c', { merged: ['e'] }), v('n', 'm'), v('o', 'n')]
  assert.equal(groups(merged), 'a bc de m no')
  assert.equal(show(merged, 'o'), 'a +bcde m [no] o')
  assert.equal(show(merged, 'o', ['b']), 'a -bcde [bc] [de] m [no] o')
  // 失败的一版总看得见：后面的另起一组，手动也接不上
  assert.equal(groups(line(5, { c: { status: 'failed' } })), 'a bc de')
  assert.equal(groups(line(5, { c: { status: 'failed' }, d: { starts: false } })), 'a bc de')
  assert.equal(lineOf(line(5, { c: { status: 'failed' } }), ['b', 'd']), null)
  // 起过名字的一版是一组的结尾；默认的名字不算
  assert.equal(groups(line(5, { b: { name: '版本 2' }, c: { name: '投稿' }, d: { name: 'Version 4' } })), 'a bc de')
})

test('收起时像一个版本：正在看的最后一版在外面，看中间的就展开，合起来看时只剩标题', () => {
  const list = line(5)
  assert.equal(show(list, 'e'), 'a [bcde] e')
  assert.equal(show(list, 'a'), 'a [bcde]')
  assert.equal(show(list, 'e', [], 'b'), 'a [bcde]')
  assert.equal(show(list, 'c'), 'a [-bcde] b c d e')
  assert.equal(show(list, 'e', [roundKey('b')], 'b'), 'a [-bcde] b c d e')
  // 每一条线都从上往下，收起、展开都接得上
  const more = [...list, v('x', 'c'), v('y', 'x')]
  for (const [current, open, whole] of [['e', [], null], ['e', [], 'b'], ['c', [], null], ['y', [roundKey('b')], null], ['y', [], 'x']] as [string, string[], string | null][]) {
    const rows = rowsOf(more, current, new Set(open), whole)
    const { edges } = graph(more, rows)
    assert.ok(edges.every((e) => e.from < e.to), show(more, current, open, whole))
    const met = new Set(edges.flatMap((e) => [e.from, e.to]))
    rows.forEach((r, i) => assert.ok(met.has(i) === !(r.kind === 'round' && r.open), `第 ${i} 行 ${show(more, current, open, whole)}`))
  }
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
  for (const [list, open] of [[many(200), []], [many(200), many(200).map((x) => x.id)], [many(200), many(200).flatMap((x) => [x.id, roundKey(x.id)])]] as const) {
    const rows = rowsOf(list, list.at(-1)!.id, new Set(open))
    const { lane, lanes, edges } = graph(list, rows)
    assert.ok(lanes <= 4, `${lanes} 条轨道`)
    for (const e of edges) {
      assert.ok(e.from < e.to)
      // 竖线所在的轨道上，中间不能有别的版本；展开了的标题不画点，线从旁边过去
      const at = e.joins ? lane[e.from] : lane[e.to]
      if (!e.aside) for (let i = e.from + 1; i < e.to; i++) if (drawn(rows[i])) assert.notEqual(lane[i], at, `${e.from}→${e.to} 压在第 ${i} 行上`)
    }
  }
  const start = performance.now()
  const list = many(1000)
  graph(list, rowsOf(list, '0', new Set()))
  assert.ok(performance.now() - start < 3000)
})

test('收起来的一行接上前后的版本，展开后不留断线', () => {
  const list = [v('a', null), v('b', 'a'), v('c', 'a'), v('d', 'b', { merged: ['c'] }), v('e', 'd')]
  const folded = graph(list, rowsOf(list, 'e', new Set()))
  assert.deepEqual(folded.edges.map((e) => [e.from, e.to]), [[0, 1], [1, 2], [2, 3]])
  assert.equal(folded.lanes, 1)
  const open = graph(list, rowsOf(list, 'e', new Set(['b'])))
  assert.deepEqual(open.edges.map((e) => [e.from, e.to]).sort(), [[0, 2], [0, 3], [2, 4], [3, 4], [4, 5]])
})
