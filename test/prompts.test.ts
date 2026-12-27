import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PROMPTS, type PromptKey, promptOf } from '../src/shared/prompts'

const keys = Object.keys(PROMPTS) as PromptKey[]

test('自带的提示词：讲到了答复的格式，写着的空都填得上', () => {
  for (const key of keys) {
    const { text, told, blanks } = PROMPTS[key]
    assert.match(text, told, key)
    assert.equal(text, text.trim())
    assert.deepEqual([...new Set([...text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]))], blanks, key)
    const out = promptOf({}, key, Object.fromEntries(blanks.map((b) => [b, 'X'])))
    assert.doesNotMatch(out, /[{}]|undefined/, key)
    assert.equal(promptOf({ [key]: ' \n' }, key), promptOf({}, key), '空着就用自带的')
  }
})

test('改过的提示词：整份换掉；没写答复格式时补在后面，写了就不补', () => {
  for (const key of keys) {
    const { rest, told, text } = PROMPTS[key]
    assert.equal(promptOf({ [key]: '改得简洁些\n' }, key), `改得简洁些\n\n${rest}`)
    assert.match(rest, told, key)
    const own = `${text}\n- 少用被动句。`
    assert.equal(promptOf({ [key]: own }, key), own)
  }
})

test('填空：大小写、下划线都认；别的花括号不动', () => {
  const fill = (rerollPrompt: string) => promptOf({ rerollPrompt }, 'rerollPrompt', { count: 3 })
  assert.equal(fill('{count} {Count} { count } \\textbf{count} {counts} {constructor} \\cite{a}'), '3 3 3 \\textbf3 {counts} {constructor} \\cite{a}')
  assert.equal(promptOf({ translatePrompt: '⟦ {source_language} {TARGET-LANGUAGE}' }, 'translatePrompt', { 'source language': 'French', 'target language': 'Thai' }), '⟦ French Thai')
})
