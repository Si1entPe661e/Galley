import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { choose, kept, launch, ready, reopen, saved, slow } from './driver.mjs'

const settings = (ui) => JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8'))
const strip = (page) => page.locator('.tabs [role=tab]').evaluateAll((all) => all.map((t) => t.ariaLabel + (t.ariaSelected === 'true' ? '*' : '')))
/** 等到这一页的论文显示出来。 */
const on = (page, name) => page.waitForFunction((n) => document.querySelector('.tabs [aria-selected=true]:not([aria-busy=true])')?.ariaLabel === n && document.querySelector('.page canvas'), name)
/** 后台窗口收不到系统按键，点击带有该快捷键的菜单项。 */
const press = (ui, keys) =>
  ui.app.evaluate(({ Menu }, keys) => {
    const all = (m) => m.items.flatMap((i) => [i, ...(i.submenu ? all(i.submenu) : [])])
    all(Menu.getApplicationMenu()).find((i) => i.accelerator === keys).click()
  }, keys)
const pick = (ui, ...files) => ui.app.evaluate(({ dialog }, files) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })), files)
const shot = async (ui, name) => process.env.SHOTS && (await ui.page.waitForTimeout(500), await ui.shot(name))

/** 项目里和项目外各有一篇别的论文，外面的两篇同名。 */
const prepare = (root) => {
  const at = (dir) => (mkdirSync(join(root, dir), { recursive: true }), join(root, dir))
  cpSync(join(root, 'main.pdf'), join(at('refs'), 'inside.pdf'))
  cpSync(join(root, 'main.pdf'), join(at('../library/a'), 'Smith.pdf'))
  cpSync(join(root, 'main.pdf'), join(at('../library/b'), 'Smith.pdf'))
}

test('几篇论文各在一页：Control-Tab 来回切换，各自记得读到哪里；关上、重开都在', { timeout: 120000 * slow }, async () => {
  let ui = await launch({ prepare })
  let { page } = ui
  const [a, b] = ['a', 'b'].map((d) => join(ui.base, 'library', d, 'Smith.pdf'))
  const top = () => page.locator('.scroll').first().evaluate((e) => e.scrollTop)
  try {
    assert.equal(await page.locator('.tabs').count(), 0, '只有一篇时没有标签页')
    await pick(ui, a, b)
    await press(ui, 'Cmd+T')
    await on(page, 'b/Smith')
    assert.deepEqual(await strip(page), ['main', 'a/Smith', 'b/Smith*'])
    await shot(ui, 'tabs')

    await press(ui, 'Ctrl+Tab')
    await on(page, 'main')
    await page.locator('.scroll').first().evaluate((e) => e.scrollTo(0, 700))
    await page.waitForTimeout(300)
    const read = await top()
    await press(ui, 'Ctrl+Shift+Tab')
    await on(page, 'b/Smith')
    await press(ui, 'Ctrl+Tab')
    await on(page, 'main')
    await page.waitForFunction((t) => Math.abs(document.querySelector('.scroll').scrollTop - t) < 3, read)

    // 连按两下，停在最后要去的那页
    await press(ui, 'Ctrl+Tab')
    await press(ui, 'Ctrl+Tab')
    await on(page, 'b/Smith')

    // 点标签页、关上正看着的、只留一页
    await page.locator('.tabs [role=tab]').nth(1).click()
    await on(page, 'a/Smith')
    await press(ui, 'Cmd+W')
    await on(page, 'Smith')
    assert.deepEqual(await strip(page), ['main', 'Smith*'])

    await ui.close()
    assert.deepEqual(settings(ui).tabs.map((t) => t.path), [join(ui.root, 'main.pdf'), b])
    ui = await reopen(ui)
    page = ui.page
    await page.locator('.tabs [role=tab]').nth(1).waitFor()
    assert.equal((await strip(page)).length, 2)
    const items = await choose(page, () => page.locator('.tabs [role=tab]').first().click({ button: 'right' }), '关闭其他标签页')
    assert.deepEqual(items.map((i) => i.label), ['关闭标签页', '关闭其他标签页', '在访达中显示'])
    await page.locator('.tabs').waitFor({ state: 'detached' })
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('@ 别的论文里的批注：列出序号、种类、颜色和组，浮现那一处；存下来，内容交给 Codex', { timeout: 180000 * slow }, async () => {
  const ui = await launch({ prepare })
  const { page } = ui
  const smith = join(ui.base, 'library/a/Smith.pdf')
  const box = page.locator('.composer textarea')
  const options = () => page.locator('.mention [role=option]').evaluateAll((all) => all.map((o) => o.ariaLabel ?? o.textContent))
  try {
    await pick(ui, smith)
    await press(ui, 'Cmd+T')
    await on(page, 'Smith')
    await ui.note('Airports are important', 'for cities.', 'Opens with a plain fact')
    await ui.note('This paper look at', 'what happens', 'Says what the paper does')
    await page.locator('.inspector .row').nth(1).waitFor()
    const list = await page.locator('.inspector .row').evaluateAll((all) => all.map((r) => r.querySelector('strong').textContent))

    // 第二条换成蓝色下划线，放进一个组
    const its = JSON.parse(readFileSync(join(ui.base, 'library/a/.galley', readdirSync(join(ui.base, 'library/a/.galley')).find((f) => f.endsWith('.json'))), 'utf8'))
    await page.evaluate(async ([doc, v, note]) => {
      await window.api.updateAnnotation(doc, v, note, { ink: 'blue', pen: 'underline' })
      await window.api.saveGroup(doc, v, { id: null, name: '开头', notes: [note], comment: '' })
    }, [its.id, its.current, its.versions[0].annotations.find((x) => x.comment === list[1]).id])

    await press(ui, 'Ctrl+Tab')
    await on(page, 'main')
    await ui.select('The main challenge', 'randomly assigned')
    await page.keyboard.type('写得像@Smi')
    await page.locator('.mention [role=option]', { hasText: '2 条批注' }).waitFor()
    await shot(ui, 'mention-papers')
    await page.keyboard.press('Enter')
    assert.equal(await box.inputValue(), '写得像@Smith.pdf#')
    await page.waitForFunction(() => document.querySelectorAll('.mention .number').length === 2)
    assert.deepEqual(await options(), [`1, 高亮, 黄色, ${list[0]}`, `2, 下划线, 蓝色, ${list[1]}, 开头`, '整篇论文'])

    // 上下键换到哪条，旁边就是哪条的截图
    await page.locator('.glimpse canvas').waitFor()
    const first = await page.locator('.glimpse canvas').getAttribute('aria-label')
    await shot(ui, 'mention-first')
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction((was) => (document.querySelector('.glimpse canvas')?.ariaLabel ?? was) !== was, first)
    await shot(ui, 'mention-second')
    const [glimpse, menu] = await page.evaluate(() => ['.glimpse', '.mention'].map((s) => document.querySelector(s).getBoundingClientRect().toJSON()))
    assert.ok(glimpse.left >= menu.right || glimpse.right <= menu.left, '截图不盖住菜单')
    assert.ok(glimpse.left >= 0 && glimpse.right <= (await page.evaluate(() => innerWidth)))
    await page.keyboard.press('Enter')
    assert.equal(await box.inputValue(), '写得像@Smith.pdf#2 ')
    assert.equal(await page.locator('.mention, .glimpse').count(), 0)
    await page.keyboard.type('那样')
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })

    // 自己打全序号的也算
    const overall = page.locator('.inspector .dock textarea')
    await overall.click()
    await page.keyboard.type('整体参考 @Smith.pdf#1')
    await page.locator('.mention .number').waitFor()
    await page.keyboard.type(' 的开头')
    await kept(ui, ['Smith.pdf#1', 'Smith.pdf#2'], 'main', () => Object.keys(saved(ui).cites).sort())
    const { cites } = saved(ui)
    assert.deepEqual([cites['Smith.pdf#2'].pdf, cites['Smith.pdf#2'].note.comment, cites['Smith.pdf#2'].note.page], [smith, list[1], 1])
    assert.ok(cites['Smith.pdf#2'].note.near.includes(cites['Smith.pdf#2'].note.quote.slice(0, 10)))

    await page.locator('.inspector .primary').click()
    await ready(page, 2)
    const asked = readFileSync(join(ui.base, 'data/asked.jsonl'), 'utf8')
    for (const s of [...list, 'Smith.pdf#1', 'Smith.pdf#2', 'annotation in another paper, page 1', 'mark: blue underline', 'group: 开头']) assert.ok(asked.includes(s), s)
    assert.deepEqual(readdirSync(join(ui.base, 'library/a')).sort(), ['.galley', 'Smith.pdf'], '引用的那篇没有动')

    // 点引用的地方，去看那一条
    await press(ui, 'Ctrl+Tab')
    await on(page, 'Smith')
    await press(ui, 'Ctrl+Tab')
    await on(page, 'main')
    await page.locator('.cite').first().waitFor()
    await shot(ui, 'cited')
    await page.locator('.cite', { hasText: '#2' }).first().click()
    await on(page, 'Smith')
    await page.waitForFunction((c) => document.querySelector('.inspector .row.open strong')?.textContent === c, list[1])
    await shot(ui, 'cited-there')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('标签页可以来自几个项目：换过去时边栏跟着换；归档一个项目，它的标签页一起收起，撤销就回来', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ prepare: (root) => cpSync(root, join(root, '../other'), { recursive: true }) })
  const { page } = ui
  const folder = (name) => page.waitForFunction((n) => document.querySelector('.folder span')?.textContent === n, name)
  try {
    await pick(ui, join(ui.base, 'other'))
    await press(ui, 'Cmd+O')
    await on(page, 'other/main')
    await folder('other')
    assert.deepEqual(await strip(page), ['paper/main', 'other/main*'])
    await press(ui, 'Ctrl+Tab')
    await on(page, 'paper/main')
    await folder('paper')
    // 连按几下，边栏和正文停在同一个项目
    for (let i = 0; i < 3; i++) await press(ui, 'Ctrl+Tab')
    await on(page, 'other/main')
    await folder('other')
    await page.waitForFunction(() => document.querySelector('.files [aria-current=true]')?.ariaLabel === 'main.pdf')

    await choose(page, () => page.locator('.folder').click(), '归档“other”')
    await folder('paper')
    await page.locator('.tabs').waitFor({ state: 'detached' })
    await page.locator('.toast').getByRole('button', { name: '撤销' }).click()
    await folder('other')
    await page.locator('.tabs [role=tab]').nth(1).waitFor()
    assert.deepEqual((await strip(page)).map((t) => t.replace('*', '')).sort(), ['other/main', 'paper/main'])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('引用以后那边又添了一条、序号变了：旧的还指着原来那条，新引用的换个写法；Esc 只收起菜单或改成整篇', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ prepare })
  const { page } = ui
  const overall = page.locator('.inspector .dock textarea')
  const numbers = (n) => page.waitForFunction((n) => document.querySelectorAll('.mention .number').length === n, n)
  try {
    await pick(ui, join(ui.base, 'library/a/Smith.pdf'))
    await press(ui, 'Cmd+T')
    await on(page, 'Smith')
    await ui.note('This paper look at', 'what happens', 'the second')
    await press(ui, 'Ctrl+Tab')
    await on(page, 'main')
    await overall.click()
    await page.keyboard.type('@Smith')
    await page.locator('.mention [role=option]', { hasText: '1 条批注' }).waitFor()
    await page.keyboard.press('Enter')
    await numbers(1)
    await page.keyboard.press('Enter')
    assert.equal(await overall.inputValue(), '@Smith.pdf#1 ')
    const cited = () => Object.entries(saved(ui).cites ?? {}).map(([k, c]) => [k, c.note?.comment])
    await kept(ui, [['Smith.pdf#1', 'the second']], 'main', cited)

    // 前面添了一条，原来的第一条变成第二条；写到一半的要求还在
    await press(ui, 'Ctrl+Tab')
    await on(page, 'Smith')
    await ui.note('Airports are important', 'for cities.', 'the first')
    await press(ui, 'Ctrl+Tab')
    await on(page, 'main')
    assert.equal(await overall.inputValue(), '@Smith.pdf#1 ')
    await overall.click()
    await page.keyboard.press('End')
    await page.keyboard.type('@Smith')
    await page.locator('.mention [role=option]', { hasText: '2 条批注' }).waitFor()
    await page.keyboard.press('Enter')
    await numbers(2)
    await page.keyboard.press('Enter')
    assert.equal(await overall.inputValue(), '@Smith.pdf#1 @Smith.pdf#1b ')
    await kept(ui, [['Smith.pdf#1', 'the second'], ['Smith.pdf#1b', 'the first']], 'main', cited)

    // 按批注里的字找；Esc 收起
    await page.keyboard.type('@Smith')
    await page.locator('.mention').waitFor()
    await page.keyboard.press('Enter')
    await numbers(2)
    await page.keyboard.type('second')
    await numbers(1)
    for (let i = 0; i < 6; i++) await page.keyboard.press('Backspace')
    await numbers(2)
    await page.keyboard.press('Escape')
    assert.equal(await overall.inputValue(), '@Smith.pdf#1 @Smith.pdf#1b @Smith.pdf ')
    assert.equal(await page.locator('.mention, .glimpse').count(), 0)
    await kept(ui, ['Smith.pdf', 'Smith.pdf#1', 'Smith.pdf#1b'], 'main', () => Object.keys(saved(ui).cites).sort())
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
