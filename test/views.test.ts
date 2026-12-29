import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Mode, get, goRound, goVersion, modeOf, scopesOf, set } from '../src/renderer/state'
import { versionLines } from '../src/renderer/versionLines'
import { graph, rowsOf } from '../src/shared/tree'
import type { Doc, Version } from '../src/shared/types'

const version = (id: string, parentId: string | null) => ({ id, parentId, name: '', origin: 'edit', status: 'ready', changes: [], request: [], replies: [] } as Partial<Version>) as Version
const fan = (n: number) => [version('0', null), ...Array.from({ length: n }, (_, i) => version(String(i + 1), '0'))]
const y = (i: number) => 20 + 40 * i

test('同一版分出许多支，名字和时间仍有地方，拉宽后能再分开', () => {
  for (const n of [11, 14, 100]) {
    const list = fan(n)
    const tree = graph(list, rowsOf(list, String(n), new Set()))
    for (const width of [208, 248, 400, 560]) {
      const { indent, x } = versionLines(tree, width, y, new Set())
      assert.ok(width - indent >= 156, `${width} - ${indent}`)
      for (const i of list.keys()) assert.ok(x(i) >= 16 && x(i) <= indent - 15)
      if (width === 560 && n === 11) assert.equal(new Set(list.map((_, i) => x(i))).size, n)
    }
  }
})

test('捆在一起的线从点旁经过，只点亮通往当前版本的那一支', () => {
  const list = fan(15)
  const tree = graph(list, rowsOf(list, '14', new Set()))
  const { x, lines } = versionLines(tree, 248, y, new Set(['0', '14']))
  assert.equal(x(13), x(14))
  assert.equal(x(14), x(15))
  const lit = lines.filter((l) => l.on)
  assert.equal(lit.length, 1)
  assert.ok(lit[0].d.startsWith(`M${x(0)} ${y(0)}`))
  assert.ok(lit[0].d.endsWith(`H${x(14)}`))
  assert.ok(lit[0].d.includes(` ${y(14)}`))
})

Object.assign(globalThis, { window: { api: { compare: async () => [{ id: 'combined', from: [['c']] }] } } })

for (const mode of ['old', 'new', 'split'] as Mode[]) for (const preview of mode === 'old' ? [false] : [false, true]) {
  test(`来回切换修改范围，仍在原来的视图 ${mode}，预览 ${preview}`, async () => {
    const last = version('c', 'b')
    if (mode === 'old') {
      last.origin = 'import'
      last.changes = [{ id: 'added' }] as Version['changes']
    }
    const doc = { id: 'paper', current: 'c', versions: [version('a', null), version('b', 'a'), last] } as Doc
    const [key] = scopesOf(doc)
    const view = (parent: string) => {
      const s = get()
      assert.equal(s.doc?.current, 'c')
      assert.equal(s.doc.versions.at(-1)?.parentId, parent)
      return [modeOf(s), s.preview, s.zoom, s.linked]
    }
    set({ doc, saved: doc, compare: null, mode, preview, zoom: 1.3, linked: false })
    await goRound(key)
    const together = view('a')
    set({ mode, preview })
    await goVersion(doc.current)
    const expected = [mode, preview, 1.3, false]
    assert.deepEqual([together, view('b')], [expected, expected])
  })
}

test('提交失败，整体要求放回原稿，保留等待时新写的字', async () => {
  const { submit, saveWords } = await import('../src/renderer/state')
  const v = version('a', null)
  v.annotations = []
  const doc = { id: 'paper', current: v.id, versions: [v] } as Doc
  set({ doc, saved: doc, compare: null })
  set({ overall: 'Shorten it' })
  const words: string[] = []
  Object.assign(window, { setTimeout: () => 0 })
  Object.assign(window.api, {
    submit: async () => {
      set({ overall: 'Keep the examples' })
      throw new Error('offline')
    },
    setSettings: async (s: any) => words.push(s.overall.paper)
  })
  await submit(false)
  await saveWords()
  assert.equal(get().overall, 'Shorten it\nKeep the examples')
  assert.deepEqual(words, [get().overall])
})
