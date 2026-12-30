import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mentioned, paperName, picking, split, suggest, typing } from '../src/shared/mention'
import type { Skill } from '../src/shared/types'

test('光标处的 @：邮箱不算，遇到空格结束', () => {
  assert.deepEqual(typing('按@hum', 5), { from: 1, query: 'hum' })
  assert.deepEqual(typing('@', 1), { from: 0, query: '' })
  assert.deepEqual(typing('see @a/b.te', 11), { from: 4, query: 'a/b.te' })
  assert.deepEqual(typing('@one @two', 4), { from: 0, query: 'one' })
  for (const [text, at] of [['me@utexas', 9], ['@done then', 10], ['plain', 5], ['@x', 0]] as const) assert.equal(typing(text, at), null, text)
})

test('找出引用的名称：取最长的，后面可以直接接中文或标点', () => {
  const names = ['humanizer', 'humanizer-zh', 'main.tex', 'notes/my draft.md', 'doc:doc']
  assert.deepEqual(mentioned('@humanizer-zh改一下，再参考@notes/my draft.md，和 @main.tex.', names), ['humanizer-zh', 'notes/my draft.md', 'main.tex'])
  assert.deepEqual(mentioned('@humanizer @humanizer @doc:doc', names), ['humanizer', 'doc:doc'])
  assert.deepEqual(mentioned('@humanizers a@main.tex @article @humanizer-x', names), [])
})

test('候选：停用的和重名的不出现，开头对得上的在前', () => {
  const skill = (name: string, enabled = true, path = name): Skill => ({ name, description: '', path, scope: 'user', enabled })
  const skills = [skill('academic-humanizer'), skill('dehumanize'), skill('humanizer'), skill('humanizer', true, 'again'), skill('humanizer-off', false)]
  const files = ['main.tex', 'sections/human.tex', 'human/data.csv']
  const got = suggest('hum', skills, files)
  assert.deepEqual(got.skills.map((s) => s.name), ['humanizer', 'academic-humanizer', 'dehumanize'])
  assert.deepEqual(got.files, ['sections/human.tex'])
  assert.deepEqual(suggest('human/', skills, files).files, ['human/data.csv'])
})

test('别的论文：挑批注时认得出是哪一篇，名称里可以有空格', () => {
  const papers = ['Smith.pdf', 'my refs/Smith 2019.pdf']
  assert.deepEqual(picking('像@Smith.pdf#', 12, papers), { from: 1, paper: 'Smith.pdf', query: '' })
  assert.deepEqual(picking('@my refs/Smith 2019.pdf#12', 26, papers), { from: 0, paper: 'my refs/Smith 2019.pdf', query: '12' })
  for (const [text, at] of [['@Smith.pdf', 10], ['@Smith.pdf#1 ', 13], ['@Other.pdf#1', 12], ['a@Smith.pdf#1', 13]] as const) assert.equal(picking(text, at, papers), null, text)
  // 引用了批注的不算引用整篇
  assert.deepEqual(mentioned('@Smith.pdf#1b、@Smith.pdf#12 和 @Smith.pdf', ['Smith.pdf', 'Smith.pdf#1', 'Smith.pdf#1b', 'Smith.pdf#12']), ['Smith.pdf#1b', 'Smith.pdf#12', 'Smith.pdf'])
  assert.deepEqual(split('像@Smith.pdf#1那样，@Smith.pdf#3', ['Smith.pdf#1']), [{ text: '像' }, { text: '@Smith.pdf#1', name: 'Smith.pdf#1' }, { text: '那样，@Smith.pdf#3' }])
})

test('别的论文怎么称呼：项目里的写相对路径，同名的往前加文件夹，已经列出的不再算文件', () => {
  const taken = (...names: string[]) => (name: string) => names.includes(name)
  assert.equal(paperName('/me/paper/refs/a.pdf', '/me/paper', taken('refs/a.pdf')), 'refs/a.pdf')
  assert.equal(paperName('/me/lib/a.pdf', '/me/paper', taken()), 'a.pdf')
  assert.equal(paperName('/me/lib/a.pdf', '/me/paper', taken('a.pdf', 'lib/a.pdf')), 'me/lib/a.pdf')
  const got = suggest('a', [], ['refs/a.pdf', 'a.tex'], ['refs/a.pdf'])
  assert.deepEqual([got.papers, got.files], [['refs/a.pdf'], ['a.tex']])
})
