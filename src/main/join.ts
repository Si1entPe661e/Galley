import { isDeepStrictEqual } from 'node:util'
import { interrupted, unnamed } from '../shared/i18n'
import { nextLetter, openGroups } from '../shared/notes'
import type { Annotation, Doc, Version } from '../shared/types'

// 几台 Mac 用同一个文件夹，各自改了同一篇论文的记录时，把两边做的合到一起。
// 只带过来一边有而另一边没有见过的，不取舍文字：两边都改了同一样东西时留这边的，那边的整份在备份里。

/** 当下的状态，和可以重新算出来的。stays 只会从有到没有，见 steps.ts 里的 settle。 */
const DERIVED = new Set(['seen', 'rolling', 'undo', 'redo', 'building', 'proofs', 'pdf', 'synctex', 'inputs', 'numbers', 'builds', 'knownErrors', 'buildError', 'late', 'stays'])
/** 做过的事是不是一样；次序和空着的字段不算。 */
const same = (...pair: unknown[]) => {
  const [a, b] = pair.map((x) => x && JSON.parse(JSON.stringify(x, (key, value) => (DERIVED.has(key) ? undefined : value))))
  return isDeepStrictEqual(a, b)
}
const everything = (doc?: Doc) => [...(doc?.versions ?? []), ...(doc?.trash ?? []).flatMap((t) => t.versions)]
/** 一个版本的内容，作为一个整体。批注、分组、名字和怎样归成一组另外算，当下的状态不算。 */
const body = ({ annotations, groups, name, starts, round, stays, undo, redo, building, proofs, ...rest }: Version): Partial<Version> => rest
/** 一条批注写了什么。提交了没有另外算：一边提交、另一边改写，不是改了同一样东西。 */
const said = ({ submitted, ...rest }: Annotation): Partial<Annotation> => rest

/** 停在半途的。别的 Mac 正在做的，这里打开时看到的也是这样，不是谁改过。 */
const unfinished = (v: Partial<Version>) => v.status === 'writing' || v.status === 'compiling' || interrupted(v.error)

/** 写下 a 时已经见过 b。没有记过次数的旧记录都当作见过。 */
export function saw(a: Doc, b: Doc): boolean {
  const last = b.saves?.at(-1)
  return !last || (a.saves?.find((s) => s.run === last.run)?.n ?? 0) >= last.n
}

/** b 里的批注、分组和版本，有的 a 里没有，或者不一样。 */
export function lacks(a: Doc, b: Doc): boolean {
  const there = new Map(everything(a).map((v) => [v.id, v]))
  const has = <T extends { id: string }>(list: T[] | undefined, x: T, of: (x: T) => unknown = (x) => x) => list?.some((y) => y.id === x.id && same(of(x), of(y)))
  return everything(b).some((v) => {
    const t = there.get(v.id)
    return !t || !v.annotations.every((x) => has(t.annotations, x, said)) || v.groups?.some((x) => !has(t.groups, x))
  })
}

/** b 是旧版写的，没有记过次数，看不出写 a 时见过它没有：a 里没有的、不一样的，不一定是删了改了。 */
export const unsure = (a: Doc, b: Doc) => !b.saves && lacks(a, b)

/** 只有原稿，还什么都没有做。 */
export const blank = ({ versions: [first, ...rest], trash }: Doc) => !rest.length && !trash?.length && !first.annotations.length && !first.groups?.length

/** 这几个版本里，有没有照这条批注现在的样子做的。 */
export const asked = (versions: Version[], a: Annotation) => versions.some((v) => v.request.some((r) => r.id === a.id && same(said(r), said(a))))

/** 从最近删除里放回一个版本，连同和它一起删掉的；上级也删掉了的，先放回上级。 */
export function putBack(doc: Doc, id: string | null): void {
  const t = doc.trash?.find((x) => x.versions.some((v) => v.id === id))
  if (!t) return
  const [first] = t.versions
  const above = () => doc.versions.find((v) => v.id === first.parentId)
  if (!above()) putBack(doc, first.parentId)
  const parent = above()
  if (!parent) return
  const rest = doc.trash!.filter((x) => x !== t)
  doc.trash = rest.length ? rest : undefined
  doc.versions = [...doc.versions, ...t.versions]
  for (const x of everything(doc)) {
    const was = t.links[x.id]
    if (was) x.merged = [...new Set([...was.filter((m) => doc.versions.some((v) => v.id === m)), ...(x.merged ?? [])])]
  }
  const sent = (a: Annotation) => !a.submitted && asked(t.versions, a)
  if (parent.annotations.some(sent)) parent.annotations = parent.annotations.map((a) => (sent(a) ? { ...a, submitted: true } : a))
  if (t.synced && doc.synced === parent.id) doc.synced = t.synced
}

/** 两边各自从文件夹收进来的同一份稿子，编号不同，按这边的算：那边接着它做的就都接得上。 */
function aligned(theirs: Doc, mine: Doc): Doc {
  const [here, there] = [mine, theirs].map((d) => new Set(everything(d).map((v) => v.id)))
  const twins = new Map<string, Version>()
  for (const t of theirs.versions) {
    if (t.origin !== 'import' || here.has(t.id)) continue
    const twin = mine.versions.find((m) => m.origin === 'import' && !there.has(m.id) && same(m.sources, t.sources) && (Object.keys(t.sources).length || m.pdf === t.pdf))
    if (twin) twins.set(t.id, twin)
  }
  const doc: Doc = JSON.parse(JSON.stringify(theirs), (_, x) => (typeof x === 'string' ? (twins.get(x)?.id ?? x) : x))
  for (const m of twins.values()) Object.assign(doc.versions.find((v) => v.id === m.id)!, body(m))
  return doc
}

/**
 * 把 theirs 合进 mine。就地改，正在进行的工作还拿着其中的版本；busy 是正在这里做的，不换成那边的。
 * was 是两边分开以前的那份，据此看出哪边改过、删过；没有时只添不减。
 * 返回添进来的版本，以及有没有哪样东西只留在那边。两边的原稿都不一样时合不了，返回空。
 */
export function join(mine: Doc, other: Doc, was?: Doc, busy: (v: Version) => boolean = () => false): { added: Version[]; left: boolean } | null {
  const theirs = aligned(other, mine)
  if (!mine.versions.some((v) => v.id === theirs.versions[0].id)) return null
  // 每条批注照它做过没有，做过以后又拿出来等着再交一次没有
  const [mark, theirMark, wasMark] = [mine, theirs, was].map((d) => {
    const all = everything(d)
    return new Map(all.flatMap((v) => v.annotations).map((a) => [a.id, { done: asked(all, a), again: !a.submitted && asked(d!.versions, a) }]))
  })
  // 恢复时，等着提交的批注跟到了新的一次上；另一边这时改写了它，改写的也跟过去，不在两处各留一条
  const homes = (d?: Doc) => new Map(d?.versions.flatMap((v) => v.annotations.map((a) => [a.id, { v, a }] as const)))
  const [mineAt, theirsAt] = [mine, theirs].map(homes)
  for (const [id, w] of homes(was)) {
    const [m, t] = [mineAt.get(id), theirsAt.get(id)]
    if (!m || !t || m.v.id === t.v.id) continue
    const [stay, moved] = m.v.id === w.v.id ? [m, t] : t.v.id === w.v.id ? [t, m] : []
    if (!stay || !moved || same(said(stay.a), said(w.a))) continue
    const { parentRects, changeIds, ...now } = { ...stay.a, submitted: moved.a.submitted }
    moved.v.annotations = moved.v.annotations.map((a) => (a.id === id ? now : a))
    stay.v.annotations = stay.v.annotations.filter((a) => a.id !== id)
  }
  let left = false
  /** 两边不一样时用哪一个；from 里是分开以前的。of 取出要比的部分。 */
  const pick = <T>(m: T, t: T, from?: [T], of: (x: T) => unknown = (x) => x): T => {
    if (same(of(m), of(t))) return m
    if (from && same(of(m), of(from[0]))) return t
    if (!from || !same(of(t), of(from[0]))) left = true
    return m
  }
  const content = (m: Partial<Version>, t: Partial<Version>, w?: Partial<Version>) => {
    // 合并时要人决定的几处，两边都还没有做完：看是哪一边答过
    const asks = (v: Partial<Version>) => v.changes!.filter((c) => c.conflict).map((c) => c.id)
    if (asks(m).length && same(asks(m), asks(t))) return pick(m, t, w && [w], (v) => [v.overall, v.changes!.map((c) => c.conflict?.pick)])
    // 一轮只有一边在做，做完的算数；都没有做完的，改好的多的还可以接着编译
    if (unfinished(m) || unfinished(t)) return unfinished(m) && (!unfinished(t) || t.changes!.length > m.changes!.length) ? t : m
    // 分开时还在做的，只看改了哪些：其余的，没有等到做完的那边打开时会自己补上
    const now = pick(m, t, w && [w], w && unfinished(w) ? (v) => v.changes : undefined)
    return !m.pdf && t.pdf && same(m.changes, t.changes) && same(m.sources, t.sources) ? t : now
  }
  /** 名字和怎样归成一组。不知道分开以前是什么时，用起过名、归过组的那边的。 */
  const label = <K extends 'name' | 'starts' | 'round'>(k: K, m: Version, t: Version, w?: Version): Version[K] => {
    const [mine, theirs] = [m, t].map((v) => v[k] !== undefined && !(k === 'name' && unnamed(v.name)))
    return w || (mine && theirs) ? pick(m[k], t[k], w && [w[k]]) : theirs ? t[k] : m[k]
  }
  const merged = <T extends { id: string }>(m: T[] = [], t: T[] = [], w: T[] = [], of?: (x: T) => unknown): T[] => {
    const [here, there, before] = [m, t, w].map((list) => new Map(list.map((x) => [x.id, x])))
    // 一边删掉的，另一边没有动过才跟着删掉
    const stays = (x: T) => !before.has(x.id) || !same(...[x, before.get(x.id)!].map(of ?? ((x) => x)))
    return [
      ...m.filter((x) => there.has(x.id) || stays(x)).map((x) => (there.has(x.id) ? pick(x, there.get(x.id)!, before.has(x.id) ? [before.get(x.id)!] : undefined, of) : x)),
      ...t.filter((x) => !here.has(x.id) && stays(x))
    ]
  }

  // 最近删除：这边刚删的留着；以前就在里面的，那边清空了就跟着清空，放回来了就跟着放回来
  const binned = new Set(was?.trash?.flatMap((x) => x.versions.map((v) => v.id)))
  const there = new Set(everything(theirs).map((v) => v.id))
  const live = new Set(theirs.versions.map((v) => v.id))
  const trash = mine.trash?.filter(({ versions: [first] }) => !binned.has(first.id) || there.has(first.id))
  mine.trash = trash?.length ? trash : undefined
  for (const { versions: [first] } of [...(mine.trash ?? [])]) if (binned.has(first.id) && live.has(first.id)) putBack(mine, first.id)

  const here = new Map(everything(mine).map((v) => [v.id, v]))
  const before = new Map(everything(was).map((v) => [v.id, v]))
  const has = (id: string | null) => mine.versions.some((v) => v.id === id)
  const added: Version[] = []
  const add = (t: Version) => {
    // 接着它做的那一版在这里删掉了：也放回来
    if (!has(t.parentId)) putBack(mine, t.parentId)
    const parent = theirs.versions.find((v) => v.id === t.parentId)
    if (!has(t.parentId) && parent) add(parent)
    if (has(t.id)) return
    if (!has(t.parentId)) return void (left = true)
    mine.versions.push(t)
    added.push(t)
  }
  // 那边删掉或停掉的版本，这边没有动过的跟着删掉；要在合进那边的批注之前看
  /** 分开以后没有动过。分开时还在做的，只看改了哪些。 */
  const still = (v: Version, w: Version) => (unfinished(w) ? same([v.changes, v.annotations, v.groups, v.name], [w.changes, w.annotations, w.groups, w.name]) : same(v, w))
  const idle = (v: Version, w: Version) => unfinished(v) || still(v, w)
  /** 在这里看着是中断了、没有改成，就撤回了，而那边一直在做，或者重试过。 */
  const went = (t: Version, w: Version) => w.status !== 'ready' && !interrupted(t.error) && !still(t, w)
  let gone = mine.versions.filter((v) => before.has(v.id) && !binned.has(v.id) && !live.has(v.id) && !busy(v) && idle(v, before.get(v.id)!))
  /** 分开以后，这一份里有没有由它接着做的。 */
  const [goesOn, goesOnThere] = [mine, theirs].map((d) => new Set(d.versions.flatMap((v) => (before.has(v.id) ? [] : [v.parentId, ...(v.merged ?? [])]))))
  // 这边刚删掉的，那边又在上面做过：放回来
  for (const x of [...(mine.trash ?? [])]) if (!binned.has(x.versions[0].id) && x.versions.some((v) => { const [t, w] = [theirs.versions.find((y) => y.id === v.id), before.get(v.id)]; return t && w && !still(t, w) })) putBack(mine, x.versions[0].id)
  // 那边删掉的，删之前写的批注也要：这边还留着它
  for (const t of everything(theirs)) {
    const [m, w] = [here.get(t.id), before.get(t.id)]
    if (m) {
      const own = body(m)
      // 一边换了方案，另一边已经照原来的接着做了：留着接着做的那份，不然后面的就对不上它了
      const [mineMoved, theirsMoved] = [m, t].map((v) => !!w && !unfinished(w) && !same(v.changes, w.changes))
      const kept = mineMoved && !theirsMoved && goesOnThere.has(t.id) && !goesOn.has(t.id) ? body(t) : theirsMoved && !mineMoved && goesOn.has(t.id) && !goesOnThere.has(t.id) ? own : null
      if (kept) left = true
      const now = busy(m) ? own : (kept ?? content(own, body(t), w && body(w)))
      // 正在这里做的不换，那边选过别的就只留在那边
      if (busy(m) && !unfinished(t) && !same(m.changes, t.changes) && !(w && same(w.changes, t.changes))) left = true
      for (const k of Object.keys(own)) if (!(k in now)) delete (m as any)[k]
      const annotations = merged(m.annotations, t.annotations, w?.annotations, said)
      const gone = new Set([...m.annotations, ...t.annotations].map((a) => a.id).filter((id) => !annotations.some((a) => a.id === id)))
      const groups = merged(m.groups, t.groups, w?.groups).map((g) => (g.notes.some((id) => gone.has(id)) ? { ...g, notes: g.notes.filter((id) => !gone.has(id)) } : g))
      const labels = { name: label('name', m, t, w), starts: label('starts', m, t, w), round: label('round', m, t, w), stays: (m.stays && t.stays) || undefined }
      Object.assign(m, now, labels, { annotations, groups: groups.length || m.groups ? groups : undefined })
    } else if (live.has(t.id) && (!w || binned.has(t.id) || went(t, w))) add(t)
  }

  // 留下的有接着它做的，它也留下
  for (let n = -1; n !== gone.length; ) {
    n = gone.length
    const stay = mine.versions.filter((v) => !gone.includes(v))
    gone = gone.filter((v) => !stay.some((x) => x.parentId === v.id || x.merged?.includes(v.id)))
  }
  const up = new Map(mine.versions.map((v) => [v.id, v.parentId]))
  mine.versions = mine.versions.filter((v) => !gone.includes(v))
  // 照它做的版本还在，才算提交过
  const settled = (a: Annotation): Annotation => {
    const [m, t, w] = [mark, theirMark, wasMark].map((list) => list.get(a.id))
    const again = m && t && m.again !== t.again ? !!w && !w.again : (m ?? t)?.again
    const submitted = asked(mine.versions, a) ? !again : a.submitted && !m?.done && !t?.done
    return submitted === a.submitted ? a : { ...a, submitted }
  }
  for (const v of mine.versions) {
    const annotations = v.annotations.map(settled)
    if (annotations.some((a, i) => a !== v.annotations[i])) v.annotations = annotations
    // 两边各添了一组，用了同一个字母
    const open = openGroups(v).sort((a, b) => (a.id < b.id ? -1 : 1))
    open.forEach((g, i) => {
      if (!open.slice(0, i).some((x) => x.letter === g.letter)) return
      g.letter = nextLetter(open)
      v.groups = v.groups!.map((x) => (x.id === g.id ? { ...x, letter: g.letter } : x))
    })
  }
  // 那边最近删除里的。还在用的、这边已经彻底删掉的不算
  const kept = new Set(everything(mine).map((v) => v.id))
  const bins = (theirs.trash ?? []).map((x) => ({ ...x, versions: x.versions.filter((v) => !kept.has(v.id) && (here.has(v.id) || !before.has(v.id))) })).filter((x) => x.versions.length)
  if (bins.length) mine.trash = [...(mine.trash ?? []), ...bins].sort((a, b) => b.at - a.at)

  // 其余的，只有那边改过才跟着改
  const { main } = mine
  const [m, t, w] = [mine, theirs, was] as unknown as Record<string, unknown>[]
  for (const k of Object.keys(theirs)) {
    if (OWN.has(k) || !(was ? same(m[k], w[k]) : m[k] === undefined) || same(t[k], w?.[k])) continue
    if ((k === 'synced' || k === 'wrote') && !has(t[k] as string)) continue
    m[k] = t[k]
  }
  for (const k of ['current', 'synced'] as const) while (!has(mine[k])) mine[k] = up.get(mine[k]) ?? mine.versions[0].id
  // 编译时读到过哪些文件，是照主文件记的
  if (mine.main !== main) {
    mine.inputs = theirs.inputs
    for (const v of everything(mine)) for (const x of [v, ...Object.values(v.builds)]) x.inputs = undefined
  } else if (mine.main === theirs.main && theirs.inputs) mine.inputs = [...new Set([...(mine.inputs ?? []), ...theirs.inputs])]
  const people = [...new Set([mine, theirs].flatMap((d) => Object.keys(d.people ?? {})))].map((id) => {
    const [m, t, w] = [mine, theirs, was].map((d) => d?.people?.[id])
    return [id, m && t ? (same(m, w) ? t : m) : (m ?? t)!] as const
  })
  if (people.length) mine.people = Object.fromEntries(people)
  const cites = { ...theirs.cites, ...mine.cites }
  // 两边用同一个写法引用了不同的批注：留这边的
  if (Object.entries(theirs.cites ?? {}).some(([name, c]) => cites[name].note?.id !== c.note?.id)) left = true
  if (Object.keys(cites).length) mine.cites = cites
  mine.saves = counts(mine, theirs, left)
  return { added, left }
}

/** 两边各见过哪些，次数取多的。离末尾近的是新的，排在后面，截短时留得下来；这边最后写的仍在最后。left 时在那边最后写的一次上记一笔。 */
function counts(mine: Doc, theirs: Doc, left: boolean): Doc['saves'] {
  const last = mine.saves?.at(-1)?.run
  const runs = new Map<string, { save: NonNullable<Doc['saves']>[number]; back: number }>()
  for (const { saves = [] } of [theirs, mine])
    saves.forEach((save, i) => {
      const was = runs.get(save.run)
      runs.set(save.run, { save: was && was.save.n >= save.n ? was.save : save, back: save.run === last ? 0 : Math.min(saves.length - i, was?.back ?? Infinity) })
    })
  const from = left && theirs.saves?.at(-1)?.run
  const list = [...runs.values()].sort((a, b) => b.back - a.back).map(({ save }) => (save.run === from ? { ...save, left: true as const } : save))
  return list.length ? list : undefined
}

/** 各管各的，或者上面单独合过的。 */
const OWN = new Set(['format', 'needs', 'id', 'root', 'pdfPath', 'name', 'versions', 'trash', 'people', 'saves', 'cites', 'current', 'inputs', 'pace'])
