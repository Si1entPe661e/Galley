import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { launch, reopen, slow } from './driver.mjs'

const row = (page, name) => page.locator('.start .field').filter({ has: page.locator(`> span:text-is("${name}")`) })

test('第一次打开：检查 Codex 和 LaTeX，缺的给官网，装好后回到窗口就接上', { timeout: 90000 * slow }, async () => {
  let bin
  const script = (name, body) => (writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`), chmodSync(join(bin, name), 0o755))
  const ui = await launch({
    fresh: true,
    env: { ZHUPI_CODEX: '', get ZHUPI_PATH() { return `${bin}:/usr/bin:/bin` } },
    prepare: (root) => mkdirSync((bin = join(dirname(root), 'bin')))
  })
  const { page } = ui
  try {
    await ui.app.evaluate(({ shell }) => {
      globalThis.opened = []
      shell.openExternal = async (url) => void globalThis.opened.push(url)
    })
    // 默认英文，在这里就能换成中文
    await row(page, 'LaTeX').getByText('Not installed').waitFor()
    if (process.env.SHOTS) await page.waitForTimeout(1900), await ui.shot('start-missing')
    await row(page, 'Language').locator('select').selectOption('zh')
    await row(page, 'Codex').getByText('未安装').waitFor()
    // 用户名先用这台 Mac 上的，可以改；清空了还是原来的
    const settings = () => JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8'))
    const { me, name } = settings()
    const input = row(page, '用户名').locator('input')
    assert.ok(me && name)
    assert.equal(await input.inputValue(), name)
    await input.fill('小王')
    await input.press('Enter')
    await input.fill(' ')
    await input.blur()
    assert.equal(await input.inputValue(), '小王')
    for (let i = 0; i < 50 * slow && settings().name !== '小王'; i++) await page.waitForTimeout(50)
    assert.deepEqual([settings().me, settings().name], [me, '小王'])
    await row(page, 'Codex').locator('button').click()
    await row(page, 'LaTeX').locator('button').click()
    assert.deepEqual(await ui.app.evaluate(() => globalThis.opened), ['https://developers.openai.com/codex/cli', 'https://www.tug.org/mactex/'])

    // 装了一部分，说出缺什么
    script('pdflatex', 'echo "pdfTeX 3.141592653-2.6-1.40.28 (TeX Live 2026)"')
    script('bibtex', 'exit 0')
    symlinkSync(process.execPath, join(bin, 'node'))
    symlinkSync(resolve('test/fake-codex.mjs'), join(bin, 'codex'))
    await page.evaluate(() => dispatchEvent(new Event('focus')))
    await row(page, 'LaTeX').getByText('缺少 synctex').waitFor()
    await row(page, 'Codex').getByText('已登录').waitFor()
    script('synctex', 'exit 0')
    await page.evaluate(() => dispatchEvent(new Event('focus')))
    await row(page, 'LaTeX').getByText('TeX Live 2026').waitFor()
    assert.equal(await page.locator('.start .good').count(), 2)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('读不了上次的文件夹时，说明原因并指向系统设置', { timeout: 90000 * slow }, async () => {
  let ui = await launch()
  await ui.close()
  chmodSync(ui.root, 0)
  try {
    ui = await reopen(ui, {}, '.start')
    const { page } = ui
    await ui.app.evaluate(({ shell }) => {
      globalThis.opened = []
      shell.openExternal = async (url) => void globalThis.opened.push(url)
    })
    await page.locator('.toast', { hasText: 'macOS 没有允许 Galley 读取“paper”' }).waitFor()
    await row(page, 'paper').getByText('没有权限').waitFor()
    if (process.env.SHOTS) await page.waitForTimeout(500), await ui.shot('start-denied')
    await row(page, 'paper').locator('button').click()
    assert.match((await ui.app.evaluate(() => globalThis.opened))[0], /^x-apple\.systempreferences:.*Privacy_FilesAndFolders$/)
  } finally {
    chmodSync(ui.root, 0o755)
    await ui.close()
  }
})
