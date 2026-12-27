import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { choose, front, launch, ready, row, saved, slow } from './driver.mjs'

const press = (ui, keys) =>
  ui.app.evaluate(({ Menu }, keys) => {
    const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
    all(Menu.getApplicationMenu().items).find((i) => i.accelerator === keys).click()
  }, keys)
const until = async (get, what) => {
  for (let i = 0; i < 100 * slow; i++, await new Promise((r) => setTimeout(r, 100))) if (await get()) return
  assert.fail(what)
}
/** 列表里哪几行有标识，写着什么。 */
const marks = (page) => page.locator('.tree .local').evaluateAll((l) => l.map((e) => `${e.closest('.name').textContent}：${e.ariaLabel}`))
const marked = async (page, ...want) => {
  let now
  await until(async () => (now = await marks(page)).join('|') === want.join('|')).catch(() => assert.deepEqual(now, want))
}
/** 问更新时按第几个按钮，另存时存成什么；问过的都记着。 */
const answers = (ui, button, to = null) =>
  ui.app.evaluate(({ dialog }, [button, to]) => {
    globalThis.asked = []
    dialog.showMessageBox = async (_w, o) => (globalThis.asked.push(o.buttons.join('|')), { response: button })
    dialog.showSaveDialog = async (_w, o) => (globalThis.asked.push(o.defaultPath), to ? { canceled: false, filePath: to } : { canceled: true })
  }, [button, to])
const asked = (ui) => ui.app.evaluate(() => globalThis.asked)
const shot = async (ui, name) => {
  if (!process.env.SHOTS) return
  for (const colorScheme of ['dark', 'light']) {
    await ui.page.emulateMedia({ colorScheme })
    await ui.page.waitForTimeout(700)
    await ui.shot(`${name}-${colorScheme}`)
  }
}

test('标识跟着本地的 TeX 走；另存为新的 TeX 时原来的不动', { timeout: 180000 * slow }, async () => {
  const ui = await launch()
  const { page, root } = ui
  const read = (f) => readFileSync(join(root, f), 'utf8')
  const texs = () => readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.tex') && !f.includes('.galley')).sort()
  const was = Object.fromEntries(texs().map((f) => [f, read(f)]))
  const same = () => Object.entries(was).every(([f, t]) => read(f) === t)
  try {
    // 一开始在原稿；改出新版本时不动
    await marked(page, '原稿：本地 TeX')
    await ui.note('Airports are important', 'for cities.', '换成 Airports shape cities.')
    await press(ui, 'Cmd+Return')
    await ready(page, 2)
    await marked(page, '原稿：本地 TeX')
    await shot(ui, 'local-original')

    // 取消就什么也不变
    await answers(ui, 2)
    await press(ui, 'Shift+Cmd+S')
    await until(async () => (await asked(ui)).length === 1, '问存成什么')
    assert.deepEqual(await asked(ui), [join(root, 'main-v2.tex')])
    await press(ui, 'Cmd+S')
    await until(async () => (await asked(ui)).length === 2, '问要不要更新')
    assert.equal((await asked(ui))[1], '更新|另存为新的 TeX…|取消')
    assert.ok(same())
    assert.deepEqual(texs(), Object.keys(was))

    // 从菜单另存：改过的一章也另存，主文件指着它
    await answers(ui, 0, join(root, 'main-v2.tex'))
    await choose(page, () => row(page, '版本 2').click({ button: 'right' }), '另存为新的 TeX…')
    await page.locator('.toast', { hasText: '已保存“main-v2.tex”和另外 1 个文件' }).waitFor()
    assert.deepEqual(texs(), [...Object.keys(was), 'main-v2.tex', 'sections/intro-v2.tex'].sort())
    assert.ok(same())
    assert.equal(read('main-v2.tex'), was['main.tex'].replace('sections/intro', 'sections/intro-v2'))
    assert.ok(read('sections/intro-v2.tex').includes('Airports shape cities.'))
    // 标识还在原稿，回到窗口也不会多出一个版本
    await front(ui)
    await page.waitForTimeout(500)
    await marked(page, '原稿：本地 TeX')
    assert.equal(saved(ui).versions.length, 2)

    // 换个文件夹，图就找不到了
    mkdirSync(join(ui.base, 'elsewhere'))
    await answers(ui, 1, join(ui.base, 'elsewhere/main.tex'))
    await press(ui, 'Cmd+S')
    await page.locator('.toast', { hasText: '请存在“main.tex”所在的文件夹里' }).waitFor()
    assert.deepEqual(readdirSync(join(ui.base, 'elsewhere')), [])
    assert.ok(same())

    // 更新以后移到版本 2；接着改的还没有写进去，淡一些
    await answers(ui, 0)
    await press(ui, 'Cmd+S')
    await marked(page, '版本 2：本地 TeX')
    assert.ok(read('sections/intro.tex').includes('Airports shape cities.'))
    await shot(ui, 'local-updated')
    await ui.note('The main challenge', 'randomly assigned.', '更有力', 1, 'old')
    await page.locator('.dock .actions .primary + .pill').click()
    await marked(page, '版本 2：本地 TeX，在最近的修改之前')
    await page.locator('.inspector [aria-label="历史"]').click()
    assert.deepEqual(await page.locator('.history .row').evaluateAll((l) => l.map((e) => e.querySelector('.local')?.ariaLabel ?? '')), ['', '本地 TeX'])
    await shot(ui, 'local-behind')
    await page.keyboard.press('Escape')

    // 换回原稿
    await row(page, '原稿').locator('button').first().click()
    await press(ui, 'Cmd+S')
    await marked(page, '原稿：本地 TeX')
    assert.ok(same())
  } finally {
    await ui.close()
  }
})

test('收起来的一组也看得到标识；只有 PDF 的论文没有', { timeout: 150000 * slow }, async () => {
  const ui = await launch({ language: 'en' })
  const { page } = ui
  try {
    for (const [i, [a, b]] of [['Airports are important', 'for cities.'], ['The main challenge', 'randomly assigned.'], ['The rest of the paper', 'as follows.']].entries()) {
      await ui.note(a, b, 'Shorter.', 1, i ? 'old' : undefined)
      await press(ui, 'Cmd+Return')
      await ready(page, i + 2)
    }
    await marked(page, 'Original：Local TeX')
    await answers(ui, 0)
    await press(ui, 'Cmd+S')
    await marked(page, 'Versions 2–4：Local TeX')
    await page.locator('.tree .toggle').click()
    await marked(page, 'Version 4：Local TeX')
    await shot(ui, 'local-group')
  } finally {
    await ui.close()
  }
  const plain = await launch({ prepare: (root) => readdirSync(root, { recursive: true }).map(String).filter((f) => /\.(tex|bib)$/.test(f)).forEach((f) => rmSync(join(root, f))) })
  try {
    assert.equal(await plain.page.locator('.tree li').count(), 1)
    assert.deepEqual(await marks(plain.page), [])
  } finally {
    await plain.close()
  }
})
