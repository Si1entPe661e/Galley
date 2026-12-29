// 在后台启动应用并提供常用操作，供界面测试使用。窗口不会显示，也不会抢焦点。
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import electron from 'electron'

/** 机器忙时各处多等几倍，由 scripts/test.mjs 给出。 */
export const slow = Number(process.env.ZHUPI_SLOW ?? 1)

/** 等到有 n 个版本完成；收起来的一组按里面的个数算。 */
export const ready = (page, n, ms = 25000) =>
  page.waitForFunction((n) => {
    let sum = document.querySelectorAll('.tree .node.ready:not(.back)').length
    // 收起来的一组只画了最后一版
    for (const t of document.querySelectorAll('.tree .toggle[aria-expanded="false"]')) if (!t.parentElement.querySelector('button:first-child > :is(.icon, .spinner)')) sum += Number(/\d+/.exec(t.ariaLabel)) - 1
    return sum === n
  }, n, { timeout: ms * slow })

/** 版本列表里叫这个名字的那一行。 */
export const row = (page, name) => page.locator('.tree li').filter({ has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) })

/** 用同一份文件夹与数据再次启动；first 是等它出现就算打开了的东西。 */
export const reopen = (ui, env, first, motion) => start(ui.base, ui.root, { ZHUPI_CODEX: resolve('test/fake-codex.mjs'), ...env }, 'light', first, motion)

/** 另一台 Mac 打开同一个文件夹，有自己的设置与缓存。 */
export async function second(ui, me = 'ben', name = 'Ben') {
  const data = join(ui.base, `data ${me}`)
  mkdirSync(data, { recursive: true })
  if (!existsSync(join(data, 'settings.json'))) writeFileSync(join(data, 'settings.json'), JSON.stringify({ me, name, model: null, effort: 'low', recents: [ui.root], lastPdf: {}, language: 'zh' }))
  return reopen(ui, { ZHUPI_DATA: data, ZHUPI_CACHE: join(ui.base, `cache ${me}`) })
}

/** 对话框由脚本代答：按第几个按钮，空着是取消。 */
export const answer = (app, button) =>
  app.evaluate(({ dialog }, button) => {
    dialog.showMessageBox = async (...args) => ({ response: button ?? args.at(-1).cancelId ?? 0 })
    if (button === null) dialog.showOpenDialog = dialog.showSaveDialog = async () => ({ canceled: true, filePaths: [] })
  }, button)

/** 回到这个窗口。 */
export const front = (ui) => ui.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows()[0].emit('focus'))

/** 存下来的记录；pdf 是哪一篇的。 */
export const saved = (ui, pdf = 'main') => {
  const dir = join(ui.root, '.galley')
  return JSON.parse(readFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith(pdf) && f.endsWith('.json'))), 'utf8'))
}
export const comments = (ui, pdf) => saved(ui, pdf).versions.map((v) => v.annotations.map((a) => a.comment))
/** 等到存下来的变成这样；see 是看记录里的什么。 */
export async function kept(ui, want, pdf, see = () => comments(ui, pdf)) {
  let now
  for (let i = 0; i < 80 * slow; i++) {
    try {
      now = see()
      if (JSON.stringify(now) === JSON.stringify(want)) return
    } catch {}
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.deepEqual(now, want)
}

/** 之后写进 .galley 的，每次都等 ms 毫秒；fail 是写不成时报的错，first 是只管头几次。空着就是好了。 */
export const disk = (ui, how) =>
  ui.app.evaluate((_, how) => {
    const fs = process.getBuiltinModule('node:fs/promises')
    if (!('ill' in globalThis)) {
      const { open } = fs
      fs.open = async (file, flags, ...rest) => {
        const { ill } = globalThis
        if (ill && /w/.test(flags) && String(file).includes('.galley') && !(ill.first-- <= 0)) {
          if (ill.ms) await new Promise((r) => setTimeout(r, ill.ms))
          if (ill.fail) throw Object.assign(new Error(ill.fail), { code: ill.fail })
        }
        return open(file, flags, ...rest)
      }
    }
    globalThis.ill = how
  }, how)

/** 弹出的第 n 层菜单里有什么。 */
const listed = (page, n) =>
  page.locator('.menus:not(.leaving) > .menu').nth(n).locator('> [role^=menuitem]').evaluateAll((all) =>
    all.map((e) => ({ label: e.querySelector('.label').textContent, keys: e.querySelector('.keys')?.textContent, on: e.ariaChecked === 'true', off: e.ariaDisabled === 'true', more: e.hasAttribute('aria-haspopup') }))
  )
/** open 弹出菜单以后选其中叫 label 的一项，子菜单里的也行；没有给时看过就收起。返回菜单里有什么，子菜单里的在 items。 */
export async function choose(page, open, label = null) {
  await open()
  const box = page.locator('.menus:not(.leaving)')
  await box.waitFor()
  const item = (n, name) => box.locator('> .menu').nth(n).locator('> [role^=menuitem]').filter({ has: page.getByText(name, { exact: true }) })
  const all = await listed(page, 0)
  for (const it of all) {
    if (!it.more || all.some((x) => x.label === label)) continue
    await item(0, it.label).hover()
    await box.locator('> .menu').nth(1).waitFor()
    it.items = await listed(page, 1)
  }
  if (label === null) await page.keyboard.press('Escape')
  else await item(all.some((x) => x.label === label) ? 0 : 1, label).click()
  await box.waitFor({ state: 'detached' })
  return all
}

export async function launch({ fixture = 'paper', language = 'zh', native, env = {}, real = false, scheme = 'light', prepare, fresh = false, motion = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'zhupi-ui-'))
  process.once('exit', () => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const root = join(base, basename(fixture))
  cpSync(resolve('test/fixtures', fixture), root, { recursive: true, filter: (s) => !/\/\._/.test(s) })
  prepare?.(root)
  const data = join(base, 'data')
  mkdirSync(data)
  // fresh：第一次打开，还没有设置
  if (!fresh) writeFileSync(join(data, 'settings.json'), JSON.stringify({ me: 'ann', name: 'Ann', model: null, effort: 'low', recents: [root], lastPdf: {}, ...(language && { language }), ...(native && { native }) }))
  return start(base, root, { ...(real ? {} : { ZHUPI_CODEX: resolve('test/fake-codex.mjs') }), ...env }, scheme, fresh ? '.start' : undefined, motion)
}

async function start(base, root, env, scheme, first = '.page canvas', motion = false) {
  const packaged = process.env.ZHUPI_APP
  const app = await _electron.launch({
    executablePath: packaged ?? electron,
    args: [...(process.env.DEMO_SCALE ? [`--force-device-scale-factor=${process.env.DEMO_SCALE}`] : []), ...(packaged ? [] : [resolve('.')])],
    env: { ...process.env, ZHUPI_BACKGROUND: '1', ZHUPI_DATA: join(base, 'data'), ZHUPI_CACHE: join(base, 'cache'), ZHUPI_SKILLS: join(base, 'skills'), ...env }
  })
  // 没有代答的对话框一律算作取消，不会真的弹出来
  await answer(app, null)
  const page = await app.firstWindow()
  page.setDefaultTimeout(15000 * slow)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  // 只有专门看动画的测试才带着动画跑，其余的只看结果
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: motion ? 'no-preference' : 'reduce' })
  const ui = {
    app, page, root, base, errors,
    shot: (name) => page.screenshot({ path: `${process.env.SHOTS ?? base}/${name}.png` }),
    /** 从 from 的开头拖到 to 的结尾。 */
    async select(from, to = from, side = '', opens = true) {
      const pane = side ? `.pane[data-side="${side}"]` : '.pane'
      const at = async (text, end) => {
        const p = await page.evaluate(([pane, text, end]) => {
          for (const span of document.querySelectorAll(`${pane} .textLayer span`)) {
            const node = span.firstChild
            const i = node?.nodeType === 3 ? node.data.indexOf(text) : -1
            if (i < 0) continue
            span.scrollIntoView({ block: 'center' })
            const r = document.createRange()
            r.setStart(node, i)
            r.setEnd(node, i + text.length)
            const b = r.getBoundingClientRect()
            return { x: end ? b.right - 1 : b.left + 1, y: b.top + b.height / 2 }
          }
          return null
        }, [pane, text, end])
        if (!p) throw new Error(`找不到文字：${text}`)
        return p
      }
      // 换版本后文字层要重画一次，会空一下；缩放时先藏着。等这句话连着几次都在同一处再选
      await page.evaluate(() => { globalThis.__at = null })
      await page.waitForFunction(([pane, text]) => {
        const span = [...document.querySelectorAll(`${pane}:not(.late, [data-scaling]) .textLayer span`)].find((x) => x.textContent.includes(text))
        const top = span?.getBoundingClientRect().top
        const n = span && globalThis.__at?.span === span && globalThis.__at.top === top ? globalThis.__at.n + 1 : 0
        globalThis.__at = { span, top, n }
        return n > 2
      }, [pane, from], { polling: 100 })
      await at(from, false)
      const b = await at(to, true)
      const a = await page.evaluate(([pane, text]) => {
        for (const span of document.querySelectorAll(`${pane} .textLayer span`)) {
          const node = span.firstChild
          const i = node?.nodeType === 3 ? node.data.indexOf(text) : -1
          if (i < 0) continue
          const r = document.createRange()
          r.setStart(node, i)
          r.setEnd(node, i + 1)
          const q = r.getBoundingClientRect()
          return { x: q.left + 1, y: q.top + q.height / 2 }
        }
      }, [pane, from])
      await page.mouse.move(a.x, a.y)
      await page.mouse.down()
      await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 })
      await page.mouse.move(b.x, b.y, { steps: 4 })
      await page.mouse.up()
      if (opens) await page.locator('.composer').waitFor({ timeout: 4000 * slow })
    },
    async note(from, to, comment, draws = 1, side) {
      await ui.select(from, to, side)
      const now = async () => Number(await page.locator('.composer output').innerText())
      while ((await now()) < draws) await page.locator('.composer .stepper button:last-of-type').click()
      while ((await now()) > draws) await page.locator('.composer .stepper button:first-of-type').click()
      await page.keyboard.type(comment)
      await page.keyboard.press('Enter')
      await page.locator('.composer').waitFor({ state: 'detached' })
    },
    doc: () => page.evaluate(() => window.__doc?.()),
    close: () => app.close()
  }
  await page.locator(first).first().waitFor({ timeout: 20000 * slow })
  return ui
}
