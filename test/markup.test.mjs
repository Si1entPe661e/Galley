import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, reopen, slow } from './driver.mjs'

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
    await ready(page, 2)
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

test('批注：框里改这一条的样子，删除键删掉选中的，撤销和重做', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const look = (name) => page.locator(`.composer .kinds [aria-label="${name}"]`)
  const tool = (name) => page.locator(`.tools [aria-label="${name}"]`)
  const composer = () => page.locator('.composer')
  const saved = () => composer().waitFor({ state: 'detached' })
  const names = () => page.locator('.inspector .rows strong').allInnerTexts()
  const list = (...want) => page.waitForFunction((w) => [...document.querySelectorAll('.inspector .rows strong')].map((s) => s.innerText).join() === w, want.join())
  const chosen = (name) => page.waitForFunction((n) => (document.querySelector('.inspector .rows .row[aria-current=true] strong')?.innerText ?? '') === n, name)
  const menu = (id) => ui.app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.accelerator === id).click(), id)
  const [undo, redo] = [() => menu('Cmd+Z'), () => menu('Shift+Cmd+Z')]
  /** 点开页面上的一条。 */
  const open = async (ink) => {
    const at = await page.locator(`.notes [data-ink=${ink}] :is(rect, line)`).first().boundingBox()
    await page.mouse.click(at.x + 30, at.y + at.height / 2 - (at.height < 4 ? 4 : 0))
    await composer().waitFor()
  }
  try {
    assert.ok(await tool('撤销').isDisabled() && await tool('重做').isDisabled())
    // 框里换颜色和标法，只改这一条，光标还在批注里
    await ui.select('Airports are important', 'for cities.')
    if (process.env.SHOTS) await page.waitForTimeout(400), await ui.shot('look-new')
    await look('绿色').click()
    await look('下划线').click()
    await page.keyboard.type('甲')
    await page.keyboard.press('Enter')
    await saved()
    await list('甲')
    assert.equal(await page.locator('.notes [data-ink=green] line.underline').count() > 0, true)
    assert.equal(await tool('黄色').getAttribute('aria-checked'), 'true')
    assert.equal(await tool('高亮').getAttribute('aria-checked'), 'true')
    await ui.note('This paper look at', 'what happens', '乙')
    await ui.note('Households who dislike noise', undefined, '丙')
    await list('甲', '乙', '丙')

    // 在列表里选中，删除键删掉它，接着选中下一条
    await page.locator('.inspector .rows .row').first().click()
    await chosen('甲')
    await page.locator('.notes .on').first().waitFor({ state: 'attached' })
    if (process.env.SHOTS) await page.waitForTimeout(400), await ui.shot('look-selected')
    await page.keyboard.press('Backspace')
    await list('乙', '丙')
    await chosen('乙')
    await page.keyboard.press('Delete')
    await list('丙')
    // 撤销放回来并选中，重做再删掉
    await tool('撤销').click()
    await list('乙', '丙')
    await chosen('乙')
    await undo()
    await list('甲', '乙', '丙')
    await chosen('甲')
    assert.equal(await page.locator('.notes [data-ink=green] line.underline').count() > 0, true)
    await redo()
    await list('乙', '丙')
    await undo()
    await list('甲', '乙', '丙')
    // Esc 取消选中，删除键不再起作用
    await page.locator('.inspector .rows .row').nth(1).click()
    await chosen('乙')
    await page.keyboard.press('Escape')
    await chosen('')
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(200)
    assert.equal((await names()).length, 3)

    // 点开一条，没动过字时删除键删掉它；动过字以后只删字
    await open('green')
    await page.keyboard.press('Backspace')
    await saved()
    await list('乙', '丙')
    await undo()
    await list('甲', '乙', '丙')
    await open('green')
    if (process.env.SHOTS) await page.waitForTimeout(400), await ui.shot('look-edit')
    await page.keyboard.type('子')
    await page.keyboard.press('Backspace')
    assert.equal(await page.locator('.composer textarea').inputValue(), '甲')
    // 打字时撤销的是文字
    await page.keyboard.type('丑')
    await undo()
    await page.waitForFunction(() => !document.querySelector('.composer textarea').value.includes('丑'))
    assert.equal((await names()).length, 3)
    await page.keyboard.press('Escape')
    await saved()

    // 正在改的时候再点它自己：刚写的字还在
    await open('green')
    await page.locator('.composer textarea').fill('甲一')
    await open('green')
    await list('甲一', '乙', '丙')
    await page.waitForFunction(() => document.querySelector('.composer textarea')?.value === '甲一')
    await page.keyboard.press('Escape')
    await saved()
    await list('甲一', '乙', '丙')
    await undo()
    await list('甲', '乙', '丙')

    // 改颜色也能撤销；正在写的先存下，再退回
    await open('green')
    await look('红色').click()
    await tool('撤销').click()
    await saved()
    await page.locator('.notes [data-ink=green] line').first().waitFor({ state: 'attached' })
    assert.equal(await page.locator('.notes [data-ink=red]').count(), 0)
    await tool('重做').click()
    await page.locator('.notes [data-ink=red] line').first().waitFor({ state: 'attached' })

    // 刚标上、还没写的，删除键和撤销都是去掉它，不动别的
    for (const drop of [() => page.keyboard.press('Backspace'), undo]) {
      await ui.select('We estimate')
      await drop()
      await saved()
      await page.waitForTimeout(150)
      assert.deepEqual(await names(), ['甲', '乙', '丙'])
    }
    // 写了一半的，撤销再重做，字还在
    await ui.select('We estimate')
    await page.keyboard.type('丁')
    await tool('撤销').click()
    await saved()
    await list('甲', '乙', '丙')
    await tool('重做').click()
    await list('甲', '乙', '丙', '丁')

    // 列表里点别的一条，写到一半的先存下
    await open('red')
    await page.keyboard.type('改')
    await page.locator('.inspector .rows .row').nth(1).click()
    await saved()
    await list('甲改', '乙', '丙', '丁')
    await chosen('乙')

    // 分组也一起撤销
    await page.locator('.dock .pill').click()
    await page.locator('.dock input').click()
    await page.keyboard.type('组')
    await page.keyboard.press('Enter')
    await page.locator('.groups li').waitFor()
    await undo()
    await page.locator('.groups li').waitFor({ state: 'detached' })

    // 设置开着时不动批注
    await menu('Cmd+,')
    await page.locator('.sheet').waitFor()
    await undo()
    // 菜单的命令要转一道才到窗口，先等它到
    await page.waitForTimeout(400)
    await page.keyboard.press('Escape')
    await page.locator('.sheet').waitFor({ state: 'detached' })
    assert.equal((await names())[0], '甲改')

    // 提交以后从头记起
    await page.locator('.inspector .primary').click()
    await ready(page, 2)
    assert.ok(await tool('撤销').isDisabled() && await tool('重做').isDisabled())
    await page.locator('.tree li button').first().click()
    await list('甲改', '乙', '丙', '丁')
    assert.ok(await tool('撤销').isDisabled())
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('选字：从一行最左边、行首旁边、行尾后面开始都选得上，颜色和标出来的一样', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await page.locator('.tools [aria-label="橙色"]').click()
    const line = (text) => page.evaluate((text) => {
      const r = [...document.querySelectorAll('.textLayer span')].find((x) => x.textContent.startsWith(text)).getBoundingClientRect()
      return { x: r.x, right: r.right, y: r.y + r.height / 2 }
    }, text)
    const drag = async (from, to, hold = 0) => {
      await page.mouse.move(...from)
      await page.mouse.down()
      await page.waitForTimeout(hold)
      await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 })
      await page.mouse.move(...to, { steps: 4 })
      const text = await page.evaluate(() => String(getSelection()).replace(/\s+/g, ' '))
      await page.mouse.up()
      await page.locator('.composer').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.composer').waitFor({ state: 'detached' })
      return text
    }
    const a = await line('in the literature')
    for (const dx of [-30, -2, 0, 1.4]) assert.match(await drag([a.x + dx, a.y], [a.x + 160, a.y]), /^in the literature/, `${dx}`)
    // 按住停一下再拖，也是选字，不是拖走选中的字
    for (const dx of [-2, 1.4]) assert.match(await drag([a.x + dx, a.y], [a.x + 160, a.y], 400), /^in the literature/, `停一下，${dx}`)
    const b = await line('the housing prices')
    assert.match(await drag([b.right + 10, b.y], [b.right - 90, b.y]), /opened\.\s?$/)
    const { ink, seen } = await page.evaluate(() => {
      const span = document.querySelector('.textLayer span')
      return { ink: getComputedStyle(document.querySelector('.tools .inks [aria-checked=true] i')).backgroundColor, seen: getComputedStyle(span, '::selection').backgroundColor }
    })
    assert.equal(seen.match(/\d+/g).slice(0, 3).join(), ink.match(/\d+/g).slice(0, 3).join())
    // 点一下、从空白处拖，都不算选了字
    await page.mouse.click(a.x + 1, a.y)
    await page.waitForTimeout(200)
    assert.equal(await page.locator('.composer').count(), 0)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('检查器收着时点纸上的批注：窗口里的东西不跟着挪，打开以后看得到选中的那条', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const press = (s) => page.locator(s).evaluate((e) => e.click())
  const left = () => page.locator('.pane .page').first().evaluate((e) => e.getBoundingClientRect().left)
  try {
    for (const [from, to] of [['Airports are important', 'cities.'], ['This paper look at', 'is opened.'], ['The main challenge', 'assigned.']]) await ui.note(from, to, '改短')
    await press('.inspector [data-command="inspector"]')
    await page.locator('.inspector.away').waitFor({ state: 'attached' })
    await page.waitForTimeout(400)
    const was = await left()
    const at = await page.evaluate(() => {
      const r = [...document.querySelectorAll('.pane .textLayer span')].find((x) => x.textContent.includes('challenge')).getBoundingClientRect()
      return [r.left + 60, r.top + r.height / 2]
    })
    await page.mouse.click(...at)
    await page.locator('.inspector .row.open').waitFor({ state: 'attached' })
    await page.waitForTimeout(600)
    assert.equal(await left(), was)
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => e.scrollLeft).map((e) => e.className || e.id)), [])
    await press('.toolbar [data-command="inspector"]')
    await page.locator('.inspector:not(.away) .row.open', { hasText: 'The main challenge' }).waitFor()
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
