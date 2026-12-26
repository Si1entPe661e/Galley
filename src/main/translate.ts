import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { NATIVES } from '../shared/i18n'
import { partial } from '../shared/partial'
import { SLOT } from '../shared/passages'
import type { Passaged, Translated } from '../shared/types'
import type { Codex } from './codex'
import { TRANSLATE, TRANSLATE_SCHEMA, TRANSLATE_TEXT, TRANSLATE_TEXT_SCHEMA, translatePrompt, translateTextPrompt } from './prompt'

/** 一次最多译多少个字符，同时译几份。 */
const SIZE = 2400
const HANDS = 4

const slots = (s: string) => [...new Set(s.match(SLOT))].sort().join()
const named = (language: string) => NATIVES[language]?.[1] ?? language

interface Job {
  sentences: string[]
  ask: number[]
  terms: string[][]
}

/** 译文按句存在应用数据里，换一个版本时没有改动的句子不用再译。 */
export class Translator {
  private known = new Map<string, Promise<Map<string, string>>>()
  private texts = new Map<string, string>()
  private busy = 0
  private waiting: (() => void)[] = []

  constructor(private codex: Codex, private dir: string, private choose: () => { model: string | null; effort: string | null }, private send: (t: Translated) => void) {}

  private file = (language: string) => join(this.dir, `${language}.jsonl`)

  private load(language: string): Promise<Map<string, string>> {
    let p = this.known.get(language)
    if (!p) {
      p = readFile(this.file(language), 'utf8').catch(() => '').then((text) => {
        const map = new Map<string, string>()
        for (const line of text.split('\n'))
          try {
            const [source, target] = JSON.parse(line)
            if (typeof source === 'string' && typeof target === 'string') map.set(source, target)
          } catch {}
        return map
      })
      this.known.set(language, p)
    }
    return p
  }

  private async turn<T>(run: () => Promise<T>): Promise<T> {
    if (this.busy >= HANDS) await new Promise<void>((r) => this.waiting.push(r))
    else this.busy++
    try {
      return await run()
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.busy--
    }
  }

  async translate(language: string, passages: Passaged[]): Promise<void> {
    const known = await this.load(language)
    const ready = new Map<string, string>()
    const jobs: Job[] = []
    for (const p of passages) {
      for (const i of p.ask) if (known.has(p.sentences[i])) ready.set(p.sentences[i], known.get(p.sentences[i])!)
      const ask = p.ask.filter((i) => !known.has(p.sentences[i]))
      if (ask.length) jobs.push({ ...p, ask })
    }
    if (ready.size) this.send({ language, pairs: [...ready] })
    const batches: Job[][] = []
    let size = Infinity
    for (const job of jobs) {
      const n = job.ask.reduce((k, i) => k + job.sentences[i].length, 0)
      if (size + n > SIZE) batches.push([]), (size = 0)
      batches.at(-1)!.push(job)
      size += n
    }
    await Promise.all(batches.map((b) => this.turn(() => this.batch(language, b, known))))
  }

  private async batch(language: string, jobs: Job[], known: Map<string, string>, again = false): Promise<void> {
    const wanted = jobs.flatMap((j) => j.ask.map((i) => j.sentences[i]))
    const done = new Set<number>()
    const wrong = new Map<number, string>()
    const take = async (list: unknown, whole: boolean) => {
      if (!Array.isArray(list)) return
      const pairs: [string, string][] = []
      // 最后一条可能还没有写完
      for (const x of whole ? list : list.slice(0, -1)) {
        const [i, text] = [x?.number - 1, typeof x?.text === 'string' ? x.text.trim() : '']
        if (!wanted[i] || !text || done.has(i)) continue
        // 公式少了或多出来的，再译一次
        if (slots(text) !== slots(wanted[i]) && !again) {
          wrong.set(i, text)
          continue
        }
        done.add(i)
        known.set(wanted[i], text)
        pairs.push([wanted[i], text])
      }
      if (!pairs.length) return
      this.send({ language, pairs })
      await mkdir(this.dir, { recursive: true })
      await appendFile(this.file(language), pairs.map((p) => `${JSON.stringify(p)}\n`).join(''))
    }
    const { model, effort } = this.choose()
    const thread = await this.codex.thread(model, TRANSLATE(named(language)))
    const reply = await this.codex.ask<{ sentences: unknown }>(thread, { text: translatePrompt(named(language), jobs), images: [] }, TRANSLATE_SCHEMA, effort, undefined, ({ text }) => void take(partial(text)?.sentences, false).catch(() => {}))
    await take(reply.sentences, true)
    if (done.size === wanted.length || again) return
    let at = 0
    const rest = jobs.map((j) => ({ ...j, ask: j.ask.filter(() => !done.has(at++)) })).filter((j) => j.ask.length)
    await this.batch(language, rest, known, true)
  }

  async text(language: string, text: string, around: string): Promise<string> {
    const key = [language, text, around].join('\n')
    const hit = this.texts.get(key) ?? (await this.load(language)).get(text)
    if (hit) return hit
    const { model, effort } = this.choose()
    const thread = await this.codex.thread(model, TRANSLATE_TEXT(named(language)))
    const reply = await this.codex.ask<{ text: string }>(thread, { text: translateTextPrompt(named(language), text, around), images: [] }, TRANSLATE_TEXT_SCHEMA, effort)
    this.texts.set(key, reply.text.trim())
    return reply.text.trim()
  }
}
