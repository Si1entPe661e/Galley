import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, reopen, row, slow } from './driver.mjs'

const file = (ui) => join(ui.root, '.galley', readdirSync(join(ui.root, '.galley')).find((f) => /^main-.*\.json$/.test(f)))
const doc = (ui) => JSON.parse(readFileSync(file(ui), 'utf8'))
const until = async (get, what) => {
  for (let i = 0; i < 100 * slow; i++, await new Promise((r) => setTimeout(r, 100))) if (await get()) return
  assert.fail(what)
}
const names = (page) => page.locator('.tree li > button:first-child').evaluateAll((l) => l.map((b) => `${b.getAttribute('aria-current') === 'true' ? '*' : ''}${b.querySelector('.name').textContent}`))
const shows = async (page, ...want) => {
  let now
  await until(async () => (now = await names(page)).join() === want.join(), '').catch(() => assert.deepEqual(now, want))
}
const main = (page, name) => row(page, name).locator('button').first()
/** 右侧在看哪些修改：可选的两种，选中的带星号。 */
const scope = (page) => page.locator('.scope [role=radio]').evaluateAll((l) => l.map((b) => `${b.ariaChecked === 'true' ? '*' : ''}${b.textContent}`))
const titles = (page) => page.locator('.inspector .rows strong').allInnerTexts()
const press = (ui, keys) =>
  ui.app.evaluate(({ Menu }, keys) => {
    const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
    all(Menu.getApplicationMenu().items).find((i) => i.accelerator === keys).click()
  }, keys)
/** 右键菜单里选一项；返回菜单里有什么。 */
const choose = async (ui, on, pick) => {
  await ui.app.evaluate(({ Menu, dialog }, pick) => {
    globalThis.shown = null
    dialog.showMessageBox = async () => ({ response: 0 })
    Menu.prototype.popup = function ({ callback }) {
      globalThis.shown = this.items.filter((i) => i.label).map((i) => i.label)
      this.items.find((i) => i.label === pick)?.click()
      callback()
    }
  }, pick)
  await on.click({ button: 'right' })
  await until(() => ui.app.evaluate(() => globalThis.shown), '菜单')
  return ui.app.evaluate(() => globalThis.shown)
}
let n = 1
const edit = async (ui, from, to, comment, side = 'old') => {
  await ui.note(from, to, comment, 1, n > 1 ? side : undefined)
  await ui.page.locator('.dock .primary').click()
  await ready(ui.page, ++n)
  await until(() => doc(ui).versions.length === n && doc(ui).versions.every((v) => v.status === 'ready' && !v.building), '写到磁盘')
}

test('几次小修改归成一组：收起时像一个版本，合起来看全部改动，还能接着批注', { timeout: 120000 * slow }, async () => {
  n = 1
  let ui = await launch()
  let { page } = ui
  try {
    await edit(ui, 'Airports are important', 'for cities.', '换成 Airports shape cities.')
    await shows(page, '原稿', '*版本 2')
    await edit(ui, 'The main challenge', 'randomly assigned.', '更有力')
    await edit(ui, 'The rest of the paper', 'as follows.', '删除')
    // 一直只占一行，下面写着做过什么；看的是刚改的这次
    await shows(page, '原稿', '*版本 2–4')
    assert.equal(await row(page, '版本 2–4').locator('.gist').innerText(), '换成 Airports shape cities.　更有力　删除')
    assert.deepEqual(await titles(page), ['删除'])
    assert.deepEqual(await scope(page), ['*版本 4', '版本 2–4'])
    if (process.env.SHOTS) for (const colorScheme of ['dark', 'light']) { await page.emulateMedia({ colorScheme }); await page.waitForTimeout(700); await ui.shot(`round-${colorScheme}`) }

    // 点这一行：合起来看，和看一个版本一样；右侧也可以来回切换
    const all = ['换成 Airports shape cities.', '更有力', '删除']
    await main(page, '版本 2–4').click()
    await until(async () => (await titles(page)).join() === all.join(), '合起来看')
    await shows(page, '原稿', '*版本 2–4')
    assert.deepEqual(await scope(page), ['版本 4', '*版本 2–4'])
    await page.locator('.scope [role=radio]').first().click()
    await until(async () => (await titles(page)).join() === '删除', '只看最后一次')
    await page.locator('.scope [role=radio]').last().click()
    await until(async () => (await titles(page)).join() === all.join(), '再合起来看')
    assert.equal(await page.locator('.toolbar [aria-label="结束比较"]').count(), 0)
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="old"] .boxes path').length >= 3)
    await page.locator('.toolbar [role=radio]').nth(1).click()
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] .boxes path').length >= 3)
    await page.locator('.rows .row').first().click()
    await page.locator('.change-panel.plain').waitFor()
    assert.deepEqual(await page.locator('.option b').allInnerTexts(), ['原文', '修改后'])
    if (process.env.SHOTS) { await page.waitForTimeout(500); await ui.shot('round-whole') }
    await page.keyboard.press('Escape')

    // 在这里批注，落在最后一版上；离开再回来都在原处
    await ui.note('main challenge', 'not randomly', '再短一点', 1, 'new')
    await until(() => doc(ui).versions[3].annotations.length === 1, '存下批注')
    const [a] = doc(ui).versions[3].annotations
    assert.equal(a.parentRects, undefined)
    assert.deepEqual(a.changeIds, undefined, '这句是上一次改的，不是最后一版的改动')
    assert.ok(a.rects.length && a.pdf === doc(ui).versions[3].pdf, '记的是最后一版里的位置')
    await shows(page, '原稿', '*版本 2–4')
    const marked = () => page.waitForFunction(() => document.querySelector('.notes [data-ink] rect'))
    await marked()
    await press(ui, 'Cmd+4')
    await marked()
    await page.locator('.tree .toggle').click()
    await shows(page, '原稿', '*版本 2–4', '版本 2', '版本 3', '版本 4')
    await main(page, '版本 4').click()
    await shows(page, '原稿', '版本 2–4', '版本 2', '版本 3', '*版本 4')
    await page.locator('.inspector [role=radio]').nth(1).click()
    assert.deepEqual(await titles(page), ['再短一点'])
    await page.locator('.dock .primary').click()
    await ready(page, ++n)
    await shows(page, '原稿', '版本 2–5', '版本 2', '版本 3', '版本 4', '*版本 5')
    assert.equal(doc(ui).versions[4].parentId, doc(ui).versions[3].id)

    // 看中间的一版时收起，就合起来看；键盘上下也经过标题
    await main(page, '版本 3').click()
    await shows(page, '原稿', '版本 2–5', '版本 2', '*版本 3', '版本 4', '版本 5')
    assert.deepEqual(await scope(page), [])
    await page.locator('.tree .toggle').click()
    await shows(page, '原稿', '*版本 2–5')
    await press(ui, 'Alt+Cmd+Up')
    await shows(page, '*原稿', '版本 2–5')

    // 改名；下次打开还在
    await press(ui, 'Alt+Cmd+Down')
    await shows(page, '原稿', '*版本 2–5')
    await press(ui, 'Alt+Cmd+Return')
    await page.locator('.tree input').fill('改引言')
    await page.keyboard.press('Enter')
    await shows(page, '原稿', '*改引言')
    assert.equal(await row(page, '改引言').locator('.gist').innerText(), '版本 2–5')
    assert.deepEqual(ui.errors, [])
    await until(() => doc(ui).versions[1].round === '改引言', '名字写到磁盘')
    await ui.close()
    ui = await reopen(ui)
    ;({ page } = ui)
    await shows(page, '原稿', '*改引言')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('更新源文件后另起一组；能拆开、并入、把选中的几版归成一组，删除一组', { timeout: 150000 * slow }, async () => {
  n = 1
  const ui = await launch()
  const { page } = ui
  try {
    await edit(ui, 'Airports are important', 'for cities.', '换成 Airports shape cities.')
    await edit(ui, 'The main challenge', 'randomly assigned.', '更有力')
    await ui.app.evaluate(({ dialog }) => void (dialog.showMessageBox = async () => ({ response: 0 })))
    await press(ui, 'Cmd+S')
    await until(() => doc(ui).wrote === doc(ui).versions[2].id, '更新源文件')
    await edit(ui, 'The rest of the paper', 'as follows.', '删除')
    await shows(page, '原稿', '版本 2–3', '*版本 4')
    await edit(ui, 'We estimate', undefined, '更有力')
    await shows(page, '原稿', '版本 2–3', '*版本 4–5')
    assert.equal(doc(ui).versions.length, 5)

    // 并入上一组，再从中间另起一组
    await page.locator('.tree .toggle').nth(1).click()
    const menu = await choose(ui, main(page, '版本 4'), '并入上一组')
    assert.deepEqual(menu, ['重命名', '导出 PDF…', '更新源文件…', '并入上一组', '删除'])
    await shows(page, '原稿', '*版本 2–5')
    await page.locator('.tree .toggle').click()
    assert.ok((await choose(ui, main(page, '版本 3'), '从这里另起一组')).includes('从这里另起一组'))
    await shows(page, '原稿', '版本 2', '*版本 3–5')

    // 拆开以后，选两头归成一组，中间的也算
    assert.deepEqual(await choose(ui, main(page, '版本 3–5'), '拆开'), ['重命名', '导出 PDF…', '更新源文件…', '拆开', '删除'])
    await shows(page, '原稿', '版本 2', '版本 3', '版本 4', '*版本 5')
    await main(page, '版本 3').click({ modifiers: ['Meta'] })
    await page.locator('.picked [aria-label="归成一组"]').click()
    await shows(page, '原稿', '版本 2', '*版本 3–5')
    // 原稿不能折进去
    await main(page, '原稿').click({ modifiers: ['Meta'] })
    assert.ok(await page.locator('.picked .icon-button').isDisabled())
    if (process.env.SHOTS) { await page.waitForTimeout(400); await ui.shot('round-picked') }
    await page.keyboard.press('Escape')

    // 收起的一组也能选来比较
    await main(page, '版本 2').click()
    await shows(page, '原稿', '*版本 2', '版本 3–5')
    await row(page, '版本 3–5').hover()
    await page.locator('.tree .round .tick').click()
    await page.locator('.picked .pill').click()
    await page.locator('.legend').waitFor()
    assert.deepEqual(await page.locator('.legend .name').allInnerTexts(), ['版本 2', '版本 5'])
    await page.keyboard.press('Escape')
    await page.locator('.legend').waitFor({ state: 'detached' })

    await choose(ui, main(page, '版本 3–5'), '删除')
    await shows(page, '原稿', '*版本 2')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('合并前的各版和合并的结果是同一种组：能展开、拆开、收回去，只删合并的结果', { timeout: 90000 * slow }, async () => {
  let ui = await launch()
  try {
    await ui.close()
    const d = doc(ui)
    const add = (n, parentId, more) => d.versions.push({ ...d.versions[0], id: `v${n}`, parentId, name: `版本 ${n}`, origin: 'edit', ...more })
    const first = d.versions[0].id
    add(2, first)
    add(3, 'v2')
    add(4, first)
    add(5, 'v3', { merged: ['v4'] })
    add(6, 'v5')
    add(7, 'v6')
    add(8, 'v7', { status: 'failed', error: 'Interrupted' })
    d.synced = 'v7'
    writeFileSync(file(ui), JSON.stringify(d))
    ui = await reopen(ui)
    const { page } = ui
    await shows(page, '*原稿', '版本 2–5', '版本 6–8')
    // 最后一版失败了的，点这一行就能重试
    await main(page, '版本 6–8').click()
    await page.locator('.dock.failed .primary').waitFor()
    await shows(page, '原稿', '版本 2–5', '*版本 6–8')
    assert.equal(await row(page, '版本 2–5').locator('.gist').innerText(), '合并 3 和 4')
    // 收起来的都是同一种：一个箭头，一样高
    assert.equal(await page.locator('.tree .toggle').count(), 2)
    assert.equal(await page.locator('.tree .pack:not(.open)').count(), 2)
    await row(page, '版本 2–5').locator('.toggle').click()
    await shows(page, '原稿', '版本 2–5', '版本 2', '版本 3', '版本 4', '版本 5', '*版本 6–8')
    await page.locator('.tree .toggle').first().click()

    assert.deepEqual(await choose(ui, main(page, '版本 2–5'), '拆开'), ['重命名', '导出 PDF…', '更新源文件…', '拆开', '删除版本 5'])
    await shows(page, '原稿', '版本 2–3', '版本 4', '版本 5', '*版本 6–8')
    assert.ok((await choose(ui, main(page, '版本 5'), '收起合并前的版本')).includes('收起合并前的版本'))
    await shows(page, '原稿', '版本 2–5', '*版本 6–8')

    // 展开着选中的，收起后看不见了就不再选着
    await page.locator('.tree .toggle').first().click()
    for (const name of ['版本 3', '版本 2']) await main(page, name).click({ modifiers: ['Meta'] })
    await page.locator('.dock.picked').waitFor()
    await page.locator('.tree .toggle').first().click()
    await page.locator('.dock.picked').waitFor({ state: 'detached' })

    await choose(ui, main(page, '版本 2–5'), '删除版本 5')
    await shows(page, '原稿', '*版本 2–3', '版本 4')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
