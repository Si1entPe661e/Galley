import { type Area, type Formula, type Passage, SLOT, type Sentence, type Tex, sentencesIn, slot } from './passages'
import { align, plainTex, words } from './text'

// “修改后”沿用旧稿的版面，译文却要译改过的文字：把每处修改并进它所在的段落，再重新分句。

/** 公式在一段连着的文字里占的位置。 */
const HOLE = '\uE000'

export interface Rewrite {
  /** 是哪几处修改。 */
  ids: string[]
  was: string
  /** 为空时换成了新的截图（表格和图），上面的文字不译。 */
  now: string | null
  /** 不是 TeX。 */
  raw: boolean
  /** 原文在页面上的位置。 */
  at: Area[]
}

const ACCENTS: Record<string, string> = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307' }

const LETTERS: Record<string, string> = { ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ' }

/** TeX 源码印出来的文字，公式另外给出；labels 是交叉引用与引文印成了什么。 */
export function spoken(tex: string, labels?: Map<string, string>): { text: string; formulas: Tex[] } {
  const formulas: Tex[] = []
  const text = tex
    .replaceAll(HOLE, '')
    .replace(/(^|[^\\])%[^\n]*/g, '$1')
    .replace(/\\label\s*\{[^{}]*\}/g, '')
    .replace(/\\footnote\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, '')
    .replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\begin\{(equation|align|gather|multline|eqnarray|displaymath)\*?\}[\s\S]*?\\end\{\1\*?\}/g, ' ')
    .replace(/(?<!\\)\$((?:\\.|[^$\\])+)\$|\\\(([\s\S]*?)\\\)/g, (_, a, b) => (formulas.push({ tex: (a ?? b).trim() }), HOLE))
    // 公式拿出去以后才换，里面的换行不动
    .replace(/\\(?:textcolor|colorbox|color)\*?(?:\[[^\]]*\])?\s*\{[^{}]*\}/g, '')
    .replace(/\\\\\*?(?:\[[^\]]*\])?/g, ' ').replace(/\\-/g, '')
    .replace(/\\url\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:href|nocite)\s*\{[^{}]*\}/g, '')
    .replace(/\\[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}/g, (m) => labels?.get(m) ?? /\{([^{}]*)\}$/.exec(m)![1].replace(/\s*,\s*/g, ', '))
    .replace(/\\(?:begin|end|vspace|hspace|input|include|includegraphics|bibliography)\*?(?:\[[^\]]*\])*\{[^{}]*\}/g, ' ')
    .replace(/\\(["'`^~=.])\s*\{?\\?([a-zA-Z])\}?/g, (_, a, c) => (c + ACCENTS[a]).normalize('NFC'))
    .replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L|i|j)(?![a-zA-Z])(?:\{\}|\s+)?/g, (_, c) => LETTERS[c])
    .replace(/\\([%&$#_])/g, (_, c) => c)
    .replace(/\\l?dots\b/g, '…')
    .replace(/\\(?:[a-zA-Z]+\*?(?:\[[^\]]*\])?|[^a-zA-Z])/g, (m) => (/[a-zA-Z]/.test(m) ? '' : ' '))
    .replace(/``/g, '“').replace(/''/g, '”').replace(/---/g, '—').replace(/--/g, '–')
    .replace(/[{}]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ')
  return { text: text.trim(), formulas }
}

/** 印出来各成一段的地方：空行、条目、单独成行的公式。 */
const BREAK = /\n[ \t]*\n|\\item\b(?:\[[^\]]*\])?|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\begin\{(?:equation|align|gather|multline|eqnarray|displaymath)\*?\}[\s\S]*?\\end\{(?:equation|align|gather|multline|eqnarray|displaymath)\*?\}|\\(?:begin|end)\{[a-z]+\*?\}/

/** 改过的文字分到它压着的各段：和哪一段最像就归哪一段，先后不变。 */
function shares(now: { text: string; formulas: Tex[] }[], old: string[]): { text: string; formulas: Tex[] }[] {
  const out = old.map(() => ({ text: '', formulas: [] as Tex[] }))
  const own = old.map((t) => new Set(words(t).map((w) => w.t)))
  let at = 0
  now.forEach((q, j) => {
    const all = words(q.text).map((w) => w.t)
    const like = own.map((set, i) => (i < at || !all.length ? 0 : all.filter((t) => set.has(t)).length / Math.max(all.length, Math.min(set.size, 3 * all.length))))
    const best = like.indexOf(Math.max(...like))
    at = like[best] > 0.3 ? best : Math.max(at, now.length === old.length ? j : 0)
    out[at] = { text: `${out[at].text} ${q.text}`.trim(), formulas: [...out[at].formulas, ...q.formulas] }
  })
  return out
}

/** a 压着 b 里的文字。 */
const over = (a: Area[], b: Area[]) =>
  a.some((r) => b.some((q) => q.page === r.page && r.lines.some((l) => q.lines.some((k) => Math.min(l.y1, k.y1) - Math.max(l.y0, k.y0) > 0.4 * Math.min(l.y1 - l.y0, k.y1 - k.y0) && Math.min(l.x1, k.x1) - Math.max(l.x0, k.x0) > 0.002))))

export const covers = (s: Sentence, at: Area[]) => over(at, s.at)

interface Patch {
  s: number
  e: number
  text: string
  formulas: Tex[]
  ids: string[]
}

/** 一段连着的文字，和各句在里面的起止。 */
function joined(p: Passage) {
  const formulas: (Formula | Tex)[] = []
  let text = ''
  const from: [number, number][] = []
  for (const s of p.sentences) {
    if (text) text += ' '
    const start = text.length
    text += s.text.replace(SLOT, (_, n) => (formulas.push(s.formulas[n - 1]), HOLE))
    from.push([start, text.length])
  }
  return { text, formulas, from }
}

/** 原文在这段文字里的起止。 */
function spanOf(text: string, { was, raw }: Rewrite): [number, number] | null {
  const own = words(raw ? was : plainTex(was))
  const there = words(text)
  const hit = align(own.map((w) => w.t), there.map((w) => w.t))
  if (!hit || hit.ratio < 0.4 || hit.end <= hit.start) return null
  let [s, e] = [there[hit.start].s, there[hit.end - 1].e]
  const [lead, tail] = [was.slice(0, own[0].s), was.slice(own.at(-1)!.e)]
  if (/\$|\\\(/.test(lead)) s = text.slice(0, s).match(/\uE000[^\p{L}\p{N}\uE000]*$/u)?.index ?? s
  s -= /[“"'‘(（《「[]*$/.exec(text.slice(0, s))![0].length
  if (/\$|\\\)/.test(tail)) e += /^[^\p{L}\p{N}\uE000]*\uE000/u.exec(text.slice(e))?.[0].length ?? 0
  // 句尾的引文印出来是另外的字
  if (/\\[a-zA-Z]*(cite|ref)/.test(tail)) e += /^[^.!?。！？]{0,160}(?=[.!?。！？])/.exec(text.slice(e))?.[0].length ?? 0
  if (/[.,;:!?。，；：！？]/.test(tail)) e += /^\s*["'”’)\]）」』]*[.,;:!?。，；：！？]*["'”’)\]）」』]*/.exec(text.slice(e))![0].length
  return [s, e]
}

function splice(p: Passage, { text, formulas, from }: ReturnType<typeof joined>, patches: Patch[]): Passage {
  /** 新的一段由哪几截拼成：原来的文字，或换上的。 */
  const runs: { text: string; formulas: (Formula | Tex)[]; s: number; e: number; ids?: string[] }[] = []
  const holes = (s: number, e: number) => {
    const before = text.slice(0, s).split(HOLE).length - 1
    return formulas.slice(before, before + text.slice(s, e).split(HOLE).length - 1)
  }
  let at = 0
  for (const q of [...patches].sort((a, b) => a.s - b.s)) {
    if (q.s < at) continue
    runs.push({ text: text.slice(at, q.s), formulas: holes(at, q.s), s: at, e: q.s }, { text: q.text, formulas: q.formulas, s: q.s, e: q.e, ids: q.ids })
    at = q.e
  }
  runs.push({ text: text.slice(at), formulas: holes(at, text.length), s: at, e: text.length })
  const now = runs.map((r) => r.text).join('')
  const all = runs.flatMap((r) => r.formulas)
  const sentences = sentencesIn(now).map(([s, e]): Sentence => {
    const own: Sentence['formulas'] = []
    let k = now.slice(0, s).split(HOLE).length - 1
    const body = now.slice(s, e).replace(/\uE000/g, () => slot(own.push(all[k++])))
    const by: string[] = []
    const old = new Set<number>()
    let n = 0
    for (const r of runs) {
      const [a, b] = [Math.max(s, n), Math.min(e, n + r.text.length)]
      // 只删掉了句子里的几个词
      if (r.ids && !r.text && n >= s && n <= e && from.some(([p, q]) => p < r.e && q > r.s && (p < r.s || q > r.e))) by.push(...r.ids)
      if (a < b) {
        const [x, y] = r.ids ? [r.s, r.e] : [r.s + a - n, r.s + b - n]
        if (r.ids) by.push(...r.ids)
        from.forEach(([p, q], i) => p < y && q > x && old.add(i))
      }
      n += r.text.length
    }
    return { text: body.replace(/\s+/g, ' ').trim(), formulas: own, at: [...old].flatMap((i) => p.sentences[i].at), ...(by.length && { by }) }
  })
  // 整句删掉的没有留下文字，记着原来在哪两句之间
  const own = new Set(sentences.flatMap((s) => s.by ?? []))
  const cuts: NonNullable<Passage['cuts']> = []
  let n = 0
  for (const r of runs) {
    if (r.ids && !r.text.trim()) cuts.push(...r.ids.filter((id) => !own.has(id)).map((id) => ({ id, after: sentencesIn(now.slice(0, n)).length - 1 })))
    n += r.text.length
  }
  return { ...p, sentences: sentences.filter((s) => s.text), ...(cuts.length && { cuts }) }
}

/** 换上改过的文字；没有改动的段落还是原来那一个。labels 见 spoken。 */
export function revise(passages: Passage[], rewrites: Rewrite[], labels?: Map<string, string>): Passage[] {
  const patches = new Map<Passage, Patch[]>()
  const texts = new Map<Passage, ReturnType<typeof joined>>()
  const bare = new Set<Passage>()
  for (const r of rewrites) {
    const hit = passages.filter((p) => p.sentences.some((s) => covers(s, r.at)))
    if (!hit.length) continue
    const next = r.now
    if (next === null) {
      hit.forEach((p) => bare.add(p))
      continue
    }
    for (const p of hit) if (!texts.has(p)) texts.set(p, joined(p))
    const whole = hit.map((p) => texts.get(p)!.text)
    let span = spanOf(whole.join('\n'), r)
    if (!span) {
      // 对不上文字时，换掉它压着的几句
      const [first, last] = [hit[0], hit.at(-1)!]
      const at = (p: Passage, end: boolean) => texts.get(p)!.from[end ? p.sentences.findLastIndex((s) => covers(s, r.at)) : p.sentences.findIndex((s) => covers(s, r.at))]
      span = [at(first, false)[0], whole.slice(0, -1).reduce((n, t) => n + t.length + 1, 0) + at(last, true)[1]]
    }
    const now = r.raw ? { text: next.replace(/\s+/g, ' ').trim(), formulas: [] } : spoken(next, labels)
    let n = 0
    const parts = hit.flatMap((p, i) => {
      // 条目开头的圆点、标题的编号不在 TeX 里，留着；纯文字稿的修改里可能写着
      const mark = p.hang ? /^\S+\s+/ : p.kind === 'heading' ? /^(?:[\dA-Z]+(?:\.\d+)*[.)]?|[IVX]+\.)\s+(?=\S)/ : null
      const from = mark?.exec(whole[i])?.[0].length ?? 0
      const own = r.raw && from && now.text.startsWith(whole[i].slice(0, from))
      const [s, e] = [own && span[0] - n <= from ? 0 : Math.max(from, span[0] - n), Math.min(whole[i].length, span[1] - n)]
      n += whole[i].length + 1
      return s < e ? [{ p, s, e, from, text: whole[i].slice(s, e) }] : []
    })
    // 纯文字稿里标题与首句连成一句；前面整段没有改的，留在原处
    while (r.raw && parts.length > 1 && now.text.startsWith(`${parts[0].text} `)) now.text = now.text.slice(parts.shift()!.text.length + 1)
    const own = parts.length > 1 && !r.raw ? shares(next.split(BREAK).map((t) => spoken(t, labels)).filter((q) => q.text), parts.map((q) => q.text)) : [now]
    parts.forEach(({ p, s, e, from }, i) => {
      const q = own[i] ?? { text: '', formulas: [] }
      // 整条删掉的，圆点也不留
      patches.set(p, [...(patches.get(p) ?? []), { s: q.text || s > from ? s : 0, e, ids: r.ids, ...q }])
    })
  }
  if (!patches.size && !bare.size) return passages
  return passages.filter((p) => !bare.has(p)).map((p) => (patches.has(p) ? splice(p, texts.get(p)!, patches.get(p)!) : p))
}
