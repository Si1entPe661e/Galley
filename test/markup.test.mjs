import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, reopen, slow } from './driver.mjs'

test('标注：四种工具与颜色，序号与列表和 Codex 收到的一致，记住上次的选择', { timeout: 90000 * slow }, async () => {
  let ui = await launch()
  let { page } = ui
  const tool = (name) => page.locator(`.tools [aria-label="${name}"]`)
  const composer = () => page.locator('.composer')
  const saved = () => composer().waitFor({ state: 'detached' })
  const numbers = () => page.locator('.numbers tspan').allTextContents()
  try {
    assert.equal(await tool('高亮').getAttribute('aria-checked'), 'true')
    assert.equal(new Set(await page.locator('.tools .inks i').evaluateAll((all) => all.map((i) => getComputedStyle(i).backgroundColor))).size, 8)
    // 先标下面的，再标上面的
    await tool('绿色').click()
    await ui.note('This paper look at', 'what happens', '改语法')
    await tool('下划线').click()
    await ui.select('Airports are important', 'for cities.')
    // 写到一半换颜色和标法，改的是这一条，焦点还在批注里
    await page.keyboard.type('再')
    await tool('蓝色').click()
    await page.locator('.notes [data-ink=blue] line.underline').first().waitFor({ state: 'attached' })
    await page.keyboard.type('具体些')
    await page.keyboard.press('Enter')
    await saved()
    assert.deepEqual(await numbers(), ['1', '2'])
    assert.deepEqual(await page.locator('.inspector .rows .mark').evaluateAll((all) => all.map((i) => i.dataset.ink)), ['blue', 'green'])
    assert.deepEqual(await page.locator('.inspector .number').allInnerTexts(), ['1', '2'])
    assert.deepEqual(await page.locator('.inspector .rows strong').allInnerTexts(), ['再具体些', '改语法'])

    // 删除线不写批注，点别处也留下；高亮不写批注则取消
    await tool('删除线').click()
    await tool('红色').click()
    await ui.select('Households who dislike noise')
    await composer().waitFor()
    await page.locator('.page').first().click({ position: { x: 5, y: 5 } })
    await saved()
    await page.waitForFunction(() => document.querySelectorAll('.inspector .rows li').length === 3)
    assert.equal(await page.locator('.notes [data-ink=red] line.strike').count(), 1)
    await tool('高亮').click()
    await ui.select('We estimate')
    await composer().waitFor()
    await page.locator('.page').first().click({ position: { x: 5, y: 5 } })
    await saved()

    // 选择文字时不加批注
    await tool('选择文字').click()
    await ui.select('The rest of the paper', undefined, '', false)
    await page.waitForTimeout(300)
    assert.equal(await composer().count(), 0)
    assert.match(await page.evaluate(() => getSelection().toString()), /The rest of the paper/)
    assert.equal(await page.locator('.inspector .rows li').count(), 3)
    if (process.env.SHOTS) await page.evaluate(() => getSelection().removeAllRanges()), await ui.shot('markup')

    // 改已有批注的颜色，不影响下一条用的颜色
    await page.locator('.notes [data-ink=blue]').first().waitFor({ state: 'attached' })
    const at = await page.locator('.notes [data-ink=blue] line').first().boundingBox()
    await page.mouse.click(at.x + at.width / 2, at.y - 4)
    await composer().waitFor()
    assert.equal(await tool('下划线').getAttribute('aria-checked'), 'true')
    if (process.env.SHOTS) await page.waitForTimeout(400), await ui.shot('markup-edit')
    await tool('紫色').click()
    await page.keyboard.press('Enter')
    await saved()
    await page.locator('.notes [data-ink=purple] line').first().waitFor({ state: 'attached' })
    assert.equal(await tool('红色').getAttribute('aria-checked'), 'true')
    assert.equal(await tool('选择文字').getAttribute('aria-checked'), 'true')

    await page.locator('.inspector .primary').click()
    await page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 2, null, { timeout: 40000 * slow })
    const sent = JSON.parse(readFileSync(join(ui.base, 'data/asked.jsonl'), 'utf8').split('\n')[0])[0].text
    const list = [...sent.matchAll(/<annotation id="(\d+)">\nadded: (\d+)\n[\s\S]*?mark: (.+)\n[\s\S]*?comment: (.+)\n/g)].map((m) => m.slice(1))
    assert.deepEqual(list, [
      ['1', '2', 'purple underline', '再具体些'],
      ['2', '1', 'green highlight', '改语法'],
      ['3', '3', 'red strikethrough', 'delete “Households who dislike noise”']
    ])
    if (process.env.SHOTS) await page.waitForTimeout(500), await ui.shot('markup-after')
    assert.deepEqual(ui.errors, [])

    await ui.close()
    ui = await reopen(ui)
    page = ui.page
    await page.locator('.tools').waitFor()
    assert.equal(await tool('高亮').getAttribute('aria-checked'), 'true')
    assert.equal(await tool('红色').getAttribute('aria-checked'), 'true')
  } finally {
    await ui.close()
  }
})
