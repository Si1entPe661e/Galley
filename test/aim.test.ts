import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Trail, heading, holds, union, wider } from '../src/renderer/aim'
import { isThrifty, translatorOf } from '../src/shared/models'
import type { ModelInfo } from '../src/shared/types'

const box = { left: 300, top: 100, right: 400, bottom: 300 }

test('朝着框走：正着、斜着都算，离得远时容许偏一些；背着走、走偏了、没有动都不算', () => {
  assert.ok(heading({ x: 100, y: 200 }, { x: 130, y: 200 }, box))
  assert.ok(heading({ x: 100, y: 40 }, { x: 120, y: 55 }, box))
  assert.ok(heading({ x: 350, y: 500 }, { x: 350, y: 470 }, box))
  // 差一点碰到
  assert.ok(heading({ x: 100, y: 320 }, { x: 130, y: 320 }, box))
  assert.ok(!heading({ x: 130, y: 200 }, { x: 100, y: 200 }, box))
  assert.ok(!heading({ x: 100, y: 200 }, { x: 130, y: 260 }, box))
  assert.ok(!heading({ x: 100, y: 700 }, { x: 130, y: 700 }, box))
  assert.ok(!heading({ x: 100, y: 200 }, { x: 101, y: 200 }, box))
})

test('只看刚走过的一小段：先前朝着它、后来转了向，就不算了', () => {
  const trail = new Trail()
  for (let i = 0; i < 10; i++) trail.add(100 + i * 10, 200, i * 16)
  assert.ok(trail.toward(box))
  for (let i = 0; i < 10; i++) trail.add(190, 200 + i * 20, 160 + i * 16)
  assert.ok(!trail.toward(box))
})

test('框的加宽、合并与是否在里面', () => {
  assert.deepEqual(wider(box, 10), { left: 290, top: 90, right: 410, bottom: 310 })
  assert.deepEqual(union([box, { left: 0, top: 150, right: 10, bottom: 400 }]), { left: 0, top: 100, right: 400, bottom: 400 })
  assert.ok(holds(box, { x: 300, y: 300 }) && !holds(box, { x: 299, y: 300 }))
})

test('翻译用便宜的模型：看说明或名字；设置里选了别的就用那个，没有便宜的就和修改用同一个', () => {
  const model = (id: string, about = ''): ModelInfo => ({ id, name: id, thrifty: isThrifty(id, about), efforts: ['low'], defaultEffort: 'low', isDefault: false })
  const all = [model('gpt-6.1-sol', 'Frontier model'), model('gpt-6-astra', 'Fast and affordable model for easier tasks.'), model('gpt-6-luna')]
  assert.deepEqual(all.map((m) => m.thrifty), [false, true, true])
  assert.equal(translatorOf(all, { model: 'gpt-6.1-sol' }), 'gpt-6-astra')
  assert.equal(translatorOf(all, { model: 'gpt-6.1-sol', translator: 'gpt-6.1-sol' }), 'gpt-6.1-sol')
  // 选过的已经没有了
  assert.equal(translatorOf(all, { model: null, translator: 'gpt-4' }), 'gpt-6-astra')
  assert.equal(translatorOf(all.slice(0, 1), { model: null }), null)
  assert.ok(['gpt-5-mini', 'gpt-4.1-nano', 'claude-haiku-4'].every((id) => isThrifty(id)))
  assert.ok(!['gemini-3-pro', 'gpt-6-terra', 'minimax'].some((id) => isThrifty(id)))
})
