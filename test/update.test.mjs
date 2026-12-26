import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { launch, slow } from './driver.mjs'

// 需要安装包里的应用：ZHUPI_APP=…/Galley.app/Contents/MacOS/Galley
const from = process.env.ZHUPI_APP && resolve(process.env.ZHUPI_APP, '../../..')
const skip = !from
const sh = (cmd, ...args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
const versionOf = (app) => sh('plutil', '-extract', 'CFBundleShortVersionString', 'raw', join(app, 'Contents/Info.plist'))
const until = async (get, what, ms = 40000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    const v = await get()
    if (v) return v
  }
  assert.fail(what)
}

const NEXT = '9.9.9'
let base, dmg, sha256
let late = null

before(() => {
  if (skip) return
  base = realpathSync(mkdtempSync(join(tmpdir(), 'zhupi-update-')))
  const next = join(base, 'volume/Galley.app')
  sh('ditto', from, next)
  sh('plutil', '-replace', 'CFBundleShortVersionString', '-string', NEXT, join(next, 'Contents/Info.plist'))
  sh('plutil', '-replace', 'LSBackgroundOnly', '-bool', 'true', join(next, 'Contents/Info.plist'))
  const pkg = join(next, 'Contents/Resources/app/package.json')
  writeFileSync(pkg, JSON.stringify({ ...JSON.parse(readFileSync(pkg, 'utf8')), version: NEXT }))
  const pack = (name) => {
    const file = join(base, name)
    sh('codesign', '--force', '--deep', '--sign', '-', next)
    sh('hdiutil', 'create', '-quiet', '-volname', 'Galley', '-srcfolder', join(base, 'volume'), '-format', 'ULFO', file)
    return { file, digest: createHash('sha256').update(readFileSync(file)).digest('hex') }
  }
  ;({ file: dmg, digest: sha256 } = pack('next.dmg'))
  sh('plutil', '-replace', 'LSMinimumSystemVersion', '-string', '99.0', join(next, 'Contents/Info.plist'))
  late = pack('late.dmg')
})
after(() => base && rmSync(base, { recursive: true, force: true }))

/** 假的发布源；cut 时第一次下载到一半断开。 */
async function feed({ cut = false, digest = sha256, file = dmg } = {}) {
  const log = { checks: [], ranges: [] }
  const body = readFileSync(file)
  const server = createServer((req, res) => {
    if (req.url === '/latest') {
      log.checks.push(req.headers['user-agent'])
      const at = `http://127.0.0.1:${server.address().port}`
      return res.end(JSON.stringify({ tag_name: `v${NEXT}`, html_url: at, assets: [{ name: `Galley-${NEXT}.dmg`, size: body.length, digest: `sha256:${digest}`, browser_download_url: `${at}/dmg` }] }))
    }
    const start = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0)
    log.ranges.push(start)
    res.writeHead(start ? 206 : 200, { 'content-length': body.length - start })
    if (cut && log.ranges.length === 1) return void res.write(body.subarray(0, body.length >> 1), () => setTimeout(() => res.destroy(), 300))
    res.end(body.subarray(start))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { log, url: `http://127.0.0.1:${server.address().port}/latest`, close: () => (server.closeAllConnections(), server.close()) }
}

/** 在临时目录里“安装”一份，从那里启动。 */
async function install(name, url) {
  const app = join(base, name, 'Galley.app')
  sh('ditto', from, app)
  process.env.ZHUPI_APP = join(app, 'Contents/MacOS/Galley')
  const ui = await launch({ env: { ZHUPI_FEED: url } })
  return { app, ui }
}
const running = (app) => {
  try {
    return sh('pgrep', '-f', `^${join(app, 'Contents/MacOS/Galley')}`).split('\n').map(Number)
  } catch {
    return []
  }
}

test('点“更新”：断开后续传、校验、换上新版并重新打开', { skip, timeout: 120000 * slow }, async () => {
  const src = await feed({ cut: true })
  const { app, ui } = await install('click', src.url)
  try {
    assert.notEqual(versionOf(app), NEXT)
    const button = ui.page.locator('.foot .pill')
    await button.waitFor({ timeout: 60000 * slow })
    assert.equal(await button.getAttribute('title'), `更新到 ${NEXT}`)
    assert.equal(src.log.ranges.length, 2)
    assert.ok(src.log.ranges[1] > 0, '从断开处继续')
    await ui.page.locator('.account').click()
    await ui.page.getByRole('tab', { name: '通用' }).click()
    await ui.page.locator('.sheet .field', { hasText: 'Galley 0' }).locator('.pill', { hasText: `更新到 ${NEXT}` }).waitFor()
    if (process.env.SHOTS) await ui.shot('update')
    await ui.page.keyboard.press('Escape')
    const [old] = running(app)
    const gone = new Promise((r) => ui.app.once('close', r))
    await button.click()
    await gone
    const [pid] = await until(() => running(app).filter((p) => p !== old).length && running(app).filter((p) => p !== old), '重新打开')
    assert.equal(versionOf(app), NEXT)
    sh('codesign', '--verify', '--deep', '--strict', app)
    // 新版启动后会再查一次更新，并清掉换下的旧版与安装包
    await until(() => src.log.checks.length > 1 && src.log.checks.at(-1).includes(NEXT), `新版没有启动：${src.log.checks}`)
    await until(() => !readdirSync(join(ui.base, 'cache/updates')).length, '清理')
    process.kill(pid)
    await until(() => !running(app).length, '结束测试进程')
  } finally {
    for (const p of running(app)) process.kill(p)
    src.close()
  }
})

test('直接退出也会换上，但不重新打开；校验不符的、系统太旧用不了的不装', { skip, timeout: 120000 * slow }, async () => {
  const good = await feed()
  const bad = await feed({ digest: '0'.repeat(64) })
  const a = await install('quit', good.url)
  const b = await install('bad', bad.url)
  const needs = await feed(late)
  const c = await install('late', needs.url)
  try {
    await a.ui.page.locator('.foot .pill').waitFor({ timeout: 60000 * slow })
    await a.ui.close()
    assert.equal(versionOf(a.app), NEXT)
    await new Promise((r) => setTimeout(r, 1500))
    assert.deepEqual(running(a.app), [])

    await b.ui.page.locator('.account').click()
    await b.ui.page.getByRole('tab', { name: '通用' }).click()
    await b.ui.page.locator('.sheet .field', { hasText: '校验不符' }).waitFor({ timeout: 60000 * slow })
    assert.equal(await b.ui.page.locator('.foot .pill').count(), 0)
    assert.ok(!existsSync(join(b.ui.base, `cache/updates/Galley-${NEXT}.dmg`)))
    await b.ui.close()
    assert.notEqual(versionOf(b.app), NEXT)
    assert.ok(statSync(b.app).isDirectory())

    await c.ui.page.locator('.account').click()
    await c.ui.page.getByRole('tab', { name: '通用' }).click()
    await c.ui.page.locator('.sheet .field', { hasText: `Galley ${NEXT} 需要 macOS 99.0` }).waitFor({ timeout: 60000 * slow })
    await c.ui.close()
    assert.notEqual(versionOf(c.app), NEXT)
  } finally {
    good.close()
    bad.close()
    needs.close()
  }
})
