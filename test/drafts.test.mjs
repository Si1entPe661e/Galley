import assert from 'node:assert/strict'
import { appendFileSync, copyFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { answer, comments, disk, front, kept, launch, ready, reopen, row, saved, slow } from './driver.mjs'

const twoPapers = (root) => copyFileSync(join(root, 'main.pdf'), join(root, 'other.pdf'))
/** 换到这一篇，等它有 versions 个版本。 */
async function go({ page }, name, versions) {
  await page.locator(`.files button[aria-label="${name}"]`).click()
  await page.waitForFunction(([name, n]) => document.querySelector(`.files button[aria-label="${name}"]`)?.getAttribute('aria-current') === 'true' && document.querySelectorAll('.tree li').length === n && !document.querySelector('.panes.away'), [name, versions])
  await page.locator('.pane .textLayer span').first().waitFor()
}
const notes = ({ page }) => page.locator('.inspector .segmented button', { hasText: '批注' }).click()
/** 让页面换一种排法，等新的一层文字来了再往下。 */
async function relaid({ page }, act) {
  await page.evaluate(() => document.querySelectorAll('.textLayer').forEach((e) => (e.dataset.was = '')))
  await act()
  await page.waitForFunction(() => document.querySelector('.pane .textLayer:not([data-was]) span') && !document.querySelector('.pane[data-scaling]'))
}
/** 菜单里的一项。 */
const command = (ui, name) => ui.app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0].webContents.send('command', name), name)
/** 在页面上框选一块。 */
async function box({ page }) {
  await page.locator('.tools [aria-label^="框选"]').click()
  const q = await page.locator('.pane .page').first().boundingBox()
  const [x, y] = [q.x + q.width * 0.2, Math.max(q.y + 60, 200)]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 220, y + 110, { steps: 6 })
  await page.mouse.up()
  await page.locator('.composer textarea').waitFor()
}

test('写到一半的批注：点提交就一起提交；看别处、换论文都先存下，整体要求和分组回来还在', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ prepare: twoPapers })
  const { page } = ui
  const type = async (from, to, text) => {
    await ui.select(from, to)
    await page.keyboard.type(text)
  }
  try {
    await page.fill('.dock textarea', '语气平实')
    await type('The main challenge', 'randomly assigned', '更有力')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    const { request, overall } = saved(ui).versions[1]
    assert.deepEqual([request.map((a) => a.comment), overall], [['更有力'], '语气平实'])

    // 看一处修改、换视图、分组
    await type('Our estimate', 'one-decibel', '看修改')
    await page.locator('.inspector .rows .row').first().click()
    await page.locator('.change-panel').waitFor()
    await kept(ui, [['更有力'], ['看修改']])
    await page.keyboard.press('Escape')
    await type('Airports are important', 'for cities.', '换视图')
    await page.locator('.toolbar [aria-label="预览"]').click()
    await kept(ui, [['更有力'], ['看修改', '换视图']])
    await relaid(ui, () => page.locator('.toolbar [aria-label="预览"]').click())
    await notes(ui)
    await type('Our estimate', 'one-decibel', '分组')
    await page.locator('.dock .pill', { hasText: '分组' }).click()
    await kept(ui, [['更有力'], ['看修改', '换视图', '分组']])
    await page.locator('.dock input').fill('同一组')
    await page.locator('.dock textarea').fill('一起改')

    // 换一篇再回来
    await go(ui, 'other.pdf', 1)
    assert.equal(await page.locator('.dock input').count(), 0)
    await page.fill('.dock textarea', '另一篇的要求')
    await type('The main challenge', 'randomly assigned', '另一篇')
    await go(ui, 'main.pdf', 2)
    await kept(ui, [['另一篇']], 'other')
    await notes(ui)
    assert.deepEqual([await page.locator('.dock input').inputValue(), await page.locator('.dock textarea').inputValue()], ['同一组', '一起改'])
    await go(ui, 'other.pdf', 1)
    assert.equal(await page.locator('.dock textarea').inputValue(), '另一篇的要求')
    await kept(ui, [['更有力'], ['看修改', '换视图', '分组']])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('写到一半时退出、关窗口，或新的一版自己来了：批注都留下，也不会重复', { timeout: 90000 * slow }, async () => {
  let ui = await launch()
  const type = async (from, to, text) => {
    await ui.select(from, to)
    await ui.page.keyboard.type(text)
  }
  try {
    await type('The main challenge', 'randomly assigned', '退出')
    const start = Date.now()
    await ui.close()
    assert.ok(Date.now() - start < 2500 * slow, `${Date.now() - start}`)
    assert.deepEqual(comments(ui), [['退出']])

    // 在别处改了源文件，问 Codex 之前收成了一版
    ui = await reopen(ui)
    await type('Our estimate', 'one-decibel', '新的一版')
    appendFileSync(join(ui.root, 'sections/results.tex'), '\nAn extra sentence written elsewhere.\n')
    await ui.page.evaluate(() => window.api.chatOpen().then(() => window.api.chatSend('这篇讲了什么？', null)))
    await ui.page.waitForFunction(() => document.querySelectorAll('.tree li').length === 2)
    await kept(ui, [['退出', '新的一版'], []])
    assert.equal(await ui.page.locator('.composer').count(), 0)
    assert.deepEqual(ui.errors, [])

    await ui.page.locator('.pane .textLayer span').first().waitFor()
    await type('Airports are important', 'for cities.', '关窗口')
    const closed = ui.page.waitForEvent('close')
    await ui.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await closed
    await kept(ui, [['退出', '新的一版'], ['关窗口']])
  } finally {
    await ui.close().catch(() => {})
  }
})

test('提交：只写着第一条也能交；磁盘慢时连点两次、马上换论文，都只交这一篇的，正在存的也在里面', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ prepare: twoPapers })
  const { page } = ui
  const submit = page.locator('.dock .primary')
  const asked = (pdf) => saved(ui, pdf).versions.map((v) => v.request.map((a) => a.comment).sort())
  try {
    assert.ok(await submit.isDisabled())
    await ui.select('The main challenge', 'randomly assigned')
    assert.ok(await submit.isDisabled())
    await page.keyboard.type('只有这一条')
    await submit.click()
    await kept(ui, [[], ['只有这一条']], 'main', asked)
    await ready(page, 2)

    // 另一篇里有一条还不想提交的
    await go(ui, 'other.pdf', 1)
    await ui.note('Our estimate', 'one-decibel', '还没想好')
    await go(ui, 'main.pdf', 2)
    await notes(ui)
    await page.fill('.dock textarea', '语气平实')
    await box(ui)
    await page.keyboard.type('改成三线表')
    await disk(ui, { ms: 400, first: 3 })
    await submit.click()
    await submit.click({ timeout: 300 }).catch(() => {})
    await page.locator('.files button[aria-label="other.pdf"]').click()
    await kept(ui, [[], ['只有这一条'], ['改成三线表']], 'main', asked)
    await kept(ui, [[]], 'other', () => asked('other'))
    assert.deepEqual(saved(ui).versions.map((v) => v.overall), ['', '', '语气平实'])
    assert.deepEqual(saved(ui, 'other').versions[0].annotations.map((a) => [a.comment, a.submitted]), [['还没想好', false]])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('写到一半的组：换论文以后退出，写在那一篇里；在别的版本上提交，它还在原来的版本上', { timeout: 90000 * slow }, async () => {
  let ui = await launch({ prepare: twoPapers })
  const start = async (name, ask) => {
    await ui.page.locator('.dock .pill', { hasText: '分组' }).click()
    await ui.page.locator('.dock input').fill(name)
    await ui.page.locator('.dock textarea').fill(ask)
  }
  const groups = (pdf) => saved(ui, pdf).versions.map((v) => (v.groups ?? []).map((g) => [g.name, g.comment, g.notes.length]))
  try {
    await ui.note('The main challenge', 'randomly assigned', '甲')
    await start('语气', '改得平实')
    await go(ui, 'other.pdf', 1)
    await ui.close()
    assert.deepEqual(groups('main'), [[['语气', '改得平实', 0]]])

    ui = await reopen(ui)
    const { page } = ui
    await go(ui, 'main.pdf', 1)
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await notes(ui)
    await ui.note('Our estimate', 'one-decibel', '乙')
    await start('数据', '补上来源')
    await row(page, '原稿').locator('button').first().click()
    await page.waitForFunction(() => !document.querySelector('.dock input'))
    await ui.note('Airports are important', 'for cities.', '丙')
    await page.locator('.dock .primary').click()
    await ready(page, 3)
    await row(page, '版本 2').locator('button').first().click()
    await notes(ui)
    await page.locator('.dock input').waitFor()
    assert.deepEqual([await page.locator('.dock input').inputValue(), await page.locator('.dock textarea').inputValue()], ['数据', '补上来源'])
    await ui.close()
    // 空着的组跟到新的一版
    assert.deepEqual(groups('main')[1], [['语气', '改得平实', 0], ['数据', '补上来源', 0]])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close().catch(() => {})
  }
})

test('看着修改的列表写批注，点下一处时列表不换；删掉正在写的版本，撤销以后写的还在', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const shown = () => page.locator('.inspector .segmented [aria-checked="true"], .inspector .segmented [aria-selected="true"], .inspector .segmented [aria-pressed="true"]').innerText()
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    assert.match(await shown(), /修改/)
    await ui.select('Airports are important', 'for cities.')
    await page.keyboard.type('写到一半')
    await page.locator('.inspector .rows .row').first().click()
    await page.locator('.change-panel').waitFor()
    await kept(ui, [['更有力'], ['写到一半']])
    assert.match(await shown(), /修改/)
    await page.keyboard.press('Escape')

    await ui.select('Our estimate', 'one-decibel')
    await page.keyboard.type('正在写')
    await answer(ui.app, 0)
    await command(ui, 'delete')
    await kept(ui, [['更有力']])
    await page.locator('.toast button').click()
    await kept(ui, [['更有力'], ['写到一半', '正在写']])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('没写要求的删除线只要一种改法；上次选的数留给别的批注', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const draws = () => page.locator('.composer output').innerText()
  const pen = (name) => page.locator(`.tools [aria-label="${name}"]`).click()
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力', 3)
    await pen('删除线')
    await ui.select('Our estimate', 'one-decibel')
    assert.equal(await draws(), '1')
    // 写了要求就和别的批注一样
    await page.keyboard.type('短')
    assert.equal(await draws(), '3')
    await page.keyboard.press('Backspace')
    assert.equal(await draws(), '1')
    await page.keyboard.press('Enter')
    await kept(ui, [[['更有力', 3], ['', 1]]], 'main', () => saved(ui).versions.map((v) => v.annotations.map((a) => [a.comment, a.draws])))
    await pen('高亮')
    await ui.select('Airports are important', 'for cities.')
    assert.equal(await draws(), '3')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('正在写的时候，别处送来的一处画不出来：写到一半的先存下', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  try {
    await ui.note('Our estimate', 'one-decibel', '已有的')
    await ui.select('The main challenge', 'randomly assigned')
    await ui.page.keyboard.type('写到一半')
    await kept(ui, [['已有的']])
    const doc = saved(ui)
    doc.versions[0].annotations.push({ ...doc.versions[0].annotations[0], id: 'odd', comment: '来自别处', rects: [null] })
    writeFileSync(join(ui.root, '.galley', readdirSync(join(ui.root, '.galley')).find((f) => f.startsWith('main') && f.endsWith('.json'))), JSON.stringify(doc))
    await front(ui)
    await kept(ui, [['已有的', '来自别处', '写到一半']])
    await ui.page.locator('.composer').waitFor({ state: 'detached' })
  } finally {
    await ui.close()
  }
})
