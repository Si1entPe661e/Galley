import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, row, slow } from './driver.mjs'

const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
const state = (root) => JSON.parse(readFileSync(join(root, '.galley', readdirSync(join(root, '.galley')).find((f) => f.endsWith('.json'))), 'utf8'))

test('批注、多方案、选择、对照、分支，原稿保持不变', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ motion: true })
  const { page, root } = ui
  try {
    const before = sha(join(root, 'main.pdf'))
    const tex = readFileSync(join(root, 'sections/intro.tex'), 'utf8')
    await ui.note('Airports are important', 'looking at for a long time', '简洁', 4)
    await ui.note('This paper look at what', 'new runway is opened', '语法', 1)
    await ui.note('Our estimate implies', 'average exposure', '强调单位', 2)
    assert.equal(await page.locator('.notes rect').count() >= 4, true)
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await page.locator('.boxes path').first().waitFor({ state: 'attached' })
    await page.waitForFunction(() => new Set([...document.querySelectorAll('.boxes path')].map((p) => p.dataset.change)).size === 3)
    assert.ok((await page.locator('.notes rect.soft').count()) >= 4, '旧稿保留高亮')

    // 点击页面上的框打开方案，而不是列表
    const box = await page.locator('.boxes path').first().boundingBox()
    await page.mouse.click(box.x + box.width * 0.7, box.y + 12)
    await page.locator('.change-panel').waitFor()
    assert.equal(await page.locator('.change-panel .option').count(), 5)
    await page.keyboard.press('3')
    await page.waitForFunction(() => document.querySelectorAll('.option')[3].classList.contains('chosen'))
    await page.locator('.change-panel .pill').click()
    await page.waitForFunction(() => document.querySelectorAll('.option:not(.pending)').length === 8)
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => document.querySelector('.change-panel nav span').textContent === '2/3')
    await page.keyboard.press('Escape')

    // “修改后”在原位标出所选方案，预览是重新排好的 PDF
    await page.waitForFunction(() => !document.querySelector('.toolbar .spinner'))
    await page.locator('.toolbar [role=radio]').nth(1).click()
    await page.waitForFunction(() => [...document.querySelectorAll('.pane[data-side="new"] .patch .add')].map((e) => e.textContent).join('').includes('Taken together'))
    assert.equal(await page.evaluate(() => document.querySelector('.pane[data-side="new"] .textLayer').textContent.includes('Taken together')), false)
    await page.locator('.toolbar [aria-label="预览"]').click()
    await page.waitForFunction(() => document.querySelector('.pane[data-side="new"] .textLayer')?.textContent.includes('Taken together'))
    assert.equal(await page.locator('.patch:not(.bench), .boxes path, .cut').count(), 0, '预览没有标记')
    await page.locator('.toolbar [aria-label="预览"]').click()
    await page.locator('.toolbar [role=radio]').nth(2).click()
    await page.waitForFunction(() => ['old', 'new'].every((s) => document.querySelectorAll(`.pane[data-side="${s}"] .boxes path`).length >= 3))

    // 切换视图后停在同一处
    await page.locator('.toolbar [role=radio]').nth(0).click()
    const y = (side) => page.evaluate((s) => {
      const p = document.querySelector(`.pane[data-side="${s}"] .boxes path`)
      return p ? Math.round(p.getBoundingClientRect().top) : null
    }, side)
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="old"] .boxes path').length >= 3)
    await page.mouse.move(700, 500)
    await page.mouse.wheel(0, 260)
    await page.waitForTimeout(500)
    const from = await y('old')
    await page.locator('.toolbar [role=radio]').nth(1).click()
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] .boxes path').length >= 3)
    await page.waitForTimeout(300)
    assert.ok(Math.abs((await y('new')) - from) < 60, `${from} → ${await y('new')}`)
    await page.locator('.toolbar [role=radio]').nth(2).click()
    await page.waitForFunction(() => ['old', 'new'].every((s) => document.querySelectorAll(`.pane[data-side="${s}"] .boxes path`).length >= 3))
    await page.waitForTimeout(400)
    assert.ok(Math.abs((await y('new')) - (await y('old'))) < 60, `对照 ${await y('old')} / ${await y('new')}`)

    // 在旧稿一侧继续批注，提交成下一版；再改上一版的选择会另起分支
    await ui.note('The main challenge', 'randomly assigned', '更有力', 1, 'old')
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] .notes rect:not(.soft)').length > 0 || document.querySelectorAll('.pane[data-side="new"] .notes rect').length > 0)
    await page.locator('.dock .primary').click()
    await ready(page, 3)
    await page.locator('.tree .toggle').click()
    await row(page, '版本 2').locator('button').first().click()
    await page.locator('.rows .row').first().click()
    await page.locator('.option').nth(0).click()
    await ready(page, 4)
    const s = await new Promise((r) => setTimeout(() => r(state(root)), 600))
    assert.equal(s.versions[3].parentId, s.versions[0].id)
    assert.equal(s.versions[3].changes[0].chosen, -1)
    assert.equal(s.versions[1].changes[0].chosen, 2)

    assert.equal(sha(join(root, 'main.pdf')), before)
    assert.equal(readFileSync(join(root, 'sections/intro.tex'), 'utf8'), tex)
    assert.deepEqual(readdirSync(root).filter((f) => !f.startsWith('.')).sort(), ['figures', 'main.pdf', 'main.tex', 'refs.bib', 'sections'])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('没有 TeX 的 PDF 以覆盖文字呈现', { timeout: 60000 * slow }, async () => {
  const { rmSync } = await import('node:fs')
  const ui = await launch({ motion: true, prepare: (r) => ['main.tex', 'sections', 'refs.bib', 'figures'].forEach((f) => rmSync(join(r, f), { recursive: true })) })
  try {
    await ui.page.waitForTimeout(500)
    await ui.note('The main challenge', 'randomly assigned', '更有力', 2)
    await ui.page.locator('.dock .primary').click()
    await ready(ui.page, 2)
    await ui.page.locator('.toolbar [role=radio]').nth(1).click()
    await ui.page.waitForFunction(() => document.querySelector('.patch:not(.bench) .del')?.textContent === 'The' && document.querySelector('.patch:not(.bench) .add')?.textContent === 'In')
    await ui.page.locator('.toolbar [aria-label="预览"]').click()
    await ui.page.waitForFunction(() => document.querySelector('.patch:not(.bench)')?.textContent.startsWith('In short') && !document.querySelector('.patch:not(.bench) .del'))
    assert.ok(!existsSync(join(ui.root, 'document.txt')))

    // 同一句再改一次：盖在最早印着的那句上，两次的字不叠在一起
    await ui.page.locator('.toolbar [aria-label="预览"]').click()
    await ui.page.locator('.toolbar [role=radio]').first().click()
    await ui.note('The main challenge', undefined, '换成 Noise is endogenous.', 1, 'old')
    await ui.page.locator('.dock .primary').click()
    await ready(ui.page, 3)
    await ui.page.locator('.toolbar [role=radio]').nth(1).click()
    await ui.page.waitForFunction(() => document.querySelectorAll('.patch:not(.bench)').length === 1 && document.querySelector('.patch:not(.bench)').textContent.includes('Noise is endogenous.'))
    await ui.page.locator('.toolbar [role=radio]').first().click()
    await ui.page.waitForFunction(() => document.querySelectorAll('.patch:not(.bench)').length === 1 && document.querySelector('.patch:not(.bench)').textContent.startsWith('In short'))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
