// 给 leaving.test.mjs 用的主进程。Playwright 里的页面一直算作看得见，这里不用它：
// 在页面上写一条到一半，像窗口被挡住或最小化时那样把页面藏起来，动画帧停了，再退出。
const electron = require('electron')
const Module = require('node:module')
const { join } = require('node:path')

// 后台节流照正式版打开
class BrowserWindow extends electron.BrowserWindow {
  constructor(o) {
    super({ ...o, paintWhenInitiallyHidden: false, webPreferences: { ...o.webPreferences, backgroundThrottling: true } })
  }
}
const shim = new Proxy(electron, { get: (t, k) => (k === 'BrowserWindow' ? BrowserWindow : t[k]) })
const load = Module._load
Module._load = (name, ...rest) => (name === 'electron' ? shim : load.call(Module, name, ...rest))
require(join(process.cwd(), 'build/main.cjs'))

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
electron.app.whenReady().then(async () => {
  let win
  while (!(win = BrowserWindow.getAllWindows()[0])) await wait(30)
  const page = (code) => win.webContents.executeJavaScript(code, true)
  const until = async (code) => {
    while (!(await page(`!!(${code})`).catch(() => false))) await wait(50)
  }
  const frames = () => Promise.race([page('new Promise((r) => requestAnimationFrame(() => r(true)))'), wait(1000).then(() => false)])
  win.webContents.setBackgroundThrottling(false)
  await until(`document.querySelector('.pane .page canvas') && document.querySelectorAll('.pane .textLayer span').length > 20`)
  // 便签旁边没有正文，才附一张图
  const { KIND: kind, LATE: late } = process.env
  const [tool, from, to] = { area: ['框选', [0.2, 0.3], [0.6, 0.45]], note: ['便签', [0.02, 0.08], [0.02, 0.08]] }[kind]
  await page(`{
    Element.prototype.setPointerCapture = () => {}
    document.querySelector('.tools [aria-label^="${tool}"]').click()
  }`)
  await wait(200)
  for (const [type, at] of [['down', from], ['move', to], ['up', to]]) {
    await page(`{
      const e = document.querySelector('.pane .page'), q = e.getBoundingClientRect()
      e.dispatchEvent(new PointerEvent('pointer${type}', { bubbles: true, clientX: q.x + q.width * ${at[0]}, clientY: q.y + q.height * ${at[1]}, buttons: ${type === 'up' ? 0 : 1}, pointerId: 1 }))
    }`)
    await wait(60)
  }
  await until(`document.querySelector('.composer textarea')`)
  await page(`{
    const box = document.querySelector('.composer textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, '写到一半')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  }`)
  await wait(200)
  // 图一直画不出来，页面里的计时又走得慢：等的时间比没有反应时长
  if (late) await page(`{
    const { setTimeout } = window
    window.setTimeout = (go, ms, ...rest) => setTimeout(go, ms >= 1000 ? ms + 2500 : ms, ...rest)
    void (HTMLCanvasElement.prototype.toBlob = () => {})
  }`)
  win.webContents.setBackgroundThrottling(true)
  await win.webContents.capturePage()
  await wait(500)
  process.stdout.write(JSON.stringify({ state: await page('document.visibilityState'), frames: await frames() }))
  electron.app.quit()
})
