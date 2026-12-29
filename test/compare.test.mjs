import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, reopen, slow } from './driver.mjs'

const file = (root) => join(root, '.galley', readdirSync(join(root, '.galley')).find((f) => f.endsWith('.json') && !f.startsWith('.')))
const state = (root) => JSON.parse(readFileSync(file(root), 'utf8'))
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
    // 加长的那句下面让出了位置，对齐的是指针附近的行
    const [l, r] = await line('The coefficient')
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
    const [l2, r2] = await line('The coefficient')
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

/** 去文件夹里的另一篇，等它换到页面上。 */
async function paper(page, name, n) {
  const row = page.locator(`.files button[aria-label="${name}.pdf"]`)
  if ((await row.getAttribute('aria-current')) !== 'true') {
    const was = await page.$('.panes:not(.away)')
    await row.click()
    await page.waitForFunction(([name, was]) => {
      const now = document.querySelector('.panes:not(.away)')
      return now && now !== was && document.querySelector(`.files button[aria-label="${name}.pdf"]`)?.getAttribute('aria-current') === 'true'
    }, [name, was])
  }
  await ready(page, n, 60000)
}

/** 两份各页都错开的 PDF：在别处把表格改高，中间一段写长，最后一句也改了；开动画的那次，标题下面还多出两页多。two：文件夹里有两篇，还有相邻的两段整段重写。 */
async function shifted(motion = false, two = false) {
  let ui = await launch({ fixture: 'report', prepare: (root) => two && ['tex', 'pdf'].forEach((x) => copyFileSync(join(root, `main.${x}`), join(root, `other.${x}`))) })
  if (two) for (const name of ['other', 'main']) await paper(ui.page, name, 1)
  await ui.close()
  const change = (name, f) => writeFileSync(join(ui.root, name), f(readFileSync(join(ui.root, name), 'utf8')))
  change('tables/loans.tex', (t) => `\\renewcommand{\\arraystretch}{2.4}\n${t}`)
  const more = Array.from({ length: 9 }, (_, i) => `第${i + 1}批延长开放的分馆另行核对了门禁与借还两套记录，相差不到百分之${i + 1}。`).join('')
  const front = Array.from({ length: 100 }, (_, i) => `前言第${i + 1}条说明一处馆舍的开放时间、座位数目与藏书规模，数字取自第${i + 7}份年报。`).join('')
  if (motion) change('sections/data.tex', (t) => `${front}\n\n${t}`)
  const anew = (n, lines) => Array.from({ length: lines }, (_, i) => `重写的第${n}段第${i + 1}句，把抽样方法、分馆名单与统计口径重新交代一遍，编号${n * 20 + i}。`).join('')
  change('sections/body.tex', (t) => {
    const all = t.split('\n\n')
    const plain = (p) => p && !p.startsWith('\\') && p.length > 80
    if (two) all.splice(all.findIndex((p, i) => i > all.length / 5 && plain(p) && plain(all[i + 1])), 2, anew(1, 7), anew(2, 12))
    return all.map((p, i) => (i === all.length >> 1 ? more + p : p)).join('\n\n').replace(/，[^，]*\s*$/, '，全文到此结束。\n')
  })
  ui = await reopen(ui, {}, undefined, motion)
  const { page } = ui
  const tops = () => page.evaluate(() => ['old', 'new'].map((s) => document.querySelector(`.pane[data-side="${s}"]`)?.scrollTop))
  /** 两侧都看得到的各行：在左侧离视线多远、右侧比左侧低多少。 */
  const lines = () => page.evaluate(() => {
    const [a, b] = ['old', 'new'].map((s) => {
      const p = document.querySelector(`.pane[data-side="${s}"]`)
      const all = [...p.querySelectorAll('.textLayer span')].filter((e) => e.textContent.trim())
      // 连着后面几段一起认：文中有相同的句子
      return new Map(all.map((e, i) => [all.slice(i, i + 5).map((e) => e.textContent).join(''), e.getBoundingClientRect().top - p.getBoundingClientRect().top]).filter(([, y]) => y > 0 && y < p.clientHeight))
    })
    const eye = document.querySelector('.pane').clientHeight * 0.42
    return [...a].filter(([t]) => b.has(t)).map(([t, y]) => ({ t, low: y > eye, far: Math.abs(y - eye), off: b.get(t) - y })).sort((p, q) => p.far - q.far)
  })
  const off = async (t) => (await lines()).find((l) => l.t.startsWith(t))?.off
  const wheel = async (side, dy) => {
    const box = await page.locator(`.pane[data-side="${side}"]`).boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    for (let left = Math.abs(dy); left > 0; left -= 40) await page.mouse.wheel(0, Math.sign(dy) * Math.min(40, left))
    await page.waitForTimeout(200)
  }
  /** 两侧看得到的第一个修改框有多高。 */
  const frames = () => page.evaluate(() => ['old', 'new'].map((s) => { const p = document.querySelector(`.pane[data-side="${s}"]`); return Math.min(...[...p.querySelectorAll('.boxes path')].map((e) => e.getBoundingClientRect().top - p.getBoundingClientRect().top).filter((y) => y > 0)) }))
  const lock = async () => {
    await page.locator('.link button').click()
    await page.waitForTimeout(200)
  }
  /** 开关预览，等右侧换好。 */
  const flip = async () => {
    const was = await page.locator('.pane[data-side="new"]').getAttribute('data-sha')
    await preview(page)
    await page.waitForFunction((was) => document.querySelector('.pane[data-side="new"]').dataset.sha !== was, was, { timeout: 60000 * slow })
  }
  /** 动画走完，眼前几页的文字也排出来了。 */
  const rest = async () => {
    await page.waitForTimeout(200)
    await page.waitForFunction(() => document.getAnimations().every((a) => a.effect.getTiming().iterations !== 1 || a.playState !== 'running') && [...document.querySelectorAll('.pane')].every((p) => {
      const all = [...p.querySelectorAll('.page')].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > 200 && r.top < 700 })
      return all.length && all.every((e) => e.querySelector('.textLayer span'))
    }))
  }
  await ready(page, 2, 60000)
  return { ui, page, tops, lines, off, wheel, frames, lock, flip, rest }
}

test('对照：自己摆齐后再锁定，照摆好的来；错开后再锁定，或者不动再锁定，回到同一处；跳到修改时两侧的框一样高', { timeout: 120000 * slow }, async () => {
  const { ui, page, tops, lines, off, wheel, frames, lock, flip } = await shifted()
  try {
    await view(page, 2)
    await flip()
    await page.waitForFunction(() => ['old', 'new'].every((s) => document.querySelector(`.pane[data-side="${s}"] .textLayer`)?.textContent.includes('晚间指')))
    await wheel('old', 80)

    // 另一侧的表 2 差着一大截，把右侧滚到一样高
    const table = '2:延长开放时间的分馆'
    await lock()
    const before = await off(table)
    assert.ok(Math.abs(before) > 40, `${before}`)
    await wheel('new', Math.round(before) + 3)
    assert.ok(Math.abs(await off(table)) < 5)
    const [left, right] = await tops()
    await lock()
    assert.ok(Math.abs(await off(table)) < 1, `锁定后没有照摆好的来：${await off(table)}`)
    const kept = await tops()
    assert.ok(Math.abs(kept[0] - left) < 5 && Math.abs(kept[1] - right) < 5, `锁定后跳到别处：${[left, right]} → ${kept}`)
    // 还看得到时一直一样高
    await wheel('new', 40)
    assert.ok(Math.abs(await off(table)) < 1, `滚动后相差 ${await off(table)}`)
    await wheel('new', -40)
    // 滚走再滚回来，还是原来的样子；两侧都一样
    for (const [side, dy] of [['old', 900], ['new', 900]]) {
      await wheel(side, dy)
      const [near] = await lines()
      assert.ok(Math.abs(near.off) < 3, `滚动后同一行相差 ${near.off}：${near.t}`)
      await wheel(side, -dy)
      assert.ok(Math.abs(await off(table)) < 1, `滚回来以后相差 ${await off(table)}`)
    }

    // 摆齐差得最远的一行。它滚出去以后，另一侧先等着，再对上内容：等的时候不动它，分开再锁定，当场就对齐
    await lock()
    const [far] = (await lines()).sort((p, q) => q.off - p.off)
    await wheel('new', Math.round(far.off))
    await lock()
    for (let i = 0; i < 40 && (await off(far.t)) !== undefined; i++) await wheel('old', 20)
    await wheel('old', 40)
    const [wait] = await lines()
    assert.ok(Math.abs(wait.off) > 20, `没有在等：${wait.off}`)
    await lock()
    await lock()
    const again = await off(wait.t)
    assert.ok(Math.abs(again) < 3, `不动再锁定，仍相差 ${again}：${wait.t}`)

    // 各滚各的，错开以后再锁定
    await wheel('old', 1200)
    await lock()
    await wheel('new', 700)
    assert.ok(!(Math.abs((await lines())[0]?.off) < 500))
    await lock()
    const [near] = await lines()
    assert.ok(near && Math.abs(near.off) < 3, `重新锁定后同一行相差 ${near?.off}`)

    // 跳到写长的那一段
    await page.locator('.rows .row', { hasText: '批延长开放的分馆' }).click()
    await page.waitForTimeout(500)
    const [a, b] = await frames()
    assert.ok(a < 200 && Math.abs(a - b) < 2, `两侧的框顶：${[a, b]}`)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('对照：分开时去一处修改，再锁定还是一样高；缩放、窗口变矮、换一篇以后开关预览都不动；论文末尾的方案看得全；不记得在哪里了也去得到', { timeout: 240000 * slow }, async () => {
  const { ui, page, tops, wheel, lock, flip } = await shifted(false, true)
  const rest = () => page.waitForTimeout(600)
  const go = async (t) => {
    await page.locator('.rows .row', { hasText: t }).click()
    await rest()
  }
  /** 打开的那处的框，在看得到的各侧有多高。 */
  const frames = () => page.evaluate(() => [...document.querySelectorAll('.pane')].map((p) => Math.min(...[...p.querySelectorAll('.boxes path.open')].map((e) => e.getBoundingClientRect().top - p.getBoundingClientRect().top))))
  const steady = async (what) => {
    for (const to of ['关上', '再打开']) {
      const [was] = await tops()
      await flip()
      await rest()
      const [now] = await tops()
      assert.ok(Math.abs(now - was) < 2, `${what}，${to}预览，左侧从 ${was} 到了 ${now}`)
    }
  }
  try {
    // 修改在最后一页的末尾：方案整块都在窗口里
    for (const n of [0, 1, 2]) {
      await view(page, n)
      await go('全文到此结束')
      const [top, bottom, tall] = await page.evaluate(() => {
        const e = document.querySelector('.change-panel')
        const [a, b] = [e.closest('.pane'), e].map((x) => x.getBoundingClientRect())
        return [b.top - a.top, b.bottom - a.top, a.height]
      })
      assert.ok(top > 50 && bottom < tall && bottom - top > 150, `第 ${n + 1} 种视图里，方案从 ${top} 到 ${bottom}，窗口高 ${tall}`)
      await page.keyboard.press('Escape')
    }

    // 找到过的位置大家共用一份，放不下时丢掉最早的；丢了也照样去得到
    await page.evaluate(() => {
      const { get, set } = Map.prototype
      const seen = (map, k, v) => { if (/^[0-9a-f]{64} /.test(k) && Array.isArray(v)) window.found = map }
      Map.prototype.set = function (k, v) {
        seen(this, k, v)
        return set.call(this, k, v)
      }
      // 电脑空闲时早就全找好了，不会再存，只会来取
      Map.prototype.get = function (k) {
        const v = get.call(this, k)
        seen(this, k, v)
        return v
      }
    })
    await flip()
    await rest()
    await page.waitForFunction(() => window.found?.size > 3)
    await page.evaluate(() => window.found.clear())

    // 相邻的两段都整段重写了，第二段的开头旁边没有一行是对得上的
    await lock()
    await go('重写的第2段')
    const apart = await frames()
    assert.ok(apart[0] < 200 && Math.abs(apart[0] - apart[1]) < 2, `分开时去一处修改，两侧的框顶：${apart}`)
    await lock()
    await rest()
    const kept = await frames()
    assert.ok(kept.every((y, i) => Math.abs(y - apart[i]) < 2), `锁定以后，框从 ${apart} 到了 ${kept}`)
    await page.keyboard.press('Escape')

    // 开关预览以后没有滚动过：放大，或者窗口变矮，左侧看着的都还在原处
    await wheel('old', 900)
    await steady('没有动过')
    const box = await page.locator('.pane[data-side="old"]').boundingBox()
    await page.mouse.move(box.x + 200, box.y + box.height * 0.85)
    await page.keyboard.down('Control')
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -7)
    await page.keyboard.up('Control')
    await rest()
    await steady('放大以后')
    const size = (h) => ui.app.evaluate(({ BrowserWindow }, h) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(w.getContentSize()[0], h) }, h)
    const tall = await page.evaluate(() => innerHeight)
    // 最近滚的是右侧
    await wheel('new', 60)
    await size(tall - 220)
    await rest()
    await steady('窗口变矮以后')
    await size(tall)

    // 在一篇里读到后面，再去另一篇：停在开头，开关预览也不去别处
    await view(page, 1)
    await wheel('new', 2000)
    await paper(page, 'other', 2)
    for (const n of [1, 2]) {
      await view(page, n)
      await rest()
    }
    assert.deepEqual(await tops(), [0, 0])
    await flip()
    await rest()
    await flip()
    await rest()
    assert.deepEqual(await tops(), [0, 0], '换了一篇，开关预览以后')

    // 放大到下面放得下了，方案翻到下面，缩小又翻回上面；写到一半的要求还在
    await go('全文到此结束')
    const above = () => page.locator('.popover.above').count()
    const field = page.locator('.change-panel footer input')
    await field.fill('再短一点')
    for (const [button, side] of [[1, 0], [0, 1]]) {
      for (let i = 0; i < 12 && (await above()) !== side; i++) {
        await page.locator('.toolbar .zoom button').nth(button).click()
        await page.waitForTimeout(200)
      }
      assert.equal(await above(), side)
      assert.equal(await field.inputValue(), '再短一点')
    }
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('对照：切过来就是对齐的；开关预览时不动；连着滚时跟得上；滚到底停稳；换了 PDF 仍找得到修改与批注', { timeout: 180000 * slow }, async () => {
  const { ui, page, tops, lines, wheel, frames, lock, flip, rest } = await shifted(true)
  /** 视线停在只有一侧才有的文字或空白里时，它的上面或下面是齐的；差不到半行的也算。 */
  const level = async (what) => {
    await rest()
    const all = await lines()
    const near = [true, false].map((low) => all.find((l) => l.low === low)).filter(Boolean)
    assert.ok(near.some((l) => Math.abs(l.off) < 7), `${what}：视线上下的两行相差 ${near.map((l) => l.off)}`)
  }
  /** 每一帧都滚 dy，共 n 帧，再停手一秒。量出另一侧最久有多少毫秒没跟上、最远落后多少、两侧自己往回走了多少。 */
  const steady = (side, dy, n) => page.evaluate(([side, dy, n]) => new Promise((done) => {
    const panes = ['old', 'new'].map((s) => document.querySelector(`.pane[data-side="${s}"]`))
    let [late, since, far, back, was, stop] = [0, 0, 0, 0, panes.map((p) => p.scrollTop), 0]
    const go = (t) => {
      const now = panes.map((p) => p.scrollTop)
      back = Math.max(back, ...now.map((y, i) => (was[i] - y) * Math.sign(dy)))
      was = now
      const off = Math.max(...panes.map((p) => Math.abs(p.querySelector('.pages').getBoundingClientRect().top - p.getBoundingClientRect().top + p.scrollTop)))
      far = Math.max(far, off)
      since = off > 20 ? since || t : 0
      late = Math.max(late, since && t - since)
      // 与真的滚轮一样，在两帧之间到
      if (n-- > 0) setTimeout(() => panes[side === 'old' ? 0 : 1].dispatchEvent(new WheelEvent('wheel', { deltaY: dy, bubbles: true, cancelable: true })))
      else stop ||= t + 1000
      if (stop && t > stop) done({ late, far, back })
      else requestAnimationFrame(go)
    }
    requestAnimationFrame(go)
  }), [side, dy, n])
  const same = async (was, what) => {
    await rest()
    const now = await tops()
    assert.ok(now.every((y, i) => Math.abs(y - was[i]) < 2), `${what}：${was} → ${now}`)
  }
  try {
    // 在“修改后”读到一处，再切到对照
    await view(page, 1)
    await flip()
    for (const dy of [4700, 700]) {
      await wheel('new', dy)
      await view(page, 2)
      await level('切到对照')
      await view(page, 1)
      await rest()
    }
    // 分开滚动时，切过来也先对齐
    await view(page, 2)
    await lock()
    await view(page, 1)
    await wheel('new', 400)
    await view(page, 2)
    await level('分开滚动时切到对照')
    await lock()
    await level('再锁定')

    // 右侧滚动以后，去“修改前”再回来：左侧还停在原来那一行
    const read = async () => {
      await rest()
      return page.evaluate(() => {
        const p = document.querySelector('.pane[data-side="old"]')
        const eye = p.clientHeight * 0.42
        const far = (e) => Math.abs(e.getBoundingClientRect().top - p.getBoundingClientRect().top - eye)
        const all = [...p.querySelectorAll('.textLayer span')].filter((e) => e.textContent.trim())
        const i = all.map(far).reduce((best, y, i, ys) => (y < ys[best] ? i : best), 0)
        return all.slice(i, i + 5).map((e) => e.textContent).join('')
      })
    }
    await wheel('new', 200)
    await view(page, 0)
    const there = await read()
    await view(page, 2)
    assert.equal(await read(), there, '从修改前切到对照，左侧换了地方')
    await level('从修改前切到对照')
    // 去过“修改前”，预览就关了
    await flip()

    // 在右侧滚动以后开关预览；没有滚动就再锁定
    await wheel('new', 300)
    await rest()
    let at = await tops()
    await lock()
    await lock()
    await same(at, '没有滚动，锁定后却动了')
    for (const what of ['关上预览', '再打开预览']) {
      await flip()
      await level(what)
      assert.ok(Math.abs((await tops())[0] - at[0]) < 2, `${what}，左侧却动了`)
    }

    // 停在只有右侧才有的一页中间，关上预览再打开，还是那里
    await wheel('new', -9000)
    await wheel('new', 700)
    await rest()
    at = await tops()
    await flip()
    await rest()
    assert.ok(at[1] - (await tops())[1] > 100, '关上预览，右侧没有照着左侧')
    await flip()
    await same(at, '再打开预览，换了地方')

    // 从开头慢慢滚：另一侧要多走两页多，也边滚边走。连着滚过几页：滑一小会儿就跟上
    await wheel('old', -4000)
    await rest()
    const { far } = await steady('old', 1, 90)
    assert.ok(far > 50 && far < 500, `另一侧没有边滚边走：落后 ${Math.round(far)}`)
    await wheel('old', -4000)
    await rest()
    const { late } = await steady('old', 5, 400)
    assert.ok(late > 0 && late < 900, `另一侧一直没有跟上：${Math.round(late)} 毫秒`)
    await level('连着滚')

    // 滚到底，停下来以后不自己往回跳
    await wheel('new', 9000)
    await wheel('new', -900)
    await rest()
    const { back } = await steady('new', 15, 70)
    assert.ok(back < 2, `滚到底又往回跳了 ${back}`)
    at = await tops()
    await wheel('new', 100)
    await same(at, '还没有到底')

    // 刚换上页数少的 PDF，就去最后一页的修改；再换回来
    const last = page.locator('.rows .row', { hasText: '全文到此结束' })
    await last.click()
    await rest()
    for (const what of ['关上预览', '再打开预览']) {
      await page.evaluate(() => new Promise((done) => {
        const sha = () => document.querySelector('.pane[data-side="new"]').dataset.sha
        const was = sha()
        document.querySelector('.toolbar [aria-label="预览"]').click()
        const go = () => {
          if (sha() === was) return requestAnimationFrame(go)
          ;[...document.querySelectorAll('.rows .row')].find((e) => e.textContent.includes('全文到此结束')).click()
          done()
        }
        go()
      }))
      await page.waitForTimeout(1500)
      const [a, b] = await frames()
      assert.ok(a < 920 && Math.abs(a - b) < 2, `${what}就去最后一处修改，两侧的框：${[a, b]}`)
    }
    await page.keyboard.press('Escape')

    // 右侧一页末尾的批注，引文在文中重复了好几处：点了就看得到，左侧标出的是同一处，也一样高
    await wheel('new', -9000)
    await wheel('new', 4340)
    await rest()
    const text = await page.evaluate(() => {
      const [a, b] = ['old', 'new'].map((s) => document.querySelector(`.pane[data-side="${s}"]`))
      const left = [...a.querySelectorAll('.textLayer span')].map((e) => e.textContent)
      const page = [...b.querySelectorAll('.page')].find((e) => e.getBoundingClientRect().bottom > 400)
      const low = (e) => page.getBoundingClientRect().bottom - e.getBoundingClientRect().top
      return [...page.querySelectorAll('.textLayer span')].find((e) => low(e) < 170 && e.textContent.length > 14 && left.filter((x) => x.includes(e.textContent)).length > 1).textContent
    })
    await ui.note(text, text, '这一行', 1, 'new')
    await wheel('new', -1500)
    await page.locator('.rows .row', { hasText: '这一行' }).click()
    await rest()
    const [z, y] = await page.evaluate(() => ['old', 'new'].map((s) => { const p = document.querySelector(`.pane[data-side="${s}"]`); return Math.min(...[...p.querySelectorAll('.notes rect')].map((e) => e.getBoundingClientRect().top - p.getBoundingClientRect().top)) }))
    assert.ok(y > 74 && y < 500, `批注的那一行在 ${y}`)
    assert.ok(Math.abs(y - z) < 2, `批注的那一行，左侧在 ${z}，右侧在 ${y}`)
    // 旁边连着数字的几段也一样高，说明左侧不是另一处相同的句子
    const beside = (await lines()).filter((l) => /\d/.test(l.t) && l.far < 400)
    assert.ok(beside.length && beside.some((l) => Math.abs(l.off) < 2), `旁边的文字相差 ${beside.map((l) => l.off)}`)
    await page.keyboard.press('Escape')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('只看修改后，或者对照时分开滚：开关预览，正在读的一行不动，打开着的修改也不动；再切回来就是原处，中间不闪', { timeout: 180000 * slow }, async () => {
  const { ui, page, tops, wheel, lock, flip, rest } = await shifted(true)
  /** 右侧看得到的各行有多高，离视线近的在前；连着后面几段一起认。 */
  const seen = () => page.evaluate(() => {
    const p = document.querySelector('.pane[data-side="new"]')
    const all = [...p.querySelectorAll('.textLayer span')].filter((e) => e.textContent.trim())
    const far = ([, y]) => Math.abs(y - p.clientHeight * 0.42)
    return all.map((e, i) => [all.slice(i, i + 5).map((e) => e.textContent).join(''), e.getBoundingClientRect().top - p.getBoundingClientRect().top]).sort((a, b) => far(a) - far(b))
  })
  /** 开关预览，每一帧都看一次：眼前各页的画面和滚动位置要在同一帧里换。返回没有一起换的几帧。 */
  const watched = async () => {
    await page.evaluate(() => {
      const p = document.querySelector('.pane[data-side="new"]')
      const now = () => [...p.querySelectorAll('.page')].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight }).map((e) => [...e.querySelectorAll('.page-canvas > canvas')])
      const [top, old] = [p.scrollTop, new Set(now().flat())]
      const torn = (window.torn = [])
      const go = () => {
        const all = now()
        const moved = Math.abs(p.scrollTop - top) >= 1
        if (!all.every((list) => list.length && list.every((c) => old.has(c) !== moved && getComputedStyle(c).opacity === '1'))) torn.push([p.scrollTop - top, all.map((list) => list.map((c) => `${old.has(c) ? '旧' : '新'} ${getComputedStyle(c).opacity}`))])
        // 下一轮开始得快时，上一轮的不再接着看
        if (window.torn === torn) requestAnimationFrame(go)
      }
      go()
    })
    await flip()
    await rest()
    return page.evaluate(() => { const { torn } = window; window.torn = null; return torn })
  }
  try {
    const eye = await page.evaluate(() => document.querySelector('.pane').clientHeight * 0.42)
    // 等新版排好
    await view(page, 1)
    for (let i = 0; i < 2; i++) await flip()
    for (const [what, n] of [['只看修改后', 1], ['分开滚', 2]]) {
      await view(page, n)
      if (n === 2) await lock()
      await page.evaluate(() => void (document.querySelector('.pane[data-side="new"]').scrollTop = 0))
      // 多出来的几页也印在修改后里，滚过它们再看
      for (const dy of [3700, 400]) {
        await wheel('new', dy)
        await rest()
        const before = await seen()
        const at = await tops()
        for (const to of ['打开', '关上', '再打开', '再关上']) {
          const torn = await watched()
          const after = new Map(await seen())
          const [line, y] = before.find(([t]) => after.has(t)) ?? before[0]
          assert.ok(Math.abs(y - eye) < 40 && Math.abs(after.get(line) - y) < 1, `${what}，${to}预览，“${line}”从 ${y} 到了 ${after.get(line)}`)
          assert.deepEqual(torn, [], `${what}，${to}预览，位置与画面没有一起换`)
          const then = await tops()
          if (to.endsWith('关上')) assert.deepEqual(then, at, `${what}，${to}预览，没有回到原处`)
          else assert.ok(Math.abs(then.at(-1) - at.at(-1)) > 100, `${what}，${to}预览，前面多出来的没有让开`)
          if (n === 2) assert.equal(then[0], at[0], `${what}，${to}预览，左侧动了`)
        }
      }

      // 打开一处修改，关上预览：它的框顶不动，而不是视线处的那一行
      await flip()
      await page.locator('.rows .row', { hasText: '批延长开放的分馆' }).click()
      await rest()
      const top = (id) => page.evaluate((id) => {
        const p = document.querySelector('.pane[data-side="new"]')
        const e = p.querySelector(id ? `.boxes path[data-change="${id}"]:not(.rest)` : '.boxes path.open')
        return [e?.dataset.change, e?.getBoundingClientRect().top - p.getBoundingClientRect().top]
      }, id)
      const [id, was] = await top()
      await flip()
      await rest()
      const [, now] = await top(id)
      assert.ok(Math.abs(now - was) < 2, `${what}，打开着的修改从 ${was} 到了 ${now}`)
    }
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('批注一个到处都有的词：在另一份 PDF 里、换了方案、重新打开以后都还是那一处，告诉 Codex 的也是那一行', { timeout: 180000 * slow }, async () => {
  let ui = await launch()
  const sha = () => ui.page.locator('.pane[data-side="new"]').getAttribute('data-sha')
  const changed = (was) => ui.page.waitForFunction((was) => document.querySelector('.pane[data-side="new"]').dataset.sha !== was, was, { timeout: 60000 * slow })
  // 词、所在的几个字、在源文件的哪一行
  const picks = [
    ['noise', 'who dislike noise', 'intro.tex', 4], ['homes', 'by comparing homes', 'intro.tex', 4], ['prices', 'lowers prices by', 'intro.tex', 6],
    ['homes', 'sample to homes', 'results.tex', 2], ['homes', 'bigger for homes', 'results.tex', 19], ['prices', 'decibels, prices', 'results.tex', 19], ['noise', 'adapt to noise', 'results.tex', 19], ['prices', 'home prices', 'results.tex', 24]
  ]
  /** 双击 near 里的 word，写一条批注。 */
  const mark = async (word, near, comment) => {
    const spot = () => ui.page.evaluate(([word, near]) => {
      for (const e of document.querySelectorAll('.pane[data-side="new"] .textLayer span')) {
        const at = e.firstChild?.nodeType === 3 ? e.firstChild.data.indexOf(near) : -1
        if (at < 0) continue
        e.scrollIntoView({ block: 'center' })
        const r = document.createRange()
        r.setStart(e.firstChild, at + near.indexOf(word))
        r.setEnd(e.firstChild, at + near.indexOf(word) + word.length)
        const b = r.getBoundingClientRect()
        return [b.x + b.width / 2, b.y + b.height / 2]
      }
    }, [word, near])
    for (let n = 0; !(await spot()); n++) {
      assert.ok(n < 30, `找不到：${near}`)
      await ui.page.evaluate((n) => (document.querySelector('.pane[data-side="new"]').scrollTop = n * 300), n)
      await ui.page.waitForTimeout(150)
    }
    await ui.page.waitForTimeout(150)
    await ui.page.mouse.dblclick(...(await spot()))
    await ui.page.locator('.composer').waitFor()
    await ui.page.keyboard.type(comment)
    await ui.page.keyboard.press('Enter')
    await ui.page.locator('.composer').waitFor({ state: 'detached' })
  }
  /** 点开每一条，看标记盖着的是哪几个字。 */
  const marked = async () => {
    const out = []
    for (const [i, [word, near]] of picks.entries()) {
      await ui.page.locator('.rows .row', { hasText: `批注${i}号` }).click()
      const under = await ui.page.waitForFunction(() => {
        const r = document.querySelector('.pane[data-side="new"] .notes .on rect')?.getBoundingClientRect()
        if (!r || r.top < 0 || r.bottom > innerHeight) return null
        const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
        for (const e of document.querySelectorAll('.pane[data-side="new"] .textLayer span')) {
          const b = e.getBoundingClientRect()
          if (e.firstChild?.nodeType === 3 && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return { text: e.firstChild.data, at: Math.round(((x - b.left) / b.width) * e.firstChild.data.length) }
        }
        return null
      }).then((h) => h.jsonValue(), () => ({ text: '', at: 0 }))
      const want = under.text.indexOf(near) + near.indexOf(word) + word.length / 2
      out.push(under.text.includes(near) && Math.abs(under.at - want) < 5 ? near : under.text.slice(Math.max(0, under.at - 20), under.at + 20))
      await ui.page.keyboard.press('Escape')
    }
    return out
  }
  const right = picks.map(([, near]) => near)
  try {
    const long = Array.from({ length: 8 }, (_, i) => `In year ${i + 1} the airport added ${i + 3} routes and the city gained ${i + 5} thousand jobs.`).join(' ')
    await ui.note('Airports are important', 'for cities.', `换成 ${long}`)
    await ui.page.locator('.dock .primary').click()
    await ready(ui.page, 2)
    await view(ui.page, 1)
    await ui.page.waitForTimeout(500)
    // 没开预览时，写在上一版的 PDF 上
    for (const [i, [word, near]] of picks.entries()) if (i % 2) await mark(word, near, `批注${i}号`)
    let was = await sha()
    await preview(ui.page)
    await changed(was)
    await ui.page.waitForTimeout(500)
    for (const [i, [word, near]] of picks.entries()) if (!(i % 2)) await mark(word, near, `批注${i}号`)
    await ui.page.locator('.inspector [role=radio]').nth(1).click()
    assert.deepEqual(await marked(), right, '打开预览以后')
    // 换回原文，后面的都往前挪
    was = await sha()
    await ui.page.locator('.inspector [role=radio]').nth(0).click()
    await ui.page.locator('.rows .row').first().click()
    await ui.page.locator('.change-panel .option.original').click()
    await changed(was)
    await ui.page.waitForFunction(() => !document.querySelector('.pane[data-side="new"] .textLayer').textContent.includes('In year'))
    await ui.page.keyboard.press('Escape')
    await ui.page.locator('.inspector [role=radio]').nth(1).click()
    assert.deepEqual(await marked(), right, '换了方案以后')
    await ui.close()
    ui = await reopen(ui)
    await view(ui.page, 1)
    if ((await ui.page.locator('.toolbar [aria-label="预览"]').getAttribute('aria-pressed')) !== 'true') await preview(ui.page)
    await ui.page.waitForTimeout(1000)
    await ui.page.locator('.inspector [role=radio]').nth(1).click()
    assert.deepEqual(await marked(), right, '重新打开以后')
    await ui.page.locator('.dock .primary').click()
    await ready(ui.page, 3)
    const asked = JSON.parse(readFileSync(join(ui.base, 'data/asked.jsonl'), 'utf8').trim().split('\n').at(-1))[0].text
    const told = [...asked.matchAll(/<annotation id="\d+">([\s\S]*?)<\/annotation>/g)].map(([, t]) => [Number(t.match(/批注(\d)号/)[1]), t.match(/source position: sections\/(\S+), around line (\d+)/)?.slice(1).join(' ')])
    assert.deepEqual(told.sort((a, b) => a[0] - b[0]).map((x) => x[1]), picks.map(([, , file, line]) => `${file} ${line}`))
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

test('对照：打开一处修改来回换方案，它在两侧都停在原处', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const sha = () => page.locator('.pane[data-side="new"]').getAttribute('data-sha')
  const changed = (was) => page.waitForFunction((was) => document.querySelector('.pane[data-side="new"]').dataset.sha !== was, was, { timeout: 60000 * slow })
  /** 打开的那处的框，在两侧各有多高。 */
  const frames = () => page.evaluate(() => ['old', 'new'].map((s) => { const p = document.querySelector(`.pane[data-side="${s}"]`); return Math.min(...[...p.querySelectorAll('.boxes path.open')].map((e) => e.getBoundingClientRect().top - p.getBoundingClientRect().top)) }))
  try {
    const long = Array.from({ length: 14 }, (_, i) => `In year ${i + 1} the airport added ${i + 3} routes and the city gained ${i + 5} thousand jobs.`).join(' ')
    await ui.note('Airports are important', 'for cities.', `换成 ${long}`)
    await page.locator('.dock .primary').click()
    await ready(page, 2)
    await view(page, 2)
    let was = await sha()
    await preview(page)
    await changed(was)
    for (const side of ['old', 'new']) {
      await page.locator('.rows .row').first().click()
      await page.waitForTimeout(500)
      if (side === 'new') {
        // 改在右侧点开它
        await page.keyboard.press('Escape')
        const [, y] = await page.evaluate(() => ['old', 'new'].map((s) => { const p = document.querySelector(`.pane[data-side="${s}"]`); return p.querySelector('.boxes path').getBoundingClientRect().top - p.getBoundingClientRect().top }))
        const box = await page.locator('.pane[data-side="new"]').boundingBox()
        await page.mouse.click(box.x + box.width / 2, box.y + y + 20)
        await page.locator('.pane[data-side="new"] .change-panel').waitFor()
        await page.waitForTimeout(300)
      }
      const box = await page.locator(`.pane[data-side="${side}"]`).boundingBox()
      for (const key of ['0', '1', '0', '1']) {
        // 滚过一点再换：不是照原样换回去
        await page.mouse.move(box.x + 6, box.y + box.height / 2)
        await page.mouse.wheel(0, 8)
        await page.waitForTimeout(200)
        const at = await frames()
        assert.ok(Math.abs(at[0] - at[1]) < 2, `两侧的框顶：${at}`)
        was = await sha()
        await page.keyboard.press(key)
        await changed(was)
        await page.waitForTimeout(700)
        const now = await frames()
        assert.ok(now.every((y, i) => Math.abs(y - at[i]) < 2), `在${side === 'old' ? '左' : '右'}侧换成 ${key}，框从 ${at} 到了 ${now}`)
      }
      await page.keyboard.press('Escape')
    }
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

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
    // 列表里的公式也排好了，不是剩下的半截源码
    const formula = page.locator('.inspector .rows .row', { hasText: '公式' })
    assert.ok(await formula.locator('.katex').count())
    assert.doesNotMatch(await formula.locator('.katex-html').first().innerText(), /[_\\]/)
    // 整句删除：划掉整句；只删一个词：只划那个词
    const cut = (id) => page.evaluate((id) => [...document.querySelectorAll(`.pane[data-side="new"] [data-mark="${id}"] .cut`)].reduce((n, e) => n + e.getBoundingClientRect().width, 0), id)
    const [whole, one] = [await cut(of('Airports are important')), await cut(of('Our estimate implies'))]
    assert.ok(whole > 80 && one > 15 && one < 35, `${whole} ${one}`)
    // 新增的字着色，原文仍在
    const patch = `.mark[data-change="${of('The main challenge')}"] .patch`
    assert.equal((await page.locator(`.pane[data-side="new"] ${patch} .add`).allTextContents()).join('').replace(/\s+/g, ' ').trim(), 'In short, the')
    assert.equal((await page.locator(`.pane[data-side="new"] ${patch} .del`).allTextContents()).join('').trim(), 'The')
    // 只改了格式的词直接换成新的样子
    assert.equal((await page.locator(`.pane[data-side="new"] .mark[data-change="${of('The rest of the paper')}"] .patch .add`).allTextContents()).join('').trim(), 'follows')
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
