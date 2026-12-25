import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { moveIn } from '../src/main/home'
import { Store, fillStores } from '../src/main/store'

const base = mkdtempSync(join(tmpdir(), 'galley-'))
after(() => rmSync(base, { recursive: true, force: true }))
let n = 0
/** 一个临时的“资源库”，里面先放好这些文件。 */
const library = (files: Record<string, string>) => {
  const dir = join(base, String(n++))
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true })
    writeFileSync(join(dir, p), text)
  }
  const at = (p: string) => join(dir, p)
  return { dir, at, read: (p: string) => readFileSync(at(p), 'utf8'), data: at('Application Support/Galley') }
}

test('数据与缓存从 Zhupi 换到 Galley', () => {
  const fresh = library({})
  assert.equal(moveIn(fresh.dir), fresh.data)

  const l = library({ 'Application Support/Zhupi/settings.json': 'mine', 'Application Support/Zhupi/stores/a/x.json': '1', 'Caches/Zhupi/build/k/main.pdf': 'pdf' })
  assert.equal(moveIn(l.dir), l.data)
  assert.equal(l.read('Application Support/Galley/settings.json'), 'mine')
  assert.equal(l.read('Application Support/Galley/stores/a/x.json'), '1')
  assert.equal(l.read('Caches/Galley/build/k/main.pdf'), 'pdf')
  assert.ok(!existsSync(l.at('Application Support/Zhupi')) && !existsSync(l.at('Caches/Zhupi')))
  assert.equal(moveIn(l.dir), l.data, '再次启动')
})

test('旧版还开着时不动它的目录，关掉以后再换；异常退出留下的锁不算', () => {
  const l = library({ 'Application Support/Zhupi/settings.json': 'mine', 'Caches/Zhupi/a': '' })
  const lock = l.at('Application Support/Zhupi/SingletonLock')
  symlinkSync(`${hostname()}-${process.pid}`, lock)
  assert.equal(moveIn(l.dir), l.at('Application Support/Zhupi'))
  assert.ok(existsSync(l.at('Caches/Zhupi/a')) && !existsSync(l.data))
  unlinkSync(lock)
  symlinkSync(`${hostname()}-99999999`, lock)
  assert.equal(moveIn(l.dir), l.data)
  assert.equal(l.read('Application Support/Galley/settings.json'), 'mine')
})

test('两个目录都在：设置以新的为准，旧的里多出来的版本补过来', async () => {
  const l = library({ 'Application Support/Zhupi/settings.json': 'old', 'Application Support/Galley/settings.json': 'new', 'Caches/Zhupi/a': '', 'Caches/Galley/b': '' })
  assert.equal(moveIn(l.dir), l.data)
  assert.equal(l.read('Application Support/Galley/settings.json'), 'new')
  assert.ok(existsSync(l.at('Caches/Galley/b')) && !existsSync(l.at('Caches/Zhupi')))

  // 不可写的文件夹，版本存在应用数据里
  const locked = '/dev/null/paper'
  const old = await Store.open(locked, { userData: l.at('Application Support/Zhupi') })
  await old.save({ id: 'one', pdfPath: 'main.pdf', versions: [{ id: 'v' }] } as any)
  const sha = await old.put('text')
  await fillStores(l.at('Application Support/Zhupi/stores'), join(l.data, 'stores'))
  const now = await Store.open(locked, { userData: l.data })
  assert.equal((await now.load('main.pdf'))?.id, 'one')
  assert.equal(await now.text(sha), 'text')
  assert.ok(existsSync(join(old.dir, 'objects', sha)))
})
