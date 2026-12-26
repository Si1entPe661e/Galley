// 主页的静图：stills.mjs 截下的画面，取一块放大，摆在和视频同色的底上。
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { SIZE } from './take.mjs'

const WIDE = 1200
const EDGE = 72
const THEMES = ['rose', 'gruvbox', 'nord', 'tokyo']

/** 各张取窗口里的哪一块：左、上、宽、高。 */
const CROPS = {
  changes: [34, 128, 756, 440],
  options: [24, 76, 776, 552],
  compare: [300, 0, 880, 560]
}

const url = (file) => `data:image/png;base64,${readFileSync(file).toString('base64')}`

function page(night, height, inside, bare) {
  const [paper, rim, shade] = night ? ['#1f1e1d', 'rgb(255 250 240 / 0.12)', 'rgb(0 0 0 / 0.5)'] : ['#f0eee6', 'rgb(60 44 24 / 0.1)', 'rgb(72 52 28 / 0.17)']
  return `<!doctype html><style>
    * { box-sizing: border-box; margin: 0; }
    main { position: relative; width: ${WIDE}px; height: ${height + EDGE * 2}px; border-radius: 18px; background: ${paper}; overflow: hidden; }
    .lens { position: absolute; inset: ${EDGE}px; border-radius: 18px; overflow: hidden; box-shadow: 0 26px 70px ${shade}, 0 5px 16px color-mix(in srgb, ${shade} 40%, transparent); }
    .lens::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px ${rim}; }
    img { position: absolute; display: block; }
  </style><main>${bare ? inside : `<div class="lens">${inside}</div>`}</main>`
}

export async function cards(dir, out) {
  mkdirSync(out, { recursive: true })
  const lens = WIDE - EDGE * 2
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const tab = await browser.newPage({ deviceScaleFactor: 1.6 })
  const save = async (name, night, height, inside, bare) => {
    await tab.setViewportSize({ width: WIDE, height: Math.round(height) + EDGE * 2 })
    await tab.setContent(page(night, Math.round(height), inside, bare))
    await tab.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth))
    const png = join(out, `${name}.png`)
    writeFileSync(png, await tab.screenshot({ omitBackground: true }))
    execFileSync('cwebp', ['-quiet', '-q', '88', '-m', '6', png, '-o', join(out, `${name}.webp`)])
    rmSync(png)
  }
  try {
    for (const [name, [x, y, w, h]] of Object.entries(CROPS))
      for (const scheme of ['light', 'dark']) {
        const z = lens / w
        await save(`${name}-${scheme}`, scheme === 'dark', h * z, `<img src="${url(join(dir, `${name}-${scheme}.png`))}" style="width:${SIZE[0] * z}px;left:${-x * z}px;top:${-y * z}px">`)
      }
    // 四种配色，一格一扇窗
    const gap = 28
    const w = (lens - gap) / 2
    const h = (w * SIZE[1]) / SIZE[0]
    const all = THEMES.map((t, i) => `<div class="lens" style="inset:auto;left:${EDGE + (i % 2) * (w + gap)}px;top:${EDGE + (i >> 1) * (h + gap)}px;width:${w}px;height:${h}px;border-radius:12px"><img src="${url(join(dir, `theme-${t}.png`))}" style="width:${w}px;left:0;top:0"></div>`)
    for (const scheme of ['light', 'dark']) await save(`themes-${scheme}`, scheme === 'dark', h * 2 + gap, all.join(''), true)
  } finally {
    await browser.close()
  }
}
if (process.argv[1].endsWith('cards.mjs')) await cards(resolve(process.argv[2]), resolve(process.argv[3]))
