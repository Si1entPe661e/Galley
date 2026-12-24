// 重录主页的图片：node scripts/demo/make.mjs [film-light] [film-dark] [stills] [banner]，不写就全部重录。
// 操作的是刚构建的应用，窗口不显示；需要 ffmpeg、webp、ImageMagick 和 Chrome。
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { setPriority, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

setPriority(10)
const [one, ...rest] = process.argv.slice(2)
const out = resolve('docs/images')
const tmp = process.env.DEMO_TMP ? resolve(process.env.DEMO_TMP) : mkdtempSync(join(tmpdir(), 'galley-demo-'))
mkdirSync(tmp, { recursive: true })
const run = (cmd, ...args) => execFileSync(cmd, args.map(String), { stdio: ['ignore', 'ignore', 'inherit'] })
const SCHEMES = ['light', 'dark']

const { launch } = await import(resolve('test/driver.mjs'))
const paper = join(tmp, 'airport-noise')
if (!existsSync(paper)) cpSync('test/fixtures/paper', paper, { recursive: true, filter: (f) => !/\/\._/.test(f) })

async function open(scheme, width, height) {
  const ui = await launch({ fixture: paper, language: 'en', scheme, env: { ZHUPI_CODEX: resolve('scripts/demo/codex.mjs') } })
  await ui.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, height])
  await ui.page.addStyleTag({ content: '* { scrollbar-width: none !important; }' })
  await ui.page.waitForTimeout(700)
  return ui
}

const compiled = (page, n) => page.waitForFunction((n) => document.querySelectorAll('.tree circle.ready').length === n && !document.querySelector('.toolbar .spinner, .dock .spinner'), n, { timeout: 60000 })

/** 给截图加上窗口按钮和圆角。 */
function frame(width, height, scheme) {
  const [mask, over] = ['mask', 'over'].map((n) => join(tmp, `${n}-${width}-${scheme}.png`))
  const line = scheme === 'dark' ? 'rgba(255,255,255,0.20)' : 'rgba(0,0,0,0.13)'
  const light = (x, color) => ['-fill', color, '-draw', `circle ${x},64 ${x},52`]
  run('magick', '-size', `${width}x${height}`, 'xc:black', '-fill', 'white', '-draw', `roundrectangle 0,0 ${width - 1},${height - 1} 52,52`, '-colorspace', 'gray', mask)
  run('magick', '-size', `${width}x${height}`, 'xc:none', '-stroke', 'none', ...light(60, '#ff5f57'), ...light(100, '#febc2e'), ...light(140, '#28c840'), '-fill', 'none', '-stroke', line, '-strokewidth', 2, '-draw', `roundrectangle 1,1 ${width - 2},${height - 2} 51,51`, over)
  return { mask, over }
}
const framed = (shot, scheme, png) => {
  const { mask, over } = frame(2560, 1600, scheme)
  run('magick', shot, over, '-composite', mask, '-alpha', 'off', '-compose', 'CopyOpacity', '-composite', png)
}
const webp = (png, name, width, quality = 90) => {
  run('cwebp', '-quiet', '-q', quality, '-alpha_q', 100, '-resize', width, 0, png, '-o', join(out, `${name}.webp`))
  console.log(`${name}.webp`, `${Math.round(statSync(join(out, `${name}.webp`)).size / 1024)} KB`)
}

/** 动图：真实操作逐帧截取，每帧记下停留多久。 */
async function film(scheme) {
  const dir = join(tmp, `film-${scheme}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  const ui = await open(scheme, 1080, 700)
  const { page } = ui
  await page.locator('[aria-label="Hide Sidebar"]').click()
  await page.waitForTimeout(900)
  let at = [620, 560]
  await page.evaluate(([x, y]) => {
    const c = Object.assign(document.createElement('div'), { id: 'cursor' })
    c.style.cssText = `position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483647;pointer-events:none;transform:translate(${x}px,${y}px)`
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M4 2 L4 17.2 L7.9 13.6 L10.4 19.3 L13 18.2 L10.5 12.6 L15.8 12.6 Z" fill="#000" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>'
    document.body.append(c)
  }, at)
  const frames = []
  const snap = async (ms) => {
    const f = `f${String(frames.length).padStart(4, '0')}.png`
    await page.screenshot({ path: join(dir, f) })
    frames.push([f, ms])
  }
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)
  const glide = async ([x, y], steps = 8, ms = 40) => {
    const [x0, y0] = at
    for (let i = 1; i <= steps; i++) {
      const k = ease(i / steps)
      const p = [x0 + (x - x0) * k, y0 + (y - y0) * k]
      await page.mouse.move(...p)
      await page.evaluate(([x, y]) => (document.getElementById('cursor').style.transform = `translate(${x - 4}px,${y - 2}px)`), p)
      await snap(ms)
    }
    at = [x, y]
  }
  // 过渡动画按真实速度连拍
  const roll = async (ms) => {
    const end = Date.now() + ms
    for (let last = Date.now(); Date.now() < end; ) {
      await snap(0)
      const t = Date.now()
      frames.at(-1)[1] = Math.max(30, Math.min(110, t - last))
      last = t
    }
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
  const click = async (loc, steps) => {
    const b = await loc.boundingBox()
    await glide([b.x + b.width / 2, b.y + b.height / 2], steps)
    await page.mouse.down()
    await page.mouse.up()
  }
  const note = async (from, to, text, draws = 1) => {
    await glide(await find(from, false), 9)
    await page.mouse.down()
    await glide(await find(to, true), 9, 45)
    await page.mouse.up()
    await page.locator('.composer').waitFor()
    await roll(380)
    for (let i = 0; i < text.length; i += 2) {
      await page.keyboard.type(text.slice(i, i + 2))
      await snap(62)
    }
    await snap(220)
    for (let i = 1; i < draws; i++) {
      await click(page.locator('.composer .stepper button').last(), i === 1 ? 7 : 1)
      await snap(230)
    }
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })
    await roll(320)
    await snap(350)
  }
  await snap(900)
  await note('It is very important', 'quiet', 'Cut the throat-clearing')
  await note('A lot of people', 'are exposed', 'Say this in half the words', 3)
  await click(page.locator('.dock .primary'), 10)
  await roll(1100)
  await page.locator('.rows .row .dot').first().waitFor({ timeout: 60000 })
  await page.waitForFunction(() => !document.querySelector('.toolbar .spinner, .dock .spinner'), null, { timeout: 60000 })
  await roll(500)
  await snap(500)
  await click(page.locator('.toolbar [role=radio]').nth(1), 9)
  await roll(700)
  await snap(900)
  await click(page.locator('.rows .row').nth(1), 9)
  await page.locator('.change-panel').waitFor()
  await roll(600)
  await snap(700)
  await click(page.locator('.option').nth(2), 8)
  await roll(700)
  await snap(900)
  await click(page.locator('.option').nth(3), 5)
  await roll(900)
  await snap(1000)
  await page.keyboard.press('Escape')
  await roll(300)
  await snap(500)
  await click(page.locator('.toolbar [aria-label="Preview"]'), 9)
  await roll(900)
  await snap(2600)
  if (ui.errors.length) console.error(scheme, ui.errors)
  await ui.close()

  const { mask, over } = frame(2160, 1400, scheme)
  run('ffmpeg', '-v', 'error', '-y', '-i', join(dir, 'f%04d.png'), '-loop', 1, '-i', over, '-loop', 1, '-i', mask, '-filter_complex', '[0][1]overlay=shortest=1,format=rgba[a];[2]format=gray[b];[a][b]alphamerge=shortest=1,scale=1440:-1:flags=lanczos', join(dir, 'g%04d.png'))
  const made = readdirSync(dir).filter((f) => f.startsWith('g')).sort()
  const file = join(out, `demo-${scheme}.webp`)
  run('img2webp', '-loop', 0, '-lossy', '-q', 82, '-m', 4, ...frames.flatMap(([, ms], i) => ['-d', ms, join(dir, made[i])]), '-o', file)
  console.log(`demo-${scheme}.webp`, `${frames.length} 帧`, `${(frames.reduce((s, f) => s + f[1], 0) / 1000).toFixed(1)} 秒`, `${Math.round(statSync(file).size / 1024)} KB`)
}

/** 静图：选方案、比较两个版本、各种主题。 */
async function stills() {
  const ui = await open('light', 1280, 800)
  const { page } = ui
  const both = async (name) => {
    for (const scheme of SCHEMES) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.waitForTimeout(1200)
      await page.screenshot({ path: join(tmp, `${name}-${scheme}.png`) })
      framed(join(tmp, `${name}-${scheme}.png`), scheme, join(tmp, `${name}-${scheme}-framed.png`))
    }
    await page.emulateMedia({ colorScheme: 'light' })
  }
  const version = (n) => page.locator('.tree li', { hasText: n })
  await page.locator('.foot .ring').waitFor()

  await ui.note('It is very important', 'quiet', 'Cut the throat-clearing')
  await ui.note('A lot of people', 'are exposed', 'Say this in half the words', 3)
  await ui.note('Our estimate', 'in average exposure', 'Does 0.61 square with Table 1?')
  await ui.note('We think that', 'is maybe', 'Too hedgy')
  await page.locator('.dock .primary').click()
  await compiled(page, 2)
  await page.locator('[aria-label="Hide Sidebar"]').click()
  await page.waitForTimeout(700)
  await page.locator('.rows .row').nth(1).click()
  await page.locator('.change-panel').waitFor()
  await both('options')
  await page.keyboard.press('Escape')
  await page.locator('[aria-label="Show Sidebar"]').click()
  await page.waitForTimeout(700)

  await version('Original').locator('button').first().click()
  await ui.note('It is very important', 'quiet', 'Shorter')
  await ui.note('Households who dislike', 'dislike', 'Tighten')
  await ui.note('The rest of the paper', 'as follows', 'Drop the roadmap')
  await page.locator('.dock .primary').click()
  await compiled(page, 3)

  // 主题：同一画面换四种配色
  await version('Version 2').locator('button').first().click()
  await page.locator('.toolbar .center [role=radio]').nth(1).click()
  const themes = [['Tokyo Night', 'dark'], ['Nord', 'dark'], ['Rosé Pine', 'light'], ['Gruvbox', 'light']]
  const dress = async (name) => {
    await page.locator('.account').click()
    await page.getByRole('tab', { name: 'Appearance' }).click()
    await page.getByRole('radio', { name }).click()
    await page.keyboard.press('Escape')
    await page.locator('.settings').waitFor({ state: 'detached' })
    await page.evaluate(() => document.activeElement?.blur())
  }
  for (const [i, [name, scheme]] of themes.entries()) {
    await dress(name)
    await page.emulateMedia({ colorScheme: scheme })
    await page.mouse.move(700, 790)
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(tmp, `theme-${i}.png`) })
  }
  await dress('Galley')
  await page.emulateMedia({ colorScheme: 'light' })

  await version('Version 3').locator('button').first().click()
  await version('Version 2').hover()
  await version('Version 2').locator('.tick').click()
  await page.locator('.picked .pill').click()
  await page.locator('.legend').waitFor()
  await page.locator('.toolbar .center [role=radio]').nth(1).click()
  await page.waitForFunction(() => document.querySelectorAll('.pane .boxes path').length > 2)
  await page.mouse.move(700, 700)
  await both('compare')
  for (const scheme of SCHEMES) webp(join(tmp, `compare-${scheme}-framed.png`), `compare-${scheme}`, 1800)
  if (ui.errors.length) console.error(ui.errors)
  await ui.close()
}

/** 横幅和主题拼图，由 banner.html 排版。 */
async function banner() {
  const need = ['options-light-framed.png', 'options-dark-framed.png', 'theme-0.png']
  if (need.some((f) => !existsSync(join(tmp, f)))) throw new Error('先录 stills，并用 DEMO_TMP 指定同一个临时文件夹')
  const face = spawnSync('kpsewhich', ['lmroman17-regular.otf']).stdout.toString().trim()
  cpSync('scripts/demo/banner.html', join(tmp, 'banner.html'))
  cpSync(join(out, 'icon.png'), join(tmp, 'icon.png'))
  cpSync(face, join(tmp, 'lmroman17.otf'))
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 }, deviceScaleFactor: 2 })
  await page.goto(pathToFileURL(join(tmp, 'banner.html')).href)
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    await page.locator('.banner').screenshot({ path: join(tmp, `banner-${scheme}.png`), omitBackground: true })
    webp(join(tmp, `banner-${scheme}.png`), `banner-${scheme}`, 2000)
  }
  await page.locator('.themes').screenshot({ path: join(tmp, 'themes.png'), omitBackground: true })
  webp(join(tmp, 'themes.png'), 'themes', 1800)
  await browser.close()
}

const tasks = { 'film-light': () => film('light'), 'film-dark': () => film('dark'), stills, banner }
if (one && !rest.length) await tasks[one]()
else {
  // 各开各的进程，同时录；横幅要用静图，放在最后
  const part = (name) => new Promise((done, fail) => spawn(process.execPath, [process.argv[1], name], { stdio: 'inherit', env: { ...process.env, DEMO_TMP: tmp } }).once('exit', (code) => (code ? fail(new Error(name)) : done())))
  const names = one ? [one, ...rest] : Object.keys(tasks)
  await Promise.all(names.filter((n) => n !== 'banner').map(part))
  if (names.includes('banner')) await part('banner')
}
if (!process.env.DEMO_TMP) rmSync(tmp, { recursive: true, force: true })
