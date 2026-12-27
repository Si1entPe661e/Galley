import assert from 'node:assert/strict'
import { test } from 'node:test'
import { numbersIn } from '../src/main/numbers'

// 只用到读字的部分；同一个文件里的 PDF 查看器载入时要问浏览器，给它一个什么都答应的空壳
const shell: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : shell), apply: () => shell })
const shellWindow: any = { api: {} }
Object.assign(globalThis, { Worker: class {}, document: shell, window: new Proxy(shellWindow, { get: (t, k) => t[k] ?? shell }) })
const { TextIndex } = await import('../src/renderer/pdf')
const { Printed, labelsOf, learn, lend } = await import('../src/renderer/references')

/** 印好的一页，每行一段文字。 */
const index = (...rows: string[]) => {
  const out = { text: '', item: [] as number[], at: [] as number[], items: [] as any[] }
  rows.forEach((str, id) => {
    out.items.push({ str, x: 0.1, y: (id + 1) / 50, w: str.length / 200, h: 0.0125, em: str.length / 2, font: 'body' })
    for (let k = 0; k < str.length; k++) out.item.push(id), out.at.push(k)
    out.text += str + '\n'
    out.item.push(-1)
    out.at.push(0)
  })
  return new TextIndex([out])
}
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
  assert.equal(labelsOf(fresh).get('\\ref{fig:a}'), '7a')
})
