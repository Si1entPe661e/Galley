import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { choose, launch, slow } from './driver.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const press = ({ app }, keys) =>
  app.evaluate(({ Menu }, keys) => {
    const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
    all(Menu.getApplicationMenu().items).find((i) => i.accelerator === keys).click()
  }, keys)
const middle = async (el) => {
  const b = await el.boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
const settings = (ui) => JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8'))
const gone = (el) => el.waitFor({ state: 'detached' })

test('菜单：鼠标走开就收起，斜着去子菜单时留着；键盘也能用', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ native: 'zh' })
  const { page } = ui
  const menus = page.locator('.menus')
  const reader = page.locator('.toolbar .translate')
  try {
    await page.locator('.textLayer span').first().waitFor()
    await reader.click()
    await menus.waitFor()
    const [x, y] = await middle(page.locator('.menu > [role^=menuitem]').nth(1))
    await page.mouse.move(x, y, { steps: 4 })
    await wait(600)
    assert.equal(await menus.count(), 1, '停在里面不收')
    await page.mouse.move(x, y + 400, { steps: 8 })
    await gone(menus)
    assert.equal(await page.locator('.told').count(), 0)

    // 子菜单：路过主菜单的边缘、斜着往下走，也不换不收
    await reader.click()
    const into = page.locator('.menu > [aria-haspopup]')
    await into.hover()
    const sub = page.locator('.menu').nth(1)
    await sub.waitFor()
    const from = await middle(into)
    const to = await middle(sub.locator('> [role^=menuitem]').nth(9))
    await page.mouse.move(...from)
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / 12, from[1] + ((to[1] - from[1]) * i) / 12)
      await wait(12)
    }
    await wait(400)
    assert.equal(await sub.count(), 1)
    await sub.locator('[data-on]').waitFor()
    // 点别处只是收起，不会点到下面的东西
    await page.mouse.click(40, 700)
    await gone(menus)

    // 键盘打开的先选中一项，方向键走，回车选
    await reader.focus()
    await page.keyboard.press('Enter')
    await menus.waitFor()
    assert.equal(await page.locator('.menu [data-on] .label').innerText(), '原文')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowRight')
    assert.equal(await sub.locator('[data-on] .label').innerText(), '简体中文')
    await page.keyboard.press('ArrowLeft')
    await gone(sub)
    await page.keyboard.press('Escape')
    await gone(menus)
    assert.equal(await page.evaluate(() => document.activeElement.className), 'icon-button translate')

    // 设置里的选项也是这样
    await press(ui, 'Cmd+,')
    const language = page.locator('.settings .field', { hasText: '母语' }).locator('select')
    await language.click()
    await menus.waitFor()
    assert.equal(await page.locator('.menu [aria-checked=true] .label').innerText(), '简体中文')
    const [lx, ly] = await middle(page.locator('.menu').first())
    await page.mouse.move(lx, ly)
    await page.mouse.move(lx - 500, ly, { steps: 8 })
    await gone(menus)
    await choose(page, () => language.click(), '日本語')
    await page.waitForFunction(() => document.querySelectorAll('.menus').length === 0)
    for (let i = 0; i < 50 && settings(ui).native !== 'ja'; i++) await wait(100)
    assert.equal(settings(ui).native, 'ja')
    assert.equal(await page.locator('.settings').count(), 1)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('滑动翻译：打开后划过文字、框一块就译，不留批注；关掉后照常标', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ native: 'zh' })
  const { page } = ui
  const tool = (name) => page.locator(`.tools [aria-label="${name}"]`)
  const looked = page.locator('.looked')
  try {
    await page.locator('.textLayer span').first().waitFor()
    await press(ui, 'Shift+Cmd+L')
    assert.equal(await tool('滑动翻译').getAttribute('aria-pressed'), 'true')
    // 高亮、便签都一样
    for (const name of ['高亮', '便签']) {
      await tool(name).click()
      await ui.select('Airports are important', 'for cities.', '', false)
      await looked.waitFor()
      assert.match(await looked.innerText(), /[一-鿿]{4}/)
      assert.equal(await page.locator('.composer, .notes rect, .sticky').count(), 0)
      // 停在旁边看，走远了收起
      await wait(900)
      assert.equal(await looked.count(), 1)
      await page.mouse.move(700, 880, { steps: 10 })
      await gone(looked)
    }
    // 框一块
    await tool('框选').click()
    const line = await page.evaluate(() => {
      const r = [...document.querySelectorAll('.textLayer span')].find((s) => s.textContent.includes('Airports are important')).getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    })
    await page.mouse.move(line.left - 4, line.top - 3)
    await page.mouse.down()
    await page.mouse.move(line.right, line.bottom + 20, { steps: 6 })
    await page.mouse.up()
    await looked.waitFor()
    assert.equal(await page.locator('.swept').count(), 1)
    assert.equal(await page.locator('.composer').count(), 0)
    await page.keyboard.press('Escape')
    await gone(looked)
    assert.equal(await page.locator('.swept').count(), 0)

    await tool('滑动翻译').click()
    await tool('高亮').click()
    await ui.note('Airports are important', 'for cities.', '简洁')
    assert.equal(await looked.count(), 0)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('工具可以平时收着、颜色可以另外放：鼠标到旁边、换了工具时才出现', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const rail = page.locator('.tools:not(.aside)')
  const aside = page.locator('.tools.aside')
  const away = (yes) => page.waitForFunction((yes) => document.querySelector('.tools').matches('.away') === yes, yes)
  const flip = async (label) => {
    await press(ui, 'Cmd+,')
    await page.getByRole('tab', { name: '外观', exact: true }).click()
    await page.getByRole('switch', { name: label }).click()
    await page.keyboard.press('Escape')
    await gone(page.locator('.settings'))
  }
  try {
    await page.locator('.textLayer span').first().waitFor()
    assert.equal(await rail.locator('.inks').count(), 1)
    const near = await middle(rail)
    const far = [near[0] - 500, near[1]]

    await flip('颜色用到时才显示')
    await gone(page.locator('.inks'))
    await away(false)
    await page.mouse.move(...far)
    await page.mouse.move(...near, { steps: 6 })
    await aside.waitFor()
    // 从工具走到颜色，不收；选了颜色也不收
    await aside.locator('[aria-label="绿色"]').click()
    await wait(500)
    assert.equal(await aside.count(), 1)
    await page.mouse.move(...far, { steps: 10 })
    await gone(aside)
    assert.equal(settings(ui).ink, 'green')
    // 用键盘换工具，出来一会儿
    await press(ui, 'Shift+Cmd+U')
    await aside.waitFor()
    await gone(aside)

    await flip('自动隐藏工具')
    await page.mouse.move(...far)
    await away(true)
    // 路过不出来
    await page.mouse.move(near[0], near[1])
    await page.mouse.move(...far)
    await wait(300)
    await away(true)
    await page.mouse.move(near[0] - 30, near[1])
    await away(false)
    await rail.locator('[aria-label="高亮"]').click()
    await page.mouse.move(...far, { steps: 10 })
    await away(true)
    assert.deepEqual([settings(ui).hideTools, settings(ui).inksAside, settings(ui).pen], [true, true, 'highlight'])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('按住 ⌘ 显示各个按钮的快捷键，再按 ⇧ 只留用得到的；松开、按了别的键就收起', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const hints = page.locator('.hints')
  const all = () => page.locator('.hints kbd').allInnerTexts()
  try {
    await page.locator('.textLayer span').first().waitFor()
    await page.keyboard.down('Meta')
    await wait(150)
    assert.equal(await hints.count(), 0, '按一下就松开的不显示')
    await hints.waitFor()
    const shown = await all()
    for (const k of ['⌘5', '⌘J', '⇧⌘H', '⇧⌘L', '⇧⌘E', '⌘O', '⌘,', '⌥⌘I']) assert.ok(shown.includes(k), `${k} ${shown}`)
    // 按不了的不写
    assert.ok(!shown.includes('⌘Z') && !shown.includes('⌘↩'))
    await page.keyboard.down('Shift')
    await page.waitForFunction(() => [...document.querySelectorAll('.hints kbd')].every((k) => k.textContent.includes('⇧')))
    assert.ok((await all()).includes('⇧⌘H'))
    await page.keyboard.up('Shift')
    await page.keyboard.up('Meta')
    await gone(hints)
    // 用快捷键时不冒出来
    await page.keyboard.down('Meta')
    await page.keyboard.press('c')
    await wait(700)
    assert.equal(await hints.count(), 0)
    await page.keyboard.up('Meta')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('翻译自动用便宜的模型，设置里能换', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ native: 'zh', env: { FAKE_THRIFTY: '1' } })
  const { page } = ui
  const used = () => {
    const file = join(ui.base, 'data/models.txt')
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []
  }
  const translate = async (text) => {
    await ui.select(text, text, '', false)
    await page.locator('.looked').waitFor()
    await page.keyboard.press('Escape')
  }
  try {
    await page.locator('.textLayer span').first().waitFor()
    await press(ui, 'Shift+Cmd+L')
    await translate('Airports are important')
    assert.deepEqual(used(), ['gpt-x-luna'])
    await press(ui, 'Cmd+,')
    await page.getByRole('tab', { name: 'Codex', exact: true }).click()
    const field = page.locator('.settings .field', { hasText: '翻译模型' }).locator('select')
    assert.equal(await field.inputValue(), 'gpt-x-luna')
    await field.selectOption('gpt-x')
    await page.keyboard.press('Escape')
    await gone(page.locator('.settings'))
    await translate('The main challenge')
    assert.deepEqual(used(), ['gpt-x-luna', 'gpt-x'])
    assert.equal(settings(ui).translator, 'gpt-x')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
