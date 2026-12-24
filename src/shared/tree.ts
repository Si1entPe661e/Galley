import { numbered } from './i18n'
import { common, lineage } from './merge'
import type { Version } from './types'

// 版本列表：哪些归成一组，哪些收起来，剩下的每行放在哪条轨道上、怎么连线。

type Node = Pick<Version, 'id' | 'parentId' | 'merged' | 'status'> & Partial<Pick<Version, 'name' | 'starts'>>

/** 已经合并进后面某一版的，收起来。原稿和还没改完的总在外面。 */
export function hidden(versions: Node[]): Set<string> {
  const all = versions as Version[]
  const past = new Set<string>()
  for (const v of all) {
    if (!v.merged?.length || v.status !== 'ready' || !v.parentId) continue
    const from = [v.parentId, ...v.merged].filter((id) => all.some((x) => x.id === id))
    if (from.length < 2) continue
    const before = lineage(all, common(all, from))
    for (const id of from) for (const x of lineage(all, id)) if (!before.has(x)) past.add(x)
  }
  return new Set(all.filter((v) => v.parentId && past.has(v.id) && v.status !== 'writing' && v.status !== 'compiling' && v.status !== 'conflict').map((v) => v.id))
}

/** 起过名字的，是特意留下的一版。 */
const named = (v: Node) => !!v.name && !numbered(v.name)

/** 能不能把 v 接在 p 后面算同一组：不算原稿，不跨过合并；失败的只能是最后一版，免得收起来看不见。 */
const fits = (p: Node | undefined, v: Node, past: Set<string>) => !!p?.parentId && p.status !== 'failed' && !p.merged?.length && !v.merged?.length && past.has(p.id) === past.has(v.id)

/** 版本 → 同一组里接着它的那一版。默认是由它改出的第一版；它起过名字，或那一版另起了一组时没有。 */
function follows(versions: Node[]): Map<string, string> {
  const past = hidden(versions)
  const next = new Map<string, Node[]>()
  for (const v of versions) if (v.parentId) next.set(v.parentId, [...(next.get(v.parentId) ?? []), v])
  const out = new Map<string, string>()
  for (const p of versions) {
    const all = next.get(p.id) ?? []
    const v = all.find((x) => x.starts === false) ?? (named(p) || all[0]?.starts ? undefined : all[0])
    if (v && fits(p, v, past)) out.set(p.id, v.id)
  }
  return out
}

/** 前后相接的几次小修改归成一组；单独的自成一组。按各组第一版的先后排列。 */
export function rounds<V extends Node>(versions: V[]): V[][] {
  const next = follows(versions)
  const own = new Map<string, V[]>()
  const out: V[][] = []
  for (const v of versions) {
    const before = v.parentId && next.get(v.parentId) === v.id ? own.get(v.parentId) : undefined
    if (before) before.push(v)
    else out.push([v])
    own.set(v.id, before ?? out.at(-1)!)
  }
  return out
}

/** 选中的几版在同一条线上时，这条线从头到尾的各版；不在时为空。 */
export function lineOf(versions: Node[], ids: string[]): string[] | null {
  const past = hidden(versions)
  for (const id of ids) {
    const up: Node[] = []
    for (let v = versions.find((x) => x.id === id); v; v = versions.find((x) => x.id === v!.parentId)) up.push(v)
    const at = ids.map((x) => up.findIndex((v) => v.id === x))
    if (at.includes(-1)) continue
    const line = up.slice(0, Math.max(...at) + 1).reverse()
    const ok = line.length > 1 && line[0].parentId && line.every((v, i) => !i || fits(line[i - 1], v, past))
    return ok ? line.map((v) => v.id) : null
  }
  return null
}

/** 可以并入上一组：它自己是一组的开头，上级后面还没有接着别的。 */
export function joinable(versions: Node[], id: string): boolean {
  const v = versions.find((x) => x.id === id)
  const p = versions.find((x) => x.id === v?.parentId)
  return !!v && fits(p, v, hidden(versions)) && !follows(versions).has(p!.id)
}

/** 把几版折成一组：各版的 starts 该是什么。 */
export function folded(versions: Node[], line: string[]): Map<string, boolean | undefined> {
  const out = new Map<string, boolean | undefined>()
  const after = follows(versions).get(line.at(-1)!)
  for (const v of versions) {
    const i = line.indexOf(v.id)
    if (i >= 0) out.set(v.id, i === 0)
    else if (v.id === after) out.set(v.id, true)
    else if (v.starts === false && line.slice(0, -1).includes(v.parentId!)) out.set(v.id, undefined)
  }
  return out
}

/** 展开了的一组，记在 unfolded 里的样子。 */
export const roundKey = (first: string) => `+${first}`

export type Row<V = Version> =
  | { kind: 'version'; v: V }
  /** 合并进后面某一版的，收成一行；run 是这一段里的全部版本。 */
  | { kind: 'fold'; ids: string[]; run: string[]; open: boolean }
  /** 一组的标题。 */
  | { kind: 'round'; ids: string[]; open: boolean }

/** 列表里的各行。正在看的那一版总在外面；unfolded 是展开了的，whole 是正合起来看的那一组。 */
export function rowsOf<V extends Node>(versions: V[], current: string, unfolded: Set<string>, whole: string | null = null): Row<V>[] {
  const away = hidden(versions)
  const units = rounds(versions)
  const block = (unit: V[]): Row<V>[] => {
    const rows = unit.map((v) => ({ kind: 'version' as const, v }))
    if (unit.length < 2) return rows
    const [first, last] = [unit[0].id, unit.at(-1)!.id]
    const inside = whole !== first && unit.some((v) => v.id === current)
    const open = unfolded.has(roundKey(first)) || (inside && current !== last)
    return [{ kind: 'round', ids: unit.map((v) => v.id), open }, ...(open ? rows : inside ? rows.slice(-1) : [])]
  }
  const out: Row<V>[] = []
  for (let i = 0; i < units.length; ) {
    if (!away.has(units[i][0].id)) {
      out.push(...block(units[i++]))
      continue
    }
    let j = i
    while (j < units.length && away.has(units[j][0].id)) j++
    const part = units.slice(i, j)
    const run = part.flat().map((v) => v.id)
    i = j
    if (run.some((id) => unfolded.has(id))) {
      out.push({ kind: 'fold', ids: run, run, open: true }, ...part.flatMap(block))
      continue
    }
    for (const unit of part) {
      if (unit[0].id === whole) {
        out.push({ kind: 'round', ids: unit.map((v) => v.id), open: false })
        continue
      }
      for (const v of unit) {
        const last = out.at(-1)
        if (v.id === current) out.push({ kind: 'version', v })
        else if (last?.kind === 'fold' && last.run === run) last.ids.push(v.id)
        else out.push({ kind: 'fold', ids: [v.id], run, open: false })
      }
    }
  }
  return out
}

export interface Edge {
  /** 起止两行。 */
  from: number
  to: number
  /** 合并进来的，先沿原来的轨道往下。 */
  joins: boolean
  /** 原来的轨道上还有别的版本，要从旁边绕过。 */
  aside: boolean
  /** 连着哪些版本，用来判断是不是在当前版本的来路上。 */
  pairs: [string, string][]
}

/** 每行的轨道与连线。首个下级沿用上级的轨道，其余另开；用完的轨道让给后面的。 */
export function graph(versions: Node[], rows: Row<Node>[]): { lane: number[]; lanes: number; edges: Edge[] } {
  const row = new Map<string, number>()
  rows.forEach((r, i) => (r.kind === 'version' ? row.set(r.v.id, i) : r.open || r.ids.forEach((id) => row.set(id, i))))
  const edges = new Map<string, Edge>()
  const above: (number | undefined)[] = rows.map(() => undefined)
  const byId = new Map(versions.map((v) => [v.id, v]))
  const add = (a: string, b: string, joins: boolean) => {
    const [from, to] = [row.get(a), row.get(b)]
    if (from === undefined || to === undefined || from === to) return
    const key = `${from} ${to}`
    const e = edges.get(key) ?? { from, to, joins, aside: false, pairs: [] }
    e.pairs.push([a, b])
    edges.set(key, e)
  }
  for (const v of versions) {
    const [p, own] = [v.parentId ? row.get(v.parentId) : undefined, row.get(v.id)]
    if (own === undefined) continue
    // 收起来的一行可能接着几处，以最早的为主，其余像合并一样并入
    if (p !== undefined && p !== own) {
      const first = above[own] === undefined
      if (first) above[own] = p
      add(v.parentId!, v.id, !first && above[own] !== p)
    }
    if (!v.merged?.length) continue
    const before = v.parentId && byId.has(v.parentId) ? lineage(versions as Version[], v.parentId) : new Set<string>()
    for (const m of v.merged) if (!before.has(m)) add(m, v.id, true)
  }
  const list = [...edges.values()]
  // 同一轨道上前后相接的一串
  const chains: { rows: number[]; start: number; end: number }[] = []
  const chain: number[] = []
  const passed = new Set<number>()
  rows.forEach((r, i) => {
    if (r.kind !== 'version' && r.open) return void (chain[i] = -1)
    const p = above[i]
    if (p !== undefined && !passed.has(p)) {
      passed.add(p)
      chain[i] = chain[p]
      chains[chain[p]].rows.push(i)
    } else {
      chain[i] = chains.length
      chains.push({ rows: [i], start: p ?? i, end: i })
    }
  })
  for (const c of chains) c.end = Math.max(c.rows.at(-1)!, ...list.filter((e) => e.joins && c.rows.includes(e.from)).map((e) => e.to))
  const busy: number[] = []
  const at = chains.map((c) => {
    let k = busy.findIndex((end) => end < c.start)
    if (k < 0) k = busy.length
    busy[k] = c.end
    return k
  })
  for (const e of list) e.aside = e.joins && chains[chain[e.from]].rows.some((i) => i > e.from && i < e.to)
  return { lane: chain.map((c) => (c < 0 ? 0 : at[c])), lanes: Math.max(1, busy.length), edges: list }
}
