import assert from 'node:assert/strict'
import { readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { launch, reopen, slow } from './driver.mjs'

const file = (root) => join(root, '.galley', readdirSync(join(root, '.galley')).find((f) => f.endsWith('.json') && !f.startsWith('.')))
const state = (root) => JSON.parse(readFileSync(file(root), 'utf8'))
const ready = (page, n) => page.waitForFunction((n) => document.querySelectorAll('.tree circle.ready').length === n, n, { timeout: 25000 * slow })
const view = (page, n) => page.locator('.toolbar [role=radio]').nth(n).click()
const preview = (page) => page.locator('.toolbar [aria-label="预览"]').click()
const text = (page, side) => page.evaluate((s) => document.querySelector(`.pane[data-side="${s}"] .textLayer`)?.textContent ?? '', side)
const both = (page) => page.waitForFunction(() => ['old', 'new'].every((s) => document.querySelector(`.pane[data-side="${s}"] .textLayer`)?.textContent.includes('he main challenge')))

/** 图放在所选文件夹之外。 */
const outside = (root) => {
  renameSync(join(root, 'figures'), join(dirname(root), 'figures'))
  for (const f of ['main.tex', ...readdirSync(join(root, 'sections')).filter((f) => /^[^.].*\.tex$/.test(f)).map((f) => `sections/${f}`)]) {
    const p = join(root, f)
    writeFileSync(p, readFileSync(p, 'utf8').replaceAll('{figures/', '{../figures/'))
  }
}

test('删除后重新排版；以前没编译成功的版本打开时补上', { timeout: 90000 * slow }, async () => {
  let ui = await launch({ prepare: outside })
  try {
    await ui.note('Airports are important', 'for cities.', '删除')
    await ui.page.locator('.dock .primary').click()
    await ready(ui.page, 2)
    await preview(ui.page)
    await ui.page.waitForFunction(() => /IntroductionA lot of people/.test(document.querySelector('.pane[data-side="new"] .textLayer')?.textContent.replace(/\s*1?\s*Introduction\s*/, 'Introduction') ?? ''))
    assert.doesNotMatch(await text(ui.page, 'new'), /Airports are important/)
    await ui.page.waitForTimeout(500)
    const v = state(ui.root).versions[1]
    assert.ok(v.pdf && !v.buildError, v.buildError)
    await ui.close()

    const d = state(ui.root)
    const w = (d.doc ?? d).versions[1]
    Object.assign(w, { pdf: null, synctex: null, buildError: 'main.tex:9: Emergency stop.' })
    for (const k of Object.keys(w.builds)) w.builds[k] = { pdf: null, synctex: null }
    writeFileSync(file(ui.root), JSON.stringify(d))
    ui = await reopen(ui)
    await preview(ui.page)
    await ui.page.waitForFunction(() => !document.body.textContent.includes('Emergency stop') && document.querySelector('.pane[data-side="new"] .textLayer')?.textContent.includes('A lot of people'), null, { timeout: 25000 * slow })
    await ui.page.waitForTimeout(500)
    assert.ok(state(ui.root).versions[1].pdf)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

for (const clean of [false, true]) test(`对照${clean ? '预览' : '标记'}：滚动、横移、缩放同一帧完成；可取消与恢复同步`, { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  /** 某行在两侧的高度。 */
  const line = (t) =>
    page.evaluate((t) => ['old', 'new'].map((s) => [...document.querySelectorAll(`.pane[data-side="${s}"] .textLayer span`)].find((e) => e.textContent.includes(t))?.getBoundingClientRect().top), t)
  const at = () => page.evaluate(() => ['old', 'new'].map((s) => { const e = document.querySelector(`.pane[data-side="${s}"] .scroller`) ?? document.querySelector(`.pane[data-side="${s}"]`); return [e.scrollTop, e.scrollLeft] }))
  const record = () =>
    page.evaluate(() => {
      window.__log = []
      const go = () => {
        window.__log.push(['old', 'new'].map((s) => { const p = document.querySelector(`.pane[data-side="${s}"]`); const e = p.querySelector('.scroller') ?? p; return [Math.round(e.scrollTop), Math.round(e.scrollLeft), (p.dataset.scale ?? p.querySelector('[data-scale]').dataset.scale)] }))
        window.__raf = requestAnimationFrame(go)
      }
      go()
    })
  const frames = () => page.evaluate(() => (cancelAnimationFrame(window.__raf), window.__log))
  try {
    await ui.note('Airports are important', 'for cities.', '删除')
    await ui.note('The rest of the paper', 'reports the results', '展开', 1)
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await view(page, 2)
    if (clean) await preview(page)
    await both(page)
    if (clean) await page.waitForFunction(() => !document.querySelector('.pane[data-side="new"] .textLayer').textContent.includes('Airports are important'))
    await page.locator('.link button').waitFor()
    const box = await page.locator('.pane[data-side="old"]').boundingBox()
    const [x, y] = [box.x + box.width / 2, box.y + box.height * 0.42]
    await page.mouse.move(x, y)

    await record()
    for (let i = 0; i < 25; i++) {
      await page.mouse.wheel(0, 14)
      await page.waitForTimeout(8)
    }
    let log = await frames()
    let moved = 0
    for (let i = 1; i < log.length; i++) {
      const [a, b] = [0, 1].map((k) => log[i][k][0] - log[i - 1][k][0])
      if (a) moved++
      assert.ok(Math.abs(a - b) <= 14, `一帧内两侧相差 ${a}/${b}`)
      if (Math.abs(a) >= 14) assert.ok(b > 0, `右侧没有跟上：${a}/${b}`)
    }
    assert.ok(moved > 5, `${moved}`)
    const [l, r] = await line('main challenge')
    assert.ok(Math.abs(l - r) < (clean ? 14 : 1), `同一行相差 ${l - r}`)

    // 以指针处为中心缩放
    await record()
    await page.keyboard.down('Control')
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -12)
      await page.waitForTimeout(16)
    }
    await page.keyboard.up('Control')
    await page.waitForTimeout(80)
    log = await frames()
    assert.ok(Number(log.at(-1)[0][2]) > Number(log[0][0][2]) * 1.5)
    for (const [a, b] of log) assert.equal(a[2], b[2], '两侧比例一致')
    const [l2, r2] = await line('main challenge')
    assert.ok(Math.abs(l2 - r2) < (clean ? 30 : 1), `放大后同一行相差 ${l2 - r2}`)

    // 横移
    await page.mouse.wheel(60, 0)
    await page.waitForTimeout(80)
    let p = await at()
    assert.ok(p[0][1] > 0 && Math.abs(p[0][1] - p[1][1]) < 1, `${p}`)

    // 取消同步后互不影响，恢复后重新对齐
    await page.locator('.link button').click()
    await page.mouse.move(x, y)
    const before = await at()
    await page.mouse.wheel(0, 300)
    await page.waitForTimeout(150)
    p = await at()
    assert.ok(p[0][0] > before[0][0] + 100)
    assert.deepEqual(p[1], before[1])
    await page.locator('.link button').click()
    await page.waitForTimeout(100)
    p = await at()
    assert.ok(p[1][0] > before[1][0] + 100, '重新对齐')
    // 右侧也能带动左侧
    const right = await page.locator('.pane[data-side="new"]').boundingBox()
    await page.mouse.move(right.x + right.width / 2, y)
    await page.mouse.wheel(0, -200)
    await page.waitForTimeout(100)
    const q = await at()
    assert.ok(q[1][0] < p[1][0] - 100 && q[0][0] < p[0][0] - 100)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

/** 在“修改后”改写处的文字上拖选并批注。 */
async function drag({ page }, comment) {
  const box = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.pane[data-side="new"] .patch:not(.bench) span')]
    const [a, b] = [spans.find((e) => e.textContent === 'main'), spans.find((e) => e.textContent === 'noise')].map((e) => e.getBoundingClientRect())
    return [a.left + 1, a.top + a.height / 2, b.right - 1, b.top + b.height / 2]
  })
  await page.mouse.move(box[0], box[1])
  await page.mouse.down()
  await page.mouse.move(box[2], box[3], { steps: 6 })
  await page.mouse.up()
  await page.locator('.composer').waitFor()
  await page.keyboard.type(comment)
  await page.keyboard.press('Enter')
  await page.locator('.composer').waitFor({ state: 'detached' })
}

test('修改后：版面不动，标出删除、替换、只删几个字、格式与公式', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await ui.note('Airports are important', 'for cities.', '删除')
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await ui.note('Our estimate implies', 'average exposure', '去掉 average ')
    await ui.note('The rest of the paper', 'as follows', '强调 follows')
    await ui.note('housing prices', 'new runway', '公式')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await view(page, 2)
    await both(page)
    const count = (s) => page.locator(`.pane[data-side="new"] ${s}`).count()
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] [data-mark]').length > 0 && document.querySelector('.pane[data-side="new"] .cut') && document.querySelector('.pane[data-side="new"] .patch'))
    const { changes } = state(ui.root).versions[1]
    const of = (t) => changes.find((c) => c.original.includes(t)).id
    // 两侧版面相同
    const sizes = await page.evaluate(() => ['old', 'new'].map((s) => document.querySelector(`.pane[data-side="${s}"]`).dataset.sha))
    assert.equal(sizes[0], sizes[1])
    assert.match(await text(page, 'new'), /Airports are important/)
    // 整句删除：划掉整句；只删一个词：只划那个词
    const cut = (id) => page.evaluate((id) => [...document.querySelectorAll(`.pane[data-side="new"] [data-mark="${id}"] .cut`)].reduce((n, e) => n + e.getBoundingClientRect().width, 0), id)
    const [whole, one] = [await cut(of('Airports are important')), await cut(of('Our estimate implies'))]
    assert.ok(whole > 80 && one > 15 && one < 35, `${whole} ${one}`)
    // 新增的字着色，原文仍在
    const patch = `.mark[data-change="${of('The main challenge')}"] .patch`
    assert.equal((await page.locator(`.pane[data-side="new"] ${patch} .add`).allTextContents()).join('').replace(/\s+/g, ' ').trim(), 'In short, the')
    assert.equal((await page.locator(`.pane[data-side="new"] ${patch} .del`).allTextContents()).join('').trim(), 'The')
    assert.ok((await count('.dots')) > 0)
    assert.equal(await count('.patch-cover') > 0, true)
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.pane')].map((p) => p.scrollWidth - p.clientWidth)), [0, 0])
    if (process.env.SHOTS) await ui.shot('marks-light')
    const crop = await page.locator('.pane[data-side="new"] .crop').boundingBox()
    const above = await page.evaluate(() => [...document.querySelectorAll('.pane[data-side="new"] .textLayer span')].find((e) => e.textContent === 'We estimate').getBoundingClientRect().bottom)
    assert.ok(crop.y > above - 4 && crop.y < above + 20, `公式框在公式处：${crop.y} ${above}`)
    await page.evaluate(() => [...document.querySelectorAll('.pane[data-side="new"]')].forEach((p) => p.scrollTo(0, 1e5)))
    await page.waitForFunction(() => document.querySelector('.pane[data-side="new"] .crop canvas'), null, { timeout: 8000 * slow }).catch(() => assert.fail('公式没有换成新版的样子'))
    if (process.env.SHOTS) {
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.waitForTimeout(900)
      await ui.shot('marks-dark')
      await page.locator('.toolbar [aria-label="预览"]').click()
      await page.waitForTimeout(900)
      await ui.shot('marks-preview')
    }
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('修改框：颜色表示改法，相邻的框不相叠，个数在页边不盖字', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await ui.note('Airports are important', 'for cities.', '删除')
    await ui.note('A lot of people', 'live near', '更有力', 3)
    await ui.note('The identifying assumption', 'two groups would', '换成 Identification requires parallel trends.')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await view(page, 2)
    await both(page)
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] .patch').length >= 2 && document.querySelectorAll('.badge').length === 2)
    const { changes } = state(ui.root).versions[1]
    const of = (t) => changes.find((c) => c.original.includes(t)).id
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      await page.waitForTimeout(700)
      const seen = await page.evaluate(() => {
        const box = (e) => (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(e.getBoundingClientRect())
        const meet = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
        // color-mix 的计算值形如 color(srgb r g b / a)
        const paint = (e) => getComputedStyle(e).fill
        const pane = document.querySelector('.pane[data-side="new"]')
        const words = [...document.querySelectorAll('.textLayer span')].filter((e) => e.textContent.trim()).map(box)
        return {
          covered: [...document.querySelectorAll('.badge')].filter((b) => words.some((w) => meet(box(b), w))).length,
          offset: [...document.querySelectorAll('.badge')].map((b) => {
            const r = box(b)
            const f = box(b.closest('.page').querySelector(`.boxes path[data-change]:not(.rest)[style*="blue"]`))
            return (r.top + r.bottom) / 2 - f.top
          }),
          fills: Object.fromEntries([...pane.querySelectorAll('.boxes path:not(.rest)')].map((p) => [p.dataset.change, [p.style.getPropertyValue('--tint'), paint(p), box(p)]]))
        }
      })
      assert.equal(seen.covered, 0, '个数盖住了字')
      for (const d of seen.offset) assert.ok(d > 2 && d < 16, `个数与首行对齐：${d}`)
      const [cut, more, other] = [seen.fills[of('Airports are important')], seen.fills[of('A lot of people')], seen.fills[of('The identifying assumption')]]
      assert.deepEqual([cut[0], more[0], other[0]], ['var(--red)', 'var(--blue)', 'var(--blue)'])
      for (const [, fill] of [cut, more, other]) assert.ok(/\/ 0\.(0|1)\d*\)/.test(fill), `底色应是淡色：${fill}`)
      const gap = await page.evaluate(([a, b]) => {
        const path = (id) => document.querySelector(`.pane[data-side="new"] .boxes path[data-change="${id}"]:not(.rest)`)
        const [p, q] = [path(a), path(b)]
        // 前一句末尾的框内取一列点，不应同时落在后一句的框里
        const { x, y, width, height } = p.getBBox()
        const svg = p.ownerSVGElement
        const at = (px, py) => Object.assign(svg.createSVGPoint(), { x: px, y: py })
        let both = 0
        for (let i = 0; i <= 40; i++) for (let j = 1; j < 8; j++) {
          const pt = at(x + (width * i) / 40, y + (height * j) / 8)
          if (p.isPointInFill(pt) && q.isPointInFill(pt)) both++
        }
        return both
      }, [of('Airports are important'), of('A lot of people')])
      assert.equal(gap, 0, '相邻的框叠在一起')
      // 新句子短，框只围住新句子
      const full = await page.evaluate((id) => document.querySelector(`.pane[data-side="old"] .boxes path[data-change="${id}"]`).getBoundingClientRect().height, of('The identifying assumption'))
      assert.ok(other[2].bottom - other[2].top < full * 0.7, '框应贴合新文字')
    }
    // 点页边的个数打开方案
    await page.locator('.pane[data-side="new"] .badge').click()
    await page.locator('.change-panel').waitFor()
    assert.equal(await page.locator('.pane[data-side="new"] .boxes path.open').count(), 1)
    assert.equal(await page.locator('.option:not(.original)').count(), 3)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('两侧批注同一句：旧稿的批注落在改写后的那句上，合成一处修改', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page, root } = ui
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await view(page, 0)
    // 只看修改前时批注，句子在新版里已经改写
    await ui.note('challenge is', 'not randomly', '甲', 1, 'old')
    await view(page, 2)
    await both(page)
    const spot = (cls) => page.evaluate((c) => { const b = document.querySelector(`.pane[data-side="new"] ${c}`)?.getBoundingClientRect(); return b && [b.top, b.bottom] }, cls)
    await page.waitForFunction(() => document.querySelector('.pane[data-side="new"] .notes rect') && document.querySelector('.pane[data-side="new"] .boxes path'))
    const [n, b] = [await spot('.notes rect'), await spot('.boxes path')]
    assert.ok(n[0] >= b[0] - 4 && n[1] <= b[1] + 4, `${n} 不在 ${b} 内`)
    await drag(ui, '乙')
    await page.waitForTimeout(400)
    const v = state(root).versions[1]
    assert.deepEqual(v.annotations.map((a) => a.changeIds), [[v.changes[0].id], [v.changes[0].id]])
    assert.ok(v.annotations.every((a) => a.parentRects?.length && a.rects.length))
    assert.match(v.annotations[1].quote, /^main challenge is that noise/)
    // 在预览上批注，同时落在旧稿的对应位置
    await preview(page)
    await page.waitForFunction(() => document.querySelector('.pane[data-side="new"] .textLayer')?.textContent.includes('In short'))
    await ui.note('main challenge', 'not randomly', '丙', 1, 'new')
    await page.waitForTimeout(400)
    const c = state(root).versions[1].annotations[2]
    assert.ok(c.parentRects?.length && c.rects.length && c.changeIds?.length === 1)
    assert.notEqual(c.pdf, state(root).versions[0].pdf)
    await preview(page)
    await page.locator('.dock .primary').click()
    await ready(page, 3)
    await page.waitForTimeout(500)
    const s = state(root)
    assert.equal(s.versions[2].changes.length, 1)
    assert.equal(s.versions[2].changes[0].annotationIds.length, 3)
    assert.equal(s.versions[2].changes[0].original, v.changes[0].candidates[0])
    assert.deepEqual(s.versions[1].changes, v.changes)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('外观按钮依次切换自动、深色、浅色，并记住', { timeout: 60000 * slow }, async () => {
  let ui = await launch()
  const source = () => ui.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
  const dark = () => ui.page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const button = () => ui.page.locator('.foot [aria-label^="外观"]')
  try {
    await ui.page.emulateMedia({ colorScheme: null })
    assert.equal(await source(), 'system')
    assert.equal(await button().getAttribute('aria-label'), '外观：自动')
    await button().click()
    await ui.page.locator('[aria-label="外观：深色"]').waitFor()
    assert.equal(await source(), 'dark')
    assert.equal(await dark(), true)
    await ui.page.waitForFunction(() => document.querySelector('.page-canvas > canvas').getContext('2d').getImageData(5, 5, 1, 1).data[0] === 38)
    await button().click()
    await ui.page.locator('[aria-label="外观：浅色"]').waitFor()
    assert.equal(await dark(), false)
    await ui.page.waitForFunction(() => document.querySelector('.page-canvas > canvas').getContext('2d').getImageData(5, 5, 1, 1).data[0] === 255)
    await ui.close()
    ui = await reopen(ui)
    assert.equal(await source(), 'light')
    await button().click()
    await ui.page.locator('[aria-label="外观：自动"]').waitFor()
    assert.equal(await source(), 'system')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
