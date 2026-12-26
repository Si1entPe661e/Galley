import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { front, launch, reopen, row, second, slow } from './driver.mjs'

const doc = (ui) => JSON.parse(readFileSync(join(ui.root, '.galley', readdirSync(join(ui.root, '.galley')).find((f) => /^main-.*\.json$/.test(f))), 'utf8'))
const until = async (get, what) => {
  for (let i = 0; i < 100 * slow; i++, await new Promise((r) => setTimeout(r, 100))) if (await get()) return
  assert.fail(what)
}
const shows = async (get, want, what) => {
  let now
  await until(async () => (now = await get()).join('|') === want.join('|'), what).catch(() => assert.deepEqual(now, want, what))
}
const names = (page) => () => page.locator('.tree li > button:first-child').evaluateAll((l) => l.map((b) => `${b.getAttribute('aria-current') === 'true' ? '*' : ''}${b.querySelector('.name').textContent}`))
const titles = (page) => () => page.locator('.inspector .rows strong').allInnerTexts()
const scope = (page) => () => page.locator('.scope [role=radio]').evaluateAll((l) => l.map((b) => `${b.ariaChecked === 'true' ? '*' : ''}${b.textContent}`))
/** 历史里的各行，最近的在最上面；正在看的带星号。 */
const past = (page) => () => page.locator('.history .row').evaluateAll((l) => l.map((b) => `${b.ariaCurrent === 'true' ? '*' : ''}${b.querySelector('.number').textContent} ${b.querySelector('strong').textContent}`))
const press = (ui, keys) =>
  ui.app.evaluate(({ Menu }, keys) => {
    const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
    all(Menu.getApplicationMenu().items).find((i) => i.accelerator === keys).click()
  }, keys)
const settled = (ui, n) => until(() => doc(ui).versions.length === n && doc(ui).versions.every((v) => v.status === 'ready' && !v.building), `写到磁盘：${n}`)
const big = (page) => page.locator('.dock .actions .primary')
const small = (page) => page.locator('.dock .actions .primary + .pill')
const shot = async (ui, name) => {
  if (!process.env.SHOTS) return
  for (const colorScheme of ['dark', 'light']) {
    await ui.page.emulateMedia({ colorScheme })
    await ui.page.waitForTimeout(700)
    await ui.shot(`${name}-${colorScheme}`)
  }
}

const view = (page) => () => page.locator('.toolbar .center [role=radio][aria-checked=true]').allInnerTexts()
/** 改两次的版本 2：第一次推进，第二次留在本版。 */
const twice = async (ui) => {
  await ui.note('Airports are important', 'for cities.', '换成 Airports shape cities.')
  await big(ui.page).click()
  await settled(ui, 2)
  await ui.note('The main challenge', 'randomly assigned.', '更有力', 1, 'old')
  await small(ui.page).click()
  await settled(ui, 3)
}

test('留在本版接着改：列表里还是一个版本，历史里能看、能恢复', { timeout: 150000 * slow }, async () => {
  let ui = await launch()
  let { page } = ui
  try {
    // 原稿不在原地改
    await ui.note('Airports are important', 'for cities.', '换成 Airports shape cities.')
    assert.equal(await big(page).innerText(), '提交并推进')
    assert.equal(await small(page).count(), 0)
    await big(page).click()
    await settled(ui, 2)
    await shows(names(page), ['原稿', '*版本 2'])
    // 没有在原地改过的，和以前一样
    assert.equal(await page.locator('.inspector [aria-label="历史"]').count(), 0)
    assert.equal(await page.locator('.scope').count(), 0)

    await ui.note('The main challenge', 'randomly assigned.', '更有力', 1, 'old')
    assert.deepEqual([await big(page).innerText(), await small(page).innerText()], ['提交并推进', '留在本版'])
    await shot(ui, 'stay-dock')
    await small(page).click()
    await settled(ui, 3)
    await ui.note('The rest of the paper', 'as follows.', '删除', 1, 'old')
    await small(page).click()
    await settled(ui, 4)

    // 只占一行，写着三次的要求；看的是刚改的这次，也能看整个版本的
    await shows(names(page), ['原稿', '*版本 2'])
    assert.equal(await row(page, '版本 2').locator('.gist').innerText(), '换成 Airports shape cities.　更有力　删除')
    await shows(titles(page), ['删除'])
    await shows(scope(page), ['*第 3 次', '版本 2'])
    await page.locator('.scope [role=radio]').last().click()
    await shows(titles(page), ['换成 Airports shape cities.', '更有力', '删除'])
    await shows(scope(page), ['第 3 次', '*版本 2'])
    await shows(names(page), ['原稿', '*版本 2'])
    await page.locator('.scope [role=radio]').first().click()
    await shows(titles(page), ['删除'])

    // 历史：标题是版本的名字，最近的在最上面
    await page.locator('.inspector [aria-label="历史"]').click()
    assert.equal(await page.locator('.history h2').innerText(), '版本 2')
    await shows(past(page), ['*3 删除', '2 更有力', '1 换成 Airports shape cities.'])
    await shot(ui, 'history')
    // 点一行只是看，窗口还开着；从这里提交只能推进
    await page.locator('.history .row').nth(1).click()
    await shows(past(page), ['3 删除', '*2 更有力', '1 换成 Airports shape cities.'])
    await shows(titles(page), ['更有力'])
    await shows(names(page), ['原稿', '*版本 2'])
    assert.equal(doc(ui).versions.length, 4)
    await page.locator('.inspector [role=radio]').nth(1).click()
    assert.equal(await big(page).innerText(), '提交并推进')
    assert.equal(await small(page).count(), 0)

    // 恢复：在最上面添一次，后面的都还在
    const line = page.locator('.history li').nth(1)
    await line.hover()
    await shot(ui, 'history-old')
    await line.locator('.pill').click()
    await settled(ui, 5)
    await shows(past(page), ['*4 恢复到 2', '3 删除', '2 更有力', '1 换成 Airports shape cities.'])
    const { versions } = doc(ui)
    assert.deepEqual(versions[4].sources, versions[2].sources)
    assert.equal(versions[4].pdf, versions[2].pdf)
    assert.equal(await row(page, '版本 2').locator('.gist').innerText(), '换成 Airports shape cities.　更有力')
    // 内容和最近一次一样的，没有恢复
    assert.equal(await page.locator('.history li .pill').count(), 2)

    // 推进：下一个是版本 3，历史跟着换成它的，它没有
    await ui.note('We estimate', undefined, '更有力', 1, 'new')
    await big(page).click()
    await settled(ui, 6)
    assert.deepEqual(doc(ui).versions.map((v) => v.name), ['原稿', '版本 2', '版本 2', '版本 2', '版本 2', '版本 3'])
    await shows(names(page), ['原稿', '*版本 2–3'])
    assert.equal(await page.locator('.history').count(), 0)
    await page.locator('.tree .toggle').click()
    await shows(names(page), ['原稿', '版本 2–3', '版本 2', '*版本 3'])
    await row(page, '版本 2').locator('button').first().click()
    await shows(past(page), ['*4 恢复到 2', '3 删除', '2 更有力', '1 换成 Airports shape cities.'])
    await page.keyboard.press('Escape')
    await page.locator('.history').waitFor({ state: 'detached' })
    assert.deepEqual(ui.errors, [])
    await ui.close()

    // 下次打开都还在；删除是整个版本，放回来也是
    ui = await reopen(ui)
    ;({ page } = ui)
    await shows(names(page), ['原稿', '版本 2–3', '*版本 2', '版本 3'])
    await ui.app.evaluate(({ dialog }) => void (dialog.showMessageBox = async (_, o) => ((globalThis.asked = o.message), { response: 0 })))
    await press(ui, 'Alt+Cmd+Backspace')
    await shows(names(page), ['*原稿'])
    assert.equal(await ui.app.evaluate(() => globalThis.asked), '删除「版本 2」及其后的 1 个版本？')
    assert.match(await page.locator('.toast').innerText(), /「版本 2」等 2 个版本/)
    await page.locator('.toast button').click()
    await shows(names(page), ['原稿', '版本 2–3', '*版本 2', '版本 3'])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('设置里关掉推进：两个按钮对调，快捷键跟着大按钮；没有改成的可以撤回', { timeout: 120000 * slow }, async () => {
  let ui = await launch()
  let { page } = ui
  try {
    await ui.note('Airports are important', 'for cities.', '换成 Airports shape cities.')
    await big(page).click()
    await settled(ui, 2)
    await press(ui, 'Cmd+,')
    const toggle = page.getByRole('switch', { name: '提交时推进版本' })
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('.settings [role=switch]').ariaChecked === 'false')
    await shot(ui, 'setting')
    await page.keyboard.press('Escape')

    await ui.note('The main challenge', 'randomly assigned.', '更有力', 1, 'old')
    assert.deepEqual([await big(page).innerText(), await small(page).innerText()], ['提交并留在本版', '推进'])
    await press(ui, 'Cmd+Return')
    await settled(ui, 3)
    await shows(names(page), ['原稿', '*版本 2'])
    assert.equal(doc(ui).versions[2].stays, true)
    await ui.close()

    // 没有改成：历史里标出来，撤回以后批注和整体要求都还在
    ui = await reopen(ui, { FAKE_FAIL: '1' })
    ;({ page } = ui)
    await page.locator('.inspector [role=radio]').nth(1).click()
    await ui.note('The rest of the paper', 'as follows.', '删除', 1, 'old')
    await page.locator('.dock textarea').fill('保留引用')
    await big(page).click()
    await page.locator('.dock.failed').waitFor()
    await page.locator('.inspector [aria-label="历史"]').click()
    await shows(past(page), ['*3 删除', '2 更有力', '1 换成 Airports shape cities.'])
    await shot(ui, 'failed')
    await page.locator('.dock.failed .pill').click()
    await shows(past(page), ['*2 更有力', '1 换成 Airports shape cities.'])
    await page.locator('.inspector [role=radio]').nth(1).click()
    assert.match(await page.locator('.inspector [role=radio]').nth(1).innerText(), /1$/)
    assert.equal(await page.locator('.dock textarea').inputValue(), '保留引用')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('看着以前的一次：说得清是哪一次，导出和更新源文件仍是整个版本；窗口给别的让路，留在页面里，焦点有来有回', { timeout: 150000 * slow }, async () => {
  const ui = await launch({ language: 'en' })
  const { page } = ui
  const clock = page.locator('.inspector [aria-label="History"]')
  const focused = () => page.evaluate(() => document.activeElement.closest('.history')?.className.split(' ')[0] ?? document.activeElement.ariaLabel)
  const size = (w, h) => ui.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h])
  const box = () => page.locator('.history').boundingBox()
  try {
    await ui.note('Airports are important', 'for cities.', 'Change to Airports shape cities.')
    // 原稿也看得到有几条
    await shows(() => page.locator('.inspector h2').allInnerTexts(), ['Comments 1'])
    await big(page).click()
    await settled(ui, 2)
    await ui.note('The rest of the paper', 'as follows.', 'Delete', 1, 'old')
    await small(page).click()
    await settled(ui, 3)

    await clock.click()
    assert.equal(await focused(), 'history')
    await page.locator('.history .row').nth(1).click()
    await shows(scope(page), ['*Edit 1', 'Version 2'])
    // 看的是改完那次以后的样子
    await shows(view(page), ['After'])
    // 导出、更新源文件用的是最近的一次
    await ui.app.evaluate(({ dialog }) => void (dialog.showMessageBox = async (_, o) => ((globalThis.asked = o), { response: 0 })))
    await press(ui, 'Cmd+S')
    const intro = join(ui.root, 'sections/intro.tex')
    await until(() => readFileSync(intro, 'utf8').includes('Airports shape cities.'), '写回')
    assert.ok(!readFileSync(intro, 'utf8').includes('The rest of the paper'))
    await until(() => doc(ui).synced === doc(ui).versions[2].id, '记下写回的是哪一次')

    // 写在以前那次上的批注，回到最近一次以后还看得出来
    await page.locator('.inspector [role=radio]').nth(1).click()
    await ui.note('We address this', 'by comparing', 'Be specific', 1, 'new')
    await page.locator('.history .row').first().click()
    await shows(scope(page), ['*Edit 2', 'Version 2'])
    assert.ok(await clock.evaluate((e) => e.classList.contains('waiting')))
    assert.deepEqual(await page.locator('.history .count').allInnerTexts(), ['1'])
    await shot(ui, 'history-waiting')

    // 打开一处修改时让开，收起后还在原处
    const at = await box()
    await page.locator('.inspector .row').first().click()
    await page.locator('.change-panel').waitFor()
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.history')).visibility === 'hidden')
    assert.equal(await clock.getAttribute('aria-pressed'), 'false')
    await shot(ui, 'history-aside')
    await page.keyboard.press('Escape')
    await page.locator('.change-panel').waitFor({ state: 'detached' })
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.history')).visibility === 'visible')
    assert.deepEqual(await box(), at)
    await page.locator('.chat-button').click()
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.history')).visibility === 'hidden')
    // 点时钟：收起别的，换成历史
    await clock.click()
    await page.waitForFunction(() => !document.querySelector('.chat.open') && getComputedStyle(document.querySelector('.history')).visibility === 'visible')

    // 拖到角上再把窗口变小，整个还在页面里
    await page.mouse.move(at.x + 40, at.y + 20)
    await page.mouse.down()
    await page.mouse.move(at.x - 900, at.y + 900, { steps: 6 })
    await page.mouse.up()
    await size(1000, 600)
    await page.waitForFunction(() => innerWidth === 1000)
    await page.waitForTimeout(300)
    const [b, room] = [await box(), await page.locator('main').boundingBox()]
    assert.ok(b.x >= room.x && b.y >= room.y && b.x + b.width <= room.x + room.width && b.y + b.height <= room.y + room.height, JSON.stringify([b, room]))
    await shot(ui, 'history-small')

    // 最窄的检查器里，工具栏也放得下
    await page.evaluate(() => window.api.setSettings({ layout: { inspector: 252 } }))
    await page.reload()
    await clock.waitFor()
    assert.ok(await page.locator('.inspector .bar').evaluate((e) => e.scrollWidth <= e.clientWidth))
    await shot(ui, 'bar-narrow')

    // 用键盘恢复，焦点留在窗口里；关上以后回到时钟
    await clock.focus()
    await page.keyboard.press('Enter')
    await page.locator('.history').waitFor()
    await page.locator('.history [aria-label="Restore 1"]').focus()
    await page.keyboard.press('Enter')
    await settled(ui, 4)
    await shows(past(page), ['*3 Restored 1', '2 Delete', '1 Change to Airports shape cities.'])
    assert.equal(await focused(), 'history')
    await page.keyboard.press('Escape')
    await page.locator('.history').waitFor({ state: 'detached' })
    assert.equal(await focused(), 'History')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('三种语言、宽窄两种检查器里，按钮上的字都放得下', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ language: 'en' })
  const { page } = ui
  try {
    await ui.note('Airports are important', 'for cities.', 'Change to Airports shape cities.')
    await big(page).click()
    await settled(ui, 2)
    await ui.note('The main challenge', 'randomly assigned.', 'Stronger', 1, 'old')
    await small(page).click()
    await settled(ui, 3)
    // 接着改出的下一版也在原地改一次：这一次、这个版本、这一组，三段都要看得清
    await ui.note('The rest of the paper', 'as follows.', 'Remove', 1, 'old')
    await big(page).click()
    await settled(ui, 4)
    await ui.note('Our estimate implies', 'average exposure', 'Shorter', 1, 'old')
    await small(page).click()
    await settled(ui, 5)
    for (const language of ['en', 'zh', 'zh-Hant'])
      for (const stay of [undefined, true])
        for (const inspector of [252, 308]) {
          await page.evaluate((patch) => window.api.setSettings(patch), { language, stay, layout: { inspector } })
          await page.reload()
          await page.locator('.inspector [role=radio]').nth(1).click()
          await small(page).waitFor()
          await page.locator('.inspector [role=radio]').first().click()
          await page.locator('.scope .segmented').waitFor()
          assert.equal(await page.locator('.scope [role=radio]').count(), 3)
          assert.deepEqual(await page.locator('.scope [role=radio] span').evaluateAll((l) => l.filter((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth).map((x) => x.textContent)), [], `${language} ${inspector}`)
          if (process.env.SHOTS) await page.locator('.scope').screenshot({ path: `${process.env.SHOTS}/scope-${language}-${inspector}.png` })
          await page.locator('.inspector [role=radio]').nth(1).click()
          const cut = await page.locator('.dock .actions button').evaluateAll((l) => l.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent))
          const over = await page.locator('.dock .actions').evaluate((e) => e.scrollWidth - e.clientWidth)
          if (process.env.SHOTS) await page.locator('.inspector .dock').screenshot({ path: `${process.env.SHOTS}/dock-${language}-${stay ? 'stay' : 'next'}-${inspector}.png` })
          assert.deepEqual([cut, over], [[], 0], `${language} ${stay} ${inspector}`)
        }
  } finally {
    await ui.close()
  }
})

test('恢复：各次上写的批注、写到一半的组都跟过去；窗口不自己冒出来', { timeout: 150000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const clock = page.locator('.inspector [aria-label="历史"]')
  const notes = () => page.locator('.inspector [role=radio]').nth(1)
  const restore = async (i) => (await page.locator('.history li').nth(i).hover(), page.locator('.history li').nth(i).locator('.pill').click())
  try {
    await twice(ui)
    await ui.note('The rest of the paper', 'as follows.', '删除', 1, 'old')
    await small(page).click()
    await settled(ui, 4)
    // 并排看时点历史，仍旧并排
    await page.locator('.toolbar .center [role=radio]').nth(2).click()
    await clock.click()
    await page.locator('.history .row').nth(2).click()
    await shows(past(page), ['3 删除', '2 更有力', '*1 换成 Airports shape cities.'])
    await shows(view(page), ['对照'])
    await page.locator('.toolbar .center [role=radio]').nth(0).click()
    await page.locator('.history .row').nth(1).click()
    await shows(view(page), ['修改后'])

    // 看着第二次时写一条，选中它，再写一半组
    await ui.note('We estimate', undefined, '说清楚', 1, 'new')
    await notes().click()
    await page.locator('.dock .pill.sort').click()
    await page.locator('.inspector .rows .row').first().click()
    await page.locator('.dock input').fill('语气')
    await page.locator('.dock textarea').fill('别太绝对')
    await restore(2)
    await settled(ui, 5)
    await shows(past(page), ['*4 恢复到 1', '3 删除', '2 更有力', '1 换成 Airports shape cities.'])
    const { versions } = doc(ui)
    assert.deepEqual(versions.map((v) => v.annotations.filter((a) => !a.submitted).map((a) => a.comment)), [[], [], [], [], ['说清楚']])
    assert.deepEqual(versions[4].groups.map((g) => [g.name, g.comment, g.notes.length]), [['语气', '别太绝对', 1]])
    assert.match(await notes().innerText(), /1$/)
    // 选中的批注不留到别的一次；按一下 Esc 就关上
    await notes().click()
    await page.locator('.inspector .rows .row').first().click()
    await page.locator('.history .row').nth(1).click()
    await shows(past(page), ['4 恢复到 1', '*3 删除', '2 更有力', '1 换成 Airports shape cities.'])
    await page.keyboard.press('Escape')
    await page.locator('.history').waitFor({ state: 'detached' })

    // 开着历史推进到只改过一次的版本，再改在原地：它不自己出来
    await clock.click()
    await page.locator('.history .row').first().click()
    await shows(past(page), ['*4 恢复到 1', '3 删除', '2 更有力', '1 换成 Airports shape cities.'])
    await notes().click()
    await big(page).click()
    await settled(ui, 6)
    await page.locator('.history').waitFor({ state: 'detached' })
    await ui.note('Our estimate implies', 'average exposure', '更有力', 1, 'old')
    await small(page).click()
    await settled(ui, 7)
    await clock.waitFor()
    assert.equal(await page.locator('.history').count(), 0)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('最近一次没有改成的版本也能选来比较；没有提交按钮时快捷键不提交', { timeout: 150000 * slow }, async () => {
  let ui = await launch()
  let { page } = ui
  const on = () => page.locator('.tree li.on .name').allInnerTexts()
  const tick = (name) => row(page, name).locator('.tick').click({ force: true })
  try {
    await twice(ui)
    await ui.note('The rest of the paper', 'as follows.', '删除', 1, 'old')
    await big(page).click()
    await settled(ui, 4)
    await ui.close()
    ui = await reopen(ui, { FAKE_FAIL: '1' })
    ;({ page } = ui)
    await ui.note('We estimate', undefined, '更有力', 1, 'old')
    await small(page).click()
    await page.locator('.dock.failed').waitFor()
    assert.equal(doc(ui).versions.length, 5)
    // 没有改成的时候没有提交按钮
    await press(ui, 'Cmd+Return')

    await page.locator('.tree .toggle').click()
    await shows(names(page), ['原稿', '版本 2–3', '版本 2', '*版本 3'])
    await row(page, '原稿').locator('button').first().click()
    await shows(names(page), ['*原稿', '版本 2–3', '版本 2', '版本 3'])
    await tick('版本 3')
    await shows(on, ['原稿', '版本 3'])
    await page.locator('.tree .toggle').click()
    await shows(on, ['原稿', '版本 2–3'])
    await page.locator('.tree .toggle').click()
    await shows(on, ['原稿', '版本 3'])

    // 比较时，写给原稿的整体要求不会交到别的版本上
    await page.keyboard.press('Escape')
    await shows(on, [])
    await page.locator('.dock textarea').fill('全文更简短')
    await tick('版本 3')
    await page.locator('.dock.picked .pill').first().click()
    await page.locator('.legend').waitFor()
    await press(ui, 'Cmd+Return')
    await new Promise((r) => setTimeout(r, 1000 * slow))
    assert.equal(doc(ui).versions.length, 5)
    await page.keyboard.press('Escape')
    await page.locator('.legend').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.dock textarea').inputValue(), '全文更简短')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('正在比较的版本在另一台电脑上又改过：比较跟着换成新的内容', { timeout: 150000 * slow }, async () => {
  const ann = await launch()
  const { page } = ann
  try {
    await ann.note('Airports are important', 'for cities.', '换成 Airports shape cities.')
    await big(page).click()
    await settled(ann, 2)
    await ann.note('The rest of the paper', 'as follows.', '删除', 1, 'old')
    await big(page).click()
    await settled(ann, 3)
    await page.locator('.tree .toggle').click()
    await row(page, '版本 2').locator('.tick').click({ force: true })
    await page.locator('.dock.picked .pill').first().click()
    await page.locator('.legend').waitFor()
    await shows(titles(page), ['删除'])
    const ben = await second(ann)
    try {
      await ben.page.locator('.tree .toggle').click()
      await row(ben.page, '版本 2').locator('button').first().click()
      await shows(names(ben.page), ['原稿', '版本 2–3', '*版本 2', '版本 3'])
      await ben.note('The main challenge', 'randomly assigned.', '更有力', 1, 'old')
      await small(ben.page).click()
      await settled(ann, 4)
      await front(ann)
      await shows(titles(page), ['更有力', '删除'])
      assert.deepEqual(ben.errors, [])
    } finally {
      await ben.close()
    }
    assert.deepEqual(ann.errors, [])
  } finally {
    await ann.close()
  }
})
