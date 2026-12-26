import { numbered, series, tr } from './i18n'
import { common, lineage } from './merge'
import type { Version } from './types'

// 版本列表：哪些归成一组，每行放在哪条轨道上、怎么连线。

/** 各个版本，见 steps.ts 里的 entire：在原地改过几次的已经合成一个。 */
type Node = Pick<Version, 'id' | 'parentId' | 'merged' | 'status'> & Partial<Pick<Version, 'name' | 'starts'>> & { steps?: number; behind?: string[] }

/** 合并进来的各版和合并的结果归成一组：版本 → 这组的合并结果。原稿和共同的来源不在内。 */
export function merges(versions: Node[]): Map<string, string> {
  const all = versions as (Version & Node)[]
  const of = new Map<string, string>()
  for (const m of all) {
    // 合并好了才能接着在原地改
    if (!m.merged?.length || (m.status !== 'ready' && !m.steps) || !m.parentId || m.starts) continue
    const from = [m.parentId, ...m.merged].filter((id) => all.some((x) => x.id === id))
    if (from.length < 2) continue
    const before = lineage(all, common(all, from))
    const past = new Set(from.flatMap((id) => [...lineage(all, id)]).filter((id) => !before.has(id)))
    // 已经收在别处的合并里的，和后来又在原地改过、这里没有合进来的，连同来路都留在原处；里面自己合并过的，那一组一起收进来
    const left = new Set(versions.flatMap((v) => ((v.id === m.id || past.has(v.id)) && v.behind) || []))
    const away = new Set([...past].filter((id) => left.has(id) || (of.has(id) && !past.has(of.get(id)!))).flatMap((id) => [...lineage(all, id)]))
    const own = new Set([...past].filter((id) => !away.has(id)))
    for (const [id, head] of of) if (own.has(head)) own.add(id)
    // 和别处的合并互相交错时不收
    own.add(m.id)
    if (![...own].some((id) => away.has(id)) && !tangled(all, own, of)) for (const id of own) of.set(id, m.id)
  }
  return of
}

/** 收成一行以后，会不会既在另一组前面，又在它后面：沿来路往上走，遇到一组就从整组接着往上，走回自己就是。 */
function tangled(versions: Node[], own: Set<string>, of: Map<string, string>): boolean {
  const byId = new Map(versions.map((v) => [v.id, v]))
  const above = (id: string) => [byId.get(id)?.parentId, ...(byId.get(id)?.merged ?? [])].filter((x) => x != null)
  const seen = new Set<string>()
  const queue = [...own].flatMap(above).filter((id) => !own.has(id))
  for (const id of queue) {
    if (own.has(id)) return true
    if (seen.has(id)) continue
    seen.add(id)
    queue.push(...above(id))
    const head = of.get(id)
    if (head && !own.has(head)) for (const [x, h] of of) if (h === head) queue.push(x)
  }
  return false
}

/** 起过名字的，是特意留下的一版。 */
const named = (v: Node) => !!v.name && !numbered(v.name)

/** 能不能把 v 接在 p 后面算同一组：不算原稿，不跨过合并；失败的只能是最后一版，免得收起来看不见。 */
const fits = (p: Node | undefined, v: Node, of: Map<string, string>) =>
  !!p?.parentId && p.status !== 'failed' && !v.behind?.includes(p.id) && !p.merged?.length && !v.merged?.length && !of.has(p.id) && !of.has(v.id)

/** 版本 → 同一组里接着它的那一版。默认是由它改出的第一版；它起过名字，或那一版另起了一组时没有。 */
function follows(versions: Node[], of = merges(versions)): Map<string, string> {
  const next = new Map<string, Node[]>()
  // 由较早的一次另外改出的不算接着它
  for (const v of versions) if (v.parentId && !v.behind?.includes(v.parentId)) next.set(v.parentId, [...(next.get(v.parentId) ?? []), v])
  const out = new Map<string, string>()
  for (const p of versions) {
    const all = next.get(p.id) ?? []
    const v = all.find((x) => x.starts === false) ?? (named(p) || all[0]?.starts ? undefined : all[0])
    if (v && fits(p, v, of)) out.set(p.id, v.id)
  }
  return out
}

/** 前后相接的几次小修改归成一组，合并和合并前的各版归成一组，单独的自成一组。 */
export function rounds<V extends Node>(versions: V[]): V[][] {
  const of = merges(versions)
  const next = follows(versions, of)
  const own = new Map<string, V[]>()
  const all: V[][] = []
  for (const v of versions) {
    const at = of.get(v.id) ?? (v.parentId && next.get(v.parentId) === v.id ? v.parentId : v.id)
    const round = own.get(at) ?? []
    if (!round.length) all.push(round)
    round.push(v)
    own.set(at, round).set(v.id, round)
  }
  // 按各组第一版的先后；要接在另一组后面的，等那一组先排
  const out = new Set<V[]>()
  const busy = new Set<V[]>()
  const place = (round: V[]) => {
    if (out.has(round) || busy.has(round)) return
    busy.add(round)
    for (const v of round) for (const id of [v.parentId, ...(v.merged ?? [])]) if (id && own.has(id)) place(own.get(id)!)
    out.add(round)
  }
  all.forEach(place)
  return [...out]
}

/** 一组以谁称呼：合并的是结果那一版，其余是第一版，这样再接着改也不变。 */
export const keyOf = (round: Node[]): string => (round.at(-1)!.merged?.length ? round.at(-1)! : round[0]).id

/** 选中的几版在同一条线上时，这条线从头到尾的各版；不在时为空。 */
export function lineOf(versions: Node[], ids: string[]): string[] | null {
  const of = merges(versions)
  for (const id of ids) {
    const up: Node[] = []
    for (let v = versions.find((x) => x.id === id); v; v = versions.find((x) => x.id === v!.parentId)) up.push(v)
    const at = ids.map((x) => up.findIndex((v) => v.id === x))
    if (at.includes(-1)) continue
    const line = up.slice(0, Math.max(...at) + 1).reverse()
    const ok = line.length > 1 && line[0].parentId && line.every((v, i) => !i || fits(line[i - 1], v, of))
    return ok ? line.map((v) => v.id) : null
  }
  return null
}

/** 可以并入上一组：它自己是一组的开头，上级后面还没有接着别的；拆开过的合并也可以收回去。 */
export function joinable(versions: Node[], id: string): boolean {
  const v = versions.find((x) => x.id === id)
  if (v?.merged?.length) return !!v.starts && v.status === 'ready'
  const p = versions.find((x) => x.id === v?.parentId)
  const of = merges(versions)
  return !!v && fits(p, v, of) && !follows(versions, of).has(p!.id)
}

/** 把几版归成一组：各版的 starts 该是什么。 */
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

/** 几个版本合起来怎么写：连着的序号写成一段，起过名字的写名字。 */
export function called(names: string[]): string {
  const runs: number[][] = []
  const own: string[] = []
  for (const name of names) {
    const n = numbered(name)
    if (!n) own.push(name)
    else if (runs.at(-1)?.at(-1) === n - 1) runs.at(-1)!.push(n)
    else runs.push([n])
  }
  const all = series([...runs.map((r) => (r.length > 1 ? `${r[0]}–${r.at(-1)}` : `${r[0]}`)), ...own])
  return runs.length ? tr(`Versions ${all}`, `版本 ${all}`, `版本 ${all}`) : all
}

export type Row<V = Version> =
  /** within 是展开着的一组里的一版。 */
  | { kind: 'version'; v: V; within?: boolean }
  | { kind: 'round'; key: string; ids: string[]; open: boolean }

/** 列表里的各行。unfolded 是展开了的组，whole 是正合起来看的那一组。正在看组里前面的某一版时，这组总是展开的。 */
export function rowsOf<V extends Node>(versions: V[], current: string, unfolded: Set<string>, whole: string | null = null): Row<V>[] {
  return rounds(versions).flatMap((round): Row<V>[] => {
    if (round.length < 2) return round.map((v) => ({ kind: 'version', v }))
    const key = keyOf(round)
    const open = unfolded.has(key) || (whole !== key && round.slice(0, -1).some((v) => v.id === current))
    return [{ kind: 'round', key, ids: round.map((v) => v.id), open }, ...(open ? round.map((v) => ({ kind: 'version' as const, v, within: true })) : [])]
  })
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
  /** 上级后来又在原地改过，它里面没有：不接在上级的轨道上。 */
  const apart = (r: Row<Node>) => r.kind === 'version' && !!r.v.behind?.includes(r.v.parentId!)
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
    if (p !== undefined && !passed.has(p) && !apart(r)) {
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
