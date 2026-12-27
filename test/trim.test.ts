import assert from 'node:assert/strict'
import { test } from 'node:test'
import { plainTex, unset, words } from '../src/shared/text'
import { trimmed } from '../src/shared/trim'

const RESULT = '\\result[\\compact]{listings}{美国数据中心名录的构成与信息覆盖率}{各项占比均以4,878条记录为分母，分项占比因四舍五入可能不等于100\\%。满建功率包括计划扩建部分。2025至2030年为名录所列计划年份。}'
const opened = (title: string, note = '') => `\\par\\medskip\\noindent\\begin{minipage}{\\linewidth}\\centering
  \\captionof{table}{${title}}\\label{tab:listings}
  {\\compact\\linespread{1}\\selectfont\\tablistings\\par}%
  ${note}
\\end{minipage}\\par\\medskip`

test('命令换成了它的定义，印出来只少了表注：认得出删的是哪一段', () => {
  const [cut, ...rest] = trimmed(RESULT, opened('美国数据中心名录的构成与信息覆盖率'))!
  assert.equal(rest.length, 0)
  assert.equal(cut.text, '各项占比均以4,878条记录为分母，分项占比因四舍五入可能不等于100\\%。满建功率包括计划扩建部分。2025至2030年为名录所列计划年份。')
  assert.equal(RESULT.slice(cut.at, cut.at + cut.text.length), cut.text)
})

test('只删了注里的一句，别的句子留着', () => {
  const list = trimmed(RESULT, opened('美国数据中心名录的构成与信息覆盖率', '\\noteof{各项占比均以4,878条记录为分母，分项占比因四舍五入可能不等于100\\%。2025至2030年为名录所列计划年份。}'))!
  assert.deepEqual(list.map((x) => x.text), ['满建功率包括计划扩建部分。'])
})

test('还改了别的字，就不只是删除', () => {
  assert.equal(trimmed(RESULT, opened('美国数据中心名录')), null)
  assert.equal(trimmed(RESULT, opened('美国数据中心名录的构成与信息覆盖率', '\\noteof{占比以全部记录为分母。}')), null)
})

test('表里的格子少了，要看整张表', () => {
  const table = (rows: string) => `\\begin{table}\\caption{Prices}\\begin{tabular}{lr}${rows}\\end{tabular}\\end{table}`
  assert.equal(trimmed(table('Homes sold near the airport & 12 \\\\ Homes sold far from the airport & 30 \\\\'), table('Homes sold near the airport & 12 \\\\')), null)
})

test('英文的表注也一样；整处删掉的不归这里管', () => {
  const was = '\\begin{table}\\caption{Sale prices by year}\\input{tables/prices}\\fignote{Standard errors are clustered by neighborhood. Prices are in 2020 dollars.}\\end{table}'
  assert.deepEqual(trimmed(was, '\\begin{table}\\caption{Sale prices by year}\\input{tables/prices}\\end{table}')!.map((x) => x.text), ['Standard errors are clustered by neighborhood. Prices are in 2020 dollars.'])
  assert.deepEqual(trimmed(was, was.replace(' Prices are in 2020 dollars.', ''))!.map((x) => x.text), ['Prices are in 2020 dollars.'])
  assert.equal(trimmed(was, ''), null)
})

test('只管排版的命令不当作印出来的字', () => {
  assert.equal(unset('\\captionof{table}{标题}{\\small\\SetTblrInner{rowsep=2.5pt}\\linespread{1}\\selectfont 表}').replace(/\s+/g, ' '), ' {标题}{\\small \\selectfont 表}')
  assert.deepEqual(words(plainTex('\\captionof{table}{Prices}{\\SetTblrInner{rowsep=.65pt,colsep=1.65pt}\\linespread{1}\\tabprices}')).map((w) => w.t), ['prices'])
})
