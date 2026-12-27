import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drafted, editPrompt, pickSources } from '../src/main/prompt'
import { partial } from '../src/shared/partial'
import type { Annotation } from '../src/shared/types'

test('写到任何一处都能读出已有的部分', () => {
  const whole = { edits: [{ annotations: [1, 12], candidates: ['A \\emph{b} "c"\n中文 \\\\', ''], file: 'a.tex', original: 'x, {y]' }], replies: [{ annotation: 2, text: 'Yes.' }] }
  for (const text of [JSON.stringify(whole), JSON.stringify(whole, null, 2), JSON.stringify(whole).replace('中', '\\u4e2d')]) {
    let last = 0
    for (let i = 1; i <= text.length; i++) {
      const got = partial(text.slice(0, i))
      assert.ok(got, text.slice(0, i))
      const e = got.edits?.[0]
      assert.ok((e?.annotations ?? []).every((n: number, k: number) => n === [1, 12][k]), text.slice(0, i))
      const c = e?.candidates?.[0] ?? ''
      assert.ok(whole.edits[0].candidates[0].startsWith(c), text.slice(0, i))
      assert.ok(c.length >= last, `不倒退：${text.slice(0, i)}`)
      last = c.length
    }
    assert.deepEqual(partial(text), whole)
  }
  assert.equal(partial('Let me look'), null)
})

test('草稿对应到批注：正在写的显示最新方案，写完的显示第一个', () => {
  const request = [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as Annotation[]
  const text = '{"edits":[{"annotations":[1,2],"candidates":["One","Two"],"file":"f","original":"o"},{"annotations":[3],"candidates":["Three","Fo'
  assert.deepEqual(drafted(partial(text), request), { a: 'One', b: 'One', c: 'Fo' })
  assert.deepEqual(drafted(partial(`${text}ur"]}],"replies":[]}`), request), { a: 'One', b: 'One', c: 'Three' })
  assert.deepEqual(drafted(null, request), {})
})

test('针对全文的要求：不附批注，所有文件都给，草稿按先后列出', () => {
  const big = { 'main.tex': 'a'.repeat(300_000), 'tables/a.tex': 'b'.repeat(200_000) }
  assert.deepEqual(Object.keys(pickSources(big, 'main.tex', [])), Object.keys(big))
  assert.deepEqual(Object.keys(pickSources(big, 'main.tex', [{ file: 'main.tex', line: 1 }])), ['main.tex'])
  const prompt = editPrompt({ 'main.tex': 'x' }, [], [], '表格换成英文', [])
  assert.match(prompt, /<request scope="whole document">\n表格换成英文\n<\/request>/)
  assert.doesNotMatch(prompt, /<annotation|every annotation/)
  assert.deepEqual(drafted({ edits: [{ annotations: [], file: 'f', original: 'o', candidates: ['One'] }, { annotations: [], file: 'f', original: 'p', candidates: ['Tw'] }] }, []), { '#1': 'One', '#2': 'Tw' })
})

test('只是划掉的，只要一种删法；自己或组写了要求的，照选的数', () => {
  const cut = { id: 'a', kind: 'text', pen: 'strike', quote: 'old words', comment: '', draws: 3, rects: [], pageSize: [600, 800], createdAt: 1 } as unknown as Annotation
  const asks = (a: Annotation, comment?: string) => editPrompt({ 'main.tex': 'x' }, [a], [null], '更简短', [], [], '', comment === undefined ? [] : [{ id: 'g', name: '', letter: 'A', comment, notes: ['a'] }]).match(/versions: \d+\ncomment: .*/)![0]
  assert.equal(asks(cut), 'versions: 1\ncomment: delete “old words”')
  assert.equal(asks(cut, ''), 'versions: 1\ncomment: delete “old words”')
  assert.equal(asks(cut, '语气一致'), 'versions: 3\ncomment: follow the group request')
  assert.equal(asks({ ...cut, comment: '换个说法' }), 'versions: 3\ncomment: 换个说法')
})
