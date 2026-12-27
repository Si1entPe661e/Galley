import { useSyncExternalStore } from 'react'
import { tr } from '../shared/i18n'
import { familiar, languageOf } from '../shared/language'
import { type Area, type Layout, type Passage, SLOT, type Sentence, layoutOf, spelled, wordy, written } from '../shared/passages'
import { covers } from '../shared/revise'
import type { Passaged } from '../shared/types'
import { turn } from './later'
import { type Drawn, type PdfFile, type TextIndex, drawnOn, portion, textOf } from './pdf'
import { type State, basis, get, set, toast, useApp, versionOf } from './state'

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

const promptNow = () => get().settings?.translatePrompt?.trim() ?? ''

export function listen() {
  const off = [
    window.api.onTranslated(({ language, prompt, pairs }) => {
      // 照以前的提示词译的，这时才到
      if (prompt !== promptNow()) return
      const m = pageOf(language)
      for (const [source, text] of pairs) m.set(source, text)
      bump()
    }),
    useApp.subscribe((s, was) => s.settings?.translatePrompt !== was.settings?.translatePrompt && forget())
  ]
  return () => off.forEach((f) => f())
}

/** 一句的译文；还没有时为空。只有公式和数字的照原样。 */
export const told = (language: string, s: Sentence) => (wordy(s) ? known.get(language)?.get(s.text) : s.text)

/** 忘掉过几次。 */
let era = 0

/** 存下的都清掉了，或者改了提示词，眼前的重新译。 */
export function forget() {
  era++
  known.clear()
  bump()
}

/** 译不下去了，还没有重试。 */
export const stuck = () => failed
/** 说明收起以后，翻到别处时再试。 */
let stale = false

/** 再试一次。 */
export function retry() {
  if (!failed) return
  failed = stale = false
  bump()
  fill()
}

const native = new WeakMap<Passage, { language: string; is: boolean }>()
/** 已经是用这种语言写的一段，例如中文论文里的英文摘要。 */
const own = (p: Passage, language: string) => {
  let hit = native.get(p)
  if (hit?.language !== language) native.set(p, (hit = { language, is: familiar(p.sentences.map((s) => s.text.replace(SLOT, ' ')).join(' '), language) }))
  return hit.is
}

/** 一次最多译多少个字符，同时译几份。 */
const [SIZE, HANDS] = [2400, 4]
/** 各侧眼前要译的；翻过去的、关了翻译的不在里面，也就不再译。 */
const wanted = new Map<object, { language: string; passages: Passage[] }>()
let running = 0

/** who 这一侧现在要这几段的译文，换掉它上次要的；不要了时 passages 为空。 */
export function want(who: object, language: string, passages: Passage[]) {
  if (passages.length) wanted.set(who, { language, passages })
  else wanted.delete(who)
  if (stale) retry()
  else fill()
}

const fill = () => {
  while (!failed && running < HANDS && next());
}

/** 从眼前要译的里取一份去译；有了的、正在译的不再要。 */
function next(): boolean {
  for (const { language, passages } of wanted.values()) {
    const id = (s: Sentence) => `${language}\n${s.text}`
    const jobs: Passaged[] = []
    const mine: Sentence[] = []
    let size = 0
    for (const p of passages) {
      const { sentences } = p
      const ask = own(p, language) ? [] : sentences.flatMap((s, i) => (told(language, s) === undefined && !asked.has(id(s)) ? [i] : []))
      const n = ask.reduce((k, i) => k + sentences[i].text.length, 0)
      if (!ask.length) continue
      if (size && size + n > SIZE) break
      size += n
      for (const i of ask) (mine.push(sentences[i]), asked.add(id(sentences[i])))
      jobs.push({ sentences: sentences.map((s) => s.text), ask, terms: sentences.map((s) => s.formulas.map(written)) })
    }
    if (!jobs.length) continue
    running++
    const n = era
    void window.api
      .translate(language, jobs)
      .then(
        // 没有译出来的照原样，不反复去要
        () => n === era && mine.forEach((s) => told(language, s) === undefined && pageOf(language).set(s.text, s.text)),
        (err: Error) => {
          // 已经不看译文了，不用说
          if (failed || !wanted.size) return
          failed = true
          setTimeout(() => (stale = failed), 8000)
          toast(err.message, { label: tr('Try Again', '重试', '重試'), run: retry })
        }
      )
      .finally(() => {
        running--
        for (const s of mine) asked.delete(id(s))
        bump()
        fill()
      })
    return true
  }
  return false
}

/** 一段各句的译文；还没有译好时为空，不用译的照原样。 */
export function tellings(language: string, p: Passage): string[] | null {
  if (own(p, language)) return p.sentences.map((s) => s.text)
  const out = p.sentences.map((s) => told(language, s))
  return out.every((t) => t !== undefined) ? (out as string[]) : null
}

const cut = new WeakMap<PdfFile, Promise<Passage[]>>()
interface Parsed extends Layout {
  /** 各页上的文字。 */
  items: TextIndex['pages'][number]['items'][]
  index: TextIndex
  /** 各页上画的横线和底色。 */
  drawn: Drawn[][]
}
const made = new WeakMap<PdfFile, Parsed>()

/** 已经分好的段落。 */
export const passagesAt = (file: PdfFile | null) => (file && made.get(file)) ?? null

/** 一份 PDF 的段落，每份只分一次。 */
export function passagesFor(file: PdfFile): Promise<Passage[]> {
  let p = cut.get(file)
  if (!p) {
    p = (async () => {
      const index = await file.index
      const { pages } = index
      const names = new Map<string, string>()
      const drawn: Drawn[][] = []
      for (const [i, { items }] of pages.entries()) {
        const page = await file.doc.getPage(i + 1)
        drawn.push(await drawnOn(page))
        const fresh = [...new Set(items.map((it) => it.font ?? ''))].filter((f) => f && !names.has(f))
        for (const f of fresh) names.set(f, page.commonObjs.has(f) ? String(page.commonObjs.get(f)?.name ?? '') : '')
        await turn(true)
      }
      const all = layoutOf(pages.map((p, i) => ({ items: p.level, rules: drawn[i].filter((d) => d.kind === 'rule') })), file.sizes, (f) => names.get(f ?? '') ?? '', portion)
      made.set(file, { ...all, items: pages.map((p) => p.level), index, drawn })
      return all.passages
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

/** 眼前这一篇用来译的 PDF。 */
export const pdfOf = ({ doc }: Pick<State, 'doc'>) => {
  const v = versionOf(doc)
  return doc && v ? basis(doc, v).pdf : null
}

/** 看眼前这一篇是用哪种语言写的；没有可看的、这时已经换了一篇的，为 false。 */
export async function identify(): Promise<boolean> {
  const [{ doc }, sha] = [get(), pdfOf(get())]
  if (!doc || !sha) return false
  const index = await textOf(doc.id, sha)
  if (get().doc?.id !== doc.id || pdfOf(get()) !== sha) return false
  set({ tongue: { doc: doc.id, language: languageOf(index?.plain.slice(0, 40000) ?? '') ?? '' } })
  return true
}
