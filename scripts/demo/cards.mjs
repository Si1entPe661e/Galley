// 主页的静图：stills.mjs 截下的画面，和视频用一样的彩纸、大字和手绘插图。
import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'

const THEMES = ['rose', 'gruvbox', 'nord', 'tokyo'].map((t) => `theme-${t}`)

/**
 * 各张的样子：size 整张多大，field 纸色，words 几行字、at 写在哪里、type 多大；art 插图在哪里、多大；
 * sheets 里每张画面摆在 box（左、上、宽、高），取窗口里从 from（左、上、宽）开始的一块。
 * 半宽的几张两两并排，字和插图按 800 宽来写。at 给出 stills.mjs 记下的位置。
 */
const CARDS = {
  groups: ({ inspector: [x, y, w, h] }) => ({
    size: [800, 880], field: 'sage', words: ['Say it once', 'for all of them.'], at: [56, 50], type: 64,
    art: { name: 'lasso', at: [592, 40], size: 164, fill: 'moss', accent: 'terra', w: 10 },
    sheets: [{ shot: 'groups', box: [56, 234, 452, 384], from: [x, y, w] }, { shot: 'groups', box: [292, 556, 452, 284], from: [x, y + h - 193.5, w] }]
  }),
  skills: ({ composer: [, y] }) => ({
    size: [800, 880], field: 'heather', words: ['Call in', 'a skill.'], at: [56, 50], type: 64,
    art: { name: 'puzzle', at: [574, 36], size: 176, fill: 'violet', w: 10 },
    sheets: [{ shot: 'skills', box: [56, 234, 784, 690], from: [104, y - 92, 548] }]
  }),
  tables: ({ composer: [, y] }) => ({
    size: [800, 880], field: 'rose', words: ['Tables,', 'too.'], at: [56, 50], type: 64,
    art: { name: 'stars', at: [562, 34], size: 190, fill: 'gold', w: 10 },
    sheets: [{ shot: 'table-before', box: [56, 222, 532, 376], from: [232, y - 165, 404] }, { shot: 'table-after', box: [212, 622, 532, 226], from: [232, 238, 404] }]
  }),
  notes: () => ({
    size: [800, 880], field: 'kraft', words: ['Nothing to highlight?', 'Leave a note.'], at: [56, 50], type: 64,
    art: { name: 'pin', at: [640, 104], size: 128, fill: 'cream', accent: 'terra', w: 12 },
    sheets: [{ shot: 'notes', box: [-40, 234, 800, 690], from: [374, 140, 470] }]
  }),
  changes: () => ({
    size: [1600, 780], field: 'sky', words: ['You never lose', 'your place.'], at: [92, 366], type: 84,
    art: { name: 'ribbon', at: [44, -36], size: 330, fill: 'terra', w: 6 },
    sheets: [{ shot: 'changes', box: [664, 84, 976, 760], from: [44, 128, 784] }]
  }),
  options: ({ panel: [x, , w] }) => ({
    size: [1600, 760], field: 'clay', words: ['You get', 'the last word.'], at: [92, 128], type: 84,
    art: { name: 'pencil', at: [150, 408], size: 236, fill: 'gold', w: 9 },
    sheets: [{ shot: 'options', box: [664, 84, 976, 740], from: [x - 14, 86, (w + 28) * (976 / 936)] }]
  }),
  translation: () => ({
    size: [1600, 760], field: 'sand', words: ['Read it in your own language.'], at: [92, 84], type: 84,
    art: { name: 'bubbles', at: [1300, 24], size: 196, fill: 'fig', w: 9 },
    sheets: [{ shot: 'translation', box: [92, 246, 1548, 560], from: [28, 62, 1092] }]
  }),
  compare: ({ tree: [x, y, w, h] }) => ({
    size: [1600, 820], field: 'sage', words: ['Go back', 'whenever', 'you like.'], at: [92, 72], type: 84,
    art: { name: 'branch', at: [428, 70], size: 262, fill: 'moss', w: 7 },
    sheets: [{ shot: 'compare', box: [720, 84, 920, 780], from: [262, 0, 918] }, { shot: 'compare', box: [92, 440, 500, (h + 16) * (500 / (w + 8))], from: [x - 4, y - 8, w + 8] }]
  }),
  people: ({ inspector: [x, y, w], page: [px] }) => ({
    size: [1600, 760], field: 'rose', words: ['Bring your', 'coauthor.'], at: [92, 92], type: 84,
    art: { name: 'mugs', at: [84, 330], size: 330, fill: 'fig', w: 7 },
    sheets: [{ shot: 'people', box: [560, 84, 760, 760], from: [px + 34, 40, 640] }, { shot: 'people', box: [1100, 178, 440, 532], from: [x, y, w] }]
  }),
  themes: () => ({
    size: [1600, 820], field: 'heather', words: ['Easy on the eyes at 2 a.m.'], at: [92, 84], type: 84,
    art: { name: 'moon', at: [1300, 28], size: 190, fill: 'gold', w: 9 },
    sheets: [{ shots: THEMES, box: [92, 246, 1548, 620], from: [0, 0, 1180] }]
  })
}

const data = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`

function page(card, picture, wide, night, css, ink) {
  const { size: [w, h], field, words, at, type, art, sheets } = card
  const sheet = ({ shot, shots = [shot], box: [x, y, bw, bh], from: [fx, fy, fw] }) => {
    const z = bw / fw
    const n = shots.length
    // 几种配色斜着各取一条
    const edge = (i, down) => (i % n ? `${(i * 100) / n + (down ? -3.4 : 3.4)}%` : `${(i * 100) / n}%`)
    const cut = (i) => (n > 1 ? `clip-path:polygon(${edge(i)} 0, ${edge(i + 1)} 0, ${edge(i + 1, true)} 100%, ${edge(i, true)} 100%)` : '')
    return `<div class="sheet" style="left:${x}px;top:${y}px;width:${bw}px;height:${bh}px;border-radius:20px"><div class="lens">${shots.map((s, i) => `<div style="position:absolute;inset:0;${cut(i)}"><img src="${picture(s)}" style="position:absolute;width:${wide(s) * z}px;left:${-fx * z}px;top:${-fy * z}px"></div>`).join('')}</div></div>`
  }
  return `<!doctype html><style>${css}
    body { background: transparent; }
    main { position: relative; width: ${w}px; height: ${h}px; border-radius: 24px; background: var(--${field}); overflow: hidden; }
    h1 { position: absolute; left: ${at[0]}px; top: ${at[1]}px; font: ${type}px/${Math.round(type * 1.12)}px Face; letter-spacing: -0.028em; white-space: nowrap; }
    #art { position: absolute; left: ${art.at[0]}px; top: ${art.at[1]}px; width: ${art.size}px; height: ${art.size}px; }
  </style><body class="${night ? 'night' : ''}"><main><h1>${words.join('<br>')}</h1><div id="art"></div>${sheets.map(sheet).join('')}</main>
  <script type="module">${ink}
    const color = (name) => getComputedStyle(document.body).getPropertyValue('--' + name).trim()
    draw(document.querySelector('#art'), '${art.name}', { ink: color('ink'), fill: color('${art.fill}'), accent: color('${art.accent ?? art.fill}'), w: ${art.w} })(1)
    await Promise.all([document.fonts.load('80px Face'), ...[...document.images].map((i) => i.decode())])
    document.body.dataset.ready = ''
  </script>`
}

export async function cards(dir, out, only = Object.keys(CARDS)) {
  mkdirSync(out, { recursive: true })
  const font = data(execFileSync('kpsewhich', ['SourceSerif4-Regular.otf']).toString().trim(), 'font/otf')
  const css = readFileSync('scripts/demo/paper.css', 'utf8').replace('serif.otf', font)
  const ink = readFileSync('scripts/demo/ink.js', 'utf8')
  const spots = (name) => { try { return JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) } catch { return {} } }
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const jobs = only.flatMap((name) => ['light', 'dark'].map((scheme) => [name, scheme]))
  try {
    await Promise.all(Array.from({ length: 4 }, async () => {
      const [half, full] = await Promise.all([2, 1.25].map((deviceScaleFactor) => browser.newPage({ deviceScaleFactor })))
      for (let job; (job = jobs.shift()); ) {
        const [name, scheme] = job
        const card = CARDS[name](spots(name === 'tables' ? 'table-before' : name))
        const tab = card.size[0] < 1000 ? half : full
        const picture = (shot) => data(join(dir, shot.startsWith('theme-') ? `${shot}.png` : `${shot}-${scheme}.png`), 'image/png')
        await tab.setViewportSize({ width: card.size[0], height: card.size[1] })
        await tab.setContent(page(card, picture, (shot) => spots(shot).size?.[0] ?? 1180, scheme === 'dark', css, ink))
        await tab.locator('body[data-ready]').waitFor()
        const png = join(out, `${name}-${scheme}.png`)
        writeFileSync(png, await tab.screenshot({ omitBackground: true }))
        await promisify(execFile)('cwebp', ['-quiet', '-q', '88', '-m', '6', png, '-o', join(out, `${name}-${scheme}.webp`)])
        rmSync(png)
      }
    }))
  } finally {
    await browser.close()
  }
}
if (process.argv[1].endsWith('cards.mjs')) await cards(resolve(process.argv[2]), resolve(process.argv[3]), process.argv[4]?.split(','))
