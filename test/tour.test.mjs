import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, reopen, slow } from './driver.mjs'

test('练习：跟着提示标出、写下、再标一句多要几种、提交、挑一种；中途退出接着练，再开时从头来', { timeout: 120000 * slow }, async () => {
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

    // 再标一句啰嗦的，多要几种写法；骰子加够了才接着写
    await at('more')
    await page.locator('.notes .flawed').first().waitFor()
    await shot('tour-more')
    await ui.select('A lot of people', 'in the literature')
    await at('draw')
    await shot('tour-draw')
    const more = page.locator('.composer .stepper button:last-of-type')
    await more.click()
    await at('draw')
    await more.click()
    await at('ask')
    await page.keyboard.type('Shorter')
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
    const hint = page.locator('.tour p')
    const rows = page.locator('.inspector .rows .row')
    await rows.filter({ hasText: 'Fix the grammar' }).click()
    await hint.getByText('Now click the other one').waitFor()
    await shot('tour-other')
    await rows.filter({ hasText: 'Shorter' }).click()
    await at('pick')
    assert.equal(await page.locator('.change-panel .option').count(), 4)
    // 几种写法和「再抽」都露着，提示不盖住它们
    await page.waitForFunction(() => document.querySelector('.change-panel footer').getBoundingClientRect().bottom <= document.querySelector('.tour').getBoundingClientRect().top)
    await shot('tour-pick')
    await page.locator('.change-panel .option').nth(2).click()
    await at('done')
    await page.locator('.tour .pill').waitFor()
    await shot('tour-done')

    // 关掉后不再出现；换了写法的 PDF 排完以后，才能从头再来
    await page.waitForFunction(() => !document.querySelector('.toolbar .spinner, .tree .spinner'))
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

test('练习：只标了一句就提交，看过就算练完；看过几种写法、不换也行', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ fresh: true })
  const { page } = ui
  const at = (step) => page.locator(`.app.tour-${step}`).waitFor()
  const rows = page.locator('.inspector .rows .row')
  const start = async () => {
    await page.locator('.start .primary').click()
    await at('mark')
  }
  try {
    await start()
    await ui.note('This paper look at', 'is opened.', 'Fix the grammar')
    await at('more')
    await page.locator('.dock .actions .primary').click()
    await at('review')
    await rows.first().click()
    await at('done')

    // 从头再来：先标的就是啰嗦的那句，不再叫人标它
    await page.locator('.tour .icon-button').click()
    await ui.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === 'Get Started').click())
    await start()
    await ui.note('A lot of people', 'in the literature', 'Shorter', 3)
    await at('submit')
    await page.locator('.dock .actions .primary').click()
    await at('review')
    await rows.first().click()
    await at('pick')
    await page.keyboard.press('Escape')
    await at('done')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
