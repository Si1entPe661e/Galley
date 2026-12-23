import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mentioned, suggest, typing } from '../src/shared/mention'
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
