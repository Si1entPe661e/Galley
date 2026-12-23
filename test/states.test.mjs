import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, reopen, slow } from './driver.mjs'

test('停止后批注回到待提交', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ env: { FAKE_DELAY: '6000' } })
  const { page } = ui
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await page.locator('.dock .primary').click()
    await page.locator('.dock.run').waitFor()
    await page.locator('.dock.run [aria-label="停止"]').click()
    await page.waitForFunction(() => document.querySelectorAll('.tree li').length === 1)
    assert.equal(await page.locator('.dock .primary').innerText(), '提交 1 条')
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
    await page.waitForFunction(() => document.querySelector('.pane .textLayer') && !document.querySelector('.tree circle.current.failed'))
    // 失败的版本可以重试
    await page.locator('.tree li > button:first-child').nth(1).click()
    await page.locator('.dock.failed .primary').click()
    await page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 3, null, { timeout: 20000 * slow })
    assert.deepEqual(again.errors, [])
  } finally {
    await again.close()
  }
})

test('新版 PDF 打不开时，批注照样留下', { timeout: 90000 * slow }, async () => {
  let ui = await launch()
  const at = () => join(ui.root, '.galley')
  const state = () => JSON.parse(readFileSync(join(at(), readdirSync(at()).find((f) => f.endsWith('.json') && !f.startsWith('.'))), 'utf8'))
  try {
    await ui.note('Airports are important', 'for cities.', '换成 Airports shape cities.')
    await ui.page.locator('.dock .primary').click()
    await ui.page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 2, null, { timeout: 25000 * slow })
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
    await ui.page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 2, null, { timeout: 25000 * slow })
  } finally {
    await ui.close()
  }
  ui = await reopen(ui, { ZHUPI_DATA: '', ZHUPI_CACHE: '', ZHUPI_LIBRARY: join(ui.base, 'lib') })
  try {
    assert.equal(await ui.app.evaluate(({ app }) => app.getPath('userData')), now.data)
    await ui.page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 2)
    assert.deepEqual(JSON.parse(readFileSync(join(now.data, 'settings.json'), 'utf8')).recents, settings.recents)
    assert.ok(existsSync(join(now.cache, 'build')))
    assert.ok(!existsSync(old.data) && !existsSync(old.cache))
    await ui.note('Our estimate', 'one-decibel', '再短一点')
    await ui.page.locator('.dock .primary').click()
    await ui.page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 3, null, { timeout: 25000 * slow })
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
    await page.waitForFunction(() => document.querySelectorAll('.tree circle.ready').length === 2, null, { timeout: 25000 * slow })
    assert.equal(await page.locator('.dock.run').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.api.getProgress()), [])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
