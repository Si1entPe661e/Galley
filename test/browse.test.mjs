import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { launch, reopen, slow } from './driver.mjs'

const row = (page, name) => page.locator(`.files button[aria-label="${name}"]`)
const title = (page, name) => page.waitForFunction((n) => document.querySelector('.folder span').textContent === n, name)
const names = (page) => page.locator('.files button').evaluateAll((all) => all.map((b) => b.ariaLabel))
const color = (page, name) => row(page, name).locator('.icon').first().evaluate((e) => getComputedStyle(e).color)

test('逐级浏览，PDF 蓝色其余灰色，批注跟随 PDF', { timeout: 60000 * slow }, async () => {
  let ui = await launch({
    prepare: (root) => {
      writeFileSync(join(root, 'data.csv'), 'a,b\n')
      const other = join(dirname(root), 'other/report')
      mkdirSync(other, { recursive: true })
      cpSync(join(root, 'main.pdf'), join(other, 'note.pdf'))
      const many = join(dirname(root), 'many')
      mkdirSync(many)
      for (let i = 0; i < 3000; i++) writeFileSync(join(many, `tile_${i}.csv`), '')
    }
  })
  let { page } = ui
  try {
    assert.deepEqual(await names(page), ['figures', 'sections', 'data.csv', 'main.pdf', 'main.tex', 'refs.bib'])
    const blue = await color(page, 'main.pdf')
    const gray = await color(page, 'data.csv')
    assert.notEqual(blue, gray)
    for (const n of ['figures', 'main.tex', 'refs.bib']) assert.equal(await color(page, n), gray)
    assert.equal(await row(page, 'main.pdf').getAttribute('aria-current'), 'true')

    // 进入文件夹不影响正在看的 PDF 与批注
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await row(page, 'sections').click()
    await title(page, 'sections')
    assert.deepEqual(await names(page), ['intro.tex', 'method.tex', 'results.tex'])
    assert.ok(await page.locator('.dock .primary').isEnabled())
    assert.equal(await page.locator('.inspector .row').count(), 1)

    // 单击其他文件没有动作，双击用默认应用打开
    await ui.app.evaluate(({ shell }) => (shell.openPath = async (p) => ((globalThis.opened = p), '')))
    await row(page, 'intro.tex').click()
    await page.waitForTimeout(150)
    assert.equal(await ui.app.evaluate(() => globalThis.opened ?? null), null)
    await row(page, 'intro.tex').dblclick()
    await page.waitForTimeout(150)
    assert.equal(await ui.app.evaluate(() => globalThis.opened), join(ui.root, 'sections/intro.tex'))

    // 右键：文件可以用默认应用打开或在访达中显示，文件夹只有后者
    await ui.app.evaluate(({ Menu, shell }) => {
      globalThis.opened = null
      shell.showItemInFolder = (p) => (globalThis.shown = p)
      Menu.prototype.popup = function ({ callback }) {
        globalThis.menu = this.items.map((i) => i.label)
        this.items.find((i) => i.label === globalThis.want)?.click()
        callback?.()
      }
    })
    const menu = async (name, want) => {
      await ui.app.evaluate((_, w) => (globalThis.want = w), want)
      await row(page, name).click({ button: 'right' })
      await page.waitForTimeout(150)
      return ui.app.evaluate(() => ({ menu: globalThis.menu, opened: globalThis.opened, shown: globalThis.shown }))
    }
    const both = ['用默认应用打开', '在访达中显示']
    assert.deepEqual(await menu('intro.tex', both[0]), { menu: both, opened: join(ui.root, 'sections/intro.tex'), shown: undefined })
    assert.equal((await menu('method.tex', both[1])).shown, join(ui.root, 'sections/method.tex'))
    await page.locator('.up').nth(1).click()
    await title(page, 'paper')
    assert.deepEqual(await menu('main.pdf', both[0]), { menu: both, opened: join(ui.root, 'main.pdf'), shown: join(ui.root, 'sections/method.tex') })
    assert.deepEqual(await menu('figures', both[1]), { menu: [both[1]], opened: join(ui.root, 'main.pdf'), shown: join(ui.root, 'figures') })
    await row(page, 'sections').click()
    await title(page, 'sections')

    // 越过最初打开的文件夹继续往上，再进入别处
    await page.locator('.up').nth(1).click()
    await title(page, 'paper')
    await page.locator('.up').nth(1).click()
    await page.waitForFunction(() => document.querySelector('.files button[aria-label="paper"]'))
    await row(page, 'many').click()
    await title(page, 'many')
    assert.ok((await names(page)).length < 80)
    await page.locator('.files').evaluate((e) => (e.scrollTop = e.scrollHeight))
    await row(page, 'tile_2999.csv').waitFor()
    await page.locator('.up').nth(1).click()
    await row(page, 'other').click()
    await row(page, 'report').click()
    await row(page, 'note.pdf').click()
    await page.waitForFunction(() => document.querySelector('.files button[aria-label="note.pdf"]')?.getAttribute('aria-current') === 'true')
    await page.waitForFunction(() => document.querySelector('.dock .primary')?.disabled)
    assert.ok(existsSync(join(ui.base, 'other/report/.galley')))
    assert.deepEqual(ui.errors, [])
    await page.waitForTimeout(200)
  } finally {
    await ui.close()
  }

  // 重启后回到上次的目录与 PDF；原来的批注仍在
  ui = await reopen(ui)
  page = ui.page
  try {
    await title(page, 'report')
    assert.equal(await row(page, 'note.pdf').getAttribute('aria-current'), 'true')
    await page.locator('.up').nth(1).click()
    await title(page, 'other')
    await page.locator('.up').nth(1).click()
    await row(page, 'paper').click()
    await row(page, 'main.pdf').click()
    await page.waitForFunction(() => document.querySelector('.dock .primary')?.disabled === false && document.querySelectorAll('.inspector .row').length === 1)

    // 文件变化后回到窗口即更新
    writeFileSync(join(ui.root, 'new.pdf'), '')
    await page.evaluate(() => dispatchEvent(new Event('focus')))
    await row(page, 'new.pdf').waitFor()
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
