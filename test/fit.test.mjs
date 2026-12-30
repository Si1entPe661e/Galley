import assert from 'node:assert/strict'
import { cpSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, slow } from './driver.mjs'

const LONG = '2026_Zhou_Conformal-Prediction-under-Distribution-Shift'
const size = async (ui, w, h = 800) => {
  await ui.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h])
  await ui.page.waitForFunction((w) => innerWidth === w, w)
}
const width = (page, s) => page.locator(s).first().evaluate((e) => Math.round(e.getBoundingClientRect().width))
/** 拖动边栏的边，松手前后各看一次。 */
const drag = async (page, label, dx, see = async () => {}) => {
  const b = await page.locator(`.grip[aria-label="${label}"]`).boundingBox()
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 6 })
  await see()
  await page.mouse.up()
}
/** 名字显示成什么、多宽，它占的地方多宽。 */
const shown = (page, s) =>
  page.locator(s).evaluateAll((all) => all.map((e) => {
    const r = document.createRange()
    r.selectNodeContents(e)
    return { text: e.textContent, wide: r.getBoundingClientRect().width, room: e.getBoundingClientRect().width }
  }))
/** 放得下就是全名；放不下时省略中间，把地方用满。 */
const fits = (all, names) => {
  for (const [i, { text, wide, room }] of all.entries()) {
    assert.ok(wide <= room + 1, `${text} 超出了 ${wide} > ${room}`)
    if (text === names[i]) continue
    const [head, tail] = text.split('…')
    assert.ok(names[i].startsWith(head) && names[i].endsWith(tail), text)
    assert.ok(room - wide < 16, `${text} 旁边还空着 ${room - wide}`)
  }
}

test('长文件名：边栏拉多宽就显示多少，拉动时跟着变；没显示全时停在上面看得到全名', { timeout: 60000 * slow }, async () => {
  const names = [`${LONG}-Adoption.pdf`, `${LONG}-Risk-Control.pdf`]
  const ui = await launch({ prepare: (root) => names.forEach((n) => cpSync(join(root, 'main.pdf'), join(root, n))) })
  const { page } = ui
  const look = () => shown(page, '.files button[aria-label*="Zhou"] .middle')
  try {
    await size(ui, 1600)
    const before = await look()
    fits(before, names)
    assert.ok(before.every((x) => x.text.includes('…')))
    const row = page.locator(`.files button[aria-label="${names[0]}"]`)
    await row.hover()
    assert.equal(await row.getAttribute('title'), names[0])

    await drag(page, '边栏宽度', 150, async () => fits(await look(), names))
    const wider = await look()
    fits(wider, names)
    assert.ok(wider.every((x, i) => x.text.length > before[i].text.length + 10), JSON.stringify([before, wider]))
    await drag(page, '边栏宽度', 400)
    assert.deepEqual((await look()).map((x) => x.text), names)
    await row.hover()
    assert.equal(await row.getAttribute('title'), '')
    await drag(page, '边栏宽度', -900)
    fits(await look(), names)

    // 窗口变窄后，边栏比拉到过的窄：再拖时从看得到的宽度算起
    await drag(page, '边栏宽度', 900)
    assert.equal(await width(page, '.sidebar'), 560)
    await size(ui, 1000)
    assert.equal(await width(page, '.sidebar'), 400)
    await drag(page, '边栏宽度', -40)
    assert.equal(await width(page, '.sidebar'), 360)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('长名字在标签页、菜单和 @ 里：看得到结尾，短的不被挤掉，正看着的一页不滚出去', { timeout: 90000 * slow }, async () => {
  const project = 'Conformal prediction for language models under distribution shift, second resubmission'
  const files = [`${LONG}-Appendix.pdf`, `${LONG}.pdf`]
  const mixed = '机场Noise与房价Prices的关系2026年12月Draft第3稿给审稿人Referee看的版本'
  const ui = await launch({
    prepare: (root) => {
      mkdirSync(join(root, 'refs'))
      for (const f of [...files, 'Smith.pdf', `${mixed}.pdf`]) cpSync(join(root, 'main.pdf'), join(root, 'refs', f))
      cpSync(root, join(dirname(root), project), { recursive: true })
    }
  })
  const { page } = ui
  const press = (keys, ...paths) => ui.app.evaluate(({ Menu, dialog }, [keys, paths]) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths })
    const all = (m) => m.items.flatMap((i) => [i, ...(i.submenu ? all(i.submenu) : [])])
    all(Menu.getApplicationMenu()).find((i) => i.accelerator === keys).click()
  }, [keys, paths])
  try {
    await size(ui, 1600)
    await ui.select('The main challenge', 'randomly assigned')
    await page.keyboard.type('写得像@Zhou')
    await page.waitForFunction(() => document.querySelectorAll('.mention [role=option]').length === 2)
    fits(await shown(page, '.mention b .middle'), await page.locator('.mention b .middle').evaluateAll((all) => all.map((e) => e.dataset.text)))
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')

    await press('Cmd+T', ...files.map((f) => join(ui.root, 'refs', f)), join(ui.root, 'refs/Smith.pdf'))
    await page.waitForFunction(() => document.querySelector('.tabs [aria-selected=true]')?.ariaLabel === 'Smith' && document.querySelectorAll('.tabs li').length === 4)
    const tabs = await shown(page, '.tabs [role=tab] > .middle')
    fits(tabs, ['main', ...files.map((f) => f.slice(0, -4)), 'Smith'])
    assert.notEqual(tabs[1].text, tabs[2].text)
    await size(ui, 1000)
    await page.waitForFunction(() => {
      const [a, b] = [document.querySelector('.tabs [aria-selected=true]'), document.querySelector('.tabs ul')].map((e) => e.getBoundingClientRect())
      return a.left >= b.left - 1 && a.right <= b.right + 1
    })
    await size(ui, 1600)
    // 中英文混着的，字和字母之间不另外加空，量的和画的一样宽
    await press('Cmd+T', join(ui.root, 'refs', `${mixed}.pdf`))
    await page.waitForFunction((n) => document.querySelector('.tabs [aria-selected=true]')?.ariaLabel === n, mixed)
    fits(await shown(page, '.tabs [aria-selected=true] > .middle'), [mixed])

    await press('Cmd+O', join(ui.base, project))
    await page.waitForFunction((n) => document.querySelector('.folder span')?.textContent === n && document.querySelectorAll('.tabs li').length === 6, project)
    assert.deepEqual((await shown(page, '.tabs [aria-selected=true] > .middle')).map((x) => x.text), ['main'])
    await page.locator('.folder').click()
    await page.getByRole('menuitem', { name: project, exact: true }).waitFor()
    const [name, path] = await page.getByRole('menuitem', { name: project, exact: true }).evaluate((e) => ['.label', '.sub'].map((s) => e.querySelector(s).getBoundingClientRect().width))
    assert.ok(name > path * 2, `${name} ${path}`)
    assert.equal(await page.locator('.menu .label').nth(2).textContent(), 'paper')
    await page.keyboard.press('Escape')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('长组名和长版本名：不把检查器撑宽，工具栏有多少地方就写多少', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const group = 'Everything the second referee asked for in December'
  const names = ['Version sent to the coauthors before the seminar', 'Shorter version for the conference in Austin']
  const inside = async (where) =>
    assert.deepEqual(await page.evaluate(() => {
      const edge = document.querySelector('.inspector').getBoundingClientRect().right
      return [...document.querySelectorAll('.inspector .row *')].filter((e) => e.getBoundingClientRect().right > edge).map((e) => e.className || e.tagName)
    }), [], where)
  try {
    await size(ui, 1600)
    await page.locator('.dock .pill').click()
    await page.locator('.dock input').click()
    await page.keyboard.type(group)
    await page.keyboard.press('Enter')
    await page.locator('.groups li').waitFor()
    assert.equal(await page.locator('.groups strong').innerText(), group)
    await ui.select('Airports are important', 'for cities.')
    await page.locator('.joins .pill').first().click()
    await page.keyboard.type('Change to Airports shape cities.')
    await page.keyboard.press('Enter')
    await page.locator('.inspector .tag').waitFor()
    await inside('默认')
    // 页边的组名写到工具栏前面为止
    const [text, tools] = await page.evaluate(() => [document.querySelector('.numbers .name').getBoundingClientRect().right, document.querySelector('.tools').getBoundingClientRect().left])
    assert.ok(text <= tools, `${text} ${tools}`)
    await drag(page, '检查器宽度', 900)
    await inside('最窄')

    await page.locator('.dock .primary').click()
    await ready(page, 2)
    const rows = page.locator('.tree li')
    const rename = async (i) => {
      await rows.nth(i).locator('button').first().dblclick()
      await page.locator('.tree input').fill(names[i - 1])
      await page.keyboard.press('Enter')
      await rows.nth(i).locator('.name', { hasText: names[i - 1] }).waitFor()
    }
    await rename(1)
    await page.locator('.folder').hover()
    await rows.nth(1).locator('.name').hover()
    assert.equal(await rows.nth(1).locator('.name').getAttribute('title'), names[0])
    await rows.nth(0).locator('button').first().click()
    await ui.note('Airports are important', 'for cities.', 'Change to Airports are costly neighbors.')
    await page.locator('.dock .primary').click()
    await ready(page, 3)
    await rename(2)
    for (const i of [1, 2]) {
      if (await rows.nth(i).evaluate((e) => e.classList.contains('on'))) continue
      await rows.nth(i).hover()
      await rows.nth(i).locator('.tick').click()
    }
    await page.locator('.picked .pill').click()
    await page.locator('.legend').waitFor()
    const cut = () => page.locator('.toolbar .segmented .name').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1).length)
    await size(ui, 1900)
    await page.waitForFunction(() => [...document.querySelectorAll('.toolbar .segmented .name')].every((e) => e.scrollWidth <= e.clientWidth + 1))
    await size(ui, 1300)
    assert.equal(await cut(), 2)
    // 短的那段不占着用不上的地方
    const last = await page.locator('.toolbar [role=radio]').last().evaluate((e) => e.getBoundingClientRect().width)
    assert.ok(last < 90, String(last))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
