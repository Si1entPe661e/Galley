import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { launch, ready, slow } from './driver.mjs'

const skill = (dir, name, about) => (mkdirSync(dir, { recursive: true }), writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${about}\n---\n\nRule from ${name}.\n`))
/** skills 里一个是文件夹，一个是指向别处的链接。 */
const prepare = (root) => {
  const base = dirname(root)
  skill(join(base, 'skills/polish'), 'polish', 'Short sentences')
  skill(join(base, 'elsewhere/linked'), 'linked', 'Lives somewhere else')
  symlinkSync(join(base, 'elsewhere/linked'), join(base, 'skills/linked'))
  writeFileSync(join(root, 'reviewer notes.md'), 'Reviewer 2 wants shorter claims.\n')
  mkdirSync(join(root, 'refs'))
  writeFileSync(join(root, 'refs/long.txt'), 'x'.repeat(70000))
  writeFileSync(join(root, 'refs/plot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'))
}
const names = (page) => page.locator('.skills [role=switch]').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))

test('Skill 窗口：推荐跳转到 GitHub，可以收起；启停已有的', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ prepare })
  const { page } = ui
  try {
    // 后台测试不打开浏览器
    await ui.app.evaluate(({ shell }) => {
      globalThis.opened = []
      shell.openExternal = async (url) => void globalThis.opened.push(url)
    })
    await page.locator('.foot [aria-label="Skill"]').click()
    // 机器忙时 Codex 启动较慢
    await page.locator('.skills [role=switch]').first().waitFor({ timeout: 30000 * slow })
    assert.deepEqual(await names(page), ['linked', 'polish'])
    const links = page.locator('.skills .pick button')
    assert.equal(await links.count(), 6)
    await links.first().click()
    assert.deepEqual(await ui.app.evaluate(() => globalThis.opened), ['https://github.com/zlab-princeton-internal/writing-guide'])

    // 停用后，@ 里不再出现
    await page.locator('.skills [role=switch][aria-label="polish"]').click()
    await page.waitForFunction(() => document.querySelector('.skills [aria-label=polish]').getAttribute('aria-checked') === 'false')
    await page.locator('.skills li:not(.pick) .about').first().click()
    assert.deepEqual(await page.locator('.skills .actions button').allInnerTexts(), ['打开', '在访达中显示'])
    if (process.env.SHOTS) await page.waitForTimeout(500), await ui.shot('skills')
    await page.keyboard.press('Escape')
    await page.locator('.dock textarea').click()
    await page.keyboard.type('@')
    await page.locator('.mention [role=option]:has(b :text-is("linked"))').waitFor()
    assert.equal(await page.locator('.mention [role=option]:has(b :text-is("polish"))').count(), 0)
    await page.keyboard.press('Escape')

    // 收起的状态会记住
    await page.locator('.foot [aria-label="Skill"]').click()
    await page.locator('.fold').click()
    await page.locator('.skills .pick').first().waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await page.locator('.foot [aria-label="Skill"]').click()
    await page.locator('.fold[aria-expanded=false]').waitFor()
    assert.equal(await page.locator('.skills .pick').count(), 0)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})

test('批注与整体要求用 @ 引用 Skill 和文件，内容随提交发给 Codex', { timeout: 90000 * slow }, async () => {
  const ui = await launch({ prepare })
  const { page } = ui
  const options = () => page.locator('.mention [role=option]').evaluateAll((all) => all.map((o) => o.querySelector('b').textContent))
  const box = page.locator('.composer textarea')
  try {
    await ui.select('Airports are important', 'for cities.')
    await page.keyboard.type('按@')
    await page.locator('.mention [role=option]:has(b :text-is("polish"))').waitFor({ timeout: 30000 * slow })
    if (process.env.SHOTS) await page.waitForTimeout(300), await ui.shot('mention')
    assert.deepEqual((await options()).slice(0, 2), ['linked', 'polish'])

    // Esc 只关菜单，批注还在；同一个 @ 不再弹出
    await page.keyboard.press('Escape')
    await page.locator('.mention').waitFor({ state: 'detached' })
    await page.keyboard.type('po')
    assert.equal(await page.locator('.mention').count(), 0)
    assert.equal(await box.inputValue(), '按@po')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')

    // 键盘选 Skill，鼠标选文件
    await page.keyboard.type('@pol')
    await page.waitForFunction(() => document.querySelectorAll('.mention [role=option]').length === 1)
    await page.keyboard.press('Enter')
    assert.equal(await box.inputValue(), '按@polish ')
    await page.keyboard.type('改，参考@review')
    await page.locator('.mention [role=option]').click()
    assert.equal(await box.inputValue(), '按@polish 改，参考@reviewer notes.md ')
    assert.ok(await box.evaluate((e) => e === document.activeElement), '焦点还在批注')
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })

    // 名称打全后，回车直接存下批注
    await ui.select('This paper look at', 'what happens')
    await page.keyboard.type('按@polish')
    await page.locator('.mention [role=option]:has(b :text-is("polish"))').waitFor()
    await page.keyboard.press('Enter')
    await page.locator('.composer').waitFor({ state: 'detached' })

    const overall = page.locator('.inspector .dock textarea')
    await overall.click()
    await page.keyboard.type('整体按@link')
    await page.locator('.mention').waitFor()
    if (process.env.SHOTS) await page.waitForTimeout(300), await ui.shot('mention-overall')
    const place = await page.evaluate(() => [document.querySelector('.mention').getBoundingClientRect().bottom, document.querySelector('.inspector .dock').getBoundingClientRect().top, document.querySelector('.mention').getBoundingClientRect().right - innerWidth])
    assert.ok(place[0] <= place[1] && place[2] <= 0, `菜单在输入框上方：${place}`)
    await page.keyboard.press('Tab')
    await page.keyboard.type('和 @main.tex、@refs/long.txt、@refs/plot.png')
    await page.keyboard.press('Escape')
    await page.locator('.inspector .primary').click()
    await ready(page, 2)

    const asked = (i) => JSON.parse(readFileSync(join(ui.base, 'data/asked.jsonl'), 'utf8').trim().split('\n').at(i))
    const [{ text }, ...images] = asked(0)
    const refs = /<references>([\s\S]*?)<\/references>/.exec(text)[1]
    assert.match(refs, /<skill name="polish" path="[^"]+polish\/SKILL\.md">[\s\S]*Rule from polish/)
    assert.match(refs, /<skill name="linked"[\s\S]*Rule from linked/)
    assert.match(refs, /<reference name="reviewer notes\.md">\nReviewer 2 wants shorter claims\./)
    assert.match(refs, /<reference name="main\.tex">included above/)
    assert.match(refs, /<reference name="refs\/long\.txt">read it from \/.+\/refs\/long\.txt</)
    assert.match(refs, /<reference name="refs\/plot\.png">attached image 1</)
    assert.deepEqual(images.map((i) => [i.type, i.path.split('/').at(-1)]), [['localImage', 'plot.png']])
    assert.ok(text.indexOf('<references>') < text.indexOf('<annotation id="1">'))
    assert.match(text, /comment: 按@polish 改，参考@reviewer notes\.md/)

    // 再抽时沿用原来的引用，新写的要求里也可以引用
    await page.evaluate(async () => {
      const [root] = (await window.api.getSettings()).recents
      const doc = await window.api.openDoc(root + '/main.pdf')
      const v = doc.versions.at(-1)
      await window.api.reroll(doc.id, v.id, v.changes[0].id, 1, '再短些，参考 @refs.bib')
    })
    const again = asked(-1)[0].text
    assert.match(again, /<skill name="polish"/)
    assert.match(again, /<reference name="refs\.bib">/)
    assert.deepEqual(ui.errors, [])
  } finally {
    await ui.close()
  }
})
