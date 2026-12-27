// 做一件事以后，读到哪里、在看哪一边、打开着哪一处都还是原样。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { launch, ready, row, saved, slow } from './driver.mjs'

const LONG = Array.from({ length: 40 }, (_, i) => `In year ${i + 1} the airport added ${i + 3} routes and the city gained ${i + 5} thousand jobs.`).join(' ')
const view = (page, n) => page.locator('.toolbar .center [role=radio]').nth(n).click()
const shown = (page) => page.locator('.toolbar .center [role=radio][aria-checked=true]').innerText()
const preview = (page) => page.locator('.toolbar [aria-label="预览"]').click()
const submit = ({ page }) => page.locator('.dock .actions .primary').click()
/** 看这个版本；收着的一组先展开。 */
const go = async (page, name) => {
  const more = page.locator('.tree .toggle[aria-expanded="false"]')
  if (await more.count()) await more.first().click()
  await row(page, name).locator('button').first().click()
  await page.locator('.tree button[aria-current="true"]', { hasText: name }).waitFor()
}
/** 这几个字现在有多高，等它停下来；看不见时没有。 */
async function height(page, words, side = '') {
  let was
  for (let i = 0; i < 60 * slow; i++) {
    const now = await page.evaluate(([words, side]) => {
      const pane = document.querySelector(`.pane${side && `[data-side="${side}"]`}:not(.late)`)
      const span = pane && [...pane.querySelectorAll('.textLayer span')].find((e) => e.textContent.includes(words))
      const y = span && Math.round(span.getBoundingClientRect().top - pane.getBoundingClientRect().top)
      return y > 0 && y < pane.clientHeight ? y : null
    }, [words, side])
    if (i > 5 && now !== null && now === was) return now
    was = now
    await page.waitForTimeout(120)
  }
  return was
}

test('提交、换版本、换到另一边：正在读的那一段留在原处，页数不同也一样', { timeout: 120000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const READ = 'statistically indistinguishable'
  try {
    await ui.note('Airports are important', 'for cities.', `换成 ${LONG}`)
    await submit(ui)
    await ready(page, 2)
    await view(page, 1)
    await page.locator('.pane .page').last().evaluate((e) => e.scrollIntoView())
    await ui.note('We also look at volume', 'We also look at volume', '更有力')
    // 停在一段的中间，不是正好对着哪一页
    await page.locator('.pane').hover({ position: { x: 20, y: 300 } })
    await page.mouse.wheel(0, 37)
    const at = await height(page, READ)
    assert.ok(at > 100, `读到的一段在 ${at}`)
    // 对照时页面小一些，差不到一行就算在原处
    const still = async (what, side) => {
      const now = await height(page, READ, side)
      assert.ok(now !== null && Math.abs(now - at) < 20, `${what}：从 ${at} 到了 ${now}`)
    }
    await submit(ui)
    await page.locator('.dock.run').waitFor()
    await still('提交以后')
    await ready(page, 3)
    await still('改好以后')
    const pages = () => page.locator('.pane .page').count()
    const longer = await pages()
    await go(page, '原稿')
    assert.ok((await pages()) < longer, '原稿少一页')
    await still('原稿')
    await go(page, '版本 2')
    await still('版本 2')
    await view(page, 1)
    await preview(page)
    await still('版本 2 的新 PDF')
    await go(page, '版本 3')
    await still('版本 3')
    await view(page, 2)
    await still('对照', 'old')
    await still('对照', 'new')
    await go(page, '原稿')
    await still('由对照到原稿')
    // 停在最上面的，换到哪里都是最上面
    await page.evaluate(() => (document.querySelector('.pane').scrollTop = 0))
    await page.waitForTimeout(300)
    await go(page, '版本 3')
    await page.waitForTimeout(1200)
    assert.equal(await page.evaluate(() => document.querySelector('.pane').scrollTop), 0)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('在已有下级的版本里换方案：另存一版，还在原来那一边，那一处还开着', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const box = () => page.evaluate(() => Math.round(document.querySelector('.pane .boxes path.open')?.getBoundingClientRect().top ?? -1))
  try {
    await ui.note('We also look at volume', 'We also look at volume', '更有力', 3)
    await submit(ui)
    await ready(page, 2)
    await ui.note('Airports are important', 'for cities.', '删除')
    await submit(ui)
    await ready(page, 3)
    await go(page, '版本 2')
    await view(page, 1)
    await page.locator('.rows .row').first().click()
    await page.locator('.change-panel').waitFor()
    await page.waitForTimeout(700)
    const at = await box()
    assert.ok(at > 0)
    await page.keyboard.press('2')
    await page.keyboard.press('3')
    await page.locator('.tree button[aria-current="true"]', { hasText: '版本 4' }).waitFor()
    await page.waitForFunction(() => document.querySelectorAll('.change-panel .option')[3]?.ariaPressed === 'true')
    await ready(page, 4)
    await page.waitForTimeout(900)
    assert.match(await shown(page), /后/)
    assert.ok(Math.abs((await box()) - at) < 3, `框从 ${at} 到了 ${await box()}`)
    assert.deepEqual(saved(ui).versions.map((v) => v.changes.map((c) => c.chosen)), [[], [0], [0], [2]])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
