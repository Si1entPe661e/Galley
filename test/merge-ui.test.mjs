import assert from 'node:assert/strict'
import { cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { answer, launch, reopen, row, slow } from './driver.mjs'

const file = (root) => join(root, '.galley', readdirSync(join(root, '.galley')).find((f) => f.endsWith('.json') && !f.startsWith('.')))
const state = (root) => JSON.parse(readFileSync(file(root), 'utf8'))
/** 界面先更新，记录随后才写到磁盘，两边都要等。 */
const ready = async ({ page, root }, n) => {
  await until(() => state(root).versions.filter((v) => v.status === 'ready').length === n, '写到磁盘', 25000)
  await page.waitForFunction(() => document.querySelector('.tree .node.current.ready') && !document.querySelector('.tree .node:is(.writing, .compiling)'))
}
/** 展开收起来的版本。 */
const unfold = (page) => page.locator('.tree .toggle[aria-expanded="false"]').click()
const names = (page) => page.locator('.tree .name').allInnerTexts()
const source = (root, v, file = 'sections/intro.tex') => readFileSync(join(root, '.galley/objects', v.sources[file]), 'utf8')
const go = async (page, name) => {
  await row(page, name).locator('button').first().click()
  await page.locator(`.tree button[aria-current="true"]`, { hasText: name }).waitFor()
}
const until = async (get, what, ms = 8000) => {
  for (let i = 0; i < (ms / 100) * slow; i++) {
    if (await get()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.fail(what)
}

/** 原稿之下两个分支：都改了首句，各自又改了别处。 */
async function branches(ui) {
  const { page } = ui
  await ui.note('Airports are important', 'for cities.', '换成 Airports shape cities.')
  await ui.note('The main challenge', 'randomly assigned', '更有力')
  await page.locator('.dock .primary').click()
  await ready(ui, 2)
  await go(page, '原稿')
  await ui.note('Airports are important', 'for cities.', '换成 Airports are costly neighbors.')
  await ui.note('The rest of the paper', 'as follows', '删除')
  await page.locator('.dock .primary').click()
  await ready(ui, 3)
}

test('选中版本：比较两版与三版的差异', { timeout: 60000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await branches(ui)
    // 点行尾的圆圈，当前版本一并选中
    await row(page, '版本 2').hover()
    await row(page, '版本 2').locator('.tick').click()
    assert.deepEqual(await page.locator('.tick[aria-checked="true"]').evaluateAll((l) => l.map((e) => e.ariaLabel)), ['选择 版本 2', '选择 版本 3'])
    if (process.env.SHOTS) await ui.shot('pick-light')
    await page.locator('.picked .pill').click()
    await page.waitForFunction(() => ['old', 'new'].every((s) => new Set([...document.querySelectorAll(`.pane[data-side="${s}"] .boxes path[data-change]`)].map((p) => p.dataset.change)).size === 3))
    assert.deepEqual(await page.locator('.toolbar .center [role=radio]').allInnerTexts(), ['版本 2', '版本 3', '对照'])
    assert.equal(await page.locator('.rows .row').count(), 3)
    assert.match(await page.locator('.pane[data-side="new"] .patch').first().innerText(), /costly neighbors/)
    // 线型表示这处是哪个版本改的，两侧一致；两版都改过的首句用各自的线型，并在页边列出
    const lines = (side) => page.locator(`.pane[data-side="${side}"] .boxes path[data-change]:not(.rest)`).evaluateAll((l) => l.map((p) => p.style.strokeDasharray.replace(/px|,/g, '')))
    const [solid, dash, dot] = ['none', '4 4.5', '0 3.7']
    assert.deepEqual([await lines('old'), await lines('new')], [[solid, solid, dash], [dash, solid, dash]])
    assert.deepEqual(await page.locator('.legend li').allInnerTexts().then((l) => l.map((t) => t.replace(/\s+/g, ' '))), ['版本 2 2 处', '版本 3 2 处'])
    for (const side of ['old', 'new']) assert.deepEqual(await page.locator(`.pane[data-side="${side}"] .badge`).evaluateAll((l) => l.map((b) => [b.ariaLabel, b.querySelectorAll('.line-key').length])), [['版本 2、版本 3', 2]])
    assert.deepEqual(await page.locator('.rows .row').evaluateAll((l) => l.map((r) => r.querySelectorAll('.line-key').length)), [2, 1, 1])
    // 左侧是版本 2，看到的是它改过的文字
    await page.waitForFunction(() => /Airports shape cities/.test(document.querySelector('.pane[data-side="old"] .textLayer')?.textContent))
    // 框落在对应的句子上，页边的线型上下排开
    const off = await page.evaluate(() => {
      const pane = document.querySelector('.pane[data-side="old"]')
      const word = [...pane.querySelectorAll('.textLayer span')].find((e) => e.textContent.startsWith('Airports shape')).getBoundingClientRect()
      const box = pane.querySelector('.boxes path[data-change]:not(.rest)').getBoundingClientRect()
      const [a, b] = [...pane.querySelectorAll('.badge .line-key')].map((e) => e.getBoundingClientRect())
      return { x: Math.abs(box.left - word.left), y: Math.abs((box.top + box.bottom - word.top - word.bottom) / 2), keys: b.top - a.top }
    })
    assert.ok(off.x < 5 && off.y < 5 && off.keys > 3, JSON.stringify(off))
    await page.locator('.rows .row').first().click()
    await page.locator('.change-panel').waitFor()
    assert.deepEqual(await page.locator('.change-panel .option b').allInnerTexts(), ['版本 2', '版本 3'])
    assert.equal(await page.locator('.change-panel footer').count(), 0)
    if (process.env.SHOTS) for (const colorScheme of ['dark', 'light']) { await page.emulateMedia({ colorScheme }); await page.waitForTimeout(900); await ui.shot(`compare-${colorScheme}`) }
    await page.keyboard.press('Escape')
    await page.locator('.change-panel').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.toolbar [aria-label="结束比较"]').count(), 1, '先收起面板，比较还在')

    // 加选原稿，变成三版比较，可以换右侧看哪一版
    await row(page, '原稿').locator('.tick').click()
    await page.locator('.focus').waitFor()
    assert.deepEqual(await page.locator('.toolbar .center [role=radio]').allInnerTexts(), ['原稿', '版本 2', '版本 3', '对照'])
    await page.waitForFunction(() => document.querySelectorAll('.pane[data-side="new"] .cut').length > 0)
    // 原稿没有改动；已有版本的线型不变
    assert.deepEqual(await page.locator('.legend li').allInnerTexts().then((l) => l.map((t) => t.replace(/\s+/g, ' '))), ['原稿', '版本 2 2 处', '版本 3 2 处'])
    assert.deepEqual(await page.locator('.legend line').evaluateAll((l) => l.map((e) => e.style.strokeDasharray.replace(/px|,/g, ''))), [dot, solid, dash])
    await page.locator('.focus [role=radio]').first().click()
    await page.waitForFunction(() => [...document.querySelectorAll('.pane[data-side="new"] .patch')].some((e) => e.textContent.includes('shape cities')))
    if (process.env.SHOTS) { await page.waitForTimeout(700); await ui.shot('compare-three') }
    await page.keyboard.press('Escape')
    await page.locator('.picked').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.toolbar [aria-label="结束比较"]').count(), 0)
    assert.equal(state(ui.root).versions.length, 3, '比较不产生版本')

    // 已经包含在内的版本不必合并；写了要求才可以
    await page.keyboard.down('Meta')
    await row(page, '原稿').locator('button').first().click()
    await page.keyboard.up('Meta')
    assert.ok(await page.locator('.picked .primary').isDisabled())
    await page.locator('.picked textarea').fill('首段用原稿')
    assert.ok(await page.locator('.picked .primary').isEnabled())
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('名字很长的版本：放不下的用省略号，旁边的数目和按钮不被挤走；结束比较后底块在所选的视图下', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  const NAME = 'Reviewer_3_shorter_introduction_and_a_better_conclusion_for_the_camera_ready_copy'
  const press = (keys) =>
    ui.app.evaluate(({ Menu }, keys) => {
      const all = (items) => items.flatMap((i) => (i.submenu ? all(i.submenu.items) : [i]))
      all(Menu.getApplicationMenu().items).find((i) => i.accelerator === keys).click()
    }, keys)
  /** 各个 sel 伸出 box 多少；里面的名字都省略了。 */
  const over = async (box, sel) => {
    await page.locator(`${box} ${sel}`).first().waitFor()
    const out = await page.evaluate(([box, sel]) => {
      const edge = document.querySelector(box).getBoundingClientRect().right
      const names = [...document.querySelectorAll(`${box} .name`)].filter((e) => e.textContent.startsWith('Reviewer'))
      return { cut: names.length > 0 && names.every((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow === 'ellipsis'), out: [...document.querySelectorAll(`${box} ${sel}`)].map((e) => Math.round(e.getBoundingClientRect().right - edge)).filter((n) => n > 0) }
    }, [box, sel])
    assert.deepEqual(out, { cut: true, out: [] }, box)
  }
  const NEW = row(page, NAME)
  try {
    await branches(ui)
    await press('Alt+Cmd+Return')
    await page.locator('.tree input').waitFor()
    await page.keyboard.type(NAME)
    await page.keyboard.press('Enter')
    await NEW.waitFor()
    for (const name of ['版本 2', '原稿']) {
      await row(page, name).hover()
      await row(page, name).locator('.tick').click()
    }
    await page.locator('.picked .pill').click()
    await page.locator('.focus').waitFor()
    await over('.legend', 'li > span:last-child')
    await over('.toolbar', '.cluster.end > *')
    await over('.focus', '.segmented')
    await page.locator('.rows .row').first().click()
    await over('.change-panel .options', '.option')

    await page.keyboard.press('Escape')
    await page.locator('.toolbar [aria-label="结束比较"]').click()
    await page.locator('.legend').waitFor({ state: 'detached' })
    const [thumb, on] = await page.locator('.toolbar .center .segmented').evaluate((e) => [e.querySelector('.thumb'), e.querySelector('[aria-checked="true"]')].map((x) => { const { left, right } = x.getBoundingClientRect(); return [Math.round(left), Math.round(right)] }))
    assert.deepEqual(thumb, on)

    await page.keyboard.press('Escape')
    await row(page, '版本 2').hover()
    await row(page, '版本 2').locator('.tick').click()
    await page.locator('.picked .primary').click()
    await page.locator('.chat.open .conflicts').waitFor()
    await over('.conflicts ol', '.way')

    await answer(ui.app, 0)
    await go(page, NAME)
    await press('Alt+Cmd+Backspace')
    await NEW.waitFor({ state: 'detached' })
    await press('Cmd+,')
    await page.locator('.settings [role=tab]', { hasText: '最近删除' }).click()
    await page.locator('.settings .field .pill').first().waitFor()
    assert.ok(await page.locator('.settings [role=tabpanel]').evaluate((e) => e.scrollWidth <= e.clientWidth), '恢复按钮看得到')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('合并：由 Codex 合并，拿不准的在对话框里问，答复后继续', { timeout: 90000 * slow }, async () => {
  let ui = await launch()
  try {
    let { page } = ui
    await branches(ui)
    await row(page, '版本 2').hover()
    await row(page, '版本 2').locator('.tick').click()
    await page.locator('.picked .primary').click()
    await page.locator('.chat.open .conflicts').waitFor()
    assert.equal(await page.locator('.tree .node.conflict').count(), 1)
    let v = state(ui.root).versions[3]
    assert.deepEqual([v.status, v.merged.length], ['conflict', 1])
    // 只有一边改过的已经定下，只问改法不同的首句
    assert.equal(await page.locator('.conflicts li').count(), 1)
    assert.match(await page.locator('.conflicts .where').innerText(), /以哪一版为准/)
    assert.deepEqual(await page.locator('.way b').allInnerTexts(), ['版本 3', '版本 2'])
    assert.ok(await page.locator('.conflicts .primary').isDisabled())
    assert.equal(await page.locator('.chat > footer').isVisible(), false, '只留一个输入框')
    if (process.env.SHOTS) for (const colorScheme of ['dark', 'light']) { await page.emulateMedia({ colorScheme }); await page.waitForTimeout(900); await ui.shot(`conflict-${colorScheme}`) }

    // 选了、写了还没有交：看过别的版本，或重新打开，都还在
    const answered = async () => [await page.locator('.way[aria-checked="true"]').innerText(), await page.locator('.conflicts textarea').inputValue()]
    await page.locator('.way', { hasText: 'shape cities' }).click()
    await page.locator('.conflicts textarea').fill('语气平实')
    const was = await answered()
    const name = state(ui.root).versions[3].name
    await go(page, '版本 2')
    await go(page, name)
    await page.locator('.dock', { hasText: '1 处冲突' }).locator('.pill').click()
    assert.deepEqual(await answered(), was)
    await ui.close()
    ui = await reopen(ui)
    ;({ page } = ui)
    await page.locator('.dock', { hasText: '1 处冲突' }).locator('.pill').click()
    assert.deepEqual(await answered(), was)
    // 整个文件夹复制一份，两份一起开着：各答各的
    const twin = join(ui.base, 'twin')
    cpSync(ui.root, twin, { recursive: true })
    const look = async (root) => {
      await page.evaluate((pdf) => window.api.openDoc(pdf), join(root, 'main.pdf'))
      await page.reload()
      await page.locator('.dock', { hasText: '1 处冲突' }).locator('.pill').click()
      await page.locator('.conflicts textarea').waitFor()
    }
    await look(twin)
    assert.equal(await page.locator('.way[aria-checked="true"]').count(), 0)
    assert.equal(await page.locator('.conflicts textarea').inputValue(), '')
    await page.locator('.conflicts textarea').fill('另一份')
    const answers = () => Object.values(JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8')).answers).map((a) => a.note).sort()
    await until(() => answers().length === 2, '存下另一份的答复')
    assert.deepEqual(answers(), ['另一份', '语气平实'].sort())
    await look(ui.root)
    assert.deepEqual(await answered(), was)
    await page.locator('.conflicts textarea').fill('')
    await page.locator('.conflicts .primary').click()
    await ready(ui, 4)
    v = state(ui.root).versions[3]
    const tex = source(ui.root, v)
    assert.match(tex, /Airports shape cities\./)
    assert.match(tex, /In short, the main challenge/)
    assert.doesNotMatch(tex, /costly neighbors|The rest of the paper/)
    assert.ok(v.pdf && !v.buildError, v.buildError)
    // 合并后，和合并前的两版收成一组，写明是哪几版；展开后，两个上级都连到合并后的版本
    assert.deepEqual(await names(page), ['原稿', '版本 2–4'])
    assert.equal(await row(page, '版本 2–4').locator('.gist').innerText(), '合并 3 和 2')
    assert.equal(await page.locator('.tree path.trail').count(), 1)
    assert.deepEqual(await page.locator('.scope [role=radio]').allInnerTexts(), ['版本 4', '版本 2–4'])
    await unfold(page)
    assert.deepEqual(await names(page), ['原稿', '版本 2–4', '版本 2', '版本 3', v.name])
    assert.equal(await page.locator('.tree path').count(), 4)
    assert.equal(await page.locator('.tree path.trail').count(), 4)
    // 合并后的每一处仍可换回另一版
    await page.keyboard.press('Escape')
    // 清单里写的是定下来的字
    assert.equal(await page.locator('.rows .row').first().locator('q').innerText(), 'Airports shape cities.')
    await page.locator('.rows .row').first().click()
    await page.locator('.change-panel').waitFor()
    assert.deepEqual(await page.locator('.change-panel .option b').allInnerTexts(), ['版本 3', '版本 2'])
    if (process.env.SHOTS) { await page.waitForTimeout(700); await ui.shot('merged-light') }
    await page.keyboard.press('0')
    await until(() => /costly neighbors/.test(source(ui.root, state(ui.root).versions[3])), '改选另一版后重新生成')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('按要求合并：写明取舍、改写并另外加一句；停止后回到原处', { timeout: 90000 * slow }, async () => {
  const ui = await launch()
  const { page } = ui
  try {
    await branches(ui)
    const merge = async (note) => {
      await row(page, '版本 2').hover()
      await row(page, '版本 2').locator('.tick').click()
      await page.locator('.picked textarea').fill(note)
      await page.keyboard.press('Enter')
    }
    await merge('首句改写，方法一节加一句')
    await page.locator('.dock.run', { hasText: '合并中' }).waitFor()
    assert.match(await page.locator('.rows .ask').innerText(), /首句改写/)
    await ready(ui, 4)
    let v = state(ui.root).versions[3]
    assert.match(source(ui.root, v), /Both versions agree on this point\./)
    assert.match(source(ui.root, v, 'sections/method.tex'), /Results are robust\./)
    assert.equal(v.overall, '首句改写，方法一节加一句')
    // Codex 另外写的一句，清单里写的是新的字
    assert.equal(await page.locator('.rows .row').first().locator('q').innerText(), 'Both versions agree on this point.')

    await unfold(page)
    await go(page, '版本 3')
    await merge('都用版本 2')
    await ready(ui, 5)
    v = state(ui.root).versions[4]
    const flat = (x) => source(ui.root, x).replace(/\s+/g, ' ')
    assert.equal(flat(v), flat(state(ui.root).versions[1]))

    // 删掉被合并的版本，合并的结果不受影响；停止合并则撤销
    await go(page, '版本 3')
    await merge('改写')
    await page.locator('.dock.run [aria-label="停止"]').click()
    await until(() => state(ui.root).versions.length === 5, '停止后撤销')
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('版本很多时：打开就看得到当前的，轨道不挤，收起来的写明是哪几版，可以展开', { timeout: 60000 * slow }, async () => {
  let ui = await launch()
  try {
    await ui.close()
    // 主线上不断分出三支，合并其中两支
    const doc = state(ui.root)
    const first = doc.versions[0]
    const add = (parentId, merged) => {
      const id = `v${doc.versions.length + 1}`
      doc.versions.push({ ...first, id, parentId, ...(merged && { merged }), name: `版本 ${doc.versions.length + 1}`, origin: 'edit' })
      return id
    }
    let main = first.id
    while (doc.versions.length < 80) {
      const [a, b] = [add(add(main)), add(add(main))]
      add(main)
      main = add(a, [b])
    }
    doc.current = doc.synced = main
    writeFileSync(file(ui.root), JSON.stringify(doc))
    ui = await reopen(ui)
    const { page } = ui
    const list = page.locator('.tree li')
    await list.first().waitFor()
    const last = await page.locator('.tree [aria-current="true"]').evaluate((e) => [e.getBoundingClientRect().bottom, e.closest('.versions').getBoundingClientRect().bottom])
    assert.ok(last[0] <= last[1], '当前版本在眼前')
    // 每次合并收成一行，写明是哪几版；没有合并进去的在外面
    assert.deepEqual((await names(page)).slice(0, 5), ['原稿', '版本 2–5、7', '版本 6', '版本 8–11、13', '版本 12'])
    const xs = await page.locator('.tree .node').evaluateAll((l) => [...new Set(l.map((e) => Math.round(e.getBBox().x + e.getBBox().width / 2)))].sort((a, b) => a - b))
    assert.ok(xs.length <= 4 && xs.every((x, i) => !i || x - xs[i - 1] >= 9), `轨道的位置 ${xs}`)
    if (process.env.SHOTS) for (const colorScheme of ['dark', 'light']) { await page.emulateMedia({ colorScheme }); await page.waitForTimeout(700); await ui.shot(`many-${colorScheme}`) }

    // 点开再收起
    const n = await list.count()
    await page.locator('.tree .toggle').last().click()
    await page.waitForFunction((n) => document.querySelectorAll('.tree li').length === n, n + 5)
    // 展开以后，标题和里面的各版都在眼前
    const seen = () => page.locator('.tree').evaluate((t) => {
      const box = t.closest('.versions').getBoundingClientRect()
      return [t.querySelectorAll('.round')[13], [...t.querySelectorAll('.within')].at(-1)].every((e) => e.getBoundingClientRect().top >= box.top - 1 && e.getBoundingClientRect().bottom <= box.bottom + 1)
    })
    await until(seen, '展开的一组在眼前')
    await page.locator('.tree .toggle').last().click()
    await page.waitForFunction((n) => document.querySelectorAll('.tree li').length === n, n)

    assert.equal(await page.locator('.tree [aria-current="true"]').count(), 1)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('面板边缘可以拖动，尺寸会记住，双击恢复', { timeout: 60000 * slow }, async () => {
  let ui = await launch()
  try {
    let { page } = ui
    await page.locator('.dock .primary').waitFor()
    const size = (sel) => page.locator(sel).evaluate((e) => [Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)])
    const drag = async (name, dx, dy) => {
      const b = await page.locator(`.grip[aria-label="${name}"]`).boundingBox()
      const [x, y] = [b.x + b.width / 2, b.y + Math.min(b.height / 2, 400)]
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 3 })
      await page.mouse.move(x + dx, y + dy, { steps: 3 })
      await page.mouse.up()
    }
    await page.waitForTimeout(500)
    await drag('边栏宽度', 90, 0)
    await drag('检查器宽度', -70, 0)
    assert.equal((await size('.sidebar'))[0], 338)
    assert.equal((await size('.inspector'))[0], 378)
    // 页面随之让出位置
    const [l, r] = await page.evaluate(() => [document.querySelector('main').getBoundingClientRect().left, innerWidth - document.querySelector('main').getBoundingClientRect().right])
    assert.deepEqual([l, r], [346, 386])
    await drag('边栏宽度', 2000, 0)
    assert.ok((await size('.sidebar'))[0] <= 576, '有上限')
    await drag('边栏宽度', -2000, 0)
    assert.equal((await size('.sidebar'))[0], 208, '有下限')
    await page.locator('.chat-button').click()
    await page.locator('.chat.open').waitFor()
    await page.waitForTimeout(600)
    await drag('对话大小', 40, 180)
    const chat = await size('.chat')
    assert.equal(chat[0], 660)
    await page.keyboard.press('Escape')
    await until(() => JSON.parse(readFileSync(join(ui.base, 'data/settings.json'), 'utf8')).layout?.chat?.[0] === 660, '保存尺寸')
    await ui.close()

    // 版本很多时，版本区可以拉高
    const doc = state(ui.root)
    for (let i = 2; i < 18; i++) doc.versions.push({ ...doc.versions[0], id: `v${i}`, name: `版本 ${i}`, parentId: doc.versions.at(-1).id, origin: 'edit' })
    writeFileSync(file(ui.root), JSON.stringify(doc))
    ui = await reopen(ui)
    ;({ page } = ui)
    // 一版接一版的归成一组，展开后才有这么多行
    await page.locator('.tree .toggle').click()
    await page.waitForFunction(() => document.querySelectorAll('.tree li').length === 18)
    await page.waitForTimeout(600)
    const before = (await size('.versions'))[1]
    await drag('版本区高度', 0, -120)
    assert.equal((await size('.versions'))[1], before + 120)
    if (process.env.SHOTS) await ui.shot('resized')
    await drag('版本区高度', 0, -2000)
    assert.ok((await size('.files'))[1] > 80, '文件列表仍留有位置')
    await drag('版本区高度', 0, 2000)
    assert.equal((await size('.versions'))[1], 96)
    assert.deepEqual([(await size('.sidebar'))[0], (await size('.inspector'))[0]], [208, 378])
    await page.locator('.chat-button').click()
    await page.waitForTimeout(600)
    assert.deepEqual(await size('.chat'), chat)
    await page.keyboard.press('Escape')
    await page.locator('.grip[aria-label="检查器宽度"]').dblclick({ position: { x: 4, y: 300 } })
    await page.waitForFunction(() => Math.round(document.querySelector('.inspector').getBoundingClientRect().width) === 308)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
