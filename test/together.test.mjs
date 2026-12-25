// 两台 Mac 都开着同一篇论文：一边正开着、正写着的，另一边改了或删掉了。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answer, comments, front, kept, launch, ready, reopen, saved, second, slow } from './driver.mjs'

/** 点页面上标过的这句话，打开那一条。 */
async function openNote({ page }, words) {
  await page.locator('.pane .notes rect').first().waitFor({ state: 'attached' })
  const q = await page.locator('.pane .textLayer span', { hasText: words }).first().evaluate((e, words) => {
    e.scrollIntoView({ block: 'center' })
    const r = document.createRange()
    r.setStart(e.firstChild, e.firstChild.data.indexOf(words))
    r.setEnd(e.firstChild, e.firstChild.data.indexOf(words) + words.length)
    const { x, y, width, height } = r.getBoundingClientRect()
    return { x: x + width / 2, y: y + height / 2 }
  }, words)
  await page.mouse.click(q.x, q.y)
  await page.locator('.composer textarea').waitFor()
}
/** 在另一台上直接改记录里的一条或一组。 */
const there = (ben, name, ...args) => ben.page.evaluate(([name, args]) => window.api[name](...args), [name, args])
const text = ({ page }, sel) => page.locator(sel).inputValue()
const becomes = ({ page }, sel, want) => page.waitForFunction(([sel, want]) => document.querySelector(sel)?.value === want, [sel, want])

test('只是开着一条或一组，那边改了它：跟着换成新的，退出时也不写回旧的；写了一半的另存一条', { timeout: 90000 * slow }, async () => {
  let ann = await launch()
  let ben
  const groups = () => saved(ann).versions[0].groups.map((g) => [g.name, g.comment, g.notes.length])
  try {
    await ann.note('The main challenge', 'randomly assigned', '更有力')
    await kept(ann, [['更有力']])
    const { id, versions: [v] } = saved(ann)
    const [a] = v.annotations
    await ann.page.evaluate((args) => window.api.saveGroup(...args), [id, v.id, { id: null, name: '语气', comment: '平实', notes: [a.id] }])
    await kept(ann, [['语气', '平实', 1]], 'main', groups)
    const [g] = saved(ann).versions[0].groups
    ben = await second(ann)

    await openNote(ann, 'The main challenge')
    assert.equal(await text(ann, '.composer textarea'), '更有力')
    await there(ben, 'updateAnnotation', id, v.id, a.id, { comment: '更有力。因果说反了' })
    await kept(ann, [['更有力。因果说反了']])
    await front(ann)
    await becomes(ann, '.composer textarea', '更有力。因果说反了')
    await ann.close()
    assert.deepEqual(comments(ann), [['更有力。因果说反了']])

    ann = await reopen(ann)
    await ann.page.locator('.groups .cohort').first().click()
    await becomes(ann, '.dock textarea', '平实')
    await there(ben, 'saveGroup', id, v.id, { id: g.id, name: '语气', comment: '平实，统一时态', notes: [a.id] })
    await kept(ann, [['语气', '平实，统一时态', 1]], 'main', groups)
    await front(ann)
    await becomes(ann, '.dock textarea', '平实，统一时态')
    await ann.close()
    assert.deepEqual(groups(), [['语气', '平实，统一时态', 1]])

    // 两边都写了
    ann = await reopen(ann)
    await openNote(ann, 'The main challenge')
    await ann.page.keyboard.press('End')
    await ann.page.keyboard.type('；补一句')
    await there(ben, 'updateAnnotation', id, v.id, a.id, { comment: '换个说法' })
    await kept(ann, [['换个说法']])
    await front(ann)
    await ann.page.locator('.inspector .rows .row', { hasText: '换个说法' }).waitFor()
    assert.equal(await text(ann, '.composer textarea'), '更有力。因果说反了；补一句')
    await ann.close()
    assert.deepEqual([comments(ann), groups()], [[['换个说法', '更有力。因果说反了；补一句']], [['语气', '平实，统一时态', 2]]])
  } finally {
    await ann.close().catch(() => {})
    await ben?.close()
  }
})

test('正在写的那一条、那一版，在那边删掉了：写的还在，那一版也回来', { timeout: 90000 * slow }, async () => {
  const ann = await launch()
  let ben
  try {
    await ann.note('The main challenge', 'randomly assigned', '更有力')
    await ann.page.locator('.dock .primary').click()
    await ready(ann.page, 2)
    await ann.page.locator('.pane .textLayer span').first().waitFor()
    ben = await second(ann)
    await ready(ben.page, 2)
    const { id, versions } = saved(ann)

    await ann.select('Airports are important', 'for cities.')
    await ann.page.keyboard.type('写到一半')
    await answer(ben.app, 0)
    await there(ben, 'deleteVersion', id, versions[1].id)
    await kept(ann, [['更有力']])
    await front(ann)
    await kept(ann, [['更有力'], ['写到一半']])
    await ann.page.waitForFunction(() => document.querySelectorAll('.tree li').length === 2)

    await openNote(ann, 'Airports are important')
    await ann.page.keyboard.press('End')
    await ann.page.keyboard.type('，再补一句')
    await front(ben)
    await ben.page.waitForFunction(() => document.querySelectorAll('.tree li').length === 2)
    await there(ben, 'removeAnnotation', id, versions[1].id, saved(ann).versions[1].annotations[0].id)
    await kept(ann, [['更有力'], []])
    await front(ann)
    await ann.page.locator('.inspector .rows .row').waitFor({ state: 'detached' })
    await ann.page.locator('.composer textarea').press('Enter')
    await kept(ann, [['更有力'], ['写到一半，再补一句']])
  } finally {
    await ann.close()
    await ben?.close()
  }
})
