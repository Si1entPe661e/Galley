// Codex 的答复怎样写进源码：改到的只是那几个字，旁边的在 TeX 里读起来和原来一样；没有放进去的要说。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrange, resolve } from '../src/main/docs'
import { type EditReply, earlierPrompt } from '../src/main/prompt'
import { setLanguage, shown } from '../src/shared/i18n'
import { applyEdits, locate } from '../src/shared/text'
import type { Change } from '../src/shared/types'
import { TEX, fake, note, paper, until } from './paper'

const file = 'main.tex'
type Asked = [original: string, candidates: string | string[], annotations?: number[]]
const edits = (list: Asked[], at = file): EditReply['edits'] => list.map(([original, candidates, annotations = []]) => ({ annotations, file: at, original, candidates: [candidates].flat() }))
const settle = (source: string, list: Asked[], notes: string[] = []) => {
  const r = resolve({ edits: edits(list), replies: [] }, { [file]: source }, notes.map((id) => ({ id }) as any), notes.map(() => null))
  assert.deepEqual(r.problems, [])
  return r.changes
}
const put = (source: string, changes: Change[], pick = 0) => applyEdits(source, changes.map((c) => ({ file, offset: c.offset, original: c.original, text: c.candidates[pick] ?? c.candidates[0] })))
const done = (source: string, list: Asked[], notes?: string[]) => put(source, settle(source, list, notes))

test('删掉单占一行的：不留下空行，前后还是一段', () => {
  assert.equal(done('One.\nTwo.\nThree.\n', [['Two.', '']]), 'One.\nThree.\n')
  assert.equal(done('One.\r\nTwo.\r\nThree.\r\n', [['Two.', '']]), 'One.\r\nThree.\r\n')
  assert.equal(done('\\begin{align}\n  a &= b \\\\\n  &= c \\\\\n  &= d\n\\end{align}', [['&= c \\\\', '']]), '\\begin{align}\n  a &= b \\\\\n  &= d\n\\end{align}')
  assert.equal(done('  \\item One.\n  \\item Two\n    lines.\n  \\item Three.\n', [['\\item Two\n    lines.', '']]), '  \\item One.\n  \\item Three.\n')
  // 文件的头尾：\input 进来时前后还有字
  assert.equal(done('One.\nTwo.\nThree.\n', [['Three.', '']]), 'One.\nTwo.\n')
  assert.equal(done('One.\nTwo.', [['One.', '']]), 'Two.')
  // 本来就是两段的照旧，同一行还有别的也照旧
  assert.equal(done('One.\nTwo.\n\nThree.', [['Two.', '']]), 'One.\n\n\nThree.')
  assert.equal(done('One. Two. % note\nThree.', [['Two.', '']]), 'One.  % note\nThree.')
  // 上一行末尾的 % 不会把前后两个词连起来
  assert.equal(done('we have that%\n\\[ x \\]\nwhere', [['\\[ x \\]', '']]), 'we have that\nwhere')
  assert.equal(done('we have that%\n\\[ x \\]\nwhere', [['have that%', 'show that%'], ['\\[ x \\]', '']]), 'we show that%\n\nwhere')
  assert.equal(done('by \\eqref{a}%\n\\[ x \\]\nwhere $y$%\n\\[ z \\]\nis', [['\\[ x \\]', ''], ['\\[ z \\]', '']]), 'by \\eqref{a}\nwhere $y$\nis')
  assert.equal(done('we have that%\n$x$ holds', [['$x$', '']]), 'we have that holds')
  assert.equal(done('One.%\nTwo.%\n\\[ x \\]\nThree.', [['Two.', ''], ['\\[ x \\]', '']]), 'One.%\n%\nThree.')
  // 本来就没有空白的照旧
  assert.equal(done('\\box{%\n  one\n  two}', [['one', '']]), '\\box{%\n  two}')
  assert.equal(done('\\fig{a}%\n\\hfill\n\\fig{b}%\n\\fig{c}%\n\\fig{d}', [['\\hfill', ''], ['\\fig{c}%', '']]), '\\fig{a}%\n\\fig{b}%\n\\fig{d}')
  assert.equal(done('Up 5\\%\n\\[ x \\]\nnow', [['\\[ x \\]', '']]), 'Up 5\\%\nnow')
})

test('一行里的两句各由一处删掉：合起来也不留空行，只删一句时另一句还在', () => {
  const text = 'Zero.\n  One. Two.\nThree.'
  const list = settle(text, [['One.', ['', 'First.'], [1]], ['Two.', ['', 'Second.'], [2]]], ['a', 'b'])
  assert.equal(put(text, list).replace(/ +/g, ' '), 'Zero.\n Three.')
  assert.equal(put(text, list, 1), 'Zero.\n  First. Second.\nThree.')
  assert.equal(put(text, list.slice(0, 1)), 'Zero.\n Two.\nThree.')
  assert.equal(put(text, list.slice(1)), 'Zero.\n  One. Three.')
})

test('注释不会把后面的字也带进去', () => {
  assert.equal(done('One. Two. Three.', [['Two.', 'Two. % TODO: cite\n']]), 'One. Two. % TODO: cite\n Three.')
  assert.equal(done('One. Two. Three.', [['Two.', '% Two.']]), 'One. % Two.\n Three.')
  assert.equal(done('\\caption{One.}', [['One.', 'Two. % why']]), '\\caption{Two.% why\n}')
  assert.equal(done('One. Two.% TODO\nThree.', [['One.', 'First.']]), 'First. Two.% TODO\nThree.')
  assert.equal(done('One.\nTwo.\nThree.', [['Two.', 'Second. % TODO']]), 'One.\nSecond. % TODO\nThree.')
  assert.equal(done('Up 5\\% now. Two.', [['Up 5\\% now.', 'Up 6\\% at \\url{a.b/c%20d}.']]), 'Up 6\\% at \\url{a.b/c%20d}. Two.')
  // 后面的几句删掉了：不留下空行，只选其中一处也是
  for (const to of ['Two. % TODO\n', '% Two.']) {
    const text = 'One. Two. Three. Four.\nFive.'
    const list = settle(text, [['Two.', to], ['Three.', ''], ['Four.', '']])
    const [now, one] = [`One. ${to.trim()}\n`, 'One. Two.']
    assert.equal(put(text, list).replace(/ +(?=\S)/g, ' '), `${now} Five.`)
    assert.equal(put(text, list.slice(1)).replace(/ +/g, ' '), `${one} Five.`)
    assert.equal(put(text, list.slice(0, 1)), `${now} Three. Four.\nFive.`)
  }
  // 只抄了半条注释的，另一半还是注释
  assert.equal(done('One. % ask Ann about it\nTwo.', [['One. % ask Ann', 'First.']]), 'First. % about it\nTwo.')
})

test('代码里的 % 是印出来的字，不是注释', () => {
  const code = (text: string, name = 'lstlisting') => `One.\n\\begin{${name}}\n${text}\n\\end{${name}}\nTwo.`
  for (const name of ['lstlisting', 'verbatim', 'Verbatim*', 'minted']) {
    assert.equal(done(code('Be 100% sure. Say yes.', name), [['Be 100% sure.', 'Be certain.']]), code('Be certain. Say yes.', name))
    assert.equal(done(code('Be certain. Say yes.', name), [['Be certain.', 'Be 100% sure.']]), code('Be 100% sure. Say yes.', name))
    assert.equal(done(code('x=5%\ny=1\nz=2', name), [['y=1', '']]), code('x=5%\nz=2', name))
  }
  for (const by of ['\\verb|%d|', '\\lstinline|%d|', '\\lstinline[language=C]{f("%d", {1})}', '\\mintinline{c}{"%d"}']) {
    assert.equal(done(`Use ${by} here. And there.`, [[`Use ${by} here.`, 'Use a format here.']]), 'Use a format here. And there.')
    assert.equal(done('Use a format here. And there.', [['Use a format here.', `Use ${by} here.`]]), `Use ${by} here. And there.`)
  }
  // 代码前后的照旧是注释
  assert.equal(done(`${code('a % b')} Three. Four.`, [['Three.', 'Three. % why']]), `${code('a % b')} Three. % why\n Four.`)
  assert.equal(done(`One. Two.\n${code('a % b')}`, [['One. Two.', 'One. % Two.']]), `One. % Two.\n${code('a % b')}`)
  assert.equal(done('\\lstinline|a| is 5. % of all\nNext.', [['is 5.', 'is 6.']]), '\\lstinline|a| is 6. % of all\nNext.')
})

test('只改行内代码的一部分：% 后面的字也能定位，不补换行或注释', () => {
  for (const code of ['\\verb|num|', '\\lstinline[language=C]{num}', '\\mintinline{c}{num}', '\\url{num}']) {
    const before = 'Use ' + code + ' here. % later'
    const after = before.replace('num', 'num % 2')
    assert.equal(done(before, [['num', 'num % 2']]), after)
    assert.equal(done(after, [['num % 2', 'num']]), before)
  }
  const text = 'Use \\verb|n%code| and code.'
  assert.equal(locate(text, 'code', 12)?.offset, 12)
  assert.equal(locate(text, 'code'), null)
  assert.equal(locate('Use % code\nand code.', 'code', 6)?.offset, 15)
})

test('要另起一段就另起一段；本来就空着一行的不多加，没说的不加', () => {
  assert.equal(done('One. Two. Three.', [['Two.', '\n\nTwo.']]), 'One. \n\nTwo. Three.')
  assert.equal(done('One.\nTwo.\nThree.', [['Two.', '\n\nSecond.']]), 'One.\n\nSecond.\nThree.')
  assert.equal(done('One. Two. Three.', [['Two.', 'Second.\n\n']]), 'One. Second.\n\n Three.')
  assert.equal(done('One.\r\nTwo.', [['Two.', '\n\nTwo.']]), 'One.\r\n\r\nTwo.')
  assert.equal(done('One.\n\nTwo. Three.', [['Two.', '\n\nSecond.\n']]), 'One.\n\nSecond. Three.')
  assert.deepEqual(settle('One.\n\nTwo.', [['Two.', '\n\nTwo.\n']]), [])
})

test('同一张表上有几条批注的修改：每一格都改到，表的其余部分不变', () => {
  const text = 'Before\n\\begin{tabular}{lr}\na & 1 \\\\\nb & 2 \\\\\nc & 3 \\\\\nd & 4 \\\\\n\\end{tabular}\nAfter'
  const now = text.replace('a & 1', 'a & 10').replace('b & 2', 'b & 20').replace('d & 4', 'd & 40')
  for (const by of [[1, 1, 2], [1, 2, 2], [1, 2, 1], [1, 2, 3], [1, 1, 1]]) {
    const list = settle(text, [['a & 1', 'a & 10', [by[0]]], ['b & 2', 'b & 20', [by[1]]], ['d & 4', 'd & 40', [by[2]]]], ['x', 'y', 'z'])
    assert.equal(put(text, list), now, by.join())
    for (const [i, c] of list.entries()) if (i) assert.ok(list[i - 1].offset + list[i - 1].original.length <= c.offset, by.join())
  }
})

test('一处改到了表的外面：别的几格不合成整张表，两处不会叠在一起', () => {
  const text = 'Before\n\\begin{table}\n\\begin{tabular}{lr}\na & 1 \\\\\nb & 2 \\\\\nc & 3 \\\\\n\\end{tabular}\n\\caption{Old.}\n\\end{table}\nAfter'
  const cells: Asked[] = [['a & 1', 'a & 10', [1]], ['b & 2', 'b & 20', [1]]]
  const ends: [string, string][] = [
    ['c & 3 \\\\\n\\end{tabular}\n\\caption{Old.}', 'c & 30 \\\\\n\\end{tabular}\n\\caption{New.}'],
    ['\\begin{table}\n\\begin{tabular}{lr}', '\\begin{table}[t]\n\\begin{tabular}{lc}']
  ]
  for (const [was, to] of ends)
    for (const by of [[1], [2], []]) {
      const list = settle(text, [...cells.map(([a, b]): Asked => [a, b, by.length ? [1] : []]), [was, to, by]], ['x', 'y'])
      assert.equal(put(text, list), text.replace('a & 1', 'a & 10').replace('b & 2', 'b & 20').replace(was, () => to), by.join())
      for (const [i, c] of list.entries()) if (i) assert.ok(list[i - 1].offset + list[i - 1].original.length <= c.offset, by.join())
    }
})

test('合并时用了删掉一句的那一版：也不留空行', () => {
  const O = 'One.\nTwo.\nThree.\n'
  const c = { id: '1', annotationIds: [], file, offset: O.indexOf('Two.'), original: 'Two.', candidates: ['', 'Second.'], from: [['b'], ['c']], chosen: -1, seen: false, rolling: 0, conflict: { base: 'Two.' } }
  const merged = (use: string) => arrange({ passages: [{ difference: 1, use, text: '' }], open: [], edits: [] }, { [file]: O }, [c], ['a', 'b', 'c']).changes
  assert.equal(put(O, merged('B')), 'One.\nThree.\n')
  const [kept] = merged('C')
  assert.equal(put(O, [kept], kept.chosen), 'One.\nSecond.\nThree.\n')
  // 同一行里剩下的一句是合并时另外删的
  const P = 'One.\nTwo. Too.\nThree.\n'
  const both = arrange({ passages: [{ difference: 1, use: 'B', text: '' }], open: [], edits: [{ file, original: 'Too.', candidates: [''] }] }, { [file]: P }, [c], ['a', 'b', 'c'])
  assert.deepEqual([both.problems, put(P, both.changes)], [[], 'One.\n Three.\n'])
})

test('原文在注释里也有一份：改的是印出来的那份', () => {
  assert.equal(locate('% \\documentclass{a}\n\\documentclass{a}\n', '\\documentclass{a}')!.offset, 20)
  assert.equal(locate('One. One.', 'One.'), null)
  assert.equal(locate('% One.', 'One.')!.offset, 2)
  assert.equal(locate('% One. One.', 'One.'), null)
  // 说了大约在哪里的，取印出来的里面最近的
  const text = 'One.\n% One.\nTwo. One.\nThree. One.'
  assert.deepEqual([0, 7, 12, 30, 99].map((near) => locate(text, 'One.', near)!.offset), [0, 0, 17, 29, 29])
  assert.equal(locate('One.\n\\begin{verbatim}\n5 % One.\n\\end{verbatim}', 'One.'), null)
})

test('全是 ASCII 的一章：看整篇论文用什么编码，写不写得进重音', () => {
  const say = (paper: Record<string, string>) => {
    const texts = { 'main.tex': '', 'a.tex': 'One.', ...paper }
    const r = resolve({ edits: edits([['One.', 'José, naïvely.']], 'a.tex'), replies: [] }, { 'a.tex': texts['a.tex'] }, [], [], texts)
    return r.changes[0].candidates[0]
  }
  const plain = 'José, naïvely.'
  const tex = "Jos{\\'e}, na{\\\"i}vely."
  assert.equal(say({}), plain)
  assert.equal(say({ 'main.tex': '\\usepackage[utf8]{inputenc}' }), plain)
  assert.equal(say({ 'main.tex': '\\usepackage[latin1]{inputenc}' }), tex)
  assert.equal(say({ 'main.tex': '% \\usepackage[latin1]{inputenc}' }), plain)
  assert.equal(say({ 'b.tex': 'caf\ueee9' }), tex)
  assert.equal(say({ 'b.tex': 'café', 'refs.bib': 'caf\ueee9 \ueee9' }), plain)
  assert.equal(say({ 'main.tex': '\\usepackage[latin1]{inputenc}', 'a.tex': 'Müller. One.' }), plain)
})

/** 提交一次，answer 依次是 Codex 的答复；返回这一版和发过去的话。 */
async function ask(answers: unknown[], { overall = '', notes = [] as string[], files = { 'main.tex': TEX } as Record<string, string>, first = '' } = {}) {
  const p = paper(files)
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const said: string[] = []
  const list = [...answers]
  fake(docs, (text) => (said.push(text), list.length > 1 ? list.shift() : list[0]))
  let from = doc.versions[0].id
  const send = async (overall: string) => {
    await docs.submit(doc.id, from, overall)
    await until(() => !docs.busy)
    from = doc.versions.at(-1)!.id
  }
  if (first) await send(first)
  for (const n of notes) await docs.addAnnotation(doc.id, from, note(n))
  await send(overall)
  await docs.flush()
  const v = doc.versions.at(-1)!
  return { v, said, text: v.status === 'ready' ? await docs.source(doc.id, v.id, 'main.tex') : '' }
}

test('改正时只写了有问题的那一处：同一条批注的其余几处还在', async () => {
  const good = edits([['We study', 'We examine', [1]], ['slowly', 'fast', [1]], ['No such words', 'x', [1]]])
  const { v, text, said } = await ask([{ edits: good, replies: [] }, { edits: edits([['It grows', 'It rises', [1]]]), replies: [] }], { notes: ['shorter'] })
  assert.equal(said.length, 2)
  assert.equal(text, TEX.replace('We study', 'We examine').replace('It grows slowly', 'It rises fast'))
  assert.deepEqual(v.replies, [])
})

test('两处叠在一起：没有再写的留着，合成一处或改短了的换掉，照实说有几处没有放进去', async () => {
  const [a, b] = edits([['We study trade.', 'We examine trade.', [1]], ['trade.\n\nIt grows slowly.', 'trade.\n\nIt grows fast.', [1]]])
  const other = edits([['article', 'report', [1]]])
  const start = TEX.replace('article', 'report')
  const send = async (first: unknown[], next: unknown[], replies: unknown[] = []) => {
    const { v, text } = await ask([{ edits: first, replies: [] }, { edits: next, replies }], { notes: ['shorter'] })
    return [text, v.replies.map((r) => r.text)]
  }
  const lost = '1 edit not applied: main.tex'
  const first = start.replace('We study', 'We examine')
  // 什么都没有再写，或者照原样又写一遍
  assert.deepEqual(await send([a, b, ...other], []), [first, [lost]])
  assert.deepEqual(await send([a, b, ...other], [b]), [first, [lost]])
  assert.deepEqual(await send([a, b], []), [TEX.replace('We study', 'We examine'), [lost]])
  // 只把其中一处改短
  assert.deepEqual(await send([a, b, ...other], edits([['It grows slowly.', 'It grows fast.', [1]]])), [first.replace('slowly', 'fast'), []])
  assert.deepEqual(await send([a, b, ...other], edits([['We study', 'We examine', [1]]])), [first.replace('slowly', 'fast'), []])
  // 合成一处
  assert.deepEqual(await send([a, b, ...other], edits([['We study trade.\n\nIt grows slowly.', 'Trade grows fast.', [1]]])), [start.replace('We study trade.\n\nIt grows slowly.', 'Trade grows fast.'), []])
  // 旁边还有抄错的一处，没有再写
  assert.deepEqual(await send([a, b, ...edits([['No such words', 'x', [1]]])], edits([['It grows slowly.', 'It grows fast.', [1]]])), [first.replace('report', 'article').replace('slowly', 'fast'), [lost]])
  // 说了为什么不改的，不再说没有放进去
  const why = 'The first one already covers this.'
  assert.deepEqual(await send([a, b], [], [{ annotation: 1, text: why }]), [TEX.replace('We study', 'We examine'), [why]])
  assert.deepEqual(await send([...other, ...edits([['No such words', 'x', [1]]])], [], [{ annotation: 1, text: why }]), [start, [why]])
  // 一样的写了两遍
  assert.deepEqual(await send([a, a, ...other], []), [first, []])
})

test('改不进去的几处：说明有几处、在哪个文件', async () => {
  const list = edits([['We study', 'We examine'], ['No such words', 'x'], ['e', 'y']])
  const whole = await ask([{ edits: list, replies: [] }], { overall: 'polish' })
  assert.deepEqual([whole.v.status, whole.v.changes.length, whole.v.replies], ['ready', 1, [{ annotationId: '', text: '2 edits not applied: main.tex' }]])
  // 改正时干脆不写了，也要说
  const silent = await ask([{ edits: list, replies: [] }, { edits: [], replies: [] }], { overall: 'polish' })
  assert.deepEqual(silent.v.replies, whole.v.replies)
  // 说了为什么不改，就不必再数
  const why = await ask([{ edits: list, replies: [] }, { edits: [], replies: [{ annotation: 0, text: 'The rest is fine.' }] }], { overall: 'polish' })
  assert.deepEqual(why.v.replies, [{ annotationId: '', text: 'The rest is fine.' }])
  // 换个说法写进去了的不算
  const fixed = await ask([{ edits: list, replies: [] }, { edits: edits([['trade', 'growth'], ['slowly', 'fast']]), replies: [] }], { overall: 'polish' })
  assert.deepEqual([fixed.v.changes.length, fixed.v.replies], [3, []])
  // 不给改的文件
  const bib = await ask([{ edits: [...edits([['We study', 'We examine']]), ...edits([['@book{a}', '@book{b}']], 'refs.bib')], replies: [] }], { overall: 'cite b' })
  assert.deepEqual(bib.v.replies, [{ annotationId: '', text: '1 edit not applied: refs.bib' }])
  // 有批注的写在批注下面；整条没有改的只说一次
  const by = await ask([{ edits: [...edits([['We study', 'We examine', [1]], ['No such words', 'x', [1]], ['Nor these', 'x', [2]]])], replies: [] }], { notes: ['shorter', 'clearer'] })
  assert.deepEqual(by.v.replies.map((r) => [by.v.request.find((a) => a.id === r.annotationId)?.comment, r.text]), [['shorter', '1 edit not applied: main.tex'], ['clearer', 'Not changed']])
  // 什么都没有改成
  const none = await ask([{ edits: edits([['No such words', 'x']]), replies: [] }], { overall: 'polish' })
  assert.deepEqual([none.v.status, none.v.error, none.v.replies], ['failed', '1 edit not applied: main.tex', []])
  try {
    setLanguage('zh')
    assert.equal(shown('2 edits not applied: main.tex, refs.bib'), '2 处修改未能应用：main.tex, refs.bib')
    setLanguage('zh-Hant')
    assert.equal(shown('1 edit not applied: main.tex'), '1 處修改未能套用：main.tex')
  } finally {
    setLanguage('en')
  }
})

test('Codex 说明了为什么不用改：给读者看，长论文也一样', async () => {
  const why = 'All tables already use booktabs.'
  const one = await ask([{ edits: [], replies: [{ annotation: 0, text: why }] }], { overall: 'use booktabs' })
  assert.deepEqual([one.v.status, one.v.changes, one.v.replies], ['ready', [], [{ annotationId: '', text: why }]])
  const files = { 'main.tex': TEX.replace('We study', '\\input{long}\nWe study'), 'long.tex': 'Some words about trade. '.repeat(8000) }
  const long = await ask([{ decisions: why, files: [] }], { overall: 'use booktabs', files })
  assert.deepEqual([long.v.status, long.v.replies], ['ready', [{ annotationId: '', text: why }]])
  // 要改的只有不给改的文件
  const bib = await ask([{ decisions: 'Add the entry.', files: ['refs.bib'] }], { overall: 'add a reference', files })
  assert.deepEqual([bib.v.status, bib.v.error], ['failed', '1 edit not applied: refs.bib'])
})

test('针对全文的下一个要求：附上这个版本改过的地方原来怎么写，太多时不附', async () => {
  const { said } = await ask([{ edits: edits([['We study trade.', 'We look at trade.'], ['It grows slowly.', '']]), replies: [] }], { first: 'tighten', overall: 'put the old wording back' })
  assert.doesNotMatch(said[0], /<earlier>/)
  assert.match(said[1], /<earlier>\n<change file="main\.tex">\npassage before: We study trade\.\npassage now: We look at trade\.\n<\/change>\n<change file="main\.tex">\npassage before: It grows slowly\.\npassage now: \(deleted, after “[^”]*We look at trade\.”\)\n<\/change>\n<\/earlier>\n\n<request/)
  const change = (n: number): Change => ({ id: `${n}`, annotationIds: [], file, offset: n, original: 'word '.repeat(5000), candidates: ['x'], chosen: 0, seen: false, rolling: 0 })
  assert.equal(earlierPrompt(Array.from({ length: 9 }, (_, i) => change(i)), () => '').match(/<change /g)!.length, 1)
})

test('重掷出来的是删掉：同一行的另一句早已删掉时，也不留空行', async () => {
  const p = paper({ 'main.tex': TEX.replace('It grows slowly.', 'Zero.\nOne. Two.\nThree.') })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  fake(docs, (text) => (text.includes('<original>') ? { candidates: [''] } : { edits: edits([['One.', 'First.'], ['Two.', ['', 'Second.']]]), replies: [] }))
  await docs.submit(doc.id, doc.versions[0].id, 'tighten')
  await until(() => !docs.busy)
  const v = doc.versions.at(-1)!
  const was = await docs.source(doc.id, v.id, 'main.tex')
  const at = v.changes[0]
  await docs.reroll(doc.id, v.id, at.id, 1, '')
  const [text, now] = [await docs.source(doc.id, v.parentId!, 'main.tex'), v.changes]
  const by = (one: number, two: number) => /Zero[^]*Three\./.exec(applyEdits(text, now.map((c, i) => ({ file, offset: c.offset, original: c.original, text: c.candidates[i ? two : one] }))))![0].replace(/ +/g, ' ')
  assert.deepEqual([by(1, 0), by(1, 1), by(0, 1)], ['Zero. \nThree.', 'Zero. Second.\nThree.', 'Zero.\nFirst. Second.\nThree.'])
  // 现在选着的写进去还和原来一样
  assert.equal(applyEdits(text, now.map((c) => ({ file, offset: c.offset, original: c.original, text: c.candidates[0] }))), was)
})
