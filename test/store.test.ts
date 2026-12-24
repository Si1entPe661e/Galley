import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Codex } from '../src/main/codex'
import { Docs } from '../src/main/docs'
import { rootFor } from '../src/main/files'
import { Away, type Places, Store, sha256 } from '../src/main/store'
import type { Doc, Settings, Version } from '../src/shared/types'

const top = mkdtempSync(join(tmpdir(), 'galley-store-'))
after(() => rmSync(top, { recursive: true, force: true }))

let n = 0
/** 一篇论文，和可以改的设置。 */
function paper() {
  const base = join(top, String(n++))
  const root = join(base, 'paper')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'main.pdf'), '%PDF-1.5 placeholder')
  const settings: Settings = { model: null, effort: 'low', recents: [root], lastPdf: {} }
  const userData = join(base, 'data')
  const docs = () => new Docs({ state: { models: [] }, on() {} } as unknown as Codex, userData, () => settings)
  return { base, root, settings, userData, docs, at: (p: string) => join(base, p) }
}

/** 接在 parent 后面的一个版本。 */
async function grow(docs: Docs, doc: Doc, id: string, parentId: string, more: Partial<Version> = {}) {
  const store: Store = (docs as any).entry(doc.id).store
  const from = doc.versions.find((v) => v.id === parentId)!
  doc.versions.push({ ...structuredClone(from), id, parentId, name: `Version ${doc.versions.length + 1}`, createdAt: Date.now() + doc.versions.length, annotations: [], request: [], changes: [], pdf: await store.put(`pdf of ${id}`), ...more })
}

const files = (dir: string) => readdirSync(join(dir, 'objects')).length

test('删除的版本移到最近删除，连同后面的一起恢复；清空后只删没有别处用到的内容', async () => {
  const p = paper()
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  const first = doc.versions[0].id
  await grow(docs, doc, 'a', first)
  await grow(docs, doc, 'b', 'a')
  await grow(docs, doc, 'c', first)
  await grow(docs, doc, 'm', 'c', { merged: ['b'], status: 'writing' })
  const store: Store = (docs as any).entry(doc.id).store
  const ids = () => doc.versions.map((v) => v.id)

  docs.select(doc.id, 'b')
  docs.remove(doc.id, 'b')
  assert.deepEqual(ids(), [first, 'a', 'c', 'm'])
  assert.equal(doc.current, 'a')
  assert.deepEqual(doc.versions.at(-1)!.merged, [])
  docs.remove(doc.id, 'a')
  docs.remove(doc.id, 'm')
  assert.deepEqual(doc.trash!.map((t) => t.versions.map((v) => v.id)), [['m'], ['a'], ['b']])
  assert.equal(doc.trash![0].versions[0].status, 'failed', '没写完的不会再继续')

  // 重新打开后还在
  await store.flush()
  assert.equal((await store.load('main.pdf'))!.trash!.length, 3)

  // 上级也删掉了：一起回来
  docs.restore(doc.id, 'b')
  assert.deepEqual(ids(), [first, 'a', 'b', 'c'])
  assert.equal(doc.current, 'b')
  docs.restore(doc.id, 'm')
  assert.deepEqual(doc.versions.at(-1)!.merged, ['b'], '合并自哪里也恢复')
  assert.equal(doc.trash!.length, 0)

  // 新版本不与最近删除里的重名
  docs.remove(doc.id, 'm')
  assert.equal((docs as any).nextName(doc), 'Version 6')

  const has = (id: string) => existsSync(store.objectPath([...doc.versions, ...(doc.trash ?? []).flatMap((t) => t.versions)].find((v) => v.id === id)!.pdf!))
  docs.remove(doc.id, 'a')
  assert.ok(has('a') && has('b') && has('m'))
  const gone = doc.trash!.flatMap((t) => t.versions.map((v) => v.pdf!))
  await docs.emptyTrash(doc.id)
  assert.equal(doc.trash, undefined)
  assert.ok(gone.length === 3 && gone.every((sha) => !existsSync(store.objectPath(sha))))
  assert.ok(has(first) && has('c'), '还在用的不动')
  docs.restore(doc.id, 'a')
  assert.deepEqual(ids(), [first, 'c'])
})

test('最近删除满 30 天自动清掉，没满的留着；别的版本还在用的内容不删', async (t) => {
  const p = paper()
  const real = Date.now
  let ago = 0
  t.mock.method(Date, 'now', () => real() - ago * 86400000)
  ago = 31
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  const store: Store = (docs as any).entry(doc.id).store
  const first = doc.versions[0]
  await grow(docs, doc, 'old', first.id)
  await grow(docs, doc, 'shared', first.id, { pdf: first.pdf })
  await grow(docs, doc, 'new', first.id)
  const [, old, , fresh] = doc.versions.map((v) => store.objectPath(v.pdf!))
  docs.remove(doc.id, 'old')
  docs.remove(doc.id, 'shared')
  ago = 29.9
  docs.remove(doc.id, 'new')
  await docs.expireAll()
  assert.equal(doc.trash!.length, 3)
  await store.flush()

  // 重新启动后打开论文
  ago = 0
  const later = p.docs()
  const again = await later.open(p.root, 'main.pdf')
  assert.deepEqual(again.trash!.map((x) => x.versions[0].id), ['new'])
  assert.deepEqual([old, fresh, store.objectPath(first.pdf!)].map(existsSync), [false, true, true])

  // 一直开着的也会清
  ago = -1
  await later.expireAll()
  assert.equal(again.trash, undefined)
  assert.ok(!existsSync(fresh))
  assert.equal((await store.load('main.pdf'))!.trash, undefined)
})

test('默认存在项目的 .galley；换位置时搬过去，再换回来，内容不少', async () => {
  const p = paper()
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  await grow(docs, doc, 'a', doc.versions[0].id)
  docs.rename(doc.id, 'a', 'kept')
  const here = join(p.root, '.galley')
  assert.equal(docs.home(doc.id), here)
  const count = files(here)

  const store = p.at('elsewhere')
  mkdirSync(store)
  const move = async (to?: string) => {
    const homes: Record<string, string> = { ...p.settings.homes }
    const work = docs.relocate({ ...docs.places, store: to }, (root, dir) => (homes[root] = dir))
    // 搬的同时还在保存
    docs.rename(doc.id, 'a', to ? 'moving' : 'back')
    await work
    Object.assign(p.settings, { store: to, homes })
    await (docs as any).entry(doc.id).store.flush()
  }
  await move(store)
  const there = docs.home(doc.id)
  assert.ok(there.startsWith(join(store, 'paper-')))
  assert.ok(!existsSync(here))
  assert.equal(files(there), count)
  assert.equal(await rootFor(join(p.root, 'main.pdf'), [], docs.places), p.root)

  const again = await p.docs().open(p.root, 'main.pdf')
  assert.deepEqual(again.versions.map((v) => v.name).at(-1), 'moving')

  await move()
  assert.equal(docs.home(doc.id), here)
  assert.equal(files(here), count)
  assert.deepEqual(readdirSync(store), [])
  assert.equal((await p.docs().open(p.root, 'main.pdf')).versions.at(-1)!.name, 'back')
})

test('没打开的项目下次打开时再搬；存放的地方不在时不另起一份', async () => {
  const p = paper()
  await p.docs().open(p.root, 'main.pdf')
  const store = p.at('disk')
  mkdirSync(store)
  p.settings.store = store
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  const home = docs.home(doc.id)
  assert.ok(home.startsWith(store) && !existsSync(join(p.root, '.galley')))
  p.settings.homes = { [p.root]: home }

  renameSync(store, p.at('unplugged'))
  await assert.rejects(p.docs().open(p.root, 'main.pdf'), Away)
  p.settings.store = undefined
  await assert.rejects(p.docs().open(p.root, 'main.pdf'), Away, '改回默认后，留在那里的也要先找到')
  assert.ok(!existsSync(join(p.root, '.galley')))
  renameSync(p.at('unplugged'), store)
  assert.equal((await p.docs().open(p.root, 'main.pdf')).id, doc.id)
  assert.deepEqual(readdirSync(store), [])
})

test('搬到一半失败：仍用原来的，过去的半份不会当真；旁边别人的文件不动', async () => {
  const p = paper()
  const places = (store?: string): Places => ({ userData: p.userData, store })
  const from = await Store.open(p.root, places())
  const sha = await from.put('text')
  await from.save({ id: 'one', pdfPath: 'main.pdf' } as Doc)
  writeFileSync(join(from.dir, 'mine.txt'), 'mine')

  // 目标里已有一个文件夹，内容写不进去
  const store = p.at('full')
  const to = join(store, `paper-${sha256(p.root).slice(0, 8)}`)
  mkdirSync(join(to, 'objects'), { recursive: true })
  writeFileSync(join(to, 'other.json'), '{}')
  chmodSync(join(to, 'objects'), 0o500)
  await assert.rejects(Store.open(p.root, places(store)))
  assert.deepEqual(readdirSync(to).sort(), ['objects', 'other.json'])
  assert.equal(await from.text(sha), 'text')

  chmodSync(join(to, 'objects'), 0o700)
  const now = await Store.open(p.root, places(store))
  assert.equal(now.dir, to)
  assert.equal(await now.text(sha), 'text')
  assert.equal((await now.load('main.pdf'))!.id, 'one')
  assert.deepEqual(readdirSync(from.dir).filter((f) => f !== '.gitignore'), ['mine.txt'])
  assert.equal(readFileSync(join(from.dir, 'mine.txt'), 'utf8'), 'mine')
})
