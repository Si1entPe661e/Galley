import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, renameSync, symlinkSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { CACHE, OLD_CACHE } from '../src/main/home'
import { climb, collect, compile, findMain, guessEngine, pdfProducer, pdfToSource, problems, sourceToPdf, unseen } from '../src/main/tex'
import { sha256 } from '../src/main/store'

const fixture = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'zhupi-'))
  cpSync(join(process.cwd(), 'test/fixtures', name), dir, { recursive: true, filter: (s) => !/\/\._/.test(s) })
  dirs.push(dir)
  return dir
}
const dirs: string[] = []
const keys = [`test-en-${process.pid}`, `test-zh-${process.pid}`, `test-bad-${process.pid}`, `test-up-${process.pid}`, `test-up-${process.pid}.1`, `test-big-${process.pid}`]
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  for (const k of keys) rmSync(join(CACHE, 'build', k), { recursive: true, force: true })
})

test('识别主文件与依赖', async () => {
  const dir = fixture('paper')
  assert.equal(await findMain(dir, 'main.pdf'), 'main.tex')
  cpSync(join(dir, 'main.pdf'), join(dir, 'submission.pdf'))
  assert.equal(await findMain(dir, 'submission.pdf'), 'main.tex')
  assert.deepEqual(Object.keys(await collect(dir, 'main.tex')).sort(), [
    'main.tex', 'refs.bib', 'sections/intro.tex', 'sections/method.tex', 'sections/results.tex'
  ])
})

test('英文论文：镜像编译、SyncTeX 双向，不在原文件夹留下产物', { timeout: 60000 }, async () => {
  const dir = fixture('paper')
  const before = readdirSync(dir, { recursive: true }).sort()
  const files = await collect(dir, 'main.tex')
  assert.equal(guessEngine(files['main.tex'], pdfProducer(readFileSync(join(dir, 'main.pdf')))), 'pdflatex')
  const r = await compile(keys[0], dir, 'main.tex', 'pdflatex', files)
  assert.deepEqual(r.errors, [])
  assert.ok(r.pdf && r.synctex)
  assert.deepEqual(readdirSync(dir, { recursive: true }).sort(), before)
  assert.deepEqual([r.numbers?.refs['fig:event'], r.numbers?.cites.nelson2004], [{ n: '1', page: '2', kind: 'figure' }, { n: '2', year: '2004', by: 'Nelson' }])
  const a = join(dir, 'o.pdf')
  const b = join(dir, 'o.gz')
  writeFileSync(a, r.pdf)
  writeFileSync(b, r.synctex)
  const src = { sha: sha256(r.pdf), pdfFile: a, synctexFile: b, buildKey: keys[0], root: dir, up: 0, main: 'main.tex' }
  const line = files['sections/intro.tex'].split('\n').findIndex((l) => l.startsWith('The main challenge')) + 1
  const rects = await sourceToPdf(src, 'sections/intro.tex', line, line, [595.276, 841.89])
  assert.ok(rects.length > 0, 'forward search')
  const back = await pdfToSource(src, rects[0], [595.276, 841.89])
  assert.equal(back?.file, 'sections/intro.tex')
  // 横页上的批注框在视口中，反查用的是转回去以后记下的点。
  const { page, x, y, w, h } = rects[0]
  const turned = { page, x: 1 - y - h, y: x, w: h, h: w }
  assert.deepEqual(await pdfToSource(src, turned, [841.89, 595.276], [(x + Math.min(w / 2, 0.05)) * 595.276, (y + h / 2) * 841.89]), back)
  assert.ok(Math.abs(back!.line - line) <= 2, `line ${back!.line} vs ${line}`)
  // 缓存目录改名以前编译的，里面记的是旧路径
  const c = join(dir, 'old.gz')
  writeFileSync(c, gzipSync(Buffer.from(gunzipSync(r.synctex).toString('latin1').replaceAll(Buffer.from(CACHE).toString('latin1'), Buffer.from(OLD_CACHE).toString('latin1')), 'latin1')))
  assert.ok(gunzipSync(readFileSync(c)).includes(OLD_CACHE))
  const old = { ...src, sha: sha256('old' + r.pdf.length), synctexFile: c }
  assert.deepEqual(await sourceToPdf(old, 'sections/intro.tex', line, line, [595.276, 841.89]), rects)
  assert.deepEqual(await pdfToSource(old, rects[0], [595.276, 841.89]), back)
})

test('裁过边的一页：位置从裁剩的那块的左上角量起，两个方向都对', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhupi-'))
  dirs.push(dir)
  // 一份压缩过、每页都写着，一份不压缩、只在上一级写一次
  for (const [k, setup] of ['\\pdfpageattr{/CropBox [40 60 580 740]}', '\\pdfcompresslevel=0 \\pdfobjcompresslevel=0 \\pdfpagesattr{/CropBox [40 60 580 740]}'].entries()) {
    const line = 'A line of text that is printed once.'
    const text = (crop: string) => `\\documentclass{article}\n\\pdfpagewidth=612bp \\pdfpageheight=792bp ${crop}\n\\begin{document}\n${line}\n\\newpage\n${line}\n\\end{document}\n`
    const at = async (name: string, crop: string, size: [number, number]) => {
      const r = await compile(keys[0], dir, 'main.tex', 'pdflatex', { 'main.tex': text(crop) })
      assert.ok(r.pdf && r.synctex, r.errors.join('\n'))
      const [pdfFile, synctexFile] = ['pdf', 'gz'].map((x) => join(dir, `${name}${k}.${x}`))
      writeFileSync(pdfFile, r.pdf)
      writeFileSync(synctexFile, r.synctex)
      const src = { sha: sha256(r.pdf), pdfFile, synctexFile, buildKey: keys[0], root: dir, up: 0, main: 'main.tex' }
      const [rect] = await sourceToPdf(src, 'main.tex', 6, 6, size)
      return { rect, back: await pdfToSource(src, rect, size), x: rect.x * size[0], y: rect.y * size[1] }
    }
    const [whole, cut] = [await at('whole', '', [612, 792]), await at('cut', setup, [540, 680])]
    assert.equal(cut.rect.page, 2)
    assert.deepEqual([whole.x - cut.x, whole.y - cut.y].map(Math.round), [40, 52])
    assert.deepEqual([whole.back?.line, cut.back?.line], [6, 6])
  }
})

test('中文论文：XeLaTeX', { timeout: 60000 }, async () => {
  const dir = fixture('zh')
  const files = await collect(dir, 'lunwen.tex')
  const engine = guessEngine(files['lunwen.tex'], '')
  assert.equal(engine, 'xelatex')
  const r = await compile(keys[1], dir, 'lunwen.tex', engine, files)
  assert.ok(r.pdf)
  assert.deepEqual(r.errors, [])
})

test('编译错误会被报告', { timeout: 60000 }, async () => {
  const dir = fixture('paper')
  const files = await collect(dir, 'main.tex')
  files['sections/intro.tex'] += '\n\\undefinedmacro{x}\n'
  const r = await compile(keys[2], dir, 'main.tex', 'pdflatex', files)
  assert.ok(r.errors.some((e) => /sections\/intro\.tex:\d+: Undefined control sequence \\undefinedmacro$/.test(e)), r.errors.join('\n'))
})

test('新出现的错误：换了行的不算，同一种多出来的算；没有定义的命令写上名字', () => {
  const log = './a.tex:3: Undefined control sequence.\n<argument> x \\foo \n               y\nl.3 \\bar{x \\foo y}\n              \na.tex:4: Undefined control sequence.\na.tex:5: Missing $ inserted.\n<inserted text> \n'
  assert.deepEqual(problems(log), ['a.tex:3: Undefined control sequence \\foo', 'a.tex:4: Undefined control sequence.', 'a.tex:5: Missing $ inserted.'])
  const ended = (n: number) => `a.tex:9: LaTeX Error: \\begin{x} on input line ${n} ended by \\end{y}.`
  const was = ['a.tex:3: Undefined control sequence \\foo', 'a.tex:5: Missing $ inserted.', ended(7)]
  assert.deepEqual(unseen(['a.tex:4: Undefined control sequence \\foo', 'b.tex:5: Missing $ inserted.', ended(8)], was), [])
  assert.deepEqual(unseen([...was, 'a.tex:6: Undefined control sequence \\bar', 'a.tex:8: Missing $ inserted.'], was), ['a.tex:6: Undefined control sequence \\bar', 'a.tex:8: Missing $ inserted.'])
  // 0.7.4 及以前记下的没有命令名，一条抵一处
  assert.deepEqual(unseen(['a.tex:3: Undefined control sequence \\foo', 'a.tex:6: Undefined control sequence \\bar'], ['Undefined control sequence.']), ['a.tex:6: Undefined control sequence \\bar'])
  assert.deepEqual(unseen(['a.tex:3: Undefined control sequence \\foo'], ['Undefined control sequence.', 'Undefined control sequence \\foo']), [])
})

for (const engine of ['pdflatex', 'xelatex', 'lualatex'] as const)
  test(`分得出 \\includeonly 没有排的是哪几章：${engine}`, { timeout: 60000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zhupi-'))
    dirs.push(dir)
    mkdirSync(join(dir, 'chapters/ch1'), { recursive: true })
    const files: Record<string, string> = {
      'main.tex': '\\documentclass{book}\n\\includeonly{chapters/ch2}\n\\newcommand{\\chap}[1]{\\include{chapters/ch#1}}\n\\begin{document}\n\\include{chapters/第一章}\n\\include{chapters/my part}\n\\chap{1}\n\\chap{2}\n\\input{chapters/tail}\n\\end{document}\n',
      'chapters/ch1.tex': 'One. \\input{chapters/ch1/more}\n',
      ...Object.fromEntries(['第一章', 'my part', 'ch1/more', 'ch2', 'tail'].map((f) => [`chapters/${f}.tex`, 'Text.\n']))
    }
    for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t)
    const key = `test-only-${engine}-${process.pid}`
    keys.push(key)
    const laid = async (main: string) => {
      const { inputs, left, cut } = await compile(key, dir, 'main.tex', engine, { ...files, 'main.tex': main })
      assert.ok(!cut && left.every((p) => inputs.includes(p)))
      return inputs.filter((p) => !left.includes(p))
    }
    const only = await laid(files['main.tex'])
    assert.deepEqual(only, ['chapters/ch2.tex', 'chapters/tail.tex', 'main.tex'])
    // 全部都排；\nofiles 时不写 .aux，照样都算
    const every = Object.keys(files).sort()
    assert.deepEqual(await laid(files['main.tex'].replace(/\\includeonly.*\n/, '')), every)
    if (engine === 'pdflatex') assert.deepEqual(await laid(files['main.tex'].replace(/\\includeonly.*\n/, '\\nofiles\n')), every)
  })

test('图表在文件夹之外：按原来的层级找到，缺文件时说明缺的是什么', { timeout: 60000 }, async () => {
  const top = fixture('paper')
  const dir = join(top, 'Reports')
  mkdirSync(join(dir, 'sections'), { recursive: true })
  mkdirSync(join(top, 'tables/x'), { recursive: true })
  renameSync(join(top, 'figures'), join(top, 'plots'))
  writeFileSync(join(top, 'tables/x/one.tex'), 'Outside the folder.')
  writeFileSync(join(dir, 'sections/a.tex'), 'Body text here, long enough to find.\n\n\\input{\\tabledir/one.tex}\\includegraphics[width=2cm]{../plots/event}\n')
  const main = '\\documentclass{article}\\usepackage{graphicx}\\newcommand{\\tabledir}{../tables/x}\\begin{document}\\input{sections/a}\\end{document}\n'
  writeFileSync(join(dir, 'main.tex'), main)
  const files = await collect(dir, 'main.tex')
  assert.equal(climb('main.tex', files), 1)
  assert.equal(climb('main.tex', { 'main.tex': 'so on ... and 3..5' }), 0)
  assert.equal(climb('sub/main.tex', files), 0)
  const before = readdirSync(top, { recursive: true }).sort()
  const r = await compile(keys[3], dir, 'main.tex', 'pdflatex', files)
  assert.deepEqual(r.errors, [])
  assert.ok(r.pdf && r.synctex)
  assert.deepEqual(readdirSync(top, { recursive: true }).sort(), before)
  writeFileSync(join(top, 'o.pdf'), r.pdf)
  writeFileSync(join(top, 'o.gz'), r.synctex)
  const src = { sha: sha256(r.pdf), pdfFile: join(top, 'o.pdf'), synctexFile: join(top, 'o.gz'), buildKey: keys[3], root: dir, up: 1, main: 'main.tex' }
  const rects = await sourceToPdf(src, 'sections/a.tex', 1, 1, [612, 792])
  assert.ok(rects.length > 0)
  assert.equal((await pdfToSource(src, rects[0], [612, 792]))?.file, 'sections/a.tex')

  const bad = await compile(keys[3], dir, 'main.tex', 'pdflatex', { ...files, 'main.tex': main.replace('{../tables/x}', '{../tables/a_rather_long_directory_name_that_would_wrap_in_the_log}') })
  assert.equal(bad.pdf, null)
  assert.deepEqual(bad.errors, ['Missing file ../tables/a_rather_long_directory_name_that_would_wrap_in_the_log/one.tex'])
})

test('文件夹再大，编译也不写进原文件夹', { timeout: 60000 }, async () => {
  const top = fixture('paper')
  const dir = join(top, 'zz/paper')
  mkdirSync(join(top, 'aa'))
  mkdirSync(join(dir, 'parts'), { recursive: true })
  for (let i = 0; i < 6100; i++) writeFileSync(join(top, 'aa', `${i}.csv`), '')
  const main = '\\documentclass{article}\\begin{document}\\include{parts/a}\\end{document}\n'
  writeFileSync(join(dir, 'main.tex'), main)
  writeFileSync(join(dir, 'main.pdf'), 'original')
  writeFileSync(join(dir, 'parts/a.tex'), 'Before.')
  // 以前的版本留下的链接
  mkdirSync(join(CACHE, 'build', keys[5]), { recursive: true })
  symlinkSync(join(top, 'zz'), join(CACHE, 'build', keys[5], 'zz'))
  const files = await collect(top, 'zz/paper/main.tex')
  const r = await compile(keys[5], top, 'zz/paper/main.tex', 'pdflatex', { ...files, 'zz/paper/parts/a.tex': 'After.' })
  assert.ok(r.pdf)
  assert.deepEqual(readdirSync(dir, { recursive: true }).sort(), ['main.pdf', 'main.tex', 'parts', 'parts/a.tex'])
  assert.equal(readFileSync(join(dir, 'main.pdf'), 'utf8'), 'original')
  assert.equal(readFileSync(join(dir, 'parts/a.tex'), 'utf8'), 'Before.')
})
