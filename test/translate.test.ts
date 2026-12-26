import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Codex } from '../src/main/codex'
import { Translator } from '../src/main/translate'
import type { Translated } from '../src/shared/types'

const dir = mkdtempSync(join(tmpdir(), 'galley-translate-'))
after(() => rmSync(dir, { recursive: true, force: true }))

type Reply = (text: string, partial: (t: { text: string }) => void) => unknown
function make(reply: Reply, at = dir) {
  const asked: string[] = []
  const sent: Translated[] = []
  const codex = { thread: async () => 't', ask: async (_: string, { text }: { text: string }, _s: unknown, _e: unknown, _x: unknown, on: (t: { text: string }) => void) => (asked.push(text), reply(text, on)) } as unknown as Codex
  return { asked, sent, translator: new Translator(codex, at, () => ({ model: null, effort: null }), (t) => sent.push(t)) }
}
/** 逐句译成“译：…”。 */
const every = (text: string) => ({ sentences: [...text.matchAll(/^(\d+): (.*?)(?: \(⟦.*)?$/gm)].map(([, n, s]) => ({ number: Number(n), text: `译：${s}` })) })
const passage = (sentences: string[], ask = sentences.map((_, i) => i)) => ({ sentences, ask, terms: sentences.map(() => []) })
const told = (sent: Translated[]) => Object.fromEntries(sent.flatMap((t) => t.pairs))

test('译过的句子记在磁盘上，换一次启动也不再问', async () => {
  const a = make(every)
  await a.translator.translate('zh', [passage(['One.', 'Two.', 'Three.'], [0, 2])])
  assert.deepEqual(told(a.sent), { 'One.': '译：One.', 'Three.': '译：Three.' })
  // 不用译的一句只作上下文
  assert.match(a.asked[0], /^Translate into Simplified Chinese\.[\s\S]*1: One\.\n-: Two\.\n2: Three\./)
  const b = make(every)
  await b.translator.translate('zh', [passage(['One.', 'Three.'])])
  assert.deepEqual([b.asked, told(b.sent)], [[], { 'One.': '译：One.', 'Three.': '译：Three.' }])
  await b.translator.translate('ja', [passage(['One.'])])
  assert.equal(b.asked.length, 1)
  assert.equal(readFileSync(join(dir, 'zh.jsonl'), 'utf8').trim().split('\n').length, 2)
})

test('边译边给；公式对不上的再问一次', async () => {
  let round = 0
  const a = make((text, on) => {
    if (round++) return { sentences: [{ number: 1, text: '设 ⟦1⟧ 为零。' }] }
    on({ text: '{"sentences":[{"number":1,"text":"第一句。"},{"number":2,"te' })
    return { sentences: [{ number: 1, text: '第一句。' }, { number: 2, text: '设为零。' }] }
  }, join(dir, 'b'))
  await a.translator.translate('zh', [{ sentences: ['First.', 'Let ⟦1⟧ be zero.'], ask: [0, 1], terms: [[], ['x']] }])
  assert.deepEqual(a.sent.map((t) => t.pairs), [[['First.', '第一句。']], [['Let ⟦1⟧ be zero.', '设 ⟦1⟧ 为零。']]])
  assert.match(a.asked[0], /⟦1⟧ = x/)
  assert.match(a.asked[1], /-: First\.\n1: Let ⟦1⟧ be zero\./)
})

test('长的分成几份，同时最多译四份；出错时说出来，以后还能再译', async () => {
  let [now, most, fail] = [0, 0, true]
  const a = make(async (text) => {
    most = Math.max(most, ++now)
    await new Promise((r) => setTimeout(r, 5))
    now--
    if (fail) throw new Error('额度已用完')
    return every(text)
  }, join(dir, 'c'))
  const long = Array.from({ length: 12 }, (_, i) => passage([`${i} ${'word '.repeat(400)}end.`]))
  await assert.rejects(a.translator.translate('zh', long), /额度已用完/)
  fail = false
  await new Promise((r) => setTimeout(r, 60))
  await a.translator.translate('zh', long)
  assert.equal(most, 4)
  assert.equal(Object.keys(told(a.sent)).length, 12)
})

test('选中的几个字连同前后的文字一起问；同一处不问第二次', async () => {
  const a = make(() => ({ text: ' 岸 ' }), join(dir, 'd'))
  assert.equal(await a.translator.text('zh', 'bank', 'the river bank'), '岸')
  assert.equal(await a.translator.text('zh', 'bank', 'the river bank'), '岸')
  assert.equal(a.asked.length, 1)
  assert.match(a.asked[0], /<around>\nthe river bank\n<\/around>[\s\S]*<selected>\nbank\n<\/selected>/)
})

// 需要已登录的 Codex：ZHUPI_LIVE=1
test('翻译：真实 Codex 逐句译出，公式和编号都在', { skip: !process.env.ZHUPI_LIVE, timeout: 170000 }, async () => {
  const codex = new Codex(() => {})
  const sent: Translated[] = []
  const at = Date.now()
  let first = 0
  const translator = new Translator(codex, join(dir, 'live'), () => ({ model: null, effort: 'low' }), (t) => ((first ||= Date.now() - at), sent.push(t)))
  const some = [
    { sentences: ['2 Empirical design'], ask: [0], terms: [[]] },
    { sentences: ['The coefficient ⟦1⟧ in equation (1) measures the change in log prices for exposed homes relative to the unexposed homes.', 'The identifying assumption is that prices in the two groups would have moved in parallel in the absence of the opening.', 'We set ⟦1⟧ and ⟦2⟧, following Nelson [2004].'], ask: [0, 1, 2], terms: [['β'], [], ['γi = 0', 'δt = 1']] },
    { sentences: ['Table 1: Effect of the runway opening on log prices'], ask: [0], terms: [[]] }
  ]
  try {
    await translator.translate('zh', some)
    const all = told(sent)
    console.log(`[${first}ms, ${Date.now() - at}ms]`, some.flatMap((p) => p.sentences).map((s) => all[s]))
    assert.equal(Object.keys(all).length, 5)
    for (const [source, target] of Object.entries(all)) {
      assert.match(target, /[\u4e00-\u9fff]/)
      assert.deepEqual(target.match(/⟦\d+⟧/g)?.sort(), source.match(/⟦\d+⟧/g)?.sort())
    }
    assert.match(all['2 Empirical design'], /^2/)
    assert.match(all[some[2].sentences[0]], /^表 ?1/)
    const word = await translator.text('zh', 'exposed homes', some[1].sentences[0])
    console.log(word)
    assert.ok(/[\u4e00-\u9fff]/.test(word) && word.length < 14)
  } finally {
    codex.dispose()
  }
})
