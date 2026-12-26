// 两台 Mac 同时打开着同一篇论文：谁先存、同步盘怎样送来，做过的都不丢，也不会没完没了地重写。
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Docs } from '../src/main/docs'
import { emptyVersion } from '../src/main/record'
import { type Store, uid } from '../src/main/store'
import type { Annotation, Doc, Group, Version } from '../src/shared/types'
import { TEX, fake, note, paper, until } from './paper'

const KEPT = 'Kept another copy of “main” as a backup'
const said = (d: Doc) => d.versions[0].annotations.map((a) => a.comment).sort()
const storeOf = (docs: Docs, id: string): Store => (docs as any).entry(id).store
/** 直接添一个版本。 */
const grow = (docs: Docs, id: string, parentId: string, more: Partial<Version> = {}): Version => {
  const doc = docs.get(id)
  const v: Version = { ...emptyVersion(), id: uid(), name: `Version ${doc.versions.length + 1}`, parentId, createdAt: Date.now() + doc.versions.length, sources: { ...doc.versions[0].sources }, ...more }
  doc.versions.push(v)
  ;(docs as any).commit((docs as any).entry(id))
  return v
}

/** 两台 Mac 都打开着，都见过第一条批注。before 改一改打开以前的记录。 */
async function both(before?: (doc: Doc) => void) {
  const p = paper()
  const first = p.mac('ann', 'Ann')
  const { id, versions } = await first.open()
  const v = versions[0].id
  const say = async (docs: Docs, text: string) => {
    const a = await docs.addAnnotation(id, v, note(text))
    await docs.flush()
    return a
  }
  const a = await say(first.docs, 'first')
  if (before) {
    const doc = p.saved()
    before(doc)
    writeFileSync(p.file(), JSON.stringify(doc))
  }
  const [ann, bob] = [p.mac('ann', 'Ann'), p.mac('bob', 'Bob')]
  await ann.open()
  await bob.open()
  /** 轮流回到窗口，直到两边都看过。 */
  const look = async (times = 2) => {
    for (let i = 0; i < times * 2; i++) {
      const { docs } = i % 2 ? ann : bob
      await docs.check()
      await docs.flush()
    }
  }
  /** 三处的样子：记录里、Ann 的窗口、Bob 的窗口。 */
  const all = <T>(see: (d: Doc) => T) => [p.saved(), ann.docs.get(id), bob.docs.get(id)].map(see)
  const everywhere = <T>(see: (d: Doc) => T, want: T) => assert.deepEqual(all(see), [want, want, want])
  return { p, ann, bob, id, v, a, say, look, everywhere }
}

test('打开过很多次以后，各写一条：都在，回到窗口时不再重写，删掉和改过的不会又回来', async () => {
  // 以前轮流打开过很多次
  const { p, ann, bob, id, v, a, say, look, everywhere } = await both((doc) => (doc.saves = [...Array.from({ length: 40 }, (_, i) => ({ run: `run ${i}`, n: 3 })), ...doc.saves!]))
  const mine = await say(ann.docs, 'from Ann')
  await say(bob.docs, 'from Bob')
  await look(1)
  const at = () => statSync(p.file()).mtimeMs
  const was = at()
  await look()
  assert.equal(at(), was)
  ann.docs.removeAnnotation(id, v, a)
  await ann.docs.updateAnnotation(id, v, mine, { comment: 'corrected' })
  await ann.docs.flush()
  await look()
  everywhere(said, ['corrected', 'from Bob'])
  assert.deepEqual([...ann.notices, ...bob.notices], [])
})

test('Ann 删掉一版，Bob 不知道，又接着它做了一版：谁最后存，三版都在', async () => {
  for (const last of ['ann', 'bob']) {
    const { ann, bob, id, v, look, everywhere } = await both()
    const second = grow(ann.docs, id, v)
    await ann.docs.flush()
    await look(1)
    const work = { ann: async () => ann.docs.remove(id, second.id), bob: async () => grow(bob.docs, id, second.id) }
    for (const who of last === 'ann' ? (['bob', 'ann'] as const) : (['ann', 'bob'] as const)) {
      await work[who]()
      await { ann, bob }[who].docs.flush()
    }
    await look()
    everywhere((d) => [d.versions.length, d.trash], [3, undefined])
    assert.deepEqual([...ann.notices, ...bob.notices], [])
  }
})

test('Ann 正在改的那一轮，Bob 点了重试：各做各的，做完的都在；自己中断的在原处重试', async () => {
  const { p, ann, bob, id, v, look } = await both()
  const answer: Record<string, (reply: unknown) => void> = {}
  for (const [who, { docs }] of Object.entries({ ann, bob })) fake(docs, () => new Promise((done) => (answer[who] = done)))
  const reply = (word: string) => ({ edits: [{ file: 'main.tex', original: 'slowly', annotations: [1], candidates: [word] }], replies: [] })
  await ann.docs.submit(id, v, 'be brief')
  await until(() => answer.ann)
  await ann.docs.flush()
  await bob.docs.check()
  const seen = bob.docs.get(id).versions[1]
  assert.deepEqual([seen.status, seen.error], ['failed', 'Interrupted'])
  await bob.docs.retry(id, seen.id)
  await until(() => answer.bob)
  answer.ann(reply('fast'))
  await until(() => ann.docs.get(id).versions[1].status === 'ready')
  await ann.docs.flush()
  answer.bob(reply('well'))
  await until(() => bob.docs.get(id).versions.some((x) => x.changes[0]?.candidates[0] === 'well' && x.status === 'ready'))
  await bob.docs.flush()
  await look()
  const { versions } = p.saved()
  assert.deepEqual(versions.map((x) => [x.name, x.author, x.overall, x.request.length, x.changes[0]?.candidates[0]]), [['Original', 'ann', '', 0, undefined], ['Version 2', 'ann', 'be brief', 1, 'fast'], ['Version 3', 'bob', 'be brief', 1, 'well']])
  assert.deepEqual([...ann.notices, ...bob.notices], [])

  // 自己的，和以前没有记过是谁的
  for (const author of ['ann', undefined]) {
    const own = grow(ann.docs, id, v, { status: 'failed', error: 'Interrupted', author })
    const count = ann.docs.get(id).versions.length
    delete answer.ann
    await ann.docs.retry(id, own.id)
    await until(() => answer.ann)
    assert.deepEqual([own.status, ann.docs.get(id).versions.length], ['writing', count])
    answer.ann(reply('soon'))
    await until(() => own.status === 'ready')
  }
  await ann.docs.flush()
})

test('两边改写了同一条：两个人都知道，没有用上的那份一直在备份里', async () => {
  const { p, ann, bob, id, v, a, say, look, everywhere } = await both()
  for (const [{ docs }, text] of [[bob, 'what Bob wrote'], [ann, 'what Ann wrote']] as const) {
    await docs.updateAnnotation(id, v, a, { comment: text })
    await docs.flush()
  }
  assert.deepEqual([ann.notices, bob.notices], [[KEPT], []])
  await look()
  everywhere(said, ['what Ann wrote'])
  // 不看窗口，轮流写很多条
  for (let i = 0; i < 8; i++) await say(i % 2 ? ann.docs : bob.docs, `${i}`)
  await look()
  assert.ok(p.backups().some((f) => f.includes('.only.other.') && readFileSync(f, 'utf8').includes('what Bob wrote')))
  assert.deepEqual([ann.notices, bob.notices], [[KEPT], [KEPT]])
})

test('同步盘另存的一份，和又送回来的旧的一份：打开着时就合进来；之后删掉的不会跟着回来', async () => {
  const { p, ann, bob, id, v, a, say, look, everywhere } = await both()
  const before = readFileSync(p.file(), 'utf8')
  const mine = await say(ann.docs, 'from Ann')
  const anns = readFileSync(p.file(), 'utf8')
  writeFileSync(p.file(), before)
  await say(bob.docs, 'from Bob')
  const copy = p.file().replace('.json', ' (Ann’s conflicted copy).json')
  writeFileSync(copy, anns)
  await look()
  everywhere(said, ['first', 'from Ann', 'from Bob'])
  assert.equal(existsSync(copy), false)
  for (const x of [a, mine]) ann.docs.removeAnnotation(id, v, x)
  await ann.docs.flush()
  // 旧的几份又来了
  writeFileSync(copy, anns)
  writeFileSync(p.file(), before)
  await ann.docs.check()
  await ann.docs.flush()
  assert.deepEqual([said(ann.docs.get(id)), said(p.saved()), existsSync(copy)], [['from Bob'], ['from Bob'], false])
  // 重新打开以后又来了一次
  writeFileSync(copy, anns)
  const later = p.mac('ann', 'Ann')
  assert.deepEqual([said(await later.open()), existsSync(copy)], [['from Bob'], false])
  assert.deepEqual([...ann.notices, ...bob.notices, ...later.notices.filter((x) => x !== KEPT)], [])
})

test('同步盘把两边的交错着送来：只在一边改过的用改过的，删掉的不会回来，也不用问', async () => {
  const { p, ann, bob, id, v, a, say, look, everywhere } = await both()
  const before = readFileSync(p.file(), 'utf8')
  /** 这台 Mac 上做一件事，返回存下来的。 */
  const on = async ({ docs }: typeof ann, at: string, work: (docs: Docs) => unknown) => {
    writeFileSync(p.file(), at)
    await docs.check()
    await work(docs)
    await docs.flush()
    return readFileSync(p.file(), 'utf8')
  }
  let mine = ''
  let gone = ''
  const anns = await on(ann, before, async (docs) => {
    mine = await say(docs, 'from Ann')
    gone = await say(docs, 'soon gone')
  })
  const bobs = await on(bob, before, (docs) => docs.updateAnnotation(id, v, a, { comment: 'first, by Bob' }))
  // 各自先收到那边较早的一份，又都接着改
  await on(ann, bobs, (docs) => docs.updateAnnotation(id, v, mine, { comment: 'from Ann, again' }))
  const last = await on(bob, anns, (docs) => {
    docs.removeAnnotation(id, v, gone)
    return docs.updateAnnotation(id, v, a, { comment: 'first, by Bob again' })
  })
  await on(ann, last, () => {})
  await look()
  everywhere(said, ['first, by Bob again', 'from Ann, again'])
  assert.deepEqual([...ann.notices, ...bob.notices], [])
})

/** 打开着一条批注（或一组）的时候，那边做了一件事，再回到窗口存下这里写的。 */
async function meanwhile(there: (docs: Docs, id: string, v: string, a: string) => unknown, here: (docs: Docs, id: string, v: string, a: string, was: Version) => unknown) {
  const { ann, bob, id, v, a, look, everywhere } = await both()
  const say = (docs: Docs, comment: string, notes: string[]) => docs.saveGroup(id, v, { id: null, name: 'Tone', comment, notes })
  say(ann.docs, 'plainer', [a])
  await ann.docs.flush()
  await look(1)
  const was = structuredClone(ann.docs.get(id).versions[0])
  await there(bob.docs, id, v, a)
  await bob.docs.flush()
  await ann.docs.check()
  await here(ann.docs, id, v, a, was)
  await ann.docs.flush()
  await look()
  assert.deepEqual([...ann.notices, ...bob.notices], [])
  return { everywhere }
}
const notes = (d: Doc) => d.versions[0].annotations.map((a) => [a.author, a.comment, a.ink ?? '', d.versions[0].groups!.filter((g) => g.notes.includes(a.id)).length]).sort()
const cohorts = (d: Doc) => d.versions[0].groups!.map((g) => [g.author, g.letter, g.name, g.comment, g.notes.length])

test('开着一条批注的时候，那边改了它或删掉了它：只动这里改过的；两边都写过的另存一条，仍在原来的组里', async () => {
  const longer = (docs: Docs, id: string, v: string, a: string) => docs.updateAnnotation(id, v, a, { comment: 'first, longer' })
  const gone = (docs: Docs, id: string, v: string, a: string) => docs.removeAnnotation(id, v, a)
  const write = (patch: Partial<Annotation>) => (docs: Docs, id: string, v: string, a: string, was: Version) => {
    const groups = was.groups!.map((g) => g.id)
    return docs.updateAnnotation(id, v, a, patch, was.annotations[0], { was: groups, now: groups })
  }
  const cases: [Parameters<typeof meanwhile>[0], Partial<Annotation>, unknown][] = [
    // 这里只换了颜色
    [longer, { ink: 'green' }, [['ann', 'first, longer', 'green', 1]]],
    // 两边都改了字
    [longer, { comment: 'first, by Ann' }, [['ann', 'first, by Ann', '', 1], ['ann', 'first, longer', '', 1]]],
    [longer, { comment: 'first, longer' }, [['ann', 'first, longer', '', 1]]],
    [gone, { comment: 'a long text' }, [['ann', 'a long text', '', 1]]],
    // 只是开着，没有写什么
    [gone, {}, []],
    [gone, { submitted: false }, []]
  ]
  for (const [there, patch, want] of cases) (await meanwhile(there, write(patch))).everywhere(notes, want as any)
  // 各自换了组：都算
  const pick = (docs: Docs, id: string, v: string, a: string) => {
    docs.saveGroup(id, v, { id: null, name: 'Data', comment: 'check the data', notes: [a] })
    docs.saveGroup(id, v, { id: null, name: 'Later', comment: 'later', notes: [] })
  }
  ;(await meanwhile(pick, (docs, id, v, a, was) => docs.updateAnnotation(id, v, a, {}, was.annotations[0], { was: [was.groups![0].id], now: [] }))).everywhere((d) => d.versions[0].groups!.map((g) => [g.name, g.notes.length]), [['Tone', 0], ['Data', 1], ['Later', 0]])
  // 不知道打开时是什么样，也没有了的，只能报错
  const { ann, bob, id, v, a } = await both()
  gone(bob.docs, id, v, a)
  await bob.docs.flush()
  await ann.docs.check()
  await assert.rejects(ann.docs.updateAnnotation(id, v, a, { comment: 'a long text' }), /no longer exists/)
})

test('开着一组的时候，那边改了它或删掉了它：成员各加各的，两边都改了要求的另成一组', async () => {
  const add = (docs: Docs, id: string, v: string) => docs.addAnnotation(id, v, note('second'), docs.get(id).versions[0].groups!.map((g) => g.id))
  const ask = (comment: string) => (docs: Docs, id: string) => {
    const [v] = docs.get(id).versions
    const [g] = v.groups!
    docs.saveGroup(id, v.id, { ...g, comment })
  }
  const write = (more: Partial<Group>) => (docs: Docs, id: string, v: string, _a: string, was: Version) => docs.saveGroup(id, v, { ...was.groups![0], ...more }, was.groups![0])
  // 那边添了一条，这里只改了名字
  ;(await meanwhile(add, write({ name: 'Voice' }))).everywhere(cohorts, [['ann', 'A', 'Voice', 'plainer', 2]])
  // 那边添了一条，这里移走了原来的一条
  ;(await meanwhile(add, write({ notes: [] }))).everywhere(cohorts, [['ann', 'A', 'Tone', 'plainer', 1]])
  // 那边改了要求，这里只改了名字
  ;(await meanwhile(ask('plainer, same tense'), write({ name: 'Voice' }))).everywhere(cohorts, [['ann', 'A', 'Voice', 'plainer, same tense', 1]])
  ;(await meanwhile(ask('plainer, same tense'), write({ comment: 'plainer and shorter' }))).everywhere(cohorts, [['ann', 'A', 'Tone', 'plainer, same tense', 1], ['ann', 'B', 'Tone', 'plainer and shorter', 1]])
  ;(await meanwhile((docs, id, v) => docs.removeGroup(id, v, docs.get(id).versions[0].groups![0].id), write({ comment: 'plainer and shorter' }))).everywhere(cohorts, [['ann', 'A', 'Tone', 'plainer and shorter', 1]])
})

test('正在写批注的版本，在那边删掉了：写下的那一刻它又回来，批注在上面', async () => {
  const { ann, bob, id, v, look, everywhere } = await both()
  const second = grow(ann.docs, id, v)
  await ann.docs.flush()
  await look(1)
  bob.docs.remove(id, second.id)
  await bob.docs.flush()
  await ann.docs.check()
  assert.equal(ann.docs.get(id).versions.length, 1)
  await ann.docs.addAnnotation(id, second.id, note('half written'))
  await ann.docs.flush()
  await look()
  everywhere((d) => [d.versions.map((v) => v.annotations.map((a) => a.comment)), d.trash], [[['first'], ['half written']], undefined])
  assert.deepEqual([...ann.notices, ...bob.notices], [])
})

test('框选的图存不下时，批注已经在记录里，等磁盘好了一起写下；这时换成了那边的，也还在', async () => {
  const { p, ann, bob, id, v, say, look, everywhere } = await both()
  await say(bob.docs, 'from Bob')
  const store = storeOf(ann.docs, id) as any
  const { blob } = store
  store.blob = async () => {
    throw new Error('no space left')
  }
  const image = new Uint8Array([1, 2, 3])
  await ann.docs.addAnnotation(id, v, { ...note('a box'), kind: 'area', imageData: image })
  assert.deepEqual(await ann.docs.flush(), ['main'])
  // 没有图的记录不能写出去
  assert.deepEqual(said(p.saved()), ['first', 'from Bob'])
  assert.deepEqual(said(ann.docs.get(id)), ['a box', 'first'])
  const { image: sha } = ann.docs.get(id).versions[0].annotations[1]
  assert.deepEqual(new Uint8Array(await store.get(sha)), image)
  store.blob = blob
  assert.deepEqual(await ann.docs.flush(), [])
  await look()
  everywhere(said, ['a box', 'first', 'from Bob'])
  assert.deepEqual(new Uint8Array(await storeOf(bob.docs, id).get(sha!)), image)
})

test('正要换成那边的记录时，这里又写了一条：不会漏掉', async () => {
  for (const when of [0, 1]) {
    const { ann, bob, id, v, say, look, everywhere } = await both()
    await say(bob.docs, 'from Bob')
    const store = storeOf(ann.docs, id) as any
    const { foreign } = store
    let n = 0
    store.foreign = async (name: string) => {
      const found = await foreign.call(store, name)
      if (n++ === when) await ann.docs.addAnnotation(id, v, note('typed just now'))
      return found
    }
    await ann.docs.check()
    assert.ok(said(ann.docs.get(id)).includes('typed just now'))
    await ann.docs.flush()
    await look()
    assert.ok(n > when)
    everywhere(said, ['first', 'from Bob', 'typed just now'])
  }
})

test('看过哪几处，各算各的', async () => {
  const { ann, bob, id, v, look } = await both()
  const change = { id: 'c', annotationIds: [], file: 'main.tex', offset: 0, original: 'We', candidates: ['They'], chosen: 0, seen: false, rolling: 0 }
  const second = grow(ann.docs, id, v, { changes: [change] })
  await ann.docs.flush()
  await look(1)
  bob.docs.markSeen(id, second.id, 'c')
  await bob.docs.flush()
  await look()
  assert.deepEqual([ann, bob].map(({ docs }) => docs.get(id).versions[1].changes[0].seen), [false, true])
})

test('原稿不同时，还什么都没有做的一份，再长也不换掉写过批注的', async () => {
  const p = paper()
  const [ann, bob] = [p.mac('ann', 'Ann'), p.mac('bob', 'Bob')]
  const { id, versions } = await ann.open()
  await ann.docs.addAnnotation(id, versions[0].id, note('from Ann'))
  await ann.docs.flush()
  const anns = readFileSync(p.file(), 'utf8')
  // 到 Bob 打开时，文件夹里已经是另一份稿子，文件也多得多
  const parts = Array.from({ length: 30 }, (_, i) => `section-${i}`)
  for (const x of parts) writeFileSync(join(p.root, `${x}.tex`), x)
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('It grows', () => parts.map((x) => `\\input{${x}}`).join('\n')))
  rmSync(p.file())
  const { id: other } = await bob.open(true)
  await bob.docs.flush()
  const bobs = readFileSync(p.file(), 'utf8')
  assert.ok(bobs.length > anns.length)
  // 同步过来时谁先看到都一样
  for (const [first, second] of [[ann, bob], [bob, ann]]) {
    writeFileSync(p.file(), first === ann ? bobs : anns)
    for (const { docs } of [first, second]) {
      await docs.check()
      await docs.flush()
    }
    assert.deepEqual([said(ann.docs.get(id)), said(p.saved()), said(bob.docs.get(other))], [['from Ann'], ['from Ann'], ['from Ann']])
  }
  assert.deepEqual([ann.notices, bob.notices], [[], []])
})

test('刚合好，那边又存了一次：这里最后写下的还在', async () => {
  const { p, ann, bob, id, say, look, everywhere } = await both()
  const before = readFileSync(p.file(), 'utf8')
  await say(ann.docs, 'from Ann')
  const sync = async (text: string) => {
    writeFileSync(p.file(), before)
    await say(bob.docs, text)
    return readFileSync(p.file(), 'utf8')
  }
  await sync('one')
  // 正在读那边的一份时，又来了一份
  const store = storeOf(ann.docs, id)
  const { save } = store
  let next: string | undefined = await sync('two')
  store.save = async (...args) => {
    await save.call(store, ...args)
    if (next) writeFileSync(p.file(), next)
    next = undefined
  }
  await ann.docs.check()
  assert.ok(said(ann.docs.get(id)).includes('from Ann'))
  await look()
  everywhere(said, ['first', 'from Ann', 'one', 'two'])
})

test('正要写的时候那边存了一次，写之前写之后都一样：两边都在，删掉的也还是删掉', async () => {
  for (const when of [2, 3]) {
    const { p, ann, bob, id, v, a, say, look, everywhere } = await both()
    const before = readFileSync(p.file(), 'utf8')
    await say(bob.docs, 'from Bob')
    const bobs = readFileSync(p.file(), 'utf8')
    writeFileSync(p.file(), before)
    await ann.docs.check()
    // 写一次要看三回：备份以前，换上以前，换上以后
    const store: any = storeOf(ann.docs, id)
    const { look: at } = store
    let n = 0
    store.look = async (name: string) => {
      if (++n === when) writeFileSync(p.file(), bobs)
      return at.call(store, name)
    }
    ann.docs.removeAnnotation(id, v, a)
    await ann.docs.flush()
    assert.ok(n > 3)
    await look()
    everywhere(said, ['from Bob'])
  }
})

test('Bob 给 PDF 改了名，Ann 的窗口还开着旧的，接着写：下次打开都在一起', async () => {
  const { p, ann, bob, id, v, say } = await both()
  renameSync(join(p.root, 'main.pdf'), join(p.root, 'paper.pdf'))
  const now = await bob.docs.open(p.root, 'paper.pdf')
  await bob.docs.addAnnotation(now.id, now.versions[0].id, note('from Bob'))
  await bob.docs.flush()
  await say(ann.docs, 'from Ann')
  const records = () => readdirSync(p.dir).filter((f) => f.endsWith('.json'))
  assert.equal(records().length, 2)
  const later = p.mac('ann', 'Ann')
  const doc = await later.docs.open(p.root, 'paper.pdf')
  await later.docs.flush()
  assert.deepEqual([doc.id, doc.versions[0].id, said(doc)], [id, v, ['first', 'from Ann', 'from Bob']])
  assert.deepEqual([records().length, later.notices], [1, []])
  // PDF 还在的是另一篇
  writeFileSync(join(p.root, 'copy.pdf'), '%PDF-1.5 copy %%EOF')
  const other = await later.docs.open(p.root, 'copy.pdf')
  await later.docs.flush()
  writeFileSync(join(p.dir, records().find((f) => f.startsWith('copy'))!), JSON.stringify({ ...later.docs.get(other.id), id, versions: doc.versions }))
  await p.mac('ann', 'Ann').docs.open(p.root, 'paper.pdf')
  assert.equal(records().length, 2)
})

test('同一个编号在两台 Mac 上名字不同，或者原稿编译不成：轮流回到窗口也不重写', async () => {
  const { p, ann, bob, id, say, look } = await both()
  bob.settings.me = 'ann'
  for (const { docs } of [ann, bob]) {
    delete (docs as any).baseline
    Object.assign(docs, { typeset: async () => ({ pdf: null, synctex: null, errors: ['main.tex:3: Undefined control sequence'], inputs: [], took: 1 }) })
  }
  await say(ann.docs, 'from Ann')
  // 原稿在后台编译完，记下结果，才算停下来
  for (let i = 0; i < 2; i++) {
    await look()
    for (const { docs } of [ann, bob]) {
      await (docs as any).entry(id).base
      await docs.flush()
    }
  }
  const was = readFileSync(p.file(), 'utf8')
  const { mtimeMs } = statSync(p.file())
  await look(3)
  assert.equal(statSync(p.file()).mtimeMs, mtimeMs)
  assert.equal(readFileSync(p.file(), 'utf8'), was)
})

test('记录是旧版写的，看不出那边见过这里的没有：不一样的留一份，并说一声', async () => {
  const { p, ann, id, v, say } = await both((doc) => delete doc.saves)
  // 0.6.4 及以前的不记次数：这里写过一条，那边从以前的接着写
  const old = p.saved()
  await say(ann.docs, 'from Ann')
  const mine = p.saved()
  delete mine.saves
  writeFileSync(p.file(), JSON.stringify(mine))
  const later = p.mac('ann', 'Ann')
  await later.open()
  await later.docs.flush()
  old.versions[0].annotations.push({ ...(old.versions[0].annotations[0] as Annotation), id: 'bobs', comment: 'from Bob' })
  writeFileSync(p.file(), JSON.stringify(old))
  await later.docs.check()
  await later.docs.flush()
  const text = later.docs.get(id).versions.find((x) => x.id === v)!.annotations.map((x) => x.comment)
  const kept = p.backups().filter((f) => f.includes('.only.other.')).some((f) => readFileSync(f, 'utf8').includes('from Ann'))
  assert.ok(text.includes('from Bob') && (text.includes('from Ann') || kept))
  assert.deepEqual(later.notices.filter((x) => x !== KEPT), [])
})

test('写了批注又删掉版本，另一台没看到，还在上面写：版本留着，两边写的都在', async () => {
  const { ann, bob, id, v, look, everywhere } = await both()
  const { id: v2 } = grow(ann.docs, id, v)
  await ann.docs.flush()
  await look(1)
  await ann.docs.addAnnotation(id, v2, note('from Ann'))
  ann.docs.remove(id, v2)
  await ann.docs.flush()
  await bob.docs.addAnnotation(id, v2, note('from Bob'))
  await bob.docs.flush()
  await look()
  everywhere((d) => [d.versions.find((x) => x.id === v2)?.annotations.map((a) => a.comment).sort(), d.trash?.length ?? 0], [['from Ann', 'from Bob'], 0])
  // 另一台没有动过的，照样跟着删，写过的批注在最近删除里
  await ann.docs.addAnnotation(id, v2, note('again'))
  await ann.docs.flush()
  await look(1)
  ann.docs.remove(id, v2)
  await ann.docs.flush()
  await look()
  everywhere((d) => [d.versions.length, d.trash?.map((t) => t.versions[0].annotations.length)], [1, [3]])
})

test('清空最近删除时，另一台还没同步，正照着删掉的版本往下改：它用到的文字还在', async () => {
  const { p, ann, bob, id, v, say } = await both()
  await say(bob.docs, 'from Bob')
  await ann.docs.check()
  const store = storeOf(ann.docs, id)
  const [text, pdf] = [await store.put('Growth is slow.'), await store.put(Buffer.from('%PDF second %%EOF'))]
  const { id: v2 } = grow(ann.docs, id, v, { sources: { 'main.tex': text }, pdf })
  await ann.docs.flush()
  await new Promise((r) => setTimeout(r, 20))
  ann.docs.remove(id, v2)
  await ann.docs.emptyTrash(id)
  assert.deepEqual([existsSync(store.objectPath(text)), existsSync(store.objectPath(pdf))], [true, false])
  // 只有自己做过的论文，都删干净
  const q = paper()
  const one = q.mac('ann', 'Ann')
  const { id: other, versions } = await one.open()
  await one.docs.addAnnotation(other, versions[0].id, note('mine'))
  const own = storeOf(one.docs, other)
  const alone = await own.put('Only mine.')
  const { id: gone } = grow(one.docs, other, versions[0].id, { sources: { 'main.tex': alone } })
  await one.docs.flush()
  await new Promise((r) => setTimeout(r, 20))
  one.docs.remove(other, gone)
  await one.docs.emptyTrash(other)
  assert.ok(!existsSync(own.objectPath(alone)))
})

const reply = (original: string, word: string) => ({ edits: [{ file: 'main.tex', original, annotations: [1], candidates: [word] }], replies: [] })
/** 交一份整体要求，改成了才算完。 */
async function send(docs: Docs, id: string, from: string, original: string, word: string, stay = false): Promise<string> {
  fake(docs, () => reply(original, word))
  const seen = new Set(docs.get(id).versions.map((v) => v.id))
  await docs.submit(id, from, 'go', stay)
  const made = docs.get(id).versions.find((v) => !seen.has(v.id))!.id
  await until(() => docs.get(id).versions.find((v) => v.id === made)?.status === 'ready')
  await docs.flush()
  return made
}

for (const how of ['撤回', '恢复到以前'])
  test(`一台正在留在本版改，另一台看着像中断了，点了${how}：改好的还在`, async () => {
    const { p, ann, bob, id, v, look } = await both()
    const two = await send(ann.docs, id, v, 'slowly', 'fast')
    const three = await send(ann.docs, id, two, 'fast', 'rapidly', true)
    let answer!: (x: unknown) => void
    fake(ann.docs, () => new Promise((r) => (answer = r)))
    await ann.docs.submit(id, three, 'once more', true)
    await until(() => answer)
    await ann.docs.flush()
    await bob.docs.check()
    const four = bob.docs.get(id).versions.at(-1)!
    assert.equal(four.status, 'failed')
    answer(reply('rapidly', 'at great length'))
    await until(() => ann.docs.get(id).versions.find((x) => x.id === four.id)?.status === 'ready')
    await ann.docs.flush()
    // 另一台还没有看到改好了
    if (how === '撤回') bob.docs.stop(id, four.id)
    else await bob.docs.revert(id, two)
    await bob.docs.flush()
    await look()
    for (const d of [p.saved(), ann.docs.get(id), bob.docs.get(id)]) assert.equal(d.versions.find((x) => x.id === four.id)?.changes[0]?.candidates[0], 'at great length')
  })

for (const last of ['恢复的', '改写的'])
  test(`一台恢复，另一台同时改写了等着提交的批注，${last}后存：只有一条，是改写过的`, async () => {
    const { ann, bob, id, v, look, everywhere } = await both()
    const two = await send(ann.docs, id, v, 'slowly', 'fast')
    const three = await send(ann.docs, id, two, 'fast', 'rapidly', true)
    const c = await ann.docs.addAnnotation(id, three, note('old words'))
    await ann.docs.flush()
    await look(1)
    const back = async () => (await ann.docs.revert(id, two), ann.docs.flush())
    const reword = async () => (await bob.docs.updateAnnotation(id, three, c, { comment: 'new words' }), bob.docs.flush())
    for (const f of last === '恢复的' ? [reword, back] : [back, reword]) await f()
    await look()
    everywhere((d) => d.versions.slice(1).flatMap((x) => x.annotations.map((a) => [x.back === two, a.comment])), [[true, 'new words']])
  })

for (const last of ['换方案的', '接着改的'])
  test(`一台换了方案，另一台已经照原来的接着改，${last}后存：接着改的那版还能换方案，换的那个在备份里`, async () => {
    const { p, ann, bob, id, v, look, everywhere } = await both()
    // 换方案时真的重新拼一遍源码
    for (const m of [ann, bob]) delete (m.docs as any).rebuild
    const answer = (original: string, ...candidates: string[]) => ({ edits: [{ file: 'main.tex', original, annotations: [1], candidates }], replies: [] })
    const done = (docs: Docs, n: number) => until(() => docs.get(id).versions.length === n && docs.get(id).versions.every((x) => x.status === 'ready' && !x.building))
    fake(ann.docs, () => answer('slowly', 'fast', 'quickly'))
    await ann.docs.submit(id, v, 'go')
    await done(ann.docs, 2)
    await ann.docs.flush()
    await look(1)
    const two = ann.docs.get(id).versions[1]
    const swap = async () => (await ann.docs.choose(id, two.id, two.changes[0].id, 1), ann.docs.flush())
    const go = async () => {
      fake(bob.docs, () => answer('fast', 'rapidly', 'at speed'))
      await bob.docs.submit(id, two.id, 'go', true)
      await done(bob.docs, 3)
      await bob.docs.flush()
    }
    for (const f of last === '换方案的' ? [go, swap] : [swap, go]) await f()
    await look()
    everywhere((d) => d.versions.slice(1).map((x) => x.changes[0].candidates[x.changes[0].chosen]), ['fast', 'rapidly'])
    assert.ok([...ann.notices, ...bob.notices].includes(KEPT))
    assert.ok(p.backups().some((f) => f.includes('.other.') && JSON.parse(readFileSync(f, 'utf8')).versions[1].changes[0].chosen === 1))
    const three = bob.docs.get(id).versions[2]
    await bob.docs.choose(id, three.id, three.changes[0].id, 1)
    assert.equal(bob.docs.get(id).versions[2].changes[0].chosen, 1)
  })

test('一台删掉版本，另一台刚在上面写了批注，删的后存：版本回来，批注在上面', async () => {
  const { ann, bob, id, v, look, everywhere } = await both()
  const { id: v2 } = grow(ann.docs, id, v)
  await ann.docs.flush()
  await look(1)
  await bob.docs.addAnnotation(id, v2, note('from Bob'))
  await bob.docs.flush()
  ann.docs.remove(id, v2)
  await ann.docs.flush()
  await look()
  everywhere((d) => [d.versions.find((x) => x.id === v2)?.annotations.map((a) => a.comment), d.trash?.length ?? 0], [['from Bob'], 0])
})
