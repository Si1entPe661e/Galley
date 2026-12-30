import assert from 'node:assert/strict'
import { cpSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { choose, kept, launch, reopen, slow } from './driver.mjs'

const settings = (ui) => JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8'))
const at = (page, name) => page.waitForFunction((n) => document.querySelector('.folder span')?.textContent === n && document.querySelector('.page canvas'), name)
const projects = (page, label) => choose(page, () => page.locator('.folder').click(), label)
const labels = (all) => all.map((it) => it.label)
const shot = async (ui, name) => process.env.SHOTS && (await ui.page.waitForTimeout(400), await ui.shot(name))

/** 两个项目，后打开的 other 在前。 */
async function two() {
  const ui = await launch({ prepare: (root) => cpSync(root, join(dirname(root), 'other'), { recursive: true }) })
  await ui.app.evaluate(({ dialog }, dir) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })), join(ui.base, 'other'))
  await projects(ui.page, '打开文件夹…')
  await at(ui.page, 'other')
  return ui
}

test('归档正在看的项目：换到下一个，能撤销，也能从已归档里打开；都归档了也找得回来', { timeout: 120000 * slow }, async () => {
  let ui = await two()
  let { page } = ui
  const [paper, other] = [ui.root, join(ui.base, 'other')]
  try {
    assert.deepEqual(labels(await projects(page)), ['打开文件夹…', 'other', 'paper', '归档“other”', '删除“other”…'])
    await projects(page, '归档“other”')
    await at(page, 'paper')
    await page.locator('.toast', { hasText: '“other”已归档' }).getByRole('button', { name: '撤销' }).click()
    await at(page, 'other')
    assert.deepEqual([settings(ui).recents, settings(ui).archived], [[other, paper], []])

    await projects(page, '归档“other”')
    await at(page, 'paper')
    const all = await projects(page)
    assert.deepEqual(labels(all), ['打开文件夹…', 'paper', '已归档', '归档“paper”', '删除“paper”…'])
    assert.deepEqual(labels(all[2].items), ['other'])
    if (process.env.SHOTS) {
      await page.locator('.folder').click()
      await page.getByRole('menuitem', { name: '已归档' }).hover()
      await shot(ui, 'projects-menu')
      await page.keyboard.press('Escape')
      await page.locator('.menus').waitFor({ state: 'detached' })
    }

    // 一个也不剩：重新启动也不会自己打开
    await projects(page, '归档“paper”')
    await page.locator('.welcome .start').waitFor()
    assert.equal(await page.locator('.sidebar, .pane').count(), 0)
    await ui.close()
    ui = await reopen(ui, {}, '.welcome .start')
    page = ui.page
    await shot(ui, 'projects-none')
    const away = await choose(page, () => page.getByRole('button', { name: '已归档' }).click(), 'other')
    assert.deepEqual(labels(away), ['paper', 'other'])
    await at(page, 'other')
    assert.deepEqual([settings(ui).recents, settings(ui).archived], [[other], [paper]])
    assert.ok(existsSync(join(other, '.galley/objects')))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('删除项目：默认只移出列表；勾上才把版本和批注移到废纸篓，论文的文件都还在', { timeout: 120000 * slow }, async () => {
  const ui = await two()
  const { page } = ui
  const other = join(ui.base, 'other')
  const sheet = page.locator('.sheet.erasing:not(.leaving *)')
  const box = sheet.getByRole('checkbox')
  const files = (dir) => readdirSync(dir).filter((f) => !f.startsWith('.')).sort()
  const was = [files(ui.root), files(other)]
  try {
    // 取消时什么也不变
    await projects(page, '删除“other”…')
    await sheet.getByRole('button', { name: '取消' }).click()
    await sheet.waitFor({ state: 'detached' })
    assert.deepEqual(settings(ui).recents, [other, ui.root])

    await projects(page, '删除“other”…')
    assert.equal(await box.getAttribute('aria-checked'), 'false')
    // 点得到不等于看得见：居中，不透明
    await page.waitForFunction(() => {
      const e = document.querySelector('.sheet.erasing')
      const r = e.getBoundingClientRect()
      return getComputedStyle(e).opacity === '1' && Math.hypot(r.left + r.width / 2 - innerWidth / 2, r.top + r.height / 2 - innerHeight / 2) < 2
    })
    assert.match(await box.innerText(), /同时删除版本和批注\s*\.galley/)
    await shot(ui, 'projects-delete')
    await sheet.getByRole('button', { name: '删除' }).click()
    await at(page, 'paper')
    await sheet.waitFor({ state: 'detached' })
    assert.ok(existsSync(join(other, '.galley/objects')))
    assert.deepEqual(labels(await projects(page)), ['打开文件夹…', 'paper', '归档“paper”', '删除“paper”…'])

    // 写了批注，连同批注一起删
    await ui.note('Airports are important', 'for cities.', '简洁')
    await kept(ui, [['简洁']])
    await projects(page, '删除“paper”…')
    await box.click()
    assert.equal(await box.getAttribute('aria-checked'), 'true')
    const [r, g, b] = (await box.evaluate((e) => {
      const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')
      c.fillStyle = getComputedStyle(e).color
      c.fillRect(0, 0, 1, 1)
      return [...c.getImageData(0, 0, 1, 1).data]
    }))
    assert.ok(r > g + 80 && r > b + 80, `标红：${[r, g, b]}`)
    await shot(ui, 'projects-delete-edits')
    await sheet.getByRole('button', { name: '删除' }).click()
    await page.locator('.welcome .start').waitFor()
    await page.locator('.toast', { hasText: '“paper”的版本和批注已移到废纸篓' }).waitFor()
    // 在废纸篓里看得到，也不会又被写回来
    assert.ok(existsSync(join(ui.base, 'data/trash/paper.galley/objects')))
    await page.evaluate(() => dispatchEvent(new Event('focus')))
    await page.waitForTimeout(1500)
    assert.ok(!existsSync(join(ui.root, '.galley')))
    assert.deepEqual([files(ui.root), files(other)], was)
    const { recents, archived, homes, pdf } = settings(ui)
    assert.deepEqual([recents, archived, Object.keys(homes), pdf], [[], [], [other], undefined])

    // 重新打开，从头开始
    await ui.app.evaluate(({ dialog }, dir) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })), ui.root)
    await page.getByRole('button', { name: '打开文件夹' }).click()
    await at(page, 'paper')
    await kept(ui, [[]])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
