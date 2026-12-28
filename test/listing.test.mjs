// 表由文稿自己的命令印出，页面大半是一张三栏的表，下面紧跟着另一张：每张表换一张图，只少了注的在原处划掉。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, saved, slow } from './driver.mjs'

const view = (page, n) => page.locator('.toolbar [role=radio]').nth(n).click()
const tex = readFileSync('test/fixtures/listing/main.tex', 'utf8')
const call = (name) => tex.split('\n').find((l) => l.startsWith(`\\result[\\compact]{${name}}`))
/** 换成命令的定义，注不要了。 */
const opened = (name, title) => `\\par\\medskip\\noindent\\begin{minipage}{\\linewidth}\\centering
  \\captionof{table}{${title}}\\label{tab:${name}}
  {\\compact\\linespread{1}\\selectfont\\tab${name}\\par}%
\\end{minipage}\\par\\medskip`

const EDITS = {
  listings: [call('listings'), [opened('listings', 'What the directory contains')]],
  counties: [call('counties'), [opened('counties', 'Counties by opening year')]],
  trades: [call('trades'), [opened('trades', 'Summary of the bond trades')]]
}

/** 屏幕上各处修改：换上的图在哪里，图里印着什么；旧稿上框住的是哪些字。 */
const seen = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector('.pane[data-side="new"]')
    const box = (e) => { const { left, top, right, bottom } = e.getBoundingClientRect(); return [left, top, right, bottom] }
    return Object.fromEntries([...new Set([...pane.querySelectorAll('[data-change]')].map((e) => e.dataset.change))].map((id) => {
      const frames = [...pane.querySelectorAll(`.boxes path[data-change="${id}"]:not(.rest)`)]
      const inside = (r) => frames.some((f) => f.isPointInFill(new DOMPoint(r.left + r.width / 2, r.top + r.height / 2).matrixTransform(f.getScreenCTM().inverse())))
      const crops = [...pane.querySelectorAll(`.mark[data-change="${id}"] .crop`)]
      return [id, {
        crops: crops.map(box),
        shows: crops.map((e) => [...e.querySelectorAll('canvas')].map((x) => x.ariaLabel).join(' ')),
        // 图里有几条横线
        rules: crops.map((e) => [...e.querySelectorAll('canvas')].reduce((sum, x) => {
          const { data, width, height } = x.getContext('2d').getImageData(0, 0, x.width, x.height)
          let on = false
          for (let y = 0; y < height; y++) {
            let n = 0
            for (let i = y * width * 4; i < (y + 1) * width * 4; i += 4) if (data[i] < 160) n++
            if (n > 0.9 * width && !on) sum++
            on = n > 0.9 * width
          }
          return sum
        }, 0)),
        framed: frames.length,
        words: [...pane.querySelectorAll('.textLayer span')].filter((e) => !e.children.length && inside(e.getBoundingClientRect())).map((e) => e.textContent).join(' ')
      }]
    }))
  })

/** 按写好的几处修改提一次要求，等新版本排好。 */
const ask = async (ui, edits) => {
  writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: edits.map(([original, candidates]) => ({ annotations: [], file: 'main.tex', original, candidates })), replies: [] }))
  await ui.page.locator('.dock textarea').fill('改一改')
  await ui.page.locator('.dock .primary').click()
  let v
  for (let i = 0; i < 300 * slow; i++) {
    v = (() => { try { return saved(ui).versions[1] } catch {} })()
    if (v?.status === 'ready' && !v.building) break
    await new Promise((r) => setTimeout(r, 200))
  }
  return v
}

test('页面大半是三栏表时，各表换各自的一张图，不重叠，也不带进旁边的表；只少了注的划掉注', { timeout: 150000 * slow }, async () => {
  const ui = await launch({ fixture: 'listing' })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    const v = await ask(ui, Object.values(EDITS))
    assert.equal(v?.buildError, undefined)
    const id = Object.fromEntries(Object.entries(EDITS).map(([k, [original]]) => [k, v.changes.find((c) => c.original.trim() === original).id]))
    await view(page, 1)
    let now
    for (let i = 0; i < 80 * slow; i++) {
      now = await seen(page)
      if (now[id.listings]?.shows.some(Boolean) && now[id.counties]?.shows.some(Boolean) && now[id.trades]?.framed) break
      await new Promise((r) => setTimeout(r, 150))
    }
    await ui.shot('listing-after')

    const all = [...now[id.listings].crops, ...now[id.counties].crops]
    assert.equal(now[id.listings].crops.length, 1, '一张表一张图')
    assert.equal(now[id.counties].crops.length, 1, '一张表一张图')
    assert.ok(all[0][3] <= all[1][1] + 1, '两张图不重叠')
    // 图里印着的，从自己的标题到自己的最后一行，一行不多一行不少
    assert.match(now[id.listings].shows[0], /^Table 1 What the directory contains Characteristic .*Energy efficiency 159 3 ?\.?3$/)
    assert.match(now[id.counties].shows[0], /^Table 2 Counties by opening year County group .*No site and eligible bonds 2 ?,?039 Control$/)
    // 上一张表的底线不算进来
    assert.deepEqual([now[id.listings].rules, now[id.counties].rules], [[3], [3]])

    // 只少了注：不换图，划掉注那几行，列表里也按删除写
    assert.equal(now[id.trades].crops.length, 0)
    assert.match(now[id.trades].words, /Note: Yields are quoted at the time of the trade\. Par values are in thousands of dollars\./)
    assert.doesNotMatch(now[id.trades].words, /Coupon|next section/)
    const row = page.locator('.rows .row').nth(2)
    assert.match(await row.innerText(), /Yields are quoted at the time of the trade\./)
    assert.equal(await row.locator('q.strike').count(), 1)
    assert.doesNotMatch(await page.locator('.rows').innerText(), /\\[a-z]|linespread|minipage|compact/)
    // 点开：写着划掉的注，不画整张表
    await row.click()
    const panel = page.locator('.change-panel')
    await panel.waitFor()
    await page.waitForTimeout(400)
    await ui.shot('listing-panel')
    assert.equal(await panel.locator('canvas').count(), 0)
    assert.match(await panel.innerText(), /Yields are quoted at the time of the trade\. Par values are in thousands of dollars\./)
    assert.doesNotMatch(await panel.innerText(), /linespread|minipage|compact|Coupon/)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('同一张表改了设置又改了标题：换一张图，标题不再另画一遍；加标签不动版面，旁边的句子照常在原处改', { timeout: 150000 * slow }, async () => {
  const ui = await launch({ fixture: 'listing' })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    const v = await ask(ui, [
      ['\\result[\\compact]{counties}', ['\\result[\\footnotesize]{counties}']],
      ['Counties by the year of the first site', ['Counties by opening year']],
      ['\\section{Trades}', ['\\section{Trades}\n\\label{sec:trades}']],
      ['A few very large trades', ['Several very large trades']]
    ])
    assert.equal(v?.buildError, undefined)
    const [table, title, , words] = v.changes.map((c) => c.id)
    await view(page, 1)
    let now
    for (let i = 0; i < 80 * slow; i++) {
      now = await seen(page)
      if (now[table]?.shows.some(Boolean) && now[words]?.framed) break
      await new Promise((r) => setTimeout(r, 150))
    }
    await ui.shot('listing-both')
    assert.equal(now[table].crops.length, 1)
    assert.match(now[table].shows[0], /^Table 2 Counties by opening year County group /)
    const marks = (id) => page.locator(`.pane[data-side="new"] [data-change="${id}"].mark, .pane[data-side="new"] [data-mark="${id}"]`)
    assert.equal((await marks(title).allTextContents()).join('').trim(), '')
    assert.equal(await marks(title).locator('.crop, line, .cut').count(), 0)
    // 没有退回去看整份新的 PDF：旧句子还在，新的几个字写在旁边
    assert.match(await page.locator('.pane[data-side="new"] .textLayer').first().textContent(), /A few very large trades/)
    assert.match((await marks(words).allTextContents()).join(' '), /Several/)
    assert.doesNotMatch(await page.locator('.rows').innerText(), /\\[a-z]|Layout command|排版命令/)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
