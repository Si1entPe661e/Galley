// 录演示视频用的画面：在隐藏的窗口里真实操作一遍，动画由这里一格一格往前走，每格截一张。
// 光标不画进画面，只记下位置，由 film.html 画；camera 需要的位置也记下来。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const SIZE = [1180, 740]
// 试录时用 DEMO_DRAFT=1：一秒 12 格、一倍大小，一分钟内录完
const DRAFT = !!process.env.DEMO_DRAFT
const STEP = 1000 / (DRAFT ? 12 : 60)

export async function take(dir, scheme, paper) {
  process.env.DEMO_SCALE = DRAFT ? '1' : '3'
  const { launch } = await import(resolve('test/driver.mjs'))
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const ui = await launch({ fixture: paper, language: 'en', scheme, motion: true, env: { ZHUPI_CODEX: resolve('scripts/demo/codex.mjs'), DEMO_WAIT: DRAFT ? '1600' : '7000' } })
  const { page } = ui
  await ui.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), SIZE)
  await page.addStyleTag({ content: '* { scrollbar-width: none !important; caret-color: transparent !important; }' })
  await page.locator('[aria-label="Hide Sidebar"]').click()
  await page.locator('.tools [data-ink="orange"]').click()
  await page.waitForTimeout(1500)

  // 新出现的动画先停在开头，之后只由 step 往前走
  await page.evaluate(() => {
    const seen = new WeakSet()
    const hold = () => {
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
  let at = [560, 520]
  points.push([0, ...at])
  const snap = async () => {
    const f = `${String(frames.length).padStart(4, '0')}.png`
    await page.screenshot({ path: join(dir, f) })
    frames.push([now, f])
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
  /** 一直播到 done；至少 ms。 */
  const until = async (done, ms) => {
    for (const from = now; now - from < ms || !(await done()); ) await roll(STEP)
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
      now = t0 + (i / n) * 760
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
      hold(c === ' ' ? 58 : 34)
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

  await snap()
  hold(1600)
  await note('one', 'It is very important', 'already noisy.', 'Cut the throat-clearing')
  await note('two', 'A lot of people', '2011].', 'Say this in half the words', 3)

  mark('submit go')
  await rect('dock', page.locator('.dock'))
  await click(page.locator('.dock .primary'), 820)
  mark('submit')
  const idle = () => page.evaluate(() => !document.querySelector('.toolbar .spinner, .dock .spinner, .panes .spinner') && document.querySelectorAll('.rows .row .dot, .rows .row .ring').length > 1)
  await until(idle, 1500)
  mark('back')
  await roll(500)
  hold(200)
  await click(page.locator('.toolbar [role=radio]').nth(1), 640)
  mark('after')
  await roll(900)
  await page.waitForTimeout(800)
  await snap()
  await rect('page', page.locator('.pane .page').first())
  hold(1500)

  mark('open go')
  await click(page.locator('.rows .row').nth(1), 700)
  await page.locator('.change-panel').waitFor()
  mark('open')
  await roll(900)
  await rect('panel', page.locator('.change-panel'))
  hold(700)
  await click(page.locator('.option').nth(2), 520)
  mark('second')
  await roll(500)
  await page.waitForTimeout(600)
  await snap()
  hold(700)
  await click(page.locator('.option').nth(3), 420)
  mark('third')
  await roll(500)
  await page.waitForTimeout(600)
  await snap()
  hold(900)
  await page.keyboard.press('Escape')
  mark('close')
  await roll(500)
  hold(300)
  await click(page.locator('.toolbar [aria-label="Preview"]'), 620)
  mark('preview')
  await until(() => page.evaluate(() => !document.querySelector('.toolbar .spinner')), 200)
  await roll(900)
  await page.waitForTimeout(600)
  await snap()
  points.push([now, ...at])
  hold(1200)
  mark('end')
  // 同一画面换成另一种深浅
  await page.emulateMedia({ colorScheme: scheme === 'light' ? 'dark' : 'light' })
  await page.waitForTimeout(1500)
  await page.evaluate(() => window.__step(5000))
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(dir, 'other.png') })
  if (ui.errors.length) console.error(ui.errors)
  await ui.close()
  writeFileSync(join(dir, 'take.json'), JSON.stringify({ size: SIZE, frames, points, marks, rects, end: now }))
  console.log(scheme, frames.length, `${(now / 1000).toFixed(1)}s`)
}
if (process.argv[1].endsWith('take.mjs') && process.argv[2]) await take(resolve(process.argv[2]), process.argv[3] ?? 'light', resolve(process.argv[4]))
