import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Codex } from '../src/main/codex'
import { Docs } from '../src/main/docs'
import { rootFor } from '../src/main/files'
import { Away, type Places, Store, housed, sha256 } from '../src/main/store'
import { into } from '../src/main/trash'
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
  assert.equal(doc.trash, undefined)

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
  // 到了废纸篓里：每个版本一个文件夹
  const bin = join(p.userData, 'trash', 'main Deleted Versions')
  assert.deepEqual(readdirSync(bin).sort(), ['Version 2', 'Version 3', 'Version 5'])
  assert.equal(readFileSync(join(bin, 'Version 3', 'main.pdf'), 'utf8'), 'pdf of b')
  docs.restore(doc.id, 'a')
  assert.deepEqual(ids(), [first, 'c'])
})

test('移到废纸篓的版本：有 PDF、源文件和批注；移不过去就原样留着', async () => {
  const p = paper()
  let full = true
  const seen: string[] = []
  const put = into(join(p.base, 'bin'))
  const docs = new Docs({ state: { models: [] }, on() {} } as unknown as Codex, p.userData, () => p.settings, async (path) => {
    if (full) throw new Error('The Trash is full')
    seen.push(path)
    await put(path)
  })
  const doc = await docs.open(p.root, 'main.pdf')
  const store: Store = (docs as any).entry(doc.id).store
  const note = { id: 'n', kind: 'text', quote: 'a lot of', comment: 'Shorter', rects: [], pdf: null, pageSize: [1, 1], draws: 1, createdAt: 0, submitted: true } as Version['request'][number]
  await grow(docs, doc, 'a', doc.versions[0].id, { name: 'For the 3/4 deadline', sources: { 'main.tex': await store.put('tex'), 'sections/intro.tex': await store.put('intro'), 'gone.tex': sha256('nowhere') }, request: [note], overall: 'British spelling' })
  docs.remove(doc.id, 'a')
  await assert.rejects(docs.emptyTrash(doc.id), /The Trash is full/)
  assert.equal(doc.trash!.length, 1)
  assert.ok(existsSync(store.objectPath(sha256('pdf of a'))))

  full = false
  await docs.emptyTrash(doc.id)
  assert.equal(doc.trash, undefined)
  assert.equal(seen.length, 1, '只移一次')
  const at = join(p.base, 'bin', 'main For the 3-4 deadline')
  const text = (f: string) => readFileSync(join(at, f), 'utf8')
  assert.deepEqual(readdirSync(at).sort(), ['Comments.txt', 'main.pdf', 'main.tex', 'sections'])
  assert.deepEqual([text('main.pdf'), text('main.tex'), text('sections/intro.tex')], ['pdf of a', 'tex', 'intro'])
  assert.equal(text('Comments.txt'), '“a lot of”\nShorter\n\nBritish spelling\n')
})

test('最近删除满 30 天自动移到废纸篓，没满的留着；别的版本还在用的内容不删', async (t) => {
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
  Object.assign(p.settings, housed({}, p.root, here))
  const move = async (to?: string) => {
    p.settings.store = to
    const work = docs.relocate(docs.places, (...moved) => Object.assign(p.settings, housed(p.settings, ...moved)))
    // 搬的同时还在保存
    docs.rename(doc.id, 'a', to ? 'moving' : 'back')
    await work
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
  Object.assign(p.settings, { store }, housed({}, p.root, join(p.root, '.galley')))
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

test('同一篇论文两边都有记录：同一份历史用后来改过的，另一份进备份，原来的地方不再留着', async () => {
  const p = paper()
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  const here = join(p.root, '.galley')
  await docs.flush()
  // 移动硬盘有几天只能读，改动存进了应用数据
  chmodSync(here, 0o500)
  const away = p.docs()
  const days = await away.open(p.root, 'main.pdf')
  const there = away.home(days.id)
  assert.ok(there.startsWith(p.userData))
  assert.ok(existsSync(join(here, 'objects')), '不能写的地方不动')
  away.rename(days.id, days.versions[0].id, 'day 4')
  await grow(away, days, 'new', days.versions[0].id)
  away.select(days.id, 'new')
  await away.flush()
  chmodSync(here, 0o755)

  const notices: string[] = []
  const back = p.docs()
  back.on('notice', (text) => notices.push(text))
  const now = await back.open(p.root, 'main.pdf')
  assert.equal(back.home(now.id), here)
  assert.deepEqual(now.versions.map((v) => v.name), ['day 4', 'Version 2'])
  assert.equal(await (back as any).entry(now.id).store.get(now.versions[1].pdf).then(String), 'pdf of new')
  assert.ok(!existsSync(there))
  const [stem] = readdirSync(join(here, 'backup'))
  const kept = readdirSync(join(here, 'backup', stem)).map((f) => JSON.parse(readFileSync(join(here, 'backup', stem, f), 'utf8')) as Doc)
  assert.ok(kept.some((d) => d.versions.length === 1 && d.versions[0].name === doc.versions[0].name))
  assert.deepEqual(notices, [])
})

test('各自开始的两份历史：原稿相同的接成一份；不同的留内容多的，另一份进备份，并说一声', async () => {
  for (const same of [true, false]) {
    const p = paper()
    const store = p.at('disk')
    mkdirSync(store)
    Object.assign(p.settings, { store })
    const docs = p.docs()
    const doc = await docs.open(p.root, 'main.pdf')
    for (const id of ['a', 'b', 'c']) await grow(docs, doc, id, doc.versions[0].id)
    docs.rename(doc.id, 'a', 'months of work')
    await docs.flush()
    // 硬盘不在时选了“不带版本打开”，在项目里又开始了一份
    renameSync(store, p.at('unplugged'))
    Object.assign(p.settings, { store: undefined, homes: {} })
    if (!same) writeFileSync(join(p.root, 'main.pdf'), '%PDF-1.5 another')
    const other = p.docs()
    const short = await other.open(p.root, 'main.pdf')
    other.rename(short.id, short.versions[0].id, 'one day')
    await other.flush()
    renameSync(p.at('unplugged'), store)
    Object.assign(p.settings, { store }, housed({}, p.root, other.home(short.id)))

    const notices: string[] = []
    const back = p.docs()
    back.on('notice', (text) => notices.push(text))
    const now = await back.open(p.root, 'main.pdf')
    const names = now.versions.map((v) => v.name)
    assert.ok(names.includes('months of work'))
    assert.equal(names.includes('one day'), same)
    assert.deepEqual(notices, same ? [] : ['Kept another copy of the versions as a backup'])
    const dir = join(back.home(now.id), 'backup')
    const kept = readdirSync(dir).flatMap((stem) => readdirSync(join(dir, stem)).map((f) => readFileSync(join(dir, stem, f), 'utf8')))
    assert.ok(kept.some((text) => text.includes(same ? 'months of work' : 'one day')))
    assert.ok(!existsSync(join(p.root, '.galley')))
  }
})

test('一处接着另一处改的，用后来的；各自改过的，合到一起', async () => {
  for (const [apart, named] of [[false, false], [true, false], [true, true]]) {
    const p = paper()
    const docs = p.docs()
    const doc = await docs.open(p.root, 'main.pdf')
    const here = join(p.root, '.galley')
    await docs.flush()
    chmodSync(here, 0o500)
    const away = p.docs()
    const days = await away.open(p.root, 'main.pdf')
    const there = away.home(days.id)
    assert.notEqual(there, here)
    await grow(away, days, 'away', days.versions[0].id)
    away.select(days.id, 'away')
    away.rename(days.id, days.versions[0].id, 'renamed away')
    await away.flush()
    chmodSync(here, 0o755)
    // 这几天里，别人在原来的地方也写了
    await grow(docs, doc, 'here', doc.versions[0].id)
    if (apart) {
      docs.select(doc.id, 'here')
      if (named) docs.rename(doc.id, doc.versions[0].id, 'renamed here')
      await docs.flush()
    }
    // 时钟不准也不影响
    const file = join(here, readdirSync(here).find((f) => f.endsWith('.json'))!)
    utimesSync(file, new Date(), new Date(Date.now() + 86400000))
    const back = p.docs()
    const notices: string[] = []
    back.on('notice', (text) => notices.push(text))
    const now = await back.open(p.root, 'main.pdf')
    assert.deepEqual(now.versions.map((v) => v.id).slice(1).sort(), apart ? ['away', 'here'] : ['away'])
    for (const v of now.versions) assert.ok(existsSync(join(here, 'objects', v.pdf!)))
    assert.ok(!existsSync(there))
    // 没有共同的起点可比时，都起过名字的留一个，并说一声
    assert.deepEqual([now.versions[0].name, notices.length], named ? ['renamed here', 1] : ['renamed away', 0])
  }
})

test('选了别的地方存版本时：项目自己带来的、别人也在用的，留在项目里', async () => {
  const p = paper()
  const here = join(p.root, '.galley')
  await p.docs().open(p.root, 'main.pdf')
  const store = p.at('mine')
  mkdirSync(store)
  Object.assign(p.settings, { store, me: 'bob', name: 'Bob' })
  // 这台 Mac 没有打开过它
  for (const _ of [1, 2]) {
    const docs = p.docs()
    const doc = await docs.open(p.root, 'main.pdf')
    assert.equal(docs.home(doc.id), here)
    Object.assign(p.settings, housed(p.settings, p.root, here))
    assert.equal(p.settings.homes?.[p.root], undefined)
  }
  // 打开过，但别人也写过
  p.settings.homes = { [p.root]: here }
  const file = join(here, readdirSync(here).find((f) => f.endsWith('.json'))!)
  const saved = readFileSync(file, 'utf8')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(saved), people: { ann: { name: 'Ann' }, bob: { name: 'Bob' } } }))
  const docs = p.docs()
  assert.equal(docs.home((await docs.open(p.root, 'main.pdf')).id), here)
  // 只有自己写过的，照样搬
  writeFileSync(file, JSON.stringify({ ...JSON.parse(saved), people: { bob: { name: 'Bob' } } }))
  const later = p.docs()
  assert.ok(later.home((await later.open(p.root, 'main.pdf')).id).startsWith(store))
  assert.ok(!existsSync(here))
})

test('PDF 或项目文件夹在访达里改了名，版本还在', async () => {
  const p = paper()
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  docs.rename(doc.id, doc.versions[0].id, 'kept')
  await docs.flush()
  docs.rename(doc.id, doc.versions[0].id, 'kept too')
  await docs.flush()
  await grow(docs, doc, 'a', doc.versions[0].id)
  docs.select(doc.id, 'a')
  await docs.flush()
  // 旁边另有一份一样的，那是另一篇
  writeFileSync(join(p.root, 'copy.pdf'), readFileSync(join(p.root, 'main.pdf')))
  assert.notEqual((await p.docs().open(p.root, 'copy.pdf')).versions[0].name, 'kept too')
  rmSync(join(p.root, 'copy.pdf'))

  renameSync(join(p.root, 'main.pdf'), join(p.root, 'final.pdf'))
  const later = p.docs()
  const now = await later.open(p.root, 'final.pdf')
  assert.deepEqual([now.versions[0].name, now.pdfPath], ['kept too', 'final.pdf'])
  await later.flush()
  const names = () => readdirSync(join(p.root, '.galley')).filter((f) => f.startsWith('main') || f.startsWith('final'))
  assert.equal(names().length, 1)
  assert.equal(readdirSync(join(p.root, '.galley/backup')).length, 1)

  // 版本存在别处时，项目文件夹改名
  const store = p.at('disk')
  mkdirSync(store)
  Object.assign(p.settings, { store }, housed({}, p.root, join(p.root, '.galley')))
  await p.docs().open(p.root, 'final.pdf')
  renameSync(p.root, p.at('renamed'))
  Object.assign(p.settings, { homes: {} })
  assert.equal((await p.docs().open(p.at('renamed'), 'final.pdf')).versions[0].name, 'kept too')
})

test('版本存在别处时，项目改了名又改回来，或者复制了一份：各处的都还在，接着做的跟着走', async () => {
  for (const chosen of [true, false]) {
    const p = paper()
    if (chosen) mkdirSync((p.settings.store = p.at('disk')))
    // 项目不能写时，版本存在应用数据里
    else chmodSync(p.root, 0o500)
    const names = async (root: string, more?: string) => {
      const docs = p.docs()
      const doc = await docs.open(root, 'main.pdf')
      if (more) await grow(docs, doc, more, doc.versions[0].id)
      if (more) docs.select(doc.id, more)
      assert.deepEqual(await docs.flush(), [])
      await docs.object(doc.id, doc.versions[0].pdf!)
      Object.assign(p.settings, housed(p.settings, root, docs.home(doc.id), docs.behind(doc.id)))
      return doc.versions.slice(1).map((v) => v.id)
    }
    const move = (from: string, to: string) => (chmodSync(from, 0o700), renameSync(from, to), chosen || chmodSync(to, 0o500))
    const [v1, v2] = [p.root, p.at('paper v2')]
    await names(v1, 'a')
    // 改了名，只是看一眼，又改回来
    move(v1, v2)
    assert.deepEqual(await names(v2), ['a'])
    move(v2, v1)
    assert.deepEqual(await names(v1), ['a'])
    // 改名以后接着做，再改回来
    move(v1, v2)
    assert.deepEqual(await names(v2, 'b'), ['a', 'b'])
    move(v2, v1)
    assert.deepEqual(await names(v1, 'c'), ['a', 'b', 'c'])
    // 改了名，原来的名字又给了复制出来的一份：两份各用各的
    move(v1, v2)
    mkdirSync(v1)
    writeFileSync(join(v1, 'main.pdf'), readFileSync(join(v2, 'main.pdf')))
    if (!chosen) chmodSync(v1, 0o500)
    assert.deepEqual(await names(v2, 'd'), ['a', 'b', 'd'])
    assert.deepEqual(await names(v1), ['a', 'b', 'c'])
    for (const dir of [v1, v2]) chmodSync(dir, 0o700)
  }
})

test('几篇论文一起打开，版本正好要搬：一处搬完再搬下一处，一样不少；这时换地方，正在打开的也跟着', async (t) => {
  const p = paper()
  const names = ['a', 'b', 'c']
  for (const n of names) writeFileSync(join(p.root, `${n}.pdf`), `%PDF-1.5 ${n} %%EOF`)
  const one = p.docs()
  for (const n of names) {
    const doc = await one.open(p.root, `${n}.pdf`)
    one.rename(doc.id, doc.versions[0].id, `first ${n}`)
  }
  await one.flush()

  let going = 0
  let begun = () => {}
  const started = new Promise<void>((r) => (begun = r))
  const { place } = Store as any
  t.mock.method(Store as any, 'place', async (...args: unknown[]) => {
    assert.equal(going++, 0)
    begun()
    try {
      await new Promise((r) => setTimeout(r, 20))
      return await place.apply(Store, args)
    } finally {
      going--
    }
  })
  p.settings.homes = { [p.root]: join(p.root, '.galley') }
  p.settings.store = p.at('disk')
  // 那边已经有这个项目的文件夹，要一份一份搬
  const to = join(p.at('disk'), `paper-${sha256(p.root).slice(0, 8)}`)
  mkdirSync(join(to, 'objects'), { recursive: true })
  writeFileSync(join(to, 'other.json'), JSON.stringify({ versions: [{ id: 'v' }] }))
  const two = p.docs()
  const open = names.map((n) => two.open(p.root, `${n}.pdf`))
  await started
  p.settings.store = p.at('next')
  mkdirSync(p.at('next'))
  await two.relocate(two.places, () => {})
  for (const [i, doc] of (await Promise.all(open)).entries()) {
    assert.equal(doc.versions[0].name, `first ${names[i]}`)
    assert.equal(two.home(doc.id), join(p.at('next'), `paper-${sha256(p.root).slice(0, 8)}`))
  }
  assert.deepEqual(await two.flush(), [])
  assert.deepEqual([existsSync(join(p.root, '.galley')), existsSync(to)], [false, false])
})

test('存版本的文件夹改了名，重新选中它就能打开', async () => {
  const p = paper()
  const store = p.at('old name')
  mkdirSync(store)
  Object.assign(p.settings, { store })
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  Object.assign(p.settings, housed(p.settings, p.root, docs.home(doc.id)))
  renameSync(store, p.at('new name'))
  await assert.rejects(p.docs().open(p.root, 'main.pdf'), Away)
  p.settings.store = p.at('new name')
  assert.equal((await p.docs().open(p.root, 'main.pdf')).id, doc.id)
})

test('搬到一半失败：仍用原来的，过去的半份不会当真；旁边别人的文件不动', async () => {
  const p = paper()
  const places = (store?: string): Places => ({ userData: p.userData, store, homes: { [p.root]: join(p.root, '.galley') } })
  const from = await Store.open(p.root, places())
  const sha = await from.put('text')
  await from.save({ id: 'one', pdfPath: 'main.pdf', versions: [{ id: 'v' }] } as any)
  writeFileSync(join(from.dir, 'mine.txt'), 'mine')

  // 目标里已有一个文件夹，内容写不进去
  const store = p.at('full')
  const to = join(store, `paper-${sha256(p.root).slice(0, 8)}`)
  mkdirSync(join(to, 'objects'), { recursive: true })
  writeFileSync(join(to, 'other.json'), '{}')
  chmodSync(join(to, 'objects'), 0o500)
  await assert.rejects(Store.relocate([from], p.root, places(store)))
  const half = await Store.open(p.root, places(store))
  await assert.rejects(half.complete('main.pdf'), /Couldn’t move the versions to “full”/)
  await half.complete('another.pdf')
  assert.deepEqual(readdirSync(to).filter((f) => f !== '.gitignore').sort(), ['objects', 'other.json'])
  assert.equal(await from.text(sha), 'text')

  chmodSync(join(to, 'objects'), 0o700)
  const now = await Store.open(p.root, places(store))
  assert.equal(now.dir, to)
  assert.equal(await now.text(sha), 'text')
  assert.equal((await now.load('main.pdf'))!.id, 'one')
  assert.deepEqual(readdirSync(from.dir).filter((f) => f !== '.gitignore'), ['mine.txt'])
  assert.equal(readFileSync(join(from.dir, 'mine.txt'), 'utf8'), 'mine')
})

test('搬了一处，另一处搬不过来：正在用的照样能用，搬不过来的留在原处，下次再搬', async () => {
  const p = paper()
  writeFileSync(join(p.root, 'other.pdf'), '%PDF-1.5 other')
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  docs.rename(doc.id, doc.versions[0].id, 'kept')
  await docs.flush()
  const here = join(p.root, '.galley')
  // 文件夹只能读的那几天，另一篇的版本存进了应用数据
  chmodSync(here, 0o500)
  const away = p.docs()
  const other = await away.open(p.root, 'other.pdf')
  await away.flush()
  const there = away.home(other.id)
  chmodSync(here, 0o755)
  const file = join(there, readdirSync(there).find((f) => f.startsWith('other'))!)
  chmodSync(file, 0)
  const store = p.at('disk')
  mkdirSync(store)
  Object.assign(p.settings, { store }, housed({}, p.root, here))
  await docs.relocate(docs.places, (...moved) => Object.assign(p.settings, housed(p.settings, ...moved)))
  assert.ok(docs.home(doc.id).startsWith(store))
  assert.ok(!existsSync(here))
  await docs.object(doc.id, doc.versions[0].pdf!)

  const later = p.docs()
  assert.equal((await later.open(p.root, 'main.pdf')).versions[0].name, 'kept')
  await assert.rejects(later.open(p.root, 'other.pdf'), /Couldn’t move the versions/)
  chmodSync(file, 0o600)
  assert.equal((await p.docs().open(p.root, 'other.pdf')).id, other.id)
  assert.ok(!existsSync(there))
})

test('文件夹又能写了：版本搬回来，开着的论文跟着，接着存得下', async () => {
  const p = paper()
  writeFileSync(join(p.root, 'other.pdf'), '%PDF-1.5 other')
  chmodSync(p.root, 0o500)
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  await docs.flush()
  assert.ok(docs.home(doc.id).startsWith(p.userData))
  chmodSync(p.root, 0o755)
  await docs.open(p.root, 'other.pdf')
  assert.equal(docs.home(doc.id), join(p.root, '.galley'))
  docs.rename(doc.id, doc.versions[0].id, 'kept')
  assert.deepEqual(await docs.flush(), [])
  assert.equal((await p.docs().open(p.root, 'main.pdf')).versions[0].name, 'kept')
})

test('版本存在项目外面时，硬盘或上级文件夹改了名：在新的地方接着用，原来的那份留着', async () => {
  for (const chosen of [true, false]) {
    const p = paper()
    const [disk, renamed] = [p.at('disk/work'), p.at('disk 2/work')]
    const root = join(disk, 'paper')
    mkdirSync(disk, { recursive: true })
    renameSync(p.root, root)
    const store = p.at('versions')
    mkdirSync(store)
    if (chosen) p.settings.store = store
    // 只能读的文件夹，版本存进应用数据
    else chmodSync(root, 0o500)
    const docs = p.docs()
    const doc = await docs.open(root, 'main.pdf')
    docs.rename(doc.id, doc.versions[0].id, 'kept')
    await docs.flush()
    const home = docs.home(doc.id)
    Object.assign(p.settings, housed(p.settings, root, home))
    assert.ok(home.startsWith(chosen ? store : p.userData))
    const old = readdirSync(home).sort()
    renameSync(p.at('disk'), p.at('disk 2'))
    for (const _ of [1, 2]) {
      const later = p.docs()
      const now = await later.open(join(renamed, 'paper'), 'main.pdf')
      assert.equal(now.versions[0].name, 'kept')
      assert.notEqual(later.home(now.id), home)
      later.rename(now.id, now.versions[0].id, 'kept')
      await later.flush()
    }
    assert.deepEqual(readdirSync(home).sort(), old)
    // 只是没有接上的那块硬盘回来了
    renameSync(p.at('disk 2'), p.at('disk'))
    assert.equal(p.docs() && (await p.docs().open(root, 'main.pdf')).id, doc.id)
    chmodSync(root, 0o755)
  }
})

test('0.5.9 及以前的 .zhupi：文件夹只能读时也接得上；补不过来的不当作没有', async () => {
  const p = paper()
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  docs.rename(doc.id, doc.versions[0].id, 'kept')
  await docs.flush()
  const old = join(p.root, '.zhupi')
  renameSync(join(p.root, '.galley'), old)
  chmodSync(old, 0o500)
  chmodSync(p.root, 0o500)
  const away = p.docs()
  const now = await away.open(p.root, 'main.pdf')
  assert.equal(now.versions[0].name, 'kept')
  assert.ok(away.home(now.id).startsWith(p.userData))
  await away.flush()
  chmodSync(p.root, 0o755)
  chmodSync(old, 0o755)

  const q = paper()
  const first = q.docs()
  const mine = await first.open(q.root, 'main.pdf')
  first.rename(mine.id, mine.versions[0].id, 'kept')
  await first.flush()
  const was = join(q.root, '.zhupi')
  rmSync(join(q.root, '.galley/backup'), { recursive: true })
  renameSync(join(q.root, '.galley'), was)
  mkdirSync(join(q.root, '.galley/objects'), { recursive: true })
  const file = join(was, readdirSync(was).find((f) => f.endsWith('.json'))!)
  chmodSync(file, 0)
  await assert.rejects(q.docs().open(q.root, 'main.pdf'), /Couldn’t read the versions/)
  chmodSync(file, 0o600)
  assert.equal((await q.docs().open(q.root, 'main.pdf')).versions[0].name, 'kept')
})

test('同事放在项目里的 .galley：他还在用旧版、记录里没有名字时，也不搬走；选定的硬盘没接上，照样打得开', async () => {
  const p = paper()
  const own = join(p.root, '.galley')
  // 这台 Mac 的版本早就存在选定的文件夹里
  const store = p.at('disk')
  mkdirSync(store)
  p.settings.store = store
  const mine = p.docs()
  const doc = await mine.open(p.root, 'main.pdf')
  mine.rename(doc.id, doc.versions[0].id, 'mine')
  await mine.flush()
  Object.assign(p.settings, housed(p.settings, p.root, mine.home(doc.id)))
  // 后来共享文件夹里来了同事的
  const theirs = new Docs({ state: { models: [] }, on() {} } as unknown as Codex, p.at('bob'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const his = await theirs.open(p.root, 'main.pdf')
  theirs.rename(his.id, his.versions[0].id, 'his')
  await theirs.flush()
  const count = files(own)
  const docs = p.docs()
  assert.equal((await docs.open(p.root, 'main.pdf')).versions[0].name, 'mine')
  assert.equal(files(own), count)

  // 另一个项目只有同事的
  const q = paper()
  const there = join(q.root, '.galley')
  await q.docs().open(q.root, 'main.pdf')
  Object.assign(q.settings, { store: q.at('unplugged') })
  const away = q.docs()
  assert.equal(away.home((await away.open(q.root, 'main.pdf')).id), there)
  // 自己的在那块硬盘上时，要等它接上
  q.settings.homes = { [q.root]: q.at('unplugged/paper') }
  await assert.rejects(q.docs().open(q.root, 'main.pdf'), Away)
})

test('自己的版本存在别处，项目里还有同事的 .galley：项目改名以后，找回来的是自己的', async () => {
  const p = paper()
  const store = p.at('disk')
  mkdirSync(store)
  p.settings.store = store
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  docs.rename(doc.id, doc.versions[0].id, 'mine')
  await docs.flush()
  Object.assign(p.settings, housed(p.settings, p.root, docs.home(doc.id)))
  await new Docs({ state: { models: [] }, on() {} } as unknown as Codex, p.at('bob'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} })).open(p.root, 'main.pdf')
  const root = p.at('paper 2026')
  renameSync(p.root, root)
  const later = p.docs()
  const now = await later.open(root, 'main.pdf')
  assert.equal(now.versions[0].name, 'mine')
  assert.ok(later.home(now.id).startsWith(store) && existsSync(join(root, '.galley/objects')))
})

test('搬到一半，又打开了同一个项目的另一篇：还记得没搬过来的在哪里；选了项目文件夹自己来存也记得', async () => {
  const p = paper()
  writeFileSync(join(p.root, 'letter.pdf'), '%PDF-1.5 letter')
  const note = (docs: Docs, doc: Doc) => Object.assign(p.settings, housed(p.settings, p.root, docs.home(doc.id), docs.behind(doc.id)))
  const first = p.docs()
  const doc = await first.open(p.root, 'main.pdf')
  first.rename(doc.id, doc.versions[0].id, 'kept')
  await first.flush()
  note(first, doc)
  const here = join(p.root, '.galley')
  // 有一份内容暂时读不出来，搬不过去
  const stuck = join(here, 'objects', doc.versions[0].pdf!)
  chmodSync(stuck, 0)
  for (const place of ['one', 'two']) {
    p.settings.store = p.at(place)
    // 那边已经有这个项目的文件夹，要一份一份搬
    const to = join(p.at(place), `paper-${sha256(p.root).slice(0, 8)}`)
    mkdirSync(join(to, 'objects'), { recursive: true })
    writeFileSync(join(to, 'other.json'), JSON.stringify({ versions: [{ id: 'v' }] }))
    for (const _ of [1, 2]) {
      const docs = p.docs()
      await assert.rejects(docs.open(p.root, 'main.pdf'), /Couldn’t move the versions/)
      const letter = await docs.open(p.root, 'letter.pdf')
      note(docs, letter)
      assert.deepEqual([docs.home(letter.id).startsWith(p.at(place)), p.settings.left], [true, { [p.root]: [here] }])
    }
  }
  chmodSync(stuck, 0o600)
  const docs = p.docs()
  const now = await docs.open(p.root, 'main.pdf')
  assert.equal(now.versions[0].name, 'kept')
  note(docs, now)
  assert.deepEqual([p.settings.left, existsSync(here)], [{}, false])

  p.settings.store = p.root
  const inside = p.docs()
  note(inside, await inside.open(p.root, 'main.pdf'))
  assert.equal(p.settings.homes![p.root], join(p.root, `paper-${sha256(p.root).slice(0, 8)}`))
  p.settings.store = undefined
  assert.equal((await p.docs().open(p.root, 'main.pdf')).versions[0].name, 'kept')
})

test('只能读的 .galley 连同里面的文件：打得开，接着做的存在别处', async () => {
  const p = paper()
  const docs = p.docs()
  const doc = await docs.open(p.root, 'main.pdf')
  docs.rename(doc.id, doc.versions[0].id, 'kept')
  await docs.flush()
  const here = join(p.root, '.galley')
  const all = readdirSync(here, { recursive: true, withFileTypes: true }).map((x) => join(x.parentPath, x.name))
  for (const f of [...all, here]) chmodSync(f, statSync(f).isDirectory() ? 0o500 : 0o400)
  for (const name of ['kept', 'renamed']) {
    const later = p.docs()
    const now = await later.open(p.root, 'main.pdf')
    assert.equal(now.versions[0].name, name)
    later.rename(now.id, now.versions[0].id, 'renamed')
    assert.deepEqual(await later.flush(), [])
  }
  for (const f of [here, ...all]) chmodSync(f, 0o700)
})

test('删掉一个项目的版本：每一处都移到废纸篓，后台还在做的不会写回来；移不过去的照旧能用', async () => {
  const p = paper()
  let full = true
  const docs = new Docs({ state: { models: [] }, on() {} } as unknown as Codex, p.userData, () => p.settings, async (path) => {
    if (full) throw new Error('no trash')
    await into(p.at('trash'))(path)
  })
  const doc = await docs.open(p.root, 'main.pdf')
  const store: Store = (docs as any).entry(doc.id).store
  await store.flush()
  const own = join(p.root, '.galley')

  doc.versions[0].status = 'writing'
  assert.deepEqual([docs.busyIn(p.root), docs.busyIn(p.at('other'))], [true, false])
  doc.versions[0].status = 'ready'

  await assert.rejects(docs.erase(p.root), /paper/)
  assert.deepEqual(readdirSync(p.root).sort(), ['.galley', 'main.pdf'])
  docs.rename(doc.id, doc.versions[0].id, 'draft')
  await store.flush()
  assert.equal((await store.load('main.pdf'))!.versions[0].name, 'draft')

  // 没能搬过来的一处也算；别的项目在用的不动
  const [behind, theirs] = [p.at('behind'), p.at('theirs')]
  for (const dir of [behind, theirs]) mkdirSync(join(dir, 'objects'), { recursive: true })
  Object.assign(p.settings, { homes: { [p.root]: own, '/elsewhere': theirs }, left: { [p.root]: [behind, theirs] } })
  full = false
  await docs.erase(p.root)
  assert.deepEqual(readdirSync(p.at('trash')).sort(), ['behind', 'paper.galley'])
  assert.ok(existsSync(theirs))
  assert.throws(() => docs.get(doc.id))
  await assert.rejects(store.put('late'))
  assert.deepEqual(readdirSync(p.root), ['main.pdf'])

  // 以后又打开，是新的一份；从废纸篓里放回来，还是原来的
  assert.notEqual((await docs.open(p.root, 'main.pdf')).id, doc.id)
  await docs.erase(p.root)
  renameSync(join(p.at('trash'), 'paper.galley'), own)
  const back = await docs.open(p.root, 'main.pdf')
  assert.deepEqual([back.id, back.versions[0].name], [doc.id, 'draft'])
})
