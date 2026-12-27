// 原处排不准的地方换成新 PDF 上的整段：框、字、批注都要跟到新的位置。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { kept, launch, saved, slow } from './driver.mjs'

const view = (page, n) => page.locator('.toolbar [role=radio]').nth(n).click()

const EDITS = {
  macro: ['The estimator $\\risk{\\vect{x}}$ averages the loss that \\method\\ observes over every ordering of the sample.', ['The estimator $\\risk[g]{\\vect{x}}$, which \\method\\ reports by default, averages the loss over every ordering of the sample.', 'The estimator $\\risk[h]{\\vect{x}}$ averages what \\method\\ observes.']],
  beside: ['The remainder is negligible.', ['The remaining term is negligible.']],
  colour: ['The equation holds for any sample size.', ['The equation \\textcolor{red}{holds for any} sample size.']],
  plain: ['Orderings that visit the longest sequences first settle on a stable estimate', ['Orderings that visit the longest sequences first settle on a steady estimate']]
}

/** 一处修改在“修改后”里：框住了哪些字，原处排的，换上的。 */
const seen = (page, id) =>
  page.evaluate((id) => {
    const pane = document.querySelector('.pane[data-side="new"]')
    const frames = [...pane.querySelectorAll(`.boxes path[data-change="${id}"]:not(.rest)`)]
    const inside = (r) => frames.some((f) => f.isPointInFill(new DOMPoint(r.left + r.width / 2, r.top + r.height / 2).matrixTransform(f.getScreenCTM().inverse())))
    const mark = pane.querySelector(`.mark[data-change="${id}"]`)
    return {
      framed: [...pane.querySelectorAll('.print span')].filter((e) => inside(e.getBoundingClientRect())).map((e) => e.textContent).join('').trim(),
      set: [...(mark?.querySelectorAll('.patch') ?? [])].map((e) => e.innerText).join(' ').trim(),
      swapped: mark?.querySelectorAll('.crop.prose canvas').length ?? 0,
      lit: [...(mark?.querySelectorAll('.crop.prose canvas') ?? [])].some((e) => {
        const { data } = e.getContext('2d').getImageData(0, 0, e.width, e.height)
        for (let i = 0; i < data.length; i += 4) if (data[i] === 206 && data[i + 1] === 228 && data[i + 2] === 255) return true
        return false
      }),
      dots: pane.querySelectorAll(`g[data-mark="${id}"] .dots`).length
    }
  }, id)
const until = async (page, id, done, what) => {
  let now
  for (let i = 0; i < 80 * slow; i++) {
    now = await seen(page, id)
    if (done(now)) return now
    await new Promise((r) => setTimeout(r, 150))
  }
  assert.fail(`${what}：${JSON.stringify(now)}`)
}

test('用了自定义命令的句子换成新 PDF 上的整段；选字、批注、换方案都跟着走', { timeout: 150000 * slow }, async () => {
  const ui = await launch({
    fixture: 'math', language: 'zh',
    prepare: (root) => writeFileSync(join(root, 'main.tex'), readFileSync(join(root, 'main.tex'), 'utf8').replace('\\usepackage{amsmath', '\\usepackage{xcolor,amsmath'))
  })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: Object.values(EDITS).map(([original, candidates]) => ({ annotations: [], file: 'main.tex', original, candidates })), replies: [] }))
    await page.locator('.dock textarea').fill('改一改')
    await page.locator('.dock .primary').click()
    let v
    for (let i = 0; i < 300 * slow; i++) {
      v = (() => { try { return saved(ui).versions[1] } catch {} })()
      if (v?.status === 'ready' && !v.building) break
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.equal(v?.buildError, undefined)
    const id = Object.fromEntries(Object.entries(EDITS).map(([k, [original]]) => [k, v.changes.find((c) => c.original.trim() === original).id]))
    await view(page, 1)

    const macro = await until(page, id.macro, (x) => x.swapped, '换成新版的整段')
    assert.match(macro.framed, /^The estimator .*which Galley reports by default, averages the loss over every ordering of the sample\.$/i)
    assert.equal(macro.set, '')
    assert.ok(macro.lit, '新加的字有底色')
    // 同一段里的另一处一起换，各框各的
    const beside = await seen(page, id.beside)
    assert.match(beside.framed, /^The remaining term is negligible\.$/)
    assert.equal(beside.swapped + beside.set.length, 0)
    // 只换了颜色：看得见新的样子，点线标出是哪几个字
    const colour = await until(page, id.colour, (x) => x.swapped && x.dots, '颜色换成新版的')
    assert.match(colour.framed, /^The equation holds for any sample size\.$/)
    // 普通的字仍在原处排，旧字划掉
    const plain = await until(page, id.plain, (x) => x.set, '原处排的')
    assert.match(plain.set, /steady/)
    assert.equal(plain.swapped, 0)

    // 在换上的字里选，批注回到旧稿的那几个字上，显示时又跟到新的位置
    const at = (word) => page.evaluate((word) => {
      const e = [...document.querySelectorAll('.pane[data-side="new"] .print span')].find((s) => s.textContent.trim() === word)
      e.scrollIntoView({ block: 'center' })
      const b = e.getBoundingClientRect()
      return { x0: b.left, x1: b.right, y: b.top + b.height / 2 }
    }, word)
    const pick = async (from, to, comment) => {
      const [, b] = [await at(from), await at(to)]
      const a = await at(from)
      const c = await at(to)
      await page.mouse.move(a.x0 + 1, a.y)
      await page.mouse.down()
      await page.mouse.move((a.x0 + c.x1) / 2, c.y, { steps: 4 })
      await page.mouse.move(c.x1 - 1, c.y, { steps: 4 })
      await page.mouse.up()
      await page.locator('.composer').waitFor()
      await page.keyboard.type(comment)
      await page.keyboard.press('Enter')
      await page.locator('.composer').waitFor({ state: 'detached' })
      return b
    }
    await pick('variance', 'sequence', '说明为什么')
    await kept(ui, [['说明为什么']], undefined, () => saved(ui).versions.map((x) => x.annotations.map((n) => n.comment)).filter((l) => l.length))
    const own = saved(ui).versions.flatMap((x) => x.annotations)[0]
    assert.equal(own.quote.trim(), 'variance falls as the sequence')
    const [from, to] = [await at('variance'), await at('sequence')]
    const lit = await page.evaluate(() => [...document.querySelectorAll('.pane[data-side="new"] .notes rect')].map((e) => { const b = e.getBoundingClientRect(); return { x0: b.left, x1: b.right, y0: b.top, y1: b.bottom } }))
    assert.ok(lit.some((l) => Math.abs(l.x0 - from.x0) < 4 && l.y0 < from.y && l.y1 > from.y), `批注画在新的字上：${JSON.stringify([from, to, lit])}`)

    await ui.shot('proof-note')

    // 点换上的字打开这一处，换一个方案、换回原文、再换回来
    const word = await at('default,')
    await page.mouse.click((word.x0 + word.x1) / 2, word.y)
    await page.locator('.change-panel').waitFor()
    await page.keyboard.press('2')
    const second = await until(page, id.macro, (x) => x.swapped && /^The estimator .* averages what Galley observes\.$/i.test(x.framed), '第二个方案')
    assert.equal(second.set, '')
    await page.keyboard.press('0')
    await until(page, id.macro, (x) => !x.swapped && !x.set, '换回原文')
    // 这一段里只剩普通的改动，回到原处排
    await until(page, id.beside, (x) => /remaining term/.test(x.set) && !x.swapped, '旁边那处')
    await page.keyboard.press('1')
    await until(page, id.macro, (x) => x.swapped && /by default/.test(x.framed), '换回第一个')
    await until(page, id.beside, (x) => /^The remaining term is negligible\.$/.test(x.framed) && !x.set, '旁边那处又一起换')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('改了几个字，又从这句后面另起一段：后面的话也挪到新的一段里', { timeout: 150000 * slow }, async () => {
  const [original, to] = ['Airports are important for cities.', 'Airports shape cities.\n\n']
  const ui = await launch({ language: 'zh' })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: [{ annotations: [], file: 'sections/intro.tex', original, candidates: [to] }], replies: [] }))
    await page.locator('.dock textarea').fill('分成两段')
    await page.locator('.dock .primary').click()
    let v
    for (let i = 0; i < 300 * slow; i++) {
      v = (() => { try { return saved(ui).versions[1] } catch {} })()
      if (v?.status === 'ready' && !v.building) break
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.equal(v?.buildError, undefined)
    await view(page, 1)
    const now = await until(page, v.changes[0].id, (x) => x.swapped, '换成新版的两段')
    assert.equal(now.set, '')
    assert.match(now.framed, /^Airports shape cities\.$/)
    await ui.shot('proof-parted')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('几处新加同一条引用，编号由哪一处先读到，别处都要跟着印出来', { timeout: 150000 * slow }, async () => {
  const cites = [
    ['Airports are important for cities.', 'Airports are important for cities \\citep{nelson2004}.', /cities \[Nelson, 2004\]\./],
    ['Households who dislike noise move away, and airports are built where land is cheap.', 'Households who dislike noise move away \\citep{nelson2004}, and airports are built where land is cheap.', /move away \[Nelson, 2004\], and/],
    ['This is larger than the consensus range in', 'This is larger than the usual range \\citep{nelson2004} in', /usual range \[Nelson, 2004\] in/],
    ['The rest of the paper is organized as follows.', 'The rest of the paper follows \\citet{boes2011}.', /follows Boes and N.*esch \[2011\]\./]
  ]
  const ui = await launch({ language: 'zh' })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: cites.map(([original, to]) => ({ annotations: [], file: 'sections/intro.tex', original, candidates: [to] })), replies: [] }))
    await page.locator('.dock textarea').fill('加上引用')
    await page.locator('.dock .primary').click()
    let v
    for (let i = 0; i < 300 * slow; i++) {
      v = (() => { try { return saved(ui).versions[1] } catch {} })()
      if (v?.status === 'ready' && !v.building) break
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.equal(v?.buildError, undefined)
    await view(page, 1)
    for (const [original, , want] of cites) {
      const { id } = v.changes.find((c) => c.original.trim() === original)
      const now = await until(page, id, (x) => want.test((x.set || x.framed).replace(/\s+/g, ' ')), '印出引用')
      assert.doesNotMatch(now.set, /boes2011/)
    }
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('原处放不下的标题、不成段的作者，都换成新 PDF 上的样子', { timeout: 150000 * slow }, async () => {
  const edits = {
    title: ['\\title{Sampling Without Replacement in Long Sequences:\\\\ A Short Account}', '\\title{Sampling Without Replacement in Long Sequences:\\\\ A Short Account of the Two Schedules and of the Error That Remains When Only a Part of the Data Is Read}'],
    author: ['\\author{A. Author \\and B. Author}', '\\author{A. Author \\and C. Writer}']
  }
  const ui = await launch({ fixture: 'math', language: 'zh' })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: Object.values(edits).map(([original, to]) => ({ annotations: [], file: 'main.tex', original, candidates: [to] })), replies: [] }))
    await page.locator('.dock textarea').fill('标题写全')
    await page.locator('.dock .primary').click()
    let v
    for (let i = 0; i < 300 * slow; i++) {
      v = (() => { try { return saved(ui).versions[1] } catch {} })()
      if (v?.status === 'ready' && !v.building) break
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.equal(v?.buildError, undefined)
    await view(page, 1)
    const id = Object.fromEntries(Object.entries(edits).map(([k, [original]]) => [k, v.changes.find((c) => c.original === original).id]))
    const title = await until(page, id.title, (x) => x.swapped, '标题换成新版的')
    assert.match(title.framed.replace(/\s+/g, ' '), /^Sampling Without .* Part of the Data Is Read$/)
    assert.equal(title.set, '')
    // 作者之间隔着多宽，原处排不出来
    await page.locator(`.pane[data-side="new"] .mark[data-change="${id.author}"] .crop canvas`).first().waitFor()
    assert.equal((await seen(page, id.author)).set, '')
    await ui.shot('proof-title')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('日期和作者放得下，旧的照样划掉；图注变长，不把旁边那条图注切开', { timeout: 150000 * slow }, async () => {
  const caption = '\\caption{The left panel shows the loss when the longest sequences are read first.}'
  const edits = {
    date: ['\\date{March 3, 2021}', '\\date{9 May 2022}'],
    author: ['\\author{The Sampling Group}', '\\author{The Sampling Group and Its Partners}'],
    caption: [caption, caption.replace('}', ' The same holds for every sample size and for each of the four data sets, and it holds with and without weights.}')]
  }
  const ui = await launch({ fixture: 'beside', language: 'zh' })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: Object.values(edits).map(([original, to]) => ({ annotations: [], file: 'main.tex', original, candidates: [to] })), replies: [] }))
    await page.locator('.dock textarea').fill('标题和图注')
    await page.locator('.dock .primary').click()
    let v
    for (let i = 0; i < 300 * slow; i++) {
      v = (() => { try { return saved(ui).versions[1] } catch {} })()
      if (v?.status === 'ready' && !v.building) break
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.equal(v?.buildError, undefined)
    await view(page, 1)
    const id = Object.fromEntries(Object.entries(edits).map(([k, [original]]) => [k, v.changes.find((c) => c.original === original).id]))
    const looks = async () => Object.fromEntries(await Promise.all(Object.entries(id).map(async ([k, x]) => [k, await seen(page, x)])))
    await until(page, id.caption, (x) => x.swapped || x.set, '图注')
    // 和新版核对完，不再变了
    let now, was
    do {
      was = now
      await new Promise((r) => setTimeout(r, 1500 * slow))
      now = await looks()
    } while (JSON.stringify(now) !== JSON.stringify(was))
    await ui.shot('proof-date')
    assert.match(now.date.set.replace(/\s+/g, ' '), /^March 3, 2021 9 May 2022$/)
    assert.match(now.author.set.replace(/\s+/g, ' '), /^The Sampling Group and Its Partners$/)
    assert.equal(now.date.swapped + now.author.swapped, 0)
    // 页面没有从中间分开
    const shape = (side) => page.locator(`.pane[data-side="${side}"] .page`).first().evaluate((e) => e.offsetHeight / e.offsetWidth)
    assert.ok(Math.abs((await shape('new')) - 11 / 8.5) < 0.01, String(await shape('new')))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('前面多了一节，后面的编号都变：旧稿上看时，句子、原文和方案都用旧稿的编号，提到新的一节的那句全用新版的；删除线没有写批注，标题写改成了什么', { timeout: 150000 * slow }, async () => {
  const ui = await launch({ language: 'zh' })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    await page.locator('.tools [aria-label="删除线"]').click()
    await ui.select('reports the results')
    await page.locator('.composer').waitFor()
    await page.locator('.page').first().click({ position: { x: 5, y: 5 } })
    await page.locator('.composer').waitFor({ state: 'detached' })
    const [heading, sentence, both] = ['\\section{Empirical design}\\label{sec:method}', 'Section~\\ref{sec:results} reports the results.', 'Figure~\\ref{fig:event} plots the event-study coefficients.']
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: [
      { annotations: [1], file: 'sections/intro.tex', original: sentence, candidates: ['Section~\\ref{sec:results} presents the results.', 'The results are in Section~\\ref{sec:results}.'] },
      { annotations: [], file: 'sections/method.tex', original: heading, candidates: [`\\section{Background}\\label{sec:background}\nThe runway opened in the spring.\n\n${heading}`] },
      { annotations: [], file: 'sections/method.tex', original: both, candidates: ['Sections~\\ref{sec:background} and~\\ref{sec:method} explain Figure~\\ref{fig:event}.'] }
    ], replies: [] }))
    await page.locator('.dock .primary').click()
    let v
    for (let i = 0; i < 300 * slow; i++) {
      v = (() => { try { return saved(ui).versions[1] } catch {} })()
      if (v?.status === 'ready' && !v.building) break
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.equal(v?.buildError, undefined)
    const stored = [saved(ui).versions[0], v].map((x) => JSON.parse(readFileSync(join(ui.root, '.galley/objects', x.numbers), 'utf8')))
    assert.deepEqual(stored.map((x) => [x.rebuilt, x.refs['sec:method'].n]), [[true, '2'], [undefined, '3']], '两份 PDF 的编号都存着，原稿的是另排一遍得来的')
    await view(page, 1)
    const { id } = v.changes.find((c) => c.original.trim() === sentence)
    await until(page, id, (x) => /presents/.test(x.set) && !x.swapped, '原处排的')
    // 和新版对过以后也还在原处
    await new Promise((r) => setTimeout(r, 2500))
    const now = await seen(page, id)
    assert.deepEqual([now.swapped, /presents/.test(now.set), /Section 4/.test(now.set)], [0, true, false], JSON.stringify(now))
    const panel = page.locator('.change-panel')
    const options = async (text) => {
      await page.locator('.rows .row').filter({ hasText: text }).click()
      await panel.waitFor()
      await page.waitForFunction(() => !/…/.test(document.querySelector('.change-panel .options').innerText))
      return (await panel.locator('.option .tex').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim())
    }
    // 旧稿上的 2 是设计那一节，不能和新的第 2 节写在一句里
    const mixed = v.changes.find((c) => c.original.trim() === both)
    await until(page, mixed.id, (x) => x.swapped && !x.set, '换成新版上的一段')
    assert.deepEqual(await options('explain'), ['Figure 1 plots the event-study coefficients.', 'Sections 2 and 3 explain Figure 1.'])
    await page.keyboard.press('Escape')
    assert.deepEqual(await options('presents'), ['Section 3 reports the results.', 'Section 3 presents the results.', 'The results are in Section 3.'])
    assert.match(await panel.locator('header p').innerText(), /presents the results/)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
