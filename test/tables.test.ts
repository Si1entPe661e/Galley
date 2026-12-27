import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defines, partsOf, relaid } from '../src/shared/looks'
import { Captions } from '../src/main/captions'
import { cellsIn, editedCells, numberOf, tablesIn, tabular } from '../src/shared/tables'
import { words } from '../src/shared/text'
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
  // 正文里加一句段距，也是整篇的版式；表格里设的长度只管那张表
  const skip = change('\\printnotice{}  %', '\\printnotice{}  %\n\\setlength{\\parskip}{3pt plus 1pt minus 1pt}')
  assert.ok(defines(skip) && relaid([skip]))
  assert.deepEqual(partsOf(skip), ['paragraphs'])
  assert.ok(!defines(change(table(1), table(1).replace('\\begin{tabular}', '\\setlength{\\tabcolsep}{4pt}\n\\begin{tabular}'))))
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

/** 各处修改落在哪张表里；find 是要找的那段源码。 */
const titled = (sources: Record<string, string>) => {
  const captions = new Captions('main.tex', sources)
  return (file: string, find: string) => {
    const start = sources[file].indexOf(find)
    assert.ok(start >= 0, find)
    return captions.of({ file, start, end: start + find.length })
  }
}

test('修改属于哪张表：写在一起的、另存一个文件的、由自定义命令排的', () => {
  const at = titled({
    'main.tex': [
      '\\newcommand{\\papertable}[5][\\small]{%\n  \\begin{table}\\caption{#3}\\label{#2}{#1 \\input{tables/12_#4_2026.tex}}\\par #5\\end{table}}',
      '\\NewDocumentCommand{\\pic}{s O{1} m m}{\\begin{figure}\\includegraphics{#3}\\caption{Figure: #4}\\end{figure}}',
      '\\begin{document}\nPlain words in the body.',
      '\\papertable[\\footnotesize]{tab:loans}{Weekly loans by branch\\footnote{See text.}}{loans}{Evening means after six.}',
      '\\begin{table}[t]\\centering\n\\caption[Short]{Branches \\emph{and} hours\\label{tab:b}}\n\\input{tables/branches}\nNotes below it.\\end{table}',
      '\\pic*{plot.pdf}{Visits over time}\n\nPlain.\n\n\\pic[2]{map.pdf}{Branches on a map}',
      '\\begin{table}\\input{tables/bare}\\end{table}',
      '\\input{sections/more}\n\\end{document}'
    ].join('\n\n'),
    'tables/12_loans_2026.tex': `% exported\n${table(1)}`,
    'tables/branches.tex': table(2),
    'tables/bare.tex': table(3),
    'sections/more.tex': `Words in a section.\n\n\\begin{longtable}{ll}\n\\caption{A long one}\\\\\nName & Count \\\\\n\\end{longtable}\n\\captionof{table}{Outside}`
  })
  assert.equal(at('tables/12_loans_2026.tex', 'Loans & 368 & 368'), 'Weekly loans by branch')
  assert.equal(at('main.tex', 'Evening means after six.'), 'Weekly loans by branch')
  assert.equal(at('tables/branches.tex', table(2)), 'Branches \\emph{and} hours')
  assert.equal(at('main.tex', 'Notes below it.'), 'Branches \\emph{and} hours')
  assert.equal(at('main.tex', '\\pic*{plot.pdf}{Visits over time}'), 'Figure: Visits over time')
  assert.equal(at('main.tex', 'map.pdf'), 'Figure: Branches on a map')
  assert.equal(at('sections/more.tex', 'Name & Count'), 'A long one')
  // 没有标题的、正文里的，都不硬套一个名字
  for (const [file, s] of [['tables/bare.tex', 'Loans'], ['main.tex', 'Plain words'], ['sections/more.tex', 'Words in a section.']]) assert.equal(at(file, s), null, s)
})

test('几篇论文各有一个同名的排表命令，也各用各的标题', () => {
  const report = (n: number) => `\\newcommand{\\dctable}[2]{\\begin{table}\\caption{Report ${n}: #2}\\input{\\dcroot/tables/${n}_#1_2026.tex}\\end{table}}\n\\dctable{funds}{Funds}`
  const at = titled({ 'main.tex': '\\begin{document}Hi\\end{document}', '35_a.tex': report(35), '36_b.tex': report(36), 'tables/35_funds_2026.tex': table(1), 'tables/36_funds_2026.tex': table(2) })
  assert.equal(at('tables/35_funds_2026.tex', table(1)), 'Report 35: Funds')
  assert.equal(at('tables/36_funds_2026.tex', table(2)), 'Report 36: Funds')
})

test('表格只列改了的几格，不带排版命令；印出来一样的不算', () => {
  const tblr = (head: string, more = '') => `\\begin{tblr}[         %% outer open\n]                     %% outer close\n{                     %% inner open\ncolspec={Q[]Q[]},${more}\nhline{2}={1-2}{solid, black, 0.05em},\n}                     %% inner close\n${head} \\\\\n2008 & 14 \\\\\n\\end{tblr}`
  assert.deepEqual(cellsIn(tblr('Cohort & {Mean \\\\ spread}')), ['Cohort', 'Mean spread', '2008', '14'])
  assert.deepEqual(cellsIn('\\toprule\n & \\multicolumn{2}{c}{\\textbf{Bonds}} \\\\ \\cmidrule(lr){2-3}\n\\multirow{2}{*}{All} & $p<0.05$ & 5\\% \\\\[2pt]'), ['Bonds', 'All', '$p<0.05$', '5\\%'])
  assert.deepEqual(editedCells(tblr('批次 & 县数'), tblr('Cohort & Counties', '\nwidth=\\linewidth,')), [['批次', 'Cohort'], ['县数', 'Counties']])
  assert.deepEqual(editedCells('A & -1.2 \\\\', 'A & $-1.2$ \\\\'), [])
  // 个数变了就只写新的；整格去掉的只写旧的
  assert.deepEqual(editedCells('A & 1 \\\\', 'B & C & 1 \\\\'), [['', 'B'], ['', 'C']])
  assert.deepEqual(editedCells('A & 1 & 2 \\\\', '1 & 2 \\\\'), [['A', '']])
  assert.ok(tabular(table(1)) && tabular('Loans & 368 \\\\'))
  assert.ok(!tabular(`${'Words before the table. '.repeat(20)}\n${table(1)}`) && !tabular('\\begin{align}a &= b\\end{align}') && !tabular('Q\\&A'))
})

test('编号照页面上印的，认不准就不写', () => {
  const on = (page: string) => (title: string) => {
    const all = words(page)
    return numberOf(title, all.map((w) => w.t), (i) => page.slice(Math.max(0, all[i].s - 32), all[i].s))
  }
  const at = on('见表 3 各批次的样本。\n表 8 各批次处理县\n的样本\nTable A.2: Effects of size on hours\nFig. 4. Visits over time\nTABLE IV\nROBUSTNESS\nTable 5. Results\nTable 6. Results\nsince 2010. Summary')
  assert.equal(at('各批次处理县的样本'), '表 8')
  assert.equal(at('Effects of size on $h$ hours'), 'Table A.2')
  assert.equal(at('\\textbf{Visits} over time'), 'Fig. 4')
  assert.equal(at('Robustness'), 'TABLE IV')
  for (const s of ['Results', 'Summary', 'Not on the page', '']) assert.equal(at(s), '', s)
})
