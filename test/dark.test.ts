import assert from 'node:assert/strict'
import { test } from 'node:test'

globalThis.matchMedia ??= (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as any
const { invert } = await import('../src/renderer/dark')

const hex = (s: string) => (0xff000000 | (parseInt(s.slice(5, 7), 16) << 16) | (parseInt(s.slice(3, 5), 16) << 8) | parseInt(s.slice(1, 3), 16)) >>> 0
const rgb = (p: number) => [p & 255, (p >> 8) & 255, (p >> 16) & 255]
const lum = (p: number) => {
  const [r, g, b] = rgb(p).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const hue = ([r, g, b]: number[]) => (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI

test('深色 PDF：白纸变深灰，黑字变浅灰，灰阶顺序反转', () => {
  assert.deepEqual(rgb(invert(hex('#ffffff'))), [0x26, 0x26, 0x26])
  assert.deepEqual(rgb(invert(hex('#000000'))), [0xd7, 0xd7, 0xd7])
  let last = 256
  for (let v = 0; v < 256; v++) {
    const c = rgb(invert((0xff000000 | (v * 0x010101)) >>> 0))
    assert.ok(Math.max(...c) - Math.min(...c) <= 1, '灰仍是灰')
    assert.ok(c[0] <= last)
    last = c[0]
  }
})

test('深色 PDF：任何颜色都不超过亮度上限，色相基本不变', () => {
  const max = lum(hex('#d7d7d7'))
  for (let r = 0; r < 256; r += 15)
    for (let g = 0; g < 256; g += 15)
      for (let b = 0; b < 256; b += 15) {
        const p = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0
        const y = lum(invert(p))
        assert.ok(y <= max + 0.004, `${[r, g, b]} → ${rgb(invert(p))}`)
        if (Math.max(r, g, b) - Math.min(r, g, b) > 150) assert.ok(y < 0.42, `鲜艳颜色 ${[r, g, b]} → ${rgb(invert(p))} ${y}`)
      }
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(invert(hex(a))), lum(invert(hex(b)))].sort((p, q) => q - p)
    return (x + 0.05) / (y + 0.05)
  }
  for (const c of ['#ff7f0e', '#00ff00', '#ffff00', '#00ffff', '#ff0000', '#0000ff', '#008000']) assert.ok(ratio(c, '#ffffff') > 2.5, `${c} 在纸面上 ${ratio(c, '#ffffff')}`)
  for (const c of ['#ffff00', '#ffffb3', '#00ffff', '#dfe0ff']) assert.ok(ratio(c, '#000000') > 3, `黑字在 ${c} 上 ${ratio(c, '#000000')}`)
  for (const c of ['#c00000', '#008000', '#1f77b4', '#ff7f0e', '#800080']) {
    const d = Math.abs(hue(rgb(hex(c))) - hue(rgb(invert(hex(c)))))
    assert.ok(Math.min(d, 360 - d) < 30, `${c} → ${rgb(invert(hex(c)))} ${d}`)
  }
})
