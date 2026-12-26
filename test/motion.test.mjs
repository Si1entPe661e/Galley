import assert from 'node:assert/strict'
import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, slow } from './driver.mjs'

/** 点一下，把随后的动画依次停在几个时刻，量出各处的 [左, 上, 宽]。结果与机器快慢无关。 */
const track = (page, click, watch) =>
  page.evaluate(async ([click, watch]) => {
    const at = () => watch.map((q) => { const b = document.querySelector(q).getBoundingClientRect(); return [b.left, b.top, b.width] })
    const before = at()
    document.querySelector(click).click()
    for (let i = 0; i < 600 && ![...document.querySelectorAll('.pages')].some((p) => p.getAnimations().length); i++) await new Promise(requestAnimationFrame)
    const all = document.getAnimations().filter((a) => a.effect.getTiming().iterations === 1)
    all.forEach((a) => a.pause())
    const path = [0, 60, 120, 200, 300, 420, 550].map((t) => (all.forEach((a) => (a.currentTime = t)), at()))
    all.forEach((a) => a.finish())
    return watch.map((_, i) => [before[i], ...path.map((p) => p[i])])
  }, [click, watch])

/** 从原来的位置出发，一路朝一个方向走到头。 */
function smooth(path, name) {
  for (const axis of [0, 1, 2]) {
    const v = path.map((p) => p[axis])
    assert.ok(Math.abs(v[1] - v[0]) < 1.5, `${name} 一开始就跳了：${v}`)
    const way = Math.sign(v.at(-1) - v[0])
    v.slice(1).forEach((x, i) => assert.ok(way ? (x - v[i]) * way > -1.5 : Math.abs(x - v[i]) < 1.5, `${name} 往回走了：${v}`))
  }
}

test('边栏、视图与浮层都从原处移到新处，不跳也不折返', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ motion: true })
  const { page } = ui
  const rest = () => page.waitForTimeout(700)
  try {
    await ui.note('Airports are important', 'for cities.', '改')
    await ui.note('The main challenge', 'randomly assigned.', '更有力', 3)
    await ui.note('The rest of the paper', 'as follows.', '删除')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await rest()

    const P = '.pane .page'
    const N = '.pane[data-side="new"] .page'
    const O = '.pane[data-side="old"] .page'
    const view = (i) => `.toolbar [role=radio]:nth-of-type(${i})`
    const check = async (name, click, watch) => {
      const all = await track(page, click, watch)
      all.forEach((p, i) => smooth(p, `${name}（${watch[i]}）`))
      await rest()
      return all
    }
    const [side] = await check('收起边栏', '.sidebar .bar button', [P, '.sidebar', '.chat-button'])
    assert.notEqual(side.at(-1)[2], side[0][2])
    await check('打开边栏', '.toolbar .cluster button', [P, '.sidebar', '.chat-button'])
    await check('收起检查器', '.inspector .bar > button', [P, '.inspector', '.tools'])
    await check('打开检查器', '.toolbar .cluster.end .group:last-child button:last-child', [P, '.inspector', '.tools'])
    await check('放大', '.toolbar .zoom button:last-child', [P])
    await check('缩小', '.toolbar .zoom button:first-child', [P])

    await page.locator(view(2)).click()
    await rest()
    await check('切到对照', view(3), [N])
    await check('对照时收起边栏', '.sidebar .bar button', [N, '.seam', '.link'])
    await check('对照时打开边栏', '.toolbar .cluster button', [N, '.seam', '.link'])

    // 滚到一处修改，两侧一起走；再看下一处，浮层与页面不会错开
    await check('滚到修改', '.rows .row', [O, N])
    await check('下一处', '.change-panel [aria-label="下一处"]', ['.popover', O, N])
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.popover'))
    await check('回到修改后', view(2), [N])
    assert.equal(await page.locator('.leaving').count(), 0)

    // 减弱动态效果时直接到位，也不留下正在消失的东西
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator('.sidebar .bar button').click()
    await page.locator('.toolbar .cluster button').first().click()
    await page.locator('.account').click()
    await page.locator('.sheet').waitFor()
    await page.keyboard.press('Escape')
    assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.leaving, .sheet').length, document.querySelector('.pages').getAnimations().length]), [0, 0])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('打开另一篇：点下去就有反应，没读完时放一张白纸，读完接上，不留下旧的', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ motion: true, prepare: (root) => cpSync('test/fixtures/report/main.pdf', join(root, 'other.pdf')) })
  const { page, app } = ui
  const see = () =>
    page.evaluate(() => ({
      row: document.querySelector('.files [aria-current=true]').ariaLabel,
      away: !!document.querySelector('.panes.away'),
      blank: document.querySelectorAll('.blank:not(.leaving)').length,
      title: document.querySelector('.textLayer')?.textContent.slice(0, 24)
    }))
  try {
    const first = await see()
    assert.deepEqual([first.row, first.away, first.blank], ['main.pdf', false, 0])
    // 读文件的那一步先停住
    await app.evaluate(({ ipcMain }) => {
      const all = ipcMain._invokeHandlers
      const real = all.get('openDoc')
      const gate = new Promise((go) => (globalThis.go = go))
      all.set('openDoc', async (...a) => (await gate, real(...a)))
    })
    await page.locator('.files button[aria-label="other.pdf"]').click()
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const now = await see()
    assert.deepEqual([now.row, now.away], ['other.pdf', true])
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.panes')).opacity === '0' && getComputedStyle(document.querySelector('.blank')).opacity === '1')
    await app.evaluate(() => globalThis.go())
    await page.waitForFunction((was) => document.querySelector('.panes:not(.leaving) .textLayer')?.textContent && document.querySelector('.panes:not(.leaving) .textLayer').textContent.slice(0, 24) !== was, first.title)
    await page.waitForFunction(() => !document.querySelector('.leaving, .blank'))
    const last = await see()
    assert.deepEqual([last.row, last.away, last.blank], ['other.pdf', false, 0])
    assert.equal(await page.locator('.panes').count(), 1)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('换版本还没换完：命令作用在高亮的那一版上，连按接着数，来回点停在最后点的', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page, app } = ui
  const press = (keys) =>
    app.evaluate(({ Menu }, keys) => {
      const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
      all(Menu.getApplicationMenu().items).find((i) => i.accelerator === keys).click()
    }, keys)
  const here = (name) => page.waitForFunction((n) => document.querySelector('.tree [aria-current=true] .name')?.textContent === n, name)
  /** 换版本的那一步停住，go 以后才继续。 */
  const hold = () =>
    app.evaluate(({ ipcMain }) => {
      const all = ipcMain._invokeHandlers
      const real = (globalThis.real ??= all.get('selectVersion'))
      const gate = new Promise((go) => (globalThis.go = go))
      all.set('selectVersion', async (...a) => (await gate, real(...a)))
    })
  const go = () => app.evaluate(() => globalThis.go())
  const mode = () => page.locator('.toolbar .center [role=radio]').count()
  try {
    await ui.note('Airports are important', 'for cities.', '改')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await here('版本 2')

    // 上一版，马上改名：改的是原稿
    await hold()
    await press('Alt+Cmd+Up')
    await here('原稿')
    await press('Alt+Cmd+Return')
    await page.waitForTimeout(200)
    assert.equal(await page.locator('.tree input').count(), 0)
    await go()
    await page.locator('.tree input').waitFor()
    assert.equal(await page.locator('.tree input').inputValue(), '原稿')
    await page.keyboard.press('Escape')
    await here('原稿')
    assert.equal(await mode(), 0)

    // 没换完就往下再往上：回到原稿，之后也不会跳到版本 2
    await hold()
    await press('Alt+Cmd+Down')
    await here('版本 2')
    await press('Alt+Cmd+Up')
    await here('原稿')
    await go()
    await page.waitForTimeout(400)
    await here('原稿')
    assert.equal(await mode(), 0)

    // 换完以后照常
    await press('Alt+Cmd+Down')
    await page.waitForFunction(() => document.querySelectorAll('.toolbar .center [role=radio]').length === 3)
    await here('版本 2')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
