import assert from 'node:assert/strict'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, slow } from './driver.mjs'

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
    // 表格用编号和标题称呼，下面写改了哪几格，不露出源码
    const table = page.locator('.rows .row').nth(2)
    await table.locator('strong', { hasText: /^表 1/ }).waitFor()
    assert.equal(await table.locator('strong').innerText(), '表 1　分馆—周度借阅面板的描述性统计')
    assert.match(await table.locator('q').innerText(), /^变量 →\s/)
    assert.doesNotMatch(await page.locator('.rows').innerText(), /\\[a-z]|tabular/)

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

test('Codex 还没写完，改好的表格就能看前后对比；写完后接着能改选', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ fixture: 'report', env: { FAKE_DELAY: '200', FAKE_HOLD: '1' } })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    await page.locator('.dock textarea').fill('表格换成英文')
    await page.locator('.dock .primary').click()
    const rows = page.locator('.rows .row')
    await page.waitForFunction(() => document.querySelectorAll('.rows .row').length === 3, null, { timeout: 30000 * slow })
    assert.equal(await page.locator('.dock.run').count(), 1, '还在修改')
    await page.waitForFunction(() => document.querySelectorAll('.pane .boxes path').length === 3)

    await rows.nth(2).click()
    await page.waitForFunction(() => document.querySelectorAll('.change-panel .fitted canvas').length === 2, null, { timeout: 40000 * slow })
    await ui.shot('early-panel')
    // 还没写完时只看
    assert.equal(await page.locator('.change-panel footer').count(), 0)
    await page.locator('.change-panel .option.original').click()
    assert.ok(await page.locator('.change-panel .option').nth(1).evaluate((el) => el.classList.contains('chosen')))

    await view(page, 1)
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] .crop canvas').length === 1, null, { timeout: 20000 * slow })
    await page.waitForFunction(() => !document.querySelector('.toolbar [aria-label="预览"]').disabled, null, { timeout: 40000 * slow })
    await page.locator('.toolbar [aria-label="预览"]').click()
    await page.waitForFunction(() => /Observations/.test(document.querySelector('.pane[data-side="new"] .textLayer')?.textContent ?? ''), null, { timeout: 20000 * slow })
    await rows.nth(2).click()
    await page.locator('.change-panel').waitFor()
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] .boxes path').length === 1)
    assert.equal(await page.locator('.rows .draft').count(), 0, '已经列出的不重复')
    await ui.shot('early-preview')

    writeFileSync(join(ui.base, 'data/go'), '')
    await ready(page, 2)
    await page.locator('.change-panel footer').waitFor()
    await page.waitForFunction(() => document.querySelectorAll('.change-panel .fitted canvas').length === 3, null, { timeout: 40000 * slow })
    assert.equal(await page.locator('.rows .problem').count(), 0)
    assert.equal(await rows.count(), 3)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('整篇改成双栏、加页眉页脚：修改后直接看重新排好的，可以并排对照', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ env: { FAKE_DELAY: '200' } })
  const { page } = ui
  try {
    await page.locator('.dock textarea').fill('改成双栏，加页眉页脚')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    assert.equal(await page.locator('.rows .problem').count(), 0)
    assert.deepEqual(await page.locator('.rows .row').allInnerTexts(), ['分栏', '页眉页脚'])
    await view(page, 1)
    // 正文分在两栏，页眉在第二页
    const pane = page.locator('.pane[data-side="new"]')
    await pane.locator('.textLayer span', { hasText: 'Airport Noise' }).first().waitFor()
    await page.waitForFunction(() => {
      const p = document.querySelector('.pane[data-side="new"] .page').getBoundingClientRect()
      return [...document.querySelectorAll('.pane[data-side="new"] .page:first-child .textLayer span')].some((s) => s.getBoundingClientRect().left > p.left + p.width / 2)
    })
    assert.equal(await page.locator('.pane .boxes path').count(), 0)
    await ui.shot('layout-after')
    await view(page, 2)
    await page.waitForFunction(() => document.querySelectorAll('.pane').length === 2)
    await page.waitForTimeout(900)
    await ui.shot('layout-split')
    await page.locator('.rows .row').nth(1).click()
    await page.locator('.change-panel').waitFor()
    await ui.shot('layout-panel')
    assert.match(await page.locator('.change-panel').innerText(), /fancyhead/)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('表格放在文件夹之外、一格一格改：整张表格一处，列表写明改了什么；改宏不乱框页面', { timeout: 120000 * slow }, async () => {
  const outside = (root) => {
    renameSync(join(root, 'tables'), join(root, '../tables'))
    const main = readFileSync(join(root, 'main.tex'), 'utf8')
    writeFileSync(join(root, 'main.tex'), main.replace('\\input{tables/', '\\input{\\tabledir/').replace('% 表格统一', '\\newcommand{\\tabledir}{../tables}\n% 表格统一'))
  }
  const ui = await launch({ fixture: 'report', env: { FAKE_DELAY: '200' }, prepare: outside })
  const { page } = ui
  try {
    await page.locator('.dock textarea').fill('逐格换成英文')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    assert.equal(await page.locator('.rows .problem').count(), 0)
    const rows = page.locator('.rows .row')
    assert.equal(await rows.count(), 2)
    assert.equal(await page.locator('.rows .ask').innerText(), '逐格换成英文')
    assert.equal(await rows.nth(0).innerText(), '排版命令')
    await rows.nth(1).locator('strong', { hasText: /^表 1　分馆—周度借阅面板的描述性统计$/ }).waitFor()
    assert.match(await rows.nth(1).locator('q').innerText(), /^变量 →\sVariable　观测值 →\sObservations/)

    // 宏在页面上没有位置：看得到内容，但不框住别处
    await rows.nth(0).click()
    await page.locator('.change-panel').waitFor()
    assert.match(await page.locator('.change-panel').innerText(), /footnotesize/)
    assert.equal(await page.locator('.pane .boxes path.open').count(), 0)
    await ui.shot('outside-macro')

    await rows.nth(1).click()
    await page.waitForFunction(() => document.querySelectorAll('.change-panel .fitted canvas').length === 2 && document.querySelectorAll('.pane .boxes path').length === 1, null, { timeout: 30000 * slow })
    await ui.shot('outside-table')
    assert.match(readFileSync(join(ui.root, '../tables/loans.tex'), 'utf8'), /变量/)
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
    assert.equal(await page.locator('.rows .ask').innerText(), '表格换成英文')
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
