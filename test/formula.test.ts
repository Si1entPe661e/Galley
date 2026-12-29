import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asPrinted, drawn, ordinary, use, written } from '../src/renderer/formula'
import { Said, ahead, hand, render } from '../src/renderer/components/TexText'
import { tidied } from '../src/renderer/spelling'
import { complex, pictured } from '../src/shared/looks'
import { expand, macrosIn, macrosOf } from '../src/shared/macros'
import { FOOTNOTE, footed, plainTex, uncommented, words } from '../src/shared/text'
import type { Change } from '../src/shared/types'

const change = (original: string, now: string) => ({ file: 'main.tex', original, candidates: [now], chosen: 0 }) as unknown as Change

test('读出论文自己定义的命令，照参数展开', () => {
  const own = macrosIn(String.raw`
\newcommand{\vect}[1]{\mathbf{#1}}
\newcommand\risk[2][f]{\mathcal{R}_{#1}(#2)}
\def\half{\frac{1}{2}}
\let\eps\varepsilon
\DeclareMathOperator{\Ex}{\mathbb{E}}
\DeclareMathOperator*{\argmin}{arg\,min}
\NewDocumentCommand{\pair}{m m}{\langle #1, #2 \rangle}
% \newcommand{\gone}{x}`)
  assert.equal(expand(String.raw`\vect{x} + \risk{y} + \risk[g]{y}`, own), String.raw`\mathbf{x} + \mathcal{R}_{f}(y) + \mathcal{R}_{g}(y)`)
  assert.equal(expand(String.raw`\pair{a}{\vect b}`, own).replace(/\s+/g, ' '), String.raw`\langle a, \mathbf{b} \rangle`)
  assert.match(expand(String.raw`\eps\half`, own), /\\varepsilon\s*\\frac\{1\}\{2\}/)
  assert.ok('argmin' in own && 'Ex' in own && !('gone' in own))
})

test('自己引用自己的命令不会没完没了', () => {
  const own = macrosIn(String.raw`\renewcommand{\phi}{\phi_0}\newcommand{\a}{\b}\newcommand{\b}{\a}`)
  assert.ok(expand(String.raw`\phi \a`, own).length < 200)
})

test('环境的开头结尾另起了短名字，找字的时候换回来', () => {
  use(macrosIn(String.raw`\newcommand{\be}{\begin{equation}}\newcommand{\ee}{\end{equation}}`))
  assert.equal(asPrinted(String.raw`Then \be a = b \ee`).replace(/\s+/g, ' '), String.raw`Then \begin{equation} a = b \end{equation}`)
  use({})
})

test('正文里的定义盖过样式文件里的', () => {
  const own = macrosOf({ 'main.tex': String.raw`\newcommand{\name}{Paper}`, 'some.sty': String.raw`\newcommand{\name}{Style}` })
  assert.equal(expand(String.raw`\name{}`, own).replace('{}', ''), 'Paper')
})

test('用了自定义命令的公式画得出来，不露出源码', () => {
  use(macrosIn(String.raw`\newcommand{\risk}[2][f]{\mathcal{R}_{#1}(#2)}\newcommand{\norm}[1]{\left\lVert #1 \right\rVert}\def\method{\textsc{Galley}}`))
  for (const tex of [String.raw`$\risk{x} \le \norm{x}^2$`, String.raw`$\mathds{1}[x>0]$`]) {
    const html = drawn(tex.slice(1, -1))
    assert.doesNotMatch(html, /katex-error/, tex)
  }
  assert.doesNotMatch(tidied(written(String.raw`The loss that \method\ observes`)), /\\method/)
  use({})
})

test('只有一条脚注时，读的是脚注里的字；夹着脚注的句子不算脚注', () => {
  const note = String.raw`\footnote{The bound is \emph{tight} here.}`
  const text = (s: string) => words(plainTex(s)).map((w) => w.t)
  assert.ok(footed(note) && !footed(`It holds.${note}`))
  assert.deepEqual(text(note), ['the', 'bound', 'is', 'tight', 'here'])
  assert.deepEqual(text(`It holds.${note}`), ['it', 'holds'])
  assert.equal(`It holds.${note} So.`.replace(FOOTNOTE, ''), 'It holds. So.')
})

test('整个列表换成重新排好的图，一句话里的改动不换', () => {
  const list = String.raw`\begin{itemize}
  \item One.
  \item Two.
\end{itemize}`
  assert.ok(pictured(change(list, list.replace('Two.', 'Two.\n  \\item Three.'))))
  assert.ok(!pictured(change('We study trade.', 'We study \\textbf{trade}.')))
})

/** 显示出来的字；公式去掉标签，画不出来的前面加上叹号。 */
const shown = (tex: string, labels?: Map<string, string>) =>
  render(tex, labels).map((x) => {
    if (typeof x !== 'object' || !x) return x ?? ''
    const drawn = x.props.dangerouslySetInnerHTML?.__html as string | undefined
    return drawn ? (drawn.includes('katex-error') ? '!' : '') + drawn.replace(/<[^>]*>/g, '').replace(/[\u200b\s]+/g, '') : String(x.props.children ?? '')
  }).join('')

test('面板里读得通：引号、网址、同位素认得，源码里的换行不当成分段', () => {
  assert.equal(shown('Units do not \\textquotedblleft\nforget\\textquotedblright\\ about it.'), 'Units do not “forget” about it.')
  assert.equal(shown('One line\nand the next.\n\nA new paragraph.'), 'One line and the next.\n\nA new paragraph.')
  assert.equal(shown('我们研究\n机场噪声。'), '我们研究机场噪声。')
  assert.equal(shown('\\item One.\n\\item Two.'), '• One.\n• Two.')
  assert.doesNotMatch(shown(String.raw`\footnote{\url{https://example.org/a}.}`), /\\/)
  assert.doesNotMatch(shown(String.raw`Energies of \isotope[3][]{He} are used.`), /\\/)
})

test('加载 complexity 时公式里的 P 是复杂度类，普通论文仍是段落符号', () => {
  const tex = String.raw
  assert.equal(defined(tex`\usepackage{amsmath, complexity}`, tex`$\P \subseteq \NP$`), 'P⊆NP')
  assert.equal(defined(tex`\RequirePackage{complexity}\renewcommand{\P}{Q}`, tex`$\P$`), 'Q')
  assert.equal(defined(tex`% \usepackage{complexity}`, tex`$\P$`), '¶')
})

test('公式环境用了自己起的短名字，也当作公式', () => {
  assert.ok(complex(String.raw`The spectrum is \be \rho_{R} \simeq P \ee where $P_k$ is a projector.`))
  assert.ok(!complex(String.raw`We use $x_i$ as in \cite{a_b}, see \url{https://a.org/b_c} and \_.`))
})

/** 用上这些定义以后显示出来的字。 */
const defined = (preamble: string, tex: string) => {
  use(macrosIn(preamble))
  try {
    return shown(tex)
  } finally {
    use({})
  }
}

test('各种写法的定义都展得开，展不开的照系统自带的画', () => {
  const fences = String.raw`\let\originalleft\left \let\originalright\right \renewcommand{\left}{\mathopen{}\mathclose\bgroup\originalleft} \renewcommand{\right}{\aftergroup\egroup\originalright}`
  assert.doesNotMatch(defined(fences, String.raw`$\left( \frac{a}{b} \right)$`), /!/)
  assert.equal(defined(String.raw`\newcommand\norm[1]{\left\lVert#1\right\rVert}`, String.raw`$\norm{x}$`), '∥x∥')
  assert.equal(defined(String.raw`\newcommand{\pd}[2]{\partial#1/\partial#2}`, String.raw`$\pd{f}{x}$`), '∂f/∂x')
  assert.equal(defined(String.raw`\providecommand{\Prob}{\mathbb{P}}`, String.raw`$\Prob(A)$`), 'P(A)')
  assert.equal(defined(String.raw`\newcommand{\vect}[1]{\mathbf{#1}}\newcommand{\v}{\vect}`, String.raw`$\v{x}$`), 'x')
  assert.equal(defined(String.raw`\newcommand{\p}[1]{\left( #1 \right)}`, String.raw`$\p{a\p{b\p{c\p{d}}}}$`), '(a(b(c(d))))')
  assert.equal(defined(String.raw`\newcommand{\hl}[1]{\textbf{#1}}`, String.raw`\hl{a \hl{b}}`), 'a b')
})

test('模板里只用来报错的定义不算', () => {
  use(macrosIn(String.raw`\newcommand{\text}[1]{\ClassError{journal}{Load the amsmath package}{}}\newcommand{\win}{{c_{\text{exp}}}}`))
  assert.doesNotMatch(drawn('\\win'), /\\win|ClassError/)
  use({})
})

test('公式里的定义只展开一次，对调过的符号不会换回来', () => {
  assert.equal(defined(String.raw`\let\temp\phi \let\phi\varphi \let\varphi\temp`, String.raw`$\phi$`), 'φ')
  assert.equal(defined(String.raw`\let\oldphi\phi \renewcommand{\phi}{\varphi}`, String.raw`$\oldphi$`), 'ϕ')
  assert.equal(defined(String.raw`\let\oldexp\exp \renewcommand{\exp}[1]{\oldexp\left(#1\right)}`, String.raw`$\exp{x}$`), 'exp(x)')
})

test('正文里带公式的命令，不拆散旁边的公式', () => {
  assert.equal(defined(String.raw`\newcommand{\indep}{\mbox{$\perp$}}`, String.raw`$X \indep Y$`), 'X⊥Y')
  const real = String.raw`\newcommand{\R}{\ensuremath{\mathbb{R}}}`
  assert.equal(defined(real, String.raw`Vectors in \R$^n$ and \R.`), 'Vectors in Rn and R.')
  use(macrosIn(real))
  assert.ok(!written(String.raw`\R$^n$`).includes('$$'))
  assert.equal(written(String.raw`\begin{equation} \R(x) \end{equation}`), String.raw`\begin{equation} \R(x) \end{equation}`)
  use({})
})

test('图标一类的命令不露出名字，也不把整段变成源码', () => {
  const icon = String.raw`\newcommand{\symbolimg}[2][1cm]{$\vcenter{\hbox{\includegraphics[height=#1]{#2}}}$}\newcommand{\full}{\symbolimg[0.35cm]{icons/full.png}}`
  assert.equal(defined(icon, String.raw`We chose \full and others.`), 'We chose  and others.')
})

test('注释不断开段落，网址里的百分号不是注释', () => {
  const text = (s: string) => shown(uncommented(s))
  assert.equal(text('We study trade.\n% old sentence\nIt matters.'), 'We study trade. It matters.')
  assert.equal(text('我们研究\n% 旧的\n机场'), '我们研究机场')
  assert.equal(text('tra%\nde'), 'trade')
  assert.equal(text('One. % note\n\nTwo.'), 'One. \n\nTwo.')
  assert.equal(text(String.raw`At 5\% now.`), 'At 5% now.')
  const link = String.raw`See \url{https://en.wikipedia.org/wiki/Foo%20Bar} for more. We go on.`
  assert.equal(text(link), 'See https://en.wikipedia.org/wiki/Foo%20Bar for more. We go on.')
  assert.ok(words(plainTex(link)).some((w) => w.t === 'go'))
  assert.equal(text(String.raw`\url{http://a.edu/~smith/x--y}`), 'http://a.edu/~smith/x--y')
})

test('换行、空格和符号照印出来的样子', () => {
  assert.equal(shown('\\paragraph{Setup.} We use\nthree datasets\nin all.'), 'Setup. We use three datasets in all.')
  assert.equal(shown('\\section{Intro}\nWe use\nthree.'), 'Intro\nWe use three.')
  assert.equal(shown('这是\\textbf{重点}\n内容'), '这是重点内容')
  assert.equal(shown('In \\LaTeX\\\nwe write'), 'In LaTeX we write')
  assert.equal(shown(String.raw`a cycle of 1.1\,\textmu s`), 'a cycle of 1.1µs')
  assert.equal(defined(String.raw`\newcommand{\cmark}{\ding{51}}\newcommand{\xmark}{\ding{55}}`, String.raw`\cmark{} or \xmark`), '✓ or ✗')
  const ie = String.raw`\newcommand{\ie}{i.e.\ }`
  assert.equal(defined(ie, String.raw`x \ie{}the y`), 'x i.e. the y')
  assert.equal(defined(ie, String.raw`x \ie, a`), 'x i.e. , a')
})

test('目录和页眉用的短标题不印', () => {
  assert.equal(tidied('\\title[Generative Agents]{Generative Agents: Interactive Simulacra}'), '\\title{Generative Agents: Interactive Simulacra}')
  assert.equal(tidied('\\section*[Short]{A Long Heading}'), '\\section*{A Long Heading}')
  assert.equal(tidied('The interval [0, 1] {stays}'), 'The interval [0, 1] {stays}')
})

test('改动隔开的两个汉字之间，源码里的换行也不印', () => {
  const at = hand()
  const [a, b] = ['我们研究\n', '空港噪声']
  assert.deepEqual([...render(a, undefined, at, ahead(b)), ...render(b, undefined, at)].join(''), '我们研究空港噪声')
})

test('带页码的引用照印出来的样子', () => {
  const tex = String.raw`\citep[pp.~3--5]{smith}`
  assert.equal(shown(`See ${tex}.`, new Map([[tex, '(Smith 2020, pp. 3–5)']])), 'See (Smith 2020, pp. 3–5).')
})

test('网址、缩写和代码里的符号，不当作公式和表格', () => {
  for (const s of [String.raw`\gls{auc_roc}`, String.raw`\ac{gpt_4}`, String.raw`\acrshort{auc_roc}`, String.raw`\lstinline|a_b|`, String.raw`\email{a_b@c.org}`, String.raw`\url{https://a.org/?x=1&y=2}`])
    assert.ok(!pictured(change(`We use ${s} here.`, `We rely on ${s} here.`)), s)
})

test('设置的长度不是正文，不印出来', () => {
  assert.equal(tidied('\\setlength{\\parskip}{3pt plus 1pt minus 1pt}Prices fall.\\addtolength\\parindent{2em}').trim(), 'Prices fall.')
  assert.equal(plainTex('\\setcounter{page}{3} Prices fall.').trim(), 'Prices fall.')
})

test('普通的文字、常见的格式和通用的公式才在原处排；论文自己定义的、认不得的都看新的 PDF', () => {
  use(macrosIn(String.raw`\newcommand{\method}{\textsc{Galley}}\newcommand{\vect}[1]{\mathbf{#1}}`))
  for (const s of ['Prices fall.', String.raw`Prices \textbf{fall} by 3\% --- see \citet[p.~3]{a} and Table~\ref{t}.`, String.raw`{\it Prices} fall for G\"odel.\footnote{\method}`, String.raw`The mean $\bar{x}_i \le \frac{1}{n}$ falls.`])
    assert.ok(ordinary(s), s)
  for (const s of [String.raw`We use \method.`, String.raw`The vector $\vect{x}$ grows.`, String.raw`It takes \qty{12}{\minute}.`, String.raw`The set $\mathbbm{1}$.`, String.raw`{\large Prices} fall.`, String.raw`\textcolor{red}{Prices} fall.`])
    assert.ok(!ordinary(s), s)
  use({})
})

test('论文改过的、自己起的命令，画得出来就不露出名字', () => {
  const tex = String.raw
  use(macrosIn(tex`\renewcommand{\ldots}{\unknownbox{...}}\newcommand{\R}{\mathbb{R}}`))
  const text = (s: string) => drawn(s).replace(/<[^>]*>/g, '')
  assert.match(text(tex`x_1, \ldots, x_n \in \R`), /…/)
  use({})
  // 缩写再多也画得出来
  assert.match(text(tex`\AA \BB \CCC \DDD \EEE \FFF \GGG \HHH`), /CCC.*HHH/)
  for (const s of [tex`\mypar{x} + \left( y`, tex`x} \\right) + \frac{a`, tex`\foo_{x`, tex`\begin{cases} a`]) assert.doesNotMatch(text(s), /\\[a-zA-Z]/, s)
})

test('公式在清单、方案和原处共用的 HTML 有读法，不多印一遍字', () => {
  use(macrosIn(String.raw`\newcommand{\half}{\frac{1}{2}}`))
  const html = drawn('\\half')
  assert.match(html, /role="math" aria-label="start fraction, 1, divided by, 2, end fraction"/)
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /fraction|half/)
  assert.match(drawn(String.raw`\text{a"<b> \& c}`), /aria-label="[^"]*&#34;[^"]*&#60;[^"]*&#62;[^"]*&#38;/)
  use({})
})

test('答复里的公式排出来，引用不露出名字，别的字照原样', () => {
  const flat = (x: any): string => (Array.isArray(x) ? x.map(flat).join('') : x?.props ? (x.props.dangerouslySetInnerHTML?.__html.replace(/<[^>]*>/g, '') ?? flat(x.props.children)) : (x ?? ''))
  const said = (text: string) => flat((Said as any).type({ text })).replace(/\u200b/g, '')
  assert.equal(said(String.raw`I cited \citep{oak2020} and \cref{sec:a} once.`), 'I cited … and … once.')
  assert.match(said('The bound $x^2$ costs $5 or $6.'), /^The bound x2 costs \$5 or \$6\.$/)
  assert.equal(said('Changed `\\cite{a}` only.'), 'Changed `\\cite{a}` only.')
  assert.equal(said(String.raw`It is 90\% of a\_b, or \$5 of \$6.`), 'It is 90% of a_b, or $5 of $6.')
})
