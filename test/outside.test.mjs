// 文件夹里的东西在别处变了，界面上看得到，问的话说得对。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { front, kept, launch, ready, saved, slow } from './driver.mjs'

/** 对话框按第几个按钮，并记下问了什么。 */
const ask = (app, button) =>
  app.evaluate(({ dialog }, button) => {
    dialog.showMessageBox = async (...args) => ((globalThis.asked = args.at(-1)), { response: button })
  }, button)

test('在编辑器里改过一句，回到窗口就有新的一版，批注跟着；用别的版本更新源文件时，说得出少了它', { timeout: 120000 * slow }, async () => {
  const ui = await launch()
  const { page, app, root } = ui
  try {
    await ui.note('The main challenge', 'randomly assigned', '更有力')
    await kept(ui, [['更有力']])
    const file = join(root, 'sections/results.tex')
    const mine = readFileSync(file, 'utf8').replace('households adapt to noise', 'households get used to noise')
    writeFileSync(file, mine)
    await front(ui)
    await kept(ui, [[], ['更有力']])
    assert.equal(await page.locator('.tree .node').count(), 2)

    // 接着原稿另改一版，里面没有刚才那一句
    const { id, versions } = saved(ui)
    await page.evaluate(([id, v]) => window.api.selectVersion(id, v), [id, versions[0].id])
    writeFileSync(join(ui.base, 'data/next.json'), JSON.stringify({ edits: [{ annotations: [], file: 'sections/method.tex', original: 'Standard errors are clustered by neighborhood.', candidates: ['We cluster by neighborhood.'] }], replies: [] }))
    await page.evaluate(([id, v]) => window.api.submit(id, v, '改短', false), [id, versions[0].id])
    await ready(page, 3)
    await kept(ui, ['ready', 'ready', 'ready'], undefined, () => saved(ui).versions.map((v) => v.status))
    await ask(app, 2)
    const other = saved(ui).versions[2].id
    await page.evaluate(([id, v]) => window.api.writeBack(id, v), [id, other])
    const { detail } = await app.evaluate(() => globalThis.asked)
    assert.match(detail, /sections\/results\.tex[^]*\n\n不含「版本 2」里的改动$/)
    assert.equal(readFileSync(file, 'utf8'), mine)
  } finally {
    await ui.close()
  }
})

test('刚回到窗口就写起来的，一个字也不丢，写完再回来才换过去；改回去了，看的和批注也回去', { timeout: 120000 * slow }, async () => {
  const ui = await launch()
  const { page, root } = ui
  const at = () => { const { versions, current, synced } = saved(ui); return [current, synced].map((x) => versions.findIndex((v) => v.id === x)) }
  const settled = (want) => kept(ui, want, undefined, at)
  try {
    const file = join(root, 'sections/results.tex')
    const was = readFileSync(file, 'utf8')
    writeFileSync(file, was.replace('households adapt to noise', 'households get used to noise'))
    await front(ui)
    await ui.select('The main challenge', 'randomly assigned')
    await page.keyboard.type('写得')
    await settled([0, 1])
    await page.keyboard.type('更有力')
    await page.keyboard.press('Enter')
    await kept(ui, [['写得更有力'], []])
    // 光标在整体要求里也一样
    await page.locator('.dock textarea').click()
    await front(ui)
    await page.keyboard.type('全文短些', { delay: 100 })
    assert.equal(await page.locator('.dock textarea').inputValue(), '全文短些')
    assert.deepEqual(at(), [0, 1])
    await page.evaluate(() => document.activeElement.blur())
    await front(ui)
    await settled([1, 1])
    await kept(ui, [[], ['写得更有力']])
    writeFileSync(file, was)
    await front(ui)
    await settled([0, 0])
    await kept(ui, [['写得更有力'], []])
    assert.equal(await page.locator('.dock textarea').inputValue(), '全文短些')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('同一句里前面的几个字在别处改长了，跟过来的批注还画在原来那几个字上', { timeout: 120000 * slow }, async () => {
  const ui = await launch()
  const { page, root } = ui
  try {
    await ui.note('noise is not', 'noise is not', '更有力')
    const file = join(root, 'sections/intro.tex')
    writeFileSync(file, readFileSync(file, 'utf8').replace('The main challenge is that', 'The main challenge, which we discuss below, is that'))
    await front(ui)
    await kept(ui, [[], ['更有力']])
    await page.locator('.patch').first().waitFor()
    // 画着的一条，和重排以后那几个字，两边差不出一个字母
    await page.waitForFunction(() => {
      const spans = [...document.querySelectorAll('.mark[data-change] .patch span')]
      const at = spans.findIndex((x, i) => spans.slice(i, i + 5).map((y) => y.textContent).join('') === 'noise is not')
      const drawn = document.querySelectorAll('.pane svg.notes [data-ink] rect')
      if (at < 0 || drawn.length !== 1) return false
      const [first, last, box] = [spans[at], spans[at + 4], drawn[0]].map((x) => x.getBoundingClientRect())
      return Math.abs(box.left - first.left) < 4 && Math.abs(box.right - last.right) < 4 && Math.abs(box.top + box.bottom - first.top - first.bottom) < 8
    })
  } finally {
    await ui.close()
  }
})

test('新文件夹里的论文打不开时，不留着原来那篇；PDF 看不了时说得明白', { timeout: 60000 * slow }, async () => {
  const ui = await launch({
    prepare: (root) => {
      const broken = join(dirname(root), 'broken')
      cpSync(join(root, 'main.pdf'), join(broken, 'main.pdf'))
      mkdirSync(join(broken, '.galley/objects'), { recursive: true })
      writeFileSync(join(broken, `.galley/main-${createHash('sha256').update('main.pdf').digest('hex').slice(0, 6)}.json`), 'null')
      mkdirSync(join(dirname(root), 'cut'))
      writeFileSync(join(dirname(root), 'cut/half.pdf'), '%PDF-1.5\n')
    }
  })
  const { page, app, base } = ui
  const open = async (name) => {
    await app.evaluate(({ dialog }, dir) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })), join(base, name))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('command', 'open'))
    await page.waitForFunction((n) => document.querySelector('.folder span').textContent === n, name)
  }
  try {
    await ask(app, 1)
    await open('broken')
    await page.locator('.pane').waitFor({ state: 'detached' })
    await open('cut')
    await page.getByText('无法显示“half”').waitFor()
  } finally {
    await ui.close()
  }
})
