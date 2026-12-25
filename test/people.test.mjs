// 谁写的批注、谁做的修改：页面上、批注列表、修改列表和版本列表里都是同一个头像；只有一个人时没有。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kept, launch, ready, reopen, row, saved, second, slow } from './driver.mjs'

/** 这几处的头像，写成“字 全名”，几个人的隔开。 */
const faces = (page, sel) => page.locator(sel).evaluateAll((l) => l.map((e) => [...e.querySelectorAll('.who abbr')].filter((x) => x.checkVisibility()).map((x) => `${x.textContent} ${x.title}`).join('、')))
const submit = async (page, n) => {
  await page.locator('.dock .primary').click()
  await ready(page, n)
}
const go = async (page, name) => {
  await row(page, name).locator('button').first().click()
  await page.locator('.tree button[aria-current="true"]', { hasText: name }).waitFor()
}
const tab = (page, name) => page.locator('.inspector [role=radio]', { hasText: name }).first().click()
/** 页边的头像，从上到下。 */
const margin = (page) => page.locator('.page .author').evaluateAll((l) => l.map((e) => [e.getBoundingClientRect().top, e.textContent]).sort((a, b) => a[0] - b[0]).map((x) => x[1]))

test('一个人时没有头像，另一个人做过事以后四处都有', { timeout: 120000 * slow }, async () => {
  let ui = await launch({ language: 'en' })
  let ben
  const shots = async ({ page, shot }, name) => {
    if (process.env.SHOTS) for (const colorScheme of ['dark', 'light']) { await page.emulateMedia({ colorScheme }); await page.waitForTimeout(700); await shot(`${name}-${colorScheme}`) }
  }
  try {
    await ui.note('Airports are important', 'for cities.', '直接些', 2)
    await submit(ui.page, 2)
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await kept(ui, [1, 1], 'main', () => saved(ui).versions.map((v) => v.annotations.length))
    assert.equal(await ui.page.locator('.who').count(), 0)
    assert.deepEqual(await ui.page.locator('.badge').allInnerTexts(), ['2'])
    const alone = await ui.page.locator('.numbers text').evaluateAll((l) => l.map((t) => [t.getAttribute('x'), t.textContent]))
    await ui.close()

    // Ben 在原稿上另改一版，再在上面写一条
    ben = await second(ui)
    const { page } = ben
    await go(page, '原稿')
    await ben.note('The rest of the paper', 'as follows', '删除')
    await submit(page, 3)
    await ben.note('A lot of people', 'live near airports', '写具体些')
    await tab(page, '修改')
    await page.waitForFunction(() => document.querySelectorAll('.page .author').length === 2)
    assert.deepEqual(await margin(page), ['B', 'B'])
    assert.deepEqual(await faces(page, '.rows .row'), ['B Ben'])
    assert.deepEqual(await faces(page, '.tree li:not(.round)'), ['', 'A Ann', 'B Ben'], '原稿不是谁做的')
    await ben.close()

    // 回到 Ann：同样的头像；她写的和 Ben 写的各标各的
    ui = await reopen(ui)
    const own = ui.page
    await go(own, 'Version 2')
    await tab(own, 'Comments')
    assert.deepEqual(await faces(own, '.rows .row'), ['A Ann'])
    await own.waitForFunction(() => document.querySelectorAll('.page .author').length === 2)
    assert.deepEqual(await margin(own), ['A', 'A'])
    // 序号还在原来的地方，头像在它左边，都在页边里；修改的头像和方案数并排
    assert.deepEqual(await own.locator('.numbers text').evaluateAll((l) => l.map((t) => [t.firstChild.getAttribute('x') ?? t.getAttribute('x'), t.textContent])), alone)
    const at = await own.evaluate(() => {
      const box = (e) => (({ left, right, top, height }) => ({ left, right, mid: top + height / 2 }))(e.getBoundingClientRect())
      const [note, change] = [...document.querySelectorAll('.page .author')].map(box).sort((a, b) => a.left - b.left)
      return { note, change, ...Object.fromEntries(['.badge', '.numbers text', '.page'].map((s) => [s, box(document.querySelector(s))])) }
    })
    assert.ok(at.note.left > at['.page'].left && at.note.right < at['.numbers text'].left && Math.abs(at.note.mid - at['.numbers text'].mid) < 3, JSON.stringify(at))
    assert.ok(at.change.right <= at['.badge'].left && at['.badge'].right < at['.page'].right && Math.abs(at.change.mid - at['.badge'].mid) < 3, JSON.stringify(at))
    await shots(ui, 'who-comments')

    // 合起来：Ben 改的还是 Ben 的，版本是 Ann 的；整组一起看也一样
    await row(own, 'Version 3').hover()
    await row(own, 'Version 3').locator('.tick').click()
    await own.locator('.picked .primary').click()
    await ready(own, 4)
    const last = saved(ui).versions.at(-1)
    assert.deepEqual([last.author, last.changes.map((c) => c.author)], ['ann', ['ben']])
    await tab(own, 'Changes')
    assert.deepEqual(await faces(own, '.rows .row'), ['B Ben'])
    assert.deepEqual(await faces(own, '.tree .round'), ['A Ann、B Ben'])
    await shots(ui, 'who-merged')
    await own.locator('.tree .round button').first().click()
    await own.waitForFunction(() => document.querySelectorAll('.rows .row').length === 2)
    assert.deepEqual(await faces(own, '.rows .row'), ['A Ann', 'B Ben'])
    await own.locator('.rows .row').nth(1).click()
    assert.deepEqual(await faces(own, '.change-panel header'), ['B Ben'])
    assert.deepEqual([...ui.errors, ...ben.errors], [])
  } finally {
    await ui.close().catch(() => {})
    await ben?.close().catch(() => {})
  }
})
