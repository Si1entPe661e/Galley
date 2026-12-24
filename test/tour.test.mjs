import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, reopen, slow } from './driver.mjs'

test('练习：跟着提示标出、写下、提交、查看；中途退出接着练，再开时从头来', { timeout: 120000 * slow }, async () => {
  let ui = await launch({ fresh: true })
  let { page } = ui
  const at = (step) => page.locator(`.app.tour-${step}`).waitFor()
  const shot = async (name) => process.env.SHOTS && (await page.waitForTimeout(500), await ui.shot(name))
  const sample = join(ui.base, 'data/Sample Paper')
  try {
    await page.locator('.start .primary').click()
    await at('mark')
    await page.locator('.notes .flawed').first().waitFor()
    await shot('tour-mark')
    await ui.select('This paper look at', 'is opened.')
    await at('say')
    assert.equal(await page.locator('.notes .flawed').count(), 0)
    await page.keyboard.type('Fix the grammar')
    await shot('tour-say')
    await page.keyboard.press('Enter')
    await at('submit')

    // 退出再打开，停在同一步
    await ui.close()
    ui = await reopen(ui)
    page = ui.page
    await at('submit')
    await shot('tour-submit')
    await page.locator('.dock .actions .primary').click()
    await at('review')
    await shot('tour-review')
    await page.locator('.inspector .rows .row').first().click()
    await page.locator('.tour .pill').waitFor()
    await shot('tour-done')

    // 关掉后不再出现
    await page.locator('.tour .icon-button').click()
    await page.locator('.tour').waitFor({ state: 'detached' })
    assert.ok(existsSync(join(sample, 'main.tex')))
    assert.equal(await page.locator('.tree li').count(), 2)

    // 帮助菜单里能再找到，这次是一份新的
    await ui.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === 'Get Started').click())
    await page.locator('.sheet .start').waitFor()
    await page.locator('.start .field', { hasText: 'Sample Paper' }).getByText('Can edit').waitFor()
    await shot('start-sheet')
    await page.locator('.start .primary').click()
    await at('mark')
    assert.equal(await page.locator('.tree li').count(), 1)
    assert.deepEqual(readdirSync(join(ui.base, 'data')).filter((f) => f.startsWith('Sample')), ['Sample Paper'])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
