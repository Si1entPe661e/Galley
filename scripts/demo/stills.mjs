// 主页的静图：真实操作出几个画面，截下来交给 cards.mjs。
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SIZE } from './take.mjs'

export async function shoot(dir, paper) {
  process.env.DEMO_SCALE = '3'
  const { launch, ready, row } = await import(resolve('test/driver.mjs'))
  mkdirSync(dir, { recursive: true })
  const ui = await launch({ fixture: paper, language: 'en', env: { ZHUPI_CODEX: resolve('scripts/demo/codex.mjs') } })
  const { page } = ui
  await ui.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), SIZE)
  await page.addStyleTag({ content: '* { scrollbar-width: none !important; caret-color: transparent !important; }' })
  await page.waitForTimeout(1000)
  const both = async (name) => {
    await page.mouse.move(640, 735)
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.waitForTimeout(1100)
      await page.screenshot({ path: join(dir, `${name}-${scheme}.png`) })
    }
    await page.emulateMedia({ colorScheme: 'light' })
  }
  const submit = async (n) => {
    await page.locator('.dock .primary').click()
    await ready(page, n, 60000)
    await page.waitForFunction(() => !document.querySelector('.toolbar .spinner, .dock .spinner'), null, { timeout: 60000 })
  }
  const open = (name) => row(page, name).locator('button').first().click()
  const speak = async (label) => {
    await page.locator('.account').click()
    await page.getByRole('tab', { name: 'General' }).click()
    await page.getByLabel('Native language').selectOption({ label })
    await page.keyboard.press('Escape')
    await page.locator('.settings').waitFor({ state: 'detached' })
    await page.evaluate(() => document.activeElement?.blur())
  }
  await speak('简体中文')
  await page.locator('.tools [data-ink="orange"]').click()
  await ui.note('It is very important', 'already noisy.', 'Cut the throat-clearing')
  await ui.note('A lot of people', 'in the literature', 'Say this in half the words', 3)
  await ui.note('Our estimate', 'in average exposure', 'Does 0.61 square with Table 1?')
  await ui.note('We think that', 'is maybe', 'Too hedgy')
  await submit(2)

  // 改在原处
  await page.locator('[aria-label="Hide Sidebar"]').click()
  await page.locator('.toolbar .center [role=radio]').nth(1).click()
  await page.locator('.pane').evaluate((e) => (e.scrollTop = 170))
  await both('changes')
  // 挑一种说法
  await page.locator('.rows .row').nth(1).click()
  await page.locator('.change-panel').waitFor()
  await both('options')
  // 译过的是第三种说法
  await page.locator('.option').nth(3).click()
  await page.keyboard.press('Escape')
  // 译文放在旁边
  const translate = async (item) => {
    await ui.app.evaluate(({ Menu }, i) => (Menu.prototype.popup = function ({ callback } = {}) { this.items.filter((x) => x.type !== 'separator')[i].click(); callback?.() }), item)
    await page.locator('.toolbar .translate').click()
  }
  await page.locator('[aria-label="Hide Inspector"]').click()
  await translate(3)
  await page.waitForFunction(() => { const all = [...document.querySelectorAll('.told:not(.bench)')]; return all.length > 6 && !all.some((e) => e.matches('.waiting')) })
  // 露出标题
  await page.locator('.pane').evaluateAll((all) => all.forEach((p) => (p.scrollTop = 92)))
  await page.waitForTimeout(600)
  await both('translation')
  await translate(0)
  await page.locator('[aria-label="Show Inspector"]').click()

  // 配色
  const dress = async (name) => {
    await page.locator('.account').click()
    await page.getByRole('tab', { name: 'Appearance' }).click()
    await page.getByRole('radio', { name }).click()
    await page.keyboard.press('Escape')
    await page.locator('.settings').waitFor({ state: 'detached' })
    await page.evaluate(() => document.activeElement?.blur())
  }
  await page.locator('[aria-label="Show Sidebar"]').click()
  await page.waitForTimeout(500)
  await speak('Not set')
  for (const [name, scheme] of [['Rosé Pine', 'light'], ['Gruvbox', 'light'], ['Nord', 'dark'], ['Tokyo Night', 'dark']]) {
    await dress(name)
    await page.emulateMedia({ colorScheme: scheme })
    await page.mouse.move(640, 735)
    await page.waitForTimeout(1100)
    await page.screenshot({ path: join(dir, `theme-${name.split(' ')[0].toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}.png`) })
  }
  await dress('Galley')
  await page.emulateMedia({ colorScheme: 'light' })

  // 从原稿另改一版，两版放在一页上比
  await open('Original')
  await ui.note('It is very important', 'quiet', 'Shorter')
  await ui.note('Households who dislike', 'dislike', 'Tighten')
  await ui.note('The rest of the paper', 'as follows', 'Drop the roadmap')
  await submit(3)
  await row(page, 'Version 2').hover()
  await row(page, 'Version 2').locator('.tick').click()
  await page.locator('.picked .pill').click()
  await page.locator('.legend').waitFor()
  await page.locator('.toolbar .center [role=radio]').nth(1).click()
  await page.waitForFunction(() => document.querySelectorAll('.pane .boxes path').length > 2)
  await both('compare')
  if (ui.errors.length) console.error(ui.errors)
  await ui.close()
}
if (process.argv[1].endsWith('stills.mjs')) await shoot(resolve(process.argv[2]), resolve(process.argv[3]))
