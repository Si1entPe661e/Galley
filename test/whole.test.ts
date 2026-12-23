import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Codex } from '../src/main/codex'
import { Docs, resolve } from '../src/main/docs'
import { type EditReply, PLAN_SCHEMA, shares, weigh } from '../src/main/prompt'
import type { Doc, Version } from '../src/shared/types'

const top = mkdtempSync(join(tmpdir(), 'zhupi-whole-'))
after(() => rmSync(top, { recursive: true, force: true }))

const table = (n: number, rows: number) =>
  `\\begin{tabular}{lrr}\n类别 & 处理组 & 对照组 \\\\\n${Array.from({ length: rows }, (_, i) => `第${i + 1}行 & ${n}${i}.25 & ${i}.5 \\\\`).join('\n')}\n观测值 & ${n} & ${n} \\\\\n\\end{tabular}\n`

/** 主文件在 Reports，表格在它外面的 tables 里，路径由命令拼成；另有一个论文没有用到的文件。 */
function project(name: string, count: number, rows: number) {
  const root = join(top, name, 'Reports')
  mkdirSync(root, { recursive: true })
  mkdirSync(join(top, name, 'tables'))
  for (let n = 1; n <= count; n++) writeFileSync(join(top, name, `tables/t${n}.tex`), table(n, rows))
  writeFileSync(join(root, 'notes.tex'), '论文没有用到。')
  writeFileSync(
    join(root, 'main.tex'),
    `% !TEX program = xelatex\n\\documentclass{ctexart}\n\\newcommand{\\showtable}[1]{\\begin{table}[!htbp]\\input{../tables/t#1.tex}\\end{table}\\clearpage}\n\\begin{document}\n正文写到了处理组。\n${Array.from({ length: count }, (_, i) => `\\showtable{${i + 1}}`).join('\n')}\n\\end{document}\n`
  )
  writeFileSync(join(root, 'main.pdf'), '%PDF-1.5 placeholder')
  return root
}

const WORDS: Record<string, string> = { 类别: 'Category', 处理组: 'Treatment', 对照组: 'Control', 观测值: 'Observations' }

/** 假的 Codex：记下收到的内容，逐格翻译表格。 */
function fake(answer: (files: [string, string][], text: string) => EditReply) {
  const seen: { plan: boolean; text: string }[] = []
  let now = 0
  const most = { hands: 0 }
  const codex = Object.assign(new EventEmitter(), {
    state: { models: [] },
    thread: async () => String(seen.length),
    ask: async (_t: string, { text }: { text: string }, schema: unknown) => {
      const plan = schema === PLAN_SCHEMA
      seen.push({ plan, text })
      const files = [...text.matchAll(/<file path="([^"]+)">\n([\s\S]*?)\n<\/file>/g)].map((m): [string, string] => [m[1], m[2]])
      if (plan) return { decisions: '处理组 → Treatment', files: files.map((f) => f[0]).filter((f) => f.startsWith('../tables')) }
      most.hands = Math.max(most.hands, ++now)
      await new Promise((r) => setTimeout(r, 20))
      now--
      return answer(files, text)
    }
  })
  return { codex: codex as unknown as Codex, seen, most }
}

const translate = (files: [string, string][]): EditReply => ({
  edits: files
    .filter(([p]) => p.includes('tables/'))
    .flatMap(([file, text]) => text.split('\n').filter((l) => Object.keys(WORDS).some((w) => l.includes(w))).map((l) => ({ annotations: [], file, original: l, candidates: [Object.entries(WORDS).reduce((s, [a, b]) => s.replace(a, b), l)] }))),
  replies: []
})

async function submit(root: string, codex: Codex, parent?: (d: Doc) => string) {
  const docs = new Docs(codex, join(root, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const doc = await docs.open(root, 'main.pdf')
  const finished = new Promise<Version>((res, rej) => {
    docs.on('finished', (_d, v) => res(v))
    docs.on('doc', (d: Doc) => d.versions.some((v) => v.status === 'failed') && rej(new Error(d.versions.at(-1)!.error)))
  })
  await docs.submit(doc.id, parent?.(doc) ?? doc.versions[0].id, '表格里的中文换成英文')
  const v = await finished
  await docs.flush()
  return { docs, doc: docs.get(doc.id), v }
}

test('表格在文件夹之外、路径由命令拼成：照样交给 Codex，改完能排版、能写回', { timeout: 90000 }, async () => {
  const root = project('small', 2, 3)
  const { codex, seen } = fake((files) => translate(files))
  const { docs, doc, v } = await submit(root, codex)
  assert.equal(seen.length, 1)
  assert.match(seen[0].text, /<file path="\.\.\/tables\/t2\.tex">/)
  assert.doesNotMatch(seen[0].text, /论文没有用到/)
  assert.ok(v.pdf && !v.buildError, v.buildError)
  // 一张表改了两行，仍是一处
  assert.deepEqual(v.changes.map((c) => c.file), ['../tables/t1.tex', '../tables/t2.tex'])
  assert.match(v.changes[0].candidates[0], /^\\begin\{tabular\}[\s\S]*Treatment[\s\S]*Observations[\s\S]*\\end\{tabular\}$/)
  assert.deepEqual(readFileSync(join(root, '../tables/t1.tex'), 'utf8'), table(1, 3), '原文件没有动')
  const rects = await docs.sourceRects(doc.id, v.id, '../tables/t1.tex', 0, 60, [595.276, 841.89])
  assert.ok(rects.length && rects.every((r) => r.page === 1), '找得到位置')
  // 没有改动时不会多出版本
  await docs.pull()
  assert.equal(docs.get(doc.id).versions.length, 2)
  await docs.writeBack(doc.id, v.id)
  assert.match(readFileSync(join(root, '../tables/t1.tex'), 'utf8'), /Treatment/)
  await docs.pull()
  assert.equal(docs.get(doc.id).versions.length, 2)
  await docs.flush()
})

test('论文很长：先定下统一的写法，再分成几份同时改；写错的只重写那几处', { timeout: 150000 }, async () => {
  const root = project('large', 40, 260)
  let slip = true
  const { codex, seen, most } = fake((files, text) => {
    if (text.startsWith('Some edits')) return { edits: [{ annotations: [], file: '../tables/t1.tex', original: '观测值 & 1 & 1 \\\\', candidates: ['Observations & 1 & 1 \\\\'] }], replies: [] }
    const r = translate(files)
    const e = r.edits.find((x) => x.file === '../tables/t1.tex' && x.original.startsWith('观测值'))
    if (e && slip) (slip = false), (e.original = '观测值 & 不对')
    return r
  })
  const { v } = await submit(root, codex)
  assert.ok(seen[0].plan)
  assert.doesNotMatch(seen[0].text, /\d\.25/, '通读时略去数字')
  const parts = seen.filter((x) => !x.plan && !x.text.startsWith('Some edits'))
  assert.ok(parts.length > 2 && parts.every((x) => x.text.includes('处理组 → Treatment') && !x.text.includes('<file path="main.tex">')))
  assert.ok(most.hands > 1 && most.hands <= 6)
  assert.equal(seen.filter((x) => x.text.startsWith('Some edits')).length, 1)
  assert.equal(v.changes.length, 40)
  assert.ok(v.pdf && !v.buildError, v.buildError)
  for (const c of v.changes) assert.match(c.candidates[0], /Observations/)
})

test('以前编译到一半停掉、只存下半份 PDF 的版本：打开时认出来，重新编译', { timeout: 90000 }, async () => {
  const root = project('half', 1, 3)
  const { codex } = fake((files) => translate(files))
  const { doc, v } = await submit(root, codex)
  const good = v.pdf!
  const { createHash } = await import('node:crypto')
  const half = readFileSync(join(root, '.galley/objects', good)).subarray(0, 4000)
  const sha = createHash('sha256').update(half).digest('hex')
  writeFileSync(join(root, '.galley/objects', sha), half)
  const file = join(root, '.galley', readdirSync(join(root, '.galley')).find((f) => f.endsWith('.json') && !f.startsWith('.'))!)
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll(good, sha))

  const docs = new Docs(codex, join(root, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const again = await docs.open(root, 'main.pdf')
  assert.equal(again.id, doc.id)
  const now = () => docs.get(doc.id).versions[1]
  assert.notEqual(now().pdf, sha)
  for (let i = 0; i < 300 && !now().pdf; i++) await new Promise((r) => setTimeout(r, 200))
  assert.ok(readFileSync(join(root, '.galley/objects', now().pdf!)).subarray(-1024).includes('%%EOF'))
  await docs.flush()
})

test('同一张表格里各写几个方案：逐个合成；不同批注的仍分开', () => {
  const text = '前文 & 甲\n\\begin{tblr}{colspec={ll}}\n甲 & 1 \\\\\n乙 & 2 \\\\\n丙 & 3 \\\\\n\\end{tblr}\n甲乙丙'
  const edit = (annotations: number[], original: string, ...candidates: string[]) => ({ annotations, file: 'a.tex', original, candidates })
  const note = (id: string) => ({ id }) as any
  const r = resolve({ edits: [edit([1], '甲 & 1', 'A & 1', 'a & 1'), edit([1], '乙 & 2', 'B & 2', 'b & 2'), edit([2], '丙 & 3', 'C & 3')], replies: [] }, { 'a.tex': text }, [note('x'), note('y')], [null, null])
  assert.equal(r.changes.length, 2)
  assert.deepEqual(r.changes[0].candidates.map((c) => c.replace(/\s+/g, ' ')), ['\\begin{tblr}{colspec={ll}} A & 1 \\\\ B & 2 \\\\ 丙 & 3 \\\\ \\end{tblr}', '\\begin{tblr}{colspec={ll}} a & 1 \\\\ b & 2 \\\\ 丙 & 3 \\\\ \\end{tblr}'])
})

test('分份：不拆文件，不漏文件，每份不太大', () => {
  const all = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${i}.tex`, '表格'.repeat(i === 7 ? 20000 : 1500)]))
  const list = shares(all)
  assert.deepEqual(list.flatMap((x) => Object.keys(x)), Object.keys(all))
  assert.ok(list.every((x) => Object.keys(x).length === 1 || weigh(Object.values(x).join('')) <= 8000))
})
