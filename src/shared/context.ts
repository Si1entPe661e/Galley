import { FLOAT, floatMacros, placesIn } from './floats'
import { FRAME, type Macros, expand, macrosOf } from './macros'
import { TABLE, tableArgs, tableSpans } from './tables'
import { DATED, DEFINES, INPUT, PAGE, PAGEBREAK, SETUP, code, commandsIn, ctable, group, inputFile, optionTitle, unverbed } from './tex'
import { applyEdits, plainTex, uncommented } from './text'
import type { Change } from './types'

interface Range { start: number; end: number }
type Kind = 'layout' | 'label' | 'comment' | 'float' | 'display' | 'drawing' | 'input' | 'item'
interface Scope extends Range { kind: Kind; source: SourceContext }

/** 只在看稿、试排时用，换方案时随修改一起复制，不写进记录。 */
const context = Symbol()
export const scopeOf = (c: Change) => (c as Change & { [context]?: Scope })[context]

export function changesItems(c: Change) {
  const items = (s: string) => uncommented(s).match(/\\item\b/g)?.length ?? 0
  const before = items(c.original)
  return c.candidates.some((s) => items(s) !== before)
}

const DISPLAY = /^(?:equation|align|alignat|gather|multline|eqnarray|flalign|displaymath|cases|split|aligned|alignedat|gathered)\*?$/
const TOKEN = /\\(begin|end)\s*\{([^{}]+)\}|\\[a-zA-Z@]+\*?|\\[^]|\$\$?|\n[ \t]*\n/g
const SIZE = /^\\(?:includegraphics|resizebox|scalebox|adjustbox|definecolor|fontsize)\*?$/

interface Block extends Range { kind: Kind; name?: string }
const covers = (a: Range, b: Range) => a.start <= b.start && a.end >= b.end
const order = (a: Range, b: Range) => a.start - b.start || b.end - a.end

/** 连在命令后面的选项和参数，缩放命令不含最后那组正文；参数够了，后面的括号就是正文。 */
function args(s: string, at: number, count: number) {
  let left = count
  do {
    const g = group(s, at, '[]') ?? (left-- > 0 ? group(s, at) : null)
    if (!g) break
    at = g.end
  } while (left || !count)
  return at
}

/** 同一份源码里的范围只配对一次，保留未展开时的起止。 */
function blocks(s: string, frames: Macros) {
  const open: Block[] = []
  const lists: { start?: number }[] = []
  const blocks: Block[] = []
  const settings: Range[] = []
  /** 选项里的题注是正文，不算设置。 */
  const set = (start: number, end: number) => {
    const title = optionTitle(s.slice(start, end))
    if (title) settings.push({ start, end: start + title.start }, { start: start + title.end, end })
    else settings.push({ start, end })
  }
  let inline = false
  for (const m of s.matchAll(TOKEN)) {
    const [cmd, start, end] = [m[0], m.index, m.index + m[0].length]
    // 挨着的两条行内公式中间也是 $$；空行处一定已经结束
    if (cmd[0] === '\n') inline = false
    if (cmd === '$') inline = !inline
    if (cmd[0] === '\n' || cmd === '$' || (cmd === '$$' && inline)) continue
    const token = frames[cmd.slice(1)]?.body ?? cmd
    const frame = token === cmd ? m : /\\(begin|end)\s*\{([^{}]+)\}/.exec(token)
    const name = frame?.[2] ?? (/^\\[[\]]$/.test(token) ? '[]' : token === '$$' ? '$$' : '')
    if (/^(?:itemize|enumerate|description)$/.test(name) || cmd === '\\item') {
      const list = lists.at(-1)
      if (frame?.[1] === 'begin') lists.push({})
      else if (list) {
        if (list.start !== undefined) blocks.push({ start: list.start, end: list.start + s.slice(list.start, start).trimEnd().length, kind: 'item' })
        if (cmd === '\\item') list.start = start
        else lists.pop()
      }
    } else if (name) {
      const kind = DISPLAY.test(name) || name === '[]' || name === '$$' ? 'display' : name === 'tikzpicture' ? 'drawing' : FLOAT.test(name) || TABLE.test(name) ? 'float' : null
      if (!kind) {
        if (m[1] === 'begin' && /^(?:minipage|subfigure|subtable)$/.test(name)) set(start, args(s, end, 1))
        continue
      }
      if (frame?.[1] === 'begin' || token === '\\[' || (token === '$$' && open.at(-1)?.name !== name)) {
        open.push({ kind, name, start, end })
        if (kind === 'float') {
          const count = TABLE.test(name) ? tableArgs(name) : name.startsWith('wrap') ? 2 : 0
          set(start, args(s, end, count))
        }
      } else if (open.at(-1)?.name === name) blocks.push({ ...open.pop()!, end })
    } else if (cmd === '\\ctable') {
      const t = ctable(s, start)
      if (t) {
        blocks.push({ start, end: t.end, kind: 'float' })
        set(start, t.notes.start)
      }
    } else if (SETUP.test(cmd) || SIZE.test(cmd) || PAGEBREAK.test(cmd) || cmd === '\\author' || cmd === '\\label') {
      const count = cmd === '\\author' || PAGEBREAK.test(cmd) ? 0 : /^\\(?:resizebox|setlength|setcounter|fontsize|markboth)/.test(cmd) ? 2 : cmd === '\\definecolor' ? 3 : 1
      const to = args(s, end, count)
      if (to === end || (cmd === '\\date' && DATED.test(s.slice(start, to)))) continue
      set(start, to)
      if (!SIZE.test(cmd)) blocks.push({ start, end: to, kind: cmd === '\\label' ? 'label' : 'layout' })
      if (cmd.startsWith('\\includegraphics')) blocks.push({ start, end: to, kind: 'float' })
    }
  }
  for (const { start, end, name, body } of commandsIn(s)) {
    // 正文里的命令也用来插入整段话；页眉等设置里的字才印在别处。
    if (!SETUP.test(name) && said(plainTex(body))) continue
    settings.push({ start, end })
    blocks.push({ start, end, kind: 'layout' })
  }
  for (const m of s.matchAll(INPUT)) blocks.push({ start: m.index, end: m.index + m[0].length, kind: 'input' })
  return { blocks: blocks.sort(order), settings }
}

/** 这几个字会印出来，设置和命令里的不算。 */
const prints = (s: string, word: string) => plainTex(blocks(s, {}).settings.reduce((t, r) => t.slice(0, r.start) + ' '.repeat(r.end - r.start) + t.slice(r.end), s)).includes(word)

const DEFINER = /^\\(?:(?:(?:re)?new|provide)[a-z]+|[egx]?def|let|(?:New|Renew|Provide|Declare)[A-Z]\w*)\*?$/
/** 参数里连着几个词，没有等号的，是一段话，不是设置；邮箱也印出来。 */
const SAID = /\p{L}{2,}\s+\p{L}{2,}|\p{Script=Han}|[\p{L}\d]@\p{L}/u
const said = (s: string) => SAID.test(s) && !s.includes('=')

/** 导言区里会印在标题页上的参数：标题、作者、日期，和其他命令里的一段话。定义和设置里的不印。 */
function front(s: string): Range[] {
  const out: Range[] = []
  for (let at = s.indexOf('\\'); at >= 0; at = s.indexOf('\\', at)) {
    const [cmd] = /^\\(?:[a-zA-Z@]+\*?|[^]?)/.exec(s.slice(at, at + 80))!
    at += cmd.length
    const dated = cmd === '\\date' && DATED.test(cmd + s.slice(at, group(s, at)?.end ?? at))
    const sets = !dated && (DEFINER.test(cmd) || DEFINES.test(cmd) || PAGE.test(cmd) || SETUP.test(cmd) || /^\\(?:pdf|[a-zA-Z]*name$)/.test(cmd))
    // 定义的名字和参数的写法：\def\name#1、\newcommand\name[1]
    if (DEFINER.test(cmd)) at += /^(?:\s*\\[a-zA-Z@]+)?[^\\{[]*/.exec(s.slice(at))![0].length
    for (let g; (g = group(s, at, '[]') ?? group(s, at)); at = g.end)
      if (!sets && s[g.start] === '{' && (/^\\(?:title|author|affil\w*|date)$/.test(cmd) || said(plainTex(s.slice(g.start, g.end))))) out.push(g)
  }
  return out
}

export interface Position {
  parts?: Position[]
  file: string
  start: number
  text: string
  /** 展开前的长度，查 SyncTeX 用。 */
  length: number
}

/** 一条排表的命令。 */
type Call = Required<ReturnType<typeof placesIn>[number]>

export class SourceContext {
  private files = new Map<string, string>()
  private index = new Map<string, ReturnType<typeof blocks> & { calls: Call[]; front: { end: number; printed: Range[] } }>()
  private preamble = new Set<string>()
  private frames: Macros
  private macros = new Map<string, ReturnType<typeof floatMacros>>()
  private all: ReturnType<typeof floatMacros>

  constructor(private main: string, private texts: Record<string, string>) {
    for (const [f, text] of Object.entries(texts)) {
      if (!/\.(?:tex|ltx|tikz|sty|cls)$/i.test(f)) continue
      const s = code(text)
      this.files.set(f, s)
      this.macros.set(f, floatMacros(s))
    }
    this.all = new Map([...this.macros.values()].flatMap((m) => [...m]))
    const own = macrosOf(texts)
    this.frames = Object.fromEntries(Object.entries(own).filter(([, m]) => !m.args && m.body.search(FRAME) >= 0))
    const visit = (file: string, text: string) => {
      for (const m of text.matchAll(INPUT)) {
        const f = inputFile(this.main, file, m, this.files)
        if (!f || this.preamble.has(f) || f === main) continue
        this.preamble.add(f)
        visit(f, this.files.get(f)!)
      }
    }
    const s = this.files.get(main)
    const begin = s && /\\begin\s*\{document\}/.exec(s)
    if (s && begin) visit(main, s.slice(0, begin.index))
  }

  attach(c: Change) {
    const { file, offset, original } = c
    const s = this.files.get(file)
    if (!s || this.texts[file].slice(offset, offset + original.length) !== original) return
    if ([original, ...c.candidates].every((t) => !uncommented(t).trim())) return
    const start = offset + original.length - original.trimStart().length
    const at = { start, end: Math.max(start, offset + original.trimEnd().length) }
    const set = (kind: Kind, r: Range = at) => {
      Object.assign(c, { [context]: { kind, start: Math.min(r.start, offset), end: Math.max(r.end, offset + original.length), source: this } })
    }
    // 注释里的几个字，什么都不印
    if (!s.slice(at.start, at.end).trim() && unverbed(this.texts[file]).slice(at.start, at.end).trim() && ![original, ...c.candidates].some((t) => t.includes('\n'))) return set('comment')
    const { blocks, settings, calls, front } = this.indexed(file, s)
    const around = blocks.filter((r) => covers(r, at) && at.start < r.end)
    const setup = around.find((r) => r.kind === 'label') ?? around.find((r) => r.kind === 'layout')
    if (at.end <= front.end) return front.printed.some((r) => r.start < at.end && at.start < r.end) ? undefined : set('layout', setup)
    const reads = [original, ...c.candidates].some((t) => t.search(INPUT) >= 0)
    // 图也会排在公式里，完整的一幅仍单独找。
    if (around.some((r) => r.kind === 'float' && covers(at, r) && s.startsWith('\\includegraphics', r.start))) {
      if (reads) set('input')
      return
    }
    const drawing = around.find((r) => r.kind === 'drawing')
    if (drawing) return set('drawing', drawing)
    const display = around.find((r) => r.kind === 'display')
    if (display) return set('display', display)
    const float = around.find((r) => r.kind === 'float')
    if (around.some((r) => r.kind === 'float' && covers(at, r))) {
      if (reads || !/^\\begin\b/.test(original.trimStart()) || [original, ...c.candidates].some((t) => t.split('\n').some((l) => PAGE.test(l)))) set('float')
      return
    }
    // 题注、单元格、完整的一行或一张子图仍只找它自己。
    if (float) {
      const part = settings.some((r) => r.start <= start && start < r.end) || calls.some((p) => covers(p, at) && !this.printed(file, p, at))
      if (part || (!plainTex(original).trim() && !/[&$]|\\\\/.test(original))) return set('float', float)
    }
    // 从末句接上一项时，旧稿和新稿都从原来的项目编号开始。
    const item = around.findLast((r) => r.kind === 'item')
    if (item && !/\\item\b/.test(original) && changesItems(c)) return set('item', item)
    if (setup) return set(setup.kind, setup)
    const input = around.find((r) => r.kind === 'input')
    if (input) return set('input', input)
    if (reads) return set('input')
  }

  private indexed(file: string, s: string) {
    const known = this.index.get(file)
    if (known) return known
    const index = blocks(s, this.frames)
    // 定义里找不到表和图的，整条命令仍照原来的样子找
    const calls = this.calls(file, s).filter((p) => {
      const body = this.opened(p.body, file)
      return tableSpans(body).length || /\\includegraphics\b|\\begin\s*\{tikzpicture\}/.test(body) || body.search(INPUT) >= 0
    })
    index.blocks.push(...calls.map(({ start, end }): Block => ({ kind: 'float', start, end })))
    index.blocks.sort(order)
    const end = this.preamble.has(file) ? s.length : s.search(/\\begin\s*\{document\}/)
    const all = { ...index, calls, front: { end, printed: front(s.slice(0, Math.max(0, end))) } }
    this.index.set(file, all)
    return all
  }

  /** 排表的命令里，印出来的参数照常改；当名字、当设置用的，要换整张表。 */
  private printed(file: string, p: Call, at: Range) {
    const n = p.args.findIndex((a) => covers(a, at))
    return n >= 0 && prints(this.opened(p.with(n, 'zqzq'), file), 'zqzq')
  }

  /** 排表的命令用在哪里；写在另一条的参数里的，随外面那条一起换。 */
  private calls(file: string, s: string): Call[] {
    if (!this.all.size) return []
    let last = 0
    return placesIn(s, new Map([...this.all, ...this.macros.get(file)!])).filter((p): p is Call => !!p.body && p.start >= last && !!(last = p.end))
  }

  /** 排表的命令换成定义，定义里用到的也换。 */
  private opened(text: string, file: string, depth = 0): string {
    if (depth < 6) for (const p of this.calls(file, code(text)).reverse()) text = text.slice(0, p.start) + this.opened(p.body, file, depth + 1) + text.slice(p.end)
    return text
  }

  /** 将表格命令和读入的文件换成内容。整段就是一次读入时，行号也改用那个文件的。 */
  resolve(pos: Position, changes: Change[], trail: string[] = [], budget = { left: 128 }): Position {
    const { file } = pos
    if (trail.length >= 12 || trail.includes(file)) return pos
    let text = this.opened(expand(pos.text, this.frames), file)
    const inputs = [...code(text).matchAll(INPUT)]
    if (inputs.length) {
      const units = separate({ ...pos, text })
      if (units.length > 1) {
        const parts = units.map((p) => this.resolve(p, changes, trail, budget))
        return { ...pos, text: parts.map((p) => p.text).join('\n'), parts }
      }
    }
    for (const m of inputs.reverse()) {
      const f = inputFile(this.main, file, m, this.files)
      if (!f || f === file || trail.includes(f)) continue
      if (--budget.left < 0) return pos
      const sub = this.resolve(this.position(f, 0, this.texts[f].length, changes), changes, [...trail, file], budget)
      if (inputs.length === 1 && code(text).trim() === m[0]) return sub
      text = text.slice(0, m.index) + sub.text + text.slice(m.index + m[0].length)
    }
    return { ...pos, text }
  }

  position(file: string, from: number, end: number, changes: Change[]): Position {
    const on = changes.filter((c) => c.file === file && c.chosen >= 0)
    const start = from + on.filter((c) => c.offset < from).reduce((n, c) => n + c.candidates[c.chosen].length - c.original.length, 0)
    const inside = on.filter((c) => c.offset >= from && c.offset + c.original.length <= end)
    const text = applyEdits(this.texts[file].slice(from, end), inside.map((c) => ({ file, offset: c.offset - from, original: c.original, text: c.candidates[c.chosen] })))
    return { file, start, text, length: text.length }
  }
}

/** 只扩展显示的范围；写回、批注和选择方案仍按原来的修改。 */
export function focus(c: Change, chosen?: number, changes = [c]): Position {
  const scope = scopeOf(c)
  const text = chosen === undefined || chosen < 0 ? c.original : c.candidates[chosen]
  if (!scope) {
    const others = changes.filter((x) => x.file === c.file && x.offset < c.offset && x.chosen >= 0)
    const start = chosen === undefined ? c.offset : c.offset + others.reduce((n, x) => n + x.candidates[x.chosen].length - x.original.length, 0)
    return { file: c.file, start, text, length: text.length }
  }
  const edits = chosen === undefined ? [] : changes.map((x) => x.id === c.id ? { ...c, chosen } : x)
  const pos = scope.source.position(c.file, scope.start, scope.end, edits)
  return scope.kind === 'layout' ? pos : scope.source.resolve(pos, edits)
}

/** 几个浮动体可能分在不同的页或栏，不能让找到的第一张表代替其余的图。 */
export function separate(pos: Position): Position[] {
  if (pos.parts) return pos.parts.flatMap(separate)
  if (!/\\(?:includegraphics|begin\s*\{(?:\w*figure|tikzpicture)\b)/.test(pos.text) && pos.text.search(INPUT) < 0) return [pos]
  const s = code(pos.text)
  const parts: Position[] = []
  let at = 0
  for (const r of blocks(s, {}).blocks) {
    if (r.start < at || !['float', 'input', 'drawing'].includes(r.kind)) continue
    if (s.slice(at, r.start).trim()) return [pos]
    parts.push({ file: pos.file, start: pos.start + r.start, text: pos.text.slice(r.start, r.end), length: r.end - r.start })
    at = r.end
  }
  return parts.length > 1 && !s.slice(at).trim() ? parts : [pos]
}

/** 只删了设置或公式里的一小段时，换新版的整块，不能把整块划掉。 */
export function fragment(c: Change) {
  const scope = scopeOf(c)
  return !!scope && scope.kind !== 'layout' && (scope.start < c.offset || scope.end > c.offset + c.original.length)
}
