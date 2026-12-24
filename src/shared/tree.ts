import { common, lineage } from './merge'
import type { Version } from './types'

// 版本列表：哪些收起来，剩下的每行放在哪条轨道上、怎么连线。

type Node = Pick<Version, 'id' | 'parentId' | 'merged' | 'status' | 'tucked'>

/** 收起来的版本：自己选了隐藏的，和已经合并进后面某一版的。原稿和还没改完的总在外面。 */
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
  return new Set(all.filter((v) => v.parentId && v.status !== 'writing' && v.status !== 'compiling' && v.status !== 'conflict' && (v.tucked ?? past.has(v.id))).map((v) => v.id))
}

export type Row<V = Version> = { kind: 'version'; v: V } | { kind: 'fold'; ids: string[]; /** 这一段里的全部版本。 */ run: string[]; open: boolean }

/** 相连的几个收成一行；正在看的那一版总在外面。unfolded 是展开了的。 */
export function rowsOf<V extends Node>(versions: V[], current: string, unfolded: Set<string>): Row<V>[] {
  const away = hidden(versions)
  const out: Row<V>[] = []
  for (let i = 0; i < versions.length; ) {
    if (!away.has(versions[i].id)) {
      out.push({ kind: 'version', v: versions[i++] })
      continue
    }
    let j = i
    while (j < versions.length && away.has(versions[j].id)) j++
    const part = versions.slice(i, j)
    const run = part.map((v) => v.id)
    i = j
    if (run.some((id) => unfolded.has(id))) {
      out.push({ kind: 'fold', ids: run, run, open: true }, ...part.map((v) => ({ kind: 'version' as const, v })))
      continue
    }
    for (const v of part) {
      const last = out.at(-1)
      if (v.id === current) out.push({ kind: 'version', v })
      else if (last?.kind === 'fold' && last.run === run) last.ids.push(v.id)
      else out.push({ kind: 'fold', ids: [v.id], run, open: false })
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
    if (r.kind === 'fold' && r.open) return void (chain[i] = -1)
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
