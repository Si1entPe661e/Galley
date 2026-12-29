import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { copied } from '../src/main/copy'
import { TEX, paper } from './paper'

const all = () => true
const free = async () => true
const doc = (body: string, head = '') => `\\documentclass{article}\n${head}\\begin{document}\n${body}\n\\end{document}\n`

test('单个文件：换个名字，内容不变', async () => {
  assert.deepEqual(await copied({ 'main.tex': TEX }, 'main.tex', ['main.tex'], 'main-v2.tex', all, free), { 'main-v2.tex': TEX })
  assert.deepEqual(await copied({ 'main.tex': TEX }, 'main.tex', [], '投稿.tex', all, free), { '投稿.tex': TEX })
})

test('分章的：只有改过的和引用它们的换名字，别的照旧；注释、同名的标签不动', async () => {
  const texts = {
    'main.tex': doc('\\label{a} \\begin{b} % \\input{ch/a}\n\\include{ch/a}\n\\input{ch/b.tex}\n\\input ch/c\n\\bibliography{x,refs}\n100\\% \\input{ch/a}', '\\includeonly{ch/a, ch/b}\n\\usepackage{b,mine}\n'),
    'ch/a.tex': 'A',
    'ch/b.tex': 'B \\import{../tables/}{one} \\input{tables/two}',
    'ch/c.tex': 'C',
    'tables/one.tex': '1',
    'tables/two.tex': '2',
    'mine.sty': 'S',
    'refs.bib': 'R'
  }
  const out = await copied(texts, 'main.tex', ['ch/a.tex', 'tables/one.tex', 'mine.sty', 'refs.bib'], 'main-v2.tex', all, free)
  assert.deepEqual(out, {
    'main-v2.tex': doc('\\label{a} \\begin{b} % \\input{ch/a}\n\\include{ch/a-v2}\n\\input{ch/b-v2.tex}\n\\input ch/c\n\\bibliography{x,refs-v2}\n100\\% \\input{ch/a-v2}', '\\includeonly{ch/a-v2, ch/b-v2}\n\\usepackage{b,mine-v2}\n'),
    'ch/a-v2.tex': 'A',
    'ch/b-v2.tex': 'B \\import{../tables/}{one-v2} \\input{tables/two}',
    'tables/one-v2.tex': '1',
    'mine-v2.sty': 'S',
    'refs-v2.bib': 'R'
  })
})

test('名字：别的文件只用英文字母；已经有了别的内容的再往后排，一样的就用它', async () => {
  const texts = { 'main.tex': doc('\\input{a}'), 'a.tex': 'A' }
  const names = async (to: string, ok = free as (f: string, t: string) => Promise<boolean>) => Object.keys(await copied(texts, 'main.tex', ['a.tex'], to, all, ok))
  assert.deepEqual(await names('main 投稿.tex'), ['main 投稿.tex', 'a-copy.tex'])
  assert.deepEqual(await names('Final draft.tex'), ['Final draft.tex', 'a-Final-draft.tex'])
  assert.deepEqual(await names('main-v2.tex', async (f) => !['a-v2.tex', 'a-v2-2.tex'].includes(f)), ['main-v2.tex', 'a-v2-3.tex'])
  const out = await copied(texts, 'main.tex', ['a.tex'], 'main-v2.tex', all, async (f) => f !== 'a-v2.tex')
  assert.match(out['main-v2.tex'], /\\input\{a-v2-2\}/)
})

test('排版没有用到、也没有引用的不写', async () => {
  assert.deepEqual(Object.keys(await copied({ 'main.tex': TEX, 'old.tex': 'x' }, 'main.tex', ['old.tex'], 'new.tex', () => false, free)), ['new.tex'])
})

test('真的排一遍：另存的一份用的是改过的各章，名字由命令拼成的也是；原来的不变', { timeout: 90000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'galley-copy-'))
  after(() => rmSync(root, { recursive: true, force: true }))
  const was: Record<string, string> = {
    'tex/main.tex': doc('\\input{ch/a}\\tab{one}\\input{../shared/s}\\import{ch/}{c}', '\\usepackage{import}\n\\newcommand{\\tab}[1]{\\input{../tables/#1.tex}}\n'),
    'tex/ch/a.tex': 'olda \\input{ch/b}', 'tex/ch/b.tex': 'oldb', 'tex/ch/c.tex': 'oldc', 'tables/one.tex': 'oldone', 'shared/s.tex': 'same'
  }
  const texts = Object.fromEntries(Object.entries(was).map(([f, t]) => [f, f === 'tex/main.tex' ? t : t.replace('old', 'new')]))
  const put = (files: Record<string, string>) => Object.entries(files).forEach(([f, t]) => (mkdirSync(dirname(join(root, f)), { recursive: true }), writeFileSync(join(root, f), t)))
  put(was)
  const out = await copied(texts, 'tex/main.tex', Object.keys(was).filter((f) => texts[f] !== was[f]), 'tex/main-v2.tex', all, free)
  assert.deepEqual(Object.keys(out).filter((f) => f in was), [])
  assert.ok(!('shared/s-v2.tex' in out))
  put(out)
  const words = (name: string) => {
    execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', name], { cwd: join(root, 'tex'), stdio: 'pipe' })
    return readFileSync(join(root, 'tex', name.replace('.tex', '.log')), 'latin1').match(/\(\.?\.?\/?[\w./-]+\.tex/g)!.map((f) => f.replace(/^\((\.\/)?/, ''))
  }
  assert.deepEqual(words('main.tex'), ['main.tex', 'ch/a.tex', 'ch/b.tex', '../tables/one.tex', '../shared/s.tex', 'ch/c.tex'])
  assert.deepEqual(words('main-v2.tex'), ['main-v2.tex', 'ch/a-v2.tex', 'ch/b-v2.tex', '../tables/one-v2.tex', '../shared/s.tex', 'ch/c-v2.tex'])
})

test('另存一个版本：原文件不变，也不多出版本；选主文件要等确认更新，选别的章节不行', async () => {
  const files = { 'main.tex': doc('Intro.\n\\input{ch/a}'), 'ch/a.tex': 'It grows slowly.\n', 'main.bbl': 'refs' }
  const p = paper(files)
  const { docs, open } = p.mac('ann', 'Ann')
  const at = (f: string) => join(p.root, f)
  const read = (f: string) => readFileSync(at(f), 'utf8')
  const d = await open()
  const [first] = d.versions
  writeFileSync(at('ch/a.tex'), 'It grows fast.\n')
  await docs.pull()
  assert.equal(d.synced, d.versions[1].id)

  assert.deepEqual(await docs.saveAs(d.id, first.id, 'main-original.tex'), ['main-original.tex', 'ch/a-original.tex'])
  assert.deepEqual([read('ch/a.tex'), read('ch/a-original.tex'), read('main.tex')], ['It grows fast.\n', 'It grows slowly.\n', files['main.tex']])
  assert.match(read('main-original.tex'), /\\input\{ch\/a-original\}/)
  assert.equal(read('main-original.bbl'), 'refs')
  // 再存一次还是这几个
  await docs.saveAs(d.id, first.id, 'main-original.tex')
  assert.deepEqual(readdirSync(at('ch')).sort(), ['a-original.tex', 'a.tex'])
  // 用户接着改过的不盖掉
  writeFileSync(at('ch/a-original.tex'), 'Mine.\n')
  assert.deepEqual(await docs.saveAs(d.id, first.id, 'main-original.tex'), ['main-original.tex', 'ch/a-original-2.tex'])
  assert.equal(read('ch/a-original.tex'), 'Mine.\n')
  await docs.pull()
  assert.deepEqual([d.versions.length, d.synced], [2, d.versions[1].id])

  await assert.rejects(docs.saveAs(d.id, first.id, 'ch/a.tex'), /ch\/a\.tex/)
  assert.equal(read('ch/a.tex'), 'It grows fast.\n')
  assert.equal(await docs.saveAs(d.id, first.id, 'main.tex'), null)
  assert.deepEqual([read('ch/a.tex'), d.synced], ['It grows fast.\n', d.versions[1].id])
  assert.deepEqual((await docs.pendingWrites(d.id, first.id)).map((f) => f.file), ['ch/a.tex'])
  assert.equal(await docs.writeBack(d.id, first.id, d.synced), true)
  assert.deepEqual([read('ch/a.tex'), d.synced], ['It grows slowly.\n', first.id])
  await docs.flush()
})
