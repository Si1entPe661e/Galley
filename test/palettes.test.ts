import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PALETTES, PAPERS, backdropOf, paletteOf, variablesOf } from '../src/shared/palettes'
import { HUES } from '../src/shared/people'

const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

test('每种配色深浅两套都看得清', () => {
  const low: string[] = []
  for (const p of PALETTES)
    for (const mode of ['light', 'dark'] as const) {
      const c = p[mode]
      const need = (what: string, a: string, b: string, least: number) => contrast(a, b) < least && low.push(`${p.id} ${mode} ${what} ${contrast(a, b).toFixed(2)}`)
      for (const under of ['bg', 'panel'] as const) need(`text/${under}`, c.text, c[under], 6)
      if (p === PALETTES[0]) continue
      for (const k of ['blue', 'green', 'orange', 'red'] as const) need(`${k}/panel`, c[k], c.panel, 3)
      if (c.paper && c.ink) need('ink/paper', c.ink, c.paper, 6)
    }
  for (const p of PAPERS) {
    if (contrast(p.light, '#000000') < 14) low.push(`${p.id} light`)
    if (contrast(p.dark, p.ink) < 8) low.push(`${p.id} dark`)
  }
  assert.deepEqual(low, [])
})

test('头像的字在圆里、圆在底色和纸上都看得清', () => {
  const low: string[] = []
  for (const [i, mode] of (['light', 'dark'] as const).entries())
    for (const hue of HUES.map((h) => h[i])) {
      if (contrast(hue, ['#ffffff', '#1c1c1e'][i]) < 4.5) low.push(`${mode} ${hue}`)
      for (const under of [...PALETTES.flatMap(({ [mode]: c }) => [c.bg, c.panel, c.paper ?? c.bg]), ...PAPERS.map((p) => p[mode])]) if (contrast(hue, under) < 3) low.push(`${mode} ${hue} ${under}`)
    }
  assert.deepEqual(low, [])
})

test('次要的字在底色和选中的行上都看得清', () => {
  const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const over = (a: string, b: string, percent: number) => '#' + channels(a).map((v, i) => Math.round((v * percent + channels(b)[i] * (100 - percent)) / 100).toString(16).padStart(2, '0')).join('')
  const low: string[] = []
  for (const p of PALETTES.slice(1)) {
    const shares = (name: string) => [...variablesOf(p.id)[name].matchAll(/(\d+)%/g)].map((m) => Number(m[1]))
    for (const [i, mode] of (['light', 'dark'] as const).entries()) {
      const c = p[mode]
      const plain = shares('--label-2')[i]
      for (const under of [c.bg, c.panel]) if (contrast(over(c.text, under, plain), under) < 4.5) low.push(`${p.id} ${mode} ${under}`)
      const row = over(c.text, c.panel, shares('--fill-2')[i])
      if (contrast(over(c.text, row, shares('--label-picked')[i]), row) < 4.5) low.push(`${p.id} ${mode} picked`)
    }
  }
  assert.deepEqual(low, [])
})

test('默认配色不改样式表；不认识的当作默认', () => {
  assert.deepEqual(variablesOf(undefined), {})
  assert.deepEqual(variablesOf('galley'), {})
  assert.deepEqual(variablesOf('galley', 'green'), { '--paper': 'light-dark(#eaf6eb, #1c2a20)', '--ink': 'light-dark(#000, #cadccd)' })
  assert.equal(variablesOf('nord', 'green')['--paper'], 'light-dark(#eaf6eb, #1c2a20)', '纸张不随主题变')
  assert.equal(paletteOf('没有这种'), PALETTES[0])
  assert.equal(backdropOf('tokyo-night', true), '#1a1b26')
  assert.equal(new Set(PALETTES.map((p) => p.id)).size, PALETTES.length)
})
