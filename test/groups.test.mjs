import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, reopen } from './driver.mjs'

test('分组：按颜色、标法、序号或在页面上挑选，写一条共同的批注', { timeout: 120000 }, async () => {
  let ui = await launch()
  let { page } = ui
  const tool = (name) => page.locator(`.tools [aria-label="${name}"]`).click()
  const kind = (name) => page.locator(`.kinds [aria-label="${name}"]`)
  const mark = async (from, to, ink, pen, comment = '') => {
    await tool(pen)
    await tool(ink)
    await ui.note(from, to, comment)
  }
  const rows = () => page.locator('.inspector .rows .row')
  const start = () => page.locator('.dock .pill', { hasText: '分组' }).click()
  const picked = () => page.locator('.inspector .rows .row[aria-pressed=true] .number').allInnerTexts()
  const groups = () => page.locator('.groups li').evaluateAll((all) => all.map((li) => [[...li.querySelectorAll('.number')].map((n) => n.textContent).join(), li.querySelector('strong').textContent]))
  /** 点击带有该快捷键的菜单项。 */
  const command = (keys) =>
    ui.app.evaluate(({ Menu }, keys) => {
      const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
      all(Menu.getApplicationMenu().items).find((i) => i.accelerator === keys).click()
    }, keys)
  const asked = () => readFileSync(join(ui.base, 'data/asked.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)[0].text)
  try {
    await mark('Airports are important', 'for cities.', '绿色', '高亮')
    assert.equal(await page.locator('.dock .pill').count(), 0)
    await mark('This paper look at', 'what happens', '蓝色', '下划线', '改语法')
    await mark('Our estimate implies', 'one-decibel', '绿色', '高亮', '具体些')
    await mark('We address this', 'comparing homes', '红色', '删除线')
    await mark('The rest of the paper', 'as follows.', '绿色', '下划线')

    // 只列出用到的颜色与标法
    await start()
    assert.deepEqual(await page.locator('.kinds button').evaluateAll((all) => all.map((b) => b.ariaLabel)), ['红色', '绿色', '蓝色', '高亮', '下划线', '删除线'])
    await kind('绿色').click()
    assert.deepEqual(await picked(), ['1', '4', '5'])
    assert.equal(await page.locator('.notes g.out').count(), 2)
    // 从列表里去掉一条，焦点还在输入框
    await rows().nth(4).click()
    assert.equal(await kind('绿色').getAttribute('aria-pressed'), 'false')
    assert.equal(await kind('高亮').getAttribute('aria-pressed'), 'true')
    await page.keyboard.type('语气一致')
    if (process.env.SHOTS) await page.waitForTimeout(400), await ui.shot('group-pick')
    await page.keyboard.press('Enter')
    await page.locator('.groups li').waitFor()
    assert.deepEqual(await groups(), [['1,4', '语气一致']])

    // 在页面上点
    await start()
    await kind('删除线').click()
    const at = await page.locator('.notes [data-ink=blue] line').first().boundingBox()
    await page.mouse.click(at.x + at.width / 2, at.y - 4)
    await page.waitForFunction(() => document.querySelectorAll('.rows .row[aria-pressed=true]').length === 2)
    assert.deepEqual(await picked(), ['2', '3'])
    assert.equal(await page.locator('.composer').count(), 0)
    await page.keyboard.type('不要重复')
    await page.locator('.dock .primary').click()
    await page.waitForFunction(() => document.querySelectorAll('.groups li').length === 2)

    // 点开改；Esc 放弃
    await page.locator('.groups .row').first().click()
    assert.deepEqual(await picked(), ['1', '4'])
    await rows().nth(4).click()
    await page.keyboard.press('End')
    await page.keyboard.type('、简短')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('.groups strong')?.textContent === '语气一致、简短')
    await start()
    await kind('红色').click()
    await page.keyboard.press('Escape')
    await page.locator('.groups').waitFor()
    // 删掉一条，序号顺延，组里也少一条
    await rows().first().hover()
    await page.locator('.inspector .rows .remove').first().click()
    await page.waitForFunction(() => document.querySelectorAll('.inspector .rows .row').length === 4)
    assert.deepEqual(await groups(), [['3,4', '语气一致、简短'], ['1,2', '不要重复']])
    if (process.env.SHOTS) await page.waitForTimeout(400), await ui.shot('group-list')

    // 重启后还在
    await ui.close()
    ui = await reopen(ui, { FAKE_DELAY: '1500' })
    page = ui.page
    await page.waitForFunction(() => document.querySelectorAll('.groups li').length === 2)
    // 停止后回到原处
    await page.locator('.dock .primary').click()
    await page.locator('.dock.run button').click()
    await page.waitForFunction(() => document.querySelectorAll('.groups li').length === 2)

    // 写好没存的一组随提交发出
    await start()
    await rows().nth(1).click()
    await page.keyboard.type('只留要点')
    await command('Cmd+Return')
    await page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 2, null, { timeout: 25000 })
    const sent = asked().at(-1)
    assert.deepEqual([...sent.matchAll(/<group annotations="([^"]+)">\n(.+)\n<\/group>/g)].map((m) => m.slice(1)), [['3, 4', '语气一致、简短'], ['1, 2', '不要重复'], ['2', '只留要点']])
    assert.deepEqual([...sent.matchAll(/comment: (.+)\n/g)].map((m) => m[1]), ['改语法', 'follow the group request', '具体些', 'follow the group request'])
    const titles = await rows().locator('strong').allInnerTexts()
    assert.ok(titles.some((t) => t.includes('具体些') && t.includes('语气一致、简短')), titles.join())
    if (process.env.SHOTS) await page.waitForTimeout(500), await ui.shot('group-after')

    // 再抽时也带上共同的批注
    await rows().filter({ hasText: '具体些' }).click()
    const options = await page.locator('.change-panel .option').count()
    await command('Cmd+R')
    await page.waitForFunction((n) => document.querySelectorAll('.change-panel .option:not(.pending)').length > n, options)
    assert.match(asked().at(-1), /Annotation on the original: 具体些 \/ 语气一致、简短/)
    await page.keyboard.press('Escape')

    await page.locator('.inspector [role=radio]').nth(1).click()
    assert.equal(await page.locator('.groups').count(), 0)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
