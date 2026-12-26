// 主页的静图：stills.mjs 截下的画面，和视频一样摆成一张纸从桌边伸出来，旁边一句大字。
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { SIZE } from './take.mjs'

const WIDE = 1600
const THEMES = ['rose', 'gruvbox', 'nord', 'tokyo']

/** 各张上的字、画面取窗口里的哪一块（左、上、宽），纸摆在哪里（左、上），整张多高。 */
const CARDS = {
  changes: { words: ['You never lose', 'your place.'], from: [34, 128, 756], at: [664, 84], tall: 760 },
  options: { words: ['You get', 'the last word.'], from: [24, 86, 776], at: [664, 84], tall: 740 },
  translation: { words: ['Read it in your own language.'], from: [28, 62, 1092], at: [92, 236], tall: 726 },
  compare: { words: ['Go back', 'whenever', 'you like.'], from: [262, 0, 918], at: [664, 84], tall: 760 },
  themes: { words: ['Easy on the eyes at 2 a.m.'], from: [0, 0, 1180], at: [92, 236], tall: 800 }
}

const data = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`

function page({ words, from: [x, y, w], at: [left, top], tall }, pictures, night, font) {
  const [desk, ink, rim, shade] = night ? ['#1f1e1d', '#f0eee6', 'rgb(255 250 240 / 0.1)', 'rgb(0 0 0 / 0.5)'] : ['#f0eee6', '#1f1e1d', 'rgb(60 44 24 / 0.1)', 'rgb(72 52 28 / 0.16)']
  const z = (WIDE - left) / w
  const beside = left > WIDE / 3
  // 几种配色斜着各取一条
  const n = pictures.length
  const edge = (i, down) => (i % n ? `${(i * 100) / n + (down ? -3.4 : 3.4)}%` : `${(i * 100) / n}%`)
  const cut = (i) => (n > 1 ? `clip-path:polygon(${edge(i)} 0, ${edge(i + 1)} 0, ${edge(i + 1, true)} 100%, ${edge(i, true)} 100%)` : '')
  return `<!doctype html><style>
    @font-face { font-family: Face; src: url('${font}'); }
    * { box-sizing: border-box; margin: 0; }
    main { position: relative; width: ${WIDE}px; height: ${tall}px; border-radius: 24px; background: ${desk}; overflow: hidden; -webkit-font-smoothing: antialiased; }
    h1 { position: absolute; left: 92px; top: ${beside ? `${tall / 2}px` : `${top / 2 + 6}px`}; transform: translateY(-50%); color: ${ink}; font: 80px/90px Face; letter-spacing: -0.026em; white-space: nowrap; }
    .sheet { position: absolute; left: ${left}px; top: ${top}px; right: -40px; bottom: -40px; border-radius: 16px 0 0 0; box-shadow: 0 30px 90px ${shade}, 0 6px 22px color-mix(in srgb, ${shade} 45%, transparent); }
    .lens { position: absolute; inset: 0; border-radius: inherit; overflow: hidden; }
    .sheet::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px ${rim}; }
    .strip { position: absolute; inset: 0 40px 0 0; }
    img { position: absolute; width: ${SIZE[0] * z}px; left: ${-x * z}px; top: ${-y * z}px; }
  </style><main><h1>${words.join('<br>')}</h1><div class="sheet"><div class="lens">${pictures.map((p, i) => `<div class="strip" style="${cut(i)}"><img src="${p}"></div>`).join('')}</div></div></main>`
}

export async function cards(dir, out, only = Object.keys(CARDS)) {
  mkdirSync(out, { recursive: true })
  const font = data(execFileSync('kpsewhich', ['SourceSerif4-Regular.otf']).toString().trim(), 'font/otf')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const tab = await browser.newPage({ deviceScaleFactor: 1.25 })
    for (const name of only)
      for (const scheme of ['light', 'dark']) {
        const card = CARDS[name]
        const pictures = (name === 'themes' ? THEMES.map((t) => `theme-${t}`) : [`${name}-${scheme}`]).map((f) => data(join(dir, `${f}.png`), 'image/png'))
        await tab.setViewportSize({ width: WIDE, height: card.tall })
        await tab.setContent(page(card, pictures, scheme === 'dark', font))
        await tab.evaluate(() => Promise.all([document.fonts.load('80px Face'), ...[...document.images].map((i) => i.decode())]))
        const png = join(out, `${name}-${scheme}.png`)
        writeFileSync(png, await tab.screenshot({ omitBackground: true }))
        execFileSync('cwebp', ['-quiet', '-q', '88', '-m', '6', png, '-o', join(out, `${name}-${scheme}.webp`)])
        rmSync(png)
      }
  } finally {
    await browser.close()
  }
}
if (process.argv[1].endsWith('cards.mjs')) await cards(resolve(process.argv[2]), resolve(process.argv[3]), process.argv[4]?.split(','))
