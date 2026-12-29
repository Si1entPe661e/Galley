// 主页的静图：真实操作出几个画面，截下来交给 cards.mjs。几组画面各开一个应用，可以同时拍。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SIZE } from './take.mjs'

const CODEX = { ZHUPI_CODEX: resolve('scripts/demo/codex.mjs'), DEMO_WAIT: '300' }

/** 拍的时候用的几样操作。 */
async function studio(dir, ui, size, bare = false) {
  const { ready, row } = await import(resolve('test/driver.mjs'))
  const { page } = ui
  await ui.app.evaluate(({ BrowserWindow }, [w, h]) => {
    const [win] = BrowserWindow.getAllWindows()
    win.setMinimumSize(300, 300)
    win.setSize(w, h)
  }, size)
  await page.addStyleTag({ content: '* { scrollbar-width: none !important; caret-color: transparent !important; }' + (bare ? ' .toolbar, .tools { opacity: 0 !important; }' : '') })
  await page.waitForTimeout(900)
  const s = {
    page, row,
    press: (sel, i = 0) => page.locator(sel).nth(i).evaluate((e) => e.click()),
    ink: (name) => s.press(`.tools [data-ink="${name}"]`),
    /** 明暗各拍一张，at 记下画面里几样东西的位置。 */
    async both(name, at = {}, rest = [size[0] / 2, size[1] - 5]) {
      if (rest) await page.mouse.move(...rest)
      const spots = {}
      for (const [k, loc] of Object.entries(at)) { const b = await loc.boundingBox(); spots[k] = [b.x, b.y, b.width, b.height] }
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme })
        await page.waitForTimeout(1000)
        await page.screenshot({ path: join(dir, `${name}-${scheme}.png`) })
      }
      await page.emulateMedia({ colorScheme: 'light' })
      writeFileSync(join(dir, `${name}.json`), JSON.stringify({ size, ...spots }))
    },
    async submit(n) {
      await s.press('.dock .primary')
      await ready(page, n, 60000)
      await page.waitForFunction(() => !document.querySelector('.toolbar .spinner, .dock .spinner'), null, { timeout: 60000 })
    },
    view: (n) => page.locator('.toolbar .center [role=radio]').nth(n).click(),
    open: (name) => row(page, name).locator('button').first().click(),
    async speak(label) {
      await page.locator('.account').click()
      await page.getByRole('tab', { name: 'General' }).click()
      await page.getByLabel('Native language').selectOption({ label })
      await page.keyboard.press('Escape')
      await page.locator('.settings').waitFor({ state: 'detached' })
      await page.evaluate(() => document.activeElement?.blur())
    },
    /** 让这句话停在窗口里这么高的地方。 */
    async lift(text, y) {
      await page.evaluate(([text, y]) => {
        const e = [...document.querySelectorAll('.pane .textLayer span')].find((x) => x.textContent.includes(text))
        e.closest('.pane').scrollTop += e.getBoundingClientRect().top - y
      }, [text, y])
      await page.waitForTimeout(500)
    },
    at: (text) => page.evaluate((text) => { const b = [...document.querySelectorAll('.pane .textLayer span')].find((x) => x.textContent.includes(text)).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom] }, text)
  }
  return s
}

const shots = {
  /** 改在原处、挑一种说法、译文放在旁边。 */
  async reading(s, ui) {
    const { page } = s
    await s.speak('简体中文')
    await s.ink('orange')
    await ui.note('It is very important', 'already noisy.', 'Cut the throat-clearing')
    await ui.note('A lot of people', 'in the literature', 'Say this in half the words', 3)
    await ui.note('Our estimate', 'in average exposure', 'Does 0.61 square with Table 1?')
    await ui.note('We think that', 'is maybe', 'Too hedgy')
    await s.submit(2)
    await page.locator('[aria-label="Hide Sidebar"]').click()
    await s.view(1)
    await page.locator('.pane').evaluate((e) => (e.scrollTop = 170))
    await s.both('changes')
    await page.locator('.rows .row').nth(1).click()
    await page.locator('.change-panel').waitFor()
    await s.both('options', { panel: page.locator('.change-panel') })
    // 译过的是第三种说法
    await page.locator('.option').nth(3).click()
    await page.keyboard.press('Escape')
    await page.locator('[aria-label="Hide Inspector"]').click()
    await page.locator('.toolbar .translate').click()
    await page.locator('.menu > [role=menuitemradio]').nth(3).click()
    await page.locator('.menus').waitFor({ state: 'detached' })
    await page.waitForFunction(() => { const all = [...document.querySelectorAll('.told:not(.bench)')]; return all.length > 6 && !all.some((e) => e.matches('.waiting')) })
    // 露出标题
    await page.locator('.pane').evaluateAll((all) => all.forEach((p) => (p.scrollTop = 92)))
    await page.waitForTimeout(600)
    await s.both('translation')
  },

  /** 同一个窗口，几种配色。 */
  async themes(s, ui, dir) {
    const { page } = s
    await s.ink('orange')
    await ui.note('It is very important', 'already noisy.', 'Cut the throat-clearing')
    await ui.note('A lot of people', 'in the literature', 'Say this in half the words', 3)
    await ui.note('Our estimate', 'in average exposure', 'Does 0.61 square with Table 1?')
    await ui.note('We think that', 'is maybe', 'Too hedgy')
    await s.submit(2)
    await s.view(1)
    await page.locator('.pane').evaluate((e) => (e.scrollTop = 92))
    for (const [name, scheme] of [['Rosé Pine', 'light'], ['Gruvbox', 'light'], ['Nord', 'dark'], ['Tokyo Night', 'dark']]) {
      await page.locator('.account').click()
      await page.getByRole('tab', { name: 'Appearance' }).click()
      await page.getByRole('radio', { name }).click()
      await page.keyboard.press('Escape')
      await page.locator('.settings').waitFor({ state: 'detached' })
      await page.evaluate(() => document.activeElement?.blur())
      await page.emulateMedia({ colorScheme: scheme })
      await page.mouse.move(640, 735)
      await page.waitForTimeout(1100)
      await page.screenshot({ path: join(dir, `theme-${name.split(' ')[0].toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}.png`) })
    }
  },

  /** 从原稿改出两版，放在一页上比。 */
  async compare(s, ui) {
    const { page } = s
    await ui.note('It is very important', 'already noisy.', 'Cut the throat-clearing')
    await ui.note('A lot of people', 'in the literature', 'Say this in half the words', 3)
    await ui.note('We think that', 'is maybe', 'Too hedgy')
    await s.submit(2)
    await s.open('Original')
    await ui.note('It is very important', 'quiet', 'Shorter')
    await ui.note('Households who dislike', 'dislike', 'Tighten')
    await ui.note('The rest of the paper', 'as follows', 'Drop the roadmap')
    await s.submit(3)
    await s.row(page, 'Version 2').hover()
    await s.row(page, 'Version 2').locator('.tick').click()
    await page.locator('.picked .pill').click()
    await page.locator('.legend').waitFor()
    await s.view(1)
    await page.waitForFunction(() => document.querySelectorAll('.pane .boxes path').length > 2)
    await page.locator('.pane').evaluate((e) => (e.scrollTop = 0))
    await page.waitForTimeout(500)
    await s.both('compare', { tree: page.locator('.tree') })
  },

  /** 三处绿的归成一组。 */
  async groups(s, ui) {
    const { page } = s
    await s.press('.sidebar [aria-label="Hide Sidebar"]')
    await s.ink('green')
    for (const [from, to] of [['Airports are important', 'for cities.'], ['The main challenge', 'not randomly assigned.'], ['We think that', 'is maybe']]) await ui.note(from, to, '')
    await page.locator('.dock .pill', { hasText: 'Group' }).click()
    await page.locator('.kinds [data-ink=green]').click()
    await page.locator('.dock input').fill('Tone')
    await page.locator('.dock textarea').first().fill('Plain and sure of itself, like the abstract')
    await page.waitForTimeout(500)
    await s.both('groups', { inspector: page.locator('.inspector'), dock: page.locator('.dock') })
  },

  /** 批注里 @ 一个 Skill，菜单开着。 */
  async skills(s, ui) {
    const { page } = s
    await s.press('.sidebar [aria-label="Hide Sidebar"]')
    await s.press('[aria-label="Hide Inspector"]')
    await s.ink('purple')
    await s.lift('This pattern is consistent', 200)
    await ui.select('This pattern is consistent', 'noisy neighborhoods.')
    await s.lift('This pattern is consistent', 200)
    await page.keyboard.type('Rewrite with @')
    await page.locator('.mention [role=option]', { hasText: 'humanizer' }).first().waitFor()
    await page.keyboard.type('h')
    await page.waitForTimeout(500)
    await s.both('skills', { composer: page.locator('.composer'), menu: page.locator('.mention') }, null)
  },

  /** 框一张表、说一句；改好以后。 */
  async tables(s, ui) {
    const { page } = s
    await s.press('.sidebar [aria-label="Hide Sidebar"]')
    await s.press('[aria-label="Hide Inspector"]')
    await s.ink('orange')
    await s.press('.tools [aria-label="Area"]')
    await s.lift('Table 1: ', 260)
    const [a, b] = [await s.at('Table 1: '), await s.at('Observations')]
    await page.mouse.move(a[0] - 14, a[1] - 8)
    await page.mouse.down()
    await page.mouse.move(a[2] - 60, b[3], { steps: 5 })
    await page.mouse.move(a[2] + 14, b[3] + 12, { steps: 5 })
    await page.mouse.up()
    await page.locator('.composer').waitFor()
    await page.keyboard.type('Add significance stars')
    await page.waitForTimeout(400)
    await s.both('table-before', { composer: page.locator('.composer') }, null)
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })
    await s.submit(2)
    await s.view(1)
    await page.waitForFunction(() => document.querySelectorAll('.boxes path[data-change]').length > 0)
    await page.waitForTimeout(1500)
    await s.lift('Figure 1: ', 200)
    await s.both('table-after')
  },

  /** 没有字可选的地方贴一张便签。 */
  async notes(s, ui) {
    const { page } = s
    await s.press('.sidebar [aria-label="Hide Sidebar"]')
    await s.press('[aria-label="Hide Inspector"]')
    await s.ink('yellow')
    await s.lift('Our estimate implies', 330)
    await s.press('.tools [aria-label="Sticky Note"]')
    const [, y] = await s.at('The main challenge')
    const [, , right] = await s.at('to noise, and the noise')
    await page.mouse.click(right + 20, y + 22)
    await page.locator('.composer').waitFor()
    await page.keyboard.type('Say where the data come from')
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })
    await page.waitForTimeout(500)
    await s.both('notes')
  },

  /** 两个人在同一页上写，页边和列表里看得出是谁。 */
  async people(s, ui, dir, size) {
    const { reopen } = await import(resolve('test/driver.mjs'))
    await s.ink('orange')
    await ui.note('It is very important', 'already noisy.', 'Cut the throat-clearing')
    await ui.note('Our estimate', 'in average exposure', 'Does 0.61 square with Table 1?')
    await ui.close()
    const data = join(ui.base, 'data ben')
    mkdirSync(data, { recursive: true })
    writeFileSync(join(data, 'settings.json'), JSON.stringify({ me: 'ben', name: 'Ben', model: null, effort: 'low', recents: [ui.root], lastPdf: {}, language: 'en' }))
    const other = await reopen(ui, { ...CODEX, ZHUPI_DATA: data, ZHUPI_CACHE: join(ui.base, 'cache ben') })
    const b = await studio(dir, other, size, true)
    await b.press('.sidebar [aria-label="Hide Sidebar"]')
    await b.ink('blue')
    await other.note('A lot of people', 'in the literature', 'Say this in half the words')
    await other.note('We think that', 'is maybe', 'Too hedgy')
    await b.page.waitForFunction(() => document.querySelectorAll('.page .author').length > 3)
    await b.lift('Abstract', 60)
    await b.both('people', { inspector: b.page.locator('.inspector'), page: b.page.locator('.pane .page').first() })
    return other
  }
}
const SIZES = { groups: [1180, 1000], skills: [868, 900], tables: [868, 900], notes: [868, 900], people: [1180, 900] }
/** 只拍纸面的几张，工具栏不进画面。 */
const BARE = Object.keys(SIZES)

export async function shoot(dir, paper, only = Object.keys(shots)) {
  process.env.DEMO_SCALE = '3'
  const { launch } = await import(resolve('test/driver.mjs'))
  mkdirSync(dir, { recursive: true })
  const jobs = [...only]
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let name; (name = jobs.shift()); ) {
      const size = SIZES[name] ?? SIZE
      const ui = await launch({ fixture: paper, language: 'en', env: CODEX })
      const last = (await shots[name](await studio(dir, ui, size, BARE.includes(name)), ui, dir, size)) ?? ui
      if (last.errors.length) console.error(name, last.errors)
      await last.close()
    }
  }))
}
if (process.argv[1].endsWith('stills.mjs')) await shoot(resolve(process.argv[2]), resolve(process.argv[3]), process.argv[4]?.split(','))
