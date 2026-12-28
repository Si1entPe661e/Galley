// 改过的公式和表格换成图：和页面上的字一样大，照新版上的位置放在框里；框住的、标出的只有改了的那一行。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, saved, slow } from './driver.mjs'

const tex = readFileSync('test/fixtures/frames/main.tex', 'utf8')
const block = (from, to) => tex.slice(tex.indexOf(from), tex.indexOf(to, tex.indexOf(from)) + to.length)
const row = (name) => block(name, '\\\\\n')
const [gap, ratio, loss, sum] = [block('\\[', '\\]'), block('\\[\n\\frac', '\\]'), block('\\begin{equation}\n  L', '\\end{equation}'), block('\\begin{equation}\n  S', '\\end{equation}')]
const [costs, visits] = ['costs', 'visits'].map((k) => tex.slice(tex.lastIndexOf('\\begin{table}', tex.indexOf(`{tab:${k}}\n`)), tex.indexOf('\\end{table}', tex.indexOf(`{tab:${k}}\n`)) + 11))
const EDITS = {
  gap: [gap, gap.replace('| p - q |', '\\max\\{\\, | p - q |,\\ | q - p | \\,\\} = \\max\\{\\, p - q,\\ q - p \\,\\} \\ge 0')],
  ratio: [ratio, ratio.replace('\\[\n', '\\[\n\\rho := ')],
  loss: [loss, loss.replace('v(t)\\, dt', 'v(t)\\, dt + \\int_0^1 w(t)\\, dt + \\int_0^1 u(t)\\, dt')],
  sum: [sum, sum.replace('L(p_{it})', 'L(p_{it}) + \\sum_{i=1}^{n} \\sum_{t=1}^{T} \\lambda_t\\, g(p_{it}) + \\frac{\\displaystyle\\sum_{t=1}^{T} h_t}{2}')],
  station: [row('Station & 9'), row('Station & 9').replace('3.60', '3.64')],
  quay: [row('Quay & 16'), ''],
  costs: [costs, costs.replace(row('Canal & 655'), '')],
  visits: [visits, visits.replace('{\\linewidth}', '{0.8\\linewidth}')]
}

/** 各处修改：框在哪里，里面是旧稿的哪些字，划掉了哪些；换上的图在哪里，写着什么，有没有标出改动，放大了几倍。 */
const seen = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector('.pane[data-side="new"]')
    const scale = Number(pane.dataset.scale)
    const box = (e) => {
      const [r, p] = [e.getBoundingClientRect(), e.closest('.page').getBoundingClientRect()]
      return [r.left - p.left, r.right - p.left, r.top - p.top, r.bottom - p.top].map((x) => x / scale)
    }
    return Object.fromEntries([...new Set([...pane.querySelectorAll('[data-change]')].map((e) => e.dataset.change))].map((id) => {
      const frames = [...pane.querySelectorAll(`.boxes path[data-change="${id}"]:not(.rest)`)]
      const words = (areas) => [...pane.querySelectorAll('.textLayer span')].filter((e) => {
        const r = e.getBoundingClientRect()
        return !e.children.length && areas.some((f) => f.isPointInFill(new DOMPoint(r.left + r.width / 2, r.top + r.height / 2).matrixTransform(f.getScreenCTM().inverse())))
      }).map((e) => e.textContent.trim()).filter(Boolean).join(' ')
      const pieces = [...pane.querySelectorAll(`.mark[data-change="${id}"] .crop canvas`)]
      return [id, {
        frames: frames.map(box),
        pieces: pieces.map(box),
        fit: pieces.map((x) => x.parentElement.getBoundingClientRect().width / scale / parseFloat(x.parentElement.style.aspectRatio)),
        shows: pieces.map((x) => x.ariaLabel).join(' '),
        marked: pieces.reduce((sum, x) => {
          const { data } = x.getContext('2d').getImageData(0, 0, x.width, x.height)
          for (let i = 0; i < data.length; i += 4) if (data[i] === 206 && data[i + 1] === 228) sum++
          return sum
        }, 0),
        words: words(frames),
        struck: words([...pane.querySelectorAll(`[data-mark="${id}"] .fade`)])
      }]
    }))
  })

test('公式和表格换成图', { timeout: 150000 * slow }, async (t) => {
  const ui = await launch({ fixture: 'frames' })
  const { page } = ui
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    // 第一个编号公式由框选的批注来改：框得比公式大一圈，下一行也沾到了
    await page.locator('.tools [aria-label^="框选"]').click()
    const at = await page.evaluate(() => {
      const [host, spans] = [document.querySelector('.page').getBoundingClientRect(), [...document.querySelectorAll('.pane .textLayer span')].filter((e) => !e.children.length)]
      const number = spans.find((e) => e.textContent.trim() === '(1)').getBoundingClientRect()
      return { x0: host.left + host.width * 0.1, x1: host.left + host.width * 0.9, y0: number.top - 14, y1: number.bottom + 22 }
    })
    await page.mouse.move(at.x0, at.y0)
    await page.mouse.down()
    await page.mouse.move((at.x0 + at.x1) / 2, (at.y0 + at.y1) / 2, { steps: 4 })
    await page.mouse.move(at.x1, at.y1, { steps: 4 })
    await page.mouse.up()
    await page.locator('.composer textarea').fill('补上两项')
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: Object.entries(EDITS).map(([k, [original, candidate]]) => ({ annotations: k === 'loss' ? [1] : [], file: 'main.tex', original, candidates: [candidate] })), replies: [] }))
    await page.locator('.dock textarea').fill('改一改')
    await page.locator('.dock .primary').click()
    let v
    for (let i = 0; i < 300 * slow; i++) {
      v = (() => { try { return saved(ui).versions[1] } catch {} })()
      if (v?.status === 'ready' && !v.building) break
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.equal(v?.buildError, undefined)
    const id = Object.fromEntries(Object.entries(EDITS).map(([k, [original]]) => [k, v.changes.find((c) => c.original.trim() === original.trim()).id]))
    await page.locator('.toolbar [role=radio]').nth(1).click()
    let all
    for (let i = 0; i < 100 * slow; i++) {
      all = await seen(page)
      if (['gap', 'ratio', 'loss', 'sum', 'station', 'visits'].every((k) => all[id[k]]?.shows) && ['quay', 'costs'].every((k) => all[id[k]]?.struck)) break
      await new Promise((r) => setTimeout(r, 150))
    }
    await ui.shot('frames-after')
    const now = Object.fromEntries(Object.entries(id).map(([k, i]) => [k, all[i]]))
    const middle = ([x0, x1]) => (x0 + x1) / 2

    await t.test('不缩小，不出框', () => {
      for (const k of ['gap', 'ratio', 'loss', 'sum', 'station', 'visits']) {
        const { pieces, frames, fit } = now[k]
        assert.equal(pieces.length, 1, k)
        assert.ok(fit[0] > 0.97, `${k} 缩小到了 ${fit[0]}`)
        assert.ok(frames.some(([x0, x1]) => pieces[0][0] >= x0 - 1 && pieces[0][1] <= x1 + 1), `${k} 出了框`)
      }
    })
    await t.test('变宽了的公式还在版心正中', () => {
      for (const k of ['gap', 'ratio']) assert.ok(Math.abs(middle(now[k].pieces[0]) - 306) < 3, `${k} 在 ${middle(now[k].pieces[0])}`)
    })
    await t.test('旧的公式整条换下来，末尾几个字没有留在旁边', () => {
      assert.match(now.ratio.words, /3 *− *k *\.$/)
      assert.match(now.ratio.shows, /3 k$/)
    })
    await t.test('框选的批注：编号跟着一起换，紧接着的一行没有盖住', () => {
      assert.match(now.loss.shows, /u t dt 1$/)
      assert.match(now.loss.words, /\(1\)/)
      assert.doesNotMatch(now.loss.words, /and it falls/)
    })
    await t.test('高了的公式，编号跟着它上下挪，连着一起换', () => {
      assert.match(now.sum.shows, /2$/)
      assert.match(now.sum.words, /\(2\)/)
    })
    await t.test('改了一行表格，只框这一行，不伸到隔着一行的横线', () => {
      assert.equal(now.station.words, 'Station 9 3.60 0.15')
      assert.match(now.station.shows, /^Station 9 3 64 0 15$/)
      assert.ok(now.station.marked > 0)
    })
    await t.test('删掉的一行在原处划掉，开头一样的下一行不动', () => {
      assert.equal(now.quay.pieces.length + now.costs.pieces.length, 0)
      assert.equal(now.quay.struck, 'Quay 16 34')
      assert.equal(now.costs.struck, 'Canal 655 880')
    })
    await t.test('整张表缩小了，字没有变，不逐字标出', () => assert.deepEqual([now.visits.pieces.length, now.visits.marked], [1, 0]))
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
