import assert from 'node:assert/strict'
import { test } from 'node:test'
import { numbersIn } from '../src/main/numbers'

// 只用到读字的部分；同一个文件里的 PDF 查看器载入时要问浏览器，给它一个什么都答应的空壳
const shell: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : shell), apply: () => shell })
const shellWindow: any = { api: {} }
Object.assign(globalThis, { Worker: class {}, document: shell, window: new Proxy(shellWindow, { get: (t, k) => t[k] ?? shell }) })
const { TextIndex } = await import('../src/renderer/pdf')
const { Printed, borrowed, labelsOf, learn, lend } = await import('../src/renderer/references')
const { optionLabels, render } = await import('../src/renderer/components/TexText')
const { sayings, runsOf, marked, none, addedIn } = await import('../src/renderer/marks')
const { sameLines } = await import('../src/renderer/proof')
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

test('引文写法改了，印法相同，原处不重排，新版上也没有添字', async () => {
  const texts = { 'main.tex': source.replace('\\citet{garcia}', '\\cite{garcia}') }
  shellWindow.api.numbers = async () => ({ texts, numbers: aux(refs) })
  const file = { docId: 'd', sha: 'v', index: Promise.resolve(page) } as any
  await learn(file)
  assert.equal(labelsOf(file).get('\\cite{garcia}'), 'García et al. (2019)')
  assert.equal(labelsOf(file).get('\\citet{garcia}'), 'García et al. (2019)')
  const original = 'Rain matters more than snow, in line with \\cite{garcia}.'
  const c = { file: 'main.tex', original, candidates: [original.replace('\\cite', '\\citet')], chosen: 0 } as any
  const at = page.findTex(original)!
  assert.ok(at.length)
  assert.deepEqual(await marked(c, file, at), none)
  assert.deepEqual(await addedIn(c, file, at), [])
})

test('行内公式、空格和展开命令写法不同，印出来相同，不挪开原行', async (t) => {
  t.after(() => use({}))
  use(macrosOf({ 'main.tex': '\\newcommand{\\study}{our study}' }))
  shellWindow.api.numbers = async () => null
  const ix = index('We use x in our study.')
  const file = { docId: 'd', sha: 'v', index: Promise.resolve(ix) } as any
  const text = 'We use $x$ in our study.'
  const at = ix.findTex(text)!
  for (const original of [text.replace('our ', 'our~'), text.replace('$x$', '\\(x\\)'), text.replace('our study', '\\study{}')]) {
    const c = { file: 'main.tex', original, candidates: [text], chosen: 0 } as any
    assert.deepEqual(await marked(c, file, at), none, original)
    assert.deepEqual(await addedIn(c, file, at), [], original)
  }
})

test('编号读不到时对两份 PDF，标点、字样、脚注和上下标不能漏', async () => {
  const line = 'As Lee (2024) observed.'
  const file = (s: string) => ({ index: Promise.resolve(index(s)) })
  const before = [{ page: 1, lines: [{ x0: 0, x1: 1, y0: 0, y1: 1 }] }]
  const f = { old: file(line), fresh: file(line), before, after: before, gone: [], added: [], text: { styled: new Set(), pair: { x: [0], y: [0], ids: ['c'], old: [], fresh: [] } } } as any
  const [a, b] = ['As \\cite{x} observed.', 'As \\citet{x} observed.']
  assert.ok(await sameLines(f, a, b))
  assert.ok(!await sameLines({ ...f, fresh: file('As Lee, 2024 observed.') }, a, b))
  assert.ok(!await sameLines({ ...f, added: before }, a, b))
  assert.ok(!await sameLines({ ...f, text: { ...f.text, styled: new Set([0]) } }, a, b))
  assert.ok(!await sameLines(f, a + '$x^2$', b + '$x_2$'))
  assert.ok(!await sameLines(f, a + '\\footnote{See p. 2.}', b + '\\footnote{See p. 3.}'))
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

test('论文重新定义了引用命令；定义没有生效时照 PDF 上的写', (t) => {
  t.after(() => use({}))
  const rows = ['We lower the loss in equation 1 with a small step on every example.', 'The size of the weights 𝑅 equation 2 is kept low over the whole run.', 'We call the case R Example 3 throughout this paper.']
  const source = String.raw`\def\autoref#1{Example~\ref{#1}}
\def\eqref#1{equation~\ref{#1}}
\begin{document}
We lower the loss in \eqref{eq:loss} with a small step on every example.

The size of the weights $R$ \eqref{eq:size} is kept low over the whole run.

We call the case $R$ \autoref{ex:case} throughout this paper.
\end{document}`
  const known = aux(['eq:loss', 'eq:size', 'ex:case', 'eq:new'].map((k, i) => String.raw`\newlabel{${k}}{{${i + 1}}{1}}`).join('\n'))
  use(macrosOf({ 'main.tex': source }))
  for (const numbers of [known, null]) {
    const p = new Printed(index(...rows), numbers, { 'main.tex': source })
    assert.deepEqual(['\\eqref{eq:loss}', '\\eqref{eq:size}', '\\autoref{ex:case}', '\\eqref{eq:new}'].map((r) => p.get(r)), ['equation 1', 'equation 2', 'Example 3', numbers ? 'equation 4' : undefined])
    const plain = new Printed(index(...rows.map((x) => x.replace(/equation (\d)/, '($1)'))), numbers, { 'main.tex': source })
    assert.deepEqual(['\\eqref{eq:loss}', '\\eqref{eq:size}'].map((r) => plain.get(r)), ['(1)', '(2)'])
  }
  use(macrosOf({ 'main.tex': String.raw`\let\plain\ref \renewcommand{\ref}[1]{(\plain{#1})}` }))
  assert.equal(new Printed(index('The curves in Figure (4) are flat.'), known, {}).get('\\ref{eq:new}'), '(4)')
})

test('方案换用论文定义的引用命令，原处和卡片都照已知的编号写，旧版也不露出代号', async (t) => {
  t.after(() => use({}))
  const texts = {
    'names.tex': String.raw`\renewcommand{\eqref}[1]{Eq.~(\ref{#1})}
\renewcommand{\autoref}[1]{Rule~\ref{#1}}`,
    'main.tex': String.raw`\begin{document}
The lower bound is given in formula \ref{a} and the upper bound in formula \ref{b}.
\end{document}`
  }
  use(macrosOf(texts))
  const page = index('The lower bound is given in formula 7 and the upper bound in formula 9.')
  const known = aux('\\newlabel{a}{{7}{1}}\n\\newlabel{b}{{9}{1}}')
  for (const numbers of [known, null]) {
    shellWindow.api.numbers = async () => ({ texts, numbers })
    const file = { docId: 'd', sha: 'v', index: Promise.resolve(page) } as any
    await learn(file)
    for (const [name, expected] of [['eqref', ['Eq. (7)', 'Eq. (9)']], ['autoref', ['Rule 7', 'Rule 9']]] as const) {
      const refs = ['a', 'b'].map((k) => `\\${name}{${k}}`)
      const candidates = refs.map((ref) => `See ${ref}.`)
      const labels = labelsOf(file)
      const options = optionLabels(candidates, new Map(refs.filter((r) => labels.has(r)).map((r) => [r, labels.get(r)!])))
      for (const [chosen, text] of candidates.entries()) {
        const want = `See ${expected[chosen]}.`
        assert.equal(render(text, options).join(''), want)
        assert.equal(runsOf(sayings({ candidates, chosen, original: 'See below.' } as any, file)).map((x) => x.text).join(''), want)
      }
    }
  }
})

test('宏包改了公式编号的样子：照页面上的；没有印过的也照这样写', () => {
  const source = String.raw`\begin{document}
We lower the loss in \eqref{eq:loss} with a small step on every example.

The size of the weights $R$ \eqref{eq:size} is kept low over the whole run.
\end{document}`
  const known = aux(['eq:loss', 'eq:size', 'eq:new'].map((k, i) => String.raw`\newlabel{${k}}{{${i + 1}}{1}{}{equation.${i + 1}}{}}`).join('\n'))
  for (const style of ['[1]', '⟨1⟩', 'eq. (1)']) {
    const page = index(`We lower the loss in ${style} with a small step on every example.`, `The size of the weights 𝑅 ${style.replace('1', '2')} is kept low over the whole run.`)
    const p = new Printed(page, known, { 'main.tex': source })
    assert.deepEqual(['loss', 'size', 'new'].map((k) => p.get(`\\eqref{eq:${k}}`)), ['1', '2', '3'].map((n) => style.replace('1', n)))
    assert.equal(new Printed(page, null, { 'main.tex': source }).get('\\eqref{eq:loss}'), style)
  }
  const tag = String.raw`\begin{document}
\begin{equation} a+b=c \label{one}\end{equation}
\begin{equation}\tag{\ref{one}$'$}\label{two} d+e=f \end{equation}
\end{document}`
  assert.equal(new Printed(index('a + b = c [1.1] d + e = f [1.1′]'), null, { 'main.tex': tag }).get('\\ref{one}'), '1.1')
})

test('公式旁边的子图编号，括号也照页面上的写', () => {
  const texts = { 'main.tex': String.raw`The second panel $R$ \subref{right} shows the width of the lake.` }
  const page = index('The second panel R (b) shows the width of the lake.')
  for (const numbers of [aux('\\newlabel{sub@right}{{b}{1}}'), null]) assert.equal(new Printed(page, numbers, texts).get('\\subref{right}'), '(b)')
})

test('旧版从页面上读出不同语言的连词，保留各条的括号和标点', () => {
  for (const [before, list, after, numbers] of [
    ['Les bornes des ', 'équations (1), (2a) et (2b)', ' sont exactes pour tous les poids.', ['1', '2a', '2b']],
    ['Wir vergleichen die ', 'Abbildungen 1, 2 und 3', ' für beide Gruppen.', ['1', '2', '3']],
    ['Las curvas de las ', 'figuras 1, 2 y 3', ' tienen la misma escala.', ['1', '2', '3']],
    ['各组数据如', '图1、2和3', '所示，差异明显。', ['1', '2', '3']]
  ] as const) {
    const ref = '\\cref{a,b,c}'
    const texts = { 'main.tex': before + ref + after }
    const known = aux(['a', 'b', 'c'].map((k, i) => String.raw`\newlabel{${k}}{{${numbers[i]}}{1}}`).join('\n'))
    for (const n of [null, known]) assert.equal(new Printed(index(before + list + after), n, texts).get(ref), list)
  }
})

test('几条之间的词不论是哪种语言', () => {
  const page = index('Les bornes des théorèmes 1 et 2 sont exactes pour tous les poids.', 'Les courbes de la figure 1 et tableau 1 montrent la même tendance.', 'Tout cela se trouve dans les sections 1 à 3 de cet article.', '(4)', 'Éq. (4) affirme que la rivière gèle en hiver.')
  const source = String.raw`\begin{document}
Les bornes des \cref{thm:a,thm:b} sont exactes pour tous les poids.

Les courbes de la \cref{fig:a,tab:a} montrent la même tendance.

Tout cela se trouve dans les \cref{sec:a,sec:b,sec:c} de cet article.

\cref{eq:a} affirme que la rivière gèle en hiver.
\end{document}`
  const known = aux(Object.entries({ 'thm:a': 1, 'thm:b': 2, 'fig:a': 1, 'tab:a': 1, 'sec:a': 1, 'sec:b': 2, 'sec:c': 3, 'sec:d': 4, 'eq:a': 4 }).map(([k, n]) => String.raw`\newlabel{${k}}{{${n}}{1}{}{${k.split(':')[0]}.${n}}{}}`).join('\n'))
  for (const numbers of [known, null]) {
    const p = new Printed(page, numbers, { 'main.tex': source })
    assert.deepEqual(['thm:a,thm:b', 'fig:a,tab:a', 'sec:a,sec:b,sec:c', 'eq:a'].map((k) => p.get(`\\cref{${k}}`)), ['théorèmes 1 et 2', 'figure 1 et tableau 1', 'sections 1 à 3', 'Éq. (4)'])
    if (numbers) assert.equal(p.get('\\cref{sec:b,sec:c,sec:d}'), 'sections 2 à 4')
  }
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
