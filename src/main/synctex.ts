// 读 SyncTeX：源码的每一行印在哪里。TeX 给每个框、每处空白都记着读到它时的那一行；空白前面的那几个字，也是这一行的。

interface Area {
  x0: number
  y0: number
  x1: number
  y1: number
}
/** 一块地方，单位 bp，从纸的左上角量。 */
export interface Box extends Area {
  page: number
}
/** 两处空白之间印着的一截，key 是后面那处空白记的行。 */
interface Run extends Area {
  key?: string
}
interface Node extends Box {
  /** 竖着排的。 */
  tall: boolean
  /** 文件编号和行：框排完时读到了哪里。 */
  key: string
  up: Node | null
  kids: Node[]
  runs: Run[]
  /** 上一处空白到了哪里。 */
  from: number
  /** 正在一截的中间，还没有遇到空白。 */
  open: boolean
  /** 自己的起点、宽、基线以上和以下，不算里面伸出去的。 */
  x: number
  y: number
  w: number
  h: number
  d: number
}
type Lines = Map<number, Box[]>

/** 每个源文件里，一行的字印在哪几处；ends 是到这一行才结束的那一段，它的各行。 */
export type Sync = Map<string, { lines: Lines; ends: Lines }>

const SP = 65781.76
/** 比这窄的不是词与词之间的空白，bp。 */
const SPACE = 1.2

const both = (a: Area, b: Area): Area => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) })
const NONE: Area = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
const outline = ({ x, y, w, h, d }: Pick<Node, 'x' | 'y' | 'w' | 'h' | 'd'>): Area => ({ x0: Math.min(x, x + w), y0: y - h, x1: Math.max(x, x + w), y1: y + d })

/** 字没有排到框的右边：一段的末行。 */
const short = (b: Node) => b.runs.length > 0 && b.from - b.runs.at(-1)!.x1 > SPACE

/** 框里多印了一点。 */
function ink(b: Node, a: Area) {
  if (b.open) Object.assign(b.runs.at(-1)!, both(b.runs.at(-1)!, a))
  else b.runs.push({ x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1 })
  b.open = true
  // 宽是零的框，里面的字照样印着
  Object.assign(b, both(b, a))
}

/** 缩放过的内容，里面记的是原来的大小：外面的框和它的高宽是同一个比例，照着缩放。 */
function resize(b: Node) {
  let k: Node | undefined = b.kids[0]
  if (b.tall || b.kids.length !== 1 || !(b.w > 0) || k.w) return
  while (k && !k.w) k = k.kids[0]
  const by = k ? b.w / k.w : 1
  if (!k || Math.abs(by - 1) < 0.002 || Math.abs(b.h + b.d - by * (k.h + k.d)) > 0.01 * (b.h + b.d)) return
  const scale = (a: Area) => Object.assign(a, { x0: b.x + (a.x0 - b.x) * by, x1: b.x + (a.x1 - b.x) * by, y0: b.y + (a.y0 - b.y) * by, y1: b.y + (a.y1 - b.y) * by })
  const all = (n: Node) => {
    for (const a of [n, ...n.runs]) scale(a)
    n.kids.forEach(all)
  }
  b.kids.forEach(all)
  Object.assign(b, outline(b), { runs: [outline(b)] })
}

export function parse(text: string): Sync {
  const [out, names]: [Sync, Map<string, string>] = [new Map(), new Map()]
  const put = (which: 'lines' | 'ends', key: string, page: number, { x0, y0, x1, y1 }: Area) => {
    const at = key.indexOf(',')
    const name = names.get(key.slice(0, at))
    if (name === undefined || x1 - x0 < 0.5 || y1 - y0 < 0.5) return
    let own = out.get(name)
    if (!own) out.set(name, (own = { lines: new Map(), ends: new Map() }))
    const line = Number(key.slice(at + 1))
    let boxes = own[which].get(line)
    if (!boxes) own[which].set(line, (boxes = []))
    boxes.push({ page, x0, y0, x1, y1 })
  }
  const ship = (root: Node) => {
    // 正文以外的页眉、页脚和两栏的外框，翻页时才排，记的都是那时读到的一行
    let body = root
    for (let next: Node | undefined = root; next?.key === root.key; ) {
      body = next
      next = body.kids.every((k) => k.key === root.key) ? body.kids.filter((k) => k.tall && k.h > 0.5 * body.h).sort((a, b) => b.h - a.h)[0] : undefined
    }
    const paged = (b: Node) => b.key === root.key && (b.y1 < body.y0 || b.y0 >= body.y1 || b.kids.some((k) => k.tall && k.h > 0.3 * body.h))
    const place = (b: Node, i = 0) => {
      b.kids.forEach(place)
      if (b.tall || paged(b)) return
      // 最后几个字后面的空白是分行时才加的，记着一段结束的地方；它们自己是哪一行的，要看前面和下一行的开头
      const [over, next] = [b.up?.kids[i - 1], b.up?.kids[i + 1]].map((k) => (b.up?.tall && k && !k.tall && k.key === b.key ? k : null))
      const last = b.runs.at(-1)
      const near = [b.runs.at(-2)?.key ?? (over && !short(over) ? over.runs.at(-2)?.key : undefined), !short(b) && next && next.runs.length > 1 ? next.runs[0].key : undefined].filter((k) => k !== undefined)
      const all = new Map<string, Area>()
      b.runs.forEach((r) => {
        for (const k of r !== last || (r.key && r.key !== b.key && !short(b)) ? [r.key!] : near.length ? near : [r.key ?? b.key]) all.set(k, both(all.get(k) ?? r, r))
      })
      for (const [k, a] of all) put('lines', k, b.page, a)
      if (!all.has(b.key)) put('ends', b.key, b.page, b)
    }
    place(root)
  }
  const head = (name: string) => Number(new RegExp(`^${name}:(-?[\\d.]+)`, 'm').exec(text)?.[1] ?? 0)
  const unit = ((head('Unit') || 1) * (head('Magnification') || 1000)) / 1000 / SP
  const [dx, dy] = [head('X Offset') * unit, head('Y Offset') * unit]
  // XeTeX 不记哪里印着字，只记空白：两处空白之间就是字
  const count = (re: RegExp) => text.match(re)?.length ?? 0
  const silent = count(/\ng.*(?=\ng)/g) > count(/\nx.*(?=\n[gk])/g)
  let [page, box, end] = [0, null as Node | null, 0]
  for (let at = 0; at < text.length; at = end + 1) {
    end = text.indexOf('\n', at)
    if (end < 0) end = text.length
    const kind = text[at]
    if (kind === '{') page = Number(text.slice(at + 1, end))
    else if (kind === 'I') {
      const m = /^Input:(\d+):(.*)$/.exec(text.slice(at, end))
      if (m) names.set(m[1], m[2])
    } else if (box && (kind === ']' || kind === ')')) {
      const done: Node = box
      resize(done)
      box = done.up
      box?.kids.push(done)
      if (!box) ship(done)
      else if (done.x1 > done.x0 && done.y1 > done.y0) ink(box, done)
    } else if ('[(xrgk'.includes(kind)) {
      const m = /^(\d+,\d+)(?:,-?\d+)?:(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/.exec(text.slice(at + 1, end))
      if (!m) continue
      const [x, y, w, h, d] = [Number(m[2]) * unit + dx, Number(m[3]) * unit + dy, Number(m[4] ?? 0) * unit, Number(m[5] ?? 0) * unit, Number(m[6] ?? 0) * unit]
      if (kind === '[' || kind === '(') box = { page, ...(kind === '[' ? NONE : outline({ x, y, w, h, d })), tall: kind === '[', key: m[1], up: box, kids: [], runs: [], from: x, open: false, x, y, w, h, d }
      else if (!box || box.tall) continue
      else if (kind === 'x') ink(box, { ...outline(box), x0: Math.min(box.from, x), x1: x })
      else if (kind === 'r') ink(box, outline({ x, y, w, h, d }))
      else if (kind === 'g' || Math.abs(w) > SPACE) {
        if (silent && !box.open && x - w - box.from > 3 * SPACE) ink(box, { ...outline(box), x0: box.from, x1: x - w })
        if (box.open) box.runs.at(-1)!.key = m[1]
        Object.assign(box, { open: false, from: x })
      }
    }
  }
  return out
}

/** 从第几行到第几行印在哪里。写在命令的参数里的几行自己没有记，都算在参数结束的那一行上，要往后找。 */
export function view(sync: Sync, names: string[], from: number, to: number): Box[] {
  const all = names.flatMap((n) => sync.get(n) ?? [])
  const at = (which: 'lines' | 'ends', a: number, b: number) => all.flatMap((f) => [...f[which]].flatMap(([line, boxes]) => (line >= a && line <= b ? boxes : [])))
  const found = at('lines', from, to)
  if (found.length) return found
  const next = Math.min(...all.flatMap((f) => [...f.lines.keys(), ...f.ends.keys()]).filter((l) => l >= from))
  return [...at('lines', next, next), ...at('ends', next, next)]
}
