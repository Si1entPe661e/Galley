import assert from 'node:assert/strict'
import { test } from 'node:test'
import { above, flattened, inside } from '../src/shared/layers.ts'
import type { Change } from '../src/shared/types.ts'

let n = 0
/** 在 text 里把 was 换成 to。 */
const edit = (text: string, was: string, to: string, more: Partial<Change> = {}): Change => ({ id: `c${++n}`, annotationIds: [], file: 'document.txt', offset: text.indexOf(was), original: was, candidates: [to], chosen: 0, seen: false, rolling: 0, ...more })
const apply = (text: string, changes: Change[]) =>
  [...changes].reverse().sort((a, b) => b.offset - a.offset).reduce((s, c) => {
    assert.ok(s.startsWith(c.original, c.offset), `${c.offset} ${c.original}`)
    return s.slice(0, c.offset) + (c.candidates[c.chosen] ?? c.original) + s.slice(c.offset + c.original.length)
  }, text)

test('同一句改了两次：原文是最早印着的那句', () => {
  const a = 'One. Two two. Three.'
  const first = [edit(a, 'Two two.', 'Second.')]
  const b = apply(a, first)
  const second = [edit(b, 'Second.', 'Number two.'), edit(b, 'Three.', '3.')]
  const net = flattened([first, second])
  assert.deepEqual(net.map((c) => [c.offset, c.original, c.candidates[0]]), [[5, 'Two two.', 'Number two.'], [14, 'Three.', '3.']])
  assert.equal(apply(a, net), apply(b, second))
  // 改回原样的不再盖字
  assert.deepEqual(flattened([first, [edit(b, 'Second.', 'Two two.')]]), [])
})

test('只改了先前那处的一部分：连着剩下的字一起重排，别处不动', () => {
  const a = 'Start. Old old old. End.'
  const first = [edit(a, 'Old old old.', 'New one. New two. New three.')]
  const b = apply(a, first)
  const changes = [edit(b, 'New one.', 'First.'), edit(b, 'New three.', 'Last.'), edit(b, 'End.', 'Bye.')]
  const [x, y, z] = above([first], changes)
  assert.deepEqual([x.over, y.over, z.over], [true, true, false])
  assert.equal(x.at.original, 'Old old old.')
  // 标出来时，同一处里别的修改算已经改好
  assert.deepEqual([x.look.original, x.look.candidates[0]], ['New one. New two. Last.', 'First. New two. Last.'])
  assert.deepEqual([y.look.original, y.look.candidates[0]], ['First. New two. New three.', 'First. New two. Last.'])
  assert.ok(inside(x.at, y.at) && inside(y.at, x.at))
  assert.deepEqual([z.at.offset, z.at.original, z.look.original], [a.indexOf('End.'), 'End.', 'End.'])
})

test('随意叠几层，合成一层换上去都和最后一样，互不重叠', () => {
  let seed = 7
  const rand = (k: number) => (seed = (seed * 48271) % 2147483647) % k
  for (let round = 0; round < 400; round++) {
    const base = Array.from({ length: 12 }, (_, i) => `s${i}.`).join(' ')
    let text = base
    const layers: Change[][] = []
    for (let l = 0; l < 1 + rand(4); l++) {
      const layer: Change[] = []
      for (let at = rand(8); at < text.length; ) {
        const size = rand(9)
        const original = text.slice(at, at + size)
        layer.push({ ...edit(text, '', ''), offset: at, original, candidates: ['x'.repeat(rand(3)) + (rand(3) ? `<${l}${at}>` : ''), original], chosen: rand(6) ? 0 : rand(2) ? 1 : -1 })
        at += size + 1 + rand(14)
      }
      if (l && rand(2)) {
        // 每一处单看，换上去也是最后的样子里它那一段
        for (const { at, look } of above(layers, layer)) assert.ok(base.startsWith(at.original, at.offset), `${round}`)
        const whole = apply(text, layer)
        for (const { look, over } of above(layers, layer)) if (over) assert.ok(whole.includes(look.candidates[look.chosen] ?? look.original), `${round}`)
      }
      layers.push(layer)
      text = apply(text, layer)
    }
    const net = flattened(layers)
    assert.equal(apply(base, net), text, `${round}`)
    net.slice(1).forEach((c, i) => assert.ok(net[i].offset + net[i].original.length <= c.offset, `${round}`))
  }
})
