import assert from 'node:assert/strict'
import { test } from 'node:test'
import { briefOf, digest, excerpt, near, styled } from '../src/renderer/brief'
import { TexText, alike, inWords, optionLabels, optionText, render } from '../src/renderer/components/TexText'
import { printedPair } from '../src/renderer/spelling'
import { drawn, use } from '../src/renderer/formula'
import { diff } from '../src/shared/text'
import { macrosIn } from '../src/shared/macros'
import type { Change } from '../src/shared/types'

const tex = String.raw
/** 公式都画得出来，公式以外没有源码。 */
function clean(s: string) {
  const rest = s.replace(/\$((?:\\.|[^$\\])*)\$/g, (_, m) => (assert.doesNotMatch(drawn(m), /katex-error/, m), ''))
  assert.doesNotMatch(rest, /\\[a-zA-Z[\]]|[$_^&]/, s)
  return s
}
/** 印出来的字，公式除外。 */
const shown = (s: string) => render(s).map((x) => (typeof x === 'string' ? x : (x?.props.children ?? ''))).join('')

test('单独成行的公式，各种写法都排成一行', () => {
  for (const s of [tex`$$ \sum_{i=1}^{n} x_i = 1 $$`, tex`\[ \sum_{i=1}^{n} x_i = 1 \]`, tex`\begin{equation} \label{eq:a} \sum_{i=1}^{n} x_i = 1 \tag{1} \end{equation}`, tex`\begin{align*} \sum_{i=1}^{n} x_i &= 1 \nonumber \end{align*}`, tex`\begin{IEEEeqnarray}{rCl} \sum_{i=1}^{n} x_i &=& 1 \end{IEEEeqnarray}`])
    assert.equal(clean(excerpt(`The total is ${s} here.`)).replace(/\s+/g, ''), tex`Thetotalis$\sum_{i=1}^{n}x_i=1$here.`, s)
  // 几行的、分情况的、矩阵，行和列都分得开
  assert.match(clean(excerpt(tex`\begin{align} a &= 1 \\ &\le 2 \end{align}`)), /^\$a\s+= 1\s+\\quad\s+\\le 2\$$/)
  assert.match(clean(excerpt(tex`\[ f = \begin{cases} 1, & \text{if $x > 0$} \\ 0, & \text{otherwise} \end{cases} \]`)), /\\\{ 1, \\; \\text\{if \\\(x > 0\\\)\} \\quad 0/)
  assert.match(clean(excerpt(tex`$$ A = \begin{pmatrix} 1 & 0 \\ 0 & 1 \end{pmatrix} $$`)), /\( 1 \\; 0 \\quad 0 \\; 1 \)/)
})

test('论文给公式的开头、结尾起的短名字也认得', () => {
  use(macrosIn(tex`\newcommand{\be}{\begin{equation}}\newcommand\ee{\end{equation}}\let\bee\be
\def\bea#1\eea{\begin{eqnarray}#1\end{eqnarray}}\newcommand{\eqn}[1]{\begin{equation}#1\end{equation}}\def\dd{$$}\newcommand{\vx}{\mathbf{x}}`))
  for (const s of [tex`\be \vx_1 = 2 \ee`, tex`\bee\label{a} \vx_1 = 2 \ee`, tex`\bea \vx_1 &=& 2 \eea`, tex`\eqn{\vx_1 = 2}`, tex`\dd \vx_1 = 2 \dd`]) assert.match(clean(excerpt(`We set ${s} for now.`)), /^We set \$(?:\\vx|\\mathbf\{x\})_1\s+=\s+2\$ for now\.$/, s)
  use({})
})

test('公式的短名字和自定义环境要配对，行里的 & 不是表格', () => {
  const rows = tex`y &= a \\ z &= c`
  for (const [def, s] of [
    [tex`\def\bi{\begin{IEEEeqnarray}{rCl}}\def\ei{\end{IEEEeqnarray}}`, tex`\bi y &=& a \\ z &=& c \ei`],
    [tex`\def\bs{\begin{subequations}\begin{align}}\def\es{\end{align}\end{subequations}}`, tex`\bs ${rows} \es`],
    [tex`\def\ba#1\ea{\begin{aligned}#1\end{aligned}}`, tex`\[\ba ${rows} \ea\]`],
    [tex`\let\ba\align\let\ea\endalign`, tex`\ba ${rows} \ea`],
    [tex`\def\ba{\align}\def\ea{\endalign}`, tex`\ba ${rows} \ea`],
    [tex`\newenvironment{steps}{\begin{align*}}{\end{align*}}`, tex`\begin{steps}${rows}\end{steps}`],
    [tex`\newenvironment{steps}{\align}{\endalign}`, tex`\begin{steps}${rows}\end{steps}`]
  ]) {
    use(macrosIn(def))
    assert.equal(digest(s, s.replace('= c', '= d')).was, tex`$y = a \quad z = c$`, s)
    assert.equal(inWords(s).replace(/\s+/g, ' '), tex`$y = a \quad z = c$`, s)
  }
  use({})
})

test('公式里的引用写成 …，和正文里一样', () => {
  use(macrosIn(tex`\newcommand{\eqr}[1]{(\ref{#1})}\newcommand{\by}[2]{\stackrel{\eqref{#1}}{#2}}\newcommand{\lemone}{Lemma~\ref{lem:one}}\newcommand{\dref}[1]{#1_{\mathrm{ref}}}\let\R\ref`))
  const over = (by: string) => tex`a \overset{${by}}{\le} b`
  for (const by of [tex`\eqref{eq:x_y}`, tex`\eqref*{eq:x}`, tex`\ref {eq:x}`, tex`\autoref{eq:x}`, tex`\Cref{eq:x,eq:y}`, tex`\crefrange{eq:x}{eq:z}`, tex`\cite{knuth84}`, tex`\citep[see][p.~3]{knuth_84,b:c}`, tex`\R{eq:x}`])
    for (const s of [`$${over(by)}$`, tex`\[ ${over(by)} \]`, tex`\begin{align} ${over(by)} \end{align}`]) assert.equal(clean(excerpt(s)), `$${over('…')}$`, s)
  for (const [by, as] of [[tex`by Lemma~\ref{lem:one}`, 'by Lemma~…'], [tex`by \lemone`, 'by Lemma~…'], [tex`by \eqr{eq:x}`, 'by (…)']]) assert.equal(clean(excerpt(tex`\[ a = b \text{ ${by}} \]`)), tex`$a = b \text{ ${as}}$`)
  assert.equal(clean(excerpt(tex`$a \by{eq:x}{=} b$`)), tex`$a \stackrel{…}{=} b$`)
  // 印出来是字的、只是名字像引用的，照样画
  assert.match(clean(excerpt(`$${over(tex`\hyperref[eq:x]{\text{so}}`)}$`)), /\\text\{so\}/)
  assert.match(clean(excerpt(tex`$\dref{x} = 1$`)), /x_\{\\mathrm\{ref\}\} = 1/)
  // 从公式里截出来的一段
  assert.equal(clean(excerpt(tex`x_1 &\le b && \text{by \cref{lem:a,lem:b}} \\`)).replace(/\s+/g, ' '), tex`$x_1 \le b \text{by …}$`)
  // 只换了引用的，看起来没有变
  assert.deepEqual(digest(`$${over(tex`\eqref{eq:x}`)}$`, `$${over(tex`\eqref{eq:y}`)}$`), { was: `$${over('…')}$`, now: 'Layout' })
  assert.equal(excerpt(tex`We use \crefrange{eq:x}{eq:z} here.`), 'We use … here.')
  use({})
})

test('公式里借旧的引用命令写编号，不再套一次新定义', () => {
  use(macrosIn(tex`\let\oldref\ref\renewcommand{\ref}[1]{(\oldref{#1})}\renewcommand{\eqref}[1]{Eq.~(\oldref{#1})}`))
  assert.equal(excerpt(tex`$a \overset{\eqref{eq:a}}{=} b$`), tex`$a \overset{Eq.~(…)}{=} b$`)
  assert.equal(inWords(tex`$x \text{by \ref{eq:a}}$`), tex`$x \text{by (…)}$`)
  use({})
})

test('公式里自定义命令带的标签不印，旁边的式子照印', () => {
  use(macrosIn(tex`\newcommand{\keyed}[1]{\label{eq:#1}}\newcommand{\result}[2]{#2\keyed{#1}}`))
  assert.equal(excerpt(tex`\[ x = \result{hidden}{y^2} \]`), '$x = y^2$')
  assert.equal(inWords(tex`$x=y\keyed{hidden}$`), '$x=y$')
  use({})
})

test('用短名字写的几行公式画成公式，不当成表格', () => {
  use(macrosIn(tex`\newcommand{\be}{\begin{equation}}\newcommand{\ee}{\end{equation}}\newcommand{\ba}{\begin{aligned}}\newcommand{\ea}{\end{aligned}}\newcommand{\bea}{\begin{eqnarray}}\newcommand{\eea}{\end{eqnarray}}
\newcommand{\bca}{\begin{cases}}\newcommand{\eca}{\end{cases}}\newcommand{\bba}{\be\ba}\newcommand{\eab}{\ea\ee}\newcommand{\al}[1]{\begin{aligned}#1\end{aligned}}\newcommand{\pmat}[1]{\begin{pmatrix}#1\end{pmatrix}}`))
  const rows = tex`y &= a + b \\ z &= #`
  const words = (s: string) => s.replace(/\s+/g, ' ')
  for (const s of [tex`\be\ba ${rows} \ea\ee`, tex`\bba ${rows} \eab`, tex`\bea y &=& a + b \\ z &=& # \eea`, tex`\[\ba ${rows} \ea\]`, tex`\ba ${rows} \ea`, tex`\[ \al{${rows}} \]`, tex`\begin{flalign} ${rows} \end{flalign}`, tex`\be\ba ${rows}`, tex`${rows} \ea\ee`, tex`${rows} \end{align}`]) {
    const d = digest(s.replace('#', 'c'), s.replace('#', 'd'))
    assert.deepEqual([d.was, d.now].map((x) => words(clean(x))), [tex`$y = a + b \quad z = c$`, tex`$y = a + b \quad z = d$`], s)
  }
  const said = (s: string, end: string) => tex`We set ${s} for ${end}.`
  for (const [s, as] of [[tex`\be\ba y &= a \\ z &= c \ea\ee`, tex`y = a \quad z = c`], [tex`$f = \bca 1 & x \\ 0 & y \eca$`, tex`f = \{ 1 \; x \quad 0 \; y`], [tex`\[ A = \pmat{1 & x \\ 0 & y} \]`, tex`A = ( 1 \; x \quad 0 \; y )`]])
    assert.deepEqual(Object.values(digest(said(s, 'now'), said(s, 'good'))).map((x) => words(clean(x as string))), [said(`$${as}$`, 'now'), said(`$${as}$`, 'good')], s)
  use({})
})

test('用短名字写的、只截了一头的表格仍旧写哪一格，不带环境的名字', () => {
  use(macrosIn(tex`\newcommand{\bt}{\begin{tabular}{lr}}\newcommand{\et}{\end{tabular}}\newcommand{\pmat}[1]{\begin{pmatrix}#1\end{pmatrix}}`))
  for (const s of [tex`\bt a & 1 \\ b & # \et`, tex`a & 1 \\ b & # \end{tabular}`, tex`\begin{table}[t]\begin{tabular}{lr} # & 1 \\`, tex`Ours & $\pmat{1 & 2}$ & # \\`])
    assert.deepEqual(digest(s.replace('#', '0.7'), s.replace('#', '0.8')).cells, [['0.7', '0.8']], s)
  use({})
})

test('从公式中间截起、截到公式中间的，也不露出源码', () => {
  assert.equal(clean(excerpt(tex`x_1 = 2 \end{equation} where $z$ is small.`)), tex`$x_1 = 2$ where $z$ is small.`)
  assert.equal(clean(excerpt(tex`We set \[ x_1 = 2. This holds in every case.`)), tex`We set $x_1 = 2.$ This holds in every case.`)
  assert.equal(clean(excerpt(tex`&= \frac{a_1}{b} \\`)), tex`$= \frac{a_1}{b}$`)
  // 还没有写完的，写得出多少是多少
  clean(excerpt(tex`We set \[ x_1 = \frac{a`))
  // 画不出来的命令去掉，别的照样排
  assert.match(clean(excerpt(tex`$\smashoperator[r]{\sum_{i}} x_i$`)), /\\sum_\{i\}/)
  assert.equal(clean(excerpt(tex`We need \( x_1 \le 2.`)), tex`We need $x_1 \le 2.$`)
})

test('分情况的公式只剩末几行也保留符号、列距和换行', () => {
  const tail = tex`x_{\sf{ref}} & \alpha \le y_{\sf{old}} \\ b & \text{otherwise}\end{cases}`
  assert.equal(excerpt(tail), tex`$x_{\sf{ref}} \; \alpha \le y_{\sf{old}} \quad b \; \text{otherwise}$`)
  assert.equal(inWords(tex`b & x > 0\end{cases}`), tex`$b \; x > 0$`)
  assert.equal(excerpt(tex`\end{cases}.`), '.')
})

test('程序清单里的符号不当成公式和命令', () => {
  const read = (s: string) => shown(excerpt(s))
  assert.equal(read(tex`\begin{lstlisting}[language=C] foo_bar = 1 \end{lstlisting}`), 'foo_bar = 1')
  assert.equal(read(tex`\begin{verbatim} export A=$PWD && ls {a,b} # 5% \end{verbatim}`), 'export A=$PWD && ls {a,b} # 5%')
  assert.equal(read(tex`Call \verb|a_b$c| now.`), 'Call a_b$c now.')
})

test('不认识的命令照名字印；定义来了以后重写', () => {
  use({})
  const c = { id: 'a', file: 'main.tex', original: 'We stop.', candidates: [tex`We stop at $\lr_{t} = 1$.`], chosen: 0, annotationIds: [] } as unknown as Change
  assert.match(clean(briefOf(c).now), /\mathrm\{lr\}_\{t\} = 1/)
  use(macrosIn(tex`\newcommand{\lr}{\mathrm{rate}}`))
  assert.equal(briefOf(c).now, c.candidates[0])
  use({})
})

test('只管大小、位置的参数不写出来，括号里的字留着', () => {
  assert.equal(excerpt(tex`\begin{wrapfigure}{r}{0.4\textwidth}\vskip -0.2in\resizebox{0.9\linewidth}{!}{\includegraphics[width=2cm]{figs/a_b.pdf}}\caption{Two \emph{and/or} three.}\end{wrapfigure}`), 'Two and/or three.')
  assert.equal(excerpt(tex`\large\url{https://a.org/b_c}`), 'https://a.org/b_c')
  assert.equal(excerpt('价格上升，\n数量下降。See\nbelow.'), '价格上升，数量下降。See below.')
  assert.equal(excerpt(tex`\renewcommand\arraystretch{1.2}\parbox{5cm}{One}\rule{1cm}{2pt} \resizebox{\linewidth}{!}{two} \begin{minipage}{0.5\textwidth}three\end{minipage}`), 'One two three')
})

test('括号里的长度是要印的字时，照样写出来', () => {
  use(macrosIn(tex`\newcommand{\new}[1]{\textcolor{blue}{#1}}`))
  for (const by of [tex`\textbf{#}`, tex`\emph{#}`, tex`\textcolor{red}{#}`, tex`\new{#}`, '{#}', tex`\noindent #`]) {
    const at = (x: string) => `The layer is ${by.replace('#', x)} thick.`
    assert.deepEqual(digest(at('5 mm'), at('7 mm')), { was: 'The layer is 5 mm thick.', now: 'The layer is 7 mm thick.' }, by)
  }
  assert.equal(excerpt(tex`The \new{train/test} split (\textbf{6 mm} wide).`), 'The train/test split (6 mm wide).')
  use({})
})

test('固定间距后面的长度是正文，只有取长度的命令才吃掉数字', () => {
  for (const gap of [tex`\thinspace`, tex`\enspace`, tex`\space`, tex`\hskip 1em`, tex`\hspace{1em}`]) {
    const s = `Size${gap} 3 mm.`
    assert.equal(excerpt(s), 'Size 3 mm.', gap)
    assert.equal(inWords(s), 'Size 3 mm.', gap)
  }
})

test('去掉命令以后不多出空格，也不少', () => {
  assert.equal(excerpt(tex`\textbf{Left}: \textbf{A}ctive \emph{Co}de (\textit{e.g.}, \textsc{One}).`), 'Left: Active Code (e.g., One).')
  assert.equal(excerpt(tex`(\icon~Code, \textsc{Full} \icon{}, and \textbf{two\label{a}}) \section{Data}We stop\footnote{Not yet.}, or go.\thanks{MIT}`), '(Code, Full, and two) Data We stop Not yet., or go. MIT')
  assert.equal(excerpt(tex`价格\hl{上升}，\label{a}数量下降。`), '价格上升，数量下降。')
})

test('图表标题留着字体，引用和不认识的命令不露出来', () => {
  const title = styled(tex`\textit{Left}: we call it ‘‘\textbf{One}’’ (\icon~Code), see~\ref{fig:a}. It is \hl{5 mm}.`)
  assert.equal(shown(title), 'Left: we call it ‘‘One’’ (Code), see …. It is 5 mm.')
  assert.deepEqual(render(title).flatMap((x) => (typeof x === 'object' && x?.props.className ? [[x.props.className, x.props.children]] : [])), [['ti', 'Left'], ['tb', 'One']])
})

test('只改了图的大小算排版，换了图写文件名', () => {
  const [one, two, other] = [tex`\includegraphics[width=0.75cm]{figs/logo_a.pdf}`, tex`\includegraphics[width=0.45cm]{figs/logo_a.pdf}`, tex`\includegraphics[width=0.75cm]{figs/logo_b.pdf}`]
  assert.deepEqual(digest(one, two), { was: 'logo_a.pdf', now: 'Layout' })
  assert.deepEqual(digest(one, other), { was: 'logo_a.pdf', now: 'logo_b.pdf' })
  assert.deepEqual(digest(one, ''), { was: 'logo_a.pdf', now: '' })
  assert.deepEqual(digest(`Words. ${one}`, `Words. ${other}`), { was: 'logo_a.pdf', now: 'logo_b.pdf' })
  assert.deepEqual(digest(tex`\vspace{1cm}`, ''), { was: '', now: 'Layout' })
})

test('表格里自定义的命令换成印出来的字', () => {
  use(macrosIn(tex`\newcommand{\tint}[1]{\cellcolor[HTML]{#1}}\newcommand{\std}[1]{{\small ±#1}}`))
  const table = (x: string) => tex`\begin{tabular}{lr} Loans & \tint{7FA5E5}${x}\std{0.2} \\ \end{tabular}`
  assert.deepEqual(digest(table('1.5'), table('1.6')).cells, [['1.5 ±0.2', '1.6 ±0.2']])
  use({})
})

test('只有一行表格，颜色的名字带下划线，仍旧写哪一格', () => {
  for (const row of [tex`Ours & \textcolor{my_red}{#} & 3 \\`, tex`\rowcolor{light_gray} Ours & # & 3 \\`, tex`Ours & \cellcolor{my_blue}# & 3 \\`, tex`Ours & \columncolor{my_blue}\colorbox{red}{#} & 3 \\`])
    assert.deepEqual(digest(row.replace('#', '0.75'), row.replace('#', '0.86')).cells, [['0.75', '0.86']], row)
  // 公式里的一行
  assert.equal(digest(tex`\mathbf{x}_1 &= 2 \\`, tex`\mathbf{x}_1 &= 3 \\`).cells, undefined)
})

const long = 'The first sentence is long enough to fill both of the lines that a row in the list can show at once.'
test('开头看得到不同的，从头写起', () => {
  const [was, now] = [`Prices rise slowly. ${long}`, `Prices fall slowly. ${long}`]
  assert.deepEqual(near(was, now, 60), [was, now])
  assert.deepEqual(near(long, '', 60), [long, ''])
  // 同样两句，写得下更多时也从头写起
  assert.deepEqual(near(long, `${long} More.`, 120), [long, `${long} More.`])
})

test('不同的地方在后面时，从它前面一点写起，两行都看得到', () => {
  const [was, now] = near(long, `${long} A new sentence follows.`, 60)
  assert.equal(was, '…in the list can show at once.')
  assert.equal(now, `${was} A new sentence follows.`)
  const [gone, left] = near(`${long} An old sentence goes.`, long, 60)
  assert.equal(gone, `${left} An old sentence goes.`)
  const [one, other] = near(`${long} It rose.`, `${long} It fell.`, 60)
  assert.ok(one.startsWith('…') && one.endsWith('It rose.') && other.endsWith('It fell.') && one.length < 60)
})

test('没有源码的论文，$ 照原样', () => {
  const [was, now] = near(`Sales rose from $10 million = 12. ${long} It is $20.`, `Sales rose from $10 million = 12. ${long} It is $21.`, 60, true)
  assert.deepEqual([was, now], ['…list can show at once. It is $20.', '…list can show at once. It is $21.'])
  const [a, b] = near('Sales rose from $10 million a year = 12 percent + 14 percent more in the following year = 16 to $20 million.', 'Sales rose from $10 million a year = 12 percent + 14 percent more in the following year = 17 to $20 million.', 60, true)
  assert.ok(a.startsWith('…') && a.endsWith('= 16 to $20 million.') && b.endsWith('= 17 to $20 million.') && a.split('$').length === 2, a)
})

test('中文从差异前面几个字写起，一个字算两个字母宽', () => {
  const zh = '第一句话很长，长到列表里的两行放不下，要往后看才知道这一处到底改了什么。'
  const [was, now] = near(`${zh}价格上升。`, `${zh}价格下降。`, 60)
  assert.equal(was.slice(0, -5), now.slice(0, -5))
  assert.ok(was.startsWith('…') && was.endsWith('价格上升。') && now.endsWith('价格下降。') && was.length < 30, was)
  assert.deepEqual(near('价格上升。', '价格下降。', 60), ['价格上升。', '价格下降。'])
})

test('长公式从差异前面的等号截开，截开以后仍旧画得出来', () => {
  const start = tex`$F(x) = \int_0^1 \left( a_1 + b_1 = c \right) dx + \sum_{i=1}^{n} \alpha_i \beta_i \gamma_i \delta_i + \prod_{j=1}^{m} \alpha_j \beta_j \gamma_j \delta_j + \eta + \theta + \kappa`
  const [was, now] = near(`${start} = 1$ holds.`, `${start} = 2$ holds.`, 30)
  assert.ok(was.startsWith('…$') && clean(was).endsWith('= 1$ holds.') && clean(now).endsWith('= 2$ holds.') && was.length < start.length, was)
  // 前面紧挨着一条长公式
  const [a, b] = near(`We set ${start}$.`, `We set ${start}$. Then it holds.`, 30)
  assert.ok(a.startsWith('…$') && clean(b).endsWith('Then it holds.') && b.length < start.length, b)
})

test('不认识的命令只写参数里印出来的字，不写名字、标签和设置', () => {
  use({})
  const read = (s: string) => shown(excerpt(s))
  // 没有配对的开头、结尾
  assert.equal(read(tex`the claim follows.\endtheorem`), 'the claim follows.')
  assert.equal(read(tex`the claim follows. \end{restatable}\begin{mdframed}`), 'the claim follows.')
  assert.equal(read(tex`\begin{restatable}[Main bound]{theorem}{main} \label{thm:main} Every tree is short.`), '(Main bound) Every tree is short.')
  // 自己起的命令
  assert.equal(read(tex`\abstract{We study trees.}`), 'We study trees.')
  assert.equal(read(tex`\icmltitle{Short \concat trees}`), 'Short trees')
  assert.equal(read(tex`\scalebox{0.95}{A small tree}`), 'A small tree')
  assert.equal(read(tex`\Copy{part:a}{A small tree} \vspace{-1.5mm} grows.`), 'A small tree grows.')
  assert.equal(read(tex`\resizebox{0.5\linewidth}{!}{A small tree}`), 'A small tree')
  assert.equal(read(tex`A tree \setlength{\tabcolsep}{4pt} grows \looseness=-1 fast.`), 'A tree grows fast.')
  assert.equal(read(tex`\item[Given:] a tree`), 'Given: a tree')
  assert.equal(read(tex`On \texorpdfstring{Oak}{oak} trees`), 'On Oak trees')
  // 图里的字留着，坐标和样式不要
  assert.equal(read(tex`\node[card, text width=2cm] (oak) at (105,13) {Tall \textbf{trees}}; \draw[->] (oak) -- node[above] {falls} (1,2); \fill (0,0) rectangle (2,1);`), 'Tall trees falls')
  assert.equal(read(tex`As in \cref{sec:a_b}, \emph{trees}~\citep{ren2020} grow.`), 'As in …, trees … grow.')
})

test('引号、重音、标点前的空格照印出来的样子', () => {
  use({})
  const read = (s: string) => shown(excerpt(s))
  assert.equal(read("the `short' tree isn't tall"), 'the ‘short’ tree isn’t tall')
  assert.equal(read(tex`Ren{\'e}e and {\"o} by {\L}ukasz`), 'Renée and ö by Łukasz')
  assert.equal(read(tex`the tree\footnote{See above.}, by {\sc Oak} , grows \small .`), 'the tree See above., by Oak , grows.')
  assert.equal(read(tex`the tree \includegraphics[width=1em]{leaf.png}. We cut it.`), 'the tree. We cut it.')
})

test('列的格式里有括号、\\ctable 的表格，都不露出格式', () => {
  use({})
  const read = (s: string) => shown(excerpt(s))
  assert.equal(read(tex`\begin{tabular}{@{}l*{2}{c}>{\bfseries}r@{}} Oak & 1 & 2 \end{tabular}`).replace(/\s+/g, ' '), 'Oak 1 2')
  const own = (x: string) => tex`\ctable[caption={Trees}, label=tab:t]{lc}{\tnote{Counted twice.}}{\FL Oak & ${x} \LL}`
  assert.deepEqual(digest(own('12'), own('13')).cells, [['12', '13']])
})

test('标题或注很长的表格，仍旧写哪一格', () => {
  use({})
  const table = (x: string, note = 'counted once') => tex`\begin{table} \caption{${'Trees and how fast they grow in every forest we have seen so far. '.repeat(4)}} \begin{tabular}{lr} Oak & ${x} \\ \end{tabular} Note: ${note}. \end{table}`
  assert.deepEqual(digest(table(tex`21.20\%`), table(tex`21.25\%`)).cells?.map((p) => p.map(shown)), [['21.20%', '21.25%']])
  // 改的是注时写注
  const { cells, now } = digest(table('1'), table('1', 'counted twice'))
  assert.equal(cells, undefined)
  assert.match(now, /counted twice/)
})

test('面板里读得到印出来的字：引用留着，另起的段分开', () => {
  use({})
  assert.equal(inWords(tex`\begin{theorem} \label{t} Every tree is short. \end{theorem} \begin{proof} See \cref{t}. \end{proof}`), tex`Every tree is short.${'\n\n'}See \cref{t}.`)
  assert.equal(inWords(tex`One tree.${'\n\n'}\unknowncommand{Two} trees.`).replace(/[{}]/g, ''), `One tree.${'\n\n'}Two trees.`)
  assert.equal(shown(inWords(tex`Use \crefrange{eq:a}{eq:b} and \ref {eq:c}.`)), 'Use … and ….')
  assert.match(inWords(tex`\begin{itemize}\item One \item Two\end{itemize} After.`), /\\item One\s+\\item Two\s*\n\nAfter\./)
})

test('只换了公式编号的，写编号', () => {
  use({})
  assert.deepEqual(digest(tex`\[ a = b \]`, tex`\[ a = b \tag{$\star$} \]`), { was: '', now: tex`($\star$)` })
})

test('横线没有必选参数，占位符只有一个，后面括起来的格子仍然要印', () => {
  use(macrosIn(tex`\newcommand{\gray}[1]{\textcolor{gray}{#1}}`))
  for (const before of [tex`\midrule`, tex`\toprule[1pt]`, tex`\hline`, tex`\phantom{0}`, tex`\cmidrule(lr){1-2}`]) {
    const row = (word: string) => tex`\begin{tabular}{lr}${before} {\bf ${word}} & 2 \\ \end{tabular}`
    assert.deepEqual(digest(row('Oak'), row('Ash')).cells, [['Oak', 'Ash']], before)
    assert.equal(shown(inWords(row('Ash'))), 'Ash · 2', before)
  }
  const cell = (n: number) => tex`\midrule
\gray{${n}} & Trees`
  assert.deepEqual(digest(cell(1), cell(0)).cells, [['1', '0']])
  use({})
})

test('数字的正负和参数的位置不能决定它印不印', () => {
  use({})
  for (const [s, want] of [
    [tex`\SI{12}{\second}`, '12'], [tex`\qty{15}{mm}`, '15 mm'], [tex`\num{-0.12}`, '-0.12'], [tex`\ang{-15}`, '-15'],
    [tex`\numrange{3}{4}`, '3 4'], [tex`\SIrange{2}{5}{mm}`, '2 5 mm'], [tex`\nicefrac{1}{2}`, '1 2'],
    [tex`\multicolumn{1}{c}{-0.12}`, '-0.12'], [tex`\multirow{2}{*}{-0.12}`, '-0.12'], [tex`\makecell{-0.12}`, '-0.12']
  ]) {
    assert.equal(excerpt(s), want, s)
    assert.equal(shown(inWords(s)), want, s)
  }
  const row = (n: string) => tex`Oak & \multicolumn{1}{c}{${n}} \\`
  assert.deepEqual(digest(row('-0.12'), row('-0.15')).cells, [['-0.12', '-0.15']])
})

test('不认识的命令和环境保留文字，不按名字的一部分猜用途', () => {
  use(macrosIn(tex`\newcommand{\new}[1]{\ifdraft\textcolor{blue}{#1}\else#1\fi}`))
  for (const name of ['new', 'newterm', 'user', 'usecase', 'defined', 'required', 'provider', 'mylabel', 'setting']) {
    assert.equal(excerpt(`\\${name}{very tall}`), 'very tall', name)
  }
  for (const [s, want] of [[tex`\pair{oak}{ash}`, 'oak ash'], [tex`\tooltip{bush}{short plant}`, 'bush short plant'], [tex`\hl{oak} {\em trees}`, 'oak trees'], [tex`\replaced{tall}{short}`, 'tall short'], [tex`\begin{problem}{Sorting}`, 'Sorting'], [tex`\hl{10:30}`, '10:30']]) {
    assert.equal(shown(inWords(s)), want, s)
    assert.equal(excerpt(s), want, s)
  }
  use({})
})

test('方案里换了引用又查不到编号时，仍能分清各个选项', () => {
  use({})
  const flat = (x: any): string => Array.isArray(x) ? x.map(flat).join('') : x?.props ? flat(x.props.children) : x ?? ''
  const option = (s: string, labels = new Map<string, string>()) => {
    const parts = diff(inWords(tex`See \cite{oak} and \ref{a}.`), inWords(s)).filter((p) => p.kind !== 'del')
    return flat((TexText as any).type({ parts, labels: optionLabels([tex`See \cite{oak} and \ref{a}.`, s], labels), raw: false }))
  }
  const notes = [tex`\citep[see]{oak}`, tex`\citep[cf.]{oak}`]
  const different = optionLabels(notes)
  assert.notEqual(different.get(notes[0]), different.get(notes[1]))
  const pair = optionLabels([tex`Original.`, tex`See \cite{ash}.`, tex`See \cite{elm}.`])
  assert.equal(pair.get(tex`\cite{ash}`), 'ash')
  assert.equal(pair.get(tex`\cite{elm}`), 'elm')
  assert.equal(optionLabels([tex`See \ref{a}.`, tex`See also \ref{a}.`]).size, 0)
  assert.equal(option(tex`See \cite{ash} and \ref{a}.`), 'See ash and ….')
  assert.equal(option(tex`See \cite{elm} and \ref{a}.`), 'See elm and ….')
  assert.equal(option(tex`See \cite{elm} and \ref{a}.`, new Map([[tex`\cite{elm}`, '[7]']])), 'See [7] and ….')
})

test('有两个方案印出来的字一样时，要看源码才分得清', () => {
  use({})
  const time = (unit: string) => `Each run takes \\SI{12}{\\${unit}}.`
  assert.ok(alike([tex`Each run is short.`, time('second'), time('minute')]))
  assert.ok(alike([tex`Trees\vspace{1em}`, tex`Trees\vspace{2em}`]))
  // 一字不差的，和只差引用、样子的，不必
  assert.ok(!alike([tex`Trees grow.`, time('second'), time('second')]))
  assert.ok(!alike([tex`Trees \cite{oak}.`, tex`Trees \cite{ash}.`, tex`Trees \textbf{grow} \cite{oak}.`]))
})

test('有固定用途的参数只略过指定的几个，后面的文字和标点都留着', () => {
  use({})
  for (const [s, want] of [
    [tex`\begin{thebibliography}{10}\bibitem{key} Author.\end{thebibliography}`, 'Author.'],
    [tex`\newcolumntype{Y}{>{\small}r} {Text}`, 'Text'],
    [tex`\fancypagestyle{first}{\fancyhead{}}{Text}`, 'Text'],
    [tex`\DeclareMathOperator{\rank}{rank} Text`, 'Text'],
    [tex`\icmlaffiliation{lab}{Research Institute}`, 'Research Institute'],
    [tex`\caption{\small Short title}`, 'Short title'],
    [tex`\hl{A:B} \mylabel{test:word}`, 'A:B test:word'],
    [tex`\Copy{note:key}{See above.}`, 'See above.'],
    [tex`\begin{adjustwidth}{-1cm}{} Text \end{adjustwidth}`, 'Text'],
    [tex`\begin{column}[T]{0.5\textwidth}{Text} here \end{column}`, 'Text here'],
    [tex`\cmidrule[1pt](lr){2-3} {Text}`, 'Text'],
    [tex`\begin{tabular}{c}{3cm}\end{tabular}`, '3cm']
  ]) {
    assert.equal(excerpt(s), want, s)
    assert.equal(shown(inWords(s)), want, s)
  }
})

test('方案和列表不删掉又添上相同的印文，另一个编号仍按印文区别', () => {
  const labels = new Map([['\\cite{x}', 'Lee (2020)'], ['\\citet{x}', 'Lee (2020)'], ['\\citep{x}', '(Lee, 2020)']])
  const options = (original: string, text: string) => optionText({ file: 'main.tex', original, candidates: [text] } as Change, labels)
  for (const [a, b] of [['By \\cite{x}.', 'By \\citet{x}.'], ['See~also', 'See also'], ['Let $x$ be real.', 'Let \\(x\\) be real.']]) {
    assert.ok(options(a, b).raw, a)
    assert.equal(digest(a, b).now, 'Layout')
  }
  assert.ok(!options('By \\cite{x}.', 'By \\citep{x}.').raw)
})

test('引文或编号写法不同，旁边只标真改过的词；新增的引文仍整条标', () => {
  const labels = new Map([['\\cite{x}', 'Lee (2020)'], ['\\citet{x}', 'Lee (2020)'], ['\\ref{y}', '3'], ['\\Cref{y}', 'Figure 3']])
  for (const [a, b] of [['\\cite{x}', '\\citet{x}'], ['Figure~\\ref{y}', '\\Cref{y}'], ['$x$', '\\(x\\)']]) {
    const parts = diff(...printedPair(a + ' shows this.', b + ' explains this.', labels))
    assert.deepEqual(parts.filter((p) => p.kind !== 'same'), [{ kind: 'del', text: 'shows' }, { kind: 'add', text: 'explains' }])
  }
  assert.deepEqual(printedPair('An example.', 'An example \\cite{x}.', labels), ['An example.', 'An example \\cite{x}.'])
  assert.deepEqual(printedPair('\\cite{x}', '\\citet{x}', new Map([['\\cite{x}', '…'], ['\\citet{x}', '…']])), ['\\cite{x}', '\\citet{x}'])
})
