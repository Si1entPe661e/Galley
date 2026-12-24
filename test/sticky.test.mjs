import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, slow } from './driver.mjs'

const doc = (ui) => JSON.parse(readFileSync(join(ui.root, '.galley', readdirSync(join(ui.root, '.galley')).find((f) => /^main-.*\.json$/.test(f))), 'utf8'))
const notes = (ui) => doc(ui).versions.find((v) => v.id === doc(ui).current).annotations
const ready = (page, n) => page.waitForFunction((n) => document.querySelectorAll('.tree circle.ready').length === n, n, { timeout: 25000 * slow })
const until = async (get, what) => {
  for (let i = 0; i < 80 * slow; i++, await new Promise((r) => setTimeout(r, 100))) if (await get()) return
  assert.fail(what)
}
/** 一行文字在屏幕上的位置。 */
const lineAt = async (page, text, side) => {
  const pane = side ? `.pane[data-side="${side}"]` : '.pane'
  const span = page.locator(`${pane} .textLayer span`, { hasText: text }).first()
  await span.waitFor({ state: 'attached' })
  await span.evaluate((e) => void e.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(150)
  return span.evaluate((e) => {
    const [r, p] = [e.getBoundingClientRect(), e.closest('.page').getBoundingClientRect()]
    return { y: r.top + r.height / 2, left: p.left, width: p.width }
  })
}
/** 便签中心到那一行的距离；便签展开时按上缘算。 */
const gap = async (page, text, side) => {
  const { y } = await lineAt(page, text, side)
  const b = await page.locator(`.pane[data-side="${side}"] .sticky`).first().boundingBox()
  return b.y + 10 - y
}
/** 在一行旁边贴一张；x 是占页宽的几成。 */
async function put(page, text, x, comment, side) {
  const at = await lineAt(page, text, side)
  await page.mouse.click(at.left + at.width * x, at.y)
  await page.locator('.composer').waitFor()
  if (!comment) return
  await page.keyboard.type(comment)
  await page.keyboard.press('Enter')
  await page.locator('.composer').waitFor({ state: 'detached' })
}

test('便签：贴在旁边，够空就写出文字；点开能改，能拖动、撤销和删除', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await page.setViewportSize({ width: 1400, height: 900 })
    await page.locator('.tools [aria-label="便签"]').click()
    await put(page, 'The main challenge', 0.93, '更有力')
    await put(page, 'move away, and', 0.4, '这里说得太绕')
    await until(() => notes(ui).length === 2, '存下两张')
    assert.deepEqual(notes(ui).map((a) => [a.kind, a.spot.beside, a.quote.split('\n').length > 5]), [['note', true, true], ['note', true, true]])
    // 页边写得下，正文上缩成图标，指上去展开
    const cards = page.locator('.sticky')
    assert.equal(await cards.count(), 2)
    await page.mouse.move(700, 20)
    await page.waitForFunction(() => document.querySelectorAll('.sticky.small').length === 1)
    assert.match(await page.locator('.sticky:not(.small)').innerText(), /更有力/)
    if (process.env.SHOTS) for (const colorScheme of ['dark', 'light']) { await page.emulateMedia({ colorScheme }); await page.waitForTimeout(700); await ui.shot(`sticky-${colorScheme}`) }
    await page.locator('.sticky.small').hover()
    await page.locator('.sticky.small > span').waitFor()
    // 列表里引用的是旁边那一行
    assert.match(await page.locator('.rows q').first().innerText(), /^The main challenge/)

    // 正在改的时候再点它自己：刚写的字还在
    const first = page.locator('.sticky').first()
    await first.click()
    await page.locator('.composer textarea').fill('更有力一些')
    await first.click()
    await until(() => notes(ui)[0].comment === '更有力一些', '先存下')
    await page.waitForFunction(() => document.querySelector('.composer textarea')?.value === '更有力一些')
    await page.keyboard.press('Escape')
    await page.locator('.composer').waitFor({ state: 'detached' })
    assert.equal(notes(ui)[0].comment, '更有力一些')

    // 点开改字；写的时候点别处只是写完，不会多贴一张
    await page.locator('.sticky:not(.small)').click()
    await page.locator('.composer textarea').fill('改得更有力')
    const blank = await lineAt(page, 'Our estimate implies')
    await page.mouse.click(blank.left + blank.width * 0.06, blank.y + 60)
    await page.locator('.composer').waitFor({ state: 'detached' })
    await page.waitForTimeout(300)
    assert.equal(await page.locator('.composer').count(), 0)
    await until(() => notes(ui).map((a) => a.comment).join() === '改得更有力,这里说得太绕', '改过的字')

    // 拖到另一行旁边：记的位置跟着换
    const card = page.locator('.sticky', { hasText: '改得更有力' })
    const to = await lineAt(page, 'Our estimate implies')
    const b = await card.boundingBox()
    await page.mouse.move(b.x + 8, b.y + 10)
    await page.mouse.down()
    await page.mouse.move(b.x + 8, (b.y + to.y) / 2, { steps: 3 })
    await page.mouse.move(b.x + 8, to.y, { steps: 3 })
    await page.mouse.up()
    await until(() => /^Our estimate/.test(notes(ui)[0].quote.slice(notes(ui)[0].spot.at).split('\n')[0]), '换到那一行')
    assert.equal(await page.locator('.composer').count(), 0, '拖动不算点开')
    await page.locator('.tools [aria-label="撤销"]').click()
    await until(() => /^The main challenge/.test(notes(ui)[0].quote.slice(notes(ui)[0].spot.at)), '撤销拖动')

    // 贴上不写，点别处就没有了；选中后删除键删掉
    await put(page, 'the housing prices', 0.93)
    await page.keyboard.press('Escape')
    assert.equal(await cards.count(), 2)
    await page.locator('.sticky', { hasText: '改得更有力' }).click()
    await page.locator('.composer.whole').waitFor()
    await page.keyboard.press('Backspace')
    await until(() => notes(ui).length === 1, '删除')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('便签提交后由 Codex 判断：加一句或改旁边那句；重新排版后，便签还在那几行旁边', { timeout: 120000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await page.setViewportSize({ width: 1400, height: 900 })
    await page.locator('.tools [aria-label="便签"]').click()
    await put(page, 'The main challenge', 0.93, '更有力')
    await put(page, 'The main challenge', 0.06, '加一句 We use sales from 2012 to 2019. The data cover every home within ten miles of the airport, and we drop homes sold more than once in the same year.')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    const asked = readFileSync(join(ui.base, 'data/asked.jsonl'), 'utf8')
    assert.match(asked, /mark: yellow sticky note/)
    assert.match(asked, /⟦note⟧\\nThe main challenge/)
    const { changes } = doc(ui).versions[1]
    assert.equal(changes.length, 2)
    assert.ok(changes.some((c) => c.candidates[0].startsWith(c.original) && c.candidates[0].includes('2012 to 2019')))
    // 修改前还看得到提交的便签，不能再拖
    assert.equal(await page.locator('.sticky.soft').count(), 2)

    // 在修改前贴一张，预览是重新排过的，仍在同一行旁边
    await put(page, 'The rest of the paper', 0.93, '看这里')
    await until(() => notes(ui).length === 1, '存下')
    const [a] = notes(ui)
    assert.ok(a.parentRects.length === 2 && a.rects.length === 2)
    assert.ok(a.rects[1].y > a.parentRects[1].y + 0.01, '前面加了两行，新版里的位置靠下')
    await page.locator('.toolbar [aria-label="预览"]').click()
    await page.locator('.pane[data-side="new"] .sticky').waitFor()
    assert.ok(Math.abs(await gap(page, 'The rest of the paper', 'new')) < 8)
    if (process.env.SHOTS) { await page.waitForTimeout(600); await ui.shot('sticky-preview') }

    // 不要加的那一句：重新排好后，便签跟着那一行往上
    const down = await page.locator('.sticky').first().evaluate((e) => e.offsetTop)
    const at = doc(ui).versions[1].changes.findIndex((c) => c.candidates[0].includes('2012 to 2019'))
    await page.evaluate(([d, v, c]) => window.api.choose(d, v, c, -1), [doc(ui).id, doc(ui).current, doc(ui).versions[1].changes[at].id])
    await page.waitForFunction((y) => document.querySelector('.pane[data-side="new"] .sticky')?.offsetTop < y - 15, down, { timeout: 25000 * slow })
    assert.ok(Math.abs(await gap(page, 'The rest of the paper', 'new')) < 8)

    // 分组时点便签就选中
    await page.getByRole('button', { name: '分组', exact: true }).click()
    await page.locator('.pane[data-side="new"] .sticky').click()
    await page.waitForFunction(() => document.querySelector('.rows .row[aria-pressed="true"]'))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
