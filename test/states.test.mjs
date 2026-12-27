import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, reopen, slow } from './driver.mjs'

test('停止后批注回到待提交', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ env: { FAKE_DELAY: '6000' } })
  const { page } = ui
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await page.locator('.dock .primary').click()
    await page.locator('.dock.run').waitFor()
    await page.locator('.dock.run [aria-label="停止"]').click()
    await page.waitForFunction(() => document.querySelectorAll('.tree li').length === 1)
    assert.ok(await page.locator('.dock .primary').isEnabled())
    assert.equal(await page.locator('.inspector .row').count(), 1)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('整体要求：和批注一起交的，修改时、改好以后都写在最上面；停止以后回到框里，不盖住新写的', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ env: { FAKE_HOLD: '1' } })
  const { page } = ui
  const box = page.locator('.dock textarea')
  const first = () => page.locator('.inspector .rows > li').first().innerText()
  const submit = async () => {
    await page.locator('.dock .primary').click()
    await page.locator('.dock.run').waitFor()
  }
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await box.fill('全文更简短')
    await submit()
    assert.equal(await first(), '全文更简短')
    // 修改时回到原稿，又写了一句，里面正好有刚才那几个字；停止连点两下，也只放回一次
    await page.locator('.tree li > button:first-child').first().click()
    await box.fill('图注也和全文更简短')
    await page.locator('.tree li > button:first-child').nth(1).click()
    await page.locator('.dock.run [aria-label="停止"]').evaluate((b) => (b.click(), b.click()))
    await page.waitForFunction(() => document.querySelectorAll('.tree li').length === 1)
    assert.equal(await box.inputValue(), '全文更简短\n图注也和全文更简短')
    await submit()
    writeFileSync(join(ui.base, 'data/go'), '')
    await ready(page, 2)
    assert.equal(await first(), '全文更简短\n图注也和全文更简短')
    assert.equal(await page.locator('.inspector .rows .row').count(), 1)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('点停止时刚好改好：版本留着，要求不再放回框里', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ env: { FAKE_HOLD: '1' } })
  const { page, app } = ui
  const box = page.locator('.dock textarea')
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await box.fill('全文更简短')
    await page.locator('.dock .primary').click()
    await page.locator('.dock.run').waitFor()
    await page.locator('.tree li > button:first-child').first().click()
    await box.fill('再改图注')
    await page.locator('.tree li > button:first-child').nth(1).click()
    // 点下去以后，等到已经改好才轮到它
    await app.evaluate(({ ipcMain }) => {
      const all = ipcMain._invokeHandlers
      const real = all.get('stop')
      const gate = new Promise((go) => (globalThis.go = go))
      globalThis.stopped = new Promise((done) => all.set('stop', async (...a) => (await gate, real(...a).finally(done))))
    })
    await page.locator('.dock.run [aria-label="停止"]').click()
    writeFileSync(join(ui.base, 'data/go'), '')
    await ready(page, 2)
    await app.evaluate(() => (globalThis.go(), globalThis.stopped))
    assert.equal(await page.locator('.tree li').count(), 2)
    await page.locator('.tree li > button:first-child').first().click()
    assert.equal(await box.inputValue(), '再改图注')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('失败可见，重启后批注与版本仍在，外部改动收为新版本', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ env: { FAKE_FAIL: '1' } })
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await ui.page.locator('.dock .primary').click()
    await ui.page.locator('.dock.failed').waitFor()
    assert.match(await ui.page.locator('.dock.failed p').innerText(), /额度已用完/)
    await ui.page.waitForTimeout(300)
  } finally {
    await ui.close()
  }

  appendFileSync(join(ui.root, 'sections/results.tex'), '\nAn extra sentence written elsewhere.\n')
  const again = await reopen(ui)
  const { page } = again
  try {
    await page.waitForFunction(() => document.querySelectorAll('.tree li').length === 3)
    await page.waitForFunction(() => document.querySelector('.pane .textLayer') && !document.querySelector('.tree .node.current.failed'))
    // 失败的版本可以重试
    await page.locator('.tree li > button:first-child').nth(1).click()
    await page.locator('.dock.failed .primary').click()
    await ready(page, 3)
    assert.deepEqual(again.errors, [])
  } finally {
    await again.close()
  }
})

test('针对全文的要求：没有放进去的几处和 Codex 的说明都写在要求下面', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const file = 'sections/intro.tex'
  const say = async (reply, want) => {
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify(reply))
    await page.locator('.dock textarea').fill('统一用词')
    await page.locator('.dock .primary').click()
    await page.locator('.inspector .rows .ask + .outcome').getByText(want, { exact: true }).waitFor({ timeout: 40000 * slow })
  }
  const edit = (original, to) => ({ annotations: [], file, original, candidates: [to] })
  try {
    await say({ edits: [edit('Airports are important for cities.', 'Airports shape cities.'), edit('No such words', 'x'), edit('Nor these', 'x')], replies: [] }, `2 处修改未能应用：${file}`)
    assert.equal(await page.locator('.inspector .rows .row').count(), 1)
    await page.locator('.inspector [role=radio]').nth(1).click()
    await say({ edits: [], replies: [{ annotation: 0, text: '用词已经一致。' }] }, '用词已经一致。')
    assert.equal(await page.locator('.inspector .rows .row').count(), 0)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('新版 PDF 打不开时，批注照样留下', { timeout: 90000 * slow }, async () => {
  let ui = await launch()
  const at = () => join(ui.root, '.galley')
  const state = () => JSON.parse(readFileSync(join(at(), readdirSync(at()).find((f) => f.endsWith('.json') && !f.startsWith('.'))), 'utf8'))
  try {
    await ui.note('Airports are important', 'for cities.', '换成 Airports shape cities.')
    await ui.page.locator('.dock .primary').click()
    await ready(ui.page, 2)
    await ui.close()
    writeFileSync(join(at(), 'objects', state().versions[1].pdf), 'broken\n%%EOF\n')
    ui = await reopen(ui)
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await ui.page.locator('.rows .row', { hasText: '更有力' }).waitFor()
    for (let i = 0; i < 50 && !state().versions[1].annotations.length; i++) await new Promise((r) => setTimeout(r, 100))
    const [a] = state().versions[1].annotations
    assert.equal(a.comment, '更有力')
    assert.ok(a.parentRects.length)
  } finally {
    await ui.close()
  }
})

test('记录里有画不出来的内容时，只关掉这篇论文；记录不能打开时说明原因，都不去动它', { timeout: 90000 * slow }, async () => {
  let ui = await launch()
  const dir = join(ui.root, '.galley')
  const file = () => join(dir, readdirSync(dir).find((f) => f.endsWith('.json') && !f.startsWith('.')))
  try {
    await ui.note('Airports are important', 'for cities.', '简洁')
    await ui.page.waitForTimeout(300)
    await ui.close()
    const good = readFileSync(file(), 'utf8')
    const odd = JSON.parse(good)
    odd.versions[0].annotations[0].rects = [null]
    writeFileSync(file(), JSON.stringify(odd))
    ui = await reopen(ui, {}, '.toast')
    assert.equal(await ui.page.locator('.toast').innerText(), '无法显示“main”')
    await ui.page.locator('.files li', { hasText: 'main.pdf' }).waitFor()
    await ui.close()

    const later = JSON.stringify({ ...JSON.parse(good), format: 99, needs: 99 })
    writeFileSync(file(), later)
    ui = await reopen(ui, {}, '.toast')
    assert.equal(await ui.page.locator('.toast').innerText(), '请先更新 Galley，再打开“main”')
    await ui.close()
    assert.equal(readFileSync(file(), 'utf8'), later)
  } finally {
    await ui.close().catch(() => {})
  }
})

test('系统要求退出时，窗口与进程一起结束', { timeout: 40000 * slow }, async () => {
  const ui = await launch()
  const child = ui.app.process()
  const gone = new Promise((r) => child.once('exit', () => r(true)))
  process.kill(child.pid, 'SIGTERM')
  assert.equal(await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 25000))]), true)
})

test('升级：设置、批注与缓存从 Zhupi 带到 Galley，旧版本照样能定位', { timeout: 60000 * slow }, async () => {
  const at = (base, name) => ({ data: join(base, 'lib/Application Support', name), cache: join(base, 'lib/Caches', name) })
  let ui = await launch()
  const old = at(ui.base, 'Zhupi')
  const now = at(ui.base, 'Galley')
  await ui.close()
  mkdirSync(join(ui.base, 'lib/Application Support'), { recursive: true })
  mkdirSync(join(ui.base, 'lib/Caches'), { recursive: true })
  renameSync(join(ui.base, 'data'), old.data)
  const settings = JSON.parse(readFileSync(join(old.data, 'settings.json'), 'utf8'))
  ui = await reopen(ui, { ZHUPI_DATA: old.data, ZHUPI_CACHE: old.cache })
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await ui.page.locator('.dock .primary').click()
    await ready(ui.page, 2)
  } finally {
    await ui.close()
  }
  ui = await reopen(ui, { ZHUPI_DATA: '', ZHUPI_CACHE: '', ZHUPI_LIBRARY: join(ui.base, 'lib') })
  try {
    assert.equal(await ui.app.evaluate(({ app }) => app.getPath('userData')), now.data)
    await ready(ui.page, 2)
    assert.deepEqual(JSON.parse(readFileSync(join(now.data, 'settings.json'), 'utf8')).recents, settings.recents)
    assert.ok(existsSync(join(now.cache, 'build')))
    assert.ok(!existsSync(old.data) && !existsSync(old.cache))
    await ui.note('Our estimate', 'one-decibel', '再短一点')
    await ui.page.locator('.dock .primary').click()
    await ready(ui.page, 3)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('修改时看得到 Codex 的进展，完成后收起', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ env: { FAKE_DELAY: '6000', FAKE_DROP: '1' } })
  const { page } = ui
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await ui.note('Our estimate', 'one-decibel', '再短一点')
    await page.locator('.dock .primary').click()
    await page.locator('.dock.run p', { hasText: '正在重新连接 Codex' }).waitFor()
    await page.locator('.dock.run p', { hasText: 'Weighing the opening sentence' }).waitFor()
    assert.equal(await page.locator('.rows li.shimmer').count(), 2)
    await ui.shot('progress-thinking')
    await page.locator('.dock.run p', { hasText: 'Codex 正在写 1/2' }).waitFor()
    await page.locator('.rows .tex', { hasText: 'In short' }).first().waitFor()
    assert.match(await page.locator('.dock.run time').innerText(), /^\d:(?!00)\d\d$/)
    await page.locator('.dock.run p', { hasText: '2/2' }).waitFor()
    await page.waitForFunction(() => document.querySelectorAll('.rows .tex').length === 2)
    await ui.shot('progress-writing')
    await ready(page, 2)
    assert.equal(await page.locator('.dock.run').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.api.getProgress()), [])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
