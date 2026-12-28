import assert from 'node:assert/strict'
import { test } from 'node:test'
import { numbersIn } from '../src/main/numbers'

// 只用到读字的部分；同一个文件里的 PDF 查看器载入时要问浏览器，给它一个什么都答应的空壳
const shell: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : shell), apply: () => shell })
const shellWindow: any = { api: {} }
Object.assign(globalThis, { Worker: class {}, document: shell, window: new Proxy(shellWindow, { get: (t, k) => t[k] ?? shell }) })
const { TextIndex } = await import('../src/renderer/pdf')
const { Printed, borrowed, labelsOf, learn, lend } = await import('../src/renderer/references')
const { use } = await import('../src/renderer/formula')
const { macrosOf } = await import('../src/shared/macros')

/** 印好的一页，每行一段文字。 */
const leaf = (rows: string[]) => {
  const out = { text: '', item: [] as number[], at: [] as number[], items: [] as any[] }
  rows.forEach((str, id) => {
    out.items.push({ str, x: 0.1, y: (id + 1) / 50, w: str.length / 200, h: 0.0125, em: str.length / 2, font: 'body' })
    for (let k = 0; k < str.length; k++) out.item.push(id), out.at.push(k)
    out.text += str + '\n'
    out.item.push(-1)
    out.at.push(0)
  })
  return out
}
const index = (...rows: string[]) => new TextIndex([leaf(rows)])
const aux = (s: string) => numbersIn({ 'main.aux': Buffer.from(s, 'utf8').toString('latin1'), 'main.bbl': String.raw`\bibcite{no}{9}` })

test('从 .aux 读出标签与文献的编号', () => {
  const r = aux(String.raw`\relax
\bibcite{plain}{12}
\bibcite{smith}{{3}{2024{a}}{{Smith et~al.}}{{Smith, Jones, and Wu}}}
\newlabel{fig:a}{{5a}{7}{A \emph{small} caption}{figure.caption.4}{}}
\newlabel{fig:a@cref}{{[subfigure][1][5]5a}{[1][7][]7}}
\newlabel{sub@fig:a}{{a}{7}{}{}{}}
\newlabel{eq:one}{{2.1}{3}{}{equation.2.1}{}}
\newlabel{lost}{{??}{3}{}{}{}}`)!
  assert.deepEqual(r.cites, { plain: { n: '12' }, smith: { n: '3', by: 'Smith et~al.', year: '2024{a}' } })
  assert.equal(r.refs['fig:a'].n, '5a')
  assert.equal(r.refs['fig:a'].kind, 'figure')
  assert.equal(r.refs['fig:a'].page, '7')
  assert.equal(r.refs['eq:one'].n, '2.1')
  assert.ok(!('lost' in r.refs))
  assert.equal(numbersIn({ 'main.aux': String.raw`\relax` }), null)
})

const source = String.raw`\documentclass{article}\begin{document}
The scores rise with depth, as the left panel shows (see Fig.~\ref{fig:a}).
Our estimates agree with earlier work on the same river \citep{smith}.
The two bounds in \cref{eq:one} are tight for every choice of the weight.
Rain matters more than snow, in line with \citet{garcia}.
\end{document}`
const page = index(
  'The scores rise with depth, as the left panel shows (see Fig. 5a).',
  'Our estimates agree with earlier work on the same river (Smith et al., 2024a).',
  'The two bounds in Eq. (2.1) are tight for every choice of the weight.',
  'Rain matters more than snow, in line with García et al. (2019).'
)
const refs = String.raw`\newlabel{fig:a}{{5a}{7}{}{figure.caption.4}{}}
\newlabel{fig:b}{{6}{8}{}{figure.caption.5}{}}
\newlabel{eq:one}{{2.1}{3}{}{equation.2.1}{}}
\bibcite{smith}{{3}{2024a}{{Smith et~al.}}{{Smith, Jones, and Wu}}}
\bibcite{garcia}{{4}{2019}{{Garc\'ia et~al.}}{{Garc\'ia, Li, and Wu}}}
\bibcite{wu}{{5}{2021}{{Wu}}{{Wu}}}`

test('有编号时，引用印成什么照编号；论文里没有这样写过的，照它平常的样子排', () => {
  const p = new Printed(page, aux(refs), { 'main.tex': source })
  assert.equal(p.get('\\ref{fig:a}'), '5a')
  assert.equal(p.get('\\ref{fig:b}'), '6')
  assert.equal(p.get('\\eqref{eq:one}'), '(2.1)')
  assert.equal(p.get('\\cref{eq:one}'), 'Eq. (2.1)')
  assert.equal(p.get('\\citep{smith}'), '(Smith et al., 2024a)')
  assert.equal(p.get('\\citet{garcia}'), 'García et al. (2019)')
  assert.equal(p.get('\\citep{wu}'), '(Wu, 2021)')
  assert.equal(p.get('\\ref{nothing}'), undefined)
})

test('没有编号时从页面上读：句末的也读得到，不多带括号，带重音的作者不断开', () => {
  const p = new Printed(page, null, { 'main.tex': source })
  assert.equal(p.get('\\ref{fig:a}'), '5a')
  assert.equal(p.get('\\cref{eq:one}'), 'Eq. (2.1)')
  assert.equal(p.get('\\citep{smith}'), '(Smith et al., 2024a)')
  assert.equal(p.get('\\citet{garcia}'), 'García et al. (2019)')
  assert.equal(p.get('\\citep{wu}'), undefined)
})

test('引用照页面上印的样子写：同一个作者的几条、带着页码一类的，标点都不变；没有印过的也照这样写', () => {
  const page = index(
    'Two edits of the same kind were made to the network (Meng et al., 2022; 2023) in the spring.',
    'Such gates were first used to choose the heads (Hu et al., 2024a;b) of every layer in the model.',
    'Some authors disagree with this view (e.g., García, 2019; Park et al., 2017) for good reasons.'
  )
  const source = String.raw`\begin{document}
Two edits of the same kind were made to the network \citep{rome,memit} in the spring.

Such gates were first used to choose the heads \citep{moe,switch} of every layer in the model.

Some authors disagree with this view \citep[e.g.,][]{garcia,park} for good reasons.
\end{document}`
  const p = new Printed(page, aux(String.raw`\bibcite{rome}{{1}{2022}{{Meng et~al.}}{{}}}
\bibcite{memit}{{2}{2023}{{Meng et~al.}}{{}}}
\bibcite{moe}{{3}{2024{a}}{{Hu et~al.}}{{}}}
\bibcite{switch}{{4}{2024{b}}{{Hu et~al.}}{{}}}
\bibcite{garcia}{{5}{2019}{{Garc{\'\i }a}}{{}}}
\bibcite{park}{{6}{2017}{{Park et~al.}}{{}}}
\bibcite{old}{{7}{2015}{{Li and Garc{\'\i }a}}{{}}}
\bibcite{new}{{8}{2021}{{Li and Garc{\'\i }a}}{{}}}`), { 'main.tex': source })
  assert.equal(p.get('\\citep{rome,memit}'), '(Meng et al., 2022; 2023)')
  assert.equal(p.get('\\citep{moe,switch}'), '(Hu et al., 2024a;b)')
  assert.equal(p.get('\\citep[e.g.,][]{garcia,park}'), '(e.g., García, 2019; Park et al., 2017)')
  assert.equal(p.get('\\citep{old,new}'), '(Li and García, 2015; 2021)')
  assert.equal(p.get('\\citep{switch,moe}'), '(Hu et al., 2024b;a)')
  assert.equal(p.get('\\citep[p.~7]{old}'), '(Li and García, 2015, p. 7)')
})

test('.aux 里记的不是印出来的字（apacite、chicago、自己写的公式编号），或者根本没有记（biblatex）：照页面上的写，露不出命令', () => {
  const page = index(
    'The rivers of the north freeze early in the season (Smith, Jones, & Wu, 2024b) and thaw late.',
    'The survey by the agency covers every station (World Health Organization 2020) in the country.',
    'Several groups looked at how the ice moves Smith, Jones, and Wu 2024b; Li and Zhang 2021, but none measured it.',
    'The variant in (1′) is weaker than the first bound but easier to prove.',
    'Everything rests on the identity in (∗) and on nothing else at all.'
  )
  const source = String.raw`\begin{document}
The rivers of the north freeze early in the season \citep{smith} and thaw late.

The survey by the agency covers every station \cite{who} in the country.

Several groups looked at how the ice moves \cite{smithb,li}, but none measured it.

The variant in \eqref{eq:prime} is weaker than the first bound but easier to prove.

Everything rests on the identity in \eqref{eq:star} and on nothing else at all.
\end{document}`
  const p = new Printed(page, aux(String.raw`\bibcite{smith}{{7}{{\APACyear {2024}}{\APACexlab {{\BCnt {2}}}}}{{Smith\ \BOthers {.}}}{{Smith, Jones,{}\ \BBA  {} Wu}}}
\bibcite{who}{\citeauthoryear {{World Health Organization}}{{World Health Organization}}{2020}}
\newlabel{eq:star}{{{$\ast $}}{1}{}{AMS.1}{}}
\newlabel{eq:prime}{{{\ref {eq:plain}$'$}}{1}{}{AMS.3}{}}`), { 'main.tex': source })
  assert.equal(p.get('\\citep{smith}'), '(Smith, Jones, & Wu, 2024b)')
  assert.equal(p.get('\\cite{who}'), '(World Health Organization 2020)')
  assert.equal(p.get('\\cite{smithb,li}'), 'Smith, Jones, and Wu 2024b; Li and Zhang 2021')
  assert.equal(p.get('\\eqref{eq:prime}'), '(1′)')
  assert.equal(p.get('\\eqref{eq:star}'), '(∗)')
  assert.equal(p.get('\\citet{smith}'), undefined)
  assert.equal(p.get('\\ref{eq:prime}'), undefined)
})

test('PDF 比源码旧：另排一遍得来的编号和页面上印的对不上，就只看页面；对得上的照用', async () => {
  ;(globalThis as any).scheduler ??= { postTask: async (f: () => void) => f() }
  const source = String.raw`\begin{document}
We combine the bound in \eqref{eq:a} with the rate to find the volume.

The rate itself follows from \eqref{eq:b} after a short calculation.
\end{document}`
  const text = Promise.resolve(index('We combine the bound in (2) with the rate to find the volume.', 'The rate itself follows from (3) after a short calculation.'))
  const [right, later] = [2, 3].map((n) => aux(String.raw`\newlabel{eq:a}{{${n}}{1}{}{}{}}\newlabel{eq:b}{{${n + 1}}{1}{}{}{}}\newlabel{eq:c}{{${n + 2}}{1}{}{}{}}`.replaceAll('}\\newlabel', '}\n\\newlabel')))
  shellWindow.api.numbers = async (_: string, sha: string) => ({ texts: { 'main.tex': source }, numbers: { ...(sha === 'same' ? right : later), rebuilt: true } })
  for (const [sha, c] of [['same', '(4)'], ['older', undefined]] as const) {
    const file = { docId: 'd', sha, index: text } as any
    await learn(file)
    assert.deepEqual(['a', 'b', 'c'].map((k) => labelsOf(file).get(`\\eqref{eq:${k}}`)), ['(2)', '(3)', c])
  }
})

test('段首的引用不带上前面的标题', () => {
  const page = index('5 Empirical Results', 'Sec. 5.1 compares our model with the other generators on the same data.', 'Scaling is studied in Sec. 5.2 with far more data than before.')
  const source = String.raw`\begin{document}
\section{Empirical Results}

\secref{sec:sota} compares our model with the other generators on the same data.

Scaling is studied in \secref{sec:law} with far more data than before.
\end{document}`
  const numbers = aux(String.raw`\newlabel{sec:sota}{{5.1}{3}{}{subsection.5.1}{}}\newlabel{sec:law}{{5.2}{4}{}{subsection.5.2}{}}`)
  for (const known of [numbers, null]) assert.equal(new Printed(page, known, { 'main.tex': source }).get('\\secref{sec:sota}'), 'Sec. 5.1')
})

test('印的是标题的引用，照页面上的写，不换成编号', () => {
  const page = index('The sample is described in Empirical Results, together with the weights.', '3 Empirical Results')
  const source = String.raw`\begin{document}
The sample is described in \nameref{sec:results}, together with the weights.

\section{Empirical Results}\label{sec:results}
\end{document}`
  const p = new Printed(page, aux(String.raw`\newlabel{sec:results}{{3}{1}{Empirical Results}{section.3}{}}`), { 'main.tex': source })
  assert.equal(p.get('\\nameref{sec:results}'), 'Empirical Results')
  assert.equal(p.get('\\ref{sec:results}'), '3')
})

test('挨着的两个引用各是各的，不把词拆开；带着页码的引文没有括号、排成上标，或者 cleveref 不认得只印问号的，都照页面上的写', () => {
  const page = index(
    'We come back to theorem 1 once more at the very end.',
    'Look at ?? (H1)?? (H2) and compare them with the usual conditions.',
    'A careful derivation is given for small lakes in Li and Zhang 2021, Theorem 2.',
    'The rivers of the north freeze early in the season 1 and thaw late in the spring.',
    'A simpler argument can be found in the notes of the course 3 Theorem 2.',
    'All of this is explained on page 9 in more detail than here.'
  )
  const source = String.raw`\begin{document}
We come back to \namecref{thm:main} \labelcref{thm:main} once more at the very end.

Look at \cref{h:one,h:two} and compare them with the usual conditions.

A careful derivation is given for small lakes in \textcites[Theorem 2]{li}.

The rivers of the north freeze early in the season \cite{smith} and thaw late in the spring.

A simpler argument can be found in the notes of the course \cite[Theorem 2]{li}.

All of this is explained on \cpageref{thm:main} in more detail than here.
\end{document}`
  const numbers = aux(String.raw`\bibcite{smith}{{1}{2024}{{Smith et~al.}}{{}}}
\bibcite{li}{{3}{2021}{{Li and Zhang}}{{}}}
\newlabel{thm:main}{{1}{9}{}{theorem.1}{}}
\newlabel{h:one}{{{\textbf {(H1)}}}{1}{}{hypi.1}{}}
\newlabel{h:two}{{{\textbf {(H2)}}}{1}{}{hypi.2}{}}`)
  const p = new Printed(page, numbers, { 'main.tex': source })
  assert.equal(p.get('\\namecref{thm:main}'), 'theorem')
  assert.equal(p.get('\\labelcref{thm:main}'), '1')
  assert.equal(p.get('\\cpageref{thm:main}'), 'page 9')
  assert.equal(p.get('\\cref{h:one,h:two}'), '?? (H1)?? (H2)')
  assert.equal(p.get('\\cite[Theorem 2]{li}'), '3 Theorem 2')
  // biblatex 的 .aux 里没有编号
  assert.equal(new Printed(page, null, { 'main.tex': source }).get('\\textcites[Theorem 2]{li}'), 'Li and Zhang 2021, Theorem 2')
})

test('没有编号时，同一句短话说过两次，各读各那一页的', () => {
  const [snow, rain] = ['Deep snow keeps the soil of the northern valleys warm all winter.', 'Heavy rain fills the small lakes along the southern border every spring.']
  const pages = new TextIndex([[snow, 'Now from (3) we see that'], ...Array(6).fill(['Nothing of note.']), [rain, 'Now from (8) we see that']].map(leaf))
  const p = new Printed(pages, null, { 'main.tex': ['\\begin{document}', snow, 'Now from \\eqref{eq:snow} we see that', 'Nothing of note. '.repeat(90), rain, 'Now from \\eqref{eq:rain} we see that', '\\end{document}'].join('\n\n') })
  assert.deepEqual(['snow', 'rain'].map((k) => p.get(`\\eqref{eq:${k}}`)), ['(3)', '(8)'])
})

test('论文用自己的命令写引用的，也从页面上读', () => {
  const source = String.raw`\newcommand{\fig}[1]{\hyperref[fig:#1]{Figure~\ref*{fig:#1}}}
\begin{document}
The cost of every step is listed in \fig{cost} for three sizes.
\end{document}`
  use(macrosOf({ 'main.tex': source }))
  const p = new Printed(index('The cost of every step is listed in Figure 8 for three sizes.'), null, { 'main.tex': source })
  assert.equal(p.get('\\ref*{fig:cost}'), '8')
  use({})
})

test('新加的引用照新版的编号，旧稿上已有的不变', async () => {
  const now = refs.replace('{{5a}{7}', '{{7a}{9}').replaceAll('fig:b', 'fig:c')
  const seen: string[] = []
  shellWindow.api.numbers = async (_: string, sha: string) => (seen.push(sha), { texts: {}, numbers: aux(sha === 'old' ? refs : now) })
  const file = (sha: string) => ({ docId: 'd', sha, index: Promise.resolve(index('')) }) as any
  const [old, fresh] = [file('old'), file('new')]
  assert.equal(labelsOf(old).get('\\ref{fig:a}'), '…')
  await learn(old)
  assert.equal(labelsOf(old).get('\\ref{fig:a}'), '5a')
  await lend(['\\ref{fig:a}', '\\ref{fig:b}'], fresh, old)
  assert.deepEqual(seen, ['old'])
  await lend(['\\ref{fig:a}', '\\ref{fig:c}'], fresh, old)
  assert.deepEqual(seen, ['old', 'new'])
  assert.equal(labelsOf(old).get('\\ref{fig:a}'), '5a')
  assert.equal(labelsOf(old).get('\\ref{fig:c}'), '6')
  assert.deepEqual([borrowed(['\\ref{fig:a}'], old), borrowed(['\\ref{fig:a}', '\\ref{fig:c}'], old)], [false, true])
  assert.equal(labelsOf(fresh).get('\\ref{fig:a}'), '7a')
})
