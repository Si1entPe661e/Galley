// 上下紧挨着的两张图都大了一点：框叠着两三 pt，上面那张底下的字不能让下面那张盖住。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, saved, slow } from './driver.mjs'

const tex = readFileSync('test/fixtures/stack/main.tex', 'utf8')
const [north, south] = ['north', 'south'].map((k) => new RegExp(`\\\\includegraphics.*\\{${k}\\.pdf\\}`).exec(tex)[0])
const wider = (s) => s.replace('0.36', '0.378')

/** 各处换上的图：框在哪里，图里最上、最下的一笔在哪里（pt），缩到了多小；还有图注的顶边。 */
const seen = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector('.pane[data-side="new"]')
    const scale = Number(pane.dataset.scale)
    const tall = (e, host = e.closest('.page').getBoundingClientRect()) => [e.getBoundingClientRect().top - host.top, e.getBoundingClientRect().bottom - host.top].map((y) => y / scale)
    const crops = [...pane.querySelectorAll('.mark[data-change] .crop')].filter((e) => e.querySelector('canvas')).map((e) => {
      const x = e.querySelector('canvas')
      const { data } = x.getContext('2d').getImageData(0, 0, x.width, x.height)
      const rows = Array.from({ length: x.height }, (_, y) => y).filter((y) => { for (let i = y * x.width * 4; i < (y + 1) * x.width * 4; i += 4) if (data[i + 3] > 200 && data[i] + data[i + 1] + data[i + 2] < 300) return true })
      const [top, bottom] = tall(x)
      return { id: e.closest('[data-change]').dataset.change, box: tall(e), ink: [rows[0], rows.at(-1) + 1].map((y) => top + (y / x.height) * (bottom - top)), fit: x.parentElement.getBoundingClientRect().width / scale / parseFloat(x.parentElement.style.aspectRatio) }
    })
    const caption = [...pane.querySelectorAll('.textLayer span')].find((e) => /by half of the street/.test(e.textContent))
    return { crops, caption: caption && tall(caption)[0] }
  })

test('上下紧挨着的两张图都大了一点', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ fixture: 'stack' })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: [north, south].map((original) => ({ annotations: [], file: 'main.tex', original, candidates: [wider(original)] })), replies: [] }))
    await page.locator('.dock textarea').fill('放大一点')
    await page.locator('.dock .primary').click()
    let v
    for (let i = 0; i < 300 * slow; i++) {
      try { v = saved(ui).versions[1] } catch {}
      if (v?.status === 'ready' && !v.building) break
      await page.waitForTimeout(200)
    }
    assert.equal(v?.status, 'ready')
    assert.ok(!v.building)
    assert.equal(v.buildError, undefined)
    const [up, down] = [north, south].map((s) => v.changes.find((c) => c.original.trim() === s).id)
    await page.locator('.toolbar [role=radio]').nth(1).click()
    // 图画好、页面让开以后，连着两次都一样才算
    let now, last
    for (let i = 0; i < 100 * slow; i++) {
      now = await seen(page)
      if (now.caption && now.crops.length === 2 && now.crops.every((c) => c.ink[0]) && JSON.stringify(now) === last) break
      last = JSON.stringify(now)
      await page.waitForTimeout(400)
    }
    await ui.shot('stack-after')
    const [a, b] = [up, down].map((id) => now.crops.find((c) => c.id === id))
    assert.ok(a && b, '两张都在原处换上')
    for (const { fit } of [a, b]) assert.ok(fit > 0.97, `缩小到了 ${fit}`)
    // 后画的一块连同它的白底盖在先画的上面
    assert.ok(b.box[0] >= a.ink[1] - 0.5, `上面的图印到 ${a.ink[1]}，下面的一块从 ${b.box[0]} 盖起`)
    assert.ok(b.ink[0] >= a.ink[1], '两张图的字没有叠在一起')
    assert.ok(now.caption >= b.ink[1], `图注在 ${now.caption}，下面的图印到 ${b.ink[1]}`)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
