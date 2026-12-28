// 侧过来的表格：框和图都跟着转；题注长得要切开旁边几行时，直接看新版，旧稿上也不留空。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, saved, slow } from './driver.mjs'

const tex = readFileSync('test/fixtures/turned/main.tex', 'utf8')
const CAPTION = 'Every reader of the study.'

test('侧排的表格改一格，换上转过来的图；题注长了一倍，看新版，旧稿的页面不变高', { timeout: 150000 * slow }, async () => {
  const ui = await launch({ fixture: 'turned' })
  const { page } = ui
  /** 改一处，等排好。 */
  const ask = async (n, original, candidate) => {
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: [{ annotations: [], file: 'main.tex', original, candidates: [candidate] }], replies: [] }))
    await page.locator('.dock textarea').fill('改一改')
    await page.locator('.dock .primary').click()
    for (let i = 0; i < 300 * slow && !(saved(ui).versions[n]?.status === 'ready' && !saved(ui).versions[n].building); i++) await page.waitForTimeout(200)
  }
  const view = (n) => page.locator('.toolbar [role=radio]').nth(n).click()
  /** 框占页面的哪一块，和这一页的高宽比。 */
  const boxed = async (side) => {
    await page.locator('.rows .row').first().click()
    const path = page.locator(`.pane[data-side="${side}"] .page[data-page="2"] .boxes path`).first()
    await path.waitFor({ state: 'attached' })
    await page.waitForTimeout(1500)
    return path.evaluate((e) => {
      const [q, r] = [e.closest('.page'), e].map((x) => x.getBoundingClientRect())
      return { x: (r.left - q.left) / q.width, y: (r.top - q.top) / q.height, w: r.width / q.width, h: r.height / q.height, tall: q.height / q.width }
    })
  }
  const paper = 792 / 612
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    const row = tex.slice(tex.indexOf('\\begin{tabular}'), tex.indexOf('\\end{tabular}'))
    await ask(1, row, row.replace('377', '512'))
    await view(1)
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] .crop canvas').length === 1)
    const cell = await boxed('new')
    await ui.shot('turned-cell')
    assert.ok(cell.h > 1.5 * cell.w && cell.x > 0.3 && cell.x + cell.w < 0.7 && Math.abs(cell.tall - paper) < 0.01, JSON.stringify(cell))

    await page.locator('.tree li button').first().click()
    await ask(2, CAPTION, `${CAPTION.slice(0, -1)}, with the mean age of each group and the words and the numbers that were kept.`)
    await view(1)
    await page.locator('.pane[data-side="new"] .textLayer span', { hasText: 'mean age' }).first().waitFor()
    await ui.shot('turned-after')
    assert.equal(await page.locator('.pane[data-side="new"] .crop').count(), 0)
    await view(0)
    const before = await boxed('old')
    await ui.shot('turned-before')
    assert.ok(before.h > 3 * before.w && Math.abs(before.tall - paper) < 0.01, JSON.stringify(before))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
