import { tr } from '../shared/i18n'
import type { Annotation, Change, Doc, Group, Version } from '../shared/types'

// 一篇论文的记录怎样写成文件、怎样读回来。新旧版本互相兼容的规则见 docs/format.md

/** 这份应用写下的格式。存下的内容有变就加一。 */
export const FORMAT = 2
/** 至少认得哪一版格式，才能打开这份应用写下的。 */
export const NEEDS = 1

/** 更新的 Galley 存的，这份应用打开会弄坏它。 */
export class Newer extends Error {
  constructor(name: string) {
    super(tr(`Update Galley to open “${name}”`, `请先更新 Galley，再打开“${name}”`, `請先更新 Galley，再打開「${name}」`))
  }
}

/** 记录坏了，也没有能用的备份。 */
export class Broken extends Error {
  constructor(name: string) {
    super(tr(`Couldn’t read the versions of “${name}”`, `读不出“${name}”的版本`, `無法讀取「${name}」的版本`))
  }
}

/** 一个空的版本，除了编号什么都有。 */
export const emptyVersion = (): Omit<Version, 'id'> => ({
  parentId: null,
  name: '',
  createdAt: 0,
  origin: 'edit',
  status: 'ready',
  sources: {},
  pdf: null,
  synctex: null,
  building: false,
  knownErrors: [],
  builds: {},
  annotations: [],
  request: [],
  overall: '',
  changes: [],
  replies: []
})
const emptyNote = (): Omit<Annotation, 'id'> => ({ kind: 'text', quote: '', rects: [], pdf: null, pageSize: [612, 792], comment: '', draws: 1, createdAt: 0, submitted: false })
const emptyChange = (): Omit<Change, 'id'> => ({ annotationIds: [], file: '', offset: 0, original: '', candidates: [], chosen: -1, seen: false, rolling: 0 })
const emptyGroup = (): Omit<Group, 'id'> => ({ name: '', letter: 'A', notes: [], comment: '' })

/** 缺的补上，有的不动。 */
const fill = (x: any, empty: object) => {
  for (const [k, v] of Object.entries(empty)) x[k] ??= v
}

/** 补上旧版没有写的。不看格式的号码：旧版改过的新文件，号码没有变，新添的几条却缺字段。 */
function complete(doc: Doc): Doc {
  const { versions } = doc
  fill(doc, { name: doc.pdfPath, main: null, engine: 'pdflatex', current: versions.at(-1)!.id, synced: versions[0].id })
  if (!versions.some((v) => v.id === doc.current)) doc.current = versions.at(-1)!.id
  // 0.6.0 说过删掉的会一直留着，保留的天数从现在算起
  if (!doc.format) for (const t of doc.trash ?? []) t.at = Date.now()
  for (const v of [...versions, ...(doc.trash ?? []).flatMap((t) => t.versions)]) {
    fill(v, emptyVersion())
    for (const a of [...v.annotations, ...v.request]) fill(a, emptyNote())
    for (const c of v.changes) {
      fill(c, emptyChange())
      if (c.chosen >= c.candidates.length) c.chosen = -1
    }
    for (const g of [...(v.groups ?? []), ...(v.asked ?? [])]) fill(g, emptyGroup())
  }
  return doc
}

/** 读回一篇论文的记录；不认识的字段原样留着。 */
export function parse(text: string, name: string): Doc {
  let doc: Doc
  try {
    doc = JSON.parse(text)
  } catch {
    throw new Broken(name)
  }
  // 格式不同时，下面几样也可能不同，先看它
  if (doc && (doc.needs ?? 1) > FORMAT) throw new Newer(name)
  if (!doc?.versions?.length || !doc.versions.every((v) => v?.id)) throw new Broken(name)
  try {
    return complete(doc)
  } catch {
    throw new Broken(name)
  }
}

/** 写成文件里的样子。两个号码写在最前面，只升不降。 */
export function write({ format, needs, ...doc }: Doc): string {
  return JSON.stringify({ format: Math.max(format ?? 1, FORMAT), needs: Math.max(needs ?? 1, NEEDS), ...doc })
}
