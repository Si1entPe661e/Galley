import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { choose as menu, launch, ready, reopen, slow } from './driver.mjs'

const names = (page) => page.locator('.tree .name').allInnerTexts()
const rows = (page, n) => page.waitForFunction((n) => document.querySelectorAll('.tree li').length === n, n)
const settings = (ui) => JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8'))
const tab = (page, name) => page.getByRole('tab', { name, exact: true }).click()

/** 拦下对话框，按 answer 回答。 */
const stub = (ui) =>
  ui.app.evaluate(({ dialog }) => {
    globalThis.asked = []
    globalThis.answer = 1
    dialog.showMessageBox = async (_w, o) => (globalThis.asked.push(o.message), { response: globalThis.answer })
    dialog.showOpenDialog = async () => (globalThis.folder ? { canceled: false, filePaths: [globalThis.folder] } : { canceled: true, filePaths: [] })
  })
const tell = (ui, values) => ui.app.evaluate((_e, values) => void Object.assign(globalThis, values), values)
const heard = (ui, key) => ui.app.evaluate((_e, key) => globalThis[key], key)
const press = (ui, keys) =>
  ui.app.evaluate(({ Menu }, keys) => {
    const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
    all(Menu.getApplicationMenu().items).find((i) => i.accelerator === keys).click()
  }, keys)
/** 菜单里点了删除以后，问完才有结果。 */
const until = async (test) => {
  for (let i = 0; i < 100 * slow; i++, await new Promise((r) => setTimeout(r, 50))) if (await test()) return
  throw new Error('等不到')
}

test('删除版本先确认，能从最近删除恢复；菜单里写着快捷键', { timeout: 120000 * slow }, async () => {
  let ui = await launch()
  let { page } = ui
  try {
    await stub(ui)
    await ui.note('Airports are important', 'for cities.', '简洁')
    await press(ui, 'Cmd+Return')
    await ready(page, 2)
    const v2 = page.locator('.tree li', { hasText: '版本 2' })

    const all = await menu(page, () => v2.click({ button: 'right' }))
    assert.deepEqual(all.map((i) => [i.label, i.keys, i.off]), [
      ['重命名', '⌥⌘↩', false],
      ['导出 PDF…', '⇧⌘E', false],
      ['更新源文件…', '⌘S', false],
      ['另存为新的 TeX…', '⇧⌘S', false],
      ['删除', '⌥⌘⌫', false]
    ])

    // 取消时什么也不变
    await menu(page, () => v2.click({ button: 'right' }), '删除')
    await until(async () => (await heard(ui, 'asked')).length === 1)
    assert.deepEqual(await heard(ui, 'asked'), ['删除「版本 2」？'])
    await page.waitForTimeout(200)
    assert.deepEqual(await names(page), ['原稿', '版本 2'])

    // 键盘：改名、删除
    await press(ui, 'Alt+Cmd+Return')
    await page.locator('.tree input').fill('投稿')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('.tree [aria-current=true] span')?.textContent === '投稿')
    await tell(ui, { answer: 0 })
    await press(ui, 'Alt+Cmd+Backspace')
    await rows(page, 1)
    // 说明去了哪里，可以马上撤销
    const toast = page.locator('.toast')
    await toast.filter({ hasText: '「投稿」已移到最近删除，保留 30 天' }).waitFor()
    if (process.env.SHOTS) {
      await page.waitForTimeout(400)
      await ui.shot('toast-deleted')
    }
    await toast.getByRole('button', { name: '撤销' }).click()
    await rows(page, 2)
    await toast.waitFor({ state: 'detached' })
    await press(ui, 'Alt+Cmd+Backspace')
    await rows(page, 1)
    // 原稿不能删
    await press(ui, 'Alt+Cmd+Backspace')
    await page.waitForTimeout(200)
    assert.equal((await heard(ui, 'asked')).length, 3)

    // 重新打开以后仍可恢复
    await ui.close()
    ui = await reopen(ui)
    page = ui.page
    await stub(ui)
    await rows(page, 1)
    await press(ui, 'Cmd+,')
    await tab(page, '最近删除')
    await page.locator('.field', { hasText: '投稿' }).filter({ hasText: '剩 30 天' }).waitFor()
    if (process.env.SHOTS) await ui.shot('settings-deleted')
    await page.getByRole('button', { name: '恢复' }).click()
    await page.locator('.sheet').waitFor({ state: 'detached' })
    await page.waitForFunction(() => document.querySelector('.tree [aria-current=true] span')?.textContent === '投稿')
    await ready(page, 2)

    // 全部移到废纸篓：整理成看得懂的文件夹，不由应用抹掉
    await tell(ui, { answer: 0 })
    await press(ui, 'Alt+Cmd+Backspace')
    await rows(page, 1)
    const objects = join(ui.root, '.galley/objects')
    const before = readdirSync(objects).length
    await press(ui, 'Cmd+,')
    await page.getByRole('button', { name: '全部移到废纸篓' }).click()
    await page.locator('.nothing').waitFor()
    await until(() => readdirSync(objects).length < before)
    assert.ok((await heard(ui, 'asked')).includes('将这些版本移到废纸篓？'))
    const bin = join(ui.base, 'data', 'trash')
    assert.deepEqual(readdirSync(bin), ['main 投稿'])
    const kept = readdirSync(join(bin, 'main 投稿'))
    assert.ok(['main.pdf', 'main.tex', '批注.txt'].every((f) => kept.includes(f)), kept.join())
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('用户名：标注记着是谁写的；改名以后，以前的跟着换', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const dir = join(ui.root, '.galley')
  const saved = () => JSON.parse(readFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith('.json') && !f.startsWith('.'))), 'utf8'))
  try {
    await ui.note('Airports are important', 'for cities.', '简洁')
    await until(() => saved().versions[0].annotations.length)
    assert.equal(saved().versions[0].annotations[0].author, 'ann')
    assert.deepEqual(saved().people, { ann: { name: 'Ann' } })

    await press(ui, 'Cmd+,')
    const input = page.locator('.field', { hasText: '用户名' }).locator('input')
    assert.equal(await input.inputValue(), 'Ann')
    if (process.env.SHOTS) await page.waitForTimeout(400), await ui.shot('settings-name')
    // 没有离开输入框就关掉，也算改好了
    await input.fill('Ann Lee')
    await page.keyboard.press('Escape')
    await page.locator('.sheet').waitFor({ state: 'detached' })
    await until(() => saved().people.ann.name === 'Ann Lee')
    assert.equal(settings(ui).name, 'Ann Lee')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('系统换成深色，页面跟着换：不去读浏览器还没通知的变化', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const paper = (r) => page.waitForFunction((r) => [...document.querySelectorAll('.page-canvas > canvas')].every((c) => c.getContext('2d').getImageData(5, 5, 1, 1).data[0] === r), r)
  try {
    await page.locator('.page-canvas > canvas').first().waitFor()
    await page.evaluate(() => {
      window.reads = 0
      const own = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'matches').get
      Object.defineProperty(MediaQueryList.prototype, 'matches', { get() { return this.media.includes('color-scheme') && window.reads++, own.call(this) } })
    })
    for (const [scheme, r] of [['dark', 38], ['light', 255], ['dark', 38]]) {
      await page.emulateMedia({ colorScheme: scheme })
      await paper(r)
    }
    assert.equal(await page.evaluate(() => window.reads), 0)
  } finally {
    await ui.close()
  }
})

test('配色：选了马上换，记住，默认的还原', { timeout: 90000 * slow }, async () => {
  let ui = await launch({ scheme: 'dark' })
  let { page } = ui
  const colors = () => page.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundColor, paper: [...document.querySelector('.page-canvas > canvas').getContext('2d').getImageData(5, 5, 1, 1).data].slice(0, 3) }))
  const paper = (r) => page.waitForFunction((r) => document.querySelector('.page-canvas > canvas')?.getContext('2d').getImageData(5, 5, 1, 1).data[0] === r, r)
  try {
    await paper(38)
    const plain = await colors()
    await press(ui, 'Cmd+,')
    await tab(page, '外观')
    assert.equal(await page.locator('.themes [aria-checked=true]').innerText(), 'Galley')
    for (const name of await page.locator('.themes button').allInnerTexts()) {
      await page.locator('.themes button', { hasText: name }).click()
      await page.locator('.themes [aria-checked=true]', { hasText: name }).waitFor()
      if (process.env.SHOTS) {
        await page.waitForTimeout(500)
        await ui.shot(`palette-${name}-dark`)
        await page.emulateMedia({ colorScheme: 'light' })
        await page.waitForTimeout(500)
        await ui.shot(`palette-${name}-light`)
        await page.emulateMedia({ colorScheme: 'dark' })
      }
    }
    await page.locator('.themes button', { hasText: 'Tokyo Night' }).click()
    await paper(0x22)
    assert.deepEqual(await colors(), { bg: 'rgb(26, 27, 38)', paper: [0x22, 0x25, 0x36] })
    assert.equal(settings(ui).palette, 'tokyo-night')

    await ui.close()
    ui = await reopen(ui)
    page = ui.page
    await page.emulateMedia({ colorScheme: 'dark' })
    await paper(0x22)
    await press(ui, 'Cmd+,')
    await tab(page, '外观')
    await page.locator('.themes button', { hasText: 'Galley' }).click()
    await paper(38)
    assert.deepEqual(await colors(), plain)
    assert.equal(settings(ui).palette, undefined)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('PDF 纸张：单独选颜色，深浅都有，和主题互不影响', { timeout: 120000 * slow }, async () => {
  let ui = await launch()
  let { page } = ui
  const pixel = (sel = '.page-canvas > canvas') =>
    page.evaluate((sel) => {
      const c = document.querySelector(sel)
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let ink = 255
      for (let i = 0; i < d.length; i += 4) ink = Math.min(ink, d[i])
      return { paper: `rgb(${d[0]}, ${d[1]}, ${d[2]})`, ink, under: getComputedStyle(c.closest('.page')).backgroundColor }
    }, sel)
  const paper = (rgb) =>
    page.waitForFunction((rgb) => {
      const c = document.querySelector('.page-canvas > canvas')
      return c && `rgb(${[...c.getContext('2d').getImageData(0, 0, 1, 1).data].slice(0, 3).join(', ')})` === rgb
    }, rgb)
  const choose = async (name) => {
    if (!(await page.locator('.sheet').count())) await press(ui, 'Cmd+,')
    await tab(page, '外观')
    const one = page.getByRole('radiogroup', { name: 'PDF 页面' }).getByRole('radio', { name })
    await one.click()
    await page.waitForFunction((e) => e.ariaChecked === 'true', await one.elementHandle())
  }
  const shut = async () => {
    await page.keyboard.press('Escape')
    await page.locator('.sheet').waitFor({ state: 'detached' })
  }
  const green = 'rgb(234, 246, 235)'
  try {
    await paper('rgb(255, 255, 255)')
    await ui.note('Airports are important', 'for cities.', '简洁')
    await ui.note('The main challenge', 'randomly assigned', '语气更强')
    await press(ui, 'Cmd+Return')
    await ready(page, 2)
    await choose('浅绿')
    await paper(green)
    const now = await pixel()
    assert.equal(now.under, green, '盖住旧字的底色与纸相同')
    assert.ok(now.ink < 10, `字仍是黑的 ${now.ink}`)
    if (process.env.SHOTS) {
      await page.waitForTimeout(400)
      await ui.shot('paper-settings')
      for (const name of ['米白', '浅黄', '浅绿', '浅蓝', '浅灰']) {
        await choose(name)
        await shut()
        await press(ui, 'Cmd+3')
        for (const colorScheme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme })
          await page.waitForTimeout(1200)
          await ui.shot(`paper-${name}-${colorScheme}`)
        }
        await page.emulateMedia({ colorScheme: 'light' })
      }
      await press(ui, 'Cmd+1')
      await choose('浅绿')
      await paper(green)
    }

    // 主题换了，纸不变；深色时用同一种颜色的深色纸
    await page.locator('.themes button', { hasText: 'Nord' }).click()
    await until(() => settings(ui).palette === 'nord')
    assert.equal((await pixel()).paper, green)
    await page.emulateMedia({ colorScheme: 'dark' })
    await paper('rgb(28, 42, 32)')
    assert.equal((await pixel()).under, 'rgb(28, 42, 32)')

    await ui.close()
    ui = await reopen(ui)
    page = ui.page
    await paper(green)
    assert.equal(settings(ui).paper, 'green')
    await choose('默认')
    await paper('rgb(255, 255, 255)')
    assert.equal(settings(ui).paper, undefined)
    assert.equal(settings(ui).palette, 'nord')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('存储：换到别的文件夹再换回来；日志能看、能筛、能清', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page, root, base } = ui
  const own = join(root, '.galley')
  try {
    await stub(ui)
    await press(ui, 'Cmd+,')
    await tab(page, '存储')
    const where = page.locator('.field', { hasText: '版本存放在' }).locator('select')
    await page.locator('.field', { hasText: 'paper' }).waitFor()
    if (process.env.SHOTS) await ui.shot('settings-storage')

    // 没选文件夹，不变
    await where.selectOption('choose')
    await until(async () => (await where.count()) && (await where.inputValue()) === 'project')
    assert.ok(existsSync(own))

    const folder = join(base, 'Galley versions')
    mkdirSync(folder)
    await tell(ui, { folder })
    await where.selectOption('choose')
    await until(async () => (await where.count()) && (await where.inputValue()) === 'custom')
    assert.equal(await where.locator('option:checked').innerText(), 'Galley versions')
    assert.equal(settings(ui).store, folder)
    assert.ok(!existsSync(own))
    assert.equal(readdirSync(folder).length, 1)
    await page.keyboard.press('Escape')
    await page.locator('.sheet').waitFor({ state: 'detached' })
    await ui.note('Airports are important', 'for cities.', '简洁')
    await press(ui, 'Cmd+Return')
    await ready(page, 2)
    assert.ok(!existsSync(own))

    await press(ui, 'Cmd+,')
    await where.selectOption('project')
    await until(async () => (await where.count()) && (await where.inputValue()) === 'project')
    assert.ok(existsSync(own))
    assert.deepEqual(readdirSync(folder), [])

    await tab(page, '日志')
    const log = page.locator('.log li')
    await log.first().waitFor()
    await page.locator('.log .what', { hasText: 'setStore' }).first().waitFor()
    await page.getByRole('radio', { name: 'Codex' }).click()
    await page.locator('.log .what', { hasText: '→ turn/start' }).first().click()
    assert.match(await page.locator('.log pre').innerText(), /简洁/)
    if (process.env.SHOTS) await ui.shot('settings-logs')
    await page.getByRole('radio', { name: 'TeX' }).click()
    await log.first().waitFor()
    await page.getByRole('radio', { name: '全部' }).click()
    await page.locator('.field', { hasText: '大小' }).getByRole('button', { name: '清除' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.log li').length < 3)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('停在写着字的按钮上，说的是它做什么，不重复它的名字', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ language: 'en' })
  const { page } = ui
  const hints = () => page.locator('button:visible').evaluateAll((all) => all.map((b) => [b.innerText.replace(/\s+/g, ' ').trim(), b.title]).filter(([text, title]) => text && title))
  try {
    await ui.note('Airports are important', 'for cities.', 'Shorter')
    for (const b of await page.locator('.files button').all()) await b.hover()
    const said = await hints()
    assert.deepEqual(said.filter(([text, title]) => title === text), [])
    const of = (text) => said.find((x) => x[0] === text)?.[1]
    assert.equal(of('Submit & Advance'), 'Codex makes the edits in a new version')
    assert.equal(of('Group'), 'Give several comments one instruction')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('提示词：自带的整份都看得到，能改、能恢复；下一次发给 Codex 的就是改过的', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const field = page.locator('.prompts textarea')
  const footer = page.locator('.prompts footer button')
  const show = async (name) => {
    await page.locator('.prompts').getByRole('radio', { name, exact: true }).click()
    await page.waitForFunction((name) => document.querySelector('.prompts textarea').getAttribute('aria-label') === name, name)
  }
  const lines = (f) => readFileSync(join(ui.base, 'data', f), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const close = async () => {
    await page.keyboard.press('Escape')
    await page.locator('.settings').waitFor({ state: 'detached' })
  }
  try {
    await press(ui, 'Cmd+,')
    await tab(page, '提示词')
    assert.deepEqual(await page.locator('.prompts').getByRole('radio').allInnerTexts(), ['修改', '再抽', '长论文', '合并', '翻译', 'Chat'])
    const whole = await field.inputValue()
    assert.match(whole, /^You revise manuscripts[^]*\nReplies\n[^]*do not write replies\.$/)
    assert.equal(await footer.count(), 0)

    // 连着改两份，都存得下
    await field.fill('只改语法')
    await show('再抽')
    assert.match(await field.inputValue(), /^Write \{count\} new/)
    await field.fill('Write  new ones')
    await field.evaluate((el) => el.setSelectionRange(6, 6))
    await footer.filter({ hasText: '{count}' }).click()
    assert.equal(await field.inputValue(), 'Write {count} new ones')
    await show('修改')
    assert.equal(await field.inputValue(), '只改语法')
    await close()
    await until(() => settings(ui).revisePrompt === '只改语法' && settings(ui).rerollPrompt === 'Write {count} new ones')

    await ui.note('Airports are important', 'for cities.', '简洁')
    await press(ui, 'Cmd+Return')
    await ready(page, 2)
    assert.match(lines('rules.jsonl').at(-1), /^只改语法\n\nAnswer with a single JSON object[^]*"original" is copied/)
    await page.evaluate(async () => {
      const [root] = (await window.api.getSettings()).recents
      const doc = await window.api.openDoc(root + '/main.pdf')
      const v = doc.versions.at(-1)
      await window.api.reroll(doc.id, v.id, v.changes[0].id, 2, '')
    })
    assert.match(lines('asked.jsonl').at(-1)[0].text, /\n\nWrite 2 new ones$/)

    await press(ui, 'Cmd+,')
    await tab(page, '提示词')
    await footer.filter({ hasText: '恢复默认' }).click()
    assert.equal(await field.inputValue(), whole)
    assert.equal(await footer.count(), 0)
    // 清空也是恢复
    await show('再抽')
    await field.fill('')
    await show('修改')
    await show('再抽')
    assert.match(await field.inputValue(), /^Write \{count\} new replacement/)
    await close()
    await until(() => !('revisePrompt' in settings(ui)) && !('rerollPrompt' in settings(ui)))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
