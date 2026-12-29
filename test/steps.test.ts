// 一个版本在原地改几次：列表里算一个，历史里都在，恢复是添上一次。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Docs } from '../src/main/docs'
import { entire, settle, stepsOf } from '../src/shared/steps'
import { rounds, rowsOf } from '../src/shared/tree'
import type { Doc, Version } from '../src/shared/types'
import { TEX, fake, note, paper, until } from './paper'

type V = Pick<Version, 'id' | 'parentId' | 'stays' | 'merged' | 'status' | 'name'>
const v = (id: string, parentId: string | null, more: Partial<V> = {}): V => ({ id, parentId, status: 'ready', name: '', ...more })
const show = (list: V[]) => [...new Set(stepsOf(list).values())].map((l) => l.map((x) => x.id).join('')).join(' ')
const groups = (list: V[]) => rounds(entire(list)).map((r) => r.map((x) => x.id).join('')).join(' ')

test('几次合成一个版本：只有一条线，原稿不在原地改', () => {
  assert.equal(show([v('a', null), v('b', 'a'), v('c', 'b')]), 'a b c')
  assert.equal(show([v('a', null), v('b', 'a'), v('c', 'b', { stays: true }), v('d', 'c', { stays: true }), v('e', 'd')]), 'a bcd e')
  // 同一次后面有两个，先有的算；接着原稿的、找不到上级的不算
  assert.equal(show([v('a', null), v('b', 'a'), v('c', 'b', { stays: true }), v('d', 'b', { stays: true }), v('e', 'd', { stays: true })]), 'a bc de')
  assert.equal(show([v('a', null), v('b', 'a', { stays: true }), v('c', 'gone', { stays: true })]), 'a b c')
  const plain = [v('a', null), v('b', 'a')]
  assert.equal(entire(plain)[1], plain[1], '没有在原地改过的原样给出')
  const odd = [v('a', null, { name: 'Original' }), v('b', 'a', { stays: true, name: 'Version 2' }), v('c', 'b', { stays: true, name: 'Final' })] as Version[]
  settle(odd)
  assert.deepEqual(odd.map((x) => [x.stays, x.name]), [[undefined, 'Original'], [undefined, 'Final'], [true, 'Final']])
})

test('列表里以第一次称呼，状态是最近一次的；由较早一次改出的，不和它归成一组', () => {
  const list = [v('a', null), v('b', 'a'), v('c', 'b', { stays: true }), v('d', 'c', { stays: true, status: 'failed' }), v('e', 'c')]
  const [, b, e] = entire(list)
  assert.deepEqual([b.id, b.steps, b.status, e.parentId, e.behind], ['b', 3, 'failed', 'b', ['b']])
  const line = [v('a', null), v('b', 'a'), v('c', 'b', { stays: true }), v('d', 'c'), v('e', 'd')]
  assert.equal(groups(line), 'a bde')
  assert.equal(groups([...line, v('f', 'c', { stays: true })]), 'a b de')
  // 合并进来的又在原地改过：合并的结果里没有后来的，它留在外面
  const merged = [v('a', null), v('b', 'a'), v('c', 'a'), v('m', 'b', { merged: ['c'] })]
  assert.equal(groups(merged), 'a bcm')
  assert.equal(groups([...merged, v('d', 'c', { stays: true })]), 'a c bm')
  // 合并的结果在原地接着改，还是那一组
  assert.equal(groups([...merged, v('n', 'm', { stays: true, status: 'writing' })]), 'a bcm')
  for (const l of [line, merged]) assert.ok(rowsOf(entire(l), 'a', new Set()).length)
})

/** 每次提交把原文换成下一种写法。 */
const start = async (me = 'ann', p = paper()) => {
  const m = p.mac(me, me)
  const doc = await m.open()
  const edit = (original: string, to: string) => fake(m.docs, () => ({ edits: [{ file: 'main.tex', original, annotations: [1], candidates: [to] }], replies: [] }))
  const send = async (from: string, original: string, to: string, stay = false) => {
    edit(original, to)
    await m.docs.addAnnotation(doc.id, from, note(to))
    await m.docs.submit(doc.id, from, '', stay)
    const made = doc.versions.at(-1)!
    await until(() => made.status === 'ready')
    return made
  }
  return { ...m, p, doc, send }
}
const names = (doc: Doc) => entire(doc.versions).map((x) => x.name)
const text = (docs: Docs, doc: Doc, x: Version) => docs.source(doc.id, x.id, 'main.tex')
const steps = (doc: Doc, x: Version) => stepsOf(doc.versions).get(x.id)!

test('留在本版：同一个名字，下一个版本接着往下数；原稿和较早的一次总是另起', async () => {
  const { docs, doc, send } = await start()
  const [first] = doc.versions
  const two = await send(first.id, 'slowly', 'fast', true)
  assert.deepEqual([two.stays, names(doc)], [undefined, ['Original', 'Version 2']])
  const again = await send(two.id, 'fast', 'quickly', true)
  assert.deepEqual([again.stays, again.name, names(doc)], [true, 'Version 2', ['Original', 'Version 2']])
  assert.equal(await text(docs, doc, two), TEX.replace('slowly', 'fast'))
  assert.equal(await text(docs, doc, again), TEX.replace('slowly', 'quickly'))
  const side = await send(two.id, 'fast', 'well', true)
  assert.deepEqual([side.stays, side.name], [undefined, 'Version 3'])
  await send(again.id, 'quickly', 'steadily')
  assert.deepEqual(names(doc), ['Original', 'Version 2', 'Version 3', 'Version 4'])
  docs.rename(doc.id, again.id, 'Final')
  assert.deepEqual([two.name, again.name, side.name], ['Final', 'Final', 'Version 3'])
  await docs.flush()
})

test('恢复：在最后添上一样的一次，中间的都在；还没有提交的批注跟过去', async () => {
  const { docs, doc, send, p } = await start()
  const two = await send(doc.versions[0].id, 'slowly', 'fast')
  const three = await send(two.id, 'fast', 'quickly', true)
  await docs.addAnnotation(doc.id, three.id, note('on the latest'))
  const old = await docs.addAnnotation(doc.id, two.id, note('on the old one'))
  docs.saveGroup(doc.id, two.id, { id: null, name: '', notes: [old], comment: 'together' })
  await docs.revert(doc.id, two.id)
  const back = doc.versions.at(-1)!
  assert.deepEqual([back.stays, back.back, back.name, doc.current], [true, two.id, 'Version 2', back.id])
  assert.equal(await text(docs, doc, back), TEX.replace('slowly', 'fast'))
  assert.equal(await text(docs, doc, three), TEX.replace('slowly', 'quickly'))
  assert.deepEqual([back.sources, back.pdf], [two.sources, two.pdf])
  assert.deepEqual(back.changes.map((c) => [c.original.includes('quickly'), c.candidates[c.chosen].includes('fast')]), [[true, true]])
  assert.deepEqual(back.annotations.map((a) => a.comment).sort(), ['on the latest', 'on the old one'])
  assert.deepEqual(back.groups!.map((g) => [g.comment, g.notes]), [['together', [old]]])
  assert.deepEqual([two, three].map((x) => x.annotations.filter((a) => !a.submitted).length), [0, 0])
  // 已经是这样了，就不再添一次
  await docs.revert(doc.id, two.id)
  assert.deepEqual([doc.versions.length, doc.current], [4, back.id])
  await docs.flush()
  const reopened = await p.mac('ann', 'ann').open()
  assert.deepEqual(reopened.versions.map((x) => [x.id, x.stays, x.back]), doc.versions.map((x) => [x.id, x.stays, x.back]))
})

test('恢复：分段变过也逐处列得出来，换一次方案再换回来还是那时的源码；空着的组只有一份', async () => {
  const { docs, doc, send } = await start()
  const [was, now] = ['It grows fast. We measure it. It is large.', 'It grows fast.\n\nWe measure it. It is huge.']
  const two = await send(doc.versions[0].id, 'It grows slowly.', was)
  docs.saveGroup(doc.id, two.id, { id: null, name: 'Tone', notes: [], comment: 'keep it plain' })
  const three = await send(two.id, was, now, true)
  const late = await docs.addAnnotation(doc.id, two.id, note('on the old one'))
  docs.saveGroup(doc.id, two.id, { id: two.groups![0].id, name: 'Tone', notes: [late], comment: 'keep it plain' })
  await docs.revert(doc.id, two.id)
  const back = doc.versions.at(-1)!
  const same = async () => assert.equal(await text(docs, doc, back), await text(docs, doc, two))
  await same()
  // 合成一段是一处，换了词是一处
  assert.equal(back.changes.length, 2)
  assert.deepEqual(back.groups!.map((g) => [g.name, g.notes]), [['Tone', [late]]])
  delete (docs as any).rebuild
  for (const c of back.changes) await docs.choose(doc.id, back.id, c.id, -1)
  assert.equal(await text(docs, doc, back), await text(docs, doc, three))
  for (const c of back.changes) await docs.choose(doc.id, back.id, c.id, 0)
  await same()
  await docs.flush()
})

test('没有改成的可以撤回，批注还等着提交；恢复时也不算它', async () => {
  const { docs, doc, send } = await start()
  const two = await send(doc.versions[0].id, 'slowly', 'fast')
  const three = await send(two.id, 'fast', 'quickly', true)
  const fail = async () => {
    fake(docs, () => {
      throw new Error('no credit')
    })
    await docs.submit(doc.id, three.id, 'Shorter', true)
    const bad = doc.versions.at(-1)!
    await until(() => bad.status === 'failed')
    return bad
  }
  await docs.addAnnotation(doc.id, three.id, note('again'))
  const bad = await fail()
  assert.deepEqual([bad.stays, three.annotations.at(-1)!.submitted], [true, true])
  docs.stop(doc.id, bad.id)
  assert.deepEqual([doc.versions.includes(bad), three.annotations.at(-1)!.submitted, doc.current], [false, false, three.id])
  // 推进时没有改成的也一样
  await docs.submit(doc.id, three.id, 'Shorter')
  const next = doc.versions.at(-1)!
  await until(() => next.status === 'failed')
  docs.stop(doc.id, next.id)
  assert.deepEqual([doc.versions.includes(next), three.annotations.at(-1)!.submitted, doc.current], [false, false, three.id])
  await fail()
  await docs.revert(doc.id, two.id)
  assert.deepEqual(steps(doc, two).map((x) => [x.status, x.back]), [['ready', undefined], ['ready', undefined], ['ready', two.id]])
  await docs.flush()
})

test('删除的是一整个版本，连同接着它改的；放回来还是一个', async () => {
  const { docs, doc, send } = await start()
  const two = await send(doc.versions[0].id, 'slowly', 'fast')
  const three = await send(two.id, 'fast', 'quickly', true)
  await send(three.id, 'quickly', 'well')
  docs.remove(doc.id, three.id)
  assert.deepEqual([doc.versions.length, doc.trash![0].versions.length], [1, 3])
  docs.restore(doc.id, two.id)
  assert.deepEqual([names(doc), steps(doc, two).length, doc.current], [['Original', 'Version 2', 'Version 3'], 2, three.id])
  await docs.flush()
})

test('删掉正在看的版本，回到上级最近的一次；看着别的时不动', async () => {
  const { docs, doc, send } = await start()
  const two = await send(doc.versions[0].id, 'slowly', 'fast')
  const again = await send(two.id, 'fast', 'quickly', true)
  // 由较早的一次改出的
  const three = await send(two.id, 'fast', 'well')
  const other = await send(doc.versions[0].id, 'slowly', 'steadily')
  doc.current = other.id
  docs.remove(doc.id, three.id)
  assert.equal(doc.current, other.id)
  docs.restore(doc.id, three.id)
  doc.current = three.id
  docs.remove(doc.id, three.id)
  assert.deepEqual([steps(doc, two).map((x) => x.id), doc.current], [[two.id, again.id], again.id])
  await docs.flush()
})

test('两台 Mac 都在同一个版本里接着改：两边都在，后做的那个自成一个版本，之后不再来回改写', async () => {
  const p = paper()
  const ann = await start('ann', p)
  const two = await ann.send(ann.doc.versions[0].id, 'slowly', 'fast')
  ann.docs.rename(ann.doc.id, two.id, 'Draft')
  await ann.docs.flush()
  const bob = await start('bob', p)
  const mine = await ann.send(two.id, 'fast', 'quickly', true)
  const theirs = await bob.send(two.id, 'fast', 'steadily', true)
  await ann.docs.flush()
  await bob.docs.flush()
  await ann.docs.check()
  await ann.docs.flush()
  await bob.docs.check()
  await bob.docs.flush()
  for (const m of [ann, bob]) {
    const now = m.docs.get(m.doc.id)
    assert.deepEqual(names(now), ['Original', 'Draft', 'Version 4'])
    assert.deepEqual(now.versions.map((x) => [x.id, !!x.stays]).slice(2).sort(), [[mine.id, mine.createdAt <= theirs.createdAt], [theirs.id, mine.createdAt > theirs.createdAt]].sort())
    assert.deepEqual(m.notices, [])
  }
  const was = JSON.stringify(p.saved().versions)
  for (const m of [ann, bob, ann]) {
    await m.docs.check()
    await m.docs.flush()
  }
  assert.equal(JSON.stringify(p.saved().versions), was)
})
