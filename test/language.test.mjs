import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, reopen, row, slow } from './driver.mjs'

const settings = (ui) => JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8'))
const menu = (ui) =>
  ui.app.evaluate(({ Menu }) => {
    const all = (m) => m.items.flatMap((i) => [i.label, ...(i.submenu ? all(i.submenu) : [])])
    return all(Menu.getApplicationMenu()).filter(Boolean)
  })
/** 设置里叫这个名字的一行。 */
const field = (page, name) => page.locator('.field').filter({ has: page.locator(`> span:text-is("${name}")`) })
/** 页面上看得见或读屏能读到的中文；语言选项自己的名称除外。 */
const han = (page) =>
  page.evaluate(() => {
    const out = []
    const re = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) if (re.test(walk.currentNode.data) && !['简体中文', '繁體中文'].includes(walk.currentNode.data) && !walk.currentNode.parentElement.matches('option[lang]')) out.push(walk.currentNode.data)
    for (const e of document.querySelectorAll('*')) for (const a of ['aria-label', 'title', 'placeholder', 'alt']) if (re.test(e.getAttribute(a) ?? '')) out.push(`${a}=${e.getAttribute(a)}`)
    return out
  })
/** 文字超出按钮或标签、被裁掉的地方。 */
const clipped = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('button, h2, h3, label, .field > span, [role=radio]')]
      .filter((e) => e.checkVisibility() && !e.closest('.rows, .files, .tree, .options, .way, .textLayer') && e.scrollWidth > e.clientWidth + 1 && e.innerText.trim())
      .map((e) => `${e.className || e.tagName}: ${e.innerText} ${e.scrollWidth}>${e.clientWidth}`)
  )

/** 分段控件的底块没有对准所选一段的地方。 */
const adrift = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.segmented')].flatMap((s) => {
      const [a, b] = [s.querySelector('.thumb'), s.querySelector('[aria-checked=true]')].map((e) => e.getBoundingClientRect())
      return Math.abs(a.left - b.left) > 1 || Math.abs(a.right - b.right) > 1 ? [`${s.ariaLabel}: ${a.left}-${a.right} / ${b.left}-${b.right}`] : []
    })
  )

test('默认英文：各处没有中文、没有裁字；设置里切换即时生效并记住', { timeout: 180000 * slow }, async () => {
  let ui = await launch({ language: null })
  let { page } = ui
  const check = async (where) => {
    await page.waitForTimeout(450)
    if (process.env.SHOTS) await ui.shot(`en-${where}`)
    assert.deepEqual(await han(page), [], where)
    assert.deepEqual(await clipped(page), [], where)
    assert.deepEqual(await adrift(page), [], where)
  }
  try {
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'en-US')
    const labels = await menu(ui)
    assert.ok(labels.includes('Check for Updates…') && labels.includes('Side by Side'), labels.join())
    assert.deepEqual(labels.filter((l) => /[\u4e00-\u9fff]/.test(l)), [])
    await ui.note('Airports are important', 'for cities.', 'Change to Airports shape cities.')
    await ui.note('The main challenge', 'randomly assigned', 'Make this stronger', 3)
    await ui.note('Our estimate', 'exposure', 'Is this right?')
    await check('notes')
    await page.locator('.dock .primary').click()
    await check('working')
    await ready(page, 2)
    await check('after')
    await page.locator('.rows .row').first().click()
    await page.locator('.change-panel').waitFor()
    await check('options')
    await page.keyboard.press('Escape')
    await page.locator('.toolbar [role=radio]').nth(2).click()
    await check('split')
    await row(page, 'Original').locator('button').first().click()
    await ui.note('Airports are important', 'for cities.', 'Change to Airports are costly neighbors.')
    await ui.note('The rest of the paper', 'as follows', 'Delete')
    await page.locator('.dock .primary').click()
    await ready(page, 3)
    await row(page, 'Version 2').hover()
    await row(page, 'Version 2').locator('.tick').click()
    await page.locator('.picked .pill').click()
    await page.locator('.legend').waitFor()
    await check('compare')
    await page.locator('.picked .primary').click()
    await page.locator('.chat.open .conflicts').waitFor()
    await check('conflict')
    await page.locator('.way').first().click()
    await page.locator('.conflicts .primary').click()
    // 合并后，和合并前的两版收成一组
    await page.waitForFunction(() => document.querySelector('.tree .toggle') && document.querySelector('.tree .node.current.ready'), null, { timeout: 25000 * slow })
    await page.locator('.chat textarea').fill('What does the abstract claim?')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('.chat')?.textContent.includes('says the same'))
    await check('chat')
    await page.keyboard.press('Escape')
    // 最窄的窗口与边栏
    await ui.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 600))
    await page.evaluate(() => window.api.setSettings({ layout: { sidebar: 208, inspector: 252 } }))
    await ui.close()
    ui = await reopen(ui)
    page = ui.page
    await ui.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 600))
    await check('narrow')
    await page.locator('.tree .toggle').click()
    await ready(page, 4)
    await check('narrow-unfolded')
    for (const i of [1, 2]) {
      await page.locator('.toolbar [role=radio]').nth(i).click()
      await check(`narrow-${i}`)
    }
    await row(page, 'Version 2').hover()
    await row(page, 'Version 2').locator('.tick').click()
    await check('narrow-picked')
    await page.keyboard.press('Escape')
    await page.locator('.account').click()
    for (const name of ['General', 'Appearance', 'Codex', 'Paper', 'Recently Deleted', 'Storage', 'Logs']) {
      await page.getByRole('tab', { name }).click()
      await check(`settings-${name}`)
    }
    const show = (label) =>
      ui.app.evaluate(({ Menu }, label) => {
        const all = (m) => m.items.flatMap((i) => [i, ...(i.submenu ? all(i.submenu) : [])])
        all(Menu.getApplicationMenu()).find((i) => i.label === label).click()
      }, label)
    await show('Keyboard Shortcuts')
    await page.locator('.sheet.shortcuts').waitFor()
    await check('shortcuts')
    await show('Settings…')
    await page.getByRole('tab', { name: 'General' }).click()

    // 切换
    await field(page, 'Language').locator('select').selectOption('zh')
    await page.locator('.sheet h2', { hasText: '通用' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-CN')
    assert.deepEqual((await page.locator('.tree .name').allInnerTexts()), ['原稿', '版本 2–4', '版本 2', '版本 3', '版本 4'])
    assert.ok((await menu(ui)).includes('检查更新…'))
    assert.equal(settings(ui).language, 'zh')
    await ui.close()
    ui = await reopen(ui)
    page = ui.page
    await row(page, '版本 2–4').waitFor()
    await page.locator('.account').click()
    await page.getByRole('tab', { name: '通用' }).click()
    await field(page, '语言').locator('select').selectOption('en')
    await row(page, 'Versions 2–4').waitFor()
    assert.deepEqual(await han(page), [])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

/** 只在简体里用的字。 */
const SIMPLE = /[网络连录断开请败无启动响应时内档编译没个选还许读删后带进择写现会从载页装默认访达显夹这组并拆历对话关于隐闭辑贝贴屏处冲确复过钟检验滚侧几浅黄绿蓝论减设键导预览缩适宽边栏观划线签点发骤运问权绝诉继续项级颜标称条归为试体码给题样图错误储语订阅词额区结较余当来插荐缓视红练]/

test('繁体中文：各处没有简体字、没有裁字', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ language: 'zh-Hant' })
  const { page } = ui
  const check = async (where) => {
    await page.waitForTimeout(300)
    if (process.env.SHOTS) await ui.shot(`hant-${where}`)
    assert.deepEqual((await han(page)).filter((s) => SIMPLE.test(s)), [], where)
    assert.deepEqual(await clipped(page), [], where)
    assert.deepEqual(await adrift(page), [], where)
  }
  try {
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-TW')
    const labels = await menu(ui)
    assert.ok(labels.includes('檢查更新…') && labels.includes('側邊欄'), labels.join())
    assert.deepEqual(labels.filter((l) => SIMPLE.test(l)), [])
    await ui.note('Airports are important', 'for cities.', 'Change to Airports shape cities.')
    await ui.note('The main challenge', 'randomly assigned', 'Make this stronger', 3)
    await check('notes')
    await page.locator('.dock .pill').click()
    await check('group')
    await page.locator('.dock .pill').click()
    await page.locator('.dock .primary').click()
    await check('working')
    await ready(page, 2)
    await row(page, '版本 2').waitFor()
    await page.locator('.rows .row').first().click()
    await page.locator('.change-panel').waitFor()
    await check('options')
    await page.keyboard.press('Escape')
    await page.locator('.toolbar [role=radio]').nth(2).click()
    await check('split')
    await page.locator('.chat-button').click()
    await page.locator('.chat.open').waitFor()
    await check('chat')
    await page.keyboard.press('Escape')
    await page.locator('.account').click()
    for (const name of ['一般', '外觀', 'Codex', '論文', '最近刪除', '儲存空間', '記錄']) {
      await page.getByRole('tab', { name, exact: true }).click()
      await check(`settings-${name}`)
    }
    await page.locator('.sheet header .icon-button').click()
    await page.getByRole('button', { name: 'Skill' }).click()
    await check('skills')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
