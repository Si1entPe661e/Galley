import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Captions } from '../src/main/captions'
import { briefOf, excerpt } from '../src/renderer/brief'
import { optionText } from '../src/renderer/components/TexText'
import { ordinary, use, written } from '../src/renderer/formula'
import { SourceContext, focus, separate } from '../src/shared/context'
import { setLanguage } from '../src/shared/i18n'
import { authorBlock, called, defines, partsOf, pictured, relaid } from '../src/shared/looks'
import { macrosOf } from '../src/shared/macros'
import { cellsIn, tableSpans, tablesIn } from '../src/shared/tables'
import type { Change } from '../src/shared/types'

const tex = String.raw
let serial = 0
const edit = (original: string, next: string) => ({ id: String(++serial), file: 'main.tex', original, candidates: [next], offset: 0, chosen: 0, annotationIds: [], seen: false, rolling: 0 }) as Change

test('只改排版的整行和插入的行没有可以框的文字', () => {
  for (const s of [tex`\vfill\null % break
\pagebreak[4]`, tex`\date{May}`, tex`\shortauthors{A. Smith}`, tex`\bibliographystyle{plain}`, tex`{\small\bibliography{refs}}`, tex`\settopmatter{one=true}`, tex`\tableofcontents`]) {
    for (const c of [edit(s, ''), edit(tex`\maketitle`, '\\maketitle\n' + s)]) assert.ok(defines(c) && !pictured(c) && relaid([c]), s)
  }
  assert.ok(defines(edit(tex`\author{Ann}`, tex`\author[id]{Ann}`)))
  assert.ok(!defines(edit(tex`\section{Data}\label{data}`, tex`\section{Sample}\label{sample}`)))
  assert.ok(!defines(edit(tex`\author{Ann}`, tex`\author{Mary}`)))
  // 写着年月日的日期印在标题下面，在原处换；\today 印的是哪天，旧稿上找不到
  assert.ok(!defines(edit(tex`\date{March 3, 2021}`, tex`\date{9 May 2022}`)) && !defines(edit(tex`\date{March 3, 2021}`, tex`\date{\today}`)))
  assert.ok(defines(edit(tex`\date{\today}`, tex`\date{9 May 2022}`)))
})

test('给列表添一项看重新排的，原有一项里的几个字照常改', () => {
  assert.ok(pictured(edit('Last.', tex`Last. \item New.`)))
  assert.ok(!pictured(edit(tex`\item Last.`, tex`\item First.`)))
})

test('署名和单位整块换，不让别处的删改失去标记', () => {
  const old = tex`\author{Ann Bell}\affiliation{Hill College}`
  const extra = tex`\author[1]{Leo Park}\affiliation{Bay College}`
  for (const c of [edit(old, old + extra), edit(old + extra, extra + old), edit(extra, ''), edit(tex`\author{Ann Bell}`, tex`\author{Ann Bell \and Leo Park\thanks{Hill College}}`)]) {
    assert.ok(!defines(c) && authorBlock(c))
    assert.ok(!relaid([c]) && !relaid([c, edit('Lost sentence.', '')]))
    assert.ok(!authorBlock({ ...c, chosen: -1 }))
  }
  assert.ok(!authorBlock(edit(tex`\author{Ann Bell}`, tex`\author{Anna Bell}`)))
})

test('句中的 CJK 环境不印编码和字体', () => {
  const s = tex`The \begin{CJK*}{UTF8}{gbsn}中文\end{CJK*} text.`
  assert.ok(!pictured(edit('The text.', s)))
  assert.equal(excerpt(s), 'The 中文 text.')
  assert.equal(written(s), 'The 中文 text.')
})

test('类文件里用来收集单位的空命令不吃掉正文', () => {
  use(macrosOf({ 'style.cls': tex`\newcommand{\affiliation}[1]{}\newcommand{\author}[1]{}` }))
  try {
    assert.equal(briefOf(edit(tex`\affiliation{West Hall}`, tex`\affiliation{East Hall}`)).now, 'East Hall')
  } finally {
    use({})
  }
})

const short = tex`\ctable[caption={An {old, small} sample},label=t]{lr}{\tnote[]{Some notes}}{\FL One & Two \ML West & 5 \LL}`
test('ctable 的第三个参数才是表体，选项里的题注也有标题', () => {
  const [t] = tablesIn(short)
  assert.ok(t)
  assert.equal(t.end, short.length)
  assert.deepEqual(tableSpans('x' + short + 'y'), [[1, short.length + 1]])
  assert.equal(short.slice(...t.body), tex`\FL One & Two \ML West & 5 \LL`)
  assert.deepEqual(t.words, ['one', 'two', 'west', '5'])
  assert.deepEqual(cellsIn(short), ['One', 'Two', 'West', '5'])
  assert.equal(new Captions('a.tex', { 'a.tex': short }).of({ file: 'a.tex', start: 0, end: short.length })?.tex, 'An {old, small} sample')
  assert.equal(tablesIn(short.slice(0, -1)).length, 0)
  assert.equal(briefOf(edit(short, short.replace('old', 'updated'))).now, 'An updated, small sample')
})

test('长表的题注单独找，不与表格里的字相混', () => {
  const s = tex`\begin{longtable}{lr}\caption[Short]{A {very} long title}\\
One & Two \\ West & 5 \\ \end{longtable}`
  assert.deepEqual(tablesIn(s)[0].words, ['one', 'two', 'west', '5'])
  assert.equal(briefOf(edit(s, s.replace('long title', 'new title'))).now, 'A very new title')
})

const here = (source: string, others: Record<string, string> = {}) => {
  const sources: Record<string, string> = { 'main.tex': source, ...others }
  const ctx = new SourceContext('main.tex', sources)
  return (old: string, next: string, file = 'main.tex') => {
    const offset = sources[file].indexOf(old)
    assert.ok(offset >= 0)
    const c = { ...edit(old, next), offset, file }
    const saved = JSON.stringify(c)
    ctx.attach(c)
    assert.equal(JSON.stringify(c), saved)
    return c
  }
}

test('类和宏包选项、导言和读入的导言，注释和逐字环境都不能冒充正文边界', () => {
  const at = here(tex`% \begin{document}
\documentclass[paper={a,b},draft]{sample}
\usepackage[
margin=1in]{geometry}
\input{setup}
\begin{document}
\begin{verbatim}\begin{figure}\end{verbatim}
In this paragraph, draft means a copy.
\end{document}`, { 'setup.tex': tex`\custom{setting}` })
  for (const c of [at('draft', 'final'), at('setting', 'other', 'setup.tex'), at(tex`\begin{document}
\begin{verbatim}`, tex`\onecolumngrid
\begin{document}
\begin{verbatim}`), at('margin=1in', 'margin=2in')]) assert.ok(defines(c) && relaid([c]) && !pictured(c), c.original)
  assert.deepEqual(partsOf(at('margin=1in', 'margin=2in')), ['margins'])
  assert.ok(!pictured(at('draft means', 'draft signifies')))
  assert.ok(defines(here(tex`\usepackage[mode={a,b}]{style}`)('a,b', 'c')))
})

const table = tex`\begin{wraptable}[8]{r}{.4\linewidth}
\centering\small
\setlength{\tabcolsep}{1pt}
\definecolor{shade}{rgb}{1,0,1}
\resizebox{0.9\linewidth}{!}{\begin{tabular}{@{}lcr}
Row & Item & Count \\ North & Rain & 4 \\
\end{tabular}}
\caption{An ordinary caption}\label{t:a}
\end{wraptable}`
test('表里的设置换整张表，普通行和题注仍只改那里', () => {
  const at = here('Intro.\n' + table + '\nEnd.')
  for (const s of [tex`\begin{wraptable}[8]{r}{.4\linewidth}`, 'r}{.4', tex`\centering\small`, tex`\setlength{\tabcolsep}{1pt}`, '1pt', tex`\definecolor{shade}{rgb}{1,0,1}`, tex`\resizebox{0.9\linewidth}`, '{@{}lcr}', tex`\label{t:a}`]) {
    const c = at(s, 'changed')
    assert.ok(pictured(c) && !called(c) && !defines(c) && !relaid([c]), s)
    assert.equal(focus(c).text, table)
    assert.equal(focus(c, 0).text, table.replace(s, 'changed'))
    assert.equal(focus(c).start, 7)
  }
  for (const s of ['ordinary caption', tex`North & Rain & 4 \\`, 'Rain']) assert.equal(focus(at(s, 'new')).text, s)
})

test('图里的文件名、宽度和绘图语句取整张图，换方案时计入旁边的修改', () => {
  const fig = tex`\begin{figure}\includegraphics[width=1in]{a.pdf}\caption{Blue}\end{figure}`
  const at = here('Old.' + fig)
  const c = at('a.pdf', 'b.pdf')
  assert.ok(pictured(c) && pictured(at('width=1in', 'width=2in')))
  const next = focus(c, 0, [at('Old.', 'Longer.'), c, at('Blue', 'Red')])
  assert.equal(next.start, 7)
  assert.equal(next.text, fig.replace('a.pdf', 'b.pdf').replace('Blue', 'Red'))
  const drawing = tex`\begin{tikzpicture}\node at (1,2) {A};\end{tikzpicture}`
  const draw = here(drawing)('1,2', '3,4')
  assert.ok(pictured(draw) && !called(draw))
  assert.equal(focus(draw).text, drawing)
  assert.doesNotMatch(briefOf(draw).now, /3,4/)
})

test('切换界面语言时，同一处绘图修改的摘要也换语言', () => {
  const c = here(tex`\begin{tikzpicture}\node at (1,2) {A};\end{tikzpicture}`)('1,2', '3,4')
  try {
    for (const [language, name] of [['en', 'Figure'], ['zh', '图'], ['zh-Hant', '圖'], ['en', 'Figure']] as const) {
      setLanguage(language)
      assert.equal(briefOf(c).now, name)
    }
  } finally {
    setLanguage('en')
  }
})

test('读入图表时在读入的文件找位置，嵌套读入和循环有界', () => {
  const s = tex`\input{section}`
  const c = here(s, { 'section.tex': tex`\include{data/a}`, 'data/a.tex': table })(s, '')
  assert.equal(focus(c).file, 'data/a.tex')
  assert.equal(focus(c).start, 0)
  assert.equal(focus(c).text, table)
  assert.equal(focus(c, 0).text, '')
  const t = tex`\begin{table}\input{body}\end{table}`
  const sources = { 'body.tex': tex`\begin{tabular}{ll}A & B \\ C & D\end{tabular}` }
  assert.equal(tablesIn(focus(here(t, sources)(t, '')).text).length, 1)
  assert.ok(focus(here(s, { 'section.tex': s })(s, '')).text.length <= 100)
})

test('自定义的表格命令按定义认出正文和题注', () => {
  const call = tex`\report{West}{Falls}`
  const t = tex`\newcommand{\report}[2]{\begin{table}\caption{#1}\input{data/#2}\end{table}}
\begin{document}${call}`
  const c = here(t, { 'data/Falls.tex': tex`\begin{tabular}{ll}A & B \\ C & D\end{tabular}` })(call, tex`\report{East}{Falls}`)
  assert.ok(pictured(c) && !called(c))
  assert.equal(tablesIn(focus(c).text).length, 1)
  assert.match(focus(c, 0).text, /caption\{East\}/)
})

test('独立公式的中间几行、分段和自定义的起止命令都按一条公式找', () => {
  const defs = tex`\def\go{\begin{equation}}\def\stop{\end{equation}}`
  const body = tex`\choice{b} + c`
  for (const s of [tex`\[${body}\]`, tex`$$${body}$$`, tex`\begin{align}a &= \begin{cases}${body} & x\\0 & y\end{cases}\end{align}`, tex`\go ${body}\stop`]) {
    const at = here(defs + tex`\begin{document}Here ${s} ends.`)
    for (const c of [at(body, 'd'), at(s, tex`\[z\]`)]) {
      assert.ok(pictured(c) && !called(c), s)
      assert.equal(focus(c).text, s.replace('\\go', '\\begin{equation}').replace('\\stop', '\\end{equation}'))
    }
  }
  assert.ok(!pictured(here(tex`Before $${body}$.`)(body, 'd')))
})

test('已经是完整表体的修改不带上外层题注', () => {
  const body = table.slice(table.indexOf('\\begin{tabular}'), table.indexOf('\\end{tabular}') + '\\end{tabular}'.length)
  assert.equal(focus(here(table)(body, body.replace('Rain', 'Snow'))).text, body)
})

test('保留原文时，新稿里的位置仍要算上前面的修改', () => {
  const at = here('Old.' + table)
  const first = at('Old.', 'Longer.')
  for (const c of [at('Rain', 'Snow'), at(tex`\label{t:a}`, '')]) {
    const kept = { ...c, chosen: -1 }
    assert.equal(focus(kept, -1, [first, kept]).start, focus(c).start + 3)
  }
})

test('只改读入的路径和分页参数仍认得整条命令', () => {
  const s = tex`\begin{document}\pagebreak[4]\input{west}`
  const at = here(s, { 'west.tex': table, 'east.tex': table.replace('Rain', 'Snow') })
  assert.ok(defines(at('4', '3')))
  const c = at('west', 'east')
  assert.equal(focus(c).file, 'west.tex')
  assert.match(focus(c, 0).text, /Snow/)
  assert.equal(new Captions('main.tex', { 'main.tex': s, 'west.tex': table })
    .of({ file: 'main.tex', start: s.indexOf('\\input'), end: s.length })?.tex, 'An ordinary caption')
})

test('独立公式里的一幅完整图片仍单独找', () => {
  const pic = tex`\includegraphics[width=.2\linewidth]{one.pdf}`
  const c = here(tex`\begin{equation}${pic}\label{eq:one}\end{equation}`)(pic, pic.replace('.2', '.3'))
  assert.equal(focus(c).text, pic)
  assert.equal(briefOf(c).was, 'one.pdf')
})

test('从末句接上一项，连原项目编号一起找，不带上前一项', () => {
  const item = tex`\item {First sentence. Last sentence.}`
  const at = here(tex`\begin{enumerate}\item First item.
${item}
\end{enumerate}`)
  const c = at('Last sentence.}', 'Last sentence.}\n\\item Another.')
  assert.equal(focus(c).text, item)
  assert.equal(focus(c, 0).text, item + '\n\\item Another.')
  assert.equal(focus(at('Last sentence.', 'Changed sentence.')).text, 'Last sentence.')
})

test('行内 CJK 是普通正文，编码和字体不决定是否整段截图', () => {
  assert.ok(ordinary(tex`An \begin{CJK}{UTF8}{gbsn}例子\end{CJK} in text.`))
})

test('在主文件夹外的表格只在已存的源文件中读', () => {
  const s = tex`\input{../tables/data}`
  const c = here(s, { '../tables/data.tex': table, 'tables/data.tex': 'Different file' })(s, '')
  assert.equal(focus(c).file, '../tables/data.tex')
  assert.equal(focus(c).text, table)
})

test('图后新增的是读入的表或命令写成的表，也要分别找', () => {
  const fig = tex`\begin{figure}\includegraphics{plot}\end{figure}`
  const at = here(fig, { 'tab.tex': short })
  for (const next of [short, tex`\input{tab}`]) {
    const c = at(fig, fig + '\n' + next)
    assert.deepEqual(separate(focus(c, 0)).map((p) => p.text), [fig, short])
  }
})

test('替换整个浮动体里的局部题注样式，不会把整篇改成重新排版', () => {
  const a = table.replace('\\caption{', '\\captionsetup{font=small}\n\\caption{')
  const c = here(a)(a, a.replace('font=small', 'font=large'))
  assert.ok(pictured(c) && !defines(c) && !relaid([c]))
})

test('改嵌套的整段列表，不把外层条目带进来', () => {
  const list = tex`\begin{itemize}\item East\item West\end{itemize}`
  const at = here(tex`\begin{enumerate}\item Regions: ${list}\end{enumerate}`)
  const c = at(list, list.replace('\\item West', ''))
  assert.equal(focus(c).text, list)
})

test('导言区里印在标题页上的字照常改，定义和设置仍是整篇的版式', () => {
  const at = here(tex`\documentclass{sample}
\title[Short one]{Rivers of the north}
\author{Ann Lee}\affiliation{Department of Physics, West Hall}
\abstract{We follow four rivers. We find nothing new.}
\address{12 High Street}\email{ann@hall.org}
\newtheorem{claim}{Main claim here}
\newcommand{\motto}{Slow and steady}
\pdfinfo{/Title (Rivers of the north)}
\hypersetup{pdftitle={Rivers in short}}
\date{March 3, 2021}
\begin{document}\maketitle Text.\end{document}`)
  for (const s of ['of the north', tex`\title[Short one]{Rivers of the north}`, 'Ann', 'Physics', 'nothing new', 'High Street', 'ann@hall.org', '2021', tex`\date{March 3, 2021}`]) assert.ok(!defines(at(s, 'changed')) && !relaid([at(s, 'changed')]), s)
  for (const s of ['Main claim', 'Slow and steady', '/Title (Rivers', 'Rivers in short', 'sample']) assert.ok(defines(at(s, 'changed')), s)
})

test('换页、分栏、撑开的命令后面，括号里的是正文', () => {
  for (const [s, old] of [
    [tex`\hfill {\it Rome, 2020}`, 'Rome'], [tex`\hfill [five points]`, 'five'], [tex`\newpage {\bf Proofs}`, 'Proofs'], [tex`\maketitle
{\small We thank the crowd.}`, 'the crowd'], [tex`\onehalfspacing{We follow four rivers.}`, 'four'],
    [tex`\twocolumn[\icmltitle{Rivers of the north}\vskip 1in]`, 'Rivers']
  ]) {
    const c = here(tex`\begin{document}${s} End.`)(old, 'changed')
    assert.ok(!defines(c) && !relaid([c]), s)
    assert.equal(focus(c).text, old)
  }
  for (const [s, old] of [[tex`\setlength{\parskip}{4pt}`, '4pt'], [tex`\pagebreak[4]`, '4'], [tex`\markboth{A}{B}`, 'B']]) assert.ok(defines(here(tex`\begin{document}Here ${s} it ends.`)(old, '9')), s)
})

test('只动标签和注释：没有可框的地方，也不必重新排', () => {
  const at = here(tex`% first draft
\begin{document}
\section{Data}
\label{sec:data}
Text. % aside
\begin{verbatim}
50% done
\end{verbatim}
\end{document}`)
  for (const c of [at('sec:data', 'sec:sample'), at(tex`\label{sec:data}`, ''), at('% aside', '% note'), at('aside', 'note'), at('first', 'last'), edit(tex`\label{a}`, ''), edit('% one', '% two')]) assert.ok(defines(c) && !pictured(c) && !relaid([c]), c.original)
  for (const c of [at(tex`\section{Data}`, tex`\section{Data}
\label{sec:more}`), edit(tex`\maketitle`, tex`\maketitle
\label{top}`)]) assert.ok(!relaid([c]), c.original)
  assert.ok(!defines(edit(tex`\section{Data}`, tex`\section{Data}
\label{more}`)))
  // 逐字印的百分号后面照样是正文；注释换了行，后面的就印出来了
  for (const c of [at('done', 'left'), at('aside', 'aside\nMore')]) assert.ok(!defines(c), c.original)
  // 同时还改了版式的，仍要重新排
  assert.ok(relaid([edit(tex`\label{a}`, tex`\label{b}
\newpage`)]))
})

test('借标签插入正文、表或分页要看新版，换回只改标签的方案不重排', () => {
  const label = tex`\label{sec:rain}`
  const at = here('Heading.\n' + label + '\nText.')
  const c = { ...at(label, ''), candidates: [label + '\nMore rain.', label + '\n' + short, label + '\\newpage', '\\label{wet}', label + '% note', ''] }
  assert.deepEqual(c.candidates.map((_, chosen) => relaid([{ ...c, chosen }])), [true, true, true, false, false, false])
  assert.ok(defines(c) && !relaid([{ ...c, chosen: -1 }]))
  assert.deepEqual(briefOf(c), { was: '', now: 'More rain.' })
  assert.match(briefOf({ ...c, chosen: 1 }).now, /West.*5/)
  const tail = at('rain}', 'snow} More snow.')
  assert.ok(relaid([tail]))
  assert.equal(briefOf(tail).now, 'More snow.')
  const inCommand = here(tex`\begin{document}\newcommand{\report}{Rain. ${label}}`)
  assert.ok(!relaid([inCommand('sec:rain', 'sec:snow')]))
  assert.equal(briefOf(inCommand(label, label + 'Dry.')).now, 'Dry.')
})

test('借标签插入文字或表格，原文保留标签，方案只写印出的字', () => {
  const label = tex`\label{sec:road}`
  const at = here('Roads.\n' + label + '\nWe count cars.')
  const table = tex`\begin{table}\caption{Counts}\begin{tabular}{lr}Day & Cars \\ Tue & 12\end{tabular}\end{table}`
  const c = { ...at(label, ''), candidates: [label + '\nNo buses.', label + '\n' + table] }
  const { options, read, raw, fallback } = optionText(c)
  assert.equal(raw, false)
  assert.equal(fallback, label)
  assert.deepEqual(options.map(read), ['', 'No buses.', '{Counts}\n\nDay · Cars\n\nTue · 12'])
  const tail = optionText(at('road}', 'road} No buses.'))
  assert.equal(tail.read(tail.options[1]), 'No buses.')
  assert.ok(optionText(at(label, tex`\label{sec:bus}`)).raw)
})

test('正文中的短标题只管页眉，印出来的标题照常改', () => {
  const title = tex`\title[Sea]{The open sea}`
  const at = here(tex`\begin{document}${title}\maketitle`)
  for (const old of ['Sea', '[Sea]', title]) {
    const c = at(old, old.replace('Sea', 'Lake'))
    assert.ok(defines(c) && relaid([c]) && !pictured(c), old)
    assert.deepEqual(partsOf(c), ['heads'])
  }
  assert.ok(!defines(at('open sea', 'blue sea')))
  assert.ok(!defines(at(title, title.replace('open', 'blue'))))
})

test('页眉命令定义里的姓名不在正文里找', () => {
  const at = here(tex`\begin{document}\renewcommand{\shortauthors}{Lee and Yu} {Lee writes.}`)
  const c = at('Lee and Yu', 'Yu et al.')
  assert.ok(defines(c) && relaid([c]) && !pictured(c))
  assert.deepEqual(partsOf(c), ['heads'])
  assert.ok(!defines(at('Lee writes', 'Yu writes')))
})

test('正文里用命令插入的题注和单位仍找印出的字', () => {
  const at = here(tex`\begin{document}
\renewcommand{\banner}{\includegraphics[width=3cm]{map}\captionof{figure}{Northern sites}}
\newcommand{\lab}{\affiliation{1}{North Hall}}
\banner\lab`)
  for (const text of ['Northern sites', 'North Hall']) {
    const c = at(text, 'East')
    assert.ok(!defines(c) && !pictured(c) && !relaid([c]))
    assert.equal(focus(c).text, text)
  }
})

test('删去留白不划掉相邻文字，表内留白随表换', () => {
  for (const gap of [tex`\vspace{3pt}`, tex`\hspace*{3pt}`]) {
    const at = here('Before.\n' + gap + '\nAfter.')
    for (const c of [at(gap + '\n', ''), at('3pt', '4pt')]) assert.ok(defines(c) && relaid([c]) && !pictured(c), gap)
    const t = table.replace('Rain', gap + 'Rain')
    const c = here(t)(gap, '')
    assert.ok(pictured(c) && !relaid([c]))
    assert.equal(focus(c).text, t)
  }
})

test('表内调整行高取整张表，数值不按别处的定义展开', () => {
  const body = tex`\begin{table}\renewcommand\arraystretch{1.2}\begin{tabular}{lr}East & 7\end{tabular}\end{table}`
  const source = body + tex`\renewcommand{\arraystretch}{1.4}`
  const at = here(source)
  use(macrosOf({ 'main.tex': source }))
  try {
    for (const old of ['1.2', tex`\arraystretch{1.2}`]) {
      const c = at(old, old.replace('1.2', '1.3'))
      assert.ok(pictured(c) && !relaid([c]), old)
      assert.equal(focus(c).text, body)
      assert.equal(focus(c, 0).text, body.replace('1.2', '1.3'))
      assert.equal(briefOf(c).now, 'Layout')
      assert.doesNotMatch(briefOf(c).was, /1\.4/)
    }
    assert.ok(relaid([at('1.4', '1.6')]))
    assert.equal(focus(at('East', 'West')).text, 'East')
  } finally {
    use({})
  }
})

test('挨着的两条行内公式不是一条独立公式的开头', () => {
  const s = tex`\begin{document}The $x$$y$ one.

A paragraph of ordinary words. And $z$$w$ too. $$a + b$$ The end.`
  assert.equal(focus(here(s)('ordinary', 'other')).text, 'ordinary')
  assert.equal(focus(here(s)('a + b', 'c')).text, '$$a + b$$')
})

const maker = tex`\newcommand{\tabhills}{\begin{tabular}{ll}Hill & Rain \\ West & 4\end{tabular}}
\newcommand{\result}[4][]{\begin{center}\captionof{table}{#3}\label{tab:#2}{#1\csname tab#2\endcsname\par}#4\end{center}}
\begin{document}\result[\small]{hills}{Rain on the hills}{Counts are for one year.}\end{document}`
test('命令拼出名字来用的表也认得；印出来的参数照常改，当名字和设置用的换整张表', () => {
  const at = here(maker)
  for (const s of ['Rain on', 'one year']) assert.equal(focus(at(s, 'changed')).text, s)
  for (const s of ['hills', tex`\small`]) {
    const c = { ...at(s, 'changed'), offset: maker.indexOf(s, maker.indexOf(tex`\result[\small]`)) }
    new SourceContext('main.tex', { 'main.tex': maker }).attach(c)
    assert.ok(pictured(c) && !defines(c), s)
    assert.deepEqual(tablesIn(focus(c).text)[0].words, ['hill', 'rain', 'west', '4'])
  }
})

test('ctable 和长表选项里的题注、表注是正文，别的选项是设置', () => {
  const s = tex`\ctable[caption={Rain on the hills},pos=h]{lr}{\tnote[]{Counts are for one year.}}{\FL One & Two \LL}`
  const at = here(tex`\begin{document}${s}\end{document}`)
  for (const t of ['on the hills', 'for one year']) assert.equal(focus(at(t, 'changed')).text, t)
  for (const t of ['pos=h', '{lr}']) assert.equal(focus(at(t, 'changed')).text, s)
})

test('读入文件的前面加上版面设置，改的是版面，不是读入的内容', () => {
  const s = tex`\appendix
\input{more}`
  const at = here(tex`\begin{document}${s}`, { 'more.tex': 'Long text of the appendix.' })
  assert.ok(defines(at(s, '\\onecolumn\n' + s)))
  assert.ok(!defines(at(s, tex`\appendix
\input{other}`)))
})

test('类文件里没有启用的空命令仍会印，论文自己的空命令不印', () => {
  const all = macrosOf({ 'style.cls': tex`\gdef\affiliation#1{}`, 'main.tex': tex`\newcommand{\hide}[1]{}` })
  assert.deepEqual(Object.keys(all), ['hide'])
})

test('增删脚注和同时改正文、脚注，都先在原处标，不牵动别处的修改', () => {
  const sentence = 'The water froze.'
  const foot = tex`\footnote{Measured before sunrise.}`
  const both = sentence + foot
  for (const c of [edit(sentence, both), edit(both, sentence), edit(both, both.replace('footnote', 'footnote[7]')), edit(foot, '')]) {
    assert.ok(!relaid([c]))
    assert.ok(!relaid([c, edit('Lost sentence.', ''), edit('Here', tex`\emph{Here}`)]))
    assert.ok(!relaid([{ ...c, chosen: -1 }]))
  }
  assert.ok(!relaid([edit(both, both.replace('sunrise', 'sunset').replace('froze', 'boiled'))]))
  assert.ok(!relaid([edit(both, both.replace('sunrise', 'sunset'))]))
  assert.ok(!relaid([edit(both, both.replace('froze', 'boiled'))]))
  assert.ok(!relaid([edit('Only text. % ' + foot, 'Only text.')]))
  assert.ok(!relaid([edit(tex`A \verb|\footnote{example}|.`, 'A word.')]))
})
