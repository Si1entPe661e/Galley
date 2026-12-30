// 论文的各种操作遇到意外时，做过的不丢。Codex 与编译都是假的。
import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Docs } from '../src/main/docs'
import { emptyVersion } from '../src/main/record'
import { type Store, sha256, uid } from '../src/main/store'
import type { Change, Doc, Version } from '../src/shared/types'
import { TEX, fake, note, paper, until } from './paper'

const storeOf = (docs: Docs, id: string): Store => (docs as any).entry(id).store
const change = (more: Partial<Change> = {}): Change => ({ id: uid(), annotationIds: [], file: 'main.tex', offset: TEX.indexOf('slowly'), original: 'slowly', candidates: ['fast', 'steadily', 'well'], chosen: 0, seen: false, rolling: 0, ...more })
/** 直接添一个版本。 */
const grow = (docs: Docs, doc: Doc, parentId: string, more: Partial<Version> = {}): Version => {
  const v: Version = { ...emptyVersion(), id: uid(), name: `Version ${doc.versions.length + 1}`, parentId, createdAt: Date.now() + doc.versions.length, sources: { ...doc.versions.find((x) => x.id === parentId)!.sources }, ...more }
  doc.versions.push(v)
  ;(docs as any).commit((docs as any).entry(doc.id))
  return v
}
test('Codex 改好以后没能编译：改好的都留着，合并的也一样', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  const broken = async () => {
    throw new Error('disk full')
  }
  fake(docs, () => ({ edits: [{ file: 'main.tex', original: 'slowly', annotations: [1], candidates: ['fast', 'well'] }], replies: [] }), broken)
  await docs.addAnnotation(doc.id, first.id, note('faster'))
  await docs.submit(doc.id, first.id, '')
  const v = doc.versions[1]
  await until(() => v.status === 'ready')
  assert.deepEqual([v.changes.length, v.buildError, v.pdf], [1, 'disk full', null])
  assert.equal(await docs.source(doc.id, v.id, 'main.tex'), TEX.replace('slowly', 'fast'))

  // 只有被合并的版本才有的文件也在
  const store = storeOf(docs, doc.id)
  const other = grow(docs, doc, first.id, { sources: { 'main.tex': await store.put(TEX.replace('trade', 'growth')), 'more.tex': await store.put('More.') } })
  fake(docs, () => ({ passages: [{ difference: 1, use: 'B', text: '' }, { difference: 2, use: 'A', text: '' }], open: [], edits: [] }), broken)
  await docs.merge(doc.id, [v.id, other.id], '')
  const both = doc.versions.at(-1)!
  await until(() => both.status === 'ready' || both.status === 'failed')
  assert.deepEqual([both.status, both.error, both.buildError], ['ready', undefined, 'disk full'])
  assert.equal(await docs.source(doc.id, both.id, 'main.tex'), TEX.replace('slowly', 'fast').replace('trade', 'growth'))
  assert.equal(await docs.source(doc.id, both.id, 'more.tex'), 'More.')
  await docs.flush()
})

test('改出了 TeX 错误、仍有 PDF 的：说一声；上级本来就有的不说；换到别的方案再换回来也一样', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  delete (docs as any).rebuild
  const old = 'main.tex:2: Missing $ inserted.'
  const said = 'main.tex:5: Undefined control sequence \\fast'
  const typeset = async (_: unknown, texts: Record<string, string>) => {
    const text = texts['main.tex']
    return { pdf: Buffer.from(`%PDF ${text.length} %%EOF`), synctex: null, errors: [...(text.includes('steadily') ? [] : [old]), ...(text.includes('\\fast') ? [said] : [])], inputs: [], left: [], took: 1 }
  }
  fake(docs, () => ({ edits: [{ file: 'main.tex', original: 'slowly', annotations: [], candidates: ['\\fast', 'steadily', 'well'] }], replies: [] }), typeset as any)
  await docs.submit(doc.id, doc.versions[0].id, 'faster')
  const v = doc.versions[1]
  await until(() => v.status === 'ready')
  assert.deepEqual([!!v.pdf, v.buildError], [true, said])
  const pick = async (i: number) => (await docs.choose(doc.id, v.id, v.changes[0].id, i), await until(() => !v.building), v.buildError)
  assert.deepEqual([await pick(1), await pick(2), await pick(0)], [undefined, undefined, said])
  // 一开始选的没有错误，没有看过上级的错误
  v.knownErrors = []
  v.builds = {}
  ;(docs as any).entry(doc.id).retried.clear()
  await docs.preview(doc.id, v.id, v.changes[0].id, 2)
  assert.deepEqual([await pick(2), await pick(0)], [undefined, said])
  // 0.7.4 及以前记下的没有命令名，分不清是不是同一个
  v.knownErrors = ['Undefined control sequence.', 'Missing $ inserted.']
  v.builds = {}
  ;(docs as any).entry(doc.id).retried.clear()
  assert.deepEqual([await pick(2), await pick(0)], [undefined, said])
  // 在编辑器里接着写错的
  delete (docs as any).baseline
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', '\\fast today'))
  rmSync(join(p.root, 'main.pdf'))
  await docs.pull()
  const hand = doc.versions.at(-1)!
  await until(() => hand.pdf)
  assert.deepEqual([hand.origin, hand.buildError], ['import', said])
  await docs.flush()
})

test('原来就有的错误多报了几次：不说，也不请 Codex 改', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  let asked = 0
  // 页眉里的，每页报一次
  const typeset = async (_: unknown, texts: Record<string, string>) => ({ pdf: Buffer.from('%PDF made %%EOF'), synctex: null, errors: Array.from({ length: texts['main.tex'].includes('slowly') ? 2 : 3 }, (_, i) => `main.tex:${10 + 40 * i}: Undefined control sequence \\head`), inputs: [], left: [], took: 1 })
  fake(docs, () => (asked++, { edits: [{ file: 'main.tex', original: 'slowly', annotations: [], candidates: ['at a pace that takes a page to describe'] }], replies: [] }), typeset as any)
  await docs.submit(doc.id, doc.versions[0].id, 'say more')
  const v = doc.versions[1]
  await until(() => v.status === 'ready')
  assert.deepEqual([asked, v.changes.length, !!v.pdf, v.buildError], [1, 1, true, undefined])
  await docs.flush()
})

test('接连换两次方案：以后来的为准', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  delete (docs as any).rebuild
  fake(docs, () => null)
  const c = change()
  const v = grow(docs, doc, doc.versions[0].id, { changes: [c] })
  const store = storeOf(docs, doc.id)
  const { putAll } = store
  let slow = true
  store.putAll = async (files) => {
    if (slow) {
      slow = false
      await new Promise((r) => setTimeout(r, 60))
    }
    return putAll.call(store, files)
  }
  await Promise.all([docs.choose(doc.id, v.id, c.id, 1), docs.choose(doc.id, v.id, c.id, 2)])
  assert.equal(v.changes[0].chosen, 2)
  assert.equal(await docs.source(doc.id, v.id, 'main.tex'), TEX.replace('slowly', 'well'))
  assert.deepEqual(Object.keys(v.builds), ['2'])
  await docs.flush()
})

test('换不上去的方案，退回原来选的；为它另起的版本也收回', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  delete (docs as any).rebuild
  fake(docs, () => null)
  const [a, b] = [change(), change({ offset: TEX.indexOf('trade'), original: 'trade', candidates: ['growth', 'prices'] })]
  const v = grow(docs, doc, doc.versions[0].id, { changes: [a, b] })
  await docs.choose(doc.id, v.id, b.id, 1)
  const made = { ...v.sources }
  const lost = storeOf(docs, doc.id).objectPath(doc.versions[0].sources['main.tex'])
  rmSync(lost)
  const picks = await Promise.allSettled([docs.choose(doc.id, v.id, a.id, 1), docs.choose(doc.id, v.id, a.id, 2), docs.choose(doc.id, v.id, b.id, -1)])
  assert.ok(picks.some((r) => r.status === 'rejected'))
  assert.deepEqual([v.changes.map((c) => c.chosen), v.sources], [[0, 1], made])
  // 与文件夹一致的版本，换方案时另起一个
  doc.synced = v.id
  await assert.rejects(docs.choose(doc.id, v.id, a.id, 1), /missing/)
  assert.deepEqual([doc.versions.length, doc.current, v.changes[0].chosen], [2, v.id, 0])
  writeFileSync(lost, TEX)
  await docs.choose(doc.id, v.id, a.id, 1)
  assert.deepEqual([doc.versions.length, doc.versions[2].changes.map((c) => c.chosen)], [3, [1, 1]])
  await docs.flush()
})

test('在已有下级的版本上接连换方案：只另起一个，以最后选的为准', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  delete (docs as any).rebuild
  fake(docs, () => null)
  const c = change()
  const v = grow(docs, doc, doc.versions[0].id, { changes: [c] })
  const next = grow(docs, doc, v.id)
  doc.current = v.id
  const picked = () => doc.versions.slice(3).map((x) => x.changes[0].chosen)
  await Promise.all([docs.choose(doc.id, v.id, c.id, 1), docs.choose(doc.id, v.id, c.id, 2)])
  assert.deepEqual([picked(), v.changes[0].chosen, doc.current], [[2], 0, doc.versions[3].id])
  assert.equal(await docs.source(doc.id, doc.current, 'main.tex'), TEX.replace('slowly', 'well'))
  // 回到那一版再选，是另一回事
  doc.current = v.id
  await Promise.all([docs.choose(doc.id, v.id, c.id, 1), docs.choose(doc.id, v.id, c.id, 0)])
  assert.deepEqual([picked(), v.changes[0].chosen, next.parentId], [[2, 0], 0, v.id])
  await docs.flush()
})

test('正在再抽时换了方案：另起的一版不跟着一直转，抽到的加在原来那一版', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  let answer: ((r: unknown) => void) | undefined
  fake(docs, () => new Promise((r) => (answer = r)))
  const c = change()
  const v = grow(docs, doc, doc.versions[0].id, { changes: [c] })
  grow(docs, doc, v.id)
  const rolled = docs.reroll(doc.id, v.id, c.id, 3, '')
  await until(() => c.rolling === 3)
  await docs.choose(doc.id, v.id, c.id, 1)
  const [copy] = doc.versions.at(-1)!.changes
  assert.deepEqual([copy.chosen, copy.rolling, c.rolling], [1, 0, 3])
  await until(() => answer)
  answer!({ candidates: ['sharply'] })
  await rolled
  assert.deepEqual([c.candidates.at(-1), c.rolling, copy.rolling], ['sharply', 0, 0])
  await docs.flush()
})

test('复制出来的另一份项目，和原来的一起打开过，以后也不会认成同一篇', async () => {
  const p = paper()
  const ann = p.mac('ann', 'Ann')
  const { id } = await ann.open()
  await ann.docs.flush()
  const twin = join(p.base, 'twin')
  cpSync(p.root, twin, { recursive: true })
  const other = (await ann.docs.open(twin, 'main.pdf')).id
  assert.notEqual(other, id)
  await ann.docs.flush()
  const later = p.mac('ann', 'Ann')
  assert.equal((await later.docs.open(twin, 'main.pdf')).id, other)
  assert.equal((await later.open()).id, id)
  await later.docs.flush()
})

test('点停止时刚好做完：版本留着，答复里说没有收回', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  fake(docs, () => new Promise(() => {}))
  await docs.submit(doc.id, doc.versions[0].id, '语气平实')
  assert.equal(docs.stop(doc.id, doc.current), true)
  assert.equal(doc.versions.length, 1)
  fake(docs, () => ({ edits: [{ file: 'main.tex', original: 'slowly', annotations: [], candidates: ['fast'] }], replies: [] }))
  await docs.submit(doc.id, doc.versions[0].id, '语气平实')
  const v = doc.versions[1]
  await until(() => v.status === 'ready')
  assert.equal(docs.stop(doc.id, v.id), false)
  assert.equal(doc.versions.length, 2)
  await docs.flush()
})

test('存着的 PDF 文件不见了：看到时重排，记录里还记着它', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const store = storeOf(docs, doc.id)
  const pdf = await store.put('%PDF made %%EOF')
  const v = grow(docs, doc, doc.versions[0].id, { changes: [change()], pdf, builds: { 0: { pdf, synctex: null } } })
  const again: string[] = []
  delete (docs as any).recompile
  Object.assign(docs, { rebuild: async (_: unknown, v: Version) => void again.push(v.id) })
  docs.select(doc.id, v.id)
  assert.deepEqual(again, [])
  rmSync(store.objectPath(pdf))
  docs.select(doc.id, doc.versions[0].id)
  docs.select(doc.id, v.id)
  assert.deepEqual(again, [v.id])
  await docs.flush()
  assert.equal(p.saved().versions[1].pdf, pdf)
})

test('每份 PDF 上的编号跟着它存：选了别的方案时是那一份的，旧版换过 PDF 的不算', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  delete (docs as any).rebuild
  let n = 0
  fake(docs, () => ({ edits: [{ file: 'main.tex', original: 'slowly', annotations: [1], candidates: ['fast', 'well'] }], replies: [] }), async () => {
    n++
    return { pdf: Buffer.from(`%PDF ${n} %%EOF`), synctex: null, numbers: { refs: { a: { n: String(n) } }, cites: {} }, errors: [], inputs: [], took: 1 }
  })
  await docs.addAnnotation(doc.id, doc.versions[0].id, note('faster'))
  await docs.submit(doc.id, doc.versions[0].id, '')
  const v = doc.versions[1]
  await until(() => v.status === 'ready' && !v.building)
  const [first, at] = [v.pdf!, async (pdf: string) => (await docs.numbers(doc.id, pdf)).numbers?.refs.a.n]
  assert.equal(await at(first), '1')
  await docs.choose(doc.id, v.id, v.changes[0].id, 1)
  await until(() => v.pdf !== first && !v.building)
  assert.deepEqual([await at(first), await at(v.pdf!)], ['1', '2'])
  assert.equal((await docs.numbers(doc.id, first)).texts['main.tex'], TEX.replace('slowly', 'fast'))
  assert.equal((await docs.numbers(doc.id, v.pdf!)).texts['main.tex'], TEX.replace('slowly', 'well'))
  // 0.7.4 及以前换 PDF 时不知道有这一项
  v.pdf = await storeOf(docs, doc.id).put('%PDF other %%EOF')
  assert.equal(await at(v.pdf), undefined)
  await docs.flush()
})

test('旧版改选了排过的方案，重开时编号和 TeX 错误都取自这一份', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const store = storeOf(docs, doc.id)
  const build = async (n: string) => {
    const pdf = await store.put(`%PDF ${n} %%EOF`)
    const numbers = await store.put(JSON.stringify({ pdf, refs: { a: { n } }, cites: {} }))
    return { pdf, numbers, synctex: null }
  }
  const a = await build('1')
  const b = { ...(await build('2')), buildError: 'main.tex:4: Undefined control sequence' }
  // 旧版只换了 PDF，编号还指着原来的，错误清空了
  grow(docs, doc, doc.versions[0].id, {
    changes: [change({ chosen: 1 })], sources: await store.putAll({ 'main.tex': TEX.replace('slowly', 'steadily') }),
    builds: { 0: a, 1: b }, pdf: b.pdf, numbers: a.numbers
  })
  // 版本上已有的错误、缓存里没有的编号都留着
  grow(docs, doc, doc.versions[0].id, {
    changes: [change()], builds: { 0: { pdf: a.pdf, synctex: null, buildError: 'old' } }, ...a, buildError: 'new'
  })
  await docs.flush()
  const again = p.mac('ann', 'Ann')
  const [, v, kept] = (await again.open()).versions
  assert.deepEqual([v.pdf, v.buildError, (await again.docs.numbers(doc.id, b.pdf)).numbers?.refs.a.n], [b.pdf, b.buildError, '2'])
  assert.deepEqual([kept.numbers, kept.buildError], [a.numbers, 'new'])
  await again.docs.flush()
})

test('已经做完的版本点了停止，还在；找不到上级的删不了，也不会删掉一半', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const v = grow(docs, doc, doc.versions[0].id)
  docs.stop(doc.id, v.id)
  assert.equal(doc.versions.length, 2)
  v.parentId = 'gone'
  const was = JSON.stringify(doc)
  assert.throws(() => docs.remove(doc.id, v.id))
  assert.equal(JSON.stringify(doc), was)
  await docs.flush()
})

test('改写后又提交过一次的批注，那一版删掉以后又等着提交', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  fake(docs, () => ({ edits: [{ file: 'main.tex', original: 'slowly', annotations: [1], candidates: ['fast'] }], replies: [] }))
  const state = () => first.annotations.map((a) => [a.comment, a.submitted])
  const a = await docs.addAnnotation(doc.id, first.id, note('faster'))
  await docs.submit(doc.id, first.id, '')
  await docs.updateAnnotation(doc.id, first.id, a, { comment: 'much faster', submitted: false })
  await docs.submit(doc.id, first.id, '')
  await until(() => doc.versions.slice(1).every((v) => v.status === 'ready'))
  assert.deepEqual([state(), doc.versions.length], [[['much faster', true]], 3])
  docs.remove(doc.id, doc.versions[2].id)
  assert.deepEqual(state(), [['much faster', false]])
  docs.restore(doc.id, doc.trash![0].versions[0].id)
  assert.deepEqual(state(), [['much faster', true]])
  await docs.flush()
})

test('时钟慢的 Mac 做的版本，放回来以后仍排在上级后面', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  const a = grow(docs, doc, first.id, { createdAt: first.createdAt + 5000 })
  const b = grow(docs, doc, a.id, { createdAt: first.createdAt - 9000 })
  const c = grow(docs, doc, first.id, { createdAt: first.createdAt + 7000 })
  docs.remove(doc.id, b.id)
  docs.remove(doc.id, a.id)
  docs.restore(doc.id, b.id)
  assert.deepEqual(doc.versions.map((v) => v.id), [first.id, a.id, b.id, c.id])
  await docs.flush()
})

test('主文件改了名以后更新源文件：别的文件里的改动先收成一个版本', async () => {
  const files = { 'main.tex': TEX.replace('It grows', '\\input{more}\nIt grows'), 'more.tex': 'More.\n' }
  const p = paper(files)
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const store = storeOf(docs, doc.id)
  const v = grow(docs, doc, doc.versions[0].id, { sources: { ...doc.versions[0].sources, 'more.tex': await store.put('Changed here.\n') } })
  renameSync(join(p.root, 'main.tex'), join(p.root, 'paper.tex'))
  writeFileSync(join(p.root, 'more.tex'), 'Changed in the editor.\n')
  await docs.writeBack(doc.id, v.id)
  assert.equal(readFileSync(join(p.root, 'more.tex'), 'utf8'), 'Changed here.\n')
  assert.equal(readFileSync(join(p.root, 'main.tex'), 'utf8'), files['main.tex'])
  const kept = p.saved().versions.find((x) => x.sources['more.tex'] === sha256('Changed in the editor.\n'))!
  assert.equal(await store.text(kept.sources['more.tex']), 'Changed in the editor.\n')
})

test('记录存不下来时，不动用户的源文件', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const store = storeOf(docs, doc.id)
  const v = grow(docs, doc, doc.versions[0].id, { sources: { 'main.tex': await store.put(TEX.replace('slowly', 'fast')) } })
  await docs.flush()
  chmodSync(p.dir, 0o500)
  await assert.rejects(docs.writeBack(doc.id, v.id), /Couldn’t save “main”/)
  chmodSync(p.dir, 0o755)
  assert.equal(readFileSync(join(p.root, 'main.tex'), 'utf8'), TEX)
  await docs.writeBack(doc.id, v.id)
  await docs.flush()
  assert.equal(readFileSync(join(p.root, 'main.tex'), 'utf8'), TEX.replace('slowly', 'fast'))
  assert.equal(p.saved().synced, v.id)
})

test('上一版的内容不全时，在别处的改动照样收进来，只是列不出改了哪里', async () => {
  const p = paper()
  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  await one.docs.flush()
  rmSync(storeOf(one.docs, doc.id).objectPath(sha256(TEX)))
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast'))
  const now = await p.mac('ann', 'Ann').open()
  assert.equal(now.versions.length, 2)
  assert.deepEqual([now.versions[1].sources['main.tex'], now.versions[1].changes], [sha256(TEX.replace('slowly', 'fast')), []])
  // 有 TeX 错误时要和上一版比，比不了也排得出来
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'well'))
  rmSync(join(p.root, 'main.pdf'))
  rmSync(storeOf(one.docs, doc.id).objectPath(sha256(TEX.replace('slowly', 'fast'))))
  const { docs, open } = p.mac('ann', 'Ann')
  fake(docs, () => null, async () => ({ pdf: Buffer.from('%PDF made %%EOF'), synctex: null, errors: ['main.tex:3: Missing $ inserted.'], inputs: [], left: [], took: 1 }))
  delete (docs as any).baseline
  const hand = (await open()).versions.at(-1)!
  await until(() => hand.pdf)
  assert.deepEqual([hand.sources['main.tex'], hand.building, hand.buildError], [sha256(TEX.replace('slowly', 'well')), false, undefined])
  await docs.flush()
})

test('收进来时 PDF 只写了一半：写完以后换成完整的；批注过的不换', async () => {
  for (const noted of [false, true]) {
    const p = paper()
    writeFileSync(join(p.root, 'main.pdf'), '%PDF-1.5 half')
    const one = p.mac('ann', 'Ann')
    const doc = await one.open()
    if (noted) await one.docs.addAnnotation(doc.id, doc.versions[0].id, note('here'))
    await one.docs.flush()
    const whole = '%PDF-1.5 half and the rest %%EOF'
    writeFileSync(join(p.root, 'main.pdf'), whole)
    const now = await p.mac('ann', 'Ann').open()
    assert.equal(now.versions[0].pdf, sha256(noted ? '%PDF-1.5 half' : whole))
  }
})

test('收进新版本时 PDF 正写到一半：先不收，写完以后再换上', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast'))
  writeFileSync(join(p.root, 'main.pdf'), '%PDF-1.5 second, half')
  await docs.pull()
  assert.deepEqual([doc.versions.length, doc.versions[1].pdf], [2, null])
  writeFileSync(join(p.root, 'main.pdf'), '%PDF-1.5 second %%EOF')
  await docs.pull()
  assert.deepEqual([doc.versions.length, doc.versions[1].pdf], [2, sha256('%PDF-1.5 second %%EOF')])
  await docs.flush()
})

test('正在改的时候文件夹里又改了：也收成一个版本，正在看的不变', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  let answer: ((reply: unknown) => void) | undefined
  fake(docs, () => new Promise((done) => (answer = done)))
  await docs.submit(doc.id, doc.versions[0].id, 'Shorter.')
  const [, v] = doc.versions
  await until(() => answer)
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'in spring'))
  await docs.pull('asked in the chat')
  assert.deepEqual([doc.versions.length, doc.versions[2].overall, doc.current, doc.synced], [3, 'asked in the chat', v.id, doc.versions[2].id])
  answer!({ edits: [{ file: 'main.tex', original: 'slowly', annotations: [], candidates: ['fast'] }], replies: [] })
  await until(() => v.status === 'ready')
  assert.equal(await docs.source(doc.id, v.id, 'main.tex'), TEX.replace('slowly', 'fast'))
  await docs.flush()
})

test('换成别的 Mac 存的以后，正在看的版本不变；那边放回来的，这边到期也不清掉', async () => {
  const p = paper()
  const [a, b] = [p.mac('ann', 'Ann'), p.mac('bob', 'Bob')]
  const doc = await a.open()
  const store = storeOf(a.docs, doc.id)
  const v = grow(a.docs, doc, doc.versions[0].id, { sources: { 'main.tex': await store.put('only here') } })
  grow(a.docs, doc, doc.versions[0].id)
  a.docs.remove(doc.id, v.id)
  doc.trash![0].at = Date.now() - 40 * 86400000
  a.docs.select(doc.id, doc.versions[0].id)
  await a.docs.flush()
  // Bob 的那份还没有到期
  const text = JSON.parse(readFileSync(p.file(), 'utf8'))
  text.trash[0].at = Date.now()
  writeFileSync(p.file(), JSON.stringify(text))
  await b.open()
  b.docs.restore(doc.id, v.id)
  await b.docs.flush()
  await a.docs.expireAll()
  await a.docs.flush()
  const now = a.docs.get(doc.id)
  assert.deepEqual([now.versions.length, now.trash?.length ?? 0, now.current], [3, 0, doc.versions[0].id])
  assert.equal(await store.text(v.sources['main.tex']), 'only here')
})

test('有别的论文的记录还留在 iCloud 里，就不删内容', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const store = storeOf(docs, doc.id)
  const [a, b] = await Promise.all(['one', 'two'].map(async (x) => grow(docs, doc, doc.versions[0].id, { sources: { 'main.tex': await store.put(x) } })))
  writeFileSync(join(p.dir, '.other-123456.json.icloud'), '')
  docs.remove(doc.id, a.id)
  await docs.emptyTrash(doc.id)
  assert.ok(existsSync(store.objectPath(sha256('one'))))
  rmSync(join(p.dir, '.other-123456.json.icloud'))
  docs.remove(doc.id, b.id)
  await docs.emptyTrash(doc.id)
  assert.ok(!existsSync(store.objectPath(sha256('two'))))
})

test('存到一半断了电：写好还没有换上的那份比备份新，就用它', async () => {
  const p = paper()
  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  await one.docs.flush()
  one.docs.rename(doc.id, doc.versions[0].id, 'first')
  await one.docs.flush()
  const text = readFileSync(p.file(), 'utf8')
  writeFileSync(`${p.file()}.0a1b2c3d.tmp`, text.replace('"first"', '"second"'))
  writeFileSync(p.file(), '')
  const two = p.mac('ann', 'Ann')
  assert.equal((await two.open()).versions[0].name, 'second')
  assert.match(two.notices[0], /^Restored the versions of “main” from /)
})

test('文件名换了一种写法还是同一篇；主文件不在了的不认', async () => {
  const at = (form: string) => 'résumé.pdf'.normalize(form)
  const p = paper({ 'main.tex': TEX, [at('NFC')]: '%PDF-1.5 other %%EOF' })
  const one = p.mac('ann', 'Ann')
  const doc = await one.docs.open(p.root, at('NFC'))
  await one.docs.addAnnotation(doc.id, doc.versions[0].id, note('kept'))
  await one.docs.flush()
  // 换了一块不改写法的磁盘
  const two = p.mac('ann', 'Ann')
  const now = await two.docs.open(p.root, at('NFD'))
  assert.deepEqual([now.versions[0].annotations.length, now.pdfPath], [1, at('NFD')])
  await two.docs.flush()
  assert.equal(readdirSync(p.dir).filter((f) => f.endsWith('.json')).length, 1)

  // 从别的论文复制来的文件夹：PDF 一样，主文件不是这一个
  const q = paper()
  const first = q.mac('ann', 'Ann')
  await first.open()
  await first.docs.flush()
  renameSync(join(q.root, 'main.pdf'), join(q.root, 'final.pdf'))
  renameSync(join(q.root, 'main.tex'), join(q.root, 'final.tex'))
  const id = q.saved().id
  assert.notEqual((await q.mac('ann', 'Ann').docs.open(q.root, 'final.pdf')).id, id)
})

test('回答前连按两次停止，只收回一次', async () => {
  const { docs, open } = paper().mac('ann', 'Ann')
  const doc = await open()
  fake(docs, () => new Promise(() => {}))
  await docs.submit(doc.id, doc.current, 'Shorten it')
  const id = doc.current
  assert.equal(docs.stop(doc.id, id), true)
  assert.equal(docs.stop(doc.id, id), false)
  assert.equal(doc.versions.length, 1)
  await docs.flush()
})

test('先打开副本，未提交的整体要求仍归原来的项目', async () => {
  const p = paper()
  const a = p.mac('ann', 'Ann')
  const { id } = await a.open()
  await a.docs.flush()
  const twin = join(p.base, 'twin')
  cpSync(p.root, twin, { recursive: true })
  const b = p.mac('ann', 'Ann')
  b.settings.overall = { [id]: 'Shorten it' }
  const other = (await b.docs.open(twin, 'main.pdf')).id
  const original = (await b.open()).id
  await b.docs.flush()
  assert.equal(b.settings.overall[other], undefined)
  assert.equal(b.settings.overall[original], 'Shorten it')
  const c = p.mac('ann', 'Ann')
  assert.equal((await c.open()).id, id)
  assert.equal((await c.docs.open(twin, 'main.pdf')).id, other)
  await c.docs.flush()
})

test('引用别的论文里的批注：照它现在的样子交给 Codex；那篇没有开着、删掉了，照引用时的', async () => {
  const p = paper()
  const q = paper()
  const mac = p.mac('ann', 'Ann')
  const { docs } = mac
  const doc = await mac.open()
  const other = await docs.open(q.root, 'main.pdf')
  const imageData = Buffer.from('a picture of the table')
  const theirs = await docs.addAnnotation(other.id, other.current, { ...note('Clear table'), kind: 'area', ink: 'blue', quote: 'Table 1', imageData })
  docs.saveGroup(other.id, other.current, { id: null, name: 'Tables', notes: [theirs], comment: 'Learn from these' })
  const { image } = other.versions[0].annotations[0]
  await docs.cite(doc.id, 'Smith.pdf#1', { pdf: join(q.root, 'main.pdf'), doc: other.id, note: { id: theirs, kind: 'area', ink: 'blue', page: 1, quote: 'Table 1', comment: 'Clear table', near: 'The whole passage.', image, groups: [{ name: 'Tables', comment: 'Learn from these' }] } })
  await docs.cite(doc.id, 'Smith.pdf', { pdf: join(q.root, 'main.pdf'), doc: other.id })
  assert.equal((await storeOf(docs, doc.id).get(image!)).toString(), 'a picture of the table', '图也抄了一份')

  const asked = async (docs: Docs, id: string) => {
    let said: { text: string; images?: string[] } | null = null
    fake(docs, () => ({ edits: [], replies: [] }))
    ;(docs as any).codex.ask = async (_: string, input: any) => ((said ??= input), { edits: [], replies: [{ annotation: 1, text: 'Done.' }] })
    const from = docs.get(id).versions[0]
    await docs.addAnnotation(id, from.id, note('like @Smith.pdf#1, not @Smith.pdf#12'))
    await docs.submit(id, from.id, 'see @Smith.pdf')
    await until(() => said)
    return said!
  }
  await docs.updateAnnotation(other.id, other.current, theirs, { comment: 'Clear and short table' })
  const now = await asked(docs, doc.id)
  const said = ['<reference name="Smith.pdf#1">', 'annotation in another paper, page 1', 'mark: blue box', 'region: attached image 1', 'selected text: Table 1', 'paragraph: The whole passage.', 'comment: Clear and short table', 'group: Tables, Learn from these']
  for (const s of said) assert.ok(now.text.includes(s), s)
  assert.equal(now.text.match(/<reference name="Smith\.pdf#1">/g)!.length, 1)
  assert.ok(now.text.includes(`<reference name="Smith.pdf">read it from ${join(q.root, 'main.pdf')}</reference>`))
  assert.equal(readFileSync(now.images![0], 'utf8'), 'a picture of the table')
  await docs.flush()

  // 换一次启动，那篇已经不在了
  rmSync(q.root, { recursive: true })
  const later = p.mac('ann', 'Ann')
  const again = await later.open()
  const then = await asked(later.docs, again.id)
  for (const s of said.map((s) => s.replace('Clear and short', 'Clear'))) assert.ok(then.text.includes(s), s)
  assert.ok(then.text.includes('<reference name="Smith.pdf">no longer there</reference>'))
  assert.equal(readFileSync(then.images![0], 'utf8'), 'a picture of the table')
  await later.docs.flush()
})
