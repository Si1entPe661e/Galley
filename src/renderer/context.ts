import { SourceContext } from '../shared/context'
import type { Change, Doc } from '../shared/types'

let cached: { key: string; pending: Promise<SourceContext> } | undefined

/** 修改相对上级的源码。切换方案、更新进度都不必重读。 */
export async function inContext<T extends Change>(doc: Doc, parent: string | null, changes: T[]): Promise<T[]> {
  const v = doc.versions.find((x) => x.id === parent)
  if (!v || !doc.main || !changes.length) return changes
  const files = Object.keys(v.sources).filter((f) => /\.(?:tex|ltx|tikz|sty|cls)$/i.test(f))
  const key = JSON.stringify([doc.main, files.map((f) => [f, v.sources[f]])])
  if (cached?.key !== key) {
    const main = doc.main
    const read = async (f: string) => [f, await window.api.readSource(doc.id, v.id, f).catch(() => '')]
    cached = { key, pending: Promise.all(files.map(read)).then((pairs) => new SourceContext(main, Object.fromEntries(pairs))) }
  }
  const source = await cached.pending
  return changes.map((c) => {
    const copy = { ...c }
    source.attach(copy)
    return copy
  })
}

/** 打开旧记录时同样从源码判断，不改记录本身。 */
export async function contextual(doc: Doc): Promise<Doc> {
  const v = doc.versions.find((x) => x.id === doc.current)
  if (!v?.changes.length || !doc.main) return doc
  const changes = await inContext(doc, v.parentId, v.changes)
  return { ...doc, versions: doc.versions.map((x) => x === v ? { ...v, changes } : x) }
}
