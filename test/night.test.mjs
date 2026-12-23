import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, slow } from './driver.mjs'

/** 一页 PDF：左边一张照片样的图，右边一张白底图，下方一块黑、一块黄。 */
function pdf() {
  const image = (f) => {
    const px = Buffer.alloc(64 * 64 * 3)
    for (let i = 0; i < 64 * 64; i++) px.set(f(i % 64, Math.floor(i / 64)), i * 3)
    return px
  }
  const photo = image((x, y) => [60 + 2 * x, 90 + y, 200 - x])
  const plot = image((x, y) => (x === 32 || y === 32 ? [0, 0, 0] : [255, 255, 255]))
  const draw = Buffer.from('q 200 0 0 200 50 300 cm /A Do Q q 200 0 0 200 300 300 cm /B Do Q 0 g 50 50 100 100 re f 1 1 0 rg 200 50 100 100 re f')
  const xobject = (d) => [Buffer.from(`<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${d.length} >>\nstream\n`), d, Buffer.from('\nendstream')]
  const objects = [
    [Buffer.from('<< /Type /Catalog /Pages 2 0 R >>')],
    [Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
    [Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 550 550] /Contents 4 0 R /Resources << /XObject << /A 5 0 R /B 6 0 R >> >> >>')],
    [Buffer.from(`<< /Length ${draw.length} >>\nstream\n`), draw, Buffer.from('\nendstream')],
    xobject(photo),
    xobject(plot)
  ]
  let out = Buffer.from('%PDF-1.4\n')
  const at = []
  objects.forEach((o, i) => {
    at.push(out.length)
    out = Buffer.concat([out, Buffer.from(`${i + 1} 0 obj\n`), ...o, Buffer.from('\nendobj\n')])
  })
  const xref = `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF`
  return Buffer.concat([out, Buffer.from(xref)])
}

test('深色模式反转 PDF：照片不反转，切换外观即时重画', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ scheme: 'dark', prepare: (r) => writeFileSync(join(r, 'main.pdf'), pdf()) })
  const { page } = ui
  /** 页面坐标（左下为原点，单位 pt）处的颜色。 */
  const pixels = () =>
    page.evaluate(() => {
      const c = document.querySelector('.page-canvas > canvas')
      const at = (x, y) => [...c.getContext('2d').getImageData((x / 550) * c.width, (1 - y / 550) * c.height, 1, 1).data].slice(0, 3)
      return { paper: at(20, 20), photo: at(150, 400), plot: at(350, 350), line: at(401, 350), black: at(100, 100), yellow: at(250, 100) }
    })
  const near = (a, b, d = 3) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= d), `${a} ≠ ${b}`)
  try {
    await page.locator('.page-canvas > canvas').waitFor()
    const dark = await pixels()
    assert.equal(await page.locator('.page').first().evaluate((e) => getComputedStyle(e).backgroundColor), `rgb(${dark.paper.join(', ')})`, '未画好时的底色与纸面相同')
    near(dark.paper, [38, 38, 38], 0)
    near(dark.plot, [38, 38, 38], 0)
    near(dark.black, [215, 215, 215], 1)
    assert.ok(dark.line[0] > 120, `${dark.line}`)
    assert.ok(dark.yellow[2] < 40 && dark.yellow[0] > 90 && dark.yellow[0] < 180, `${dark.yellow}`)

    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForFunction(() => document.querySelector('.page-canvas > canvas').getContext('2d').getImageData(5, 5, 1, 1).data[0] === 255)
    const light = await pixels()
    near(light.black, [0, 0, 0], 0)
    near(light.yellow, [255, 255, 0], 30)
    near(dark.photo, light.photo.map((v) => v * 0.83), 3)
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(() => document.querySelector('.page-canvas > canvas').getContext('2d').getImageData(5, 5, 1, 1).data[0] === 38)
    assert.deepEqual(await pixels(), dark)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
