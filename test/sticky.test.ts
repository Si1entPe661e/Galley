import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editPrompt } from '../src/main/prompt'
import { PROMPTS } from '../src/shared/prompts'
import { HERE, type Line, around, follow, linesOf, quoted, stick, textRects } from '../src/shared/sticky'
import type { Annotation } from '../src/shared/types'

const SIZE: [number, number] = [600, 800]
/** 一栏文字：每行 12pt 高，行距 16pt。 */
const column = (texts: string[], x0 = 0.15, x1 = 0.85, top = 0.1): Line[] => texts.map((text, i) => ({ text, x0, x1, y0: top + i * 0.02, y1: top + i * 0.02 + 0.015 }))
const lines = column(['First line of text here', 'Second line goes on', 'Third line follows it', 'Fourth line ends', 'Fifth line is new', 'Sixth line again', 'Seventh and last'])

test('零散的文字连成行：同一行的相连，换行与另一栏分开', () => {
  const at = (str: string, x: number, y: number, w = 0.1) => ({ str, x, y, w, h: 0.015 })
  const out = linesOf([at('Airport', 0.1, 0.1), at(' ', 0.2, 0.1, 0.005), at('noise', 0.21, 0.1), at('next', 0.1, 0.12), at('中文', 0.5, 0.1), at('相连', 0.6, 0.101), at('—', 0.7, 0.2)])
  assert.deepEqual(out.map((l) => l.text), ['Airport noise', 'next', '中文相连'])
})

test('便签记住旁边那一行和前后几行；在页边、行间、末尾各不相同', () => {
  const margin = stick(lines, 2, SIZE, 0.93, lines[2].y0 + 0.008)
  assert.equal(quoted({ kind: 'note', ...margin }), 'Third line follows it')
  assert.deepEqual([margin.spot!.beside, margin.rects.length, margin.rects[1].y], [true, 2, lines[2].y0])
  assert.match(around(margin), new RegExp(`Second line goes on\\n${HERE}\\nThird line`))
  // 行与行之间的窄缝仍算在旁边
  assert.ok(stick(lines, 2, SIZE, 0.93, lines[2].y1 + 0.002).spot!.beside)
  // 正文下面的空白
  const end = stick(lines, 2, SIZE, 0.5, 0.6)
  assert.equal(quoted({ kind: 'note', ...end }), 'Seventh and last')
  assert.ok(!end.spot!.beside && around(end).endsWith(`Seventh and last\n${HERE}`))
  // 整页没有文字
  const blank = stick([], 2, SIZE, 0.999, 0.999)
  assert.deepEqual([blank.quote, blank.rects.length], ['', 1])
  assert.ok(blank.rects[0].x + blank.rects[0].w <= 1 && blank.rects[0].y + blank.rects[0].h <= 1)
})

test('双栏：页边的便签跟着靠近它的那一栏', () => {
  const both = [...column(['left one is here', 'left two is here', 'left three is here', 'left four is here'], 0.1, 0.47), ...column(['right one is here', 'right two', 'right three is here', 'right four is here'], 0.53, 0.9)]
  both[5].x1 = 0.6
  assert.equal(quoted({ kind: 'note', ...stick(both, 1, SIZE, 0.95, both[5].y0 + 0.008) }), 'right two')
  assert.equal(quoted({ kind: 'note', ...stick(both, 1, SIZE, 0.05, both[1].y0 + 0.008) }), 'left two is here')
  assert.doesNotMatch(stick(both, 1, SIZE, 0.95, both[5].y0).quote, /left/)
})

test('重新排版后跟着旁边那一行；那一行改写了就找相邻的；都没有时留在原处', () => {
  const note = stick(lines, 1, SIZE, 0.93, lines[2].y0 + 0.008)
  const moved = (texts: string[], page = 3) => {
    const now = column(texts, 0.15, 0.85, 0.5)
    return follow(note, 5, (text) => {
      const l = now.find((x) => x.text === text)
      return l ? { page, x: l.x0, y: (l.y0 + l.y1) / 2 } : null
    }, () => now)
  }
  const [own, line] = moved(lines.map((l) => l.text))
  assert.deepEqual([own.page, line.page], [3, 3])
  assert.ok(Math.abs(own.y - line.y - (note.rects[0].y - note.rects[1].y)) < 1e-9 && Math.abs(line.y - 0.54) < 1e-9)
  // 第三行改写了：由第二行推算，仍在它下面一行
  const near = moved(['First line of text here', 'Second line goes on', 'Something else entirely', 'Fourth line ends'])
  assert.ok(Math.abs(near[0].y - own.y) < 0.004, `${near[0].y} ${own.y}`)
  assert.deepEqual(follow({ ...note, rects: note.rects.map((r) => ({ ...r, page: 9 })) }, 5, () => null, () => []), [{ ...note.rects[0], page: 5 }])
})

test('交给 Codex 时写明是便签、在哪儿、附近是什么；所选文字的写法不变', () => {
  const base = { id: 'a', pdf: null, pageSize: SIZE, draws: 1, createdAt: 1, submitted: true }
  const note = { ...base, kind: 'note', comment: '加一句样本期', ...stick(lines, 2, SIZE, 0.93, lines[2].y0) } as Annotation
  const text = { ...base, id: 'b', kind: 'text', quote: 'Fourth line', rects: [], comment: '删' } as Annotation
  const out = editPrompt({ 'main.tex': 'x' }, [note, { ...note, id: 'c', image: 'x', spot: { ...note.spot!, beside: false } }, text], [null, null, null], '', [])
  assert.match(out, /mark: yellow sticky note\nposition: next to the line after ⟦note⟧\nnearby text: First line of text here\nSecond line goes on\n⟦note⟧\nThird line/)
  assert.match(out, /region: attached image 1, with the place of the note circled in red\nposition: between the lines, at ⟦note⟧/)
  assert.match(out, /selected text: Fourth line\n/)
  assert.ok(PROMPTS.revisePrompt.text.includes(HERE))
  assert.deepEqual(textRects(note), [note.rects[1]])
})
