import { unnamed } from './i18n'
import type { Version } from './types'

// 一个版本可以在原地改几次。每一次都单独存成一个 Version，接着上一次，用 stays 标出；
// 界面上只算一个版本：以第一次的编号和名字称呼，内容是最近一次的。

type Node = Pick<Version, 'id' | 'parentId' | 'stays'> & Partial<Pick<Version, 'merged' | 'status'>>

/** 每一次的编号 → 它所在的版本从第一次到最近一次。只有一条线：同一次后面有两个时，先有的那个算，另一个自成一个版本。原稿不在原地改。 */
export function stepsOf<V extends Node>(versions: V[]): Map<string, V[]> {
  const ids = new Map(versions.map((v) => [v.id, v]))
  const next = new Map<string, V>()
  for (const v of versions) if (v.stays && v.parentId && ids.get(v.parentId)?.parentId && !next.has(v.parentId)) next.set(v.parentId, v)
  const later = new Set([...next.values()])
  const out = new Map<string, V[]>()
  for (const v of versions) {
    if (later.has(v)) continue
    const all: V[] = []
    for (let x: V | undefined = v; x; x = next.get(x.id)) (all.push(x), out.set(x.id, all))
  }
  return out
}

/** 版本列表里的各个版本：几次合成一个，状态是最近一次的，steps 是改过几次。behind 是它接的那几个版本，后来又在原地改过，它里面没有。 */
export function entire<V extends Node>(versions: V[]): (V & { steps?: number; behind?: string[] })[] {
  const of = stepsOf(versions)
  const first = (id: string) => of.get(id)?.[0].id ?? id
  return versions.flatMap((v) => {
    const all = of.get(v.id)!
    if (all[0] !== v) return []
    const from = [...(v.parentId ? [v.parentId] : []), ...(v.merged ?? [])]
    const behind = from.filter((id) => of.has(id) && of.get(id)!.at(-1)!.id !== id).map(first)
    if (all.length < 2 && !behind.length && from.every((id) => first(id) === id)) return [v]
    return [{ ...v, parentId: v.parentId && first(v.parentId), merged: v.merged?.map(first), status: all.at(-1)!.status, ...(all.length > 1 && { steps: all.length }), ...(behind.length && { behind }) }]
  })
}

/** 两台 Mac 各自在原地改过，或者旧版另存了一份：没有算进去的，从此自成一个版本。一个版本里的几次用同一个名字，旧版只给其中一次起过名时也算。 */
export function settle(versions: Version[]): void {
  for (const all of new Set(stepsOf(versions).values())) {
    const [first] = all
    if (first.stays) delete first.stays
    const name = unnamed(first.name) ? (all.findLast((v) => !unnamed(v.name)) ?? first).name : first.name
    for (const v of all) if (v.name !== name) v.name = name
  }
}
