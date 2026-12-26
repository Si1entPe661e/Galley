// 录演示视频用的画面：在隐藏的窗口里真实操作一遍，动画由这里一格一格往前走，每格截一张。
// 只录纸面，工具栏和两侧的栏不进画面；光标只记下位置，由 film.html 画。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** 静图用的窗口。 */
export const SIZE = [1180, 740]
/** 录视频用的窗口：正好放下一页的宽。 */
const FRAME = [868, 1060]
/** 译文依次换成的语言。 */
const TONGUES = { zh: '简体中文', ja: '日本語', ko: '한국어', de: 'Deutsch', fr: 'Français', es: 'Español' }
// 试录时用 DEMO_DRAFT=1：一秒 10 格、一倍大小
const DRAFT = !!process.env.DEMO_DRAFT
const STEP = 1000 / (DRAFT ? 10 : 30)

export async function take(dir, scheme, paper) {
  process.env.DEMO_SCALE = DRAFT ? '1' : '2'
  const { launch } = await import(resolve('test/driver.mjs'))
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const ui = await launch({ fixture: paper, language: 'en', scheme, motion: true, env: { ZHUPI_CODEX: resolve('scripts/demo/codex.mjs'), DEMO_WAIT: '300' } })
  const { page, app } = ui
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const [win] = BrowserWindow.getAllWindows()
    win.setMinimumSize(300, 300)
    win.setSize(w, h)
  }, FRAME)
  await page.addStyleTag({ content: '* { scrollbar-width: none !important; caret-color: transparent !important; } .toolbar, .tools, .sidebar, .inspector { opacity: 0 !important; }' })
  // 看不见的按钮直接按
  const press = (sel, i = 0) => page.locator(sel).nth(i).evaluate((e) => e.click())
  await press('.sidebar [aria-label="Hide Sidebar"]')
  await press('[aria-label="Hide Inspector"]')
  await press('.tools [data-ink="orange"]')
  await page.waitForTimeout(1500)

  // 新出现的动画先停在开头，之后只由 roll 往前走
  await page.evaluate(() => {
    const seen = new WeakSet()
    const hold = () => {
      if (window.__free) return
      for (const a of document.getAnimations()) if (!seen.has(a)) (seen.add(a), a.pause(), (a.currentTime = 0))
      requestAnimationFrame(hold)
    }
    hold()
    window.__step = (dt) => {
      let left = 0
      for (const a of document.getAnimations()) {
        if (!seen.has(a)) (seen.add(a), a.pause(), (a.currentTime = 0))
        const end = a.effect.getComputedTiming().endTime
        const t = Number(a.currentTime) + dt
        if (t >= end) a.finish()
        else ((a.currentTime = t), end < Infinity && left++)
      }
      return left
    }
  })

  const frames = [], points = [], marks = {}, rects = {}
  let now = 0
  let at = [470, 700]
  points.push([0, ...at])
  const snap = async (name = `${String(frames.length).padStart(4, '0')}.png`) => {
    await page.screenshot({ path: join(dir, name) })
    frames.push([now, name])
  }
  const mark = (name) => (marks[name] = now)
  const rect = async (name, loc) => {
    const b = await loc.boundingBox()
    rects[name] = [b.x, b.y, b.width, b.height]
  }
  /** 停留；画面不变。 */
  const hold = (ms) => (now += ms)
  /** 播放正在进行的动画，直到都停下，或者满了 ms。 */
  const roll = async (ms) => {
    for (const end = now + ms; now < end; ) {
      const left = await page.evaluate((dt) => window.__step(dt), STEP)
      await snap()
      now += STEP
      if (!left && !(await page.evaluate(() => document.getAnimations().length))) return void (now = Math.max(now, end))
    }
  }
  /** 画面以外的变化直接走完，不录。 */
  const settle = async (ms = 500, done = () => true) => {
    for (let i = 0; i < 4 || !(await page.evaluate(done)); i++) {
      if (i > 60) throw new Error(`${done}`)
      await page.evaluate(() => window.__step(5000))
      await page.waitForTimeout(ms / 4)
    }
  }
  const move = async (to, ms) => {
    points.push([now, ...at], [now + ms, ...to])
    at = to
    now += ms
    await page.mouse.move(...to)
    await roll(STEP * 2)
  }
  const click = async (loc, ms = 620) => {
    const b = await loc.boundingBox()
    await move([b.x + b.width / 2, b.y + b.height / 2], ms)
    hold(90)
    marks[`press ${Object.keys(marks).filter((k) => k.startsWith('press')).length}`] = now
    await page.mouse.down()
    await page.mouse.up()
  }
  const find = (text, end) => page.evaluate(([text, end]) => {
    for (const s of document.querySelectorAll('.pane .textLayer span')) {
      const node = s.firstChild, i = node?.nodeType === 3 ? node.data.indexOf(text) : -1
      if (i < 0) continue
      const r = document.createRange()
      r.setStart(node, end ? i + text.length - 1 : i)
      r.setEnd(node, end ? i + text.length : i + 1)
      const b = r.getBoundingClientRect()
      return [end ? b.right - 1 : b.left + 1, b.top + b.height / 2]
    }
  }, [text, end])
  const note = async (name, from, to, text, draws = 1) => {
    const [a, b] = [await find(from, false), await find(to, true)]
    mark(`${name} go`)
    await move(a, 760)
    hold(120)
    await page.mouse.down()
    const n = DRAFT ? 6 : 26
    const t0 = now
    points.push([now, ...a])
    for (let i = 1; i <= n; i++) {
      const k = i / n, e = k * k * (3 - 2 * k)
      const p = [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e]
      await page.mouse.move(...p)
      now = t0 + (i / n) * 860
      points.push([now, ...p])
      await snap()
    }
    at = b
    await page.mouse.up()
    await page.locator('.composer').waitFor()
    mark(`${name} open`)
    await roll(520)
    await rect(name, page.locator('.composer'))
    mark(`${name} type`)
    for (const c of text) {
      await page.keyboard.type(c)
      await roll(STEP)
      hold(c === ' ' ? 46 : 22)
    }
    hold(260)
    for (let i = 1; i < draws; i++) {
      await click(page.locator('.composer .stepper button').last(), i === 1 ? 520 : 40)
      await roll(260)
    }
    if (draws > 1) hold(240)
    mark(`${name} done`)
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => ![...document.querySelectorAll('.composer')].some((e) => !e.closest('.leaving')))
    await roll(620)
    hold(180)
  }

  page.setDefaultTimeout(9000)
  await rect('page', page.locator('.pane .page').first())
  await rect('title', page.locator('.pane .textLayer span').first())
  await snap()
  hold(1600)
  await note('one', 'It is very important', 'already noisy.', 'Cut the throat-clearing')
  await note('two', 'A lot of people', '2011].', 'Say this in half the words', 3)
  mark('marked')
  await page.mouse.move(at[0], FRAME[1] - 8)
  await settle()
  await snap()
  hold(400)

  // 交出去，等改好，换到修改后；中间不录
  await press('.dock .primary')
  await settle(800, () => document.querySelectorAll('.toolbar .center [role=radio]:enabled').length > 2 && !document.querySelector('.toolbar .spinner, .dock .spinner'))
  await press('.toolbar .center [role=radio]', 1)
  await settle(1200, () => document.querySelectorAll('.boxes path[data-change]').length > 1)
  mark('after')
  await snap()
  hold(1500)

  mark('open go')
  await click(page.locator('.boxes path[data-change]').last(), 900)
  await page.locator('.change-panel').waitFor()
  mark('open')
  await roll(900)
  await rect('panel', page.locator('.change-panel'))
  hold(700)
  await click(page.locator('.option').nth(3), 900)
  mark('chosen')
  await roll(500)
  await page.waitForTimeout(600)
  await snap()
  hold(700)
  await page.keyboard.press('Escape')
  mark('close')
  await roll(500)
  hold(300)
  points.push([now, ...at])
  mark('end')

  // 改好的样子，和它在各种语言里
  await page.evaluate(() => (window.__free = true))
  await page.mouse.move(at[0], FRAME[1] - 8)
  await press('.toolbar [aria-label="Preview"]')
  await page.waitForFunction(() => !document.querySelector('.toolbar .spinner, .boxes path'))
  await page.waitForTimeout(1200)
  await page.screenshot({ path: join(dir, 'clean.png') })
  /** 第一页上每行字的上下边。 */
  const lines = () => page.locator('.pane .page').first().locator('.textLayer span').evaluateAll((all) => all.filter((s) => s.textContent.trim()).map((s) => [s.getBoundingClientRect().top, s.getBoundingClientRect().bottom]))
  const was = await lines()
  await app.evaluate(({ Menu }) => (Menu.prototype.popup = function ({ callback } = {}) { this.items.filter((x) => x.type !== 'separator')[1].click(); callback?.() }))
  const opened = {}
  for (const [native, label] of Object.entries(TONGUES)) {
    await press('.account')
    await page.getByRole('tab', { name: 'General' }).click()
    await page.getByLabel('Native language').selectOption({ label })
    await page.keyboard.press('Escape')
    await page.locator('.settings').waitFor({ state: 'detached' })
    if (native === 'zh') await press('.toolbar .translate')
    await page.waitForFunction((l) => { const all = [...document.querySelectorAll('.page:first-child .told:not(.bench)')]; return all.length > 6 && all.every((e) => e.lang.startsWith(l) && !e.matches('.waiting')) }, native)
    await page.waitForTimeout(700)
    await page.screenshot({ path: join(dir, `${native}.png`) })
    // 页面在哪些地方分开、各让出多高
    const is = await lines()
    const told = await page.locator('.pane .page').first().locator('.told:not(.bench)').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().top))
    opened[native] = told.sort((a, b) => a - b).map((top) => {
      const above = was.map((l, i) => [is[i][1], is[i][0] - l[0]]).filter(([b]) => b <= top + 4).sort((a, b) => a[0] - b[0]).at(-1)
      const below = was.map((l, i) => [is[i][0], is[i][0] - l[0]]).filter(([t]) => t > top + 4).sort((a, b) => a[0] - b[0])[0]
      return [top - above[1], (below?.[1] ?? above[1]) - above[1]]
    })
  }
  if (ui.errors.length) console.error(ui.errors)
  await ui.close()
  writeFileSync(join(dir, 'take.json'), JSON.stringify({ size: FRAME, frames, points, marks, rects, end: now, opened, tongues: TONGUES }))
  console.log(scheme, frames.length, `${(now / 1000).toFixed(1)}s`)
}
if (process.argv[1].endsWith('take.mjs') && process.argv[2]) await take(resolve(process.argv[2]), process.argv[3] ?? 'light', resolve(process.argv[4]))
