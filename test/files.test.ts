import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { firstPdf, listFolder, rootFor } from '../src/main/files'
import { Store } from '../src/main/store'

const dir = mkdtempSync(join(tmpdir(), 'zhupi-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const put = (...paths: string[]) => {
  for (const p of paths) {
    mkdirSync(dirname(join(dir, p)), { recursive: true })
    writeFileSync(join(dir, p), '')
  }
}

test('目录：文件夹在前，按数字顺序，不含隐藏文件', async () => {
  put('a/10_表.pdf', 'a/9_表.pdf', 'a/9_表.tex', 'a/data.CSV', 'a/图.png', 'a/run.py', 'a/LICENSE', 'a/x.zip', 'a/.env', 'a/._run.py', 'a/z/1.txt')
  symlinkSync(join(dir, 'a/z'), join(dir, 'a/link'))
  const f = await listFolder(join(dir, 'a'))
  assert.deepEqual(f.items.slice(0, 2).map((x) => [x.name, x.kind]), [['link', 'folder'], ['z', 'folder']])
  assert.deepEqual(Object.fromEntries(f.items.slice(2).map((x) => [x.name, x.kind])), {
    '9_表.pdf': 'pdf', '9_表.tex': 'text', '10_表.pdf': 'pdf', 'data.CSV': 'table', '图.png': 'image', 'run.py': 'code', LICENSE: 'file', 'x.zip': 'archive'
  })
  const names = f.items.map((x) => x.name)
  assert.ok(names.indexOf('9_表.pdf') < names.indexOf('10_表.pdf'))
  assert.equal(f.parent, dir)
  assert.equal(firstPdf(f), join(dir, 'a/9_表.pdf'))
  assert.equal((await listFolder('/')).parent, null)
  await assert.rejects(listFolder(join(dir, '不存在')), /Couldn’t open “不存在”/)
})

test('同一个 PDF 从哪一级打开都归到同一个项目', async () => {
  const data = { userData: join(dir, 'data') }
  put('p/Code/out/main.pdf', 'p/Code/main.tex', 'q/only.pdf', 'q/deep/er/x.pdf')
  const pdf = join(dir, 'p/Code/out/main.pdf')
  assert.equal(await rootFor(pdf, [], data), join(dir, 'p/Code'), '附近有同名 TeX')
  assert.equal(await rootFor(pdf, [join(dir, 'q'), join(dir, 'p')], data), join(dir, 'p'), '打开过的文件夹')
  assert.equal(await rootFor(join(dir, 'q/deep/er/x.pdf'), [], data), join(dir, 'q/deep/er'))

  const store = await Store.open(join(dir, 'p'), data)
  await store.save({ id: 'x', pdfPath: 'Code/out/main.pdf' } as any)
  assert.equal(await rootFor(pdf, [], data), join(dir, 'p'), '已有版本记录')
  assert.equal(await rootFor(pdf, [join(dir, 'p/Code')], data), join(dir, 'p'), '版本记录优先')
})

test('旧的 .zhupi：打开时改名为 .galley，批注与版本都在', async () => {
  const data = { userData: join(dir, 'data') }
  const root = join(dir, 'old')
  const doc = (id: string, pdfPath: string) => ({ id, pdfPath }) as any
  const at = (name: string) => join(root, name)
  put('old/main.pdf', 'old/fig.pdf')

  // 新的论文直接用新名字
  const first = await Store.open(root, data)
  assert.equal(first.dir, at('.galley'))
  await first.save(doc('one', 'main.pdf'))
  const sha = await first.put('text')

  // 只有旧文件夹：认得出是哪个项目，打开后改名
  renameSync(at('.galley'), at('.zhupi'))
  assert.equal(await rootFor(at('main.pdf'), [], data), root)
  const moved = await Store.open(root, data)
  assert.equal(moved.dir, at('.galley'))
  assert.equal(existsSync(at('.zhupi')), false)
  assert.equal((await moved.load('main.pdf'))?.id, 'one')
  assert.equal(await moved.text(sha), 'text')

  // 旧版又建了一个：缺的补过来，已有的以新的为准，旧的不动
  mkdirSync(at('.zhupi/objects'), { recursive: true })
  const names = readdirSync(at('.galley')).filter((n) => n.endsWith('.json'))
  writeFileSync(join(at('.zhupi'), names[0]), JSON.stringify(doc('stale', 'main.pdf')))
  const other = await Store.open(join(dir, 'other'), data)
  await other.save(doc('two', 'fig.pdf'))
  const more = await other.put('more')
  const fig = readdirSync(other.dir).find((n) => n.endsWith('.json'))!
  writeFileSync(join(at('.zhupi'), fig), JSON.stringify(doc('two', 'fig.pdf')))
  writeFileSync(join(at('.zhupi/objects'), more), 'more')
  const both = await Store.open(root, data)
  assert.equal((await both.load('main.pdf'))?.id, 'one')
  assert.equal((await both.load('fig.pdf'))?.id, 'two')
  assert.equal(await both.text(more), 'more')
  assert.deepEqual(readdirSync(at('.zhupi')).filter((n) => n.endsWith('.json')).sort(), [names[0], fig].sort())
  assert.deepEqual(readdirSync(both.dir).filter((n) => !/^(objects|\.gitignore|[^.].*\.json)$/.test(n)), [])
})

test('旧的 .zhupi 改不了名时照旧使用', async () => {
  const root = join(dir, 'locked')
  mkdirSync(join(root, '.zhupi/objects'), { recursive: true })
  chmodSync(root, 0o555)
  try {
    const store = await Store.open(root, { userData: join(dir, 'data') })
    assert.equal(store.dir, join(root, '.zhupi'))
    await store.save({ id: 'x', pdfPath: 'main.pdf' } as any)
    assert.equal((await store.load('main.pdf'))?.id, 'x')
  } finally {
    chmodSync(root, 0o755)
  }
})
