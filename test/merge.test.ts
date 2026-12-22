import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { arrange } from '../src/main/docs'
import { mergePrompt } from '../src/main/prompt'
import { compareSources, squash, units } from '../src/shared/merge'
import type { Change } from '../src/shared/types'
import { applyEdits } from '../src/shared/text'

const keys = (s: string) => units(s).map((u) => u.key)
const edit = (s: string, ...pairs: [string, string][]) =>
  pairs.reduce((t, [a, b]) => {
    assert.equal(t.split(a).length, 2, a)
    return t.replace(a, () => b)
  }, s)
/** 按给定的取舍写回第一份。 */
const apply = (ours: string, spots: ReturnType<typeof compareSources>, pick: (s: ReturnType<typeof compareSources>[number]) => string) =>
  applyEdits(ours, spots.map((s) => ({ file: '', offset: s.offset, original: s.original, text: pick(s) })))

const O = `\\section{Intro}
Airports matter. Many people live near airports, e.g. in Dallas. Noise lowers prices (see Fig. 2).
We estimate
\\begin{equation}
p = \\beta x.
\\end{equation}
where $x$ is noise. The effect is large.

The main challenge is selection. Households move away.
`

test('切分：缩写、括号、公式与段落', () => {
  assert.deepEqual(keys(O), [
    '\\section{Intro}', 'Airports matter.', 'Many people live near airports, e.g. in Dallas.', 'Noise lowers prices (see Fig. 2).',
    'We estimate', '\\begin{equation} p = \\beta x. \\end{equation}', 'where $x$ is noise.', 'The effect is large.', '¶',
    'The main challenge is selection.', 'Households move away.'
  ])
  assert.deepEqual(keys('噪声降低房价。“影响很大！”他说。第二句'), ['噪声降低房价。', '“影响很大！”', '他说。', '第二句'])
})

test('切分后能拼回原文', () => {
  for (const f of ['main.tex', 'sections/intro.tex', 'sections/method.tex', 'sections/results.tex']) {
    const s = readFileSync(`test/fixtures/paper/${f}`, 'utf8')
    const u = units(s)
    let at = 0
    for (const x of u) {
      assert.match(s.slice(at, x.start), /^\s*$/, f)
      at = x.end
    }
    assert.match(s.slice(at), /^\s*$/)
  }
})

test('只列出不同的地方：改法相同的不算，各自的改动逐处分开', () => {
  const A = edit(O, ['The main challenge is selection.', 'Selection is the main challenge.'], ['Airports matter.', 'Airports shape cities.'], ['The effect is large.', 'The effect is large and precise.'])
  const B = edit(O, ['The main challenge is selection.', 'Noise is not random.'], ['Airports matter.', 'Airports shape cities.'], ['Many people live', 'Few people live'])
  const spots = compareSources(O, [A, B])
  assert.deepEqual(spots.map((s) => [s.base, s.original, s.texts[0]]), [
    ['Many people live near airports, e.g. in Dallas.', 'Many people live near airports, e.g. in Dallas.', 'Few people live near airports, e.g. in Dallas.'],
    ['The effect is large.', 'The effect is large and precise.', 'The effect is large.'],
    ['The main challenge is selection.', 'Selection is the main challenge.', 'Noise is not random.']
  ])
  for (const s of spots) assert.equal(A.slice(s.offset, s.offset + s.original.length), s.original)
})

test('一边改这句，一边在它后面加一句：列为同一处', () => {
  const A = edit(O, ['Households move away.', 'Households leave.'])
  const B = edit(O, ['Households move away.', 'Households move away. This biases estimates.'])
  assert.deepEqual(compareSources(O, [A, B]).map((s) => [s.original, s.texts[0]]), [['Households leave.', 'Households move away. This biases estimates.']])
})

test('一边删掉，一边改写：并到相邻的句子，以便定位', () => {
  const A = edit(O, ['Airports matter. ', ''])
  const B = edit(O, ['Airports matter.', 'Airports are vital.'])
  const [s] = compareSources(O, [A, B])
  assert.ok(s.original.trim())
  assert.equal(apply(A, [s], (x) => x.texts[0]), B)
})

test('新增段落与公式', () => {
  const B = edit(O, ['The effect is large.\n', 'The effect is large.\n\nA new paragraph starts here. It has two sentences.\n'])
  const spots = compareSources(O, [O, B])
  assert.equal(spots.length, 1)
  assert.equal(apply(O, spots, (s) => s.texts[0]), B)
  const A = edit(O, ['p = \\beta x.', 'p = \\beta x + \\gamma.'])
  assert.match(compareSources(O, [O, A])[0].original, /^\\begin\{equation\}[\s\S]*\\end\{equation\}$/)
})

test('比较：主文件即共同来源，逐句对应', () => {
  const B = edit(O, ['Airports matter. Many people live near airports', 'Airports really matter. So many people live near airports'], ['Households move away.', ''])
  const spots = compareSources(O, [O, B])
  assert.deepEqual(spots.map((s) => [s.original, s.texts[0]]), [
    ['Airports matter.', 'Airports really matter.'],
    ['Many people live near airports, e.g. in Dallas.', 'So many people live near airports, e.g. in Dallas.'],
    ['Households move away.', '']
  ])
  assert.equal(squash(apply(O, spots, (s) => s.texts[0])), squash(B))
})

test('随机改动：逐处取对方的文字，就得到对方', () => {
  const base = ['sections/intro.tex', 'sections/method.tex', 'sections/results.tex'].map((f) => readFileSync(`test/fixtures/paper/${f}`, 'utf8')).join('\n')
  const own = units(base).filter((u) => u.key !== '¶' && !u.key.startsWith('\\'))
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let k = 0; k < 200; k++) {
    const version = (who: string) => {
      const list = [...own].sort(() => rnd() - 0.5).slice(0, 5)
      return applyEdits(base, list.map((u) => {
        const t = base.slice(u.start, u.end)
        const r = rnd()
        return { file: '', offset: u.start, original: t, text: r < 0.3 ? '' : r < 0.6 ? `${t} Added by ${who} ${k}.` : t.replace(/\p{L}{4,}/u, `${who}word`) }
      }))
    }
    const [A, B, C] = ['A', 'B', 'C'].map(version)
    const spots = compareSources(base, [A, B, C])
    assert.equal(squash(apply(A, spots, (s) => s.texts[0])), squash(B), `第 ${k} 次`)
    assert.equal(squash(apply(A, spots, (s) => s.texts[1])), squash(C), `第 ${k} 次`)
    assert.equal(squash(apply(A, compareSources(A, [A, B]), (s) => s.texts[0])), squash(B), `第 ${k} 次`)
  }
})

const change = (id: string, original: string, others: Record<string, string>, base = original): Change => ({
  id, annotationIds: [], file: 'main.tex', offset: O.indexOf(original), original, candidates: Object.values(others), from: Object.keys(others).map((x) => [x]), chosen: -1, seen: false, rolling: 0, conflict: { base }
})

test('按 Codex 的答复合并：选用某版、写新的、留给用户、另外的修改', () => {
  const list = [
    change('1', 'Airports matter.', { b: 'Airports shape cities.' }),
    change('2', 'The effect is large.', { b: 'The effect is small.' }),
    change('3', 'The main challenge is selection.', { b: '' }),
    change('4', 'Households move away.', { b: 'Households relocate.' })
  ]
  const files = { 'main.tex': O }
  const reply = {
    passages: [{ difference: 1, use: 'B', text: '' }, { difference: 2, use: 'new', text: 'The effect is moderate.' }, { difference: 4, use: 'A', text: '' }],
    open: [{ difference: 3, question: '删掉还是保留？' }],
    edits: [{ file: 'main.tex', original: 'Many people live near airports, e.g. in Dallas.', candidates: ['Many live nearby.'] }]
  }
  const { changes, problems } = arrange(reply, files, list, ['a', 'b'])
  assert.deepEqual(problems, [])
  assert.deepEqual(changes.map((c) => [c.original, c.conflict ? c.conflict.question : c.candidates[c.chosen]]), [
    ['Airports matter.', 'Airports shape cities.'],
    ['Many people live near airports, e.g. in Dallas.', 'Many live nearby.'],
    ['The effect is large.', 'The effect is moderate.'],
    ['The main challenge is selection.', '删掉还是保留？']
  ])
  assert.deepEqual(changes[2].from, [[], ['b']])
  assert.equal(list[1].candidates.length, 1, '不改动传入的差异')

  // 用户选定的不再改；漏掉的、重叠的、编号不对的都要重来
  const settled = list.map((c) => (c.id === '3' ? { ...c, chosen: 0, conflict: undefined } : c))
  const next = arrange({ passages: [{ difference: 3, use: 'A', text: '' }, { difference: 1, use: 'Z', text: '' }, { difference: 9, use: 'A', text: '' }], open: [], edits: [{ file: 'main.tex', original: 'The main challenge is selection.', candidates: ['x'] }] }, files, settled, ['a', 'b'], new Set(['3']))
  assert.equal(next.changes.find((c) => c.id === '3')!.chosen, 0)
  assert.equal(next.problems.length, 6, next.problems.join('\n'))
})

test('发给 Codex 的内容：各版本的文字、已定与未定', () => {
  const list = [change('1', 'Airports matter.', { b: 'Airports shape cities.' }), { ...change('2', 'The effect is large.', { b: 'The effect is small.' }), chosen: 0, conflict: undefined }]
  const text = mergePrompt({ 'main.tex': O }, [{ id: 'a', name: '版本 3' }, { id: 'b', name: '版本 4' }], list, new Set(['2']), '')
  assert.match(text, /Versions: A = 版本 3; B = 版本 4\./)
  assert.match(text, /<difference id="1" file="main.tex" state="undecided">\n<common-source>\nAirports matter\.\n<\/common-source>\n<version id="A">same as common source<\/version>\n<version id="B">\nAirports shape cities\.\n<\/version>/)
  assert.match(text, /state="decided by the author: B"/)
  assert.match(text, /The author gave no request\.$/)
})
