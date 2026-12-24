import assert from 'node:assert/strict'
import { test } from 'node:test'
import { graph, hidden, rowsOf } from '../src/shared/tree'

type V = { id: string; parentId: string | null; merged?: string[]; status: 'ready' | 'writing' | 'conflict' | 'compiling' | 'failed'; tucked?: boolean }
const v = (id: string, parentId: string | null, more: Partial<V> = {}): V => ({ id, parentId, status: 'ready', ...more })
const show = (list: V[], current: string, open: string[] = []) => rowsOf(list, current, new Set(open)).map((r) => (r.kind === 'version' ? r.v.id : `${r.open ? '-' : '+'}${r.ids.join('')}`)).join(' ')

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

test('自己选的隐藏与取消隐藏优先；原稿和正在改的不收', () => {
  const list = [v('a', null, { tucked: true }), v('b', 'a', { tucked: true }), v('c', 'b', { tucked: false }), v('d', 'b', { status: 'writing', tucked: true }), v('f', 'c', { merged: ['d'] })]
  assert.deepEqual([...hidden(list)], ['b'])
})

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
  for (const list of [many(200), many(200).map((x) => ({ ...x, tucked: false }))]) {
    const rows = rowsOf(list, list.at(-1)!.id, new Set())
    const { lane, lanes, edges } = graph(list, rows)
    assert.ok(lanes <= 4, `${lanes} 条轨道`)
    for (const e of edges) {
      assert.ok(e.from < e.to)
      // 竖线所在的轨道上，中间不能有别的版本
      const at = e.joins ? lane[e.from] : lane[e.to]
      if (!e.aside) for (let i = e.from + 1; i < e.to; i++) assert.notEqual(lane[i], at, `${e.from}→${e.to} 压在第 ${i} 行上`)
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
