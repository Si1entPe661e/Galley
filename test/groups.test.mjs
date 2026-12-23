import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, reopen, slow } from './driver.mjs'

test('分组：按颜色、标法、序号或在页面上挑选，写一条共同的批注', { timeout: 120000 * slow }, async () => {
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
  const groups = () => page.locator('.groups li').evaluateAll((all) => all.map((li) => [li.querySelector('.members').textContent, li.querySelector('.wish')?.textContent ?? '']))
  /** 点击带有该快捷键的菜单项。 */
  const command = (keys) =>
    ui.app.evaluate(({ Menu }, keys) => {
      const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
      all(Menu.getApplicationMenu().items).find((i) => i.accelerator === keys).click()
    }, keys)
  const asked = () => readFileSync(join(ui.base, 'data/asked.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)[0].text)
  try {
    await mark('Airports are important', 'for cities.', '绿色', '高亮')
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
    assert.deepEqual(await groups(), [['1, 4', '语气一致']])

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
    await page.waitForFunction(() => document.querySelector('.groups .wish')?.textContent === '语气一致、简短')
    await start()
    await kind('红色').click()
    await page.keyboard.press('Escape')
    await page.locator('.groups').waitFor()
    // 删掉一条，序号顺延，组里也少一条
    await rows().first().hover()
    await page.locator('.inspector .rows .remove').first().click()
    await page.waitForFunction(() => document.querySelectorAll('.inspector .rows .row').length === 4)
    assert.deepEqual(await groups(), [['3, 4', '语气一致、简短'], ['1, 2', '不要重复']])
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
    await page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 2, null, { timeout: 25000 * slow })
    const sent = asked().at(-1)
    assert.deepEqual([...sent.matchAll(/<group name="[^"]+" annotations="([^"]+)">\n(.+)\n<\/group>/g)].map((m) => m.slice(1)), [['3, 4', '语气一致、简短'], ['1, 2', '不要重复'], ['2', '只留要点']])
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

test('分组：先建好再边标边加，名称显示在标注旁与列表里，空了也留着', { timeout: 120000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const pill = () => page.locator('.dock .pill')
  const chip = (name) => page.locator('.joins .pill', { hasText: name })
  const composer = () => page.locator('.composer')
  const saved = () => composer().waitFor({ state: 'detached' })
  const margin = () => page.locator('.numbers .name').evaluateAll((all) => all.map((t) => t.textContent))
  const until = (n) => page.waitForFunction((n) => document.querySelectorAll('.inspector .rows .row').length === n, n)
  const make = async (name, comment = '') => {
    const n = await page.locator('.groups li').count()
    await pill().click()
    await page.locator('.dock input').click()
    await page.keyboard.type(name)
    if (comment) await page.locator('.dock textarea').click(), await page.keyboard.type(comment)
    await page.keyboard.press('Enter')
    await page.waitForFunction((n) => document.querySelectorAll('.groups li').length === n, n + 1)
  }
  try {
    // 没有分组时，批注框与原来一样
    await ui.select('Airports are important', 'for cities.')
    assert.equal(await page.locator('.joins').count(), 0)
    await page.keyboard.press('Escape')
    await saved()
    await make('语气', '更肯定')
    await make('术语')
    await pill().click()
    await page.keyboard.type('改短')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelectorAll('.groups li').length === 3)
    assert.deepEqual(await page.locator('.groups strong').allInnerTexts(), ['语气', '术语', 'C'])

    // 选了组，不写批注也留下；下一条沿用
    await ui.select('Airports are important', 'for cities.')
    await chip('语气').click()
    if (process.env.SHOTS) await page.waitForTimeout(400), await ui.shot('group-join')
    await page.locator('.page').first().click({ position: { x: 5, y: 5 } })
    await saved()
    await until(1)
    await ui.select('This paper look at', 'what happens')
    assert.equal(await chip('语气').getAttribute('aria-pressed'), 'true')
    await chip('术语').click()
    await page.keyboard.type('改语法')
    await page.keyboard.press('Enter')
    await saved()
    await until(2)
    // 沿用的组不算特意选的：什么都没写就点开，仍然取消
    await ui.select('We estimate')
    await page.locator('.page').first().click({ position: { x: 5, y: 5 } })
    await saved()
    await ui.select('The rest of the paper', 'follows.')
    await chip('语气').click()
    await chip('术语').click()
    await page.keyboard.press('Enter')
    await saved()
    await until(3)
    await page.waitForFunction(() => document.querySelectorAll('.numbers text:not(.name)').length === 3)
    assert.deepEqual(await margin(), ['语气', '语气', '术语'])
    assert.deepEqual(await page.locator('.inspector .rows .row').evaluateAll((all) => all.map((r) => [...r.querySelectorAll('.tag')].map((t) => t.textContent).join())), ['语气', '语气,术语', ''])
    // 序号排成一列，在正文左边；组名在正文右边，与标注同一行，圆点是标注的颜色
    const right = await page.locator('.numbers text:not(.name)').evaluateAll((all) => all.map((t) => Math.round(t.getBoundingClientRect().right)))
    assert.equal(new Set(right).size, 1, right.join())
    assert.ok(right[0] < (await page.locator('.notes rect').first().boundingBox()).x)
    const near = await page.evaluate(() => ['.numbers .name', '.notes rect'].map((q) => document.querySelector(q).getBoundingClientRect()).map((b) => [b.left, b.top]))
    assert.ok(near[0][0] > near[1][0] && Math.abs(near[0][1] - near[1][1]) < 8, near.join())
    const text = await page.evaluate(() => Math.max(...[...document.querySelector('.page').querySelectorAll('.textLayer span')].filter((s) => s.textContent.trim()).map((s) => s.getBoundingClientRect().right)))
    assert.ok(near[0][0] > text, `${near[0][0]} ${text}`)
    assert.deepEqual(await page.locator('.numbers circle').evaluateAll((all) => all.map((c) => c.dataset.ink)), ['yellow', 'yellow', 'yellow'])
    if (process.env.SHOTS) await page.waitForTimeout(400), await ui.shot('group-names')

    // 点开旧的改组；从批注框新建一组
    const at = await page.locator('.notes rect').first().boundingBox()
    await page.mouse.click(at.x + 30, at.y + at.height / 2)
    await composer().waitFor()
    await chip('语气').click()
    await page.locator('.joins [aria-label="新建分组"]').click()
    await page.locator('.dock input').waitFor()
    assert.deepEqual(await page.locator('.inspector .rows .row[aria-pressed=true] .number').allInnerTexts(), ['1'])
    await page.locator('.dock input').click()
    await page.keyboard.type('开头')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelectorAll('.groups li').length === 4)
    assert.deepEqual(await margin(), ['开头', '语气', '术语'])

    // 删掉批注后，空了的组还在
    await page.locator('.inspector .rows .row').first().hover()
    await page.locator('.inspector .rows .remove').first().click()
    await until(2)
    assert.equal(await page.locator('.groups li').count(), 4)

    await page.locator('.dock .primary').click()
    await page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 2, null, { timeout: 25000 * slow })
    const sent = JSON.parse(readFileSync(join(ui.base, 'data/asked.jsonl'), 'utf8').trim().split('\n').at(-1))[0].text
    assert.deepEqual([...sent.matchAll(/<group name="(.+)" annotations="(.+)">\n(.+)\n<\/group>/g)].map((m) => m.slice(1)), [['语气', '1', '更肯定'], ['术语', '1', '(no request)']])
    // 空着的组带到新版本
    await page.locator('.inspector [role=radio]').nth(1).click()
    await page.waitForFunction(() => document.querySelectorAll('.groups li').length === 2)
    assert.deepEqual(await page.locator('.groups strong').allInnerTexts(), ['C', '开头'])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
