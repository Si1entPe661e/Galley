// 做一件事以后，读到哪里、在看哪一边、打开着哪一处都还是原样。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { choose, launch, ready, row, saved, slow } from './driver.mjs'

const LONG = Array.from({ length: 40 }, (_, i) => `In year ${i + 1} the airport added ${i + 3} routes and the city gained ${i + 5} thousand jobs.`).join(' ')
const view = (page, n) => page.locator('.toolbar .center [role=radio]').nth(n).click()
const shown = (page) => page.locator('.toolbar .center [role=radio][aria-checked=true]').innerText()
const shas = (page) => page.locator('.pane').evaluateAll((l) => l.map((p) => p.dataset.sha))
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

/** 把这几个字滚到视线处；返回在一侧看它们还在不在原处。 */
async function read(page, words, side = '') {
  const pane = page.locator(`.pane${side && `[data-side="${side}"]`}`)
  for (const sheet of await pane.locator('.page').all()) {
    await sheet.evaluate((e) => e.scrollIntoView())
    await sheet.locator('.textLayer span').first().waitFor({ state: 'attached' })
    if ((await sheet.locator('.textLayer').textContent()).includes(words)) break
  }
  await pane.hover({ position: { x: 20, y: 300 } })
  await page.mouse.wheel(0, (await height(page, words, side)) - (await pane.evaluate((e) => e.clientHeight * 0.4)))
  const at = await height(page, words, side)
  // 对照时页面小一些，差不到一行就算在原处
  return async (what, on = side) => {
    const now = await height(page, words, on)
    assert.ok(now !== null && Math.abs(now - at) < 20, `${what}：从 ${at} 到了 ${now}`)
  }
}

test('提交、换版本、换到另一边：正在读的那一段留在原处，页数不同也一样', { timeout: 120000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await ui.note('Airports are important', 'for cities.', `换成 ${LONG}`)
    await submit(ui)
    await ready(page, 2)
    await view(page, 1)
    await page.locator('.pane .page').last().evaluate((e) => e.scrollIntoView())
    await ui.note('We also look at volume', 'We also look at volume', '更有力')
    const still = await read(page, 'statistically indistinguishable')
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
    // 停在末尾的，对照着看过一圈，回来仍是末尾
    const rest = () => page.evaluate(() => { const { scrollHeight, clientHeight, scrollTop } = document.querySelector('.pane'); return scrollHeight - clientHeight - scrollTop })
    await view(page, 1)
    await page.waitForTimeout(1200)
    await page.evaluate(() => (document.querySelector('.pane').scrollTop = 1e6))
    for (const n of [2, 0, 2, 1]) {
      await page.waitForTimeout(900)
      await view(page, n)
    }
    await page.waitForTimeout(1200)
    assert.ok((await rest()) < 3, `离末尾还有 ${await rest()}`)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('并排的两侧一起换成另一份 PDF，页数不同：正在读的那一段也留在原处，一起滚、分开滚都一样', { timeout: 180000 * slow }, async () => {
  const ui = await launch({ native: 'zh' })
  const { page } = ui
  const pages = () => page.locator('.pane .page').count()
  const both = async (still, what) => {
    await still(what, 'old')
    await still(what, 'new')
  }
  /** 换过以后，两侧都换了，页数也变了。 */
  const other = async (go) => {
    const [n, was] = [await pages(), await shas(page)]
    await go()
    await page.waitForFunction((was) => [...document.querySelectorAll('.pane')].every((p, i) => p.dataset.sha !== was[i]), was)
    assert.notEqual(await pages(), n)
  }
  try {
    await ui.note('Airports are important', 'for cities.', `换成 ${LONG}`)
    await submit(ui)
    await ready(page, 2)
    await ui.note('Households who dislike noise', 'land is cheap.', `换成 ${LONG}`, 1, 'old')
    // 原文与译文并排
    await choose(page, () => page.locator('.toolbar .translate').click(), '原文与译文左右对照')
    await page.locator('.pane').nth(1).waitFor()
    await view(page, 1)
    let still = await read(page, 'contour was drawn', 'old')
    await other(() => preview(page))
    await still('版本 2 的新 PDF')
    await other(() => preview(page))
    await still('关掉预览')
    await view(page, 0)
    await other(() => submit(ui))
    await still('提交以后')
    await ready(page, 3)
    await other(() => go(page, '原稿'))
    await still('原稿')
    await go(page, '版本 3')
    await still('版本 3')
    await choose(page, () => page.locator('.toolbar .translate').click(), '原文')
    // 对照时在一个版本的历史里来回看
    await ui.note('We also look at volume', 'We also look at volume', '更有力', 1, 'old')
    await page.locator('.dock .actions .primary + .pill').click()
    await page.waitForFunction(() => document.querySelector('.inspector [aria-label="历史"]') && !document.querySelector('.dock.run'))
    await view(page, 2)
    still = await read(page, 'contour was drawn', 'old')
    await both(still, '对照')
    await page.locator('.inspector [aria-label="历史"]').click()
    const step = (n) => other(() => page.locator('.history .row').nth(n).click())
    await step(1)
    await both(still, '前一次')
    await step(0)
    await both(still, '最近一次')
    // 分开滚，两侧读着不同的两处：来回几次都不走样，中途只滚了一侧也一样
    await page.locator('.link').click()
    let right = await read(page, 'statistically indistinguishable', 'new')
    const apart = async (what) => {
      await still(`分开滚，左侧，${what}`)
      await right(`分开滚，右侧，${what}`)
    }
    for (const n of [1, 0, 1, 0]) {
      await step(n)
      await apart(n ? '前一次' : '最近一次')
    }
    await step(1)
    right = await read(page, 'plots the event-study', 'new')
    await step(0)
    await apart('滚过右侧以后')
    // 新写的一段只在这一次里有，读到它的开头，换走再回来仍在那里
    const top = () => page.evaluate(() => document.querySelector('.pane[data-side="old"]').scrollTop)
    await page.evaluate(() => (document.querySelector('.pane[data-side="old"]').scrollTop = 60))
    await page.waitForTimeout(300)
    await step(1)
    await page.waitForTimeout(900)
    await step(0)
    await page.waitForTimeout(900)
    assert.equal(await top(), 60)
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
