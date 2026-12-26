// 把录下的画面做成演示视频：分镜、字幕和镜头都写在这里，film.html 照着画，ffmpeg 合成。
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const DRAFT = !!process.env.DEMO_DRAFT
const FULL = [590, 370, 1]

/** 分镜。时刻都从录下的时刻换算，重录以后不用改。 */
function plot({ marks: m, rects: r, end }, dark) {
  const cuts = []
  let t = 0
  const cut = (a, b, speed = 1) => (cuts.push([t, (t += (b - a) / speed), a, b]), t)
  /** 录下的时刻 → 视频里的时刻。 */
  const when = (at) => { const [from, to, a, b] = cuts.findLast(([, , a]) => at >= a) ?? cuts[0]; return from + ((at - a) / (b - a)) * (to - from) }
  cut(0, m['one go'], 0.7)
  cut(m['one go'], m['two go'], 1.5)
  cut(m['two go'], m['submit go'], 1.9)
  cut(m['submit go'], m.after, 1.4)
  cut(m.after, m['open go'], 0.95)
  cut(m['open go'], m.close, 1.4)
  cut(m.close, end, 1.3)
  // 深色的那部全程都是夜里，不再换
  const night = dark ? 1e9 : t + 200
  const card = dark ? t + 900 : night + 3000
  const length = card + 3200
  const panel = [r.panel[0] + r.panel[2] / 2, r.panel[1] + r.panel[3] / 2 - 20, 1.42]
  return {
    cuts, night, card, length,
    camera: [
      { at: 0, ms: 1, to: FULL },
      { at: when(m['one go']) - 200, ms: 1500, to: [430, 366, 1.66] },
      { at: when(m['two go']) - 100, ms: 1200, to: [430, 500, 1.6] },
      { at: when(m['submit go']) - 450, ms: 1100, to: [634, 398, 1.08] },
      { at: when(m.back) - 250, ms: 1100, to: [560, 200, 1.32] },
      { at: when(m.after) + 150, ms: 1300, to: [430, 385, 1.6] },
      { at: when(m['open go']) + 250, ms: 1300, to: panel },
      { at: when(m.close) - 100, ms: 1700, to: FULL },
      { at: length - 700, ms: 1, to: FULL }
    ],
    cursor: [when(m['one go']) - 350, when(m.preview) + 500],
    words: [
      { at: -1000, until: when(m['one go']) + 250, html: 'Read your paper. <i>Say what bothers you.</i>' },
      { at: when(m['one open']) - 100, until: when(m['submit go']) - 550, html: 'Be as blunt as you like.' },
      { at: when(m['submit go']) + 50, until: when(m.after) - 250, html: 'Hand over the whole pile.' },
      { at: when(m.after) + 100, until: when(m['open go']) + 350, html: 'It comes back fixed, right where you left it.' },
      { at: when(m.open) + 100, until: when(m.close) - 200, html: 'Not quite? Pick another wording.' },
      { at: when(m.preview) - 500, until: Math.min(night, card) - 150, html: 'And this is how it will print.' },
      ...(dark ? [] : [{ at: night + 500, until: card - 500, html: 'Still up? So is the dark theme.' }])
    ],
    last: 'For the paper you’ve read forty times.'
  }
}

/** 逐格渲染：几页同时画，按次序送进 ffmpeg。 */
export async function film(dir, name, out, { fps = 60, scale = 1.25, dark = false } = {}) {
  if (DRAFT) [fps, scale] = [10, 0.5]
  const take = JSON.parse(readFileSync(join(dir, name, 'take.json'), 'utf8'))
  writeFileSync(join(dir, `${name}.json`), JSON.stringify({ takes: { light: take }, script: { ...plot(take, dark), take: name, dark } }))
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
