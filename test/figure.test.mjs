import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, slow } from './driver.mjs'

const ready = (page, n) => page.waitForFunction((n) => document.querySelectorAll('.tree circle.ready').length === n, n, { timeout: 40000 * slow })
const view = (page, n) => page.locator('.toolbar [role=radio]').nth(n).click()
/** 表格在新版面上换成了重新排好的图，里面那处只画框。 */
const swapped = (page) => page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] .crop canvas').length === 1 && document.querySelectorAll('.crop .frame').length === 1)

test('没有批注也能提交全文要求；表格浮现重新排好的样子，各方案都看得到图', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ fixture: 'report', env: { FAKE_DELAY: '200' } })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    const submit = page.locator('.dock .primary')
    assert.ok(await submit.isDisabled())
    await page.locator('.dock textarea').fill('表格换成英文')
    await submit.click()
    await page.locator('.rows .ask').waitFor()
    assert.equal(await page.locator('.rows .ask').innerText(), '表格换成英文')
    await ready(page, 2)
    assert.match(readFileSync(join(ui.base, 'data/asked.jsonl'), 'utf8'), /<request scope=\\"whole document\\">\\n表格换成英文/)
    assert.equal(await page.locator('.rows .row').count(), 3)

    // 修改前：表格框成一整块，指针移上去浮现新表格
    const box = page.locator('.pane .boxes path').first()
    await box.waitFor({ state: 'attached' })
    const b = await box.boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.1)
    await page.mouse.move(b.x + b.width / 2 + 2, b.y + b.height * 0.1)
    await page.locator('.peek canvas').waitFor()
    await ui.shot('figure-peek')
    await page.mouse.move(b.x + b.width / 2, b.y - 60)
    await page.locator('.peek').waitFor({ state: 'detached' })

    await view(page, 1)
    await swapped(page)
    await ui.shot('figure-after')
    // 编号印成页面上的样子，不露出标签名
    assert.match(await page.locator('.pane[data-side="new"] .patch').first().innerText(), /^表\s*2/)

    // 两个方案都排成图；选另一个时马上换上
    await page.locator('.rows .row').nth(2).click()
    await page.waitForFunction(() => document.querySelectorAll('.change-panel .fitted canvas').length === 3, null, { timeout: 30000 * slow })
    await ui.shot('figure-panel')
    assert.equal(await page.locator('.change-panel .tex').count(), 0)
    await page.locator('.change-panel .option').nth(2).click()
    await page.waitForFunction(() => document.querySelectorAll('.change-panel .option')[2].classList.contains('chosen') && document.querySelectorAll('.change-panel .fitted canvas').length === 3)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('Chat 改过的文件也能看修改前后；换回原文时另起版本', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ fixture: 'report' })
  const { page } = ui
  try {
    await page.locator('.chat-button').click()
    await page.locator('.chat textarea').fill('表格换成英文')
    await page.keyboard.press('Enter')
    const trust = page.locator('.request .primary')
    await Promise.race([trust.waitFor().then(() => trust.click()), page.locator('.edits').waitFor()]).catch(() => {})
    await ready(page, 2)
    await page.locator('.chat [aria-label="收起"]').click()
    assert.equal(await page.locator('.rows .row').count(), 4)
    assert.equal(await page.locator('.rows .row strong').first().innerText(), '表格换成英文')
    await swapped(page)
    await ui.shot('figure-chat')
    await view(page, 2)
    await page.waitForFunction(() => document.querySelectorAll('.pane').length === 2 && document.querySelectorAll('.pane[data-side="old"] .boxes path').length > 2)

    const source = readFileSync(join(ui.root, 'tables/loans.tex'), 'utf8')
    await page.locator('.rows .row').nth(3).click()
    await page.locator('.change-panel .option.original').click()
    await ready(page, 3)
    assert.equal(readFileSync(join(ui.root, 'tables/loans.tex'), 'utf8'), source)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
