// 公式占的行，SyncTeX 常把前一段的末行、后一段的首行也算进来：换上的图里只有公式自己，旁边那句不会印两遍。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { launch, saved, slow } from './driver.mjs'

const tex = readFileSync('test/fixtures/equation/main.tex', 'utf8')
const block = (from, to) => tex.slice(tex.indexOf(from), tex.indexOf(to) + to.length)
const loss = block('\\begin{align}', '\\end{align}')
const bound = block('\\[', '\\]')
const rule = block('We say that', 'in the class.')
const EDITS = [
  [loss, loss.replace('\\Pr \\{ s(z) > \\lambda \\}', '2\\lambda \\cdot \\Pr \\{ s(z) > \\lambda \\}')],
  [bound, bound.replace('\\gamma', '\\widehat{\\gamma} + \\frac{1}{\\frac{n_1}{2}}')],
  [rule, `${rule} It may be random.`]
]

test('改公式时，旁边的句子不带进图里', { timeout: 120000 * slow }, async () => {
  const ui = await launch({ fixture: 'equation' })
  const { page } = ui
  const ask = async (edits) => {
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: edits.map(([original, candidate]) => ({ annotations: [], file: 'main.tex', original, candidates: [candidate] })), replies: [] }))
    await page.locator('.dock textarea').fill('改一改')
    await page.locator('.dock .primary').click()
  }
  try {
    await page.locator('.pane .textLayer span').first().waitFor()
    await ask(EDITS)
    await page.locator('.tree .node.current.ready').waitFor()
    for (let i = 0; i < 300 * slow && !(saved(ui).versions[1]?.status === 'ready' && !saved(ui).versions[1].building); i++) await page.waitForTimeout(200)
    // 列表里公式排好了，长的一段从加了字的地方前面写起
    const rows = await page.locator('.inspector .rows .row .body').evaluateAll((all) => all.map((r) => [...r.children].map((e) => e.innerText)))
    assert.equal(rows.length, 3)
    assert.doesNotMatch(rows.flat().join(), /\\[a-zA-Z[]|\$/)
    // 截断的一行只有不定位的字才让得开省略号：上下标用边距挪，各个字、横线和帽子都在 KaTeX 自己排的地方
    const moved = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.inspector .rows .katex')]
      const parts = '.vlist > span, .mord, .katex-rule, svg'
      const placed = all.flatMap((k) => [...k.querySelectorAll('.vlist > span, svg')]).filter((e) => getComputedStyle(e).position !== 'static').length
      // 同样的公式放在清单外面，就是 KaTeX 自己的排法
      const laid = (name) => {
        const box = document.createElement('div')
        box.className = name
        box.style.cssText = 'all: initial; display: block; position: absolute; font: 14px/1.5 sans-serif'
        box.append(...all.map((k) => { const p = document.createElement('p'); p.append(k.cloneNode(true)); p.firstChild.style.fontSize = '1em'; return p }))
        document.body.append(box)
        const at = [...box.children].flatMap((p) => { const o = p.getBoundingClientRect(); return [...p.querySelectorAll(parts)].map((e) => { const { left, top, width, height } = e.getBoundingClientRect(); return [left - o.left, top - o.top, width, height] }) })
        box.remove()
        return at
      }
      const [own, theirs] = [laid('row'), laid('')]
      return { placed, hats: all.flatMap((k) => [...k.querySelectorAll('.svg-align svg')]).length, off: Math.max(...own.flatMap((r, i) => r.map((x, k) => Math.abs(x - theirs[i][k])))) }
    })
    assert.ok(moved.placed === 0 && moved.hats > 0 && moved.off < 0.6, JSON.stringify(moved))
    assert.match(rows[2][0], /^….+ function in the class\. It may be random\.$/)
    assert.equal(rows[2][1], rows[2][0].replace(' It may be random.', ''))
    await page.locator('.toolbar [role=radio]').nth(1).click()
    const shown = () => page.evaluate(() => [...document.querySelectorAll('.pane[data-side="new"] .mark .crop canvas')].map((x) => x.ariaLabel ?? ''))
    let now = []
    for (let i = 0; i < 80 * slow && !(now.length === 2 && now.every(Boolean)); i++) {
      now = await shown()
      await page.waitForTimeout(150)
    }
    await ui.shot('equation-after')
    // 两处都换上了图：没有退回去看整份新的 PDF
    assert.equal(now.length, 2)
    assert.doesNotMatch(now[0], /Recall|miscoverage|arbitrary/)
    assert.match(now[0], /2.*Pr/)
    assert.doesNotMatch(now[1], /satisfies|learnable/)
    assert.match(now[1], /γ/)
    // 改宽了的仍和原来的一样居中，不往右边伸出去：图占满一栏，左右的空白一样宽
    const off = await page.locator('.pane[data-side="new"] .mark .crop').nth(1).evaluate((e) => {
      const c = e.querySelector('canvas')
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height)
      const ink = Array.from({ length: c.width }, (_, x) => x).filter((x) => { for (let y = 0; y < c.height; y++) { const k = 4 * (y * c.width + x); if (data[k] + data[k + 1] + data[k + 2] < 300) return true } return false })
      const [a, b] = [e, c].map((x) => x.getBoundingClientRect())
      return { wide: (ink.at(-1) - ink[0]) / c.width, by: ink[0] + ink.at(-1) - c.width, out: Math.abs(a.left - b.left) + Math.abs(a.right - b.right) }
    })
    assert.ok(off.wide > 0.2 && off.wide < 0.8 && Math.abs(off.by) < 8 && off.out < 1, JSON.stringify(off))
    // 公式里的命令是这一版才定义的：读到定义以后，列表里照着重写
    await page.locator('.inspector [role=radio]').nth(1).click()
    await ask([['The integral is', '\\newcommand{\\lr}{\\mathrm{rate}}With $\\lr = 1$, the integral is']])
    await page.locator('.inspector .rows .brief', { hasText: /^With rate\s*=\s*1/ }).waitFor()
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
