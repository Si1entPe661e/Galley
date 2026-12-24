import { useEffect, useReducer } from 'react'
import { defines } from '../shared/looks'
import { numberOf } from '../shared/tables'
import type { Change, Doc, Version } from '../shared/types'
import { PLAIN } from './locate'
import { openPdf } from './pdf'
import { basis, versionOf } from './state'

// 修改在哪张表、哪张图里：标题从源码里来，编号照页面上印的。

const titles = new Map<string, string | null>()
/** 各份 PDF 上，标题前面印着的编号。 */
const numbers = new Map<string, Map<string, string>>()

const keyOf = (doc: Doc, v: Version, c: Change) => `${doc.id} ${v.parentId} ${versionOf(doc, v.parentId)?.pdf} ${c.file} ${c.offset} ${c.original.length}`
/** 先看正在看的 PDF，没有的再看修改前的。 */
const pdfs = (doc: Doc, v: Version) => [...new Set([v, versionOf(doc, v.parentId)].flatMap((x) => (x && basis(doc, x).pdf) || []))]

export interface Title {
  number: string
  tex: string
}

/** 各处修改所在的表或图；还没有查到时先没有。 */
export function useTitles(doc: Doc, v: Version, changes: Change[]): (c: Change) => Title | null {
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!doc.main || !v.parentId) return
    let live = true
    void (async () => {
      const ask = changes.filter((c) => c.file !== PLAIN && !defines(c) && !titles.has(keyOf(doc, v, c)))
      if (ask.length) {
        const got = await window.api.captions(doc.id, v.parentId!, ask.map((c) => ({ file: c.file, start: c.offset, end: c.offset + c.original.length })))
        ask.forEach((c, i) => titles.set(keyOf(doc, v, c), got[i]))
        if (live) refresh()
      }
      let left = [...new Set(changes.flatMap((c) => titles.get(keyOf(doc, v, c)) ?? []))]
      for (const sha of pdfs(doc, v)) {
        if (!live || !left.length) return
        const known = numbers.get(sha) ?? new Map<string, string>()
        numbers.set(sha, known)
        const fresh = left.filter((t) => !known.has(t))
        if (fresh.length) {
          const index = await (await openPdf(doc.id, sha)).index
          const before = (i: number) => {
            const { page, c } = index.edge(i)
            return index.pages[page].text.slice(Math.max(0, c - 32), c)
          }
          for (const t of fresh) known.set(t, numberOf(t, index.words, before))
          if (live) refresh()
        }
        left = left.filter((t) => !known.get(t))
      }
    })().catch(() => {})
    return () => void (live = false)
  }, [doc.id, v.id, v.parentId, v.pdf, changes.length, changes[0]?.id])
  const seen = pdfs(doc, v).flatMap((sha) => numbers.get(sha) ?? [])
  return (c) => {
    const tex = titles.get(keyOf(doc, v, c))
    return tex ? { tex, number: seen.map((m) => m.get(tex)).find(Boolean) ?? '' } : null
  }
}
