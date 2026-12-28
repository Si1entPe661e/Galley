import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { after, test } from 'node:test'
import { decode, encode } from '../src/main/disk'
import type { Docs } from '../src/main/docs'
import { CACHE } from '../src/main/home'
import { which } from '../src/main/env'
import { collect, compile, severed, sourceToPdf } from '../src/main/tex'
import type { Doc, Rect } from '../src/shared/types'
import { TEX, fake, note, paper, until } from './paper'

const latin = (s: string) => Buffer.from(s, 'latin1')
/** “贸易增长。It grows slowly.”，GBK 编码。 */
const GBK = Buffer.concat([Buffer.from('\\documentclass{article}\n\\begin{document}\n'), Buffer.from('c3b3d2d7d4f6b3a4a1a3', 'hex'), Buffer.from('\n\nIt grows slowly.\n\\end{document}\n')])
const key = `test-latin-${process.pid}`
after(() => ['', '-bib', '-bbl', '-drawn', '-moved', '-write', '-spare', '-read', '-stray', '-kept', '-kept-plain'].forEach((x) => rmSync(join(CACHE, 'build', key + x), { recursive: true, force: true })))

/** 每个版本里这个文件的内容。 */
const texts = (docs: Docs, doc: Doc, file: string) => Promise.all(doc.versions.map((v) => (v.sources[file] ? docs.source(doc.id, v.id, file) : null)))

test('不是 UTF-8 的文件：读进来再写出去，一个字节都不变；只混进几个别的字节时，其余的照常读', () => {
  const every = Buffer.from(Array.from({ length: 256 }, (_, i) => i))
  for (const b of [every, GBK, latin('Café “x” naïve'), Buffer.from([0xef, 0xbf, 0xbd, 0xe9]), Buffer.from('正常的 UTF-8 é \u{1f600} \ufffd'), Buffer.from('\ufeffBOM'), Buffer.from('\uee91 本来就有的'), Buffer.from([0x61, 0xe4, 0xbd]), Buffer.alloc(0)])
    assert.deepEqual(encode(decode(b)), b)
  assert.equal(decode(Buffer.from('Café 贸易')), 'Café 贸易')
  assert.equal(decode(Buffer.concat([latin('% \xa9 2005\n'), Buffer.from('Café 贸易')])), '% \ueea9 2005\nCafé 贸易')
  assert.match(decode(Buffer.from('贸易增长\uee95较慢')), /^贸易增长[\uee80-\ueeff]{3}较慢$/)
  assert.doesNotMatch(decode(GBK), /[^\0-\x7f\uee80-\ueeff]/)
})

test('往 Latin-1 的文件里添的字写成 TeX 的，写回去以后不会又多出一个版本；UTF-8 的照常写', async () => {
  const reply = 'Résumé — “naïve” Ærø…'
  for (const [old, written] of [
    [latin(TEX.replace('trade', 'café prices')), "R{\\'e}sum{\\'e} --- ``na{\\\"i}ve'' {\\AE}r{\\o}{\\ldots}"],
    // 模板里混进了一个别的字节
    [Buffer.concat([latin('% \xa9 2005\n'), Buffer.from(TEX.replace('trade', 'café et thé'))]), reply]
  ] as const) {
    const p = paper({ 'main.tex': old })
    const one = p.mac('ann', 'Ann')
    const doc = await one.open()
    const prompts: string[] = []
    fake(one.docs, (prompt) => (prompts.push(prompt), { edits: [{ file: 'main.tex', original: 'It grows slowly.', annotations: [], candidates: [reply] }], replies: [] }))
    await one.docs.submit(doc.id, doc.versions[0].id, 'Shorter.')
    const v = doc.versions[1]
    await until(() => v.status === 'ready')
    assert.equal(v.changes[0].candidates[0], written)
    assert.equal(prompts[0].includes('café et thé'), written === reply)
    await one.docs.writeBack(doc.id, v.id)
    const at = old.indexOf('It grows slowly.')
    assert.deepEqual(readFileSync(join(p.root, 'main.tex')), Buffer.concat([old.subarray(0, at), Buffer.from(written), old.subarray(at + 16)]))
    assert.deepEqual(await one.docs.pendingWrites(doc.id, v.id), [])
    await one.docs.flush()
    const again = p.mac('ann', 'Ann')
    assert.equal((await again.open()).versions.length, 2)
    await again.docs.flush()
  }
})

for (const [name, old] of [['Latin-1', latin(TEX.replace('trade', 'café prices'))], ['GBK', GBK]] as const)
  test(`更新源文件：${name} 的文件只有改过的那一句变，其余的字节不变`, async () => {
    const next = Buffer.from(old.toString('latin1').replace('slowly', 'fast'), 'latin1')
    const p = paper({ 'main.tex': old })
    const { docs, open } = p.mac('ann', 'Ann')
    const doc = await open()
    writeFileSync(join(p.root, 'main.tex'), next)
    await docs.pull()
    assert.deepEqual(doc.versions[1].changes.map((c) => c.original), ['It grows slowly.'])
    await docs.writeBack(doc.id, doc.versions[0].id)
    assert.deepEqual(readFileSync(join(p.root, 'main.tex')), old)
    await docs.writeBack(doc.id, doc.versions[1].id)
    assert.deepEqual(readFileSync(join(p.root, 'main.tex')), next)
  })

test('Latin-1 的论文照原来的字节编译，重音还在', { timeout: 60000 }, async () => {
  const p = paper({ 'main.tex': latin('\\documentclass{article}\n\\usepackage[latin1]{inputenc}\n\\usepackage[T1]{fontenc}\n\\begin{document}\nCafé prices.\n\\end{document}\n') })
  const r = await compile(key, p.root, 'main.tex', 'pdflatex', await collect(p.root, 'main.tex'))
  assert.deepEqual(r.errors, [])
  assert.ok(r.pdf)
  const made = readdirSync(join(CACHE, 'build', key), { recursive: true }).map(String).find((f) => f.endsWith('main.tex'))!
  assert.deepEqual(readFileSync(join(CACHE, 'build', key, made)), readFileSync(join(p.root, 'main.tex')))
})

test('排版写出来的都留在缓存里：手改过的 .bbl、论文自己会写的文件都不动', { timeout: 60000 }, async () => {
  const mine = { 'main.bbl': '\\begin{thebibliography}{1}\\bibitem{a} Edited by hand.\\end{thebibliography}\n', 'notes.txt': 'my notes\n', 'tables/out.tex': 'my table\n', 'plots/fig.md5': 'my key\n' }
  const p = paper({
    'main.tex': [
      '\\documentclass{article}',
      '\\begin{document}',
      ...['notes.txt', 'tables/out.tex', 'plots/fig.md5'].map((f) => `\\newwrite\\f\\immediate\\openout\\f=${f} \\immediate\\write\\f{from the build}\\immediate\\closeout\\f`),
      '\\input{tables/one}',
      'See \\cite{a}.\\bibliographystyle{plain}\\bibliography{refs}',
      '\\end{document}'
    ].join('\n'),
    'tables/one.tex': 'One.',
    'refs.bib': '@book{a, author={Ann Lee}, title={Trade}, publisher={Press}, year={2001}}\n',
    'fig.png': 'picture',
    ...mine
  })
  const at = join(CACHE, 'build', `${key}-bib`)
  // 旧版本留下的链接
  mkdirSync(at, { recursive: true })
  symlinkSync(join(p.root, 'main.bbl'), join(at, 'main.bbl'))
  for (const _ of [1, 2]) {
    const r = await compile(`${key}-bib`, p.root, 'main.tex', 'pdflatex', await collect(p.root, 'main.tex'))
    assert.ok(r.pdf)
    for (const [name, text] of Object.entries(mine)) assert.equal(readFileSync(join(p.root, name), 'utf8'), text)
    assert.match(readFileSync(join(at, 'main.bbl'), 'utf8'), /Ann Lee/)
    for (const name of ['tables/out.tex', 'plots/fig.md5']) assert.match(readFileSync(join(at, name), 'utf8'), /from the build/)
  }
  assert.ok(lstatSync(join(at, 'fig.png')).isSymbolicLink())
})

test('论文自己的规则会重画的插图：重画的留在缓存里，用户手改过的还在；时间也照原来的', { timeout: 60000 }, async () => {
  const figure = (word: string) => `%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 200 50\n%%EndComments\n/Helvetica findfont 20 scalefont setfont\n10 15 moveto (${word}) show\nshowpage\n%%EOF\n`
  const p = paper({
    'main.tex': '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{plot}\n\\includegraphics{fig}\n\\end{document}\n',
    'plot.gen': 'data\n',
    'make.sh': 'echo ran >> made; cp drawn.pdf "$1.pdf"\n',
    'fig.eps': figure('NEW'),
    latexmkrc: "$jobname = 'Thesis';\nadd_cus_dep('gen', 'pdf', 0, 'draw');\nsub draw { return system(\"./make.sh '$_[0]'\"); }\n"
  })
  const at = (f: string) => join(p.root, f)
  for (const f of ['plot.pdf', 'drawn.pdf', 'Thesis.pdf']) copyFileSync('test/fixtures/report/main.pdf', at(f))
  // 上一次换好格式的，比插图旧；图是照着更早的数据画好、又手改过的
  copyFileSync('test/fixtures/report/main.pdf', at('fig-eps-converted-to.pdf'))
  const ago = (s: number) => new Date(Date.now() - s * 1000)
  for (const [f, s] of [['plot.gen', 90], ['fig-eps-converted-to.pdf', 80], ['fig.eps', 70], ['plot.pdf', 60]] as const) utimesSync(at(f), ago(s), ago(s))
  chmodSync(at('make.sh'), 0o755)
  const look = () => readdirSync(p.root).sort().map((f) => [f, readFileSync(at(f)).length, statSync(at(f)).mtimeMs])
  const before = look()
  const made = join(CACHE, 'build', `${key}-drawn`)
  const run = async () => assert.ok((await compile(`${key}-drawn`, p.root, 'main.tex', 'pdflatex', await collect(p.root, 'main.tex'))).pdf)
  await run()
  // 图比数据新，不用重画；插图比换好格式的新，要重换
  assert.ok(!existsSync(join(made, 'made')))
  assert.notEqual(readFileSync(join(made, 'fig-eps-converted-to.pdf')).length, readFileSync(at('fig-eps-converted-to.pdf')).length)
  writeFileSync(at('plot.gen'), 'more data\n')
  before.splice(0, before.length, ...look())
  // 数据变了才重画，再编译一次不会又画一遍
  await run()
  await run()
  assert.equal(readFileSync(join(made, 'made'), 'utf8'), 'ran\n')
  assert.deepEqual(look(), before)
})

test('文件夹里删掉、换成文件夹或替身的，编译时也跟着变', { timeout: 60000 }, async () => {
  const p = paper({
    'main.tex': '\\documentclass{article}\n\\begin{document}\nX\\InputIfFileExists{note}{}{}\\InputIfFileExists{data/a}{}{}\\InputIfFileExists{figures/b}{}{}\n\\end{document}\n',
    'note.tex': 'A note.',
    data: 'a plain file',
    'figures/a.txt': 'A'
  })
  const at = join(CACHE, 'build', `${key}-moved`)
  const run = async () => {
    const r = await compile(`${key}-moved`, p.root, 'main.tex', 'pdflatex', await collect(p.root, 'main.tex', ['main.tex', 'note.tex']))
    assert.ok(r.pdf)
    return r.inputs
  }
  assert.deepEqual(await run(), ['main.tex', 'note.tex'])
  rmSync(join(p.root, 'note.tex'))
  rmSync(join(p.root, 'data'))
  mkdirSync(join(p.root, 'data'))
  writeFileSync(join(p.root, 'data', 'a.tex'), 'In a folder now.')
  renameSync(join(p.root, 'figures'), join(p.base, 'shared'))
  writeFileSync(join(p.base, 'shared', 'b.tex'), 'Shared.')
  symlinkSync(join(p.base, 'shared'), join(p.root, 'figures'))
  assert.deepEqual(await run(), ['data/a.tex', 'figures/b.tex', 'main.tex'])
  assert.ok(lstatSync(join(at, 'figures')).isDirectory())
})

test('论文写进子文件夹的都留在缓存里：里面没有源文件、文件很大、锁定了、名叫 out、是替身的都一样', { timeout: 60000 }, async () => {
  const mine = { 'data/effects.dat': 'my numbers\n', 'data/big.csv': 'my row\n'.repeat(2e5), 'data/locked.dat': 'my own\n', 'out/run.dat': 'my run\n' }
  const p = paper({
    'main.tex': [
      '\\begin{filecontents*}[overwrite]{data/effects.dat}\nfrom the build\n\\end{filecontents*}',
      '\\documentclass{article}\n\\def\\at{data}\n\\begin{document}\nX',
      ...['\\at/big.csv', '\\at/locked.dat', 'out/run.dat', 'out/new.dat', 'shared/note.dat', 'loop/new.dat'].map((f) => `\\newwrite\\f\\immediate\\openout\\f=${f} \\immediate\\write\\f{from the build}\\immediate\\closeout\\f`),
      '\\end{document}\n'
    ].join('\n'),
    'fig.png': 'picture',
    ...mine
  })
  mkdirSync(join(p.base, 'shared'))
  writeFileSync(join(p.base, 'shared/note.dat'), 'my note\n')
  symlinkSync(join(p.base, 'shared'), join(p.root, 'shared'))
  // 指着自己的替身不会绕圈
  symlinkSync(p.root, join(p.root, 'loop'))
  const locked = join(p.root, 'data/locked.dat')
  execFileSync('chflags', ['uchg', locked])
  const { pdf, errors } = await compile(`${key}-write`, p.root, 'main.tex', 'pdflatex', await collect(p.root, 'main.tex')).finally(() => execFileSync('chflags', ['nouchg', locked]))
  assert.ok(pdf && !errors.length, errors.join())
  for (const [f, text] of Object.entries({ ...mine, '../shared/note.dat': 'my note\n' })) assert.equal(readFileSync(join(p.root, f), 'utf8'), text, f)
  for (const f of ['out/new.dat', 'new.dat']) assert.ok(!existsSync(join(p.root, f)), f)
  const at = join(CACHE, 'build', `${key}-write`)
  for (const f of [...Object.keys(mine), 'out/new.dat', 'shared/note.dat', 'new.dat']) assert.equal(readFileSync(join(at, f), 'utf8'), 'from the build\n', f)
  for (const f of ['fig.png', 'loop']) assert.ok(lstatSync(join(at, f)).isSymbolicLink(), f)
})

test('复制要占地方的：论文里写着名字的才都复制，别的只复制一些', { timeout: 60000 }, async () => {
  const p = paper({ 'main.tex': '\\documentclass{article}\n\\begin{document}\nX\\openin1=data/named.csv\n\\end{document}\n' })
  mkdirSync(join(p.root, 'data'))
  const names = ['named.csv', ...Array.from({ length: 40 }, (_, i) => `run${i}.csv`)]
  // 还没有写过内容的，和没有下载的一样不在磁盘上
  for (const f of names) (writeFileSync(join(p.root, 'data', f), ''), truncateSync(join(p.root, 'data', f), 9e5))
  assert.ok((await compile(`${key}-spare`, p.root, 'main.tex', 'pdflatex', await collect(p.root, 'main.tex'))).pdf)
  const copied = names.filter((f) => lstatSync(join(CACHE, 'build', `${key}-spare`, 'data', f)).isFile())
  assert.ok(copied.includes('named.csv') && copied.length > 10 && copied.length < 30, copied.join())
})

test('论文要读的 .log、.aux 一类都读得到，放在哪里都一样；它自己上次编译留下的不用', { timeout: 60000 }, async () => {
  const say = (word: string) => `\\typeout{read ${word}}\n`
  const p = paper({
    'main.tex': '\\documentclass{article}\n\\def\\at{build}\n\\begin{document}\nX\\input{data/fit.log}\\input{\\at/fit.out}\\input{shared/other.aux}\\include{chapters/one}\n\\end{document}\n',
    'chapters/one.tex': 'One.\n',
    'data/fit.log': say('data'),
    'build/fit.out': say('build'),
    'main.aux': say('stale'),
    'chapters/one.aux': say('stale')
  })
  mkdirSync(join(p.base, 'shared'))
  writeFileSync(join(p.base, 'shared/other.aux'), say('shared'))
  symlinkSync(join(p.base, 'shared'), join(p.root, 'shared'))
  const { pdf, errors } = await compile(`${key}-read`, p.root, 'main.tex', 'pdflatex', await collect(p.root, 'main.tex'))
  assert.ok(pdf && !errors.length, errors.join())
  assert.deepEqual(new Set(readFileSync(join(CACHE, 'build', `${key}-read`, 'main.log'), 'utf8').match(/(?<=read )\w+/g)), new Set(['data', 'build', 'shared']))
})

test('只有 .bbl 没有 .bib 的论文：照样引用得到；改过、删掉的下次跟着变', { timeout: 60000 }, async () => {
  const bbl = (text: string) => `\\begin{thebibliography}{1}\\bibitem{a} ${text}.\\end{thebibliography}\n`
  const p = paper({ 'main.tex': '\\documentclass{article}\n\\begin{document}\nSee \\cite{a}.\\bibliography{refs}\n\\end{document}\n', 'main.bbl': bbl('First') })
  const at = join(CACHE, 'build', `${key}-bbl`)
  const made = async () => {
    const { pdf } = await compile(`${key}-bbl`, p.root, 'main.tex', 'pdflatex', await collect(p.root, 'main.tex'))
    assert.ok(pdf)
    return [/Citation .* undefined/.test(readFileSync(join(at, 'main.log'), 'utf8')), existsSync(join(at, 'main.bbl')) && readFileSync(join(at, 'main.bbl'), 'utf8')]
  }
  assert.deepEqual(await made(), [false, bbl('First')])
  writeFileSync(join(p.root, 'main.bbl'), bbl('Second, longer'))
  assert.deepEqual(await made(), [false, bbl('Second, longer')])
  rmSync(join(p.root, 'main.bbl'))
  assert.deepEqual(await made(), [true, false])
})

test('只带着编好的 .bbl：没有写 \\bibliography、缺 .bst 或 .bib 里没有这几篇时，编译都不会把它写空；几个 .bib 只少一个时，用新做的；没有 latexmk 也一样', { timeout: 180000 }, async () => {
  const bbl = (...keys: string[]) => `\\begin{thebibliography}{1}\n${keys.map((k) => `\\bibitem{${k}} Shipped ${k}.\n`).join('')}\\end{thebibliography}\n`
  const doc = (body: string, pre = '') => `\\documentclass{article}\n${pre}\\begin{document}\nSee \\cite{a}. ${body}\n\\end{document}\n`
  const two = '\\bibliographystyle{plain}\\bibliography{refs,gone}'
  const always = { latexmkrc: '$bibtex_use = 2;\n' }
  /** 每一份 .bbl 应当还是原来的；next 是接着改成的正文，这时应当是新做的。 */
  const cases: Record<string, { files: Record<string, string>; next?: string }> = {
    'two lists': { files: { 'main.tex': doc('And \\citesupp{b}.\\input{main.bbl}\\input{supp.bbl}', '\\usepackage{multibib}\\newcites{supp}{More}\\bibliographystyle{plain}\\bibliographystylesupp{plain}\n'), 'main.bbl': bbl('a'), 'supp.bbl': bbl('b') } },
    'no style': { files: { 'main.tex': doc('\\bibliographystyle{not-here}\\bibliography{refs}'), 'refs.bib': '@book{a, title={Trade}}\n', 'main.bbl': bbl('a') } },
    'other entries': { files: { 'main.tex': doc('\\bibliographystyle{plain}\\bibliography{refs}'), 'refs.bib': '@book{z, title={Trade}}\n', 'main.bbl': bbl('a') } },
    'most in the missing .bib': { files: { 'main.tex': doc(`\\cite{b,c}${two}`), 'refs.bib': '@book{c, title={Trade}}\n', 'main.bbl': bbl('a', 'b', 'c'), ...always } },
    'one more citation': { files: { 'main.tex': doc(two), 'refs.bib': '@book{a, title={Trade}}\n@book{b, title={Growth}}\n', ...always }, next: doc(`And \\cite{b}. ${two}`) }
  }
  const path = (await which('latexmk'), process.env.PATH)
  for (const plain of [false, true])
    for (const [name, { files, next }] of Object.entries(cases)) {
      const p = paper(files)
      const id = `${key}-kept${plain ? '-plain' : ''}`
      const at = join(CACHE, 'build', id)
      rmSync(at, { recursive: true, force: true })
      if (plain) {
        const bin = join(p.base, 'bin')
        mkdirSync(bin)
        for (const x of ['pdflatex', 'bibtex']) symlinkSync((await which(x))!, join(bin, x))
        process.env.PATH = `${bin}:/usr/bin:/bin`
        assert.equal(await which('latexmk'), null)
      }
      try {
        for (const text of [files['main.tex'], ...(next ? [next] : [])]) assert.ok((await compile(id, p.root, 'main.tex', 'pdflatex', { ...(await collect(p.root, 'main.tex')), 'main.tex': text })).pdf)
        for (const f of Object.keys(files)) if (f.endsWith('.bbl')) assert.equal(readFileSync(join(at, f), 'utf8'), files[f], `${name} ${f}`)
        if (next) assert.match(readFileSync(join(at, 'main.bbl'), 'utf8'), /Trade[^]*Growth|Growth[^]*Trade/, name)
        assert.doesNotMatch(readFileSync(join(at, 'main.log'), 'utf8'), /Citation .* undefined/, name)
      } finally {
        process.env.PATH = path
      }
    }
})

test('0.6.4 及以前收进来时已经丢了字的版本：没有动过的文件不写，动过的不拿来盖掉好的', async () => {
  const old = latin(TEX.replace('trade', 'café prices'))
  const p = paper({ 'main.tex': old })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const store = (docs as any).entry(doc.id).store
  const lossy = old.toString('utf8')
  doc.versions[0].sources['main.tex'] = await store.put(lossy)
  doc.versions.push({ ...structuredClone(doc.versions[0]), id: 'edited', parentId: doc.versions[0].id, sources: { 'main.tex': await store.put(lossy.replace('slowly', 'fast')) } })
  assert.deepEqual(await docs.pendingWrites(doc.id, doc.versions[0].id), [])
  await assert.rejects(docs.writeBack(doc.id, 'edited'), /main\.tex/)
  assert.deepEqual(readFileSync(join(p.root, 'main.tex')), old)
  // 丢了的字收回来了，不算改过
  await docs.pull()
  const whole = doc.versions.at(-1)!
  assert.deepEqual([await docs.source(doc.id, whole.id, 'main.tex'), whole.changes], [decode(old), []])
})

test('回到原来就有 U+FFFD 的版本', async () => {
  const old = Buffer.from(TEX.replace('trade', 'M\ufffdller'))
  const p = paper({ 'main.tex': old })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('trade', 'Müller'))
  await docs.pull()
  await docs.writeBack(doc.id, doc.versions[0].id)
  assert.deepEqual(readFileSync(join(p.root, 'main.tex')), old)
})

test('更新源文件：论文没有用到的文件由用户自己管', async () => {
  const p = paper({ 'main.tex': TEX.replace('We study', '\\input{\\part}\nWe study'), 'notes.tex': 'old notes\n' })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  assert.deepEqual(Object.keys(doc.versions[0].sources).sort(), ['main.tex', 'notes.tex'])
  doc.inputs = ['main.tex']
  writeFileSync(join(p.root, 'main.tex'), readFileSync(join(p.root, 'main.tex'), 'utf8').replace('slowly', 'fast'))
  await docs.pull()
  writeFileSync(join(p.root, 'notes.tex'), 'two hours of new notes\n')
  await docs.writeBack(doc.id, doc.versions[0].id)
  assert.match(readFileSync(join(p.root, 'main.tex'), 'utf8'), /slowly/)
  assert.equal(readFileSync(join(p.root, 'notes.tex'), 'utf8'), 'two hours of new notes\n')
  // 删掉了的也不补回来，除非这个版本里提到过它
  rmSync(join(p.root, 'notes.tex'))
  await docs.writeBack(doc.id, doc.versions[0].id)
  assert.ok(!existsSync(join(p.root, 'notes.tex')))
  const store = (docs as any).entry(doc.id).store
  doc.versions[0].sources['main.tex'] = await store.put(readFileSync(join(p.root, 'main.tex'), 'utf8').replace('\\input', '\\def\\part{notes}\\input'))
  await docs.writeBack(doc.id, doc.versions[0].id)
  assert.equal(readFileSync(join(p.root, 'notes.tex'), 'utf8'), 'old notes\n')
})

test('论文没有用到的文件读不出来，不妨碍收下别处的改动、更新源文件和选主文件', async () => {
  const p = paper({ 'main.tex': TEX.replace('We study', '\\input{\\part}\nWe study'), 'other.tex': TEX, 'private.tex': 'x' })
  chmodSync(join(p.root, 'private.tex'), 0o200)
  const { docs, open, notices } = p.mac('ann', 'Ann')
  const doc = await open()
  writeFileSync(join(p.root, 'main.tex'), readFileSync(join(p.root, 'main.tex'), 'utf8').replace('slowly', 'fast'))
  await docs.pull()
  assert.equal(doc.versions.length, 2)
  await docs.writeBack(doc.id, doc.versions[0].id)
  await docs.setMain(doc.id, 'other.tex')
  assert.deepEqual([doc.main, notices], ['other.tex', []])
  chmodSync(join(p.root, 'private.tex'), 0o600)
  await docs.flush()
})

test('替身指着的磁盘没有接上：不当作删掉，也不换成普通文件', async () => {
  for (const [link, target] of [['two.tex', 'disk/two.tex'], ['ch', 'disk']]) {
    const p = paper({ 'main.tex': TEX.replace('It grows', `\\input{${link === 'ch' ? 'ch/two' : 'two'}}\nIt grows`) })
    const disk = join(p.base, 'disk')
    mkdirSync(disk)
    writeFileSync(join(disk, 'two.tex'), 'Chapter two.\n')
    symlinkSync(join(p.base, target), join(p.root, link))
    const { docs, open, notices } = p.mac('ann', 'Ann')
    const doc = await open()
    writeFileSync(join(p.root, 'main.tex'), readFileSync(join(p.root, 'main.tex'), 'utf8').replace('slowly', 'fast'))
    await docs.pull()
    renameSync(disk, `${disk} away`)
    await docs.pull()
    assert.deepEqual([doc.versions.length, notices.length], [2, 1])
    assert.match(notices[0], /two\.tex/)
    await assert.rejects(docs.writeBack(doc.id, doc.versions[0].id), /two\.tex/)
    assert.ok(lstatSync(join(p.root, link)).isSymbolicLink())
    assert.match(readFileSync(join(p.root, 'main.tex'), 'utf8'), /fast/)
  }
})

test('记录里的源文件写着完整路径：更新源文件时说清楚，排版时不管它，不会卡住；爬到缓存外面去的，排版时也不管', { timeout: 60000 }, async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const stray = join(p.base, 'x.tex')
  assert.equal(await severed(p.root, stray), true)
  // 从编译目录往上十五层，早已不在缓存里
  const far = `${'../'.repeat(15)}${relative('/', stray)}`
  const sources = await collect(p.root, 'main.tex')
  assert.ok((await compile(`${key}-stray`, p.root, 'main.tex', 'pdflatex', { ...sources, [stray]: 'x', [far]: 'x' })).pdf)
  assert.match((await compile(`${key}-stray`, p.root, stray, 'pdflatex', { [stray]: 'x' })).errors[0], /x\.tex/)
  doc.versions.push({ ...structuredClone(doc.versions[0]), id: 'stray', parentId: doc.versions[0].id, sources: { ...doc.versions[0].sources, [stray]: doc.versions[0].sources['main.tex'] } })
  await assert.rejects(docs.writeBack(doc.id, 'stray'), /x\.tex/)
  assert.ok(!existsSync(stray) && !existsSync(join(p.root, stray)))
})

test('只差大小写的两个名字是同一个文件', async () => {
  const p = paper({ 'main.tex': TEX.replace('It grows', '\\input{Intro}\nIt grows'), 'intro.tex': 'Before.\n' })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  doc.inputs = ['Intro.tex', 'main.tex']
  writeFileSync(join(p.root, 'main.tex'), readFileSync(join(p.root, 'main.tex'), 'utf8').replace('Intro', 'intro'))
  await docs.pull()
  assert.deepEqual(doc.versions.map((v) => Object.keys(v.sources).sort()), [['Intro.tex', 'main.tex'], ['intro.tex', 'main.tex']])
})

test('更新源文件时编辑器又存过：先收成版本，不会盖掉没有见过的', async () => {
  const p = paper({ 'main.tex': TEX.replace('It grows', '\\input{one}\nIt grows'), 'one.tex': 'One.\n' })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const at = join(p.root, 'one.tex')
  writeFileSync(at, 'One, edited.\n')
  await docs.pull()
  const keep = (docs as any).keep.bind(docs)
  const typed = ['Typed just now.\n', 'And a bit more.\n']
  Object.assign(docs, { keep: async (e: unknown) => (await keep(e), typed.length && writeFileSync(at, typed.shift()!)) })
  await docs.writeBack(doc.id, doc.versions[0].id)
  assert.equal(readFileSync(at, 'utf8'), 'One.\n')
  assert.deepEqual(await texts(docs, doc, 'one.tex'), ['One.\n', 'One, edited.\n', 'Typed just now.\n', 'And a bit more.\n'])
  assert.equal(doc.synced, doc.versions[0].id)
})

test('论文没有用到的文件：不交给 Codex，但跟着留在新版本里；改过的就算用到', async () => {
  const p = paper({ 'main.tex': TEX.replace('We study', '\\input{\\part}\nWe study'), 'notes.tex': 'old notes\n' })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  doc.inputs = ['main.tex']
  const prompts: string[] = []
  fake(docs, (prompt) => (prompts.push(prompt), { edits: [{ file: 'main.tex', original: 'slowly', annotations: [], candidates: ['fast'] }], replies: [] }))
  await docs.submit(doc.id, doc.versions[0].id, 'Shorter.')
  const [first, v] = doc.versions
  await until(() => v.status === 'ready')
  assert.ok(prompts[0].includes('It grows slowly') && !prompts[0].includes('old notes'))
  assert.equal(v.sources['notes.tex'], first.sources['notes.tex'])
  writeFileSync(join(p.root, 'notes.tex'), 'new notes\n')
  const files = async () => (await docs.pendingWrites(doc.id, v.id)).map((x) => x.file)
  assert.deepEqual(await files(), ['main.tex'])
  v.changes.push({ ...v.changes[0], id: 'more', file: 'notes.tex' })
  assert.deepEqual(await files(), ['main.tex', 'notes.tex'])
  v.changes.pop()
  await docs.flush()
})

test('读不出来的章节不当作删掉：先不收，说一声；更新源文件也不会盖掉它', async () => {
  const p = paper({ 'main.tex': TEX.replace('It grows', '\\input{intro}\nIt grows'), 'intro.tex': 'Before.\n' })
  const one = p.mac('ann', 'Ann')
  const doc = await one.open()
  await one.docs.flush()
  const intro = join(p.root, 'intro.tex')
  writeFileSync(join(p.root, 'main.tex'), readFileSync(join(p.root, 'main.tex'), 'utf8').replace('slowly', 'fast'))
  writeFileSync(intro, 'Two hours of writing.\n')
  chmodSync(intro, 0o200)
  const two = p.mac('ann', 'Ann')
  const now = await two.open()
  assert.deepEqual([now.versions.length, two.notices], [1, ['Couldn’t read “intro.tex”']])
  await assert.rejects(two.docs.writeBack(doc.id, now.versions[0].id))
  chmodSync(intro, 0o600)
  assert.equal(readFileSync(intro, 'utf8'), 'Two hours of writing.\n')
  await two.docs.pull()
  assert.deepEqual(await texts(two.docs, now, 'intro.tex'), ['Before.\n', 'Two hours of writing.\n'])
  await two.docs.flush()
  // 头一次打开时读不出来的，不妨碍打开
  const q = paper({ 'main.tex': TEX.replace('It grows', '\\input{intro}\nIt grows'), 'intro.tex': 'Before.\n' })
  chmodSync(join(q.root, 'intro.tex'), 0o200)
  const three = q.mac('ann', 'Ann')
  assert.deepEqual(Object.keys((await three.open()).versions[0].sources), ['main.tex'])
  chmodSync(join(q.root, 'intro.tex'), 0o600)
  await three.docs.flush()
})

test('更新源文件：要盖掉的内容哪个版本里都没有时，先收成一个版本', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('It grows', '\\input{new}\nIt grows'))
  writeFileSync(join(p.root, 'new.tex'), 'Added in the second version.\n')
  await docs.pull()
  const second = doc.versions[1].id
  // 回到第一版，自己另写了一个同名的文件，论文没有读它
  await docs.writeBack(doc.id, doc.versions[0].id)
  writeFileSync(join(p.root, 'new.tex'), 'Something else entirely.\n')
  await docs.writeBack(doc.id, second)
  assert.equal(readFileSync(join(p.root, 'new.tex'), 'utf8'), 'Added in the second version.\n')
  assert.ok((await texts(docs, doc, 'new.tex')).includes('Something else entirely.\n'))
  assert.equal(doc.synced, second)
})

test('0.5.11 及以前的论文：后来才添的章节也是论文的一部分', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  writeFileSync(join(p.root, 'main.tex'), TEX.replace('It grows', '\\input{new}\nIt grows'))
  writeFileSync(join(p.root, 'new.tex'), 'A new section.\n')
  await docs.pull()
  // 只编译过第一版，没有认出后来添的
  doc.inputs = ['main.tex']
  const e = (docs as any).entry(doc.id)
  assert.deepEqual(Object.keys((docs as any).used(e, [doc.versions[1]], await e.store.texts(doc.versions[1]))).sort(), ['main.tex', 'new.tex'])
  writeFileSync(join(p.root, 'new.tex'), 'A new section, rewritten.\n')
  await docs.pull()
  assert.equal(await docs.source(doc.id, doc.versions[2].id, 'new.tex'), 'A new section, rewritten.\n')
  // 编译时认出来了，也不写进没有它的版本
  await (docs as any).learn(e, { pdf: Buffer.from(''), inputs: ['main.tex', 'new.tex'] })
  assert.deepEqual(await texts(docs, doc, 'new.tex'), [null, 'A new section.\n', 'A new section, rewritten.\n'])
})

test('更新源文件：替身、权限和标签照旧；上了锁的不动，也不留下半份', async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const at = join(p.root, 'main.tex')
  const real = join(p.base, 'kept elsewhere.tex')
  rmSync(at)
  writeFileSync(real, TEX)
  chmodSync(real, 0o640)
  execFileSync('/usr/bin/xattr', ['-w', 'com.example.tag', 'red', real])
  symlinkSync(real, at)
  const doc = await open()
  writeFileSync(at, TEX.replace('slowly', 'fast'))
  await docs.pull()
  await docs.writeBack(doc.id, doc.versions[0].id)
  assert.equal(readFileSync(real, 'utf8'), TEX)
  assert.ok(lstatSync(at).isSymbolicLink())
  assert.equal(statSync(real).mode & 0o777, 0o640)
  assert.equal(execFileSync('/usr/bin/xattr', ['-p', 'com.example.tag', real]).toString().trim(), 'red')

  chmodSync(real, 0o440)
  await assert.rejects(docs.writeBack(doc.id, doc.versions[1].id))
  assert.equal(readFileSync(real, 'utf8'), TEX)
  assert.equal(doc.synced, doc.versions[0].id)
  const halves = () => [...readdirSync(p.base), ...readdirSync(p.root)].filter((f) => f.endsWith('.tmp'))
  assert.deepEqual(halves(), [])
  assert.ok(existsSync(p.file()))
  // 不许删除的，也就不能替换，直接改
  chmodSync(real, 0o640)
  execFileSync('/bin/chmod', ['+a', 'everyone deny delete', real])
  await docs.writeBack(doc.id, doc.versions[1].id)
  assert.equal(readFileSync(real, 'utf8'), TEX.replace('slowly', 'fast'))
  assert.deepEqual(halves(), [])
  execFileSync('/bin/chmod', ['-N', real])
})

test('批注所在的 PDF 已经换掉或不在了，仍告诉 Codex 在哪一行', { timeout: 60000 }, async () => {
  const p = paper()
  const { docs, open } = p.mac('ann', 'Ann')
  const { id, versions: [v] } = await open()
  const e = (docs as any).entry(id)
  /** 排好的 PDF，和其中一行的位置。 */
  const typeset = async (text: string) => {
    const r = await compile(id, p.root, 'main.tex', 'pdflatex', { 'main.tex': text })
    const made = { pdf: await e.store.put(r.pdf!), synctex: await e.store.put(r.synctex!) }
    const line = text.slice(0, text.indexOf('It grows')).split('\n').length
    return { made, at: await sourceToPdf(await (docs as any).sync(e, { ...v, ...made }), 'main.tex', line, line, [612, 792]) }
  }
  const now = await typeset(TEX)
  // 换方案以前，这一句靠下得多
  const was = await typeset(TEX.replace('We study', '\\vspace*{12cm}\n\nWe study'))
  assert.ok(was.at[0].y > now.at[0].y + 0.2)
  Object.assign(v, { builds: { '1': was.made, '0': now.made } }, now.made)
  let said = ''
  fake(docs, (text) => ((said ||= text), { edits: [{ file: 'main.tex', original: 'slowly', annotations: [1], candidates: ['fast'] }], replies: [] }))
  const told = async (rects: Rect[], pdf: string) => {
    said = ''
    await docs.addAnnotation(id, v.id, { ...note('shorter'), quote: 'It grows slowly', rects, pdf })
    const { length } = docs.get(id).versions
    await docs.submit(id, v.id, '')
    await until(() => docs.get(id).versions[length]?.status === 'ready')
    return said.match(/source position: (.+)/)?.[1]
  }
  assert.deepEqual([await told(now.at, now.made.pdf), await told(was.at, was.made.pdf), await told(now.at, '0'.repeat(64))], ['main.tex, around line 5', 'main.tex, around line 7', 'main.tex, around line 5'])
  await docs.flush()
})

test('改 Windows 换行的文件：改过的地方也用它的换行', async () => {
  const crlf = TEX.replace(/\n/g, '\r\n')
  const p = paper({ 'main.tex': crlf })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  fake(docs, () => ({ edits: [{ file: 'main.tex', original: 'It grows slowly.', annotations: [1], candidates: ['It grows.\nSlowly,\nit does.'] }], replies: [] }))
  await docs.addAnnotation(doc.id, doc.versions[0].id, note('split'))
  await docs.submit(doc.id, doc.versions[0].id, '')
  await until(() => !docs.busy)
  await docs.writeBack(doc.id, doc.versions[1].id)
  assert.equal(readFileSync(join(p.root, 'main.tex'), 'utf8'), crlf.replace('It grows slowly.', 'It grows.\r\nSlowly,\r\nit does.'))
})

test('不是 UTF-8 的文件写不进去的字：请 Codex 用 TeX 写；一直不行就说清楚，不写成两种编码', async () => {
  const old = latin(TEX.replace('trade', 'café prices'))
  const p = paper({ 'main.tex': old })
  const { docs, open } = p.mac('ann', 'Ann')
  const doc = await open()
  const asked: string[] = []
  const reply = (...candidates: string[]) => ({ edits: [{ file: 'main.tex', original: 'It grows slowly.', annotations: [1], candidates }], replies: [] })
  fake(docs, (text) => (asked.push(text), asked.length > 1 ? reply('It grows by $\\geq 2$ percent, says Müller.') : reply('It grows by ≥ 2 percent, says Müller.')))
  await docs.addAnnotation(doc.id, doc.versions[0].id, note('how much'))
  await docs.submit(doc.id, doc.versions[0].id, '')
  await until(() => !docs.busy)
  assert.equal(asked.length, 2)
  assert.match(asked[1], /main\.tex is not saved as UTF-8 and can't hold ≥\./)
  await docs.writeBack(doc.id, doc.versions[1].id)
  assert.deepEqual(readFileSync(join(p.root, 'main.tex')), latin(decode(old).replace('It grows slowly.', 'It grows by $\\geq 2$ percent, says M{\\"u}ller.').replace(/[\uee80-\ueeff]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xee00))))
  // 换几种说法时，写不进去的不列出来
  fake(docs, () => ({ candidates: ['增长较慢。', 'It is slow.'] }))
  await docs.reroll(doc.id, doc.versions[1].id, doc.versions[1].changes[0].id, 2, '')
  assert.deepEqual(doc.versions[1].changes[0].candidates.slice(1), ['It is slow.'])
  fake(docs, () => reply('增长较慢。'))
  await docs.addAnnotation(doc.id, doc.versions[0].id, note('in Chinese'))
  await docs.submit(doc.id, doc.versions[0].id, '')
  await until(() => !docs.busy)
  assert.deepEqual([doc.versions[2].status, doc.versions[2].error], ['failed', '“main.tex” isn’t UTF-8. Save it as UTF-8 and try again'])
})
