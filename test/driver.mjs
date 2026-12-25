// 在后台启动应用并提供常用操作，供界面测试使用。窗口不会显示，也不会抢焦点。
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

export async function launch({ fixture = 'paper', language = 'zh', env = {}, real = false, scheme = 'light', prepare, fresh = false, motion = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'zhupi-ui-'))
  process.once('exit', () => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const root = join(base, basename(fixture))
  cpSync(resolve('test/fixtures', fixture), root, { recursive: true, filter: (s) => !/\/\._/.test(s) })
  prepare?.(root)
  const data = join(base, 'data')
  mkdirSync(data)
  // fresh：第一次打开，还没有设置
  if (!fresh) writeFileSync(join(data, 'settings.json'), JSON.stringify({ model: null, effort: 'low', recents: [root], lastPdf: {}, ...(language && { language }) }))
  return start(base, root, { ...(real ? {} : { ZHUPI_CODEX: resolve('test/fake-codex.mjs') }), ...env }, scheme, fresh ? '.start' : undefined, motion)
}

async function start(base, root, env, scheme, first = '.page canvas', motion = false) {
  const packaged = process.env.ZHUPI_APP
  const app = await _electron.launch({
    executablePath: packaged ?? electron,
    args: packaged ? [] : [resolve('.')],
    env: { ...process.env, ZHUPI_BACKGROUND: '1', ZHUPI_DATA: join(base, 'data'), ZHUPI_CACHE: join(base, 'cache'), ZHUPI_SKILLS: join(base, 'skills'), ...env }
  })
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
      await page.locator(`${pane} .textLayer span`).first().waitFor()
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
