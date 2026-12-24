import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defines, partsOf, relaid } from '../src/shared/looks'
import { tablesIn } from '../src/shared/tables'
import type { Change } from '../src/shared/types'

const change = (original: string, candidate: string, more: Partial<Change> = {}) => ({ id: 'c', annotations: [], file: 'main.tex', original, candidates: [candidate], chosen: 0, ...more }) as unknown as Change
const table = (n: number) => `\\begin{tabular}{lrr}\n\\toprule\nName & Count ${n} & Share \\\\\n\\midrule\nLoans & 368 & 368 \\\\\n\\bottomrule\n\\end{tabular}`

test('源码里的整张表格：只取最外层，去掉列格式，重复的单元格都留着', () => {
  const tex = `Before the table.\n${table(1)}\nAfter it.\n\\begin{tabular}{l}\n\\begin{tabular}{c}inner\\end{tabular} outer\\\\\n\\end{tabular}`
  const all = tablesIn(tex)
  assert.equal(all.length, 2)
  assert.ok(tex.slice(all[0].start, all[0].end).startsWith('\\begin{tabular}{lrr}'))
  assert.deepEqual(all[0].words.filter((w) => w === '368').length, 2)
  assert.equal(all[0].once.filter((w) => w === '368').length, 1)
  assert.ok(!all[0].words.includes('lrr') && !all[0].words.includes('Before'))
  assert.equal(tablesIn('No table here.').length, 0)
})

test('改了整篇的版式就看重新排好的，改正文不算', () => {
  const page = [
    change('\\documentclass[11pt]{article}', '\\documentclass[11pt,twocolumn]{article}'),
    change('\\begin{document}', '\\pagestyle{fancy}\n\\fancyhead[L]{Title}\n\\begin{document}'),
    change('\\date{}', '\\date{}\n\\usepackage{fancyhdr}\n\\pagestyle{fancy}'),
    change('\\geometry{margin=2.6cm}', '')
  ]
  for (const c of page) {
    assert.ok(defines(c), c.original)
    assert.ok(relaid([c, change('Plain words here.', 'Other words here.')]), c.original)
  }
  assert.deepEqual(page.map(partsOf), [['columns'], ['heads'], ['heads'], ['margins']])
  // 自定义命令里用到的行距，不是全文的行距
  assert.deepEqual(partsOf(change('\\newcommand{\\mytable}[1]{%\n  {\\linespread{1}\\selectfont #1}}', '\\newcommand{\\mytable}[1]{%\n  {#1}}')), [])
  // 只把一段排成多栏：有位置可框，同样看重新排好的
  const part = change('\\section{Data}\nWords.', '\\begin{multicols}{2}\n\\section{Data}\nWords.\n\\end{multicols}')
  assert.ok(!defines(part) && relaid([part]))
  for (const c of [change('Plain words here.', 'Other words here.'), change(table(1), table(2)), change('Rows are \\emph{fixed}.', '\\setlength{\\parskip}{3pt}\nRows are fixed.')]) assert.ok(!relaid([c]), c.original)
  // 没有选用的不算
  assert.ok(!relaid([{ ...page[0], chosen: -1 }]))
})

test('大半是整张表格时看重新排好的', () => {
  const tables = [1, 2, 3].map((n) => change(table(n), table(n + 10)))
  const words = (n: number) => Array.from({ length: n }, (_, i) => change(`Old sentence ${i}.`, `New sentence ${i}.`))
  assert.ok(relaid([...tables, ...words(3)]))
  assert.ok(!relaid([...tables, ...words(4)]))
  assert.ok(!relaid(tables.slice(1)))
})
