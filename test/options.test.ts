// 批注框里的方案数，和收回来的整体要求放回哪里。只用到界面的状态，不启动应用。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawsIn } from '../src/shared/notes'
import type { Annotation, Doc, Group, Version } from '../src/shared/types'

Object.assign(globalThis, { window: { api: { macros: async () => ({}), setSettings: async () => ({}) } } })
const { changed, drawsOf, editing, get, giveBack, receiveDoc, reopened, set, show, versionOf } = await import('../src/renderer/state')

const strike = (more: Partial<Annotation> = {}) => ({ id: 'a', kind: 'text', pen: 'strike', quote: 'x', rects: [], comment: '', draws: 1, submitted: false, createdAt: 0, ...more }) as unknown as Annotation
const group = (more: Partial<Group> = {}): Group => ({ id: 'g', name: '', letter: 'A', notes: ['a'], comment: '语气平实', ...more })
const doc = (a: Annotation, groups: Group[] = [], id = 'paper') =>
  ({ id, current: 'v', versions: [{ id: 'v', parentId: null, name: '', origin: 'edit', status: 'ready', sources: {}, changes: [], request: [], replies: [], annotations: [a], groups } as unknown as Version] }) as Doc
/** 点开这条批注。 */
const openNote = (a: Annotation) => {
  const v = versionOf(get().doc)!
  set(reopened(v, { side: 'old', kind: 'text', quote: a.quote, rects: [], ...editing(v, a) }, a))
  return get().draft!
}

test('组里写了要求的删除线，提交以后再点开，要几个方案还是几个', () => {
  const a = strike({ draws: 3, submitted: true })
  set({ draws: 1 })
  show(doc(a, [group()]))
  const draft = openNote(a)
  assert.deepEqual([drawsIn([group()], a), drawsOf(draft), changed(draft)], [3, 3, false])
  // 组里没有写要求的，还是一个
  show(doc(a, [group({ comment: '' })]))
  assert.equal(drawsOf(openNote(a)), 1)
  // 还没有提交的，在框里移出这一组就是一个
  const b = strike({ draws: 3 })
  show(doc(b, [group()]))
  const open = openNote(b)
  assert.deepEqual([drawsOf(open), drawsOf({ ...open, groups: [] })], [3, 1])
})

test('打开着的删除线，别处给它的组写了要求：方案数还是它自己的，不算改过', () => {
  const a = strike()
  show(doc(a, [group({ comment: '' })]))
  set({ draws: 4 })
  openNote(a)
  receiveDoc(doc(a, [group()]))
  const draft = get().draft!
  assert.deepEqual([drawsOf(draft), changed(draft)], [1, false])
})

test('收回来的整体要求放回它那一篇；已经换到另一篇的，不串过去', () => {
  show(doc(strike(), [], 'one'))
  set({ overall: '再写一句' })
  show(doc(strike(), [], 'two'))
  set({ overall: '别的' })
  giveBack('one', '全文更简短')
  assert.equal(get().overall, '别的')
  show(doc(strike(), [], 'one'))
  assert.equal(get().overall, '全文更简短\n再写一句')
  giveBack('one', '全文更简短')
  giveBack('one', '更平实')
  assert.equal(get().overall, '更平实\n全文更简短\n再写一句')
})
