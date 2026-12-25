// 谁做的：头像怎么取，合并与比较时算谁的。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyVersion } from '../src/main/record'
import { uid } from '../src/main/store'
import { HUES, authorsOf, facesOf } from '../src/shared/people'
import type { Change, Doc, Version } from '../src/shared/types'
import { fake, note, paper, until } from './paper'

let at = 0
const version = (author?: string, more: Partial<Version> = {}): Version => ({ ...emptyVersion(), id: uid(), author, createdAt: at++, ...more })
/** 一篇论文，每人依次做了一个版本。 */
const doc = (people: Record<string, string>, by: (string | undefined)[] = Object.keys(people)) =>
  ({ people: Object.fromEntries(Object.entries(people).map(([id, name]) => [id, { name }])), versions: by.map((id) => version(id)) }) as Doc
const marks = (...names: string[]) => [...facesOf(doc(Object.fromEntries(names.map((n, i) => [`id${i}`, n])))).values()].map((f) => f.mark)

test('只有一个人的论文没有头像；不知道是谁的也没有', () => {
  assert.equal(facesOf(null).size, 0)
  assert.equal(facesOf(doc({ a: 'Ann' })).size, 0)
  assert.equal(facesOf(doc({ a: 'Ann' }, [undefined, 'a'])).size, 0)
  assert.equal(facesOf(doc({ a: 'Ann', b: 'Ben' }, ['a'])).size, 0, '打开过，但什么都没做')
  assert.equal(facesOf(doc({ a: 'Ann' }, ['a', 'x'])).size, 0, '不知道名字的不算')
  assert.deepEqual([...facesOf(doc({ a: 'Ann', b: 'Ben' }, [undefined, 'a', 'b', 'x'])).keys()], ['a', 'b'])
})

test('批注、分组、修改和版本里的都算', () => {
  const people = { a: { name: 'Ann' }, b: { name: 'Ben' } }
  for (const more of [{ annotations: [{ author: 'b', createdAt: 1 }] }, { request: [{ author: 'b', createdAt: 1 }] }, { groups: [{ author: 'b' }] }, { asked: [{ author: 'b' }] }, { changes: [{ author: 'b' }] }])
    assert.equal(facesOf({ people, versions: [version('a', more as unknown as Partial<Version>)] } as unknown as Doc).size, 2, JSON.stringify(more))
})

test('同一个人的两台 Mac 是同一个头像', () => {
  assert.equal(facesOf(doc({ a: 'Ann Lee', b: ' ann  lee ' })).size, 0)
  const faces = facesOf(doc({ a: 'Ann Lee', b: 'Ben', c: 'ann lee' }))
  assert.equal(faces.get('a'), faces.get('c'))
  assert.notEqual(faces.get('a'), faces.get('b'))
})

test('写名字的第一个字，重了就换一个', () => {
  assert.deepEqual(marks('ann', 'Ben Carter', '林悅', 'Élodie'), ['A', 'B', '林', 'É'])
  assert.deepEqual(marks('Ann Meyer', 'Alan Wu', 'Alan West', 'Al'), ['A', 'AW', 'Al', 'A2'])
  assert.deepEqual(marks('林悅', '林安', '林'), ['林', '安', '林2'])
  assert.deepEqual(marks('(Ann)', '“林”', '🙂'), ['A', '林', '🙂'])
})

test('颜色从编号算出来：别人做了多少都不变，六个人以内各不相同', () => {
  const before = facesOf(doc({ ann: 'Ann', ben: 'Ben' }))
  const after = facesOf(doc({ ann: 'Ann', ben: 'Ben', cat: 'Cat' }, ['ann', 'ben', 'ann', 'cat', 'ben']))
  for (const id of ['ann', 'ben']) assert.deepEqual(after.get(id), before.get(id))
  const many = Object.fromEntries(HUES.map((_, i) => [`id${i}`, `${String.fromCharCode(65 + i)}`]))
  assert.equal(new Set([...facesOf(doc(many)).values()].map((f) => f.color)).size, HUES.length)
})

const FOUR = '\\documentclass{article}\n\\begin{document}\nWe study trade.\n\nIt grows slowly.\n\nPrices are sticky.\n\nWages follow later.\n\\end{document}\n'
/** Ann 与 Ben 从原稿各改一版：第一句两人都改，第二句只有 Ann，第三句只有 Ben，第四句不知道是谁。 */
async function branches() {
  const p = paper({ 'main.tex': FOUR })
  const ann = p.mac('ann', 'Ann')
  const first = await ann.open()
  const edits = (list: [string, string][]) => fake(ann.docs, () => ({ edits: list.map(([original, text]) => ({ file: 'main.tex', original, annotations: [1], candidates: [text] })), replies: [] }))
  const round = async (list: [string, string][], authors: (string | undefined)[]) => {
    const d = await ann.open()
    edits(list)
    await ann.docs.addAnnotation(d.id, d.versions[0].id, note('改'))
    await ann.docs.submit(d.id, d.versions[0].id, '')
    const v = d.versions.at(-1)!
    await until(() => v.status === 'ready')
    v.author = authors[0]
    v.changes.forEach((c, i) => (c.author = authors[i]))
    return v.id
  }
  const a = await round([['We study trade.', 'We study growth.'], ['It grows slowly.', 'It grows fast.']], ['ann', 'ann'])
  const b = await round([['We study trade.', 'We study wages.'], ['Prices are sticky.', 'Prices are rigid.'], ['Wages follow later.', 'Wages follow.']], ['ben', 'ben', undefined])
  return { p, docs: ann.docs, id: first.id, doc: await ann.open(), a, b, open: ann.open }
}
const told = (list: Change[]) => list.map((c) => [c.original, authorsOf(c)])

test('比较时，一处是谁改的就标谁，几个人都改过的都标上', async () => {
  const { docs, id, a, b } = await branches()
  assert.deepEqual(told(await docs.compare(id, [a, b])), [
    ['We study growth.', ['ann', 'ben']],
    ['It grows fast.', ['ann']],
    ['Prices are sticky.', ['ben']],
    ['Wages follow later.', [undefined]]
  ])
  await docs.flush()
})

test('合并后，只有一个人改过的还算他的；几个人都改过的、重新写的，算合并的人的', async () => {
  const { p, docs, id, doc, a, b } = await branches()
  const use = (...list: string[]) => list.map((x, i) => ({ difference: i + 1, use: x === 'A' || x === 'B' ? x : 'new', text: x }))
  const merge = async (reply: unknown) => {
    fake(docs, () => reply)
    await docs.merge(id, [a, b], '')
    const v = doc.versions.at(-1)!
    await until(() => v.status === 'ready' || v.status === 'conflict' || v.status === 'failed')
    return v
  }
  const v = await merge({ passages: use('B', 'A', 'B', 'B'), open: [], edits: [] })
  assert.deepEqual([v.status, v.author], ['ready', 'ann'])
  assert.deepEqual(told(v.changes), [['We study growth.', ['ann']], ['Prices are sticky.', ['ben']], ['Wages follow later.', [undefined]]])
  const again = await merge({ passages: use('A', 'A', 'Prices move slowly.', 'A'), open: [], edits: [] })
  assert.deepEqual(told(again.changes), [['Prices are sticky.', ['ann']]])

  // 先留几处给用户选，选好以后也一样
  const asked = await merge({ passages: use('A', 'A'), open: [{ difference: 3, question: '' }, { difference: 4, question: '' }], edits: [] })
  assert.equal(asked.status, 'conflict')
  await docs.flush()
  const stored = p.saved().versions.at(-1)!
  assert.deepEqual(told(stored.changes), [['Prices are sticky.', ['ben']], ['Wages follow later.', [undefined]]])
  asked.changes = stored.changes
  fake(docs, () => ({ passages: [], open: [], edits: [] }))
  docs.settle(id, asked.id, Object.fromEntries(asked.changes.map((c) => [c.id, 0])), '')
  await until(() => asked.status === 'ready' || asked.status === 'failed')
  assert.deepEqual([asked.status, told(asked.changes)], ['ready', [['Prices are sticky.', ['ben']], ['Wages follow later.', [undefined]]]])
  await docs.flush()
  assert.ok(!JSON.stringify(p.saved()).includes('"authors"'), '比较用的不存')
})
