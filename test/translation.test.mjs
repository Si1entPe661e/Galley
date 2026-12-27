import assert from 'node:assert/strict'
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { choose, kept, launch, ready, reopen, saved, slow } from './driver.mjs'

const HAN = /[\u4e00-\u9fff]/
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const button = (page) => page.locator('.toolbar .translate')
/** 从按钮的菜单里选一项，也可以是译成哪种语言。 */
async function pick({ page }, label) {
  const all = await choose(page, () => button(page).click(), label)
  const pair = (i) => [i.label, i.on]
  return Object.assign(all.map(pair), { tongues: all.flatMap((i) => i.items ?? []).map(pair) })
}
const [NONE, BELOW, ONLY, BESIDE] = ['原文', '译文在每段下方', '只看译文', '原文与译文左右对照']
/** 菜单栏里的一项；没有时为 false。 */
const command = ({ app }, label) =>
  app.evaluate(({ Menu }, label) => {
    const all = (m) => m.items.flatMap((i) => [i, ...(i.submenu ? all(i.submenu) : [])])
    const item = all(Menu.getApplicationMenu()).find((i) => i.label === label)
    item?.click()
    return !!item
  }, label)
const asked = (ui) => {
  const file = join(ui.base, 'data/asked.jsonl')
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)[0].text) : []
}
/** 眼前的都译好了。 */
const settled = (page, side = '') => page.waitForFunction((side) => {
  const all = [...document.querySelectorAll(`.pane${side && `[data-side="${side}"]`} .told:not(.bench)`)]
  return all.length > 3 && !all.some((e) => e.matches('.waiting'))
}, side)
/** 一行原文，和写着它译文的那一块，在页面上的上下边。 */
const places = (page, text, side = '') => page.evaluate(([text, side]) => {
  const pane = document.querySelector(`.pane${side && `[data-side="${side}"]`}`)
  const span = [...pane.querySelectorAll('.textLayer span')].find((s) => s.textContent.includes(text) && s.offsetHeight)
  const r = span?.getBoundingClientRect()
  const told = [...pane.querySelectorAll('.told:not(.bench)')].map((e) => e.getBoundingClientRect())
  /** 那里有没有墨：画布与文字层对得上。 */
  const canvas = span?.closest('.page').querySelector('.page-canvas > canvas')
  const c = canvas?.getBoundingClientRect()
  const ink = r && (() => {
    const k = canvas.width / c.width
    const { data } = canvas.getContext('2d').getImageData((r.left - c.left) * k, (r.top - c.top) * k, r.width * k, r.height * k)
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] < 120 && data[i + 3]) n++
    return n / (data.length / 4)
  })()
  return { line: r && { top: r.top, bottom: r.bottom, left: r.left, at: r.top - span.closest('.page').getBoundingClientRect().top }, told: told.map(({ top, bottom }) => ({ top, bottom })), ink }
}, [text, side])
/** 视图里一条批注的颜色块，和它标的那一行离多远。 */
const drift = (page, text) => page.evaluate((text) => {
  const span = [...document.querySelectorAll('.pane .textLayer span')].find((s) => s.textContent.includes(text) && s.offsetHeight).getBoundingClientRect()
  const all = [...document.querySelectorAll('.notes rect')].map((e) => e.getBoundingClientRect())
  return Math.min(...all.map((r) => Math.abs((r.top + r.bottom - span.top - span.bottom) / 2)))
}, text)

/** 眼前的译文译成了哪种语言；替身把语言名写在前面。 */
const into = (page, name) => page.waitForFunction((name) => {
  const all = [...document.querySelectorAll('.told:not(.bench)')]
  return all.length > 3 && all.every((e) => !e.matches('.waiting')) && all.some((e) => e.textContent.startsWith(`${name}: `))
}, name)
const settings = (ui) => JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8'))

test('图标一直都在：没有选母语、论文就是用母语写的也一样；不点就什么也不译', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await page.locator('.textLayer span').first().waitFor()
    await wait(600)
    const menu = async () => [...(await pick(ui, null))]
    // 没有选母语时，译成界面语言
    assert.deepEqual(await menu(), [[NONE, true], [BELOW, false], [ONLY, false], [BESIDE, false], ['译成 简体中文', false]])
    await ui.select('Airports are important', 'for cities.')
    assert.equal(await page.locator('.composer .translate').count(), 1)
    await page.keyboard.press('Escape')
    await page.locator('.tools button').first().click()
    await ui.select('The main challenge', 'randomly assigned', '', false)
    await page.locator('.lookup').waitFor()
    assert.equal(await page.locator('.told, .tolds').count(), 0)
    assert.equal(await page.locator('.textLayer span[data-y]').count(), 0)
    // 论文就是用母语写的
    const speak = async (l) => {
      await command(ui, '设置…')
      await page.locator('.settings .field', { hasText: '母语' }).locator('select').selectOption(l)
      await page.keyboard.press('Escape')
      await page.locator('.settings').waitFor({ state: 'detached' })
    }
    await speak('en')
    assert.deepEqual((await menu()).at(-1), ['译成 简体中文', false])
    await speak('ja')
    assert.deepEqual((await menu()).at(-1), ['译成 日本語', false])
    assert.equal(settings(ui).native, 'ja')
    assert.deepEqual(asked(ui), [])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('反向翻译：中文论文译成英文，也能换成别的语言；打开外文论文时不跟着译', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ fixture: 'zh', native: 'zh', prepare: (root) => cpSync('test/fixtures/paper/main.pdf', join(root, 'other.pdf')) })
  const { page } = ui
  const open = async (name) => {
    await page.locator(`.files button[aria-label="${name}"]`).click()
    await page.waitForFunction((name) => document.title === name && document.querySelectorAll('.panes').length === 1 && document.querySelector('.panes .textLayer span'), name)
  }
  try {
    if (await page.title() !== 'lunwen.pdf') await open('lunwen.pdf')
    const before = await pick(ui, null)
    assert.deepEqual(before.at(-1), ['译成 English', false])
    // 原文的语言不在里面
    const { tongues } = before
    assert.deepEqual(tongues[0], ['English', true])
    assert.ok(!tongues.some(([l]) => HAN.test(l) && l.includes('中文')))
    await pick(ui, BELOW)
    await into(page, 'English')
    assert.ok(asked(ui).every((t) => t.startsWith('Translate into English.')))
    await pick(ui, '日本語')
    await into(page, 'Japanese')
    assert.deepEqual(settings(ui).targets, { zh: 'ja' })

    // 换到英文的论文：没有叫它译，就看原文
    await open('other.pdf')
    await wait(600)
    const n = asked(ui).length
    assert.equal(await button(page).getAttribute('aria-pressed'), 'false')
    assert.equal(await page.locator('.told:not(.bench)').count(), 0)
    assert.ok(!asked(ui).some((t) => t.includes('Simplified Chinese')))
    await open('lunwen.pdf')
    await into(page, 'Japanese')
    assert.equal(asked(ui).length, n)

    // 原文开着时换语言，直接看到译文
    await pick(ui, NONE)
    await page.waitForFunction(() => !document.querySelector('.told:not(.bench)'))
    await pick(ui, 'English')
    await into(page, 'English')
    // 选中的几个字也反过来译
    await pick(ui, NONE)
    await page.waitForFunction(() => !document.querySelector('.told:not(.bench)'))
    await ui.select('噪声暴露')
    await page.locator('.composer .translate').click()
    assert.match(await page.locator('.composer .meaning').innerText(), /^English: /)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('母语、界面和论文都是英文：先问译成哪种，以后照着', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ language: 'en', native: 'en' })
  const { page } = ui
  try {
    await page.locator('.textLayer span').first().waitFor()
    // 没有选时什么也不变
    const menu = await pick(ui, null)
    assert.deepEqual([menu[0], menu.length, menu.some(([l]) => l === 'English')], [['简体中文', false], 20, false])
    assert.equal(await page.locator('.told:not(.bench)').count(), 0)
    await pick(ui, 'Deutsch')
    await into(page, 'German')
    assert.deepEqual(settings(ui).targets, { en: 'de' })
    assert.deepEqual((await pick(ui, null)).at(-1), ['Translate Into Deutsch', false])
    await command(ui, 'Translate')
    await page.waitForFunction(() => !document.querySelector('.told:not(.bench)'))
    await command(ui, 'Translate')
    await into(page, 'German')
    // 改了母语，重新来：以前选的不算，译文先收起
    await command(ui, 'Settings…')
    await page.locator('.settings .field', { hasText: 'Native language' }).locator('select').selectOption('fr')
    await page.waitForFunction(() => !document.querySelector('.told:not(.bench)'))
    assert.equal(settings(ui).targets, undefined)
    await page.keyboard.press('Escape')
    await command(ui, 'Translate')
    await into(page, 'French')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('译文在每段下方：页面从段落之间分开，批注与原文对得上，读到的地方不动；译过的不再译', { timeout: 90000 * slow }, async () => {
  let ui = await launch({ native: 'zh' })
  let { page } = ui
  try {
    await button(page).waitFor()
    const before = await places(page, 'The main challenge')
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    assert.deepEqual([...(await pick(ui, BELOW))], [[NONE, true], [BELOW, false], [ONLY, false], [BESIDE, false], ['译成 简体中文', false]])
    await settled(page)
    await wait(300)
    const now = await places(page, 'The main challenge')
    assert.ok(now.line.at > before.line.at + 40, `下面的往下移 ${before.line.at} ${now.line.at}`)
    assert.ok(now.ink > 0.03 && Math.abs(now.ink - before.ink) < 0.04, `文字层与画面对齐 ${now.ink} ${before.ink}`)
    // 译文不压着原文
    assert.ok(now.told.every((t) => t.bottom < now.line.top + 3 || t.top > now.line.bottom - 3))
    assert.ok(HAN.test(await page.locator('.told').nth(3).innerText()))
    assert.ok(await drift(page, 'The main challenge') < 5)
    // 公式从页面上取
    const formula = await page.locator('.told canvas').first().evaluate((c) => [c.width, c.height])
    assert.ok(formula[0] > 5 && formula[1] > 5)
    // 分开以后标的，存下的还是原来页面上的位置
    await ui.note('Our estimate', 'average exposure', '更准')
    assert.ok(await drift(page, 'Our estimate') < 5)
    // 在译文上选，标的是它译的那一句
    const first = page.locator('.told.under').nth(4)
    await first.scrollIntoViewIfNeeded()
    const box = await first.locator('[data-s="0"]').first().boundingBox()
    await page.mouse.move(box.x + 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 })
    await page.mouse.up()
    await page.locator('.composer').waitFor()
    await page.keyboard.type('删掉')
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })
    await kept(ui, 3, 'main', () => saved(ui).versions[0].annotations.length)
    const [, second, third] = saved(ui).versions[0].annotations
    assert.match(second.quote, /^Our estimate implies/)
    assert.equal(third.quote, 'Airports are important for cities.')
    // 滚到后面再换回原文，视线处还是那一行
    await page.locator('.pane').evaluate((e) => (e.scrollTop = 1500))
    await wait(700)
    await settled(page)
    const eye = () => page.evaluate(() => {
      const pane = document.querySelector('.pane')
      const y = pane.getBoundingClientRect().top + pane.clientHeight * 0.42
      const near = (e) => Math.abs((e.getBoundingClientRect().top + e.getBoundingClientRect().bottom) / 2 - y)
      return [...pane.querySelectorAll('.textLayer span')].filter((s) => s.textContent.length > 20).sort((a, b) => near(a) - near(b)).slice(0, 3).map((s) => s.textContent)
    })
    const was = await eye()
    await command(ui, '翻译')
    await page.waitForFunction(() => !document.querySelector('.told:not(.bench)'))
    await wait(300)
    assert.ok((await eye()).some((t) => was.includes(t)), '停在原处')
    assert.ok(await drift(page, 'Our estimate') < 5)
    const n = asked(ui).length
    assert.ok(n > 0)
    await ui.close()
    ui = await reopen(ui)
    page = ui.page
    // 上次用的那种
    await button(page).waitFor()
    await command(ui, '翻译')
    await settled(page)
    assert.equal(await page.locator('.told.under').count() > 3, true)
    assert.equal(asked(ui).length, n)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('改过的版本：只看译文时译的是新的文字，点开能选方案；左右对照时一侧原文一侧译文', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ native: 'zh' })
  const { page } = ui
  try {
    await ui.note('The main challenge', 'randomly assigned', '更直接', 2)
    await ui.note('Households who dislike noise', 'land is cheap.', '删除')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    const views = page.locator('.toolbar [role=radio]')
    await views.nth(1).click()
    await pick(ui, ONLY)
    await settled(page)
    await page.waitForFunction(() => document.querySelector('.told [data-change]'))
    assert.ok(asked(ui).some((t) => /^\d+: In short, the main challenge/m.test(t)), '译的是改过的句子')
    // 换成译文的原文选不到
    assert.equal(await page.locator('.textLayer span', { hasText: 'move away' }).first().evaluate((e) => getComputedStyle(e).display), 'none')
    // 框围着译文
    const [box, text] = await Promise.all([page.locator('.boxes path[data-change]').first().boundingBox(), page.locator('.told [data-change]').first().boundingBox()])
    assert.ok(Math.abs(box.y + box.height / 2 - text.y - text.height / 2) < 8 && box.x <= text.x + 1)
    // 整句删掉的，标在它前面那句的末尾
    const gone = saved(ui).versions[1].changes.find((c) => !c.candidates[0]).id
    const slit = await page.locator(`.boxes path[data-change="${gone}"]`).first().boundingBox()
    assert.ok(slit.width < 14 && Math.abs(slit.x - box.x - box.width) < 14 && Math.abs(slit.y - box.y) < 8, JSON.stringify([slit, box]))
    await page.locator('.told [data-change]').first().click()
    await page.locator('.change-panel').waitFor()
    await page.keyboard.press('2')
    await page.waitForFunction(() => document.querySelector('.option.chosen b')?.textContent.startsWith('2'))
    await page.waitForFunction(() => document.querySelector('.told [data-change]') && !document.querySelector('.told.waiting'))
    await page.keyboard.press('Escape')

    await pick(ui, BESIDE)
    await settled(page, 'new')
    assert.deepEqual(await page.locator('.pane').evaluateAll((ps) => ps.map((p) => [p.dataset.side, p.querySelectorAll('.told:not(.bench)').length > 0, p.dataset.sha])).then(([a, b]) => [a[0], a[1], b[0], b[1], a[2] === b[2]]), ['old', false, 'new', true, true])
    // 左边是同一版的原文，标着同样的修改
    assert.equal(await page.locator('.pane[data-side="old"] .mark').count(), 2)
    // 一起滚
    await page.locator('.pane[data-side="old"]').hover()
    await page.mouse.wheel(0, 500)
    await wait(400)
    const tops = await page.locator('.pane').evaluateAll((ps) => ps.map((p) => p.scrollTop))
    assert.ok(tops[0] > 200 && Math.abs(tops[0] - tops[1]) < 40, tops.join())

    // 看两版对照时没有第三栏，译文放到每段下面
    await views.nth(2).click()
    await settled(page, 'old')
    await settled(page, 'new')
    assert.equal(await page.locator('.pane').count(), 2)
    assert.equal(await page.locator('.told.instead').count(), 0)
    // 再选左右对照，回到一个版本
    await pick(ui, BESIDE)
    await page.locator('.told.instead').first().waitFor()
    assert.equal(await views.nth(1).getAttribute('aria-checked'), 'true')
    // 预览用新排的那一份
    await page.getByRole('button', { name: '预览' }).click()
    await page.waitForFunction(() => new Set([...document.querySelectorAll('.pane')].map((p) => p.dataset.sha)).size === 1 && document.querySelector('.told.instead'))
    await pick(ui, NONE)
    await page.waitForFunction(() => document.querySelectorAll('.pane').length === 1 && !document.querySelector('.told:not(.bench)'))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('自己写的翻译提示词：写完才照着重新译，改回来不用再译；写到一半退出也留着', { timeout: 90000 * slow }, async () => {
  let ui = await launch({ native: 'zh' })
  let { page } = ui
  const field = () => page.locator('.prompts textarea')
  const open = async () => {
    await page.locator('.account').click()
    await page.getByRole('tab', { name: '提示词', exact: true }).click()
    await page.locator('.prompts').getByRole('radio', { name: '翻译', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.prompts textarea').getAttribute('aria-label') === '翻译')
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await page.locator('.settings').waitFor({ state: 'detached' })
  }
  /** 眼前的译文都带着、或都不带这份提示词。 */
  const under = (wish) => page.waitForFunction((wish) => {
    const all = [...document.querySelectorAll('.told:not(.bench)')].filter((e) => e.textContent.trim())
    return all.length > 3 && all.every((e) => !e.matches('.waiting') && (wish ? e.textContent.startsWith(`【${wish}】`) : !e.textContent.includes('【')))
  }, wish)
  try {
    await button(page).waitFor()
    await pick(ui, BELOW)
    await settled(page)
    await under('')
    const before = asked(ui).length
    await open()
    assert.match(await field().inputValue(), /^You translate academic papers from \{source language\} into \{target language\}\./)
    await field().fill('{source language}→{target language}，用住房')
    await wait(400)
    assert.deepEqual([settings(ui).translatePrompt, asked(ui).length], [undefined, before], '还在写，不去译')
    await close()
    await under('English→Simplified Chinese，用住房')
    assert.equal(settings(ui).translatePrompt, '{source language}→{target language}，用住房')
    await wait(400)
    const after = asked(ui).length
    assert.ok(after > before)
    await open()
    await page.getByRole('button', { name: '恢复默认' }).click()
    assert.match(await field().inputValue(), /^You translate/)
    await close()
    await under('')
    assert.equal(settings(ui).translatePrompt, undefined)
    assert.equal(asked(ui).length, after, '原来的译文还在')
    await open()
    await field().fill('写到一半')
    await ui.close()
    ui = await reopen(ui)
    page = ui.page
    assert.equal(settings(ui).translatePrompt, '写到一半')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('选中翻译：批注框里、只是选着时都能看译文', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ native: 'zh' })
  const { page } = ui
  try {
    await button(page).waitFor()
    await ui.select('The main challenge', 'randomly assigned')
    await page.locator('.composer .translate').click()
    assert.ok(HAN.test(await page.locator('.composer .meaning').innerText()))
    assert.match(asked(ui).at(-1), /<around>[\s\S]*Households who dislike noise[\s\S]*<selected>\nThe main challenge is that noise is not randomly assigned\n/)
    // 光标还在，接着写
    await page.keyboard.type('更有力')
    assert.equal(await page.locator('.composer textarea').inputValue(), '更有力')
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })

    await page.locator('.tools button').first().click()
    await ui.select('Our estimate', 'average exposure', '', false)
    const n = asked(ui).length
    await page.locator('.lookup').waitFor()
    assert.equal(asked(ui).length, n)
    await page.locator('.lookup').click()
    assert.ok(HAN.test(await page.locator('.looked').innerText()))
    // 一个词的译文就在那个词旁边
    const [sel, box] = await page.evaluate(() => [getSelection().getRangeAt(0), document.querySelector('.looked')].map((e) => e.getBoundingClientRect()).map((r) => ({ left: r.left, right: r.right })))
    assert.ok(box.right > sel.left && box.left < sel.right)
    await page.keyboard.press('Escape')
    await page.locator('.looked').waitFor({ state: 'detached' })
    // 页面变了样子，按钮不留在老地方
    for (const change of ['放大', '边栏']) {
      await ui.select('Our estimate', 'average exposure', '', false)
      await page.locator('.lookup').waitFor()
      assert.equal(await command(ui, change), true, change)
      await page.locator('.lookup').waitFor({ state: 'detached' })
    }
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('在译文上按过以后换回原文，照样能选中文字', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ native: 'zh' })
  const { page } = ui
  try {
    await button(page).waitFor()
    await pick(ui, ONLY)
    await settled(page)
    await page.locator('.told.instead').nth(3).click()
    assert.equal(await page.locator('.pane').getAttribute('data-from'), 'told')
    await page.keyboard.press('Escape')
    await pick(ui, NONE)
    await page.waitForFunction(() => !document.querySelector('.told:not(.bench)'))
    await page.locator('.tools button').first().click()
    await ui.select('The main challenge', 'randomly assigned', '', false)
    assert.match(await page.evaluate(() => getSelection().toString()), /^The main challenge/)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('只有 PDF 的论文：以前那版改过的句子在译文里不算这一版的修改', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ native: 'zh', prepare: (root) => ['main.tex', 'refs.bib', 'sections', 'figures'].forEach((f) => rmSync(join(root, f), { recursive: true })) })
  const { page } = ui
  try {
    await button(page).waitFor()
    await ui.note('The main challenge', 'randomly assigned', 'Be more direct')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await page.locator('.toolbar [role=radio]').nth(1).click()
    await ui.note('The rest of the paper', 'as follows', 'Shorter')
    await page.locator('.dock .primary').click()
    await ready(page, 3)
    const { versions } = saved(ui)
    await page.locator('.toolbar [role=radio]').nth(1).click()
    await pick(ui, ONLY)
    await settled(page)
    await page.waitForFunction(() => document.querySelector('.told [data-change]'))
    const marked = await page.locator('.told [data-change]').evaluateAll((all) => [...new Set(all.map((e) => e.dataset.change))])
    assert.deepEqual(marked, versions[2].changes.map((c) => c.id))
    // 换上的是以前改过的文字
    assert.ok(asked(ui).some((t) => t.includes(versions[1].changes[0].candidates[0].slice(0, 40))))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('译不出来：空位收起，说明原因，可以再试', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ native: 'zh', env: { FAKE_FAIL: '1' } })
  const { page } = ui
  try {
    await button(page).waitFor()
    const { line } = await places(page, 'The main challenge')
    await pick(ui, BELOW)
    await page.locator('.toast', { hasText: '额度已用完' }).waitFor()
    await page.waitForFunction(() => !document.querySelector('.told:not(.bench)'))
    assert.ok(Math.abs((await places(page, 'The main challenge')).line.top - line.top) < 1)
    const n = asked(ui).length
    await wait(500)
    assert.equal(asked(ui).length, n)
    await page.locator('.toast button').click()
    await page.waitForFunction(() => document.querySelector('.told:not(.bench)'))
    await page.locator('.toast').waitFor()
    assert.ok(asked(ui).length > n)
  } finally {
    await ui.close()
  }
})

test('译文开着时贴便签、框选：存下的是原来页面上的位置，换回原文还在那一行旁边', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ native: 'zh' })
  const { page } = ui
  const at = async (text) => {
    const span = page.locator('.textLayer span', { hasText: text }).first()
    await span.evaluate((e) => void e.scrollIntoView({ block: 'center' }))
    await wait(250)
    return span.evaluate((e) => {
      const [r, p] = [e.getBoundingClientRect(), e.closest('.page').getBoundingClientRect()]
      return { y: r.top + r.height / 2, top: r.top, bottom: r.bottom, left: p.left, width: p.width }
    })
  }
  const write = async (text) => {
    await page.locator('.composer').waitFor()
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })
  }
  try {
    await button(page).waitFor()
    await pick(ui, BELOW)
    await settled(page)
    await wait(300)
    await page.locator('.tools [aria-label="便签"]').click()
    const a = await at('Our estimate implies')
    await page.mouse.click(a.left + a.width * 0.93, a.y)
    await write('补一句')
    await page.locator('.tools [aria-label="框选"]').click()
    const b = await at('The rest of the paper')
    await page.mouse.move(b.left + b.width * 0.12, b.top - 2)
    await page.mouse.down()
    await page.mouse.move(b.left + b.width * 0.6, b.bottom + 2, { steps: 5 })
    await page.mouse.up()
    await write('删掉')
    await kept(ui, 2, 'main', () => saved(ui).versions[0].annotations.length)
    const [sticky, area] = saved(ui).versions[0].annotations
    assert.equal(sticky.kind, 'note')
    assert.match(sticky.quote, /Our estimate implies/)
    assert.match(area.quote, /The rest of the paper/)
    assert.ok(!HAN.test(sticky.quote + area.quote))
    const near = async () => {
      const { y } = await at('Our estimate implies')
      const r = await page.locator('.sticky').first().boundingBox()
      return Math.abs(r.y + 10 - y)
    }
    const now = await near()
    await pick(ui, NONE)
    await page.waitForFunction(() => !document.querySelector('.told:not(.bench)'))
    await wait(300)
    assert.ok(now < 14 && await near() < 14, `${now} ${await near()}`)
    const line = await at('The rest of the paper')
    const boxes = await page.locator('.notes rect').evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => [r.top, r.bottom]))
    assert.ok(boxes.some(([t, u]) => Math.abs(t - line.top + 2) < 4 && Math.abs(u - line.bottom - 2) < 4), JSON.stringify([boxes, line]))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

/** 文件夹里的每个文件；.galley 是版本记录，另外看。 */
const files = (root) => {
  const all = (dir) => readdirSync(dir).flatMap((f) => (f === '.galley' || f.startsWith('._') ? [] : statSync(join(dir, f)).isDirectory() ? all(join(dir, f)) : [join(dir, f)]))
  return Object.fromEntries(all(root).sort().map((f) => [relative(root, f), readFileSync(f).toString('base64')]))
}
const pdfText = async (file) => {
  const doc = await getDocument({ data: new Uint8Array(readFileSync(file)), verbosity: 0 }).promise
  const pages = []
  for (let n = 1; n <= doc.numPages; n++) pages.push((await (await doc.getPage(n)).getTextContent()).items.map((i) => i.str).join(' '))
  return pages
}

test('译文只给人看：开不开翻译，发给 Codex 的修改请求、版本记录、源文件和导出的 PDF 都一样', { timeout: 180000 * slow }, async () => {
  /** 批注、提交、换方案、更新源文件、导出；translate 时全程开着翻译，三种轮着用。 */
  const work = async (translate) => {
    const ui = await launch(translate ? { native: 'zh' } : {})
    const { page, root, base } = ui
    const form = async (label) => {
      if (!translate) return
      await pick(ui, label)
      await page.waitForFunction(() => document.querySelector('.told:not(.bench)') && !document.querySelector('.told.waiting'))
      await wait(300)
    }
    const until = async (ok, what) => {
      for (let i = 0; i < 200 * slow && !ok(); i++) await wait(100)
      assert.ok(ok(), what)
    }
    try {
      const original = files(root)
      await page.locator('.textLayer span').first().waitFor()
      if (translate) await button(page).waitFor()
      await form(BELOW)
      await ui.note('The main challenge', 'randomly assigned', 'Be more direct', 2)
      await ui.note('The rest of the paper', 'as follows', 'Shorter')
      assert.deepEqual(files(root), original, '只是看和批注，论文的文件一个字节也不变')
      // 第一版在后台编译好以后，批注才带着源文件里的位置
      await until(() => saved(ui).versions[0].synctex, '第一版编译好')
      await page.locator('.dock .primary').click()
      await ready(page, 2)
      await page.locator('.toolbar [role=radio]').nth(1).click()
      await form(ONLY)
      await command(ui, '下一处修改')
      await page.locator('.change-panel').waitFor()
      await page.keyboard.press('2')
      await page.waitForFunction(() => document.querySelector('.option.chosen b')?.textContent.startsWith('2'))
      await page.keyboard.press('Escape')
      await form(BESIDE)
      assert.deepEqual(files(root), original, '更新源文件以前，论文的文件还是原来的')
      await page.waitForFunction(() => !document.querySelector('.toolbar .spinner'))
      await ui.app.evaluate(({ dialog, shell }, to) => {
        dialog.showMessageBox = async () => ({ response: 0 })
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: to })
        shell.showItemInFolder = () => {}
      }, join(base, 'out.pdf'))
      await command(ui, '导出 PDF…')
      await until(() => existsSync(join(base, 'out.pdf')) && statSync(join(base, 'out.pdf')).size > 1000, '导出')
      await command(ui, '更新源文件…')
      await until(() => files(root)['sections/intro.tex'] !== original['sections/intro.tex'], '更新源文件')
      await wait(500)
      assert.deepEqual(ui.errors, [])
      const doc = saved(ui)
      return {
        shown: translate ? asked(ui).filter((t) => /^Translate /.test(t)).length : 0,
        prompts: asked(ui).filter((t) => !/^Translate /.test(t)).map((t) => t.replaceAll(root, '~')),
        notes: doc.versions.map((v) => v.annotations.map((a) => [a.kind, a.quote, a.comment, a.rects.map((r) => [r.page, ...[r.x, r.y, r.w, r.h].map((n) => n.toFixed(3))])])),
        changes: doc.versions.map((v) => v.changes.map((c) => [c.file, c.original, c.candidates, c.chosen])),
        record: JSON.stringify(doc),
        files: files(root),
        pdf: await pdfText(join(base, 'out.pdf'))
      }
    } finally {
      await ui.close()
    }
  }
  const [plain, helped] = await Promise.all([work(false), work(true)])
  assert.ok(helped.shown > 0, '确实译过')
  for (const what of ['prompts', 'notes', 'changes', 'pdf']) assert.deepEqual(helped[what], plain[what], what)
  // main.pdf 是写回以后重新排的，里面带着时间，看文字
  const tex = (all) => Object.fromEntries(Object.entries(all).filter(([f]) => !f.endsWith('.pdf')).map(([f, data]) => [f, Buffer.from(data, 'base64').toString()]))
  assert.deepEqual(tex(helped.files), tex(plain.files))
  assert.ok(helped.changes.flat().length > 1 && helped.prompts.length > 0)
  assert.ok(!HAN.test(helped.record.replace(/"(name|label|title)":"[^"]*"/g, '')), '版本记录里没有译文')
  assert.ok(!HAN.test(Object.values(tex(helped.files)).join('') + helped.pdf.join('')), '源文件和 PDF 里没有译文')
})
