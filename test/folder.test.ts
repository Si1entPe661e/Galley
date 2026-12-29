// 论文开着的时候，文件夹里的东西变了：做过的不丢，在别处写的看得到，写到一半的不收。
import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { failed, leftovers, rewrite } from '../src/main/disk'
import type { Docs } from '../src/main/docs'
import { CACHE } from '../src/main/home'
import { emptyVersion } from '../src/main/record'
import { sha256, uid } from '../src/main/store'
import { collect, compile, severed } from '../src/main/tex'
import { shown } from '../src/shared/i18n'
import { entire } from '../src/shared/steps'
import type { Doc, Version } from '../src/shared/types'
import { TEX, fake, note, paper, until } from './paper'

const MINE = TEX.replace('It grows slowly.', 'It grows in spring.')
/** 直接添一个改过的版本。 */
const grow = async (docs: Docs, doc: Doc, text: string, more: Partial<Version> = {}): Promise<Version> => {
  const e = (docs as any).entry(doc.id)
  const from = doc.versions.find((x) => x.id === (more.parentId ?? doc.versions[0].id))!
  const v: Version = { ...emptyVersion(), id: uid(), name: `Version ${doc.versions.length + 1}`, parentId: from.id, origin: 'edit', status: 'ready', createdAt: Date.now() + doc.versions.length, sources: { ...from.sources, 'main.tex': await e.store.put(text) }, changes: (docs as any).edited(await e.store.texts(from), { 'main.tex': text }), ...more }
  doc.versions.push(v)
  ;(docs as any).commit(e)
  return v
}
/** 回到窗口，手上没有正在写的。 */
const back = async (docs: Docs, doc: Doc) => { if (await docs.refresh(doc.id)) docs.catchUp(doc.id) }
/** 每个版本里等着提交的批注。 */
const waiting = (doc: Doc) => doc.versions.map((v) => v.annotations.filter((a) => !a.submitted).map((a) => a.comment))
const write = (p: { root: string }, name: string, data: string) => writeFileSync(join(p.root, name), data)
const words = (doc: Doc) => doc.versions.flatMap((v) => v.annotations.map((a) => a.comment)).sort()

test('同一个文件夹经过替身又打开一次：是同一篇，两边写的批注都在', async () => {
  for (const together of [false, true]) {
    const p = paper()
    const link = join(p.base, 'link')
    symlinkSync(p.root, link)
    const { docs } = p.mac('ann', 'Ann')
    const first = docs.open(p.root, 'main.pdf')
    if (!together) await first
    const [a, b] = await Promise.all([first, docs.open(link, 'main.pdf')])
    assert.equal(a, b)
    for (const [i, doc] of [a, b, a, b].entries()) await docs.addAnnotation(doc.id, doc.versions[0].id, note(`${i}`))
    await docs.flush()
    assert.deepEqual(words(await p.mac('ann', 'Ann').open()), ['0', '1', '2', '3'])
  }
})

test('开着的时候 .galley 被删掉：重新建好，先前的和之后写的批注、改过的版本都还能用', async () => {
  for (const later of [true, false]) {
    const p = paper()
    const { docs, open, notices } = p.mac('ann', 'Ann')
    const doc = await open()
    const v = await grow(docs, doc, MINE)
    await docs.addAnnotation(doc.id, doc.versions[0].id, note('before'))
    await docs.flush()
    rmSync(p.dir, { recursive: true })
    if (later) await docs.addAnnotation(doc.id, doc.versions[0].id, note('after'))
    assert.deepEqual(await docs.flush(), [])
    const other = p.mac('ann', 'Ann')
    const now = await other.open()
    assert.deepEqual([words(now), notices, existsSync(join(p.dir, '.gitignore'))], [later ? ['after', 'before'] : ['before'], [], true])
    assert.equal(await other.docs.source(now.id, v.id, 'main.tex'), MINE)
    assert.equal(sha256(await other.docs.object(now.id, now.versions[0].pdf!)), now.versions[0].pdf)
  }
})

test('在别处改过源文件，回到窗口时收进来：正看着它就换过去，等着提交的批注跟着；看着别的不换', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  await docs.addAnnotation(doc.id, first.id, note('shorter'))
  write(p, 'main.tex', MINE)
  await back(docs, doc)
  const [, next] = doc.versions
  assert.deepEqual([doc.versions.length, doc.current, doc.synced, next.origin], [2, next.id, next.id, 'import'])
  assert.deepEqual([first.annotations.length, next.annotations.map((a) => a.comment)], [0, ['shorter']])
  // 没有再改过
  await back(docs, doc)
  assert.equal(doc.versions.length, 2)

  const asked: string[] = []
  fake(docs, (text) => (asked.push(text), { edits: [{ file: 'main.tex', original: 'in spring', annotations: [1], candidates: ['fast'] }], replies: [] }))
  // 窗口里还是原来那一版
  await docs.submit(doc.id, first.id, '')
  const made = doc.versions[2]
  await until(() => made.status === 'ready')
  assert.deepEqual([made.parentId, made.request.map((a) => a.comment), asked[0].includes('in spring')], [next.id, ['shorter'], true])

  write(p, 'main.tex', MINE.replace('spring', 'autumn'))
  await back(docs, doc)
  assert.deepEqual([doc.versions.length, doc.current], [4, made.id])
  await docs.flush()
})

test('在别处改了又撤掉、换到别的分支又换回来：看的和批注都跟着回去，撤掉的话不会再写回文件', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  await docs.addAnnotation(doc.id, first.id, note('one'))
  write(p, 'main.tex', MINE)
  await back(docs, doc)
  await docs.addAnnotation(doc.id, doc.current, note('two'))
  const [, theirs] = doc.versions
  write(p, 'main.tex', TEX)
  await back(docs, doc)
  assert.deepEqual([doc.versions.length, doc.current, doc.synced, waiting(doc)], [2, first.id, first.id, [['one', 'two'], []]])
  // 又换过去、换回来
  write(p, 'main.tex', MINE)
  await back(docs, doc)
  assert.deepEqual([doc.versions.length, doc.current, waiting(doc)], [2, theirs.id, [[], ['one', 'two']]])
  write(p, 'main.tex', TEX)
  // 没有回到窗口，直接提交
  await docs.refresh(doc.id)
  fake(docs, () => ({ edits: [{ file: 'main.tex', original: 'trade', annotations: [1, 2], candidates: ['growth'] }], replies: [] }))
  await docs.submit(doc.id, theirs.id, '')
  const made = doc.versions[2]
  await until(() => made.status === 'ready')
  assert.equal(made.parentId, first.id)
  await docs.writeBack(doc.id, made.id)
  assert.equal(readFileSync(join(p.root, 'main.tex'), 'utf8'), TEX.replace('trade', 'growth'))
  await docs.flush()
})

test('在别处撤掉的，别的版本里还带着：更新源文件时说得出会写回去', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  write(p, 'main.tex', MINE)
  await back(docs, doc)
  const [first, theirs] = doc.versions
  const v = await grow(docs, doc, MINE.replace('trade', 'growth'), { parentId: theirs.id })
  docs.select(doc.id, v.id)
  write(p, 'main.tex', TEX)
  await back(docs, doc)
  assert.deepEqual([doc.current, doc.synced], [v.id, first.id])
  const { left, back: again } = docs.outside(doc.id, v.id, ['main.tex'])
  assert.deepEqual([left, again.map((x) => x.id)], [[], [theirs.id]])
  await docs.flush()
})

test('正写着什么时先不换过去，下次回来再换；自己选了别的版本就不再换', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  write(p, 'main.tex', MINE)
  assert.equal(await docs.refresh(doc.id), true)
  await docs.addAnnotation(doc.id, first.id, note('typed meanwhile'))
  assert.deepEqual([doc.current, doc.synced, waiting(doc)], [first.id, doc.versions[1].id, [['typed meanwhile'], []]])
  await back(docs, doc)
  assert.deepEqual([doc.current, waiting(doc)], [doc.synced, [[], ['typed meanwhile']]])
  docs.select(doc.id, first.id)
  assert.equal(await docs.refresh(doc.id), false)
  assert.equal(doc.current, first.id)
  await docs.flush()
})

test('删掉收进来的一版：跟过去的批注回到原处，不马上又收一遍；放回来时又跟过去；要盖掉它时仍先收好', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  const one = await docs.addAnnotation(doc.id, first.id, note('one'))
  docs.saveGroup(doc.id, first.id, { id: null, name: 'Tone', comment: 'plain', notes: [one] })
  write(p, 'main.tex', MINE)
  await back(docs, doc)
  const [, theirs] = doc.versions
  await new Promise((r) => setTimeout(r, 5))
  await docs.addAnnotation(doc.id, theirs.id, note('on the new one'))
  docs.remove(doc.id, theirs.id)
  assert.deepEqual([doc.current, waiting(doc), first.groups!.map((g) => [g.name, g.notes])], [first.id, [['one']], [['Tone', [one]]]])
  assert.deepEqual(doc.trash![0].versions[0].annotations.map((a) => a.comment), ['on the new one'])
  await back(docs, doc)
  assert.equal(doc.versions.length, 1)

  docs.restore(doc.id, theirs.id)
  assert.deepEqual([doc.current, waiting(doc)], [theirs.id, [[], ['on the new one', 'one']]])
  assert.deepEqual(doc.versions[1].groups!.map((g) => g.notes), [[one]])

  // 提交过的，连同照它做的一起删掉：又等着提交
  fake(docs, () => ({ edits: [{ file: 'main.tex', original: 'trade', annotations: [1], candidates: ['growth'] }], replies: [{ annotation: 2, text: 'Done.' }] }))
  await docs.submit(doc.id, theirs.id, '')
  await until(() => doc.versions[2].status === 'ready')
  docs.remove(doc.id, theirs.id)
  assert.deepEqual(waiting(doc), [['one']])
  // 一起放回来，又是照它做过的
  docs.restore(doc.id, theirs.id)
  assert.deepEqual(doc.versions.map((v) => v.annotations.map((a) => [a.comment, a.submitted])), [[], [['on the new one', true], ['one', true]], []])
  docs.remove(doc.id, theirs.id)

  const v = await grow(docs, doc, TEX.replace('slowly', 'fast'))
  const seen = doc.synced
  await docs.refresh(doc.id, true)
  assert.notEqual(doc.synced, seen)
  assert.equal(docs.outside(doc.id, v.id, ['main.tex']).left.length, 1)
  await docs.writeBack(doc.id, v.id)
  assert.ok(doc.versions.some((x) => x.sources['main.tex'] === sha256(MINE)))
  await docs.flush()
})

/** 每个版本里的组，和它们有几条批注。 */
const groups = (doc: Doc) => doc.versions.map((v) => (v.groups ?? []).map((g) => `${g.name}: ${g.comment} ${g.notes.length}`))

test('只有一个还空着的组：也跟着换过去、跟着回来；收进来的一版删掉了就回到原处，放回来时又跟过去', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  docs.saveGroup(doc.id, first.id, { id: null, name: 'Tone', comment: 'plain', notes: [] })
  const all = ['Tone: plain 0']
  write(p, 'main.tex', MINE)
  await back(docs, doc)
  assert.deepEqual([doc.current, groups(doc)], [doc.versions[1].id, [[], all]])
  write(p, 'main.tex', TEX)
  await back(docs, doc)
  assert.deepEqual([doc.current, groups(doc)], [first.id, [all, []]])
  write(p, 'main.tex', MINE)
  await back(docs, doc)
  const theirs = doc.versions[1].id
  docs.remove(doc.id, theirs)
  assert.deepEqual(groups(doc), [all])
  docs.saveGroup(doc.id, first.id, { id: null, name: 'Length', comment: '', notes: [] })
  docs.restore(doc.id, theirs)
  assert.deepEqual(groups(doc), [['Length:  0'], all])
  await docs.flush()
  assert.deepEqual(groups(await p.mac('ann', 'Ann').open()), [['Length:  0'], all])
})

test('看着别的版本时又改了一次：空着的组在列表里看得到的那一次上；关着时改的，打开就跟过去', async () => {
  const p = paper()
  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  write(p, 'main.tex', MINE)
  await back(one.docs, doc)
  one.docs.saveGroup(doc.id, doc.current, { id: null, name: 'Tone', comment: 'plain', notes: [] })
  one.docs.select(doc.id, doc.versions[0].id)
  write(p, 'main.tex', MINE.replace('spring', 'autumn'))
  await back(one.docs, doc)
  assert.deepEqual([entire(doc.versions).length, groups(doc)], [2, [[], [], ['Tone: plain 0']]])
  one.docs.select(doc.id, doc.synced)
  await one.docs.flush()
  write(p, 'main.tex', TEX)
  assert.deepEqual(groups(await p.mac('ann', 'Ann').open()), [['Tone: plain 0'], [], []])
})

test('别人的空着的组留在原处；两边写得不一样的都留着', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  docs.saveGroup(doc.id, first.id, { id: null, name: 'Mine', comment: 'old words', notes: [] })
  docs.saveGroup(doc.id, first.id, { id: null, name: 'Theirs', comment: 'x', notes: [] })
  first.groups![1].author = 'ben'
  write(p, 'main.tex', MINE)
  await back(docs, doc)
  assert.deepEqual(groups(doc), [['Theirs: x 0'], ['Mine: old words 0']])
  // 他写在收进来的这一版上的也不动，再改就另起一个版本
  const theirs = doc.versions[1]
  theirs.groups!.push({ ...theirs.groups![0], id: uid(), name: 'Also theirs', author: 'ben', letter: 'B' })
  write(p, 'main.tex', MINE.replace('spring', 'autumn'))
  await back(docs, doc)
  assert.deepEqual([entire(doc.versions).length, groups(doc)], [3, [['Theirs: x 0'], ['Also theirs: old words 0'], ['Mine: old words 0']]])

  first.groups!.push({ ...doc.versions[2].groups![0], comment: 'new words' })
  write(p, 'main.tex', TEX)
  await back(docs, doc)
  assert.deepEqual(groups(doc)[0], ['Theirs: x 0', 'Mine: new words 0', 'Mine: old words 0'])
  assert.equal(new Set(first.groups!.map((g) => g.id)).size, 3)
  await docs.flush()
})

test('在别处接连改，每次都回来看一眼：列表里只多一个版本，每一次都还在；有人在上面做过了才另起一个', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  await docs.addAnnotation(doc.id, doc.versions[0].id, note('one'))
  const texts = ['fast', 'well', 'in spring'].map((x) => TEX.replace('slowly', x))
  for (const text of texts) {
    write(p, 'main.tex', text)
    await back(docs, doc)
  }
  assert.deepEqual([entire(doc.versions).map((v) => [v.name, v.steps]), waiting(doc).at(-1)], [[[doc.versions[0].name, undefined], [doc.versions[1].name, 3]], ['one']])
  assert.deepEqual(doc.versions.slice(1).map((v) => v.sources['main.tex']), texts.map((x) => sha256(x)))
  // 又改回前面某一次的：接着算一次，看着的仍是最近的
  write(p, 'main.tex', texts[0])
  await back(docs, doc)
  assert.deepEqual([doc.current, doc.synced, entire(doc.versions)[1].steps, waiting(doc).at(-1)], [doc.versions.at(-1)!.id, doc.current, 4, ['one']])
  // 没有换过去就去看别的、就退出：写在前一次上的不会看不到
  write(p, 'main.tex', texts[1])
  await docs.refresh(doc.id)
  docs.select(doc.id, doc.versions[0].id)
  assert.deepEqual(waiting(doc).at(-1), ['one'])
  write(p, 'main.tex', texts[2])
  await back(docs, doc)
  assert.deepEqual([doc.current, waiting(doc).at(-1)], [doc.versions[0].id, ['one']])
  docs.remove(doc.id, doc.synced)
  assert.deepEqual(waiting(doc), [['one']])
  docs.restore(doc.id, doc.trash![0].versions[0].id)
  await grow(docs, doc, texts[2].replace('trade', 'growth'), { parentId: doc.current })
  write(p, 'main.tex', TEX.replace('slowly', 'in autumn'))
  await back(docs, doc)
  assert.equal(entire(doc.versions).length, 4)
  await docs.flush()
})

test('关着时在别处改过，再打开就在新的一版上，等着提交的批注也在；撤掉了就回到原来那版', async () => {
  const p = paper()
  let { docs, open } = p.mac('ann', 'Ann')
  let doc = await open()
  await docs.addAnnotation(doc.id, doc.current, note('one'))
  for (const [text, at, want] of [[MINE, 1, [[], ['one']]], [TEX, 0, [['one'], []]]] as const) {
    await docs.flush()
    write(p, 'main.tex', text)
    ;({ docs, open } = p.mac('ann', 'Ann'))
    doc = await open()
    assert.deepEqual([doc.current, doc.synced, waiting(doc)], [doc.versions[at].id, doc.versions[at].id, want])
  }
  await docs.flush()
})

test('更新源文件会盖掉在别处写的时，说得出是哪一版；答应以后又改过的，先不写', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const v = await grow(docs, doc, TEX.replace('slowly', 'fast'))
  write(p, 'main.tex', MINE)
  await back(docs, doc)
  const theirs = doc.versions[2]
  const said = (v: Version) => { const { left, back } = docs.outside(doc.id, v.id, ['main.tex']); return [left, back].map((l) => l.map((x) => x.id)) }
  assert.deepEqual(said(v), [[theirs.id], []])
  // 接着它改的、合并了它的都有它
  const both = await grow(docs, doc, MINE.replace('trade', 'growth'), { merged: [theirs.id] })
  assert.deepEqual([said(both), said(theirs)], [[[], []], [[], []]])
  const seen = doc.synced
  const last = MINE.replace('spring', 'autumn')
  write(p, 'main.tex', last)
  assert.equal(await docs.writeBack(doc.id, v.id, seen), false)
  assert.deepEqual([readFileSync(join(p.root, 'main.tex'), 'utf8'), said(v)[0].length], [last, 2])
  assert.equal(await docs.writeBack(doc.id, v.id, doc.synced), true)
  assert.equal(readFileSync(join(p.root, 'main.tex'), 'utf8'), TEX.replace('slowly', 'fast'))
  assert.ok(doc.versions.some((x) => x.sources['main.tex'] === sha256(last)))
  await docs.flush()
})

test('源文件正写到一半：等写完再收；Galley 自己刚写的不等', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  Object.assign(docs, { quiet: 200 })
  write(p, 'main.tex', MINE.slice(0, 60))
  setTimeout(() => write(p, 'main.tex', MINE), 100)
  await back(docs, doc)
  assert.deepEqual([doc.versions.length, doc.versions[1].sources['main.tex']], [2, sha256(MINE)])

  await docs.writeBack(doc.id, doc.versions[0].id)
  Object.assign(docs, { quiet: 60000 })
  await back(docs, doc)
  assert.equal(doc.versions.length, 2)
  await docs.flush()
})

test('源文件没有变，PDF 重新排过：还没有做过什么的换成新的；比源文件旧的、已经在上面做过的不换', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  write(p, 'main.pdf', '%PDF-1.5 again %%EOF')
  await back(docs, doc)
  assert.deepEqual([doc.versions.length, first.pdf], [1, sha256('%PDF-1.5 again %%EOF')])
  write(p, 'main.pdf', '%PDF-1.5 third %%EOF')
  const hour = Date.now() / 1000 - 3600
  utimesSync(join(p.root, 'main.pdf'), hour, hour)
  await back(docs, doc)
  assert.equal(first.pdf, sha256('%PDF-1.5 again %%EOF'))
  await docs.addAnnotation(doc.id, first.id, note('here'))
  write(p, 'main.pdf', '%PDF-1.5 third %%EOF')
  await back(docs, doc)
  assert.deepEqual([doc.versions.length, first.pdf], [1, sha256('%PDF-1.5 again %%EOF')])
  await docs.flush()
})

test('只有 PDF 的论文换了 PDF：还没有做过什么的换成新的，写过批注的另收成一版，没有提交的跟过去；只写了一半的等写完', async () => {
  const p = paper({})
  const { docs, open } = p.mac('ann', 'Ann')
  write(p, 'main.pdf', '%PDF-1.5 half')
  const doc = await open()
  const [first] = doc.versions
  let looks = 0
  docs.on('look', () => looks++)
  await back(docs, doc)
  assert.equal(first.pdf, sha256('%PDF-1.5 half'))
  // 过一会儿自己再看
  await new Promise((r) => setTimeout(r, 2200))
  assert.equal(looks, 1)
  const [one, two] = ['%PDF-1.5 half, whole %%EOF', '%PDF-1.5 second %%EOF']
  write(p, 'main.pdf', one)
  await back(docs, doc)
  await docs.setPlainText(doc.id, sha256(one), 'We study trade.')
  assert.deepEqual([doc.versions.length, first.pdf, first.sources], [1, sha256(one), { 'document.txt': sha256('We study trade.') }])
  await docs.addAnnotation(doc.id, first.id, note('shorter'))
  write(p, 'main.pdf', two)
  await back(docs, doc)
  const [, next] = doc.versions
  assert.deepEqual([doc.versions.length, doc.current, first.pdf, next.pdf, next.annotations.length], [2, next.id, sha256(one), sha256(two), 1])
  // 从原来那份 PDF 里取出来的，不当作新的这份的
  await docs.setPlainText(doc.id, sha256(one), 'Old.')
  assert.deepEqual(next.sources, {})
  await docs.setPlainText(doc.id, sha256(two), 'We study growth.')
  assert.deepEqual([first.sources['document.txt'], next.sources['document.txt']], [sha256('We study trade.'), sha256('We study growth.')])
  await docs.flush()
})

test('只有 PDF 的论文刚换了 PDF 就提交：等窗口取出正文再改；换回原来那份，看的也跟着回去', async () => {
  const p = paper({})
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  await docs.setPlainText(doc.id, first.pdf!, 'We study trade.')
  await docs.addAnnotation(doc.id, first.id, note('shorter'))
  const was = readFileSync(join(p.root, 'main.pdf'), 'utf8')
  const now = '%PDF-1.5 second %%EOF'
  write(p, 'main.pdf', now)
  let asked = ''
  fake(docs, (text) => ((asked = text), { edits: [{ file: 'document.txt', original: 'growth', annotations: [1], candidates: ['trade'] }], replies: [] }))
  await docs.refresh(doc.id)
  await docs.submit(doc.id, first.id, '')
  setTimeout(() => void docs.setPlainText(doc.id, sha256(now), 'We study growth.'), 50)
  const made = doc.versions[2]
  await until(() => made.status !== 'writing')
  assert.deepEqual([made.status, made.error, asked.includes('We study growth.')], ['ready', undefined, true])

  docs.select(doc.id, doc.versions[1].id)
  write(p, 'main.pdf', was)
  await back(docs, doc)
  assert.deepEqual([doc.versions.length, doc.current], [3, first.id])
  // 里面没有文字的，不等
  write(p, 'main.pdf', '%PDF-1.5 scan %%EOF')
  await back(docs, doc)
  await docs.setPlainText(doc.id, sha256('%PDF-1.5 scan %%EOF'), ' ')
  await docs.submit(doc.id, doc.current, 'shorter')
  await until(() => doc.versions.at(-1)!.status === 'failed')
  await docs.flush()
})

test('从 PDF 里取出来的正文不写进文件夹，用户自己的 document.txt 不动', async () => {
  const p = paper({ 'document.txt': 'My notes.' })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  await docs.setPlainText(doc.id, doc.versions[0].pdf!, 'We study trade.')
  fake(docs, () => ({ edits: [{ file: 'document.txt', original: 'trade', annotations: [], candidates: ['growth'] }], replies: [] }))
  await docs.submit(doc.id, doc.versions[0].id, 'Another word.')
  const v = doc.versions[1]
  await until(() => v.status === 'ready')
  write(p, 'main.tex', TEX)
  await docs.setMain(doc.id, 'main.tex')
  assert.deepEqual(Object.keys(doc.versions[2].sources), ['main.tex'])
  for (const x of [doc.versions[0], v]) assert.deepEqual(await docs.pendingWrites(doc.id, x.id), [])
  assert.equal(readFileSync(join(p.root, 'document.txt'), 'utf8'), 'My notes.')
  await docs.flush()
})

test('两个人的界面语言不同，各做出一个 Version 2：合到一起时后一个换个名字', async () => {
  const p = paper()
  const [a, b] = [p.mac('ann', 'Ann'), p.mac('ben', 'Ben')]
  const [mine, theirs] = [await a.open(), await b.open()]
  await grow(a.docs, mine, TEX.replace('slowly', 'fast'))
  await a.docs.flush()
  await grow(b.docs, theirs, TEX.replace('slowly', 'well'), { name: '版本 2' })
  await b.docs.flush()
  const now = await p.mac('ann', 'Ann').open()
  const names = now.versions.map((v) => shown(v.name))
  assert.deepEqual([names.length, new Set(names).size], [3, 3])
})

test('一组里几条批注跟着版本删了又放回来：还是一组，两边写的话都在', async () => {
  const p = paper({ 'main.tex': TEX })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const first = doc.versions[0]
  const notes = [await docs.addAnnotation(doc.id, first.id, note('one')), await docs.addAnnotation(doc.id, first.id, note('two')), await docs.addAnnotation(doc.id, first.id, note('three'))]
  first.groups = [{ id: 'g', letter: 'A', name: 'Tone', comment: 'old', notes }]
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast'))
  await back(docs, doc)
  const theirs = doc.versions[1]
  await new Promise((r) => setTimeout(r, 5))
  theirs.groups![0].notes.push(await docs.addAnnotation(doc.id, theirs.id, note('late')))
  docs.remove(doc.id, theirs.id)
  doc.versions[0].groups![0].comment = 'new'
  docs.restore(doc.id, theirs.id)
  assert.deepEqual(doc.versions[1].groups!.map((g) => [g.comment, g.notes.length]), [['old', 1], ['new', 3]])
  await docs.flush()
})

test('名字很长的 PDF 也存得下；以前存得下的，记录的名字不变', async () => {
  for (const [name, kept] of [['long name '.repeat(24), 200], ['论文'.repeat(120), 200], ['a'.repeat(230), 230]] as const) {
    const p = paper()
    const pdf = `${name.trim()}.pdf`
    renameSync(join(p.root, 'main.pdf'), join(p.root, pdf))
    const one = p.mac('ann', 'Ann')
    const doc = await one.docs.open(p.root, pdf)
    await one.docs.addAnnotation(doc.id, doc.versions[0].id, note('here'))
    assert.deepEqual([await one.docs.flush(), one.notices], [[], []])
    assert.equal(readdirSync(p.dir).find((f) => f.endsWith('.json'))!.length, kept + '-000000.json'.length)
    assert.deepEqual(words(await p.mac('ann', 'Ann').docs.open(p.root, pdf)), ['here'])
  }
})

test('本来是一章的地方成了文件夹：说出是哪一个', async () => {
  const p = paper({ 'main.tex': TEX.replace('It grows slowly.', '\\input{more}'), 'more.tex': 'It grows slowly.' })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const e = (docs as any).entry(doc.id)
  const v = await grow(docs, doc, TEX.replace('It grows slowly.', '\\input{more}'), { sources: { ...doc.versions[0].sources, 'more.tex': await e.store.put('It grows fast.') } })
  rmSync(join(p.root, 'more.tex'))
  mkdirSync(join(p.root, 'more.tex'))
  await assert.rejects(docs.writeBack(doc.id, v.id), /Couldn’t (read|write) “more\.tex”/)
  await docs.flush()
})

test('写到一半被关掉留下的，只认 Galley 起的名字，这次启动以后的不算', async () => {
  const p = paper()
  for (const name of ['main.tex.0a1b2c3d.tmp', 'main.tex.tmp', 'other.tex.0a1b2c3d.tmp']) write(p, name, 'x')
  const ours = (n: string) => n === 'main.tex'
  assert.deepEqual(await leftovers(p.root, ours, Date.now() + 1000), [join(p.root, 'main.tex.0a1b2c3d.tmp')])
  assert.deepEqual(await leftovers(p.root, ours), [])
})

test('磁盘满了时说得出来', () => {
  assert.equal(failed('/a/main.tex', { code: 'ENOSPC' }).message, 'Couldn’t save “main.tex”: the disk is full')
})

test('名字已经很长的文件也写得下、换得掉', async () => {
  const p = paper()
  for (const name of [`${'n'.repeat(246)}.pdf`, `${'长'.repeat(80)}.pdf`]) {
    const file = join(p.root, name)
    await rewrite([{ file, data: Buffer.from('new'), was: null }])
    await rewrite([{ file, data: Buffer.from('newer'), was: Buffer.from('new') }])
    assert.equal(readFileSync(file, 'utf8'), 'newer')
  }
  assert.equal(readdirSync(p.root).filter((n) => n.endsWith('.tmp')).length, 0)
})

/** 论文旁边的文件夹 shared，link 是论文里指着它的替身。inputs 是以前编译时读到的；claim 添一个版本，files 是其中和原稿不同的。 */
async function beside(body: string, inputs?: string[]) {
  const p = paper({ 'main.tex': TEX.replace('It grows', `${body}\nIt grows`) })
  const shared = join(p.base, 'shared')
  mkdirSync(shared)
  writeFileSync(join(shared, 'x.tex'), 'Kept.\n')
  symlinkSync(shared, join(p.root, 'link'))
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const e = (docs as any).entry(doc.id)
  if (inputs) doc.inputs = inputs
  for (const f of inputs?.slice(1) ?? []) doc.versions[0].sources[f] = await e.store.put('Kept.\n')
  const claim = async (files: Record<string, string>) => {
    const v: Version = { ...emptyVersion(), id: uid(), name: 'Version 2', parentId: doc.versions[0].id, createdAt: Date.now(), inputs, sources: { ...doc.versions[0].sources, ...(await e.store.putAll(files)) } }
    doc.versions.push(v)
    return v.id
  }
  const main = () => readFileSync(join(p.root, 'main.tex'), 'utf8')
  const there = () => Object.fromEntries(readdirSync(shared).map((f) => [f, readFileSync(join(shared, f), 'utf8')]))
  return { p, shared, docs, doc, e, claim, main, there }
}

test('只有记录里写着的文件夹之外的文件：更新源文件、另存都不写，说出是哪一个', { timeout: 60000 }, async () => {
  const away = (base: string) => `${'../'.repeat(20)}${relative('/', join(base, 'shared/x.tex'))}`
  for (const [path, body] of [
    [() => '../shared/x.tex', ''],
    [() => 'link/x.tex', ''],
    [away, ''],
    [(base: string) => join(base, 'shared/x.tex'), ''],
    // 论文在读，却没有这个文件
    [() => '../shared/none.tex', '\\input{../shared/none}'],
    [() => 'link/none.tex', '\\input{link/none}'],
    // 注释掉了
    [() => '../shared/x.tex', '% \\input{../shared/x}']
  ] as [(base: string) => string, string][]) {
    const { p, docs, doc, claim, main, there } = await beside(body)
    const bad = path(p.base)
    // 记录里还写着论文是读它的，那个版本自己的 TeX 也写着
    doc.inputs = ['main.tex', bad]
    const id = await claim({ 'main.tex': TEX.replace('It grows', `\\input{${bad}}\nIt grows`), [bad]: 'Overwritten.\n' })
    doc.versions[1].inputs = ['main.tex', bad]
    const typeset: string[] = []
    Object.assign(docs, { typeset: async (_: unknown, texts: Record<string, string>) => (typeset.push(texts['main.tex']), { pdf: null, inputs: ['main.tex'], errors: [] }) })
    const [was, files] = [main(), readdirSync(p.root).sort()]
    await assert.rejects(docs.writeBack(doc.id, id), { message: `Couldn’t read “${bad}”` })
    await assert.rejects(docs.saveAs(doc.id, id, 'main-v2.tex'), { message: `Couldn’t read “${bad}”` })
    assert.deepEqual([main(), readdirSync(p.root).sort(), there()], [was, files, { 'x.tex': 'Kept.\n' }])
    // 看论文读不读，照的是文件夹里的，不是那个版本的
    assert.ok(typeset.every((x) => x === was))
    assert.ok(!existsSync(join(p.root, p.base)))
    await docs.flush()
  }
  const { docs, doc, claim, there } = await beside('')
  const id = await claim({ 'main.tex': MINE })
  doc.main = '../shared/x.tex'
  await assert.rejects(docs.saveAs(doc.id, id, '../shared/y.tex'), { message: 'Couldn’t read “../shared/x.tex”' })
  assert.deepEqual(there(), { 'x.tex': 'Kept.\n' })
})

test('文件夹之外的文件，记录里换一种写法：编译时读到了，也不算论文在读', { timeout: 60000 }, async () => {
  for (const odd of ['../shared/X.tex', '../shared/../shared/x.tex']) {
    const { docs, doc, claim, there } = await beside('')
    const id = await claim({ 'main.tex': MINE, [odd]: 'Overwritten.\n' })
    doc.inputs = ['main.tex']
    const inner = docs as unknown as { entry(id: string): unknown; learn(e: unknown, r: unknown): Promise<void> }
    await inner.learn(inner.entry(doc.id), { pdf: Buffer.from(''), inputs: ['main.tex', '../shared/x.tex'], errors: [] })
    Object.assign(docs, { typeset: async () => ({ pdf: null, inputs: ['main.tex'], errors: [] }) })
    await assert.rejects(docs.writeBack(doc.id, id), { message: `Couldn’t read “${odd}”` })
    assert.deepEqual(there(), { 'x.tex': 'Kept.\n' })
    await docs.flush()
  }
})

test('编译时读到过的文件夹之外的文件：论文后来不读了，重启以后仍写得回去；记录里写着的不算', { timeout: 60000 }, async () => {
  for (const real of [true, false]) {
    const { p, docs, doc } = await beside('')
    const inner = (x: unknown) => x as { entry(id: string): { doc: Doc }; learn(e: unknown, r: unknown): Promise<void>; reach(e: unknown, files: string[]): Promise<void> }
    if (real) await inner(docs).learn(inner(docs).entry(doc.id), { pdf: Buffer.from(''), inputs: ['main.tex', '../shared/x.tex'], errors: [] })
    else doc.inputs = ['main.tex', '../shared/x.tex']
    await docs.flush()
    const again = p.mac('ann', 'Ann').docs
    Object.assign(again, { typeset: async () => ({ pdf: null, inputs: ['main.tex'], errors: [] }) })
    const { id } = await again.open(p.root, 'main.pdf')
    const reached = inner(again).reach(inner(again).entry(id), ['../shared/x.tex'])
    await (real ? reached : assert.rejects(reached, { message: 'Couldn’t read “../shared/x.tex”' }))
    await again.flush()
  }
})

test('论文真的在读的文件夹之外的文件：照样更新，另存时在它旁边添一份', async () => {
  for (const [name, body] of [['../shared/x.tex', '\\input{../shared/x}'], ['link/x.tex', '\\input{link/x}'], ['link/x.tex', '\\import{link/}{x}']]) {
    const { p, docs, doc, claim, main, there } = await beside(body, ['main.tex', name])
    const id = await claim({ [name]: 'Edited.\n' })
    Object.assign(docs, { typeset: async () => assert.fail('no need to typeset') })
    assert.deepEqual(await docs.saveAs(doc.id, id, 'main-v2.tex'), ['main-v2.tex', name.replace('x.tex', 'x-v2.tex')])
    assert.deepEqual(there(), { 'x.tex': 'Kept.\n', 'x-v2.tex': 'Edited.\n' })
    assert.equal(readFileSync(join(p.root, 'main-v2.tex'), 'utf8'), main().replace('x}', 'x-v2}'))
    await docs.writeBack(doc.id, id)
    assert.equal(there()['x.tex'], 'Edited.\n')
    await docs.flush()
  }
})

test('路径由命令拼成的文件夹之外的文件：照文件夹里的排一遍，见到论文真的在读才写，只排一遍；排的时候刚认出来的不用再排', { timeout: 60000 }, async () => {
  const { p, docs, doc, claim, there } = await beside('\\newcommand{\\at}{../shared}\\input{\\at/x}', ['main.tex', '../shared/x.tex'])
  let n = 0
  const count = (docs: Docs) => {
    const typeset = (docs as any).typeset.bind(docs)
    Object.assign(docs, { typeset: (...a: unknown[]) => (n++, typeset(...a)) })
  }
  count(docs)
  const id = await claim({ '../shared/x.tex': 'Edited.\n' })
  await docs.writeBack(doc.id, id)
  assert.deepEqual([there(), n], [{ 'x.tex': 'Edited.\n' }, 1])
  await docs.writeBack(doc.id, doc.versions[0].id)
  assert.equal(n, 1)
  await docs.flush()
  // 退出再打开，见过的不再算
  const again = p.mac('ann', 'Ann')
  const now = await again.open()
  count(again.docs)
  writeFileSync(join(p.base, 'shared/y.tex'), 'Kept.\n')
  const e = (again.docs as any).entry(now.id)
  now.versions[1].sources['../shared/y.tex'] = await e.store.put('Overwritten.\n')
  now.versions[1].inputs = ['main.tex', '../shared/x.tex', '../shared/y.tex']
  await assert.rejects(again.docs.writeBack(now.id, id), { message: 'Couldn’t read “../shared/y.tex”' })
  assert.deepEqual([there(), n], [{ 'x.tex': 'Kept.\n', 'y.tex': 'Kept.\n' }, 2])
  delete now.versions[1].sources['../shared/y.tex']
  // Codex 改成读另一个，编译时认出来，接着又改了它
  await (again.docs as any).learn(e, { pdf: Buffer.from(''), inputs: ['main.tex', '../shared/y.tex'] })
  now.versions[1].sources['../shared/y.tex'] = await e.store.put('Edited too.\n')
  await again.docs.writeBack(now.id, id)
  assert.deepEqual([there(), n], [{ 'x.tex': 'Edited.\n', 'y.tex': 'Edited too.\n' }, 2])
  await again.docs.flush()
})

test('记录坏了，写着完整路径或爬到外面去：打开、排版都不会卡住，也不写到、删到缓存外面', { timeout: 60000 }, async () => {
  const p = paper()
  const stray = join(p.base, 'x.tex')
  assert.equal(await severed(p.root, stray), true)
  // 外面用户自己的一个替身
  const link = join(p.base, 'other')
  symlinkSync(p.root, link)
  const far = `${'../'.repeat(20)}${relative('/', join(realpathSync(p.base), 'other/new/x.tex'))}`
  const r = await compile(`stray-${process.pid}`, p.root, 'main.tex', 'pdflatex', { ...(await collect(p.root, 'main.tex')), [stray]: 'x', [far]: 'x' })
  assert.ok(r.pdf)
  for (const main of [stray, far]) assert.match((await compile(`stray-${process.pid}`, p.root, main, 'pdflatex', { [main]: 'x' })).errors[0], /x\.tex/)
  assert.deepEqual([existsSync(stray), lstatSync(link).isSymbolicLink(), existsSync(join(p.root, 'new'))], [false, true, false])

  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  await one.docs.flush()
  const kept = join(CACHE, '../kept', uid())
  mkdirSync(kept, { recursive: true })
  const saved = p.saved()
  saved.id = relative(join(CACHE, 'proofs'), dirname(kept))
  saved.versions[0].sources[stray] = saved.versions[0].sources['main.tex']
  writeFileSync(p.file(), JSON.stringify(saved))
  const two = p.mac('ann', 'Ann')
  const now = await two.open()
  assert.ok(existsSync(kept))
  assert.match(now.id, /^\w+$/)
  assert.deepEqual([now.versions[0].id, two.notices], [doc.versions[0].id, [`Couldn’t read “${stray}”`]])
  await two.docs.flush()
})
