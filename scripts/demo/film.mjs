// 把录下的画面做成演示视频：分镜、字幕和镜头都写在这里，film.html 照着画，ffmpeg 合成。
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { CHAPTERS } from './take.mjs'

const DRAFT = !!process.env.DEMO_DRAFT

/** 按录下的时刻剪：cut 接一段，when 把录下的时刻换成这一幕里的时刻。 */
function reel(start = 0) {
  const cuts = []
  let t = start
  return {
    cuts,
    cut: (a, b, ms) => (cuts.push([t, (t += ms), a, b]), t),
    get now() { return t },
    when: (at) => { const [from, to, a, b] = cuts.findLast(([, , a]) => at >= a) ?? cuts[0]; return from + clamp((at - a) / (b - a)) * (to - from) }
  }
}
const clamp = (k) => Math.max(0, Math.min(1, k))
/** 宽 w 的画面放大 s 倍时，镜头对准哪里，正文的左边才齐着纸边留白。 */
const margin = (w, s) => 104 + w / s / 2
const still = (at) => [[0, 1, at, at]]

/** 分镜。时刻都从录下的时刻换算，重录以后不用改。 */
function plot({ mark, group, skill, table, after }) {
  const scenes = []
  const left = { x: 92, size: 88 }

  // 一、像打印稿那样，拿笔画
  {
    const { page, words: { abstract: [a0, a1], people: [p0] } } = mark.rects
    const margin = page[0] + 98
    const right = page[0] + page[2] - 98
    const ring = `M${right - 24} ${a0[1] - 9} C${right - 150} ${a0[1] - 17} ${margin + 60} ${a0[1] - 15} ${margin + 12} ${a0[1] + 1} C${margin - 6} ${a1[1] + 10} ${margin + 40} ${a1[1] + 18} ${a1[0] - 120} ${a1[1] + 17} C${right - 10} ${a1[1] + 18} ${right + 12} ${a0[1] + 6} ${right - 70} ${a0[1] - 14}`
    scenes.push({
      field: 'oat', length: 4900,
      words: [{ ...left, y: 372, at: -1, lines: ['Mark it up', 'like a printout.'] }],
      sheets: [{
        clip: 'mark', box: [700, 92, 960, 1010], r: 5, turn: 2.2, bound: [page[0] + 1, page[1] + 1, page[2] - 2, 1060 - page[1] - 1], cuts: still(0),
        cam: [{ at: 0, ms: 1, to: [434, 150, 1.19] }, { at: 300, ms: 4400, to: [434, 176, 1.25] }],
        scribble: [
          { at: 500, ms: 900, from: [620, 700], d: ring },
          { at: 1520, ms: 560, text: 'too long', x: right - 176, y: a0[1] - 72, turn: -5 },
          { at: 2250, ms: 420, d: `M${p0[0]} ${p0[1] + 1} C${p0[0] + 100} ${p0[1] - 4} ${right - 90} ${p0[1] + 4} ${right + 2} ${p0[1] - 1}` },
          { at: 2720, ms: 420, d: `M${margin} ${p0[1] + 19} C${margin + 170} ${p0[1] + 15} ${right - 190} ${p0[1] + 22} ${right} ${p0[1] + 18}` },
          { at: 3260, ms: 640, text: 'half the words!', x: margin + 330, y: p0[1] - 47, turn: -4 }
        ]
      }]
    })
  }

  // 二、在屏幕上：选中，写几个字
  {
    const m = mark.marks, r = reel(700)
    r.cut(m['one go'], m['two go'], 3300)
    r.cut(m['two go'], mark.end, 2650)
    const { page, title } = mark.rects
    scenes.push({
      field: 'clay', length: r.now + 250,
      words: [{ ...left, y: 372, at: 380, lines: ['A few words', 'will do.'], pen: { row: 0, at: 1300, color: 'cream' } }],
      sheets: [{
        clip: 'mark', box: [690, 84, 950, 956], cursor: [[500, r.now - 200]], bound: [page[0] + 1, page[1] + 1, page[2] - 2, 1060 - page[1] - 1], cuts: r.cuts,
        cam: [{ at: 0, ms: 1, to: [434, title[1] - 40, 1.36] }, { at: 400, ms: 1500, to: [margin(950, 1.5), title[1] + 30, 1.5] }, { at: r.when(m['two go']) - 100, ms: 1200, to: [margin(950, 1.5), title[1] + 81, 1.5] }],
        enter: { at: 0, from: [60, 0] }
      }]
    })
  }

  // 三、几处归成一组，只说一次
  {
    const m = group.marks, r = reel(700)
    r.cut(m.go, m.ask, 2300)
    r.cut(m.ask, m.grouped, 2100)
    r.cut(m.grouped, group.end, 1350)
    const [ix, iy, iw, ih] = group.rects.inspector
    const z = 484 / iw
    const { page } = group.rects
    scenes.push({
      field: 'sage', length: r.now + 200,
      words: [{ ...left, y: 78, at: 380, lines: ['Say it once', 'for all of them.'] }],
      art: [{ name: 'lasso', x: 742, y: 62, size: 236, at: 900, fill: 'moss', accent: 'terra', w: 9 }],
      sheets: [
        { clip: 'group', box: [92, 344, 900, 696], r: 18, cuts: r.cuts, bound: [page[0] + 1, page[1] + 1, page[2] - 2, 1000 - page[1] - 1], cam: [{ at: 0, ms: 1, to: [442, 430, 1.224] }], enter: { at: 60, from: [0, 110] } },
        { clip: 'group', box: [1024, 110, 484, 262 * z], r: 22, cuts: r.cuts, bound: [ix, iy, iw, 262], cam: [{ at: 0, ms: 1, to: [ix + iw / 2, iy, z] }], enter: { at: 200, from: [90, 0] } },
        { clip: 'group', box: [1024, 110 + 262 * z + 34, 484, 204 * z], r: 22, cuts: r.cuts, cursor: [[600, r.now - 900]], bound: [ix, iy + ih - 204, iw, 204], cam: [{ at: 0, ms: 1, to: [ix + iw / 2, iy + ih - 204, z] }], enter: { at: 330, from: [90, 0] } }
      ]
    })
  }

  // 四、@ 一个 Skill
  {
    const m = skill.marks, r = reel(600)
    r.cut(m.go, m.at, 1800)
    r.cut(m.at, m.picked, 1700)
    r.cut(m.picked, skill.end, 1100)
    const { page, composer } = skill.rects
    scenes.push({
      field: 'heather', length: r.now + 200,
      words: [{ ...left, y: 300, at: 380, lines: ['Call in', 'a skill.'] }],
      art: [{ name: 'puzzle', x: 96, y: 560, size: 270, at: 900, fill: 'violet', w: 8 }],
      sheets: [{
        clip: 'skill', box: [600, 84, 1040, 956], cuts: r.cuts, cursor: [[450, r.when(m.open) + 500]], bound: [page[0] + 1, 0, page[2] - 2, 900],
        cam: [{ at: 0, ms: 1, to: [margin(1040, 1.4), 162, 1.4] }, { at: r.when(m.open) - 100, ms: 1700, to: [margin(1040, 1.8), composer[1] - 84, 1.8] }],
        enter: { at: 0, from: [60, 0] }
      }]
    })
  }

  // 五、去喝咖啡
  scenes.push({
    field: 'kraft', length: 2700,
    words: [{ x: 850, size: 116, y: 356, at: 420, lines: ['Go get', 'a coffee.'] }],
    art: [{ name: 'cup', x: 270, y: 250, size: 470, at: 250, ms: 1500, fill: 'terra', w: 7 }]
  })

  // 六、回来时已经改好，挑一种说法
  {
    const m = after.marks, r = reel(0)
    r.cut(0, m.after - 1, 1000)
    const turned = r.cut(m.after, m.after + 1, 1) - 1
    r.cut(m.after + 1, m['open go'], 1500)
    r.cut(m['open go'], m.close, 4100)
    r.cut(m.close, after.end, 800)
    const { page, title } = after.rects
    const under = title[1] + title[3] + 5
    scenes.push({
      field: 'sky', length: r.now + 100,
      words: [{ ...left, y: 372, at: 380, until: r.when(m['open go']) + 250, lines: ['Come back to', 'a better draft.'] }, { ...left, y: 322, at: r.when(m.open) - 100, lines: ['Pick the one', 'that sounds', 'like you.'] }],
      sheets: [{
        clip: 'after', box: [690, 84, 950, 956], cuts: r.cuts, cursor: [[r.when(m['open go']) - 150, r.when(m.close) + 100]], bound: [page[0] + 1, page[1] + 1, page[2] - 2, 1060 - page[1] - 1],
        fades: [{ at: turned, ms: 900, from: 0 }],
        cam: [{ at: 0, ms: 1, to: [434, title[1] - 20, 1.42] }, { at: r.when(m['open go']) + 100, ms: 1400, to: [434, under, 956 / (1060 - under)] }, { at: r.when(m.close) + 50, ms: 1000, to: [434, title[1] - 20, 1.36] }],
        enter: { at: 0, from: [60, 0] }
      }]
    })
  }

  // 七、表格也一样
  {
    const m = table.marks, r = reel(600)
    r.cut(m.go, m.sent - 1, 2900)
    const turned = r.cut(m.after, m.after + 1, 1) - 1
    r.cut(m.after + 1, m.end, 2300)
    const { page, table: [tx, ty, tw, th] } = table.rects
    scenes.push({
      field: 'rose', length: r.now,
      words: [{ ...left, y: 92, at: 380, lines: ['Tables, too.'] }],
      art: [{ name: 'stars', x: 1240, y: 24, size: 250, at: turned + 150, ms: 1200, fill: 'gold', w: 8 }],
      sheets: [{
        clip: 'table', box: [92, 262, 1416, 778], cuts: r.cuts, cursor: [[450, turned - 300]], bound: [page[0] + 1, 1, page[2] - 2, 898],
        fades: [{ at: turned, ms: 800, from: m.sent - 1 }],
        cam: [{ at: 0, ms: 1, to: [tx + tw / 2, ty - 18, 1.84] }, { at: 500, ms: 2800, to: [tx + tw / 2, ty - 18, 2] }, { at: turned + 100, ms: 2000, to: [tx + tw / 2, ty - 18, 2.12] }],
        enter: { at: 60, from: [0, 110] }
      }]
    })
  }

  // 八、换成自己的语言
  {
    const n = Object.keys(after.tongues).length
    const fold = { clean: 0, at: 750, open: 1700, each: 800, turn: 700 }
    fold.end = fold.at + fold.open + (n - 1) * fold.each + 700
    const { page, title } = after.rects
    scenes.push({
      field: 'sand', length: fold.end + 300,
      words: [{ ...left, y: 268, at: 380, lines: ['Read it in', 'your language.'] }],
      art: [{ name: 'bubbles', x: 84, y: 66, size: 186, at: 700, fill: 'fig', w: 9 }],
      tongues: { clip: 'after', x: 96, y: 516, fold, accent: 'fig' },
      sheets: [{ clip: 'after', box: [690, 84, 950, 956], cuts: still(after.end), fold, bound: [page[0] + 1, page[1] + 1, page[2] - 2, 1060 - page[1] - 1], cam: [{ at: 0, ms: 1, to: [434, title[1] - 34, 1.36] }], enter: { at: 0, from: [60, 0] } }]
    })
  }

  scenes.push({ field: 'clay', length: 3300, card: 'For the paper you’ve read forty times.' })

  let at = 0
  for (const s of scenes) ((s.at = at), (at += s.length))
  return { scenes, length: at }
}

/** 逐格渲染：几页同时画，按次序送进 ffmpeg。 */
export async function film(dir, name, out, { fps = 30, scale = 1.25, dark = false } = {}) {
  if (DRAFT) [fps, scale] = [10, 0.5]
  const takes = Object.fromEntries(CHAPTERS.map((c) => [c, JSON.parse(readFileSync(join(dir, name, c, 'take.json'), 'utf8'))]))
  const script = { ...plot(takes), take: name, dark }
  writeFileSync(join(dir, `${name}.json`), JSON.stringify({ takes, script }))
  for (const f of ['film.html', 'ink.js', 'paper.css']) cpSync(join('scripts/demo', f), join(dir, f))
  cpSync('docs/images/icon.png', join(dir, 'icon.png'))
  cpSync(execFileSync('kpsewhich', ['SourceSerif4-Regular.otf']).toString().trim(), join(dir, 'serif.otf'))
  const types = { js: 'text/javascript', css: 'text/css', html: 'text/html' }
  const server = createServer((q, a) => {
    const file = join(dir, decodeURIComponent(q.url.slice(1)))
    if (!existsSync(file)) return void a.writeHead(404).end()
    a.setHeader('Content-Type', types[file.split('.').at(-1)] ?? 'application/octet-stream')
    a.end(readFileSync(file))
  }).listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const only = process.env.DEMO_AT?.split(',').map(Number)
  try {
    const pages = await Promise.all(Array.from({ length: only ? 3 : 4 }, async () => {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: scale })
      page.on('pageerror', (e) => console.error(e))
      await page.goto(`http://127.0.0.1:${server.address().port}/film.html#${name}`)
      await page.locator('body[data-ready]').waitFor()
      return page
    }))
    const { length } = await pages[0].evaluate(() => window.film)
    const draw = async (page, t) => (await page.evaluate((t) => window.render(t), t), page.screenshot({ type: 'png' }))
    if (only) {
      await Promise.all(pages.map(async (p, i) => {
        for (let j = i; j < only.length; j += pages.length) writeFileSync(join(out, `at-${only[j].toFixed(2).padStart(6, "0")}.png`), await draw(p, only[j] * 1000))
      }))
      return void console.log(`${(length / 1000).toFixed(1)}s`, script.scenes.map((s) => `${s.field} ${(s.at / 1000).toFixed(1)}`).join(', '))
    }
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
