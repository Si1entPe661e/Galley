// 重做主页的视频和图片：node scripts/demo/make.mjs [film] [stills]，不写就都做。
// 操作的是刚构建的应用，窗口不显示；需要 ffmpeg、webp、TeX 和 Chrome。DEMO_TMP 指定中间文件放在哪里，里面已经录好的不再重录。
import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { setPriority, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { cards } from './cards.mjs'
import { film } from './film.mjs'
import { shoot } from './stills.mjs'
import { CHAPTERS, take } from './take.mjs'

setPriority(10)
const only = process.argv.slice(2)
const wanted = (what) => !only.length || only.includes(what)
const out = resolve('docs/images')
const tmp = process.env.DEMO_TMP ? resolve(process.env.DEMO_TMP) : mkdtempSync(join(tmpdir(), 'galley-demo-'))
mkdirSync(tmp, { recursive: true })
const paper = join(tmp, 'airport-noise')
if (!existsSync(paper)) cpSync('test/fixtures/paper', paper, { recursive: true, filter: (f) => !/\/\._/.test(f) })
const run = promisify(execFile)
const ffmpeg = (...args) => run('ffmpeg', ['-v', 'error', '-y', ...args.map(String)])

if (wanted('film')) {
  // 一章开一个应用，最多同时录四章
  const jobs = ['light', 'dark'].flatMap((scheme) => CHAPTERS.map((name) => [scheme, name])).filter(([scheme, name]) => !existsSync(join(tmp, scheme, name, 'take.json')))
  await Promise.all(Array.from({ length: 4 }, async () => { for (let job; (job = jobs.shift()); ) await take(join(tmp, job[0]), job[0], paper, job[1]) }))
  await Promise.all(['light', 'dark'].map((scheme) => film(tmp, scheme, join(tmp, `${scheme}.mp4`), { dark: scheme === 'dark' })))
  await Promise.all(['light', 'dark'].map(async (scheme) => {
    const mp4 = join(tmp, `${scheme}.mp4`)
    // 主页上播放的是 AVIF，不支持它的浏览器看到一张图。AVIF 没有透明，四角涂成 GitHub 的底色
    const name = join(out, `film-${scheme}`)
    const [corners, still] = [join(tmp, `${scheme}-corners.png`), join(tmp, `${scheme}.png`)]
    const far = (at, size) => `(max(0,24-${at}-0.5)+max(0,${at}+0.5-${size}+24))`
    await ffmpeg('-f', 'lavfi', '-i', `color=${scheme === 'dark' ? '0x0d1117' : 'white'}:s=1600x1000,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*clip(hypot(${far('X', 'W')},${far('Y', 'H')})-23.5,0,1)'`, '-frames:v', 1, corners)
    // 在 RGB 里合成，纸才是白的，底色才和静图一样
    const exact = 'accurate_rnd+full_chroma_int'
    const round = `[0]fps=30,scale=1600:-2:flags=lanczos+${exact}:in_color_matrix=bt709:in_range=tv,format=gbrp[a];[a][1]overlay=format=gbrp`
    await ffmpeg('-i', mp4, '-i', corners, '-filter_complex', `${round},scale=out_color_matrix=bt709:out_range=tv:flags=${exact},format=yuv420p10le`, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-color_range', 'tv', '-c:v', 'libsvtav1', '-preset', 4, '-crf', 40, '-svtav1-params', 'tune=0', '-f', 'avif', `${name}.avif`)
    await ffmpeg('-ss', 3.9, '-i', mp4, '-i', corners, '-filter_complex', round, '-frames:v', 1, still)
    await run('cwebp', ['-quiet', '-q', '88', '-m', '6', still, '-o', `${name}.webp`])
    console.log(`film-${scheme}.avif`, `${Math.round(statSync(`${name}.avif`).size / 1024)} KB`)
  }))
}
if (wanted('stills')) {
  await shoot(join(tmp, 'stills'), paper)
  await cards(join(tmp, 'stills'), out)
}
if (!process.env.DEMO_TMP) rmSync(tmp, { recursive: true, force: true })
