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
