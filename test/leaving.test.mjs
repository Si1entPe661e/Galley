// 写到一半时退出或关窗口：磁盘慢、写不下，按了两次，页面看不见，都不能丢，也不能走不掉。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import electron from 'electron'
import { comments, disk, front, kept, launch, ready, reopen, saved, slow } from './driver.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
/** 在页面上框选一块，写一句。 */
async function box({ page }, words) {
  await page.locator('.tools [aria-label^="框选"]').click()
  const q = await page.locator('.pane .page').first().boundingBox()
  const [x, y] = [q.x + q.width * 0.2, Math.max(q.y + 60, 200)]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 220, y + 110, { steps: 6 })
  await page.mouse.up()
  await page.locator('.composer textarea').waitFor()
  await page.keyboard.type(words)
}
/** 依次隔 at 毫秒退出或关窗口，等进程结束。返回用了多久。 */
async function leave(ui, steps) {
  const start = Date.now()
  const gone = new Promise((r) => ui.app.process().once('exit', r))
  await ui.app.evaluate(({ app, BrowserWindow }, steps) => {
    for (const [what, at] of steps) setTimeout(() => (what === 'quit' ? app.quit() : BrowserWindow.getAllWindows()[0]?.close()), at)
  }, steps).catch(() => {})
  await gone
  return Date.now() - start
}

test('退出时磁盘慢，或者按了两次：框选的批注和它的图都存下；图一直画不出来，就只存批注', { timeout: 90000 * slow }, async () => {
  let ui = await launch()
  try {
    const all = []
    for (const [ms, steps] of [
      [0, [['quit', 0], ['quit', 60]]],
      [500, [['quit', 0], ['quit', 250]]],
      [500, [['close', 0], ['quit', 250]]],
      [500, [['close', 0], ['close', 100], ['quit', 200]]],
      // 睡着的硬盘要好几秒才醒
      [3500, [['quit', 0]]]
    ]) {
      if (all.length) ui = await reopen(ui)
      const words = `第 ${all.length + 1} 条`
      await box(ui, words)
      if (ms) await disk(ui, { ms, first: 1 })
      const took = await leave(ui, steps)
      all.push(words)
      assert.deepEqual(comments(ui), [all])
      assert.ok(took < ms + 2500 * slow, `${words}：${took}`)
    }
    for (const a of saved(ui).versions[0].annotations) assert.ok(existsSync(join(ui.root, '.galley/objects', a.image)))

    ui = await reopen(ui)
    await box(ui, '没有图')
    await ui.page.evaluate(() => void (HTMLCanvasElement.prototype.toBlob = () => {}))
    await leave(ui, [['quit', 0]])
    assert.deepEqual(comments(ui), [[...all, '没有图']])
  } finally {
    await ui.close().catch(() => {})
  }
})

test('磁盘满了：说一声，写的都还在；腾出空间以后回到窗口就存下', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await ui.note('The main challenge', 'randomly assigned', '第一条')
    await kept(ui, [['第一条']])
    await disk(ui, { fail: 'ENOSPC' })
    await box(ui, '第二条')
    await page.keyboard.press('Enter')
    await page.locator('.toast', { hasText: '无法保存“main”' }).waitFor()
    await page.locator('.inspector .rows .row').nth(1).waitFor()
    assert.deepEqual(comments(ui), [['第一条']])
    await disk(ui, null)
    await front(ui)
    await kept(ui, [['第一条', '第二条']])
    assert.ok(existsSync(join(ui.root, '.galley/objects', saved(ui).versions[0].annotations[1].image)))
  } finally {
    await ui.close()
  }
})

test('页面没有反应时连着关两次：等它存好才关；这时点程序坞图标，关上以后再开一个', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const windows = () => ui.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.id))
  const close = () => ui.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  try {
    await ui.select('The main challenge', 'randomly assigned')
    await ui.page.keyboard.type('写到一半')
    const [first] = await windows()
    void ui.page.evaluate(() => {
      for (const end = Date.now() + 1200; Date.now() < end; );
    }).catch(() => {})
    await wait(100)
    await close()
    await close()
    await ui.app.evaluate(({ app }) => void app.emit('activate'))
    assert.deepEqual(await windows(), [first])
    while ((await windows()).includes(first)) await wait(50)
    await kept(ui, [['写到一半']])
    // 比等页面回答的时间长
    await wait(3500)
    assert.equal((await windows()).length, 1)
  } finally {
    await ui.close()
  }
})

test('窗口被挡住或最小化时退出：动画帧停了，写到一半的照样存下；图一直画不出来，就只存批注', { timeout: 60000 * slow }, async () => {
  await Promise.all([['area'], ['note'], ['area', '1']].map(async ([kind, late]) => {
    const base = mkdtempSync(join(tmpdir(), 'zhupi-hidden-'))
    try {
      const root = join(base, 'paper')
      cpSync(resolve('test/fixtures/paper'), root, { recursive: true, filter: (s) => !/\/\._/.test(s) })
      mkdirSync(join(base, 'data'))
      writeFileSync(join(base, 'data/settings.json'), JSON.stringify({ me: 'ann', name: 'Ann', model: null, effort: 'low', recents: [root], lastPdf: {}, language: 'zh' }))
      const env = { ...process.env, KIND: kind, ...(late && { LATE: late }), ZHUPI_BACKGROUND: '1', ZHUPI_DATA: join(base, 'data'), ZHUPI_CACHE: join(base, 'cache'), ZHUPI_SKILLS: join(base, 'skills'), ZHUPI_CODEX: resolve('test/fake-codex.mjs') }
      const { stdout } = await promisify(execFile)(electron, [resolve('test/hidden.cjs')], { env, timeout: 40000 * slow })
      assert.deepEqual(JSON.parse(stdout.slice(stdout.indexOf('{"state"'))), { state: 'hidden', frames: false })
      const [a] = saved({ root }).versions[0].annotations
      assert.deepEqual([a?.kind, a?.comment], [kind, '写到一半'])
      if (late) assert.equal(a.image, undefined)
      else assert.ok(existsSync(join(root, '.galley/objects', a.image)))
    } finally {
      rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  }))
})

test('写了没提交的整体要求：换论文、退出以后都还在，提交以后才没有', { timeout: 60000 * slow }, async () => {
  let ui = await launch()
  const box = () => ui.page.locator('.dock textarea')
  try {
    await box().fill('全文更简短')
    await leave(ui, [['quit', 0]])
    ui = await reopen(ui)
    assert.equal(await box().inputValue(), '全文更简短')
    await box().fill('')
    await wait(900)
    await leave(ui, [['quit', 0]])
    ui = await reopen(ui)
    assert.equal(await box().inputValue(), '')
    await ui.note('Airports are important', 'for cities.', '删除')
    await box().fill('保留引用')
    await ui.page.locator('.dock .actions .primary').click()
    await ready(ui.page, 2, 15000 * slow)
    await ui.close()
    ui = await reopen(ui)
    await ui.page.locator('.inspector [role=radio]').nth(1).click()
    assert.equal(await box().inputValue(), '')
  } finally {
    await ui.close().catch(() => {})
  }
})
