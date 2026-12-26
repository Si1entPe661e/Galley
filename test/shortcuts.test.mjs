import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, slow } from './driver.mjs'

const at = (page, text) => page.waitForFunction((t) => document.querySelector('.change-panel nav span')?.textContent === t, text)
const version = (page, name) => page.waitForFunction((n) => document.querySelector('.tree [aria-current=true] span')?.textContent === n, name)

/** 后台窗口收不到系统按键，这里点击带有该快捷键的菜单项。 */
const press = (ui, keys) =>
  ui.app.evaluate(({ Menu }, keys) => {
    const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
    const hit = all(Menu.getApplicationMenu().items).filter((i) => i.accelerator === keys)
    if (hit.length !== 1) throw new Error(`${keys}: ${hit.length}`)
    hit[0].click()
  }, keys)

/** 等到 ok 成立。 */
const until = async (ok, what) => {
  for (let i = 0; i < 100 * slow && !ok(); i++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(ok(), what)
}

test('⌘/ 列出快捷键，Esc 只关上列表，写到一半的批注还在', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await ui.select('Airports are important', 'for cities.')
    await page.keyboard.type('写到一半')
    for (const [keys, name] of [['Cmd+/', '快捷键'], ['Cmd+,', '设置']]) {
      await press(ui, keys)
      await page.locator(`.sheet[aria-label="${name}"]`).waitFor()
      if (keys === 'Cmd+/' && process.env.SHOTS) {
        await page.waitForTimeout(500)
        await ui.shot('shortcuts-zh')
      }
      await page.keyboard.press('Escape')
      await page.locator('.sheet').waitFor({ state: 'detached' })
      assert.equal(await page.locator('.composer textarea').inputValue(), '写到一半')
      assert.ok(await page.locator('.composer textarea').evaluate((e) => e === document.activeElement), '焦点回到批注')
    }
    // 两个面板直接互换；再按一次收起
    await press(ui, 'Cmd+,')
    await page.locator('.sheet[aria-label="设置"]').waitFor()
    await press(ui, 'Cmd+/')
    await page.locator('.sheet[aria-label="快捷键"]').waitFor()
    assert.equal(await page.locator('.sheet').count(), 1)
    assert.ok((await page.locator('.shortcuts dt').count()) > 28)
    await press(ui, 'Cmd+/')
    await page.locator('.sheet').waitFor({ state: 'detached' })

    // 最小的窗口也放得下，没有裁字
    await ui.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 600))
    for (const language of ['zh', 'zh-Hant', 'en']) {
      await press(ui, 'Cmd+,')
      await page.locator('.field').filter({ has: page.locator('> span', { hasText: /^(语言|語言|Language)$/ }) }).locator('select').selectOption(language)
      await press(ui, 'Cmd+/')
      await page.locator('.shortcuts h2', { hasText: { zh: '快捷键', 'zh-Hant': '鍵盤快速鍵', en: 'Keyboard Shortcuts' }[language] }).waitFor()
      await page.waitForTimeout(450)
      if (process.env.SHOTS) await ui.shot(`shortcuts-small-${language}`)
      const over = await page.evaluate(() => {
        const s = document.querySelector('.shortcuts')
        return [s.scrollHeight - s.clientHeight, ...[...s.querySelectorAll('.card > div')].filter((r) => r.scrollWidth > r.clientWidth).map((r) => r.innerText)]
      })
      assert.deepEqual(over, [0])
      await page.keyboard.press('Escape')
      await page.locator('.sheet').waitFor({ state: 'detached' })
    }
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('只用键盘：逐处看修改、再抽、换版本、更新源文件、导出', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page, root, base } = ui
  try {
    // 没有修改时不起作用
    for (const k of ['Cmd+[', 'Cmd+]', 'Cmd+R', 'Alt+Cmd+Up', 'Alt+Cmd+Down']) await press(ui, k)
    await ui.note('Airports are important', 'looking at for a long time', '简洁', 2)
    await ui.note('This paper look at what', 'new runway is opened', '语法', 1)
    await press(ui, 'Cmd+Return')
    await ready(page, 2)

    await press(ui, 'Cmd+]')
    await at(page, '1/2')
    await press(ui, 'Cmd+R')
    await page.waitForFunction(() => document.querySelectorAll('.option:not(.pending)').length === 6)
    await press(ui, 'Cmd+]')
    await at(page, '2/2')
    // 关上后接着走，到头回到第一处
    await page.keyboard.press('Escape')
    await page.locator('.change-panel').waitFor({ state: 'detached' })
    await press(ui, 'Cmd+]')
    await at(page, '1/2')
    await press(ui, 'Cmd+[')
    await at(page, '2/2')
    await page.keyboard.press('Escape')

    // 写到一半切换视图，批注先存下
    await ui.select('The main challenge', 'randomly assigned')
    await page.keyboard.type('别丢了我')
    await press(ui, 'Cmd+2')
    await page.locator('.pane[data-side="new"]').waitFor()
    await page.locator('.rows strong', { hasText: '别丢了我' }).waitFor()

    await press(ui, 'Alt+Cmd+Up')
    await version(page, '原稿')
    await press(ui, 'Alt+Cmd+Up')
    await press(ui, 'Alt+Cmd+Down')
    await version(page, '版本 2')

    await ui.app.evaluate(({ dialog, shell }, to) => {
      dialog.showMessageBox = async (_w, o) => ((globalThis.asked = o.message), { response: 0 })
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: to })
      shell.showItemInFolder = (p) => (globalThis.shown = p)
    }, join(base, 'out.pdf'))
    const tex = join(root, 'sections/intro.tex')
    const before = readFileSync(tex, 'utf8')
    await press(ui, 'Cmd+S')
    await until(() => readFileSync(tex, 'utf8') !== before, '源文件没有更新')
    assert.equal(await ui.app.evaluate(() => globalThis.asked), '用「版本 2」更新源文件？')
    await page.waitForFunction(() => !document.querySelector('.toolbar .spinner'))
    await press(ui, 'Shift+Cmd+E')
    await until(() => existsSync(join(base, 'out.pdf')), 'PDF 没有导出')
    await press(ui, 'Alt+Cmd+R')
    await page.waitForTimeout(150)
    assert.equal(await ui.app.evaluate(() => globalThis.shown), join(root, 'main.pdf'))

    // 新对话：展开并清空；正在回复时只展开
    await press(ui, 'Cmd+N')
    await page.locator('.chat.open').waitFor()
    await page.locator('.chat textarea').fill('你好')
    await page.keyboard.press('Enter')
    await page.locator('.said').waitFor()
    await press(ui, 'Cmd+N')
    await page.waitForTimeout(150)
    assert.equal(await page.locator('.said').count(), 1)
    await page.waitForFunction(() => document.querySelector('.chat .send').getAttribute('aria-label') === '发送' && !document.querySelector('.typing'))
    await press(ui, 'Cmd+N')
    await page.locator('.said').waitFor({ state: 'detached' })
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
