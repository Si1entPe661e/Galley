// 录演示视频用的画面：在隐藏的窗口里真实操作，动画由这里一格一格往前走，每格截一张。
// 一章开一个应用，几章可以同时录。光标只记下位置，由 film.html 画。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** 静图用的窗口。 */
export const SIZE = [1180, 740]
/** 译文依次换成的语言。 */
const TONGUES = { zh: '简体中文', ja: '日本語', ko: '한국어', de: 'Deutsch', fr: 'Français', es: 'Español' }
// 试录时用 DEMO_DRAFT=1：一秒 10 格、一倍大小
const DRAFT = !!process.env.DEMO_DRAFT
const STEP = 1000 / (DRAFT ? 10 : 30)

/** 打开应用，窗口调到 size；keep 是留在画面里的栏。 */
async function open(scheme, paper, size, keep = '') {
  process.env.DEMO_SCALE = DRAFT ? '1' : '2'
  const { launch } = await import(resolve('test/driver.mjs'))
  const ui = await launch({ fixture: paper, language: 'en', scheme, motion: true, env: { ZHUPI_CODEX: resolve('scripts/demo/codex.mjs'), DEMO_WAIT: '300' } })
  const { page, app } = ui
  page.setDefaultTimeout(15000)
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const [win] = BrowserWindow.getAllWindows()
    win.setMinimumSize(300, 300)
    win.setSize(w, h)
  }, size)
  const hidden = ['.toolbar', '.tools', '.sidebar', '.inspector'].filter((s) => s !== keep)
  await page.addStyleTag({ content: `* { scrollbar-width: none !important; caret-color: transparent !important; } ${hidden} { opacity: 0 !important; }` })
  // 看不见的按钮直接按
  const press = (sel, i = 0) => page.locator(sel).nth(i).evaluate((e) => e.click())
  await press('.sidebar [aria-label="Hide Sidebar"]')
  if (!keep) await press('[aria-label="Hide Inspector"]')
  await page.waitForTimeout(1300)
  return { ui, page, press }
}

/** 一章的录像机：停、走、点、打字，记下每格和光标。 */
async function camera(dir, page, start) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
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
  const frames = [], points = [[0, ...start]], marks = {}, rects = {}
  let now = 0
  let at = start
  const c = { page, dir, frames, points, marks, rects }
  c.now = () => now
  c.snap = async () => {
    const name = `${String(frames.length).padStart(4, '0')}.png`
    await page.screenshot({ path: join(dir, name) })
    frames.push([now, name])
  }
  c.mark = (name) => (marks[name] = now)
  c.rect = async (name, loc) => {
    const b = await loc.boundingBox()
    return (rects[name] = [b.x, b.y, b.width, b.height])
  }
  /** 停留；画面不变。 */
  c.hold = (ms) => (now += ms)
  /** 播放正在进行的动画，直到都停下，或者满了 ms。 */
  c.roll = async (ms) => {
    for (const end = now + ms; now < end; ) {
      const left = await page.evaluate((dt) => window.__step(dt), STEP)
      await c.snap()
      now += STEP
      if (!left && !(await page.evaluate(() => document.getAnimations().length))) return void (now = Math.max(now, end))
    }
  }
  /** 画面以外的变化直接走完，不录。 */
  c.settle = async (ms = 500, done = () => true) => {
    for (let i = 0; i < 4 || !(await page.evaluate(done)); i++) {
      if (i > 60) throw new Error(`${done}`)
      await page.evaluate(() => window.__step(5000))
      await page.waitForTimeout(ms / 4)
    }
  }
  c.move = async (to, ms) => {
    points.push([now, ...at], [now + ms, ...to])
    at = to
    now += ms
    await page.mouse.move(...to)
    await c.roll(STEP * 2)
  }
  c.click = async (loc, ms = 620) => {
    const b = await loc.boundingBox()
    await c.move([b.x + b.width / 2, b.y + b.height / 2], ms)
    now += 90
    marks[`press ${Object.keys(marks).filter((k) => k.startsWith('press')).length}`] = now
    await page.mouse.down()
    await page.mouse.up()
  }
  c.drag = async (a, b, ms, bend = false) => {
    await c.move(a, 760)
    now += 120
    await page.mouse.down()
    const n = Math.round(ms / STEP)
    const t0 = now
    points.push([now, ...a])
    for (let i = 1; i <= n; i++) {
      const k = i / n, e = k * k * (3 - 2 * k)
      const p = [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * (bend ? e ** 1.25 : e)]
      await page.mouse.move(...p)
      now = t0 + (i / n) * ms
      points.push([now, ...p])
      await c.snap()
    }
    at = b
    await page.mouse.up()
  }
  c.type = async (text, pace = 22) => {
    for (const ch of text) {
      await page.keyboard.type(ch)
      await c.roll(STEP)
      now += ch === ' ' ? pace * 2 : pace
    }
  }
  /** 一句话从哪里到哪里。 */
  c.find = (text, end) => page.evaluate(([text, end]) => {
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
  c.gone = () => page.waitForFunction(() => ![...document.querySelectorAll('.composer')].some((e) => !e.closest('.leaving')))
  c.save = (more = {}) => writeFileSync(join(dir, 'take.json'), JSON.stringify({ frames, points, marks, rects, end: now, ...more }))
  return c
}

/** 让这句话停在窗口里这么高的地方。 */
const lift = async (page, text, y) => {
  await page.evaluate(([text, y]) => {
    const s = [...document.querySelectorAll('.pane .textLayer span')].find((x) => x.textContent.includes(text))
    s.closest('.pane').scrollTop += s.getBoundingClientRect().top - y
  }, [text, y])
  await page.waitForTimeout(700)
}
const ink = (press, name) => press(`.tools [data-ink="${name}"]`)
/** 框出表 1 的两个角。 */
const table = (page) => page.evaluate(() => {
  const at = (t) => [...document.querySelectorAll('.pane .textLayer span')].find((x) => x.textContent.includes(t)).getBoundingClientRect()
  const [a, b] = [at('Table 1: '), at('Observations')]
  return [[a.left - 14, a.top - 8], [a.right + 14, b.bottom + 12]]
})

const chapters = {
  /** 标两句，各写几个字。 */
  async mark(dir, scheme, paper) {
    const { ui, page, press } = await open(scheme, paper, [868, 1060])
    await ink(press, 'orange')
    const c = await camera(dir, page, [470, 700])
    await c.rect('page', page.locator('.pane .page').first())
    await c.rect('title', page.locator('.pane .textLayer span').first())
    // 打印稿上手写的几处要知道句子在哪里
    c.rects.words = {}
    for (const [name, from, to] of [['abstract', 'It is very important', 'already noisy.'], ['people', 'A lot of people', '2011].'], ['think', 'We think that', 'is maybe']]) c.rects.words[name] = [await c.find(from, false), await c.find(to, true)]
    await c.snap()
    c.hold(700)
    for (const [name, from, to, text, draws] of [['one', 'It is very important', 'already noisy.', 'Cut the throat-clearing', 1], ['two', 'A lot of people', '2011].', 'Say this in half the words', 3]]) {
      c.mark(`${name} go`)
      await c.drag(await c.find(from, false), await c.find(to, true), 860)
      await page.locator('.composer').waitFor()
      c.mark(`${name} open`)
      await c.roll(520)
      await c.rect(name, page.locator('.composer'))
      await c.type(text)
      c.hold(260)
      for (let i = 1; i < draws; i++) {
        await c.click(page.locator('.composer .stepper button').last(), i === 1 ? 520 : 40)
        await c.roll(260)
      }
      if (draws > 1) c.hold(240)
      await page.keyboard.press('Enter')
      await c.gone()
      await c.roll(620)
      c.hold(180)
    }
    c.save({ size: [868, 1060] })
    return ui
  },

  /** 三处绿的归成一组，只写一句。 */
  async group(dir, scheme, paper) {
    const size = [1180, 1000]
    const { ui, page, press } = await open(scheme, paper, size, '.inspector')
    await ink(press, 'green')
    for (const [from, to] of [['Airports are important', 'for cities.'], ['The main challenge', 'not randomly assigned.'], ['We think that', 'is maybe']]) await ui.note(from, to, '')
    await page.locator('.pane').evaluate((p) => (p.scrollTop = 0))
    await page.mouse.move(520, 960)
    await page.waitForTimeout(900)
    const c = await camera(dir, page, [560, 760])
    await c.rect('page', page.locator('.pane .page').first())
    await c.rect('inspector', page.locator('.inspector'))
    await c.snap()
    c.hold(700)
    c.mark('go')
    await c.click(page.locator('.dock .pill', { hasText: 'Group' }), 900)
    await c.roll(620)
    c.mark('green')
    await c.click(page.locator('.kinds [data-ink=green]'), 620)
    await c.roll(520)
    c.hold(150)
    await c.click(page.locator('.dock input'), 420)
    await c.type('Tone', 16)
    await page.keyboard.press('Tab')
    await page.locator('.dock textarea').first().focus()
    c.hold(120)
    c.mark('ask')
    await c.type('Plain and sure of itself, like the abstract', 14)
    c.hold(260)
    await c.click(page.locator('.dock .actions .primary'), 560)
    await page.locator('.groups li').waitFor()
    c.mark('grouped')
    await c.roll(900)
    c.hold(900)
    c.save({ size })
    return ui
  },

  /** 批注里用 @ 叫来一个 Skill。 */
  async skill(dir, scheme, paper) {
    const size = [868, 900]
    const { ui, page, press } = await open(scheme, paper, size)
    await ink(press, 'purple')
    await lift(page, 'This pattern is consistent', 250)
    const c = await camera(dir, page, [560, 640])
    await c.rect('page', page.locator('.pane .page').nth(1))
    await c.snap()
    c.hold(500)
    c.mark('go')
    await c.drag(await c.find('This pattern is consistent', false), await c.find('noisy neighborhoods.', true), 900)
    await page.locator('.composer').waitFor()
    c.mark('open')
    await c.roll(520)
    await c.rect('composer', page.locator('.composer'))
    await c.type('Rewrite with ')
    await page.keyboard.type('@')
    await page.locator('.mention [role=option]').first().waitFor()
    await page.waitForTimeout(250)
    c.mark('at')
    await c.roll(420)
    await c.rect('menu', page.locator('.mention'))
    c.hold(500)
    await c.type('hum', 90)
    c.hold(380)
    await page.keyboard.press('Enter')
    c.mark('picked')
    await c.roll(420)
    c.hold(1100)
    c.save({ size })
    return ui
  },

  /** 框一张表，说一句；再看改好的。 */
  async table(dir, scheme, paper) {
    const size = [868, 900]
    const { ui, page, press } = await open(scheme, paper, size)
    await ink(press, 'orange')
    await press('.tools [aria-label="Area"]')
    await lift(page, 'Table 1: ', 330)
    const c = await camera(dir, page, [640, 760])
    await c.rect('page', page.locator('.pane .page').nth(1))
    const [a, b] = await table(page)
    c.rects.table = [...a, b[0] - a[0], b[1] - a[1]]
    await c.snap()
    c.hold(500)
    c.mark('go')
    await c.drag(a, b, 820, true)
    await page.locator('.composer').waitFor()
    c.mark('open')
    await c.roll(520)
    await c.rect('composer', page.locator('.composer'))
    await c.type('Add significance stars')
    c.hold(300)
    await page.keyboard.press('Enter')
    await c.gone()
    await c.roll(620)
    c.hold(200)
    c.mark('sent')
    await page.mouse.move(760, 880)
    await press('.dock .primary')
    await c.settle(800, () => document.querySelectorAll('.toolbar .center [role=radio]:enabled').length > 2 && !document.querySelector('.toolbar .spinner, .dock .spinner'))
    await press('.toolbar .center [role=radio]', 1)
    await c.settle(1200, () => document.querySelectorAll('.boxes path[data-change]').length > 0)
    await lift(page, 'Figure 1: ', 330 - 56)
    c.mark('after')
    await c.snap()
    c.hold(2600)
    c.mark('end')
    c.save({ size })
    return ui
  },

  /** 全部交出去以后：改在原处，挑一种说法，再看它在各种语言里。 */
  async after(dir, scheme, paper) {
    const size = [868, 1060]
    const { ui, page, press } = await open(scheme, paper, size)
    await ink(press, 'orange')
    await ui.note('It is very important', 'already noisy.', 'Cut the throat-clearing')
    await ui.note('A lot of people', 'in the literature', 'Say this in half the words', 3)
    await ui.note('We think that', 'is maybe', 'Too hedgy')
    await page.locator('.pane').evaluate((p) => (p.scrollTop = 0))
    const c = await camera(dir, page, [470, 700])
    await page.mouse.move(470, 1050)
    await press('.dock .primary')
    await c.settle(800, () => document.querySelectorAll('.toolbar .center [role=radio]:enabled').length > 2 && !document.querySelector('.toolbar .spinner, .dock .spinner'))
    await c.rect('page', page.locator('.pane .page').first())
    await c.rect('title', page.locator('.pane .textLayer span').first())
    await c.snap()
    c.hold(200)
    await press('.toolbar .center [role=radio]', 1)
    await c.settle(1200, () => document.querySelectorAll('.boxes path[data-change]').length > 1)
    c.mark('after')
    await c.snap()
    c.hold(1500)
    c.mark('open go')
    await c.click(page.locator('.boxes path[data-change]').nth(1), 900)
    await page.locator('.change-panel').waitFor()
    c.mark('open')
    await c.roll(900)
    await c.rect('panel', page.locator('.change-panel'))
    c.hold(700)
    await c.click(page.locator('.option').nth(3), 900)
    c.mark('chosen')
    await c.roll(500)
    await page.waitForTimeout(600)
    await c.snap()
    c.hold(700)
    await page.keyboard.press('Escape')
    c.mark('close')
    await c.roll(500)
    c.hold(300)
    c.points.push([c.now(), ...c.points.at(-1).slice(1)])

    // 改好的样子，和它在各种语言里
    await page.evaluate(() => (window.__free = true))
    await page.mouse.move(470, size[1] - 8)
    await press('.toolbar [aria-label="Preview"]')
    await page.waitForFunction(() => !document.querySelector('.toolbar .spinner, .boxes path'))
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(dir, 'clean.png') })
    /** 第一页上每行字的上下边。 */
    const lines = () => page.locator('.pane .page').first().locator('.textLayer span').evaluateAll((all) => all.filter((s) => s.textContent.trim()).map((s) => [s.getBoundingClientRect().top, s.getBoundingClientRect().bottom]))
    const was = await lines()
    const opened = {}
    for (const [native, label] of Object.entries(TONGUES)) {
      await press('.account')
      await page.getByRole('tab', { name: 'General' }).click()
      await page.getByLabel('Native language').selectOption({ label })
      await page.keyboard.press('Escape')
      await page.locator('.settings').waitFor({ state: 'detached' })
      if (native === 'zh') {
        await press('.toolbar .translate')
        await press('.menu > [role=menuitemradio] >> nth=1')
      }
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
    c.save({ size, opened, tongues: TONGUES })
    return ui
  }
}
export const CHAPTERS = Object.keys(chapters)

export async function take(dir, scheme, paper, name) {
  const ui = await chapters[name](join(dir, name), scheme, paper)
  if (ui.errors.length) console.error(name, ui.errors)
  await ui.close()
}
if (process.argv[1].endsWith('take.mjs') && process.argv[2]) {
  const [dir, scheme, paper, name] = process.argv.slice(2)
  const t = Date.now()
  await take(resolve(dir), scheme, resolve(paper), name)
  console.log(scheme, name, `${((Date.now() - t) / 1000).toFixed(0)}s`)
}
