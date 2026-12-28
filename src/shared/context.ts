import { FLOAT, floatMacros, placesIn } from './floats'
import { FRAME, type Macros, expand, macrosOf } from './macros'
import { TABLE, tableArgs } from './tables'
import { INDIRECT, INPUT, PAGE, code, ctable, group, inputFile } from './tex'
import { applyEdits, plainTex, uncommented } from './text'
import type { Change } from './types'

interface Range { start: number; end: number }
type Kind = 'layout' | 'float' | 'display' | 'drawing' | 'input' | 'item'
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
const TOKEN = /\\(begin|end)\s*\{([^{}]+)\}|\\[a-zA-Z@]+\*?|\\[^]|\$\$/g
const SIZE = /^\\(?:includegraphics|resizebox|scalebox|adjustbox|definecolor|fontsize|[hv]space)\*?$/

interface Block extends Range { kind: Kind; name?: string }
const covers = (a: Range, b: Range) => a.start <= b.start && a.end >= b.end
const order = (a: Range, b: Range) => a.start - b.start || b.end - a.end

/** 连在命令后面的选项和参数，缩放命令不含最后那组正文。 */
function args(s: string, at: number, count: number) {
  for (;;) {
    const g = group(s, at, '[]') ?? (count-- > 0 && group(s, at))
    if (!g) return at
    at = g.end
  }
}

/** 同一份源码里的范围只配对一次，保留未展开时的起止。 */
function blocks(s: string, frames: Macros) {
  const open: Block[] = []
  const lists: { start?: number }[] = []
  const blocks: Block[] = []
  const settings: Range[] = []
  for (const m of s.matchAll(TOKEN)) {
    const [cmd, start, end] = [m[0], m.index, m.index + m[0].length]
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
        if (m[1] === 'begin' && /^(?:minipage|subfigure|subtable)$/.test(name)) settings.push({ start, end: args(s, end, 1) })
        continue
      }
      if (frame?.[1] === 'begin' || token === '\\[' || (token === '$$' && open.at(-1)?.name !== name)) {
        open.push({ kind, name, start, end })
        if (kind === 'float') {
          const count = TABLE.test(name) ? tableArgs(name) : name.startsWith('wrap') ? 2 : 0
          settings.push({ start, end: args(s, end, count) })
        }
      } else if (open.at(-1)?.name === name) blocks.push({ ...open.pop()!, end })
    } else if (cmd === '\\ctable') {
      const t = ctable(s, start)
      if (t) {
        blocks.push({ start, end: t.end, kind: 'float' })
        settings.push({ start, end: t.body.start })
      }
    } else if (PAGE.test(cmd) || INDIRECT.test(cmd) || /^\\(?:setlength|setcounter|hypersetup)\b/.test(cmd) || SIZE.test(cmd) || cmd === '\\author') {
      const count = cmd === '\\author' || cmd.endsWith('pagebreak') ? 0 : /^\\(?:resizebox|setlength|setcounter|fontsize|markboth)/.test(cmd) ? 2 : cmd === '\\definecolor' ? 3 : 1
      const to = args(s, end, count)
      if (to === end) continue
      settings.push({ start, end: to })
      if (!SIZE.test(cmd)) blocks.push({ start, end: to, kind: 'layout' })
      if (cmd.startsWith('\\includegraphics')) blocks.push({ start, end: to, kind: 'float' })
    }
  }
  for (const m of s.matchAll(INPUT)) blocks.push({ start: m.index, end: m.index + m[0].length, kind: 'input' })
  return { blocks: blocks.sort(order), settings }
}

export interface Position {
  parts?: Position[]
  file: string
  start: number
  text: string
  /** 展开前的长度，查 SyncTeX 用。 */
  length: number
}

export class SourceContext {
  private files = new Map<string, string>()
  private index = new Map<string, ReturnType<typeof blocks>>()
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
    const start = offset + original.length - original.trimStart().length
    const at = { start, end: Math.max(start, offset + original.trimEnd().length) }
    const set = (kind: Kind, r: Range = at) => {
      Object.assign(c, { [context]: { kind, start: Math.min(r.start, offset), end: Math.max(r.end, offset + original.length), source: this } })
    }
    let index = this.index.get(file)
    if (!index) {
      index = blocks(s, this.frames)
      const own = new Map([...this.all, ...this.macros.get(file)!])
      for (const p of placesIn(s, own)) if (p.body && /\\(?:begin|ctable|input|include)\b/.test(p.body)) {
        index.blocks.push({ kind: 'float', start: p.start, end: p.end })
        index.settings.push(p)
      }
      index.blocks.sort(order)
      this.index.set(file, index)
    }
    const around = index.blocks.filter((r) => covers(r, at) && at.start < r.end)
    const setup = around.find((r) => r.kind === 'layout')
    const begin = /\\begin\s*\{document\}/.exec(s)
    if (this.preamble.has(file) || (begin && at.end <= begin.index && !/^\\(?:title|author|affil\w*)\b/.test(original.trimStart()))) return set('layout', setup)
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
      const part = index.settings.some((r) => r.start <= start && start < r.end && !covers(at, float))
      if (part || (!plainTex(original).trim() && !/[&$]|\\\\/.test(original))) return set('float', float)
    }
    // 从末句接上一项时，旧稿和新稿都从原来的项目编号开始。
    const item = around.findLast((r) => r.kind === 'item')
    if (item && !/\\item\b/.test(original) && changesItems(c)) return set('item', item)
    if (setup) return set('layout', setup)
    const input = around.find((r) => r.kind === 'input')
    if (input) return set('input', input)
    if (reads) return set('input')
  }

  /** 将表格命令和读入的文件换成内容。整段就是一次读入时，行号也改用那个文件的。 */
  resolve(pos: Position, changes: Change[], trail: string[] = [], budget = { left: 128 }): Position {
    const { file } = pos
    if (trail.length >= 12 || trail.includes(file)) return pos
    let text = expand(pos.text, this.frames)
    if (this.all.size) {
      const calls = placesIn(code(text), new Map([...this.all, ...this.macros.get(file)!]))
      for (const p of calls.reverse()) if (p.body) text = text.slice(0, p.start) + p.body + text.slice(p.end)
    }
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
