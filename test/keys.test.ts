import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setLanguage } from '../src/shared/i18n'
import { commands, glyphs, shortcuts } from '../src/shared/shortcuts'

test('快捷键互不重复，也不占用系统和编辑菜单的键', () => {
  const sorted = (k: string) => k.split('+').sort().join('+')
  const used = Object.values(commands()).flatMap((c) => (c.keys ? [sorted(c.keys)] : []))
  assert.equal(new Set(used).size, used.length)
  const taken = ['Cmd+Q', 'Cmd+W', 'Cmd+H', 'Alt+Cmd+H', 'Cmd+M', 'Cmd+X', 'Cmd+C', 'Cmd+V', 'Cmd+A', 'Ctrl+Cmd+F', 'Cmd+Tab', 'Cmd+Space'].map(sorted)
  assert.deepEqual(used.filter((k) => taken.includes(k)), [])
})

test('列表包含菜单里的每一个快捷键，修饰键按系统顺序写', () => {
  assert.deepEqual(['Cmd+/', 'Shift+Cmd+R', 'Alt+Cmd+Up', 'Ctrl+Cmd+S', 'Cmd+Return'].map((k) => glyphs(k).join('')), ['⌘/', '⇧⌘R', '⌥⌘↑', '⌃⌘S', '⌘↩'])
  for (const language of ['en', 'zh', 'zh-Hant'] as const) {
    setLanguage(language)
    const rows = shortcuts(true).flat().flatMap((g) => g.rows)
    const listed = rows.flatMap((r) => r.keys.map((k) => k.join('')))
    assert.equal(new Set(listed).size, listed.length)
    for (const c of Object.values(commands())) if (c.keys) assert.ok(listed.includes(glyphs(c.keys).join('')), c.label)
    assert.ok(rows.every((r) => r.label && !r.label.includes('…')))
  }
  setLanguage(undefined)
  // 没有选母语时，不列出翻译
  assert.deepEqual(shortcuts(true).flat().flatMap((g) => g.rows).length - shortcuts().flat().flatMap((g) => g.rows).length, 1)
})
