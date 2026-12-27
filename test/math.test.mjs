import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, saved, slow } from './driver.mjs'

const view = (page, n) => page.locator('.toolbar [role=radio]').nth(n).click()

/** 一处修改的框，与换上去的文字、图；以页面的大小为 1。 */
const seen = (page, i, side) =>
  page.evaluate(([i, side]) => {
    const id = window.ids[i]
    const pane = document.querySelector(`.pane[data-side="${side}"]`)
    return [...pane.querySelectorAll('.page')].flatMap((host) => {
      const edge = host.getBoundingClientRect()
      const rect = (e) => {
        const b = e.getBoundingClientRect()
        return { x0: (b.left - edge.left) / edge.width, x1: (b.right - edge.left) / edge.width, y0: (b.top - edge.top) / edge.height, y1: (b.bottom - edge.top) / edge.height }
      }
      const frames = [...host.querySelectorAll(`.boxes path[data-change="${id}"]:not(.rest)`)]
      const boxes = frames.map(rect)
      // 换成新版整段的，读框里那几个字
      const printed = [...host.querySelectorAll('.print span')].filter((e) => {
        const b = e.getBoundingClientRect()
        return frames.some((f) => f.isPointInFill(new DOMPoint(b.left + b.width / 2, b.top + b.height / 2).matrixTransform(f.getScreenCTM().inverse())))
      })
      if (!boxes.length) return []
      const text = (e) => {
        const copy = e.cloneNode(true)
        for (const x of copy.querySelectorAll('.katex-mathml')) x.remove()
        return copy.textContent
      }
      return [{
        page: Number(host.dataset.page),
        boxes,
        text: [...host.querySelectorAll(`.mark[data-change="${id}"] .patch`)].map(text).join(' ') || printed.map((e) => e.textContent).join(''),
        size: parseFloat(getComputedStyle(host.querySelector(`.mark[data-change="${id}"] .patch`) ?? host).fontSize),
        look: host.querySelector(`.mark[data-change="${id}"] .patch`)?.className ?? '',
        raw: host.querySelectorAll('.patch .katex-error').length,
        drawn: [...host.querySelectorAll(`.mark[data-change="${id}"] .crop canvas`)].map(rect)
      }]
    })
  }, [i, side])

test('公式多、有图、有脚注的论文：每处都框得准，换上的字和图看得清', { timeout: 150000 * slow }, async () => {
  const ui = await launch({ fixture: 'math', language: 'en' })
  const { page } = ui
  const edits = [
    ['\\title{Sampling Without Replacement in Long Sequences:\\\\ A Short Account}', '\\title{Sampling Without Replacement in Long Sequences:\\\\ A Shorter Account}'],
    ['The estimator $\\risk{\\vect{x}}$ averages the loss that \\method\\ observes over every ordering of the sample.', 'The estimator $\\risk[g]{\\widehat{\\vect{x}}}$ averages the loss that \\method\\ records over every ordering of the sample.'],
    ['\\footnote{The bound is tight when all orderings are equally likely.}', '\\footnote{The bound is tight when all orderings are equally probable.}'],
    ['  \\item Orderings are drawn independently of the data.\n', '  \\item Orderings are drawn independently of the data.\n  \\item The sample is never empty.\n'],
    ['\\section{Results}', '\\section{A Closer Look at the Results}'],
    ['The equation holds for any sample size.', 'The equation holds for any sample size.\n\\[ \\sigma^2 = \\frac{1}{n} \\sum_{i=1}^{n} (x_i - \\bar{x})^2 \\]\nThis gives the spread.'],
    ['\\includegraphics[width=0.8\\linewidth]{wide.pdf}', '\\includegraphics[width=0.5\\linewidth]{wide.pdf}'],
    ['Orderings that visit the longest sequences first settle on a stable estimate well before the remaining sequences have been read, and the gap between the two schedules closes only after every sequence in the sample has been visited at least once.', 'Orderings that visit the longest sequences first settle on a steady estimate well before the remaining sequences have been read, and the gap between the two schedules closes only after every sequence in the sample has been visited at least once.'],
    ['Its variance falls as the sequence grows.', 'Its variance falls as the sequence grows, and it does so at the same rate under both schedules once the longest sequences have been visited and the remaining ones are read in any order at all.'],
    ['The gap $x - y$ closes slowly.', 'The gap $\\widehat{x}$ closes rather slowly.']
  ]
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: edits.map(([original, now]) => ({ annotations: [], file: 'main.tex', original, candidates: [now] })), replies: [] }))
    await page.locator('.dock textarea').fill('Tighten it')
    await page.locator('.dock .primary').click()
    await page.waitForFunction((n) => document.querySelectorAll('.rows .row').length === n, edits.length, { timeout: 60000 * slow })
    let v
    for (let i = 0; i < 300 * slow; i++) {
      v = saved(ui).versions[1]
      if (v?.status === 'ready' && !v.building) break
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.equal(v.buildError, undefined)
    // 按原文里的先后
    await page.evaluate((ids) => void (window.ids = ids), edits.map(([original]) => v.changes.find((c) => c.original.trim() === original.trim()).id))
    /** 等位置和样子都定下来。 */
    const settled = async (side, i, done) => {
      let now
      for (let k = 0; k < 60 * slow; k++) {
        now = await seen(page, i, side)
        if (now.length && done(now)) return now
        await new Promise((r) => setTimeout(r, 150))
      }
      return now
    }

    /** 后面没有改的一段现在在哪里。 */
    const after = () => page.evaluate(() => {
      const host = document.querySelector('.page')
      const edge = host.getBoundingClientRect()
      const at = [...host.querySelectorAll('.textLayer span')].find((s) => /The three conditions/.test(s.textContent)).getBoundingClientRect()
      return { top: (at.top - edge.top) / edge.width, bottom: (at.bottom - edge.top) / edge.width, wide: edge.width / edge.height }
    })
    await view(page, 0)
    const was = await after()
    // 跨页的一句被页顶的图隔开，两半都框出来
    const split = await settled('old', 7, (x) => x.length === 2)
    assert.deepEqual(split.map((x) => x.page), [1, 2])
    // 图只框页面上画着的那么大
    const [figure] = await settled('old', 6, (x) => x.length)
    const [f] = figure.boxes
    assert.ok(f.x0 > 0.15 && f.x1 < 0.85 && f.y1 - f.y0 < 0.25, JSON.stringify(f))
    // 只改了脚注，框在页脚
    const [note] = await settled('old', 2, (x) => x.length)
    assert.ok(note.boxes[0].y0 > 0.85 && note.boxes[0].y1 < 0.95, JSON.stringify(note.boxes))

    await view(page, 1)
    // 自定义的命令照新版印，不露出源码
    const [formula] = await settled('new', 1, (x) => x[0].text)
    assert.doesNotMatch(formula.text, /\\|risk|vect|method/)
    assert.match(formula.text, /Galley/)
    assert.equal(formula.raw, 0)
    // 通用的公式在原处排：帽子有它该有的高度；删掉的公式也划掉
    const signs = await page.evaluate((id) => {
      const own = document.querySelector(`.pane[data-side="new"] .mark[data-change="${id}"] .patch`)
      return { hat: own.querySelector('.add .katex svg')?.getBoundingClientRect().height ?? 0, struck: getComputedStyle(own.querySelector('.del .katex')).backgroundImage }
    }, await settled('new', 9, (x) => x[0].text).then(() => page.evaluate(() => window.ids[9])))
    assert.ok(signs.hat > 1, JSON.stringify(signs))
    assert.match(signs.struck, /gradient/)
    // 标题仍是粗体，写长了就用右边的空白；居中的仍居中
    const [heading] = await settled('new', 4, (x) => x[0].text)
    assert.match(heading.look, /\btb\b/)
    assert.doesNotMatch(heading.look, /clipped/)
    assert.match(heading.text, /A Closer Look at the Results/)
    const [title] = await settled('new', 0, (x) => x[0].text)
    assert.match(title.look, /\btm\b/)
    // 新加的公式照原来的大小放，下面的内容让出地方
    const [added] = await settled('new', 5, (x) => x[0].drawn.length && x[0].drawn[0].y1 - x[0].drawn[0].y0 > 0.07)
    assert.ok(added.drawn[0].y1 - added.drawn[0].y0 > 0.07, JSON.stringify(added.drawn))
    // 写长了的一句照原来的大小排，后面那段往下移，选得到的字也跟着
    await ui.shot('math-after')
    const [grown] = await settled('new', 8, (x) => x[0].text && x[0].boxes.at(-1).y1 - x[0].boxes[0].y0 > 0.035)
    assert.match(grown.text, /in any order at all/)
    const now = await after()
    assert.ok(now.top - was.top > 0.02, JSON.stringify([was, now]))
    assert.ok(now.top * now.wide > grown.boxes.at(-1).y1 - 0.02, JSON.stringify([now, grown.boxes]))
    // 新添的几行点得开，方案开在它们下面；在里面选几个字批注，算在这一句上
    const grownId = await page.evaluate(() => window.ids[8])
    const patch = page.locator(`.pane[data-side="new"] .boxes path[data-change="${grownId}"]:not(.rest)`).last()
    await patch.scrollIntoViewIfNeeded()
    const rows = await patch.boundingBox()
    assert.ok(rows.height > 30, JSON.stringify(rows))
    await page.mouse.click(rows.x + 40, rows.y + rows.height - 8)
    await page.locator('.change-panel .options').waitFor()
    await page.waitForTimeout(400)
    const [text, panel] = [await patch.boundingBox(), await page.locator('.change-panel').boundingBox()]
    assert.ok(panel.y > text.y + text.height - 4 || panel.y + panel.height < text.y + 4, JSON.stringify([text, panel]))
    await page.keyboard.press('Escape')
    await page.mouse.move(text.x + 30, text.y + text.height - 8)
    await page.mouse.down()
    await page.mouse.move(text.x + 150, text.y + text.height - 8, { steps: 6 })
    await page.mouse.up()
    const draft = page.locator('.composer textarea')
    await draft.waitFor()
    await draft.fill('Shorter')
    await draft.press('Enter')
    let mine
    for (let i = 0; i < 40 && !(mine = saved(ui).versions[1].annotations.at(-1))?.comment; i++) await page.waitForTimeout(100)
    const line = saved(ui).versions[1].changes.find((c) => c.id === grownId)
    assert.ok(line.candidates[0].replace(/\s+/g, '').includes(mine.quote.replace(/\s+/g, '')), mine.quote)
    const [at] = mine.parentRects
    assert.ok(mine.parentRects.length === 1 && at.w < 0.35 && at.y > 0.31 && at.y < 0.335, JSON.stringify(mine.parentRects))
    await page.locator('.tabs [role=tab], .tabs [role=radio], .inspector [role=radio]').first().click()
    // 列表整个换成图，多出来的一项也看得到
    const [list] = await settled('new', 3, (x) => x[0].drawn.length)
    assert.ok(list.drawn.length)
    // 项目符号一起换掉，不留下原来的那个；列表里的说法也认得自定义的命令
    assert.ok(list.boxes[0].x0 < 0.165, JSON.stringify(list.boxes))
    assert.match(await page.locator('.rows').innerText(), /that Galley records/)

    // 面板里也不露出源码
    for (const i of [1, 2, 4]) {
      await page.locator('.rows .row').nth(v.changes.findIndex((c) => c.original.trim() === edits[i][0].trim())).click()
      await page.locator('.change-panel .options').waitFor()
      assert.doesNotMatch(await page.locator('.change-panel .options').innerText(), /\\[a-z]{3,}/)
      assert.equal(await page.locator('.change-panel .katex-error').count(), 0)
      await page.keyboard.press('Escape')
    }
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
