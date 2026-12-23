import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import os, { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import type { Codex } from '../src/main/codex'
import { Docs } from '../src/main/docs'
import { run, which } from '../src/main/env'
import { excerpt, labelsIn, pieces } from '../src/main/excerpt'
import { Press, type Sheet } from '../src/main/press'
import { CACHE } from '../src/main/home'
import { climb, compile, leftovers } from '../src/main/tex'
import { applyEdits } from '../src/shared/text'
import type { Change, Doc, Engine, Version } from '../src/shared/types'

const top = mkdtempSync(join(tmpdir(), 'zhupi-press-'))
after(() => rmSync(top, { recursive: true, force: true }))

const lines = (s: string) => s.split('\n').length
const spot = (files: Record<string, string>, file: string, text: string) => {
  const start = files[file].indexOf(text)
  assert.ok(start >= 0, text)
  return { file, start, end: start + text.length }
}
const put = (root: string, files: Record<string, string>) => {
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true })
    writeFileSync(join(root, p), t)
  }
}

test('切段：环境、花括号和注释里的符号都不会切错', () => {
  const text = 'One.\n\n\\begin{table}\n\nA % \\end{table} {\n\n\\end{table}\n\n{\\small\n\nB\n\n}\n\n\\begin{CJK*}{UTF8}{gbsn}\nC\n\nD\n\\end{CJK*}\n'
  const list = pieces(text).map((p) => [text.slice(p.start, p.end).trim(), p.keep])
  assert.deepEqual(list.filter(([t]) => t), [
    ['One.', false],
    ['\\begin{table}\n\nA % \\end{table} {\n\n\\end{table}', false],
    ['{\\small\n\nB\n\n}', false],
    ['\\begin{CJK*}{UTF8}{gbsn}', true],
    ['C', false],
    ['D', false],
    ['\\end{CJK*}', true]
  ])
  assert.equal(pieces(text).map((p) => text.slice(p.start, p.end)).join(''), text)
})

test('只留几处：行号不变，逐层找到读入它的地方，正文里的定义留下', () => {
  const files = {
    'main.tex': '\\documentclass{article}\n\\newcommand{\\show}[2]{\\begin{table}\\caption{#1}\\input{tables/t_#2_v3}\\end{table}}\n\\begin{document}\n\\maketitle\n\nHello.\n\n\\newcommand{\\N}{42}\n\n\\input{defs}\n\n\\input{sections/results}\n\nBye.\n\\end{document}\n',
    'defs.tex': '\\newcommand{\\M}{7}\n',
    'sections/results.tex': '\\section{Results}\n\nTable \\ref{tab:a} says so.\n\n\\show{Main}{baseline}\n\n\\show{Other}{baseline_two}\n',
    'tables/t_baseline_v3.tex': '\\begin{tabular}{l}a\\end{tabular}\n',
    'tables/t_baseline_two_v3.tex': '\\begin{tabular}{l}b\\end{tabular}\n'
  }
  const cut = excerpt('main.tex', files, [spot(files, 'tables/t_baseline_two_v3.tex', 'b\\end')])!
  assert.deepEqual(cut.placed, [true])
  for (const p of Object.keys(files) as (keyof typeof files)[]) assert.equal(lines(cut.sources[p]), lines(files[p]), p)
  const main = cut.sources['main.tex']
  assert.doesNotMatch(main, /maketitle|Hello|Bye/)
  assert.match(main, /\\newcommand\{\\N\}\{42\}[\s\S]*\\input\{defs\}[\s\S]*\\input\{sections\/results\}/)
  assert.doesNotMatch(cut.sources['sections/results.tex'], /Main|section|says/)
  assert.match(cut.sources['sections/results.tex'], /\\show\{Other\}/)
  // 导言区里的、没有正文的，都不能单独排
  assert.equal(excerpt('main.tex', files, [spot(files, 'main.tex', '\\newcommand{\\show}')]), null)
  assert.equal(excerpt('defs.tex', files, [spot(files, 'defs.tex', 'M')]), null)
})

test('编号接着全文的算', () => {
  const labels = labelsIn('\\newlabel{tab:a}{{13}{9}{A {b} c}{table.caption.13}{}}\n\\newlabel{fig:z}{{2.4}{3}}\n\\newlabel{sec:q}{{1}{1}{Q}{section.1}{}}\n')
  assert.deepEqual([...labels], [['tab:a', { counter: 'table', n: 13 }], ['fig:z', { counter: 'figure', n: 4 }]])
  const files = { 'main.tex': '\\documentclass{article}\n\\begin{document}\nSee \\ref{fig:z}.\n\n\\begin{table}\\caption{A}\\label{tab:a}x\\end{table}\n\\end{document}\n' }
  const at = (t: string) => excerpt('main.tex', files, [spot(files, 'main.tex', t)], labels)!.sources['main.tex']
  assert.match(at('caption'), /\\setcounter\{table\}\{12\}\\begin\{table\}/)
  assert.doesNotMatch(at('See'), /setcounter/)
})

const filler = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} of the text, which is only here to fill the page.`).join('\n\n')
const tabular = (a: string) => `\\begin{tabular}{lr}\n${a} & 1.25 \\\\\nRow & 2 \\\\\n\\end{tabular}`
/** 几种常见的论文组织方式。 */
const PAPERS: { name: string; engine: Engine; files: Record<string, string>; file: string }[] = [
  {
    name: 'pdflatex，分章的单文件',
    engine: 'pdflatex',
    file: 'main.tex',
    files: { 'main.tex': `\\documentclass[twocolumn]{article}\n\\usepackage{hyperref}\n\\begin{document}\n\\title{T}\\author{A}\\maketitle\n${filler}\n\n\\begin{table*}\\centering\\caption{One}\\label{tab:one}x\\end{table*}\n\n\\begin{table*}\\centering\\caption{Two}\\label{tab:two}\n${tabular('Old label')}\n\\end{table*}\nSee \\ref{tab:two}.\n\\end{document}\n` }
  },
  {
    name: 'xelatex，中文，章节与表格分文件',
    engine: 'xelatex',
    file: 'paper/tables/t2.tex',
    files: {
      'paper/main.tex': `\\documentclass{ctexart}\n\\begin{document}\n\\include{chapters/one}\n\\include{chapters/two}\n\\end{document}\n`,
      'paper/chapters/one.tex': `第一章的正文。\n\n${filler}\n\n\\begin{table}\\caption{甲}\\label{tab:one}x\\end{table}\n`,
      'paper/chapters/two.tex': `第二章的正文。\n\n\\begin{table}\\caption{乙}\\label{tab:two}\\input{tables/t2}\\end{table}\n`,
      'paper/tables/t2.tex': tabular('Old label') + '\n'
    }
  },
  {
    name: 'lualatex，命令拼出路径，正文包在环境里',
    engine: 'lualatex',
    file: 'out/reg_main_2024.tex',
    files: {
      'main.tex': `\\documentclass{article}\n\\usepackage{setspace}\n\\newcommand{\\reg}[2]{\\begin{table}[!ht]\\caption{#1}\\label{tab:#2}\\input{out/reg_#2_2024.tex}\\end{table}}\n\\begin{document}\n\\begin{spacing}{1.5}\n${filler}\n\n\\reg{One}{first}\n\n\\reg{Two}{main}\n\\end{spacing}\n\\end{document}\n`,
      'out/reg_first_2024.tex': tabular('Other') + '\n',
      'out/reg_main_2024.tex': tabular('Old label') + '\n'
    }
  }
]

const text = (pdf: Buffer, name: string) => {
  const at = join(top, `${name}.pdf`)
  writeFileSync(at, pdf)
  return execFileSync('pdftotext', ['-layout', at, '-'], { encoding: 'utf8' })
}

let id = 0
const change = (files: Record<string, string>, file: string, original: string, now: string): Change => ({ id: `c${++id}`, annotationIds: [], file, offset: files[file].indexOf(original), original, candidates: [now], chosen: 0, seen: false, rolling: 0 })
const applied = (files: Record<string, string>, list: Change[]) => {
  const out = { ...files }
  for (const f of new Set(list.map((c) => c.file))) out[f] = applyEdits(files[f], list.filter((c) => c.file === f).map((c) => ({ file: f, offset: c.offset, original: c.original, text: c.candidates[0] })))
  return out
}

/** 只看单独排的那几份。 */
function start(root: string, key: string, main: string, engine: Engine, files: Record<string, string>) {
  const sheets: Sheet[] = []
  const press = new Press({
    id: key, root, main, engine, pace: 60000, texts: files, known: [],
    apply: (list) => applied(files, list),
    landed: (list, c) => c.offset + list.filter((x) => x.file === c.file && x.offset < c.offset).reduce((n, x) => n + x.candidates[0].length - x.original.length, 0),
    show: async (s) => void sheets.push(s),
    timed: () => {}
  })
  return { press, sheets }
}

for (const [i, p] of PAPERS.entries())
  for (const bareTex of i ? [false] : [false, true])
    test(`${p.name}${bareTex ? '，没有 latexmk' : ''}：先单独排出改过的表，写错了指得出是哪个文件`, { timeout: 180000 }, async (t) => {
      const path = (await which(p.engine), process.env.PATH)
      if (!(await which(p.engine))) return t.skip(`没有 ${p.engine}`)
      const key = `test-press-${process.pid}-${i}${bareTex ? 'b' : ''}`
      const root = join(top, key)
      put(root, p.files)
      const main = Object.keys(p.files)[0]
      if (bareTex) {
        const bin = join(top, 'bin')
        mkdirSync(bin)
        symlinkSync((await which(p.engine))!, join(bin, p.engine))
        process.env.PATH = `${bin}:/usr/bin:/bin`
        assert.equal(await which('latexmk'), null)
      }
      try {
        const full = await compile(key, root, main, p.engine, p.files)
        assert.ok(full.pdf && !full.errors.length, full.errors.join())
        assert.ok(Object.keys(await leftovers(key, root, main, climb(main, p.files))).some((f) => f.endsWith('.aux')))
        const table = tabular('Old label')
        const { press, sheets } = start(root, key, main, p.engine, p.files)
        const good = change(p.files, p.file, table, tabular('New label'))
        press.update([good])
        assert.deepEqual(await press.settle([p.file]), [])
        press.close()
        const only = sheets.find((s) => s.only)
        assert.ok(only?.pdf && only.synctex, '排出来了')
        process.env.PATH = path
        const seen = text(only.pdf, key)
        assert.match(seen, /New label/)
        assert.match(seen, /(?:Table|表)\s*2/, '编号与全文一致')
        assert.doesNotMatch(seen, /Paragraph 3 |Old label/)
        if (bareTex) return

        const again = start(root, key, main, p.engine, p.files)
        again.press.update([change(p.files, p.file, table, table.replace('Row', '\\nosuchcommand'))])
        const errors = await again.press.settle([p.file])
        again.press.close()
        assert.match(errors.join('\n'), /Undefined control sequence/)
        assert.ok(errors.every((e) => e.includes(p.file.split('/').at(-1)!)))
        assert.equal(again.sheets.filter((s) => s.only).length, 0)
      } finally {
        process.env.PATH = path
      }
    })

test('核心少的电脑一份一份地排；文件夹里的 latexmkrc 把产物放到别处也找得到', { timeout: 120000 }, async () => {
  const p = PAPERS[0]
  const root = join(top, 'rc')
  put(root, { ...p.files, latexmkrc: "$out_dir = 'build';\n$aux_dir = 'aux';\n$pdf_mode = 5;\n" })
  const cores = os.availableParallelism
  os.availableParallelism = () => 2
  syncBuiltinESMExports()
  try {
    const key = `test-rc-${process.pid}`
    const full = await compile(key, root, 'main.tex', p.engine, p.files)
    assert.ok(full.pdf && full.synctex, full.errors.join())
    const { press, sheets } = start(root, key, 'main.tex', p.engine, p.files)
    press.update([change(p.files, p.file, tabular('Old label'), tabular('New label'))])
    assert.deepEqual(await press.settle([p.file]), [])
    for (let i = 0; i < 300 && !sheets.some((x) => !x.only); i++) await new Promise((r) => setTimeout(r, 100))
    press.close()
    assert.deepEqual(sheets.map((x) => !!x.only), [true, false], '先单独排，再排全文')
    assert.match(text(sheets[0].pdf, key), /Table\s*2[\s\S]*New label/)
    assert.match(text(sheets[1].pdf, key), /Paragraph 3 [\s\S]*New label/)
  } finally {
    os.availableParallelism = cores
    syncBuiltinESMExports()
  }
})

test('停下时连同它启动的程序一起停', { timeout: 20000 }, async () => {
  const mark = `${process.pid}.${Date.now()}`
  const since = Date.now()
  const r = await run('/bin/sh', ['-c', `sleep 30.${mark.replace('.', '')} & wait`], top, 400)
  assert.ok(r.late && Date.now() - since < 5000)
  await new Promise((ok) => setTimeout(ok, 300))
  assert.doesNotMatch(execFileSync('ps', ['-Ao', 'args'], { encoding: 'utf8' }), new RegExp(`sleep 30\\.${mark.replace('.', '')}`))
  const abort = new AbortController()
  setTimeout(() => abort.abort(), 200)
  assert.equal((await run('/bin/sleep', ['20'], top, 60000, undefined, abort.signal)).late, false)
  assert.ok(Date.now() - since < 9000)
})

test('Codex 还在写时就看得到写好的表；写错的当场改；全部写完后以全文为准', { timeout: 180000 }, async () => {
  const root = join(top, 'flow')
  const names = ['a', 'b', 'c']
  put(root, {
    'main.tex': `\\documentclass{article}\n\\begin{document}\n${filler}\n\n${names.map((n) => `\\begin{table}\\caption{${n}}\\input{t_${n}}\\end{table}`).join('\n\n')}\n\\end{document}\n`,
    ...Object.fromEntries(names.map((n) => [`t_${n}.tex`, tabular(`Old ${n}`) + '\n'])),
    'main.pdf': '%PDF-1.5 placeholder'
  })
  const asked: string[] = []
  let go = () => {}
  const gate = new Promise<void>((r) => (go = r))
  const edits = names.map((n) => ({ annotations: [], file: `t_${n}.tex`, original: tabular(`Old ${n}`), candidates: [tabular(n === 'b' ? '\\nosuchcommand' : `New ${n}`)] }))
  const codex = {
    state: { models: [] },
    thread: async () => 't',
    ask: async (_t: string, { text }: { text: string }, _s: unknown, _e: unknown, _signal: unknown, on: (s: any) => void) => {
      asked.push(text)
      if (text.includes('LaTeX reports')) return { edits: [{ ...edits[1], candidates: [tabular('Fixed b')] }], replies: [] }
      const all = JSON.stringify({ edits, replies: [] })
      // 前两张写完，第三张写到一半
      on({ step: 'writing', thought: '', text: all.slice(0, all.indexOf('t_c.tex') + 20) })
      await gate
      return { edits, replies: [] }
    }
  } as unknown as Codex
  const docs = new Docs(codex, join(root, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const doc = await docs.open(root, 'main.pdf')
  // 当作一篇排得慢的论文，才需要单独排
  Object.defineProperty(docs.get(doc.id), 'pace', { get: () => 60000, set: () => {}, enumerable: true })
  const now = () => docs.get(doc.id).versions[1]
  const early = new Promise<Version>((r) => docs.on('doc', (d: Doc) => d.versions[1]?.proofs?.some((p) => p.only) && r(structuredClone(d.versions[1]))))
  const end = new Promise<Version>((r) => docs.on('finished', (_d, v) => r(v)))
  await docs.submit(doc.id, doc.versions[0].id, '换掉标签')
  const v = await early
  assert.equal(v.status, 'writing')
  assert.deepEqual(v.changes.map((c) => c.file), ['t_a.tex', 't_b.tex'], '没写完的还不出现')
  const proof = v.proofs!.find((p) => p.only)!
  assert.deepEqual(proof.only, [v.changes[0].id], '写错的那张不算')
  assert.match(text(await docs.object(doc.id, proof.pdf), 'early'), /New a/)
  const rects = await docs.sourceRects(doc.id, v.id, 't_a.tex', 0, 40, [612, 792], proof.pdf)
  assert.ok(rects.length, '找得到位置')
  // 还没写完时不能改选
  await docs.choose(doc.id, v.id, v.changes[0].id, -1)
  assert.equal(now().changes[0].chosen, 0)
  go()
  const done = await end
  assert.equal(done.changes[0].id, v.changes[0].id, '先出来的那处还是同一处')
  assert.equal(asked.filter((t) => t.includes('LaTeX reports')).length, 1)
  assert.equal(done.status, 'ready')
  assert.equal(done.buildError, undefined)
  assert.equal(done.proofs, undefined)
  const last = text(await docs.object(doc.id, done.pdf!), 'last')
  for (const s of ['New a', 'Fixed b', 'New c', 'Paragraph 3 ']) assert.ok(last.includes(s), s)
  await docs.flush()
  // 先排的那些没有放进论文的文件夹
  const kept = new Set([done.pdf, done.synctex, ...Object.values(done.sources), ...docs.get(doc.id).versions.flatMap((x) => [x.pdf, x.synctex, ...Object.values(x.sources)])])
  assert.ok(readdirSync(join(root, '.galley/objects')).filter((f) => /^[0-9a-f]{64}$/.test(f)).length <= kept.size + 4)
  assert.ok(!readFileSync(join(root, '.galley', readdirSync(join(root, '.galley')).find((f) => f.endsWith('.json') && !f.startsWith('.'))!), 'utf8').includes('proofs'))
})

test('写到一半停下或退出：TeX 不再运行，论文文件不变，先排的不留在缓存里', { timeout: 120000 }, async () => {
  const root = join(top, 'halt')
  const main = `halt-${process.pid}.tex`
  const files = { [main]: `\\documentclass{article}\n\\begin{document}\n${filler}\n\n\\input{t}\n\\end{document}\n`, 't.tex': tabular('Old label') + '\n' }
  put(root, { ...files, [main.replace('.tex', '.pdf')]: '%PDF-1.5 placeholder' })
  const all = JSON.stringify({ edits: [{ annotations: [], file: 't.tex', original: tabular('Old label'), candidates: [tabular('New label')] }], replies: [] })
  const codex = {
    state: { models: [] },
    thread: async () => 't',
    ask: (_t: string, _i: unknown, _s: unknown, _e: unknown, signal: AbortSignal, on: (s: any) => void) =>
      new Promise((_ok, no) => {
        signal.addEventListener('abort', () => no(new Error('stopped')))
        on({ step: 'writing', thought: '', text: all.slice(0, -2) })
      })
  } as unknown as Codex
  const open = async () => {
    const docs = new Docs(codex, join(root, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
    return { docs, doc: await docs.open(root, main.replace('.tex', '.pdf')) }
  }
  const { docs, doc } = await open()
  Object.defineProperty(docs.get(doc.id), 'pace', { get: () => 60000, set: () => {}, enumerable: true })
  const seen = new Promise<void>((r) => docs.on('doc', (d: Doc) => d.versions[1]?.proofs?.length && r()))
  await docs.submit(doc.id, doc.versions[0].id, '换掉标签')
  await seen
  const dir = join(CACHE, 'proofs', doc.id)
  assert.ok(readdirSync(dir).length)
  docs.stop(doc.id, docs.get(doc.id).versions[1].id)
  await new Promise((r) => setTimeout(r, 3000))
  assert.ok(!execFileSync('ps', ['-Ao', 'args'], { encoding: 'utf8' }).includes(main))
  assert.equal(docs.get(doc.id).versions.length, 1)
  await docs.flush()
  for (const [f, t] of Object.entries(files)) assert.equal(readFileSync(join(root, f), 'utf8'), t)
  await open()
  assert.throws(() => readdirSync(dir), /ENOENT/)
})
