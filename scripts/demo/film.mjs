// 把录下的画面做成演示视频：分镜、字幕和镜头都写在这里，film.html 照着画，ffmpeg 合成。
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const DRAFT = !!process.env.DEMO_DRAFT

/** 手画的一道线，画在一行字下面。 */
const pen = (text) => `<em>${text}<svg class="pen" viewBox="0 0 476 22"><path d="M4 12 C70 5 150 6 226 9 S390 16 471 7"/></svg></em>`
const lines = (...all) => all.map((l) => `<span>${l}</span>`).join('')

/** 分镜。时刻都从录下的时刻换算，重录以后不用改。 */
function plot({ marks: m, rects: r, end, tongues }, dark) {
  const cuts = []
  let t = 0
  const cut = (a, b, speed = 1) => (cuts.push([t, (t += (b - a) / speed), a, b]), t)
  /** 录下的时刻 → 视频里的时刻。 */
  const when = (at) => { const [from, to, a, b] = cuts.findLast(([, , a]) => at >= a) ?? cuts[0]; return from + ((at - a) / (b - a)) * (to - from) }
  cut(0, m['one go'], 0.8)
  cut(m['one go'], m['two go'], 1.35)
  cut(m['two go'], m.marked, 1.95)
  cut(m.marked, m.after, (m.after - m.marked) / 2700)
  cut(m.after, m['open go'], (m['open go'] - m.after) / 3000)
  cut(m['open go'], m.close, 1.15)
  cut(m.close, end, 1)
  // 换成印出来的样子，再在段落之间展开译文，然后一种一种地换语言
  const clean = t
  const n = Object.keys(tongues).length
  const fold = { clean, at: clean + 900, open: 1500, each: 1150, turn: 800 }
  fold.end = fold.at + fold.open + 500 + (n - 1) * fold.each + 900
  fold.open += 500
  const card = fold.end + 100
  const x = r.page[0] + r.page[2] / 2
  const whole = 936 / r.page[2]
  // 上沿停在标题上面，或者标题与作者之间
  const [above, under] = [r.title[1] - 26, r.title[1] + r.title[3] + 5]
  return {
    cuts, fold, card, length: card + 3900,
    coffee: [when(m.marked) + 250, when(m.after) - 350],
    fades: [{ at: when(m.after), ms: 900, from: m.after - 1 }, { at: clean, ms: 700, from: end }],
    camera: [
      // 横的中点、上沿、放大多少
      { at: 0, ms: 1, to: [x, 0, whole] },
      { at: when(m['one go']) - 300, ms: 1700, to: [x, above, 1.42] },
      { at: when(m['two go']) - 100, ms: 1300, to: [x, under, 1.42] },
      { at: when(m.after) - 200, ms: 1500, to: [x, above, 1.34] },
      { at: when(m['open go']) + 200, ms: 1400, to: [x, under, 916 / (r.panel[1] + r.panel[3] + 22 - under)] },
      { at: when(m.close) + 100, ms: 1700, to: [x, above, 1.36] }
    ],
    cursor: [[when(m['one go']) - 350, when(m.marked) - 100], [when(m['open go']) - 150, when(m.close) + 100]],
    words: [
      { at: -1000, until: when(m.marked) - 100, pen: 700, html: lines('Mark what', pen('bothers you.')) },
      { at: when(m.marked) + 200, until: when(m.after) - 350, html: lines('Go get', 'a coffee.') },
      { at: when(m.after) + 100, until: when(m['open go']) + 250, html: lines('Come back to', 'a better draft.') },
      { at: when(m.open) - 100, until: clean - 200, html: lines('Pick the one', 'that sounds', 'like you.') },
      { at: fold.at - 250, until: card - 500, html: lines('Read it in', 'your language.') }
    ],
    last: 'For the paper you’ve read forty times.'
  }
}

/** 逐格渲染：几页同时画，按次序送进 ffmpeg。 */
export async function film(dir, name, out, { fps = 30, scale = 1.25, dark = false } = {}) {
  if (DRAFT) [fps, scale] = [10, 0.5]
  const take = JSON.parse(readFileSync(join(dir, name, 'take.json'), 'utf8'))
  writeFileSync(join(dir, `${name}.json`), JSON.stringify({ take, script: { ...plot(take, dark), take: name, dark } }))
  cpSync('scripts/demo/film.html', join(dir, 'film.html'))
  cpSync('docs/images/icon.png', join(dir, 'icon.png'))
  cpSync(execFileSync('kpsewhich', ['SourceSerif4-Regular.otf']).toString().trim(), join(dir, 'serif.otf'))
  const server = createServer((q, a) => {
    const file = join(dir, decodeURIComponent(q.url.slice(1)))
    existsSync(file) ? a.end(readFileSync(file)) : a.writeHead(404).end()
  }).listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const only = process.env.DEMO_AT?.split(',').map(Number)
  try {
    const pages = await Promise.all(Array.from({ length: only ? 2 : 4 }, async () => {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: scale })
      page.on('pageerror', (e) => console.error(e))
      await page.goto(`http://127.0.0.1:${server.address().port}/film.html#${name}`)
      await page.locator('body[data-ready]').waitFor()
      return page
    }))
    const { length } = await pages[0].evaluate(() => window.film)
    const draw = async (page, t) => (await page.evaluate((t) => window.render(t), t), page.screenshot({ type: 'png' }))
    if (only) return void (await Promise.all(pages.map(async (p, i) => {
      for (let j = i; j < only.length; j += pages.length) writeFileSync(join(out, `at-${only[j]}.png`), await draw(p, only[j] * 1000))
    })))
    const total = Math.round((length / 1000) * fps)
    const x264 = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-r', String(fps), '-i', '-', '-c:v', 'libx264', '-preset', DRAFT ? 'veryfast' : 'slow', '-crf', DRAFT ? '26' : '15', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] })
    const done = new Promise((ok, no) => x264.once('exit', (c) => (c ? no(new Error('ffmpeg')) : ok())))
    for (let i = 0; i < total; i += pages.length) {
      const shots = await Promise.all(pages.map((p, j) => (i + j < total ? draw(p, ((i + j) * 1000) / fps) : null)))
      for (const s of shots) if (s && !x264.stdin.write(s)) await new Promise((r) => x264.stdin.once('drain', r))
    }
    x264.stdin.end()
    await done
    console.log(out, `${(length / 1000).toFixed(1)}s`, `${Math.round(statSync(out).size / 1024)} KB`)
  } finally {
    await browser.close()
    server.close()
  }
}
const [dir, name, out] = process.argv[1].endsWith('film.mjs') ? process.argv.slice(2) : []
if (dir) (mkdirSync(process.env.DEMO_AT ? out : resolve(out, '..'), { recursive: true }), await film(resolve(dir), name, resolve(out), { dark: name === 'dark' }))
