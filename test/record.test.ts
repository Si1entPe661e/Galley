import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { readSafely } from '../src/main/disk'
import { Broken, FORMAT, NEEDS, Newer } from '../src/main/record'
import { Store, spare } from '../src/main/store'
import type { Doc, Version } from '../src/shared/types'
import { TEX, note, paper, top } from './paper'

test('标注、分组、版本与修改都记着作者；改了名，以前做的跟着换', async () => {
  const p = paper()
  const { docs, settings, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const [first] = doc.versions
  assert.equal(first.author, 'ann')
  const a = await docs.addAnnotation(doc.id, first.id, note('why'))
  docs.saveGroup(doc.id, first.id, { id: null, name: '', notes: [a], comment: 'both' })
  // 在别处改好的，收进来时也记着
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast'))
  await docs.pull()
  await docs.flush()
  const saved = p.saved()
  assert.deepEqual(saved.people, { ann: { name: 'Ann' } })
  assert.equal(saved.versions[0].annotations[0].author, 'ann')
  assert.equal(saved.versions[0].groups![0].author, 'ann')
  assert.equal(saved.versions[1].author, 'ann')
  assert.deepEqual(saved.versions[1].changes.map((c) => c.author), ['ann'])

  settings.name = 'Ann Lee'
  docs.renamed()
  await docs.flush()
  assert.deepEqual(p.saved().people, { ann: { name: 'Ann Lee' } })
})

test('提交：批注和新版本里的那一份都算提交过，是谁写的不变', async () => {
  const p = paper()
  const ann = p.mac('ann', 'Ann')
  const doc = await ann.open()
  const a = await ann.docs.addAnnotation(doc.id, doc.versions[0].id, { ...note('why'), sourcePoint: [80, 450] })
  ann.docs.saveGroup(doc.id, doc.versions[0].id, { id: null, name: 'intro', notes: [a], comment: 'both' })
  await ann.docs.flush()

  const bob = p.mac('bob', 'Bob')
  const again = await bob.open()
  await bob.docs.submit(again.id, again.versions[0].id, '')
  const [first, second] = again.versions
  assert.deepEqual([first.annotations[0].submitted, second.request[0].submitted], [true, true])
  assert.deepEqual([second.request[0].author, second.asked![0].author, second.author], ['ann', 'ann', 'bob'])
  assert.notEqual(second.request[0], first.annotations[0])
  assert.deepEqual(second.request[0].sourcePoint, [80, 450])
  for (let i = 0; i < 100 && again.versions[1]?.status === 'writing'; i++) await new Promise((r) => setTimeout(r, 20))
  await bob.docs.flush()
  assert.deepEqual(Object.keys(p.saved().people!), ['ann', 'bob'])
})

test('别人做的留着别人的名字；以前没有记的不猜；只是看看不算作者', async () => {
  const p = paper()
  const ann = p.mac('ann', 'Ann')
  const doc = await ann.open()
  await ann.docs.addAnnotation(doc.id, doc.versions[0].id, note('from Ann'))
  await ann.docs.flush()
  const old = p.saved()
  old.versions[0].annotations.push({ ...old.versions[0].annotations[0], id: 'old', author: undefined })
  writeFileSync(p.file(), JSON.stringify(old))

  const bob = p.mac('bob', 'Bob')
  const again = await bob.open()
  await bob.docs.flush()
  assert.deepEqual(Object.keys(p.saved().people!), ['ann'])
  const mine = await bob.docs.addAnnotation(again.id, again.versions[0].id, note('from Bob'))
  await bob.docs.updateAnnotation(again.id, again.versions[0].id, 'old', { comment: 'edited by Bob' })
  await bob.docs.flush()
  const saved = p.saved()
  assert.deepEqual(saved.people, { ann: { name: 'Ann' }, bob: { name: 'Bob' } })
  assert.deepEqual(saved.versions[0].annotations.map((a) => a.author), ['ann', undefined, 'bob'])
  assert.equal(saved.versions[0].annotations[2].id, mine)
})

/** 每一层都加上不认识的字段；以路径或编号为键的几张表，只在里面的各项上加。 */
function extend(x: any, key = ''): any {
  if (Array.isArray(x)) return x.map((y) => extend(y))
  if (!x || typeof x !== 'object') return x
  const more = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, extend(v, k)]))
  return /^(sources|builds|links|people)$/.test(key) ? more : { ...more, later: { from: 'a newer Galley' } }
}

/** was 里有的，now 里都在；skip 是只在打开期间有的，和每次打开都会重新定的。 */
function kept(was: any, now: any, path = '$', skip = /\.(undo|redo|root|proofs|building|rolling)$/): string[] {
  if (skip.test(path)) return []
  if (was && typeof was === 'object') {
    if (!now || typeof now !== 'object') return [path]
    return Object.keys(was).flatMap((k) => kept(was[k], now[k], `${path}.${k}`, skip))
  }
  return Object.is(was, now) ? [] : [`${path}: ${JSON.stringify(was)} → ${JSON.stringify(now)}`]
}

test('更新的 Galley 多写的字段，这里打开、改过、再存，都原样留着', async () => {
  const p = paper()
  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  const v = doc.versions[0].id
  const a = await one.docs.addAnnotation(doc.id, v, note('why'))
  one.docs.saveGroup(doc.id, v, { id: null, name: 'intro', notes: [a], comment: '' })
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast'))
  await one.docs.pull()
  await one.docs.flush()
  const later = extend(p.saved())
  later.format = FORMAT + 5
  writeFileSync(p.file(), JSON.stringify(later))

  const two = p.mac('ann', 'Ann')
  const again = await two.open()
  await two.docs.flush()
  assert.deepEqual(kept(later, p.saved()), [])
  assert.equal(p.saved().format, FORMAT + 5, '号码只升不降')
  const [was, next] = again.versions
  const group = was.groups![0]
  two.docs.saveGroup(again.id, was.id, { id: group.id, name: 'opening', notes: group.notes, comment: 'new' })
  await two.docs.updateAnnotation(again.id, was.id, a, { comment: 'because' })
  two.docs.rename(again.id, next.id, 'after')
  await two.docs.choose(again.id, next.id, next.changes[0].id, -1)
  two.docs.remove(again.id, next.id)
  two.docs.restore(again.id, next.id)
  await two.docs.flush()
  const lost = kept(later, p.saved()).filter((x) => !/\.(name|comment|current|synced|chosen|submitted)(: |$)/.test(x) && !/\.versions\.\d+\.(sources|builds)/.test(x))
  assert.deepEqual(lost, [])
})

/** 各个版本的 Galley 写下的记录；换了格式就加一份，已有的不改。 */
const records = readdirSync('test/fixtures/records').filter((f) => /^\d.*\.json\.gz$/.test(f)).map((f) => ({ from: f.replace('.json.gz', ''), text: gunzipSync(readFileSync(join('test/fixtures/records', f))).toString() }))

/** 记录里的每一样东西，按种类分开。 */
function things(doc: Doc): Record<string, any[]> {
  const versions = [...doc.versions, ...(doc.trash ?? []).flatMap((t) => t.versions)]
  const of = (pick: (v: Version) => any[] | undefined) => versions.flatMap((v) => pick(v) ?? [])
  return { doc: [doc], version: versions, annotation: of((v) => [...v.annotations, ...v.request]), change: of((v) => v.changes), group: of((v) => [...(v.groups ?? []), ...(v.asked ?? [])]), reply: of((v) => v.replies) }
}
const type = (x: unknown) => (x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x)

test('以前每个版本写下的记录：都打得开，一样不少，还能接着用', async (t) => {
  assert.ok(records.some((r) => r.from === '0.5.4') && records.some((r) => r.from === '0.6.4') && records.some((r) => r.from === '0.7.0') && records.some((r) => r.from === '0.7.4') && records.some((r) => r.from === '0.7.5'))
  for (const { from, text } of records) {
    const p = paper()
    const old: Doc = JSON.parse(text)
    rmSync(join(p.root, 'main.tex'))
    mkdirSync(join(p.dir, 'objects'), { recursive: true })
    for (const sha of new Set(text.match(/[0-9a-f]{64}/g))) writeFileSync(join(p.dir, 'objects', sha), '%PDF-1.5 placeholder %%EOF')
    const store = await Store.open(p.root, { userData: join(p.base, 'data') })
    await store.save(old)
    writeFileSync(p.file(), text)
    // 隔了很久才打开；0.6.0 说过删掉的会一直留着，三十天从现在算起。0.7.0 起的从删掉时算起
    const now = Math.max(...old.versions.map((v) => v.createdAt), ...(old.trash ?? []).map((x) => x.at)) + (old.format ? 20 : 40) * 86400000
    t.mock.method(Date, 'now', () => now)

    const { docs, notices, open } = p.mac('ann', 'Ann')
    const doc = await open()
    await docs.flush()
    assert.equal(readFileSync(p.file(), 'utf8'), text, `${from}：只是打开看看，不重写`)
    if (!old.format) for (const x of old.trash ?? []) x.at = now
    assert.deepEqual(kept(old, doc), [], from)
    docs.select(doc.id, old.versions[0].id)
    docs.select(doc.id, old.current)
    await docs.flush()
    assert.deepEqual(kept({ ...old, format: FORMAT }, p.saved()), [], from)
    assert.deepEqual([p.saved().format, p.saved().needs], [FORMAT, NEEDS])
    assert.deepEqual(p.saved().people, old.people, '以前的不知道是谁做的')
    assert.deepEqual(p.backups().map((f) => [f.includes(`.f${old.format ?? 1}.`), readFileSync(f, 'utf8')]), [[true, text]], '升级前的留了一份')

    const v = doc.versions.at(-1)!
    await docs.addAnnotation(doc.id, v.id, note('new'))
    docs.saveGroup(doc.id, v.id, { id: null, name: '', notes: [], comment: 'x' })
    docs.remove(doc.id, v.id)
    docs.restore(doc.id, v.id)
    await docs.flush()
    assert.deepEqual(notices, [])
    assert.equal(p.saved().versions.length, old.versions.length)
  }
})

test('已有的字段不改名、不改类型、不去掉，新加的都可以没有', () => {
  const types = readFileSync('src/shared/types.ts', 'utf8')
  const known: Record<string, Record<string, string> | string> = JSON.parse(readFileSync('test/fixtures/records/fields.json', 'utf8'))
  const rules = '先看 docs/format.md，再改 test/fixtures/records/fields.json'
  for (const [kind, was] of Object.entries(known)) {
    // 只能是几个值之一的
    if (typeof was === 'string') {
      assert.ok(types.includes(`${kind} = ${was}\n`), `${kind}：${rules}`)
      continue
    }
    const body = new RegExp(`export interface ${kind} \\{\\n([^]*?)\\n\\}`).exec(types)![1]
    const now = Object.fromEntries([...body.matchAll(/^  (\w+)(\??): (.+)$/gm)].map(([, key, open, type]) => [key, open ? `${type} (optional)` : type]))
    for (const key of Object.keys(was)) assert.equal(now[key], was[key], `${kind}.${key}：${rules}`)
    for (const key of Object.keys(now)) assert.ok(key in was, `${kind}.${key} 是新的：${rules}`)
  }
  // 记录里用到的类型都在表里
  for (const list of Object.values(known)) for (const type of Object.values(list)) for (const [name] of type.matchAll(/[A-Z]\w+/g)) if (types.includes(`export interface ${name} {`)) assert.ok(known[name], name)
})

test('从一开始就有的字段，现在写下的都有，类型也没变：旧版还能打开', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const a = await docs.addAnnotation(doc.id, doc.versions[0].id, note('why'))
  docs.saveGroup(doc.id, doc.versions[0].id, { id: null, name: '', notes: [a], comment: 'both' })
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast'))
  await docs.pull()
  await docs.flush()
  const all = records.map((r) => things(JSON.parse(r.text)))
  for (const { version } of all) for (const v of version) for (const a of v.request) assert.equal(a.submitted, true)
  for (const [kind, list] of Object.entries(things(p.saved()))) {
    const old = all.flatMap((x) => x[kind])
    for (const key of Object.keys(old[0]).filter((k) => old.every((x) => k in x))) {
      const types = new Set(old.map((x) => type(x[key])))
      for (const x of list) assert.ok(types.has(type(x[key])), `${kind}.${key}: ${type(x[key])}`)
    }
  }
  assert.equal(typeof p.saved().versions[1].changes[0].candidates[0], 'string')
})

test('缺了的补上，对不上的不当真：不会把 undefined 写进论文', async () => {
  const p = paper()
  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  await one.docs.addAnnotation(doc.id, doc.versions[0].id, note('why'))
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast').replace('study', 'model'))
  await one.docs.pull()
  await one.docs.flush()
  const saved: any = p.saved()
  delete saved.versions[0].annotations[0].rects
  delete saved.versions[0].replies
  delete saved.versions[1].changes[1].seen
  saved.versions[1].changes[0].chosen = 7
  saved.versions[1].changes.push({ ...saved.versions[1].changes[1], id: 'x', file: 'gone.tex' })
  saved.current = 'gone'
  writeFileSync(p.file(), JSON.stringify(saved))

  const two = p.mac('ann', 'Ann')
  const again = await two.open()
  assert.deepEqual(again.versions[0].annotations[0].rects, [])
  assert.deepEqual(again.versions[0].replies, [])
  assert.equal(again.current, again.versions[1].id)
  assert.equal(again.versions[1].changes[0].chosen, -1)
  const texts = (two.docs as any).applied({ 'main.tex': TEX }, again.versions[1].changes)
  assert.deepEqual(texts, { 'main.tex': TEX.replace('slowly', 'fast') })
})

test('Codex 写完、还在编译时退出：改好的都留着；只写了一半的才算中断', async () => {
  const p = paper()
  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  await one.docs.flush()
  const old = p.saved()
  const [first] = old.versions
  const change = { id: 'c', annotationIds: [], file: 'main.tex', offset: TEX.indexOf('slowly'), original: 'slowly', candidates: ['fast', 'steadily'], chosen: 1, seen: false, rolling: 0 }
  const busy = { ...structuredClone(first), parentId: first.id, origin: 'edit' as const, pdf: null, synctex: null, sources: {}, changes: [change] }
  old.versions.push(
    { ...busy, id: 'done', name: 'Version 2', status: 'compiling' },
    { ...busy, id: 'half', name: 'Version 3', status: 'writing' },
    { ...busy, id: 'lost', name: 'Version 4', status: 'compiling', changes: [{ ...change, offset: 3 }] }
  )
  writeFileSync(p.file(), JSON.stringify(old))

  const two = p.mac('ann', 'Ann')
  const again = await two.open()
  const by = (id: string) => again.versions.find((v) => v.id === id)!
  assert.deepEqual([by('done').status, by('done').changes.length, by('done').error], ['ready', 1, undefined])
  assert.equal(await two.docs.source(doc.id, 'done', 'main.tex'), TEX.replace('slowly', 'steadily'))
  assert.deepEqual([by('half').status, by('half').changes.length], ['failed', 0])
  // 对不上原文的，不会硬换上去
  assert.equal(by('lost').status, 'failed')
})

test('打开时的 PDF：和选用的方案对不上的换掉，自己的和一时读不了的不动', async () => {
  const p = paper()
  // 用户自己的 PDF，后面还跟着别的内容
  writeFileSync(join(p.root, 'main.pdf'), `%PDF-1.5 placeholder %%EOF${'\0'.repeat(4000)}`)
  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  const store: Store = (one.docs as any).entry(doc.id).store
  const [a, b, locked, cut] = await Promise.all(['%PDF a %%EOF', '%PDF b %%EOF', '%PDF locked %%EOF', '%PDF cut'].map((x) => store.put(x)))
  await one.docs.flush()
  const old = p.saved()
  const [first] = old.versions
  const change = (chosen: number) => ({ id: 'c', annotationIds: [], file: 'main.tex', offset: TEX.indexOf('slowly'), original: 'slowly', candidates: ['fast', 'steadily'], chosen, seen: false, rolling: 0 })
  const made = { ...structuredClone(first), parentId: first.id, origin: 'edit' as const, synctex: null }
  const built = (pdf: string) => ({ pdf, synctex: null })
  old.versions.push(
    { ...made, id: 'answer' },
    { ...made, id: 'stale', pdf: a, changes: [change(1)], builds: { 0: built(a) } },
    { ...made, id: 'other', pdf: a, changes: [change(1)], builds: { 0: built(a), 1: built(b) } },
    { ...made, id: 'fine', pdf: a, changes: [change(0)], builds: { 0: built(a) } },
    { ...made, id: 'locked', pdf: locked, changes: [change(0)], builds: { 0: built(locked) } },
    { ...made, id: 'cut', pdf: cut, changes: [change(0)], builds: { 0: built(cut) } }
  )
  writeFileSync(p.file(), JSON.stringify(old))
  chmodSync(store.objectPath(locked), 0)

  const again = await p.mac('ann', 'Ann').open()
  chmodSync(store.objectPath(locked), 0o644)
  const pdfs = Object.fromEntries(again.versions.slice(1).map((v) => [v.id, v.pdf]))
  assert.deepEqual(pdfs, { answer: first.pdf, stale: null, other: b, fine: a, locked, cut: null })
  assert.deepEqual(Object.keys(again.versions.find((v) => v.id === 'locked')!.builds), ['0'])
})

test('以后要是换了格式，这里打不开，也不去动它；打开着的接着写，另存在旁边，更新以后合到一起', async () => {
  const p = paper()
  const one = p.mac('ann', 'Ann')
  await one.open()
  await one.docs.flush()
  // docs/format.md 里说的写法：0.6.4 及以前的不看 needs，靠 versions 为空挡住
  const { format, needs, id, pdfPath, ...state } = p.saved()
  const text = JSON.stringify({ format: FORMAT + 1, needs: FORMAT + 1, id, pdfPath, versions: null, state })
  const before = readFileSync(p.file(), 'utf8')
  for (const now of [JSON.stringify({ ...p.saved(), format: FORMAT + 1, needs: FORMAT + 1, versions: { changed: true } }), text]) {
    writeFileSync(p.file(), now)
    await assert.rejects(p.mac('ann', 'Ann').open(), Newer)
    assert.equal(readFileSync(p.file(), 'utf8'), now)
  }

  // 已经打开着的那一台，也不会盖上去
  const [doc] = [...(one.docs as any).entries.values()].map((e: any) => e.doc)
  for (const x of ['late', 'later']) {
    await one.docs.addAnnotation(doc.id, doc.versions[0].id, note(x))
    assert.deepEqual(await one.docs.flush(), [])
  }
  await one.docs.check()
  assert.equal(readFileSync(p.file(), 'utf8'), text)
  assert.deepEqual(one.notices, ['Update Galley to open “main”'])
  const records = () => readdirSync(p.dir).filter((f) => f.endsWith('.json'))
  assert.equal(records().length, 2)
  // 更新以后读得懂了
  writeFileSync(p.file(), before)
  const updated = p.mac('ann', 'Ann')
  const now = await updated.open()
  await updated.docs.flush()
  assert.deepEqual([now.versions[0].annotations.map((x) => x.comment), records().length], [['late', 'later'], 1])
})

test('记录坏了：换回最近的备份，坏的留着；没有备份时不动它，用户同意才重新开始', async () => {
  const p = paper()
  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  await one.docs.flush()
  writeFileSync(p.file(), readFileSync(p.file(), 'utf8').slice(0, 200))
  const broken = readFileSync(p.file(), 'utf8')

  await assert.rejects(p.mac('ann', 'Ann').open(), Broken)
  assert.equal(readFileSync(p.file(), 'utf8'), broken, '没有备份时，坏的原样留着')

  const fresh = p.mac('ann', 'Ann')
  const again = await fresh.open(true)
  assert.notEqual(again.id, doc.id)
  await fresh.docs.addAnnotation(again.id, again.versions[0].id, note('kept'))
  await fresh.docs.flush()
  assert.deepEqual(p.backups().map((f) => readFileSync(f, 'utf8')), [broken])

  // 再打开一次，盖掉之前就留下了一份好的
  const next = p.mac('ann', 'Ann')
  await next.docs.addAnnotation((await next.open()).id, again.versions[0].id, note('second'))
  await next.docs.flush()
  writeFileSync(p.file(), '')
  const last = p.mac('ann', 'Ann')
  const back = await last.open()
  assert.deepEqual(back.versions[0].annotations.map((a) => a.comment), ['kept'])
  assert.match(last.notices[0], /^Restored the versions of “main” from /)
  await last.docs.flush()
  assert.equal(p.saved().versions[0].annotations.length, 1)
})

test('读不了和没有是两回事：不会当成没有而写一份新的', async () => {
  const p = paper()
  const one = p.mac('ann', 'Ann')
  await one.open()
  await one.docs.flush()
  const text = readFileSync(p.file(), 'utf8')
  chmodSync(p.file(), 0o000)
  try {
    await assert.rejects(p.mac('ann', 'Ann').open(), /EACCES/)
  } finally {
    chmodSync(p.file(), 0o644)
  }
  assert.equal(readFileSync(p.file(), 'utf8'), text)
})

test('存不下来时说一声，之后补上；文件夹没有了不会在原处另起一份', async () => {
  const p = paper()
  const { docs, notices, open } = p.mac('ann', 'Ann')
  const doc = await open()
  await docs.flush()
  chmodSync(p.dir, 0o500)
  docs.rename(doc.id, doc.versions[0].id, 'renamed')
  assert.deepEqual(await docs.flush(), ['main'])
  assert.match(notices[0], /^Couldn’t save “main”/)
  chmodSync(p.dir, 0o700)
  assert.deepEqual(await docs.flush(), [])
  assert.equal(p.saved().versions[0].name, 'renamed')
  assert.deepEqual(readdirSync(p.dir).filter((f) => f.endsWith('.tmp')), [])

  rmSync(p.root, { recursive: true })
  docs.rename(doc.id, doc.versions[0].id, 'again')
  assert.deepEqual(await docs.flush(), ['main'])
  assert.ok(!existsSync(p.root))
})

test('两台 Mac 打开同一篇：回到窗口时换成对方存的；同时改了，两份都在', async () => {
  const p = paper()
  const a = p.mac('ann', 'Ann')
  const b = p.mac('bob', 'Bob')
  const doc = await a.open()
  await a.docs.flush()
  const v = doc.versions[0].id
  await b.open()
  await b.docs.addAnnotation(doc.id, v, note('from Bob'))
  await b.docs.flush()

  let shown: Doc | undefined
  a.docs.on('doc', (d) => (shown = d))
  await a.docs.check()
  assert.deepEqual(shown!.versions[0].annotations.map((x) => x.comment), ['from Bob'])
  await a.docs.addAnnotation(doc.id, v, note('from Ann'))
  await a.docs.flush()
  assert.deepEqual(p.saved().versions[0].annotations.map((x) => x.comment), ['from Bob', 'from Ann'])
  assert.deepEqual(a.notices, [])

  // Bob 没有回到窗口就接着写
  await b.docs.addAnnotation(doc.id, v, note('at the same time'))
  await b.docs.flush()
  assert.deepEqual(p.saved().versions[0].annotations.map((x) => x.comment), ['from Bob', 'at the same time', 'from Ann'])
  const other = JSON.parse(readFileSync(p.backups().findLast((f) => f.includes('.other.'))!, 'utf8')) as Doc
  assert.deepEqual(other.versions[0].annotations.map((x) => x.comment), ['from Bob', 'from Ann'])
  assert.deepEqual(b.notices, [])

  // 那边的坏了，这里开着的不受影响
  writeFileSync(p.file(), '{')
  await b.docs.check()
  await b.docs.addAnnotation(doc.id, v, note('still here'))
  await b.docs.flush()
  assert.equal(p.saved().versions[0].annotations.length, 4)
})

test('备份：打开后的第一次留一份，之后每小时一份；没有变过的不重复留', async (t) => {
  const p = paper()
  const real = Date.now
  let ahead = 0
  t.mock.method(Date, 'now', () => real() + ahead)
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  await docs.flush()
  const rename = async (name: string) => {
    docs.rename(doc.id, doc.versions[0].id, name)
    await docs.flush()
  }
  await rename('one')
  await rename('two')
  assert.equal(p.backups().length, 1)
  ahead = 61 * 60000
  await rename('three')
  assert.equal(p.backups().length, 2)
  assert.equal((JSON.parse(readFileSync(p.backups()[1], 'utf8')) as Doc).versions[0].name, 'two')
  await p.mac('ann', 'Ann').open()
  const later = p.mac('ann', 'Ann')
  await later.open()
  assert.equal(p.backups().length, 2, '只是打开的不留')
  later.docs.rename(doc.id, doc.versions[0].id, 'four')
  await later.docs.flush()
  assert.equal(p.backups().length, 3)
  assert.equal((JSON.parse(readFileSync(p.backups()[2], 'utf8')) as Doc).versions[0].name, 'three')
})

test('留哪几份备份', () => {
  const day = (d: number, h = 10, end = '') => `202612${String(d).padStart(2, '0')}-${String(h).padStart(2, '0')}0000-000${end}.json`
  assert.deepEqual(spare([day(1), day(2), day(3)]), [])
  // 每天的最后一份，最近七天
  const days = Array.from({ length: 10 }, (_, i) => [day(i + 1, 9), day(i + 1, 18)]).flat()
  assert.deepEqual(spare(days), [...days.slice(0, 6), ...[4, 5, 6, 7, 8, 9].map((d) => day(d, 9))])
  // 升级前的一直留着最后一份；别处写的另算，最近五份
  const old = [day(1, 8, '.f1'), day(1, 9, '.f1')]
  assert.deepEqual(spare([...old, ...days.slice(6)]).filter((x) => x.includes('.f1')), [old[0]])
  const others = Array.from({ length: 7 }, (_, i) => day(i + 1, 12, '.other'))
  assert.deepEqual(spare([...others, ...days.slice(14)]).filter((x) => x.includes('.other')), others.slice(0, 2))
  // 有的只在里面，最近二十份，不和别的一起轮换
  const only = Array.from({ length: 22 }, (_, i) => day(i + 1, 13, '.only.other'))
  assert.deepEqual(spare([...only, ...others].sort()).filter((x) => x.includes('.other')).sort(), [...only.slice(0, 2), ...others.slice(0, 2)].sort())
})

test('永久删除以后，备份里也没有；有的只在里面的和坏了的留着，它们用到的内容也不删', async () => {
  const p = paper()
  const a = p.mac('ann', 'Ann')
  const doc = await a.open()
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast'))
  await a.docs.pull()
  await a.docs.flush()
  const gone = doc.versions[1]
  const later = p.mac('ann', 'Ann')
  await later.open()
  later.docs.remove(doc.id, gone.id)
  await later.docs.flush()
  assert.ok(p.backups().some((f) => readFileSync(f, 'utf8').includes(gone.id)))
  await later.docs.emptyTrash(doc.id)
  assert.ok(p.backups().every((f) => !readFileSync(f, 'utf8').includes(gone.id)))
  assert.equal(readFileSync(p.backups().at(-1)!, 'utf8'), readFileSync(p.file(), 'utf8'))
  assert.ok(!existsSync(join(p.dir, 'objects', gone.sources['main.tex'])))

  const at = (name: string) => join(dirname(p.backups()[0]), `20260101-000000-000${name}.json`)
  for (const [i, [name, stays]] of ([['.other', false], ['.only.other', true], ['', true]] as const).entries()) {
    writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', `in ${i} days`))
    await later.docs.pull()
    await later.docs.flush()
    const [v] = later.docs.get(doc.id).versions.slice(-1)
    const text = readFileSync(p.file(), 'utf8')
    writeFileSync(at(name), name ? text : text.slice(0, -9))
    later.docs.remove(doc.id, v.id)
    await later.docs.emptyTrash(doc.id)
    assert.deepEqual([existsSync(at(name)), existsSync(join(p.dir, 'objects', v.sources['main.tex']))], [stays, stays])
  }
})

test('清空一篇的最近删除时，同一个文件夹里有读不懂的记录，就什么内容都不删', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast'))
  await docs.pull()
  const gone = doc.versions[1]
  docs.remove(doc.id, gone.id)
  writeFileSync(join(p.dir, 'later-000000.v3.json'), JSON.stringify({ format: FORMAT + 1, needs: FORMAT + 1 }))
  await docs.emptyTrash(doc.id)
  assert.equal(doc.trash, undefined)
  assert.ok(existsSync(join(p.dir, 'objects', gone.sources['main.tex'])))
})

test('换位置时，不认识的文件不删', async () => {
  const p = paper()
  const places = { userData: join(p.base, 'data'), homes: { [p.root]: p.dir } }
  const from = await Store.open(p.root, places)
  await from.put('text')
  await from.save({ id: 'one', pdfPath: 'main.pdf', versions: [{ id: 'v' }] } as any)
  mkdirSync(join(from.dir, 'objects', 'ab'))
  writeFileSync(join(from.dir, 'objects', 'ab', 'later.zst'), 'new')
  const store = join(p.base, 'elsewhere')
  // 目标里已经有一篇，只能逐个搬
  const to = await Store.open(p.root, { ...places, store }).catch(() => null)
  assert.equal(to, null, '选的文件夹不在')
  mkdirSync(store)
  const moved = await Store.open(p.root, { ...places, store })
  assert.equal((await moved.load('main.pdf'))!.id, 'one')
  assert.ok(existsSync(join(moved.dir, 'objects', 'ab', 'later.zst')) || existsSync(join(from.dir, 'objects', 'ab', 'later.zst')))
})

test('存下的内容和名字对不上时不当真；再存一次就修好', async () => {
  const p = paper()
  const store = await Store.open(p.root, { userData: join(p.base, 'data') })
  const sha = await store.put('the whole text')
  assert.equal(statSync(store.objectPath(sha)).size, 14)
  writeFileSync(store.objectPath(sha), 'the whole')
  await assert.rejects(store.text(sha), /damaged/)
  await store.put('the whole text')
  assert.equal(await store.text(sha), 'the whole text')
  await assert.rejects(store.text('0'.repeat(64)), /missing/)
})

test('设置坏了就用上次好的那份', async () => {
  const at = join(top, 'settings', 'settings.json')
  mkdirSync(dirname(at))
  assert.equal(await readSafely(at), null)
  writeFileSync(at, '{"name":"Ann"}')
  assert.deepEqual(await readSafely(at), { name: 'Ann' })
  writeFileSync(at, '{"name":"Bob"}')
  assert.deepEqual(await readSafely(at), { name: 'Bob' })
  writeFileSync(at, '{"na')
  assert.deepEqual(await readSafely(at), { name: 'Bob' })
  assert.equal(readFileSync(at.replace('.json', '.broken.json'), 'utf8'), '{"na')
  assert.deepEqual(await readSafely(at), { name: 'Bob' }, '换回来的也写下了')
  rmSync(at)
  assert.equal(await readSafely(at), null, '用户自己删掉的，就是要重新开始')
})
