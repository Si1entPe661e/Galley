import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, reopen, slow } from './driver.mjs'

const open = (page) => page.locator('.chat.open').waitFor()
const box = (page) => page.locator('.chat').evaluate((e) => Math.round(e.getBoundingClientRect().bottom))
const say = async (page, text) => {
  const n = await page.locator('.said').count()
  await page.locator('.chat textarea').fill(text)
  await page.keyboard.press('Enter')
  await page.waitForFunction((n) => document.querySelectorAll('.said').length > n, n)
}
const idle = (page) => page.waitForFunction(() => document.querySelector('.chat .send').getAttribute('aria-label') === '发送' && !document.querySelector('.typing'))
/** 替换原生菜单：直接点第 n 项。 */
const pick = (ui, n) =>
  ui.app.evaluate(({ Menu }, n) => {
    Menu.prototype.popup = function ({ callback }) {
      globalThis.menu = this.items.map((i) => i.label)
      this.items[n].click()
      callback?.()
    }
  }, n)

test('Chat：下拉、流式回复、收起、历史与新对话', { timeout: 60000 * slow }, async () => {
  let ui = await launch({ env: { FAKE_TICK: '30' } })
  let { page } = ui
  try {
    assert.ok((await box(page)) < 0, '收起时在窗口上方')
    await page.locator('.chat-button').click()
    await open(page)
    await page.waitForTimeout(600)
    assert.ok((await box(page)) > 100)
    assert.ok(await page.locator('.chat textarea').evaluate((e) => e === document.activeElement))

    await say(page, '帮我看看这篇')
    await idle(page)
    assert.equal(await page.locator('.said').innerText(), '帮我看看这篇')
    assert.equal(await page.locator('.markdown td').count(), 4)
    assert.ok((await page.locator('.markdown .katex').count()) >= 2)
    assert.equal(await page.locator('.markdown img').count(), 0)
    assert.equal(await page.evaluate(() => window.hacked), undefined)

    // 链接：其他文件在访达中定位，不直接打开
    await ui.app.evaluate(({ shell }) => (shell.showItemInFolder = (p) => (globalThis.shown = p)))
    await page.locator('.markdown a').click()
    await page.waitForTimeout(100)
    assert.equal(await ui.app.evaluate(() => globalThis.shown), join(ui.root, 'sections/intro.tex'))

    // 点外面、收起按钮、Esc 都能收起
    await page.mouse.click(1000, 700)
    await page.waitForTimeout(600)
    assert.ok((await box(page)) < 0)
    for (const close of [() => page.locator('.chat [aria-label="收起"]').click(), () => page.keyboard.press('Escape')]) {
      await page.locator('.chat-button').click()
      await open(page)
      await close()
      await page.locator('.chat:not(.open)').waitFor({ state: 'attached' })
    }

    // ⌘J 对应的菜单命令：拉下，再收起
    const menu = () =>
      ui.app.evaluate(({ Menu }) => {
        const find = (items) => items.flatMap((i) => (i.label === 'Chat' ? [i] : i.submenu ? find(i.submenu.items) : []))
        const [item] = find(Menu.getApplicationMenu().items)
        item.click()
        return item.accelerator
      })
    assert.equal(await menu(), 'Cmd+J')
    await open(page)
    await menu()
    await page.locator('.chat:not(.open)').waitFor({ state: 'attached' })

    // 收起期间继续进行，完成后按钮有标记
    await page.locator('.chat-button').click()
    await say(page, '再看一遍，等我收起')
    await page.locator('.chat [aria-label="收起"]').click()
    await page.locator('.chat:not(.open)').waitFor({ state: 'attached' })
    assert.equal(await page.locator('.chat-button .mark').count(), 0)
    writeFileSync(join(ui.base, 'data/go'), '')
    await page.locator('.chat-button .mark').waitFor()
    await page.locator('.chat-button').click()
    assert.equal(await page.locator('.chat-button .mark').count(), 0)
    assert.equal(await page.locator('.said').count(), 2)

    // 新对话，再从历史回到上一段
    await page.locator('.chat [aria-label="新对话"]').click()
    await page.waitForFunction(() => !document.querySelector('.said'))
    await pick(ui, 0)
    await page.locator('.chat [aria-label="历史对话"]').click()
    await page.waitForFunction(() => document.querySelectorAll('.said').length === 2)
    assert.deepEqual(await ui.app.evaluate(() => globalThis.menu), ['帮我看看这篇'])
    assert.equal(await page.locator('.said').first().innerText(), '帮我看看这篇')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
  // 重启后仍是同一段对话
  ui = await reopen(ui)
  page = ui.page
  try {
    await page.locator('.chat-button').click()
    await page.waitForFunction(() => document.querySelectorAll('.said').length === 2)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('Chat：信任询问、审批、改文件后收为新版本，左侧双击回到项目根目录', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ prepare: (root) => writeFileSync(join(root, 'AGENTS.md'), '用中文回答\n') })
  const { page } = ui
  const settings = () => JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8'))
  try {
    await page.locator('.chat-button').click()
    await open(page)
    await say(page, '运行命令')
    await page.locator('.request').waitFor()
    assert.match(await page.locator('.request h3').innerText(), /信任“paper”/)
    await page.locator('.request .primary').click()
    await page.waitForFunction(() => document.querySelector('.request pre')?.textContent === 'pdflatex main.tex')
    assert.equal(settings().trust[ui.root], 'trusted')

    // 等待确认时收起，按钮有提示
    await page.locator('.chat [aria-label="收起"]').click()
    await page.locator('.chat-button .mark.ask').waitFor()
    await page.locator('.chat-button').click()
    await page.locator('.request .primary').click()
    await idle(page)
    assert.match(await page.locator('.markdown').last().innerText(), /已编译/)

    await say(page, '再运行命令')
    await page.locator('.request .pill').first().click()
    await idle(page)
    assert.match(await page.locator('.markdown').last().innerText(), /没有编译/)

    await say(page, '改文件')
    await idle(page)
    assert.equal(await page.locator('.edits summary span').innerText(), 'intro.tex')
    await page.waitForFunction(() => document.querySelectorAll('.tree li').length === 2)
    assert.match(readFileSync(join(ui.root, 'sections/intro.tex'), 'utf8'), /Airports shape cities/)

    // 停止
    await say(page, '慢慢说说看')
    await page.locator('.chat [aria-label="停止"]').click()
    await idle(page)
    assert.deepEqual(ui.errors, [])

    // 左侧
    const at = (n) => page.waitForFunction((n) => document.querySelector('.folder span').textContent === n, n)
    const home = page.locator('.up').first()
    assert.ok(await home.isDisabled())
    await page.locator('.files button[aria-label="sections"]').click()
    await at('sections')
    await home.click()
    await page.waitForTimeout(150)
    await at('sections')
    await home.dblclick()
    await at('paper')
    await page.locator('.up').nth(1).click()
    await page.waitForFunction(() => document.querySelector('.files button[aria-label="paper"]'))
    await home.dblclick()
    await at('paper')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('Galley 提示词：在设置中填写，随对话发给 Codex，中途修改与清空都生效', { timeout: 60000 * slow }, async () => {
  let ui = await launch()
  let { page } = ui
  const read = (f) => JSON.parse(readFileSync(join(ui.base, 'data', f), 'utf8'))
  const told = () => read('threads.json').at(-1)[1].told
  const prompt = async (text) => {
    await page.locator('.account').click()
    if (text !== undefined) await page.locator('.prompt textarea').fill(text)
    const value = await page.locator('.prompt textarea').inputValue()
    await page.keyboard.press('Escape')
    await page.locator('.sheet').waitFor({ state: 'detached' })
    return value
  }
  const ask = async (text) => {
    await page.locator('.chat-button').click()
    await open(page)
    await say(page, text)
    await idle(page)
    await page.locator('.chat [aria-label="收起"]').click()
  }
  try {
    assert.equal(await prompt(), '', '默认留空')
    await ask('第一句')
    assert.deepEqual(told(), [null], '留空时不附加任何内容')
    await prompt('只改 sections 里的文件')
    await ask('第二句')
    assert.equal(told().length, 2)
    assert.match(told()[1], /replaces any earlier[^]*<galley_instructions>\n只改 sections 里的文件\n<\/galley_instructions>/)
    await ask('第三句')
    assert.equal(told().length, 2, '没有改动时不重复发送')

    await page.locator('.chat-button').click()
    await page.locator('.chat [aria-label="新对话"]').click()
    await page.waitForFunction(() => !document.querySelector('.said'))
    await page.locator('.chat [aria-label="收起"]').click()
    await ask('新的一段')
    assert.deepEqual(told(), ['<galley_instructions>\n只改 sections 里的文件\n</galley_instructions>'])
    assert.equal(await page.locator('.talk').innerText().then((t) => t.includes('galley_instructions')), false)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
  ui = await reopen(ui)
  page = ui.page
  try {
    assert.equal(await prompt(), '只改 sections 里的文件')
    await ask('重启之后')
    assert.equal(told().length, 1)
    await prompt('')
    await ask('清空之后')
    assert.match(told()[1], /withdrawn/)
    const { prompted, chats } = read('settings.json')
    assert.equal(prompted[chats[ui.root]], undefined)
    assert.equal(Object.keys(prompted).length, 1, '第一段对话里的提示词仍有效，记录保留')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
