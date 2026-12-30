import assert from 'node:assert/strict'
import { chmodSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Docs } from '../src/main/docs'
import { join as joined, saw } from '../src/main/join'
import { emptyVersion } from '../src/main/record'
import { uid } from '../src/main/store'
import type { Annotation, Doc, Version } from '../src/shared/types'
import { TEX, fake, note, paper, until } from './paper'

const version = (id: string, parentId: string | null, more: Partial<Version> = {}): Version => ({ ...emptyVersion(), id, parentId, name: id, ...more })
const comment = (id: string, text = id): Annotation => ({ ...note(text), id, createdAt: 0, submitted: false })
const doc = (versions: Version[], more: Partial<Doc> = {}): Doc => ({ id: 'd', root: '/', pdfPath: 'main.pdf', name: 'main', main: null, engine: 'pdflatex', versions, current: 'v0', synced: 'v0', ...more })
const copy = <T>(x: T): T => structuredClone(x)
const said = (v: Version) => v.annotations.map((a) => a.comment)
const merge = (...args: Parameters<typeof joined>) => joined(...args)!

test('两边从同一份改下去：各自新添、改过、删掉的都算数', () => {
  const was = doc([version('v0', null, { annotations: ['a', 'b', 'c', 'd'].map((x) => comment(x)), groups: [{ id: 'g', name: '', letter: 'A', notes: ['a'], comment: '' }] })])
  const [mine, theirs] = [copy(was), copy(was)]
  mine.versions[0].annotations = [comment('a'), comment('b', 'b, mine'), comment('d'), comment('new, mine')]
  theirs.versions[0].annotations = [comment('a', 'a, theirs'), comment('b'), comment('c'), comment('new, theirs')]
  theirs.versions[0].groups!.push({ id: 'h', name: '', letter: 'B', notes: ['new, theirs'], comment: '' })
  theirs.versions[0].name = 'renamed'
  const live = mine.versions[0]
  assert.deepEqual(merge(mine, theirs, was), { added: [], left: false })
  assert.equal(mine.versions[0], live, '正在进行的工作还拿着它')
  assert.deepEqual(said(live), ['a, theirs', 'b, mine', 'new, mine', 'new, theirs'])
  assert.deepEqual(live.groups!.map((g) => g.id), ['g', 'h'])
  assert.equal(live.name, 'renamed')
})

test('两边都改了同一样东西：留这边的，并告知那边还有一份', () => {
  const was = doc([version('v0', null, { annotations: [comment('a')] })])
  const [mine, theirs] = [copy(was), copy(was)]
  mine.versions[0].annotations[0].comment = 'mine'
  theirs.versions[0].annotations[0].comment = 'theirs'
  assert.equal(merge(mine, theirs, was).left, true)
  assert.deepEqual(said(mine.versions[0]), ['mine'])
  // 只是看过的不算改过
  const change = { id: 'c', annotationIds: [], file: 'main.tex', offset: 0, original: 'x', candidates: ['y', 'z'], chosen: 0, seen: false, rolling: 0 }
  const before = doc([version('v0', null), version('v1', 'v0', { changes: [change] })])
  const [looked, chose] = [copy(before), copy(before)]
  Object.assign(looked.versions[1], { changes: [{ ...change, seen: true }], undo: true })
  chose.versions[1].changes[0].chosen = 1
  assert.equal(merge(looked, chose, before).left, false)
  assert.deepEqual([looked.versions[1].changes[0].chosen, looked.versions[1].undo], [1, true])
  // 改成一样的不算
  const again = copy(theirs)
  assert.equal(merge(again, theirs, was).left, false)
})

test('新版本接到同一个上级后面，那边提交过的批注不再等着提交；上级在这边删掉了的，一起放回来', () => {
  const was = doc([version('v0', null, { annotations: [comment('a')] }), version('v1', 'v0')])
  const [mine, theirs] = [copy(was), copy(was)]
  mine.versions.push(version('v2', 'v0'))
  theirs.versions[0].annotations[0].submitted = true
  theirs.versions.push(version('v3', 'v0', { request: [{ ...comment('a'), submitted: true }] }))
  const { added, left } = merge(mine, theirs, was)
  assert.deepEqual([added.map((v) => v.id), left], [['v3'], false])
  assert.deepEqual(mine.versions.map((v) => v.id), ['v0', 'v1', 'v2', 'v3'])
  assert.equal(mine.versions[0].annotations[0].submitted, true)

  const later = copy(was)
  later.versions.push(version('v4', 'v1'))
  const less = doc([copy(was.versions[0])], { trash: [{ versions: [copy(was.versions[1])], at: 1, links: {} }] })
  assert.deepEqual([merge(less, later, was).left, less.versions.map((v) => v.id), less.trash], [false, ['v0', 'v1', 'v4'], undefined])
  // 再往上也删掉了的，先放回上面的；最近删除也清空了的，从那边带回来；哪里都没有的不硬接
  const deep = doc([version('v0', null), version('v1', 'v0'), version('v2', 'v1')])
  const more = copy(deep)
  more.versions.push(version('v3', 'v2'))
  const bare = doc([version('v0', null)], { trash: [{ versions: [version('v1', 'v0')], at: 2, links: {} }, { versions: [version('v2', 'v1')], at: 1, links: {} }] })
  assert.deepEqual([merge(bare, more, deep).left, bare.versions.map((v) => v.id)], [false, ['v0', 'v1', 'v2', 'v3']])
  const none = doc([version('v0', null)])
  assert.deepEqual([merge(none, more, deep).left, none.versions.map((v) => v.id)], [false, ['v0', 'v1', 'v2', 'v3']])
  const lone = copy(more)
  lone.versions = lone.versions.filter((v) => v.id !== 'v2')
  const only = doc([version('v0', null), version('v1', 'v0')])
  assert.deepEqual([merge(only, lone, only).left, only.versions.map((v) => v.id)], [true, ['v0', 'v1']])
})

test('一边删掉、另一边改写过的批注和分组：改写的留着，谁先存都一样；只是提交了不算改写', () => {
  const group = { id: 'g', name: '', letter: 'A', notes: [], comment: 'short' }
  const was = doc([version('v0', null, { annotations: [comment('a'), comment('b')], groups: [group] })])
  const [gone, wrote] = [copy(was), copy(was)]
  Object.assign(gone.versions[0], { annotations: [], groups: [] })
  Object.assign(wrote.versions[0], { annotations: [comment('a', 'a, longer'), { ...comment('b'), submitted: true }], groups: [{ ...group, comment: 'longer' }] })
  for (const [mine, theirs] of [[gone, wrote], [wrote, gone]].map((x) => x.map(copy))) {
    assert.equal(merge(mine, theirs, was).left, false)
    assert.deepEqual([said(mine.versions[0]), mine.versions[0].groups!.map((g) => g.comment)], [['a, longer'], ['longer']])
  }
})

test('一边提交、另一边改写同一条：新写的还等着提交；只是提交了的，两边都算提交过', () => {
  const was = doc([version('v0', null, { annotations: [comment('a')] })])
  const [sent, wrote] = [copy(was), copy(was)]
  sent.versions[0].annotations[0].submitted = true
  sent.versions.push(version('v1', 'v0', { request: [{ ...comment('a'), submitted: true }] }))
  wrote.versions[0].annotations[0].comment = 'a, but only here'
  const state = (d: Doc) => d.versions[0].annotations.map((a) => [a.comment, a.submitted])
  for (const [mine, theirs] of [[sent, wrote], [wrote, sent]].map((x) => x.map(copy))) {
    assert.equal(merge(mine, theirs, was).left, false)
    assert.deepEqual([state(mine), mine.versions.length], [[['a, but only here', false]], 2])
  }
  for (const [mine, theirs] of [[sent, was], [was, sent]].map((x) => x.map(copy))) {
    merge(mine, theirs, was)
    assert.deepEqual(state(mine), [['a', true]])
  }
})

test('算不算提交过，看照它现在的样子做的版本还在不在；做过以后又拿出来等着再交的，还等着', () => {
  const made = (id: string, text: string) => version(id, 'v0', { request: [{ ...comment('a', text), submitted: true }] })
  const at = (text: string, submitted: boolean, ...versions: Version[]) => doc([version('v0', null, { annotations: [{ ...comment('a', text), submitted }] }), ...versions])
  const was = at('a', true, made('v1', 'a'))
  const binned = { at: 1, links: {}, versions: [made('v1', 'a')] }
  const cases: [mine: Doc, theirs: Doc, submitted: boolean][] = [
    // 这边删掉以后又交了一次，那边只是删掉了
    [{ ...at('a', true, made('v2', 'a')), trash: [binned] }, at('a', false), true],
    [{ ...at('a', false), trash: [binned] }, was, false],
    // 又拿出来等着再交，字没有改
    [at('a', false, made('v1', 'a')), was, false],
    // 改了又交过，那一版在那边删掉了
    [at('b', true, made('v1', 'a'), made('v2', 'b')), { ...at('b', false, made('v1', 'a')), trash: [{ ...binned, versions: [made('v2', 'b')] }] }, false]
  ]
  for (const [i, [mine, theirs, submitted]] of cases.entries())
    for (const [m, t] of [[mine, theirs], [theirs, mine]].map((x) => x.map(copy))) {
      merge(m, t, i < 3 ? was : at('b', true, made('v1', 'a'), made('v2', 'b')))
      assert.deepEqual([i, m.versions[0].annotations[0].submitted], [i, submitted])
    }
  // 又等着提交的那一组，不和后来的一组用同一个字母
  const group = (id: string, letter: string, notes: string[]) => ({ id, name: '', letter, notes, comment: '' })
  const old = copy(was)
  old.versions[0].groups = [group('g', 'A', ['a'])]
  const [mine, theirs] = [copy(old), copy(old)]
  mine.versions[0].annotations.push(comment('b'))
  mine.versions[0].groups!.push(group('h', 'A', ['b']))
  theirs.versions = [{ ...theirs.versions[0], annotations: [comment('a')] }]
  merge(mine, theirs, old)
  assert.deepEqual([mine.versions.length, mine.versions[0].groups!.map((g) => g.letter)], [1, ['A', 'B']])
})

test('那边删掉的版本：这边没有动过的跟着删掉，改过的、又接着做了的留着', () => {
  const was = doc([version('v0', null, { annotations: [{ ...comment('a'), submitted: true }] }), version('v1', 'v0', { request: [comment('a')] }), version('v2', 'v1')], { current: 'v2', synced: 'v1' })
  const theirs = doc([version('v0', null, { annotations: [comment('a')] })], { trash: [{ versions: copy(was.versions.slice(1)), at: 5, links: {} }] })
  const mine = copy(was)
  mine.versions[0].name = 'Submitted'
  assert.equal(merge(mine, theirs, was).left, false)
  assert.deepEqual([mine.versions.map((v) => v.name), mine.current, mine.synced, mine.versions[0].annotations[0].submitted], [['Submitted'], 'v0', 'v0', false])
  assert.deepEqual(mine.trash!.map((t) => t.versions.map((v) => v.id)), [['v1', 'v2']])
  // 在后面那版上写过批注：它和它的上级都留着，做它时用的批注还算提交过
  const wrote = copy(was)
  wrote.versions[2].annotations.push(comment('b'))
  assert.equal(merge(wrote, theirs, was).left, false)
  assert.deepEqual([wrote.versions.map((v) => v.id), wrote.versions[0].annotations[0].submitted, wrote.current, wrote.trash], [['v0', 'v1', 'v2'], true, 'v2', undefined])
  // 正在这里做的不拿走；不知道分开以前是什么时，什么都不删
  const busy = copy(was)
  merge(busy, theirs, was, (v) => v.id === 'v2')
  const unknown = copy(was)
  merge(unknown, theirs)
  assert.deepEqual([busy.versions.length, unknown.versions.length], [3, 3])
})

test('放回来的版本又接着写了，那边把最近删除清空：留着；别的照样清掉', () => {
  const bin = (id: string) => ({ versions: [version(id, 'v0')], at: 1, links: {} })
  const was = doc([version('v0', null)], { trash: [bin('v1'), bin('v2')] })
  const emptied = doc([version('v0', null)])
  const back = doc([version('v0', null), version('v1', 'v0', { annotations: [comment('again')] })], { trash: [bin('v2')] })
  for (const [mine, theirs] of [[emptied, back], [back, emptied]].map((x) => x.map(copy))) {
    assert.equal(merge(mine, theirs, was).left, false)
    assert.deepEqual([mine.versions.map((v) => v.id), said(mine.versions[1]), mine.trash], [['v0', 'v1'], ['again'], undefined])
  }
})

test('正在这里编译时那边选了别的：留这边的，并告知；那边只是看到停在半途的不算', () => {
  const change = (chosen: number) => ({ id: 'c', annotationIds: [], file: 'main.tex', offset: 0, original: 'x', candidates: ['y', 'z', 'w'], chosen, seen: false, rolling: 0 })
  const at = (chosen: number, more: Partial<Version> = {}) => doc([version('v0', null), version('v1', 'v0', { changes: [change(chosen)], ...more })])
  const busy = (v: Version) => v.id === 'v1'
  assert.equal(merge(at(1), at(2), at(0), busy).left, true)
  assert.equal(merge(at(1), at(0), at(0), busy).left, false)
  assert.equal(merge(at(1), at(1), at(0), busy).left, false)
  assert.equal(merge(at(1, { status: 'compiling' }), at(0, { status: 'failed', error: 'Interrupted', changes: [] }), at(0, { status: 'writing' }), busy).left, false)
})

test('合并时要人决定的几处：哪边答过用哪边的，中断过也一样；都答过的留这边的', () => {
  const change = (id: string, pick?: number) => ({ id, annotationIds: [], file: 'main.tex', offset: 0, original: 'x', candidates: ['y', 'z'], chosen: 0, seen: false, rolling: 0, conflict: { question: 'Which?', pick } })
  const at = (picks: (number | undefined)[], more: Partial<Version> = {}) => doc([version('v0', null), version('v1', 'v0', { status: 'conflict', changes: picks.map((pick, i) => change(`c${i}`, pick)), ...more } as Partial<Version>)])
  const was = at([undefined, undefined], { error: 'Interrupted' })
  const answered = at([1, 0], { status: 'writing', overall: 'keep the longer one' })
  for (const [mine, theirs] of [[was, answered], [answered, was]].map((x) => x.map(copy))) {
    assert.equal(merge(mine, theirs, was).left, false)
    assert.deepEqual([mine.versions[1].changes.map((c) => c.conflict!.pick), mine.versions[1].overall], [[1, 0], 'keep the longer one'])
  }
  const mine = at([0, 1])
  assert.equal(merge(mine, answered, was).left, true)
  assert.deepEqual(mine.versions[1].changes.map((c) => c.conflict!.pick), [0, 1])
  // 做完了的比答过的算数
  const done = at([], { status: 'ready', changes: [{ ...change('c0'), conflict: undefined }] })
  assert.equal(merge(done, answered, was).left, false)
  assert.equal(done.versions[1].status, 'ready')
})

test('最近删除：那边放回来的跟着放回来，那边清空的跟着清空，这边刚删的不会又出现', () => {
  const bin = (id: string) => ({ versions: [version(id, 'v0')], at: 1, links: {} })
  const was = doc([version('v0', null), version('v3', 'v0')], { trash: [bin('v1'), bin('v2')] })
  const mine = copy(was)
  mine.versions.pop()
  mine.trash!.unshift(bin('v3'))
  const theirs = copy(was)
  theirs.versions.push(version('v1', 'v0', { annotations: [comment('after')] }))
  theirs.trash = undefined
  merge(mine, theirs, was)
  assert.deepEqual(mine.versions.map((v) => v.id), ['v0', 'v1'])
  assert.deepEqual(said(mine.versions[1]), ['after'])
  assert.deepEqual(mine.trash!.map((t) => t.versions[0].id), ['v3'])
})

test('只在一边做的：那边新删的也进最近删除；换了编译方式的跟着换，都换了留这边的', () => {
  const was = doc([version('v0', null)], { saves: [{ run: 'a', n: 1 }] })
  const [mine, theirs] = [copy(was), copy(was)]
  Object.assign(theirs, { engine: 'xelatex', trash: [{ versions: [version('v1', 'v0')], at: 5, links: {} }], people: { bob: { name: 'Bob' } }, later: 'kept' })
  Object.assign(mine, { trash: [{ versions: [version('v2', 'v0')], at: 9, links: {} }], people: { ann: { name: 'Ann' } } })
  assert.equal(merge(mine, theirs, was).left, false)
  assert.deepEqual([mine.engine, (mine as any).later], ['xelatex', 'kept'])
  assert.deepEqual(mine.trash!.map((t) => t.versions[0].id), ['v2', 'v1'])
  assert.deepEqual(mine.people, { ann: { name: 'Ann' }, bob: { name: 'Bob' } })
  const again = { ...copy(was), engine: 'lualatex' as const }
  merge(again, theirs, was)
  assert.equal(again.engine, 'lualatex')
  // 文件夹与哪个版本一致：那边的这里没有时不跟
  const gone = copy(was)
  merge(gone, { ...copy(was), synced: 'nowhere' }, was)
  assert.equal(gone.synced, 'v0')
})

test('排了哪些文件各记各的，不算改动；那边换了主文件，照原来的主文件记下的都不算了', () => {
  const pdf = { pdf: '1'.repeat(64), synctex: null }
  const was = doc([version('v0', null, { ...pdf }), version('v1', 'v0', { ...pdf, builds: { '0': { ...pdf } } })], { main: 'main.tex' })
  const [mine, theirs] = [copy(was), copy(was)]
  Object.assign(mine.versions[1], { inputs: ['main.tex', 'a.tex'], builds: { '0': { ...pdf, inputs: ['main.tex', 'a.tex'] } } })
  theirs.versions[1].inputs = ['main.tex']
  assert.deepEqual([merge(mine, theirs, was).left, mine.versions[1].inputs], [false, ['main.tex', 'a.tex']])
  theirs.main = 'other.tex'
  assert.equal(merge(mine, theirs, was).left, false)
  assert.deepEqual([mine.main, mine.versions[1].inputs, mine.versions[1].builds['0'].inputs], ['other.tex', undefined, undefined])
})

test('编译时读到过的文件合在一起；那边换了主文件，就只用那边的', () => {
  const was = doc([version('v0', null)], { main: 'main.tex', inputs: ['main.tex'] })
  const [mine, theirs] = [copy(was), copy(was)]
  mine.inputs = ['main.tex', 'a.tex']
  theirs.inputs = ['main.tex', 'b.tex']
  assert.equal(merge(mine, theirs, was).left, false)
  assert.deepEqual(mine.inputs, ['main.tex', 'a.tex', 'b.tex'])
  Object.assign(theirs, { main: 'other.tex', inputs: ['other.tex'] })
  assert.equal(merge(mine, theirs, was).left, false)
  assert.deepEqual([mine.main, mine.inputs], ['other.tex', ['other.tex']])
})

test('正在这里写的不换成那边的；两边各添的组不会用同一个字母；删掉的批注也从组里去掉', () => {
  const group = (id: string, letter: string, notes: string[]) => ({ id, name: '', letter, notes, comment: '' })
  const was = doc([version('v0', null, { annotations: [comment('a'), comment('b')], groups: [group('g', 'A', ['a', 'b'])] }), version('v1', 'v0', { status: 'writing' })])
  const [mine, theirs] = [copy(was), copy(was)]
  Object.assign(theirs.versions[1], { status: 'failed', error: 'Interrupted' })
  theirs.versions[0].annotations = [comment('a'), comment('c')]
  theirs.versions[0].groups = [group('g', 'A', ['a']), group('i', 'B', ['c'])]
  mine.versions[0].annotations.push(comment('d'))
  mine.versions[0].groups!.push(group('h', 'B', ['d']))
  assert.equal(merge(mine, theirs, was, (v) => v.status === 'writing').left, false)
  assert.equal(mine.versions[1].status, 'writing')
  assert.deepEqual(said(mine.versions[0]), ['a', 'd', 'c'])
  assert.deepEqual(mine.versions[0].groups!.map((g) => [g.id, g.letter, g.notes.join()]), [['g', 'A', 'a'], ['h', 'B', 'd'], ['i', 'C', 'c']])
})

test('两边各自打开同一篇：原稿相同就接成一份，各自起的名字也留着；原稿不同的合不了', () => {
  const texts = { 'main.tex': '1'.repeat(64) }
  const later = { 'main.tex': '2'.repeat(64) }
  const mine = doc([version('m0', null, { origin: 'import', name: 'Original', sources: texts, annotations: [comment('a')] }), version('m1', 'm0', { origin: 'import', name: 'Version 2', sources: later })], { current: 'm0', synced: 'm1' })
  const theirs = doc(
    [
      version('t0', null, { origin: 'import', name: 'Submitted', sources: texts, pdf: '9'.repeat(64), annotations: [comment('b')] }),
      version('t1', 't0', { origin: 'import', name: 'Version 2', sources: later }),
      version('t2', 't1', { merged: ['t0'], request: [comment('b')] })
    ],
    { current: 't2', synced: 't1', trash: [{ versions: [version('t3', 't2')], at: 1, links: { t2: ['t0', 't3'] } }] }
  )
  const was = copy(theirs)
  assert.deepEqual(merge(mine, theirs).left, false)
  assert.deepEqual(theirs, was, '不动那边的')
  assert.deepEqual(mine.versions.map((v) => [v.id, v.parentId, v.name]), [['m0', null, 'Submitted'], ['m1', 'm0', 'Version 2'], ['t2', 'm1', 't2']])
  assert.deepEqual([said(mine.versions[0]), mine.versions[2].merged, mine.trash![0].links], [['a', 'b'], ['m0'], { t2: ['m0', 't3'] }])
  assert.deepEqual([mine.current, mine.synced], ['m0', 'm1'])

  assert.equal(joined(doc([version('x0', null, { origin: 'import', sources: texts })]), doc([version('y0', null, { origin: 'import', sources: later })])), null)
  // 没有 TeX 时看 PDF
  const bare = (id: string, pdf: string) => doc([version(id, null, { origin: 'import', pdf })])
  assert.ok(joined(bare('x0', 'same'), bare('y0', 'same')))
  assert.equal(joined(bare('x0', 'one'), bare('y0', 'other')), null)
})

test('一轮只有一边在做：做完的算数，另一边看到的停在半途不算改过', () => {
  const change = (chosen: number) => ({ id: 'c', annotationIds: ['a'], file: 'main.tex', offset: 0, original: 'x', candidates: ['y', 'z'], chosen, seen: false, rolling: 0 })
  const at = (more: Partial<Version>, sent = true) => doc([version('v0', null, { annotations: [{ ...comment('a'), submitted: sent }] }), version('v1', 'v0', { request: [comment('a')], ...more })], { current: 'v1' })
  const running = at({ status: 'writing' })
  const stopped = (error: string) => at({ status: 'failed', error })
  const done = at({ status: 'ready', changes: [change(0)], pdf: 'made' })
  const now = (mine: Doc, theirs: Doc, was?: Doc) => {
    const { left } = merge(mine, theirs, was)
    const v = mine.versions[1]
    return [v.status, v.error, v.changes.length, left]
  }
  for (const was of [running, undefined]) {
    assert.deepEqual(now(stopped('Interrupted'), done, was), ['ready', undefined, 1, false])
    assert.deepEqual(now(copy(done), stopped('已中断'), was), ['ready', undefined, 1, false])
    assert.deepEqual(now(stopped('Interrupted'), running, was), ['failed', 'Interrupted', 0, false])
  }
  // 出了别的错的，不是停在半途
  assert.deepEqual(now(stopped('Interrupted'), stopped('No network'), running), ['failed', 'No network', 0, false])

  // 那边编译到一半时，这里打开过，补全了改好的，还起了名字
  const half = at({ status: 'compiling', changes: [change(0)] })
  const here = at({ status: 'ready', changes: [change(0)], sources: { 'main.tex': '1' } })
  here.versions[1].name = 'Shorter'
  const fixed = at({ status: 'ready', changes: [change(1)], sources: { 'main.tex': '2' }, pdf: 'made' })
  const kept = copy(fixed)
  assert.equal(merge(here, fixed, half).left, false)
  assert.deepEqual([here.versions[1].name, here.versions[1].changes[0].chosen, here.versions[1].pdf], ['Shorter', 1, 'made'])
  assert.equal(merge(kept, at({ status: 'ready', changes: [change(0)] }), half).left, false)
  assert.equal(kept.versions[1].changes[0].chosen, 1)

  // 那边停掉了：批注回到待提交
  const mine = stopped('Interrupted')
  const theirs = at({}, false)
  theirs.versions.pop()
  theirs.current = 'v0'
  assert.equal(merge(mine, theirs, running).left, false)
  assert.deepEqual([mine.versions.length, mine.current, mine.versions[0].annotations[0].submitted], [1, 'v0', false])
  // 这里正在重做的不拿走
  const again = copy(running)
  merge(again, theirs, running, (v) => v.status === 'writing')
  assert.equal(again.versions.length, 2)
})

test('引用别的论文里的批注：两边的都留着；同一个写法指着不同的，留这边的，并告知', () => {
  const cite = (id: string) => ({ pdf: 'a.pdf', doc: 'x', note: { id, kind: 'text' as const, page: 1, quote: '', comment: '' } })
  const was = doc([version('v0', null)], { cites: { 'a.pdf#1': cite('one') } })
  const [mine, theirs] = [copy(was), copy(was)]
  mine.cites!['a.pdf#2'] = cite('two')
  theirs.cites!['a.pdf#3'] = cite('three')
  assert.equal(merge(mine, theirs, was).left, false)
  assert.deepEqual(Object.keys(mine.cites!).sort(), ['a.pdf#1', 'a.pdf#2', 'a.pdf#3'])
  theirs.cites!['a.pdf#2'] = cite('another')
  assert.equal(merge(mine, theirs, was).left, true)
  assert.equal(mine.cites!['a.pdf#2'].note!.id, 'two')
})

test('改了名字与改了内容各算各的', () => {
  const was = doc([version('v0', null), version('v1', 'v0', { sources: { 'main.tex': '1' } })])
  const [mine, theirs] = [copy(was), copy(was)]
  Object.assign(mine.versions[1], { name: 'Shorter', starts: true })
  Object.assign(theirs.versions[1], { sources: { 'main.tex': '2' }, round: 'Introduction' })
  assert.equal(merge(mine, theirs, was).left, false)
  const { name, starts, round, sources } = mine.versions[1]
  assert.deepEqual([name, starts, round, sources], ['Shorter', true, 'Introduction', { 'main.tex': '2' }])
  // 都起了名字，留这边的
  const other = copy(was)
  other.versions[1].name = 'Longer'
  assert.equal(merge(mine, other, was).left, true)
  assert.equal(mine.versions[1].name, 'Shorter')
})

test('有没有见过：看最后存的那一次', () => {
  const at = (...saves: [string, number][]) => doc([version('v0', null)], { saves: saves.map(([run, n]) => ({ run, n })) })
  assert.equal(saw(at(['a', 3], ['b', 1]), at(['a', 3])), true)
  assert.equal(saw(at(['a', 2], ['b', 1]), at(['a', 3])), false)
  assert.equal(saw(at(['b', 1]), at(['a', 1])), false)
  assert.equal(saw(at(), doc([version('v0', null)])), true, '旧的没有记过')
  const mine = at(['a', 2], ['b', 5])
  merge(mine, at(['b', 7], ['a', 1], ['c', 1]))
  // 离末尾近的在后面，截短时留得下来
  assert.deepEqual(mine.saves, [{ run: 'a', n: 2 }, { run: 'c', n: 1 }, { run: 'b', n: 7 }])
  // 那边写的有的没能合进来：记在那边最后写的那次上
  const [ours, theirs] = ['ours', 'theirs'].map((name, i) => ({ ...at(['x', 1], [name, 2 + i]), engine: 'pdflatex' as const }))
  ours.versions[0].annotations = [comment('a', 'ours')]
  theirs.versions[0].annotations = [comment('a', 'theirs')]
  merge(ours, theirs)
  assert.deepEqual(ours.saves, [{ run: 'x', n: 1 }, { run: 'theirs', n: 3, left: true }, { run: 'ours', n: 2 }])
})

/** 两台 Mac 都打开着同一篇，A 先写了一条。 */
async function pair() {
  const p = paper()
  const [a, b] = [p.mac('ann', 'Ann'), p.mac('bob', 'Bob')]
  const doc = await a.open()
  await a.docs.flush()
  await b.open()
  const v = doc.versions[0].id
  const say = (docs: Docs, text: string) => docs.addAnnotation(doc.id, v, note(text))
  await say(a.docs, 'first')
  await a.docs.flush()
  return { p, a, b, id: doc.id, v, say, said: (d: Doc = p.saved()) => said(d.versions[0]).sort() }
}

test('同步盘把那边的盖了上来，而那边没有见过这里最后写下的：两边都在', async () => {
  const { p, a, b, say, said, id, v } = await pair()
  await b.docs.check()
  // Bob 那边一直是同步以前的
  const behind = async (text: string, bobs: string) => {
    const before = readFileSync(p.file(), 'utf8')
    await say(a.docs, text)
    await a.docs.flush()
    writeFileSync(p.file(), before)
    await say(b.docs, bobs)
    await b.docs.flush()
    assert.ok(!said().includes(text))
  }
  await behind('unseen by Bob', 'from Bob')
  // 回到窗口
  await a.docs.check()
  assert.deepEqual(said(a.docs.get(id)), ['first', 'from Bob', 'unseen by Bob'])
  assert.deepEqual(said(), ['first', 'from Bob', 'unseen by Bob'])
  await b.docs.check()
  await behind('unseen again', 'from Bob again')
  // 没有回到窗口，接着写
  await say(a.docs, 'last')
  await a.docs.flush()
  assert.deepEqual(said(), ['first', 'from Bob', 'from Bob again', 'last', 'unseen again', 'unseen by Bob'])
  // 见过以后删掉的，不会又出现
  await b.docs.check()
  for (const text of ['unseen by Bob', 'last']) b.docs.removeAnnotation(id, v, b.docs.get(id).versions[0].annotations.find((x) => x.comment === text)!.id)
  await b.docs.flush()
  await say(a.docs, 'more')
  await a.docs.flush()
  assert.deepEqual(said(), ['first', 'from Bob', 'from Bob again', 'more', 'unseen again'])
  assert.deepEqual([...a.notices, ...b.notices], [])
})

test('合进来以后，撤销不会把那边的撤掉；没有动到的照样能撤销', async () => {
  const { a, b, say, said, id, v } = await pair()
  await b.docs.check()
  await say(b.docs, 'from Bob')
  await b.docs.flush()
  assert.equal(a.docs.get(id).versions[0].undo, true)
  a.docs.rename(id, v, 'renamed')
  await a.docs.flush()
  const now = a.docs.get(id)
  assert.deepEqual([said(now), now.versions[0].undo, a.docs.stepNotes(id, v, true)], [['first', 'from Bob'], false, null])
  // 那边只改了别的
  await say(a.docs, 'second')
  await a.docs.flush()
  await b.docs.check()
  b.docs.setEngine(id, 'xelatex')
  await b.docs.flush()
  a.docs.rename(id, v, 'again')
  await a.docs.flush()
  assert.deepEqual([a.docs.get(id).engine, a.docs.get(id).versions[0].undo], ['xelatex', true])
})

test('那边做到一半的版本，合进来时算中断；同名的版本，后做的换个名字', async () => {
  const { p, a, b, id, v } = await pair()
  await b.docs.check()
  const grow = (docs: Docs, id: string, more: Partial<Version>) => {
    const doc = docs.get(id)
    doc.versions.push(version(uid(), v, { createdAt: Date.now() + doc.versions.length, ...more }))
    ;(docs as any).commit((docs as any).entry(id))
  }
  grow(b.docs, id, { name: 'Version 2', status: 'writing' })
  await b.docs.flush()
  grow(a.docs, id, { name: 'Version 2', status: 'writing' })
  await a.docs.flush()
  assert.deepEqual(p.saved().versions.map((x) => [x.name, x.status]).slice(1).sort(), [['Version 2', 'failed'], ['Version 4', 'writing']].sort())
})

test('Bob 正在改的时候 Ann 打开着，还写了一条：改完的还在，谁先存都一样', async () => {
  for (const early of [true, false]) {
    const { p, a, b, id, v, say, said } = await pair()
    await b.docs.check()
    let answer: ((reply: unknown) => void) | undefined
    fake(b.docs, () => new Promise((done) => (answer = done)))
    await b.docs.submit(id, v, '')
    await until(() => answer)
    await b.docs.flush()
    await a.docs.check()
    assert.equal(a.docs.get(id).versions[1].status, 'failed')
    const write = async () => {
      await say(a.docs, 'from Ann')
      await a.docs.flush()
    }
    if (early) await write()
    answer!({ edits: [{ file: 'main.tex', original: 'slowly', annotations: [1], candidates: ['fast'] }], replies: [] })
    await until(() => b.docs.get(id).versions[1].status === 'ready')
    await b.docs.flush()
    if (!early) await write()
    await a.docs.check()
    await b.docs.check()
    for (const d of [p.saved(), a.docs.get(id), b.docs.get(id)]) assert.deepEqual([d.versions[1].status, d.versions[1].changes.length, said(d)], ['ready', 1, ['first', 'from Ann']])
    assert.deepEqual([...a.notices, ...b.notices], [])
  }
})

test('同步盘另存的冲突副本：打开时合进来，文件移进备份', async () => {
  const { p, say, b, said } = await pair()
  const before = readFileSync(p.file(), 'utf8')
  await b.docs.check()
  await say(b.docs, 'from Bob')
  await b.docs.flush()
  const copy = p.file().replace('.json', ' (Bob’s conflicted copy).json')
  writeFileSync(copy, readFileSync(p.file()))
  writeFileSync(p.file(), before)
  // 别的论文的，和读不懂的，不动
  writeFileSync(p.file().replace('.json', ' 2.json'), '{')
  const later = p.mac('ann', 'Ann')
  await later.open()
  await later.docs.flush()
  assert.deepEqual(said(), ['first', 'from Bob'])
  assert.deepEqual([existsSync(copy), readdirSync(p.dir).filter((f) => f.endsWith('.json')).length], [false, 2])
  assert.ok(p.backups().some((f) => f.includes('.other.')))
  assert.deepEqual(later.notices, [])
})

test('只剩冲突副本时，也从它接着来', async () => {
  const { p, said, say, a } = await pair()
  await say(a.docs, 'second')
  await a.docs.flush()
  renameSync(p.file(), p.file().replace('.json', ' 2.json'))
  rmSync(join(p.dir, 'backup'), { recursive: true, force: true })
  await p.mac('ann', 'Ann').open()
  assert.deepEqual(said(), ['first', 'second'])
})

test('两个人各自第一次打开同一篇：批注都在同一份原稿上', async () => {
  const p = paper()
  const [a, b] = [p.mac('ann', 'Ann'), p.mac('bob', 'Bob')]
  const mine = await a.open()
  await a.docs.addAnnotation(mine.id, mine.versions[0].id, note('from Ann'))
  await a.docs.flush()
  const anns = readFileSync(p.file(), 'utf8')
  // Ann 的还没有同步过来时，Bob 也打开了
  rmSync(p.file())
  const bobs = await b.docs.open(p.root, 'main.pdf', true)
  await b.docs.addAnnotation(bobs.id, bobs.versions[0].id, note('from Bob'))
  await b.docs.flush()
  writeFileSync(p.file(), anns)
  await b.docs.check()
  assert.deepEqual(said(b.docs.get(bobs.id).versions[0]), ['from Bob', 'from Ann'])
  await a.docs.check()
  const now = a.docs.get(mine.id)
  assert.deepEqual([now.versions.length, said(now.versions[0])], [1, ['from Bob', 'from Ann']])
  assert.deepEqual([...a.notices, ...b.notices], [])
})

test('原稿都不一样的两份：用内容多的，另一份在备份里，并说一声', async () => {
  const p = paper()
  const [a, b] = [p.mac('ann', 'Ann'), p.mac('bob', 'Bob')]
  const mine = await a.open()
  await a.docs.addAnnotation(mine.id, mine.versions[0].id, note('from Ann'))
  await a.docs.flush()
  rmSync(p.file())
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('slowly', 'fast'))
  const other = await b.docs.open(p.root, 'main.pdf', true)
  for (const x of ['one', 'two', 'three']) await b.docs.addAnnotation(other.id, other.versions[0].id, note(x))
  await b.docs.flush()
  await a.docs.check()
  assert.deepEqual(said(a.docs.get(mine.id).versions[0]), ['one', 'two', 'three'])
  assert.deepEqual(said(p.saved().versions[0]), ['one', 'two', 'three'])
  assert.deepEqual(a.notices, ['Kept another copy of “main” as a backup'])
  const kept = p.backups().filter((f) => f.includes('.other.')).map((f) => said((JSON.parse(readFileSync(f, 'utf8')) as Doc).versions[0]).join())
  assert.ok(kept.includes('from Ann'))
})

test('磁盘上的在合好以前不会被盖掉；合好的存不下来时，再存一次还是合好的', async () => {
  const { p, a, b, say, said } = await pair()
  await b.docs.check()
  await say(b.docs, 'from Bob')
  await b.docs.flush()
  // 备份留不下，就什么都不写
  const backup = join(p.dir, 'backup')
  const at = join(backup, readdirSync(backup)[0])
  chmodSync(at, 0o500)
  await say(a.docs, 'from Ann')
  assert.deepEqual(await a.docs.flush(), ['main'])
  assert.deepEqual(said(), ['first', 'from Bob'])
  chmodSync(at, 0o755)
  assert.deepEqual(await a.docs.flush(), [])
  assert.deepEqual(said(), ['first', 'from Ann', 'from Bob'])
})

test('还没有同步完：有内容却没有记录时先不打开；用户同意才重新开始', async () => {
  const p = paper()
  const a = p.mac('ann', 'Ann')
  await a.open()
  await a.docs.flush()
  rmSync(p.file())
  const b = p.mac('bob', 'Bob')
  await assert.rejects(b.open(), /Couldn’t read the versions/)
  assert.deepEqual(readdirSync(p.dir).filter((f) => f.endsWith('.json')), [])
  assert.equal((await b.open(true)).versions.length, 1)
})
