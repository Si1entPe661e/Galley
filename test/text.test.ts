import assert from 'node:assert/strict'
import { test } from 'node:test'
import { align, applyEdits, diff, joinAccents, locate, plainTex, restoreEscapes, words, settle } from '../src/shared/text'
import { spans } from '../src/shared/notes'

const toks = (s: string) => words(s).map((w) => w.t)

test('plainTex 保持长度并去掉标记', () => {
  const tex = 'We \\textbf{study} $\\beta=0.5$ in \\citet{a2004}. % note\nNext~line \\label{x} ends.'
  const p = plainTex(tex)
  assert.equal(p.length, tex.length)
  assert.deepEqual(toks(p), ['we', 'study', '0', '5', 'in', 'next', 'line', 'ends'])
})

test('PDF 里拆开的重音合回字母上', () => {
  assert.equal(joinAccents('Boes and N¨uesch, Fran¸cois, Garc´ıa, ˇSid´ak, Erd˝os, to ¨Ozg¨ur'), 'Boes and Nüesch, François, García, Šidák, Erdős, to Özgür')
  assert.equal(joinAccents('[Nelson, 2004]'), '[Nelson, 2004]')
})

test('align 在含公式碎片的正文里找到句子', () => {
  const hay = toks('Alpha beta gamma. The estimate of β it is 0 . 5 percent and it barely changes across columns. The estimate is small.')
  const m = align(toks('The estimate of is 0.5 percent and it barely changes across columns'), hay)!
  assert.equal(hay[m.start], 'the')
  assert.equal(hay[m.end - 1], 'columns')
  assert.ok(m.ratio > 0.95)
})

test('align 对不相干内容给出低分', () => {
  const m = align(toks('completely unrelated sentence regarding penguins'), toks('noise lowers prices of nearby homes'))
  assert.ok(!m || m.ratio < 0.3)
})

test('align 支持中文', () => {
  const hay = toks('机场对于城市来说是非常重要的，有很多人居住在附近。识别的主要困难在于噪声暴露并非随机分布。')
  const m = align(toks('识别的困难在于噪声暴露并非随机'), hay)!
  assert.equal(hay.slice(m.start, m.end).join(''), '识别的主要困难在于噪声暴露并非随机')
})

test('diff 能还原两侧文本', () => {
  const a = 'This paper look at what $x_1$ happens \\citep{a}.'
  const b = 'This paper studies what $x_2$ happens \\citep{a}.'
  const d = diff(a, b)
  assert.equal(d.filter((p) => p.kind !== 'del').map((p) => p.text).join(''), b)
  assert.equal(d.filter((p) => p.kind !== 'add').map((p) => p.text).join(''), a)
  assert.ok(d.some((p) => p.kind === 'add' && p.text === '$x_2$'))
})

test('locate 忽略换行差异，重复时按位置取近', () => {
  assert.deepEqual(locate('one two\nthree four', 'two three'), { offset: 4, text: 'two\nthree' })
  assert.equal(locate('aa b aa', 'aa'), null)
  assert.equal(locate('aa b aa', 'aa', 6)!.offset, 5)
})

test('applyEdits 与 restoreEscapes', () => {
  assert.equal(
    applyEdits('abcdef', [
      { file: '', offset: 1, original: 'b', text: 'XX' },
      { file: '', offset: 4, original: 'ef', text: '' }
    ]),
    'aXXcd'
  )
  assert.equal(restoreEscapes('a \textbf{b} \beta \frac12'), 'a \\textbf{b} \\beta \\frac12')
})

test('settle：小改动逐词标出，整句改写不逐字穿插', () => {
  const show = (a: string, b: string) => settle(diff(a, b)).map((p) => ({ same: '', del: '-', add: '+' })[p.kind] + p.text.trim())
  assert.deepEqual(show('样本缩减主要发生在两个环节。', '样本缩减集中发生在两个环节。'), ['样本缩减', '-主要', '+集中', '发生在两个环节。'])
  assert.deepEqual(show('全美4878条记录以已运行的单体设施为主，规划与在建项目合计约占三成。', '投运年份缺失是主要局限。'), ['-全美4878条记录以已运行的单体设施为主，规划与在建项目合计约占三成。', '+投运年份缺失是主要局限。'])
  assert.deepEqual(show('This paper look at prices.', 'This paper looks at prices.'), ['This paper', '-look', '+looks', 'at prices.'])
  assert.deepEqual(show('Airports matter.', 'Airports matter. They shape cities and prices.'), ['Airports matter.', '+They shape cities and prices.'])
})

test('分组的序号：三个以上相连的写成一段', () => {
  assert.equal(spans([]), '')
  assert.equal(spans([1, 2]), '1, 2')
  assert.equal(spans([1, 2, 3, 5, 7, 8]), '1–3, 5, 7, 8')
  assert.equal(spans([2, 9, 10, 11, 12]), '2, 9–12')
})
