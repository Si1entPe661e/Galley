// 同一段里改了两处，其中一处另起一段：段末的粗体自成一行，旧稿的那一行也要一起换掉，不能印两遍。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, saved, slow } from './driver.mjs'

const tex = readFileSync('test/fixtures/parted/main.tex', 'utf8')
const said = (from) => tex.slice(tex.indexOf(from), tex.indexOf('. ', tex.indexOf(from)) + 1)
const [note, gone, split] = ['As such, a late boat', 'In this paper, we follow', 'We find that shopkeepers'].map(said)
const EDITS = { 加了注释: [[note, `${note} % TODO: cite\n`], [split, `\n\n${split}`]], 删了一句: [[gone, ''], [split, `\n\n${split}`]] }

/** 修改后的页面上看得见的字：没有被图盖住的旧字，和换上的图里的字。 */
const visible = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector('.pane[data-side="new"]')
    const crops = [...pane.querySelectorAll('.mark .crop')].map((e) => e.getBoundingClientRect())
    const under = (r) => crops.some((c) => r.left + r.width / 2 > c.left && r.left + r.width / 2 < c.right && r.top + r.height / 2 > c.top && r.top + r.height / 2 < c.bottom)
    const old = [...pane.querySelectorAll('.textLayer span')].filter((e) => !e.children.length && !under(e.getBoundingClientRect()))
    return { crops: crops.length, text: [...old, ...pane.querySelectorAll('.print span')].map((e) => e.textContent).join(' ').replace(/\s+/g, ' ') }
  })

for (const [name, edits] of Object.entries(EDITS))
  test(`一段里${name}，又从后面另起一段：每一行只印一遍`, { timeout: 150000 * slow }, async () => {
    const ui = await launch({ fixture: 'parted' })
    const { page } = ui
    try {
      await page.locator('.pane .textLayer span').first().waitFor()
      writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: edits.map(([original, to]) => ({ annotations: [], file: 'main.tex', original, candidates: [to] })), replies: [] }))
      await page.locator('.dock textarea').fill('分成两段')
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
      await page.locator('.toolbar [role=radio]').nth(1).click()
      let now
      for (let i = 0; i < 80 * slow && !(now?.crops && /misses/.test(now.text)); i++) {
        await page.waitForTimeout(150)
        now = await visible(page)
      }
      await ui.shot(`parted-${name}`)
      assert.ok(now.crops, '在旧稿上换了这几行')
      for (const w of ['misses', 'worse', 'shopkeepers', 'uneven']) assert.equal(now.text.split(w).length - 1, 1, `${w}：${now.text}`)
      assert.deepEqual(ui.errors, [])
    } finally {
      await ui.close()
    }
  })
