import assert from 'node:assert/strict'
import { test } from 'node:test'
import { align, applyEdits, byRow, counterpart, diff, joinAccents, locate, matched, once, pieces, plainTex, rejoined, restoreEscapes, settle, words } from '../src/shared/text'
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

test('文中有好几处一样的词句：在另一份里找到的是同一处', () => {
  const part = (i: number) => `In sample ${i} the estimate for region ${i * 7} is robust to weather. The result holds for group ${i + 40} as well.`
  const table = 'Table 2 lists stations 11 12 13 14 15 16 and readings 21 22 23 24 25 26'
  const old = [part(1), part(2), table, part(3), part(4), part(5)]
  // 前面加了两段，表挪到最后，第四段改了几个字
  const fresh = [part(8), part(9), part(1), part(2), part(3), part(4).replace('is robust to weather', 'stays quite robust to bad weather'), part(5), table]
  const mark = (parts: string[]) => { const words = toks(parts.join(' ')); return { words, once: once(words) } }
  const [a, b] = [old, fresh].map(mark)
  /** 第 n 处 quote 从第几个词起。 */
  const nth = (words: string[], quote: string[], n: number) => words.flatMap((_, i) => (quote.every((w, k) => words[i + k] === w) ? [i] : []))[n]
  for (const text of ['robust', 'the result holds', 'the estimate for region']) for (const [i, j] of [[0, 2], [1, 3], [2, 4], [3, 5], [4, 6]]) {
    const quote = toks(text)
    const [from, to] = [nth(a.words, quote, i), nth(b.words, quote, j)]
    assert.equal(counterpart(quote, from, a, b)?.start, to, `第 ${i + 1} 处 ${text}`)
    assert.equal(counterpart(quote, to, b, a)?.start, from, `反过来：第 ${i + 1} 处 ${text}`)
  }
  // 前面紧挨着挪走的表，后面又改了一个字
  const c = mark(fresh.map((p) => p.replace('sample 3 the', 'sample 3 our')))
  assert.equal(counterpart(toks('in sample'), nth(a.words, toks('in sample'), 2), a, c)?.start, nth(c.words, toks('in sample'), 4))
  assert.equal(counterpart(['robust'], nth(a.words, ['robust'], 0), a, mark(['nothing in common here at all, though robust'])), null)
})

test('前面多了一张表，编号都往后挪：表题找到的仍是原来那张', () => {
  const titles = ['pre opening noise', 'house size', 'household income', 'distance to the runway']
  const part = (name: string) => `The next table splits the sample by ${name} and keeps every home that was sold at least twice in the ${name} data`
  const table = (n: number, name: string) => `Table ${n} Effect of the runway opening on log prices by ${name}`
  const [old, fresh] = [0, 1].map((more) => {
    const list = toks([...(more ? ['Table 1 Summary statistics of all homes'] : []), ...titles.flatMap((name, i) => [part(name), table(i + 1 + more, name)])].join(' '))
    return { words: list, once: once(list) }
  })
  titles.forEach((name, i) => {
    const [quote, there] = [toks(table(i + 1, name)), toks(table(i + 2, name))]
    const at = (list: string[], of: string[]) => list.findIndex((_, k) => of.every((w, n) => list[k + n] === w))
    assert.equal(counterpart(quote, at(old.words, quote), old, fresh)?.start, at(fresh.words, there), name)
  })
})

test('选中的一大段在另一份里断到下一页，中间隔着脚注：从头到尾都找到', () => {
  const part = (k: number, n: number) => Array.from({ length: n }, (_, i) => `w${k}x${i}`).join(' ')
  const quote = toks(part(2, 90))
  const mark = (text: string) => { const list = toks(text); return { words: list, once: once(list) } }
  const old = mark([part(1, 200), quote.join(' '), part(3, 200)].join(' '))
  for (const [cut, note] of [[45, 30], [70, 60], [20, 60]]) {
    const fresh = mark([part(8, 90), part(1, 200), quote.slice(0, cut).join(' '), part(9, note), quote.slice(cut).join(' '), part(3, 200)].join(' '))
    const hit = counterpart(quote, 200, old, fresh)!
    assert.deepEqual([hit.start, hit.end], [290, 290 + 90 + note], `断在第 ${cut} 个词`)
  }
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

test('restoreEscapes：源文件自己的 Tab 不动，漏写的反斜杠照样补上', () => {
  // 用 Tab 缩进
  assert.equal(restoreEscapes('We study it.\n\tThen we stop.', 'We study.\n\tThen we go.'), 'We study it.\n\tThen we stop.')
  assert.equal(restoreEscapes('\tThen \textbf{we} stop.', '\tThen we go.'), '\tThen \\textbf{we} stop.')
  assert.equal(restoreEscapes('\n\t\textit{we} stop.', '\n\tThen we go.'), '\n\t\\textit{we} stop.')
  // 原文开头没有 Tab，开头的就是命令
  assert.equal(restoreEscapes('\textbf{We} stop.', 'We go.'), '\\textbf{We} stop.')
  assert.equal(restoreEscapes('\there is', 'We go.'), '\\there is')
  // 用 Tab 分列
  assert.equal(restoreEscapes('a &\tb &\tnew \\\\', 'a &\tb &\told \\\\'), 'a &\tb &\tnew \\\\')
  assert.equal(restoreEscapes('a & \tau & \times', 'a & b'), 'a & \\tau & \\times')
  // 原文里本来就有的命令
  assert.equal(restoreEscapes('x\ty \thing', 'x\ty \\thing'), 'x\ty \\thing')
  // 几行都缩进的不是分列
  assert.equal(restoreEscapes('\tLet $f$ be a map.\n\tThen $X \to Y$ holds.', '\tLet $f$ be a map.\n\tThen $X$ holds.'), '\tLet $f$ be a map.\n\tThen $X \\to Y$ holds.')
  // 缩进后面的词和命令长得像
  for (const word of ['extensive', 'extends', 'external', 'extra', 'extremely', 'extinct']) assert.equal(restoreEscapes(`\tWe run\n\t${word} tests.`, '\tWe run\n\tmany tests.'), `\tWe run\n\t${word} tests.`)
  for (const word of ['extbf', 'extendash', 'extrightarrow', 'extrangle', 'extnormal']) assert.equal(restoreEscapes(`\tWe run\n\t${word} tests.`, '\tWe run\n\tmany tests.'), `\tWe run\n\\t${word} tests.`)
  assert.equal(restoreEscapes('\tone\n\tau two', '\tone\n\tau'), '\tone\n\tau two')
})

test('settle：小改动逐词标出，整句改写不逐字穿插', () => {
  const show = (a: string, b: string) => settle(diff(a, b)).map((p) => ({ same: '', del: '-', add: '+' })[p.kind] + p.text.trim())
  assert.deepEqual(show('样本缩减主要发生在两个环节。', '样本缩减集中发生在两个环节。'), ['样本缩减', '-主要', '+集中', '发生在两个环节。'])
  assert.deepEqual(show('全美4878条记录以已运行的单体设施为主，规划与在建项目合计约占三成。', '投运年份缺失是主要局限。'), ['-全美4878条记录以已运行的单体设施为主，规划与在建项目合计约占三成。', '+投运年份缺失是主要局限。'])
  assert.deepEqual(show('This paper look at prices.', 'This paper looks at prices.'), ['This paper', '-look', '+looks', 'at prices.'])
  assert.deepEqual(show('Airports matter.', 'Airports matter. They shape cities and prices.'), ['Airports matter.', '+They shape cities and prices.'])
})

test('数是一个词：小数、版本号、单位和分隔号不拆开', () => {
  const show = (a: string, b: string) => settle(diff(a, b)).filter((p) => p.kind !== 'same').map((p) => (p.kind === 'del' ? '-' : '+') + p.text.trim())
  assert.deepEqual(show('It improved by 0.115 at zero reviews.', 'It improved by 0.121 at zero reviews.'), ['-0.115', '+0.121'])
  assert.deepEqual(show('We train on 3.5T tokens with GPT-3.5.', 'We train on 3.7T tokens with GPT-4.1.'), ['-3.5T', '+3.7T', '-GPT-3.5.', '+GPT-4.1.'].map((s) => s.replace(/\.$/, '')))
  assert.deepEqual(show('A sample of 10,000 firms and 20{,}000 plants.', 'A sample of 12,000 firms and 21{,}000 plants.'), ['-10,000', '+12,000', '-20{,}000', '+21{,}000'])
  // 句末的句号、列举的逗号还是分开的
  assert.deepEqual(pieces('to 0.5, 1.0.'), ['to', ' ', '0.5', ',', ' ', '1.0', '.'])
})

test('公式里的空格不印出来，多写少写不算改过', () => {
  const same = (a: string, b: string) => diff(a, b).every((p) => p.kind === 'same')
  assert.ok(same('where $\\sigma(XW_\\theta)$ is the gate', 'where $ \\sigma ( X W_\\theta ) $ is the gate'))
  assert.ok(same('\\(a+b\\) holds', '\\( a + b \\) holds'))
  assert.ok(same('$\\alpha  x$', '$\\alpha x$'))
  // 隔开的命令、文字里的空格要印
  assert.ok(!same('$\\alpha x$', '$\\alphax$'))
  assert.ok(!same('$a \\text{if and only}$', '$a \\text{ifand only}$'))
  assert.ok(!same('$a\\ b$', '$ab$'))
})

test('只改了公式的，中间的字不跟着算改过', () => {
  const show = (a: string, b: string) => settle(diff(a, b)).filter((p) => p.kind !== 'same').map((p) => (p.kind === 'del' ? '-' : '+') + p.text.trim())
  assert.deepEqual(show('Hence $g(x)\\geq 0$ for all $x\\in X$.', 'Hence $g(\\ell)\\geq 0$ for all $\\ell\\in X$.'), ['-$g(x)\\geq 0$', '+$g(\\ell)\\geq 0$', '-$x\\in X$', '+$\\ell\\in X$'])
})

test('分组的序号：三个以上相连的写成一段', () => {
  assert.equal(spans([]), '')
  assert.equal(spans([1, 2]), '1, 2')
  assert.equal(spans([1, 2, 3, 5, 7, 8]), '1–3, 5, 7, 8')
  assert.equal(spans([2, 9, 10, 11, 12]), '2, 9–12')
})

test('加在句首的一句连成一片，不和后面相同的字对错', () => {
  const [a, b] = ['the remainder is small', 'we write it for the function the remainder is small'].map((x) => x.split(' '))
  assert.deepEqual(matched(a, b), [6, 7, 8, 9])
  // 别处不动
  assert.deepEqual(matched(['a', 'b', 'c'], ['a', 'x', 'b', 'c', 'y']), [0, 2, 3])
})

test('表格少了几行，去掉的是整行；一样的开头不和下一行对错', () => {
  const kept = (a: string[], b: string[]) => {
    const [x, y] = [a, b].map((rows) => rows.map((r) => r.split(' ')))
    const first = (rows: string[][]) => rows.flatMap((r) => r.map((_, i) => !i))
    const pair = byRow(x.flat(), y.flat(), first(x), first(y))
    let n = 0
    return x.map((r) => r.map(() => (pair[n++] < 0 ? '-' : '+')).join(''))
  }
  const [head, one, two, three] = ['model score', 'before 10 20', 'before 30 40', 'before 50 60']
  assert.deepEqual(kept([head, one, two, three], [head, one, three]), ['++', '+++', '---', '+++'])
  assert.deepEqual(kept([head, one, two, three], [head, three]), ['++', '---', '---', '+++'])
  assert.deepEqual(kept([head, one, three], [head, one, two, three]), ['++', '+++', '+++'])
  // 只改了一格、只多了一列的，还是逐字对
  assert.deepEqual(kept([head, one, two], [head, one, 'before 30 45']), ['++', '+++', '++-'])
  assert.deepEqual(kept([head, one, two], [`${head} rank`, `${one} 1`, `${two} 2`]), ['++', '+++', '+++'])
  assert.deepEqual(kept([], [head]), [])
  // 公式里多了一个和编号一样的数，末尾的还是编号
  assert.deepEqual(kept(['s x', '2', '2'], ['s x', '2']), ['++', '-', '+'])
  // 源码也一样
  const table = (...rows: string[]) => rows.map((r) => `Before & ${r} \\\\\n\\midrule\n`).join('')
  const struck = (a: string, b: string, rows: boolean) => diff(a, b, rows).filter((p) => p.kind !== 'same').map((p) => [p.kind, p.text.trim()])
  assert.deepEqual(struck(table('1.2 & 3', '4.1 & 2', '2.6 & 3'), table('1.2 & 3', '2.6 & 3'), true), [['del', 'Before & 4.1 & 2 \\\\\n\\midrule']])
  assert.deepEqual(struck(table('1.2 & 3'), table('1.2 & 5'), true), [['del', '3'], ['add', '5']])
})

test('带连字符的词断在行末，不算改过', () => {
  const same = (x: string, y: string) => {
    const [a, b] = [x.split(' '), y.split(' ')]
    return rejoined(a, b, matched(a, b)).map((s) => [...s])
  }
  assert.deepEqual(same('relative to maxscore it saves', 'relative to max score it saves'), [[2], [2, 3]])
  assert.deepEqual(same('the high est gain', 'as noted the highest gain'), [[1, 2], [3]])
  assert.deepEqual(same('a low score', 'a max score'), [[], []])
  // 翻页时断开的一个词，前后断的地方不同
  assert.deepEqual(same('the infor mation we have', 'the informa tion we now have'), [[1, 2], [1, 2]])
})
