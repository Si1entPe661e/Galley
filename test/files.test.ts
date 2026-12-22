import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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
  const data = join(dir, 'data')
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
