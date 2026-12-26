import { useEffect, useSyncExternalStore } from 'react'
import { tr } from '../shared/i18n'
import { familiar } from '../shared/language'
import { type Area, type Passage, type Sentence, passagesOf, spelled, wordy, written } from '../shared/passages'
import { covers } from '../shared/revise'
import type { Passaged } from '../shared/types'
import { turn } from './later'
import { type PdfFile, type TextIndex, portion, textOf } from './pdf'
import { set, toast } from './state'

// 译文按句记着：同一句话在哪一版、哪一侧都是同一个译文。只要眼前几页的，滚到了再要后面的。

/** 语言 → 原句 → 译文。 */
const known = new Map<string, Map<string, string>>()
const asked = new Set<string>()
let failed = false

let count = 0
let frame = 0
const listeners = new Set<() => void>()
/** 同一帧里到的，一起画。 */
const bump = () => {
  frame ||= requestAnimationFrame(() => {
    frame = 0
    count++
    listeners.forEach((f) => f())
  })
}
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn))
/** 又有译文到了，或译不下去了，数就变。 */
export const useTold = () => useSyncExternalStore(subscribe, () => count)

const pageOf = (language: string) => {
  let m = known.get(language)
  if (!m) known.set(language, (m = new Map()))
  return m
}

export const listen = () =>
  window.api.onTranslated(({ language, pairs }) => {
    const m = pageOf(language)
    for (const [source, text] of pairs) m.set(source, text)
    bump()
  })

/** 一句的译文；还没有时为空。只有公式和数字的照原样。 */
export const told = (language: string, s: Sentence) => (wordy(s) ? known.get(language)?.get(s.text) : s.text)

/** 译不下去了，还没有重试。 */
export const stuck = () => failed

/** 再试一次。 */
export function retry() {
  if (!failed) return
  failed = false
  bump()
}

/** 要这几段的译文；有了的、正在译的不再要。 */
export function want(language: string, passages: Passage[]) {
  if (failed) return
  const id = (s: Sentence) => `${language}\n${s.text}`
  const jobs: Passaged[] = []
  const mine: Sentence[] = []
  for (const { sentences } of passages) {
    const ask = sentences.flatMap((s, i) => {
      if (told(language, s) !== undefined || asked.has(id(s))) return []
      asked.add(id(s))
      mine.push(s)
      return [i]
    })
    if (ask.length) jobs.push({ sentences: sentences.map((s) => s.text), ask, terms: sentences.map((s) => s.formulas.map(written)) })
  }
  if (!jobs.length) return
  void window.api
    .translate(language, jobs)
    .then(
      // 没有译出来的照原样，不反复去要
      () => mine.forEach((s) => told(language, s) === undefined && pageOf(language).set(s.text, s.text)),
      (err: Error) => {
        if (failed) return
        failed = true
        toast(err.message, { label: tr('Try Again', '重试', '重試'), run: retry })
      }
    )
    .finally(() => {
      mine.forEach((s) => asked.delete(id(s)))
      bump()
    })
}

const cut = new WeakMap<PdfFile, Promise<Passage[]>>()
interface Parsed {
  passages: Passage[]
  /** 各页上的文字。 */
  items: TextIndex['pages'][number]['items'][]
}
const made = new WeakMap<PdfFile, Parsed>()

/** 已经分好的段落。 */
export const passagesAt = (file: PdfFile | null) => (file && made.get(file)) ?? null

/** 一份 PDF 的段落，每份只分一次。 */
export function passagesFor(file: PdfFile): Promise<Passage[]> {
  let p = cut.get(file)
  if (!p) {
    p = (async () => {
      const { pages } = await file.index
      const names = new Map<string, string>()
      for (const [i, { items }] of pages.entries()) {
        const fresh = [...new Set(items.map((it) => it.font ?? ''))].filter((f) => f && !names.has(f))
        if (!fresh.length) continue
        const page = await file.doc.getPage(i + 1)
        await page.getOperatorList()
        for (const f of fresh) names.set(f, page.commonObjs.has(f) ? String(page.commonObjs.get(f)?.name ?? '') : '')
        await turn(true)
      }
      const all = passagesOf(pages, file.sizes, (f) => names.get(f ?? '') ?? '', portion)
      made.set(file, { passages: all, items: pages.map((p) => p.items) })
      return all
    })()
    cut.set(file, p)
    p.catch(() => cut.delete(file))
  }
  return p
}

/** 几处文字所在的那一段，译的时候作参照。 */
export async function around(file: PdfFile, at: Area[]): Promise<string> {
  const all = await passagesFor(file).catch(() => [])
  return all.filter((p) => p.sentences.some((s) => covers(s, at))).slice(0, 2).map((p) => p.sentences.map(spelled).join(' ')).join('\n').slice(0, 2000)
}

/** 看这篇是不是用母语写的；不是才有翻译。 */
export function useForeign(docId: string | undefined, sha: string | null | undefined, native: string | undefined) {
  useEffect(() => {
    if (!docId || !sha || !native) return set({ foreign: null })
    let live = true
    void textOf(docId, sha).then((index) => {
      if (live && index) set({ foreign: familiar(index.plain.slice(0, 40000), native) ? null : docId })
    })
    return () => void (live = false)
  }, [docId, sha, native])
}
