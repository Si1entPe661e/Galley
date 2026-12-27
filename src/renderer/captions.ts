import { useEffect, useReducer } from 'react'
import { defines } from '../shared/looks'
import { type Numbered, numbered, numbersOf } from '../shared/tables'
import { pieces, words } from '../shared/text'
import type { Change, Doc, Titled, Version } from '../shared/types'
import { excerpt } from './brief'
import { drawn } from './formula'
import { PLAIN } from './locate'
import { type TextIndex, openPdf } from './pdf'
import { basis, versionOf } from './state'

// 修改在哪张表、哪张图里：标题从源码里来，编号照页面上印的。

/** 各个版本里，几处修改所在的表或图，和全文的各个标题。 */
const titles = new Map<string, Titled | null>()
const every = new Map<string, Titled[]>()
/** 各个版本的标题在一份 PDF 上的编号。 */
const numbers = new Map<string, ReturnType<typeof numbersIn>>()

const base = (doc: Doc, v: Version) => `${doc.id} ${v.parentId} ${versionOf(doc, v.parentId)?.pdf}`
const keyOf = (doc: Doc, v: Version, c: Change) => `${base(doc, v)} ${c.file} ${c.offset} ${c.original.length}`
/** 标题是修改前的，编号也先看修改前的那份；那里没有的再看现在的。 */
const pdfs = (doc: Doc, v: Version) => [...new Set([versionOf(doc, v.parentId), v].flatMap((x) => (x && basis(doc, x).pdf) || []))]

export interface Title {
  number: string
  tex: string
}

/** 一个标题印出来的词，公式里的也算。 */
const said = (tex: string) => words(pieces(excerpt(tex)).map((p) => (/^\$[^]+\$$/.test(p) ? drawn(p.slice(1, -1)).replace(/<[^>]*>/g, '') : p)).join('')).map((w) => w.t)

/** 各个标题在一份 PDF 上的编号。 */
export function numbersIn(all: Titled[], index: TextIndex) {
  const page: Numbered = numbered(index.words, (i) => {
    const { page, c } = index.edge(i - 1, true)
    const next = index.edge(i)
    return index.pages[page].text.slice(Math.max(0, c - 32), next.page === page ? next.c : undefined)
  })
  const found = numbersOf(all.map((t) => ({ words: said(t.tex), kind: t.kind })), page)
  // 同名的图和表各有编号。单处修改和全文的标题经过 IPC 后也不是同一对象。
  const key = (t: Titled) => `${t.kind} ${t.tex}`
  const byTitle = new Map(all.map((t, i) => [key(t), found[i]]))
  return { get: (t: Titled) => byTitle.get(key(t)) }
}

/** 各处修改所在的表或图；还没有查到时先没有。 */
export function useTitles(doc: Doc, v: Version, changes: Change[]): (c: Change) => Title | null {
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const at = base(doc, v)
  useEffect(() => {
    if (!doc.main || !v.parentId) return
    let live = true
    void (async () => {
      const ask = changes.filter((c) => c.file !== PLAIN && !defines(c) && !titles.has(keyOf(doc, v, c)))
      if (ask.length) {
        const got = await window.api.captions(doc.id, v.parentId!, ask.map((c) => ({ file: c.file, start: c.offset, end: c.offset + c.original.length })))
        ask.forEach((c, i) => titles.set(keyOf(doc, v, c), got.of[i]))
        every.set(at, got.all)
        if (live) refresh()
      }
      const wanted = changes.flatMap((c) => titles.get(keyOf(doc, v, c)) ?? [])
      for (const sha of pdfs(doc, v)) {
        const known = numbers.get(`${at} ${sha}`)
        if (!live || wanted.every((t) => pdfs(doc, v).some((x) => numbers.get(`${at} ${x}`)?.get(t)))) return
        if (known) continue
        numbers.set(`${at} ${sha}`, numbersIn(every.get(at)!, await (await openPdf(doc.id, sha)).index))
        if (live) refresh()
      }
    })().catch(() => {})
    return () => void (live = false)
  }, [at, v.id, v.pdf, changes.length, changes[0]?.id])
  const seen = pdfs(doc, v).flatMap((sha) => numbers.get(`${at} ${sha}`) ?? [])
  return (c) => {
    const title = titles.get(keyOf(doc, v, c))
    return title ? { tex: title.tex, number: seen.map((m) => m.get(title)).find(Boolean) ?? '' } : null
  }
}
