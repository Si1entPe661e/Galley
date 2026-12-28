// 从一页选到下一页：中间隔着图、脚注、页码和页眉，修改后里还盖着改过的字。选中的是照顺序读下来的那些字，两页都标上。
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, saved, slow } from './driver.mjs'

const view = (page, n) => page.locator('.toolbar [role=radio]').nth(n).click()

/** 从 from 的开头拖到 to 的结尾；看得见的是哪一层的字，就拖哪一层的。 */
async function drag(page, from, to, side) {
  const at = (text, end) =>
    page.evaluate(([side, text, end]) => {
      for (const root of document.querySelectorAll(`.pane[data-side="${side}"] .page :is(.patch, .textLayer)`)) {
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        while (walk.nextNode()) {
          const node = walk.currentNode
          const i = node.data.indexOf(text)
          if (i < 0) continue
          const range = document.createRange()
          range.setStart(node, end ? i + text.length - 1 : i)
          range.setEnd(node, end ? i + text.length : i + 1)
          if (!end) node.parentElement.scrollIntoView({ block: 'start' }), node.parentElement.closest('.pane').scrollBy(0, -180)
          const b = range.getBoundingClientRect()
          const [x, y] = [end ? b.right - 1 : b.left + 1, b.top + b.height / 2]
          if (root.contains(document.elementFromPoint(x, y))) return { x, y }
        }
      }
      return null
    }, [side, text, end])
  const [a, b] = [await at(from, false), await at(to, true)]
  assert.ok(a && b, `${from} … ${to}`)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 })
  await page.mouse.move(b.x, b.y, { steps: 4 })
  await page.mouse.up()
}

const EDITS = [
  ['The prices are in dollars of the opening year.', 'All prices are in dollars of the opening year.'],
  ['Our main result is that prices fall by four percent within a year.', 'Prices fall by four percent within a year.'],
  ['The fall is larger for homes with a garden.', 'The fall is larger for homes with a garden, as we show below.']
]
const HEAD = 'The match uses the size of the home and the year in which it was built. Homes that were sold only once are left out.'
const LAST = 'It does not depend on the season in which the home was sold.'
const TAIL = 'We drop sales between relatives because their prices say little about the market. The rest of the sample is kept as it is.'

test('从一页选到下一页：引文是照顺序读的那些字，两页都标上，图注、脚注、页码和页眉不带进来', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ fixture: 'reading' })
  const { page } = ui
  /** 拖着选，写一条批注，看存下来的引文、标在哪里，以及算在哪几处修改上。 */
  const note = async (from, to, side = 'new') => {
    const { annotations: { length: n }, changes } = saved(ui).versions.at(-1)
    await drag(page, from, to, side)
    await page.locator('.composer').waitFor()
    await page.keyboard.type('note')
    await page.keyboard.press('Enter')
    for (let i = 0; i < 50 * slow && saved(ui).versions.at(-1).annotations.length === n; i++) await new Promise((r) => setTimeout(r, 100))
    const a = saved(ui).versions.at(-1).annotations[n]
    // 标在哪里：图和脚注都在第一页的下半页，页眉在第二页的最上面
    const rects = [...a.rects, ...(a.parentRects ?? [])]
    assert.deepEqual([...new Set(rects.map((r) => r.page))], [1, 2], from)
    assert.ok(rects.every((r) => (r.page === 1 ? r.y + r.h < 0.6 : r.y > 0.12)), JSON.stringify(rects))
    return [a.quote, (a.changeIds ?? []).map((id) => changes.findIndex((c) => c.id === id))]
  }
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: EDITS.map(([original, now]) => ({ annotations: [], file: 'main.tex', original, candidates: [now] })), replies: [] }))
    await page.locator('.dock textarea').fill('改一改')
    await page.locator('.dock .primary').click()
    for (let i = 0; i < 300 * slow; i++) {
      const v = (() => { try { return saved(ui).versions[1] } catch {} })()
      if (v?.status === 'ready' && !v.building) break
      await new Promise((r) => setTimeout(r, 200))
    }
    await view(page, 1)
    await page.locator('.pane[data-side="new"] .patch', { hasText: 'All prices' }).first().waitFor()

    // 两头都没有改过，中间隔着改过的一句
    assert.deepEqual(await note('The match uses', 'kept as it is.'), [`${HEAD} ${EDITS[0][1]} ${TAIL}`, [0]])
    // 从改过的一句里面选起，到另一处改过的里面为止
    assert.deepEqual(await note('dollars', 'four'), [`dollars of the opening year. ${TAIL} Prices fall by four`, [0, 1]])
    // 改长了的一句盖住了原来的句号
    assert.deepEqual(await note('dollars', 'years next.'), [`dollars of the opening year. ${TAIL} ${EDITS[1][1]} ${EDITS[2][1]} ${LAST} We turn to the rents (r) of the first five years next.`, [0, 1, 2]])
    // 拷贝的也是这些；标出来的也只有这些
    await page.locator('.tools button').first().click()
    const copy = () =>
      page.evaluate(() => {
        const [clipboardData, over] = [new DataTransfer(), document.querySelector('.textLayer span')]
        over.dispatchEvent(new ClipboardEvent('copy', { clipboardData, cancelable: true, bubbles: true }))
        return { copied: clipboardData.getData('text/plain').replace(/\s+/g, ' '), lit: [...(CSS.highlights.get('pieces') ?? [])].map(String).join(' ') }
      })
    await drag(page, 'The match uses', 'little about', 'new')
    const now = await copy()
    assert.equal(now.copied, `${HEAD} ${EDITS[0][1]} We drop sales between relatives because their prices say little about`)
    assert.doesNotMatch(now.lit, /county|Opening|Figure|Author/)
    await ui.shot('reading-after')
    // 大括号的字形没有对应的文字，连字拆成字母
    await drag(page, 'larger', 'years next.', 'new')
    assert.equal((await copy()).copied, `${EDITS[2][1].slice(12)} ${LAST} We turn to the rents (r) of the first five years next.`)

    // 修改前：都是原来的字
    await page.locator('.tools button').nth(1).click()
    await view(page, 0)
    await page.locator('.pane[data-side="old"] .textLayer span', { hasText: 'Our main' }).waitFor()
    assert.deepEqual(await note('The match uses', 'kept as it is.', 'old'), [`${HEAD} ${EDITS[0][0]} ${TAIL}`, [0]])
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('审稿用的行号不进引文；从正文选到转过来的表格里，表格里的字也算', { timeout: 60000 * slow }, async () => {
  const ui = await launch({ fixture: 'numbered' })
  const { page } = ui
  const note = async (from, to) => {
    const n = saved(ui).versions[0].annotations.length
    await drag(page, from, to, await page.locator('.pane').getAttribute('data-side'))
    await page.locator('.composer').waitFor()
    await page.keyboard.type('note')
    await page.keyboard.press('Enter')
    for (let i = 0; i < 50 * slow && saved(ui).versions[0].annotations.length === n; i++) await new Promise((r) => setTimeout(r, 100))
    return saved(ui).versions[0].annotations[n]
  }
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    const text = await note('The match uses', 'little about')
    assert.equal(text.quote, 'The match uses the size of the home and the year in which it was built. Homes that were sold only once are left out. The prices are in dollars of the opening year. We drop sales between relatives because their prices say little about')
    assert.ok(text.rects.every((r) => r.x > 0.14), JSON.stringify(text.rects))
    const table = await note('The next page', 'Years')
    assert.match(table.quote, /^The next page lists the homes by the year in which they were built\. Table 1: Homes near the runway\. Group Before After Homes Year/)
    assert.deepEqual([...new Set(table.rects.map((r) => r.page))], [1, 2])
    await ui.shot('reading-numbered')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
