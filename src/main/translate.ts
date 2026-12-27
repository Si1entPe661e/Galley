import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { NATIVES } from '../shared/i18n'
import { languageOf } from '../shared/language'
import { partial } from '../shared/partial'
import { SLOT } from '../shared/passages'
import { promptOf } from '../shared/prompts'
import type { Passaged, Translated } from '../shared/types'
import type { Codex } from './codex'
import { TRANSLATE_SCHEMA, TRANSLATE_TEXT_SCHEMA, translatePrompt, translateTextPrompt } from './prompt'

const slots = (s: string) => [...new Set(s.match(SLOT))].sort().join()
const named = (language: string) => NATIVES[language]?.[1] ?? language
/** 填好两种语言的提示词。原文是哪种，前一段看不出来就看后一段；中文不分简体与繁体。 */
const fill = (translatePrompt: string, target: string, ...texts: string[]) => {
  const language = texts.reduce<string | null>((l, t) => l ?? languageOf(t.replace(SLOT, ' ')), null)
  const source = language === 'zh' ? 'Chinese' : language ? named(language) : 'the language it is written in'
  return promptOf({ translatePrompt }, 'translatePrompt', { 'source language': source, 'target language': named(target) })
}

interface Job {
  sentences: string[]
  ask: number[]
  terms: string[][]
}

interface Choice {
  model: string | null
  effort: string | null
  /** 用户改过的提示词；没有时用自带的。 */
  prompt?: string
}

/** 译文按句存在应用数据里，换一个版本时没有改动的句子不用再译；提示词不同的分开存，改回来还能用。 */
export class Translator {
  private known = new Map<string, Promise<Map<string, string>>>()
  private texts = new Map<string, string>()

  constructor(private codex: Codex, private dir: string, private choose: () => Choice, private send: (t: Translated) => void) {}

  private file = (language: string, prompt: string) => join(this.dir, `${language}${prompt && `-${createHash('sha256').update(prompt).digest('hex').slice(0, 12)}`}.jsonl`)
  private prompt = () => this.choose().prompt?.trim() ?? ''

  private load(language: string, prompt: string): Promise<Map<string, string>> {
    const file = this.file(language, prompt)
    let p = this.known.get(file)
    if (!p) {
      p = readFile(file, 'utf8').catch(() => '').then((text) => {
        const map = new Map<string, string>()
        for (const line of text.split('\n'))
          try {
            const [source, target] = JSON.parse(line)
            if (typeof source === 'string' && typeof target === 'string') map.set(source, target)
          } catch {}
        return map
      })
      this.known.set(file, p)
    }
    return p
  }

  /** 存下的译文都清掉，再看时重新译。 */
  async clear(): Promise<void> {
    this.known.clear()
    this.texts.clear()
    await rm(this.dir, { recursive: true, force: true })
  }

  async translate(language: string, passages: Passaged[]): Promise<void> {
    const prompt = this.prompt()
    const known = await this.load(language, prompt)
    const ready = new Map<string, string>()
    const jobs: Job[] = []
    for (const p of passages) {
      for (const i of p.ask) if (known.has(p.sentences[i])) ready.set(p.sentences[i], known.get(p.sentences[i])!)
      const ask = p.ask.filter((i) => !known.has(p.sentences[i]))
      if (ask.length) jobs.push({ ...p, ask })
    }
    if (ready.size) this.send({ language, prompt, pairs: [...ready] })
    if (jobs.length) await this.batch(language, prompt, jobs, known)
  }

  /** first 是上一次译了、公式却对不上的；给出时是第二次。 */
  private async batch(language: string, prompt: string, jobs: Job[], known: Map<string, string>, first?: Map<string, string>): Promise<void> {
    const wanted = jobs.flatMap((j) => j.ask.map((i) => j.sentences[i]))
    const done = new Set<number>()
    const wrong = new Map<string, string>()
    const give = (pairs: [string, string][]) => {
      for (const [source, text] of pairs) known.set(source, text)
      if (pairs.length) this.send({ language, prompt, pairs })
    }
    const take = async (list: unknown, whole: boolean) => {
      if (!Array.isArray(list)) return
      const pairs: [string, string][] = []
      const kept: [string, string][] = []
      // 最后一条可能还没有写完
      for (const x of whole ? list : list.slice(0, -1)) {
        const [i, text] = [x?.number - 1, typeof x?.text === 'string' ? x.text.trim() : '']
        if (!wanted[i] || !text || done.has(i)) continue
        // 公式少了或多出来的，再译一次；还是不对就先看着，不记在磁盘上
        const right = slots(text) === slots(wanted[i])
        if (!right && !first) {
          wrong.set(wanted[i], text)
          continue
        }
        done.add(i)
        pairs.push([wanted[i], text])
        if (right) kept.push([wanted[i], text])
      }
      give(pairs)
      if (!kept.length) return
      // 记不下来也照样看，下次再译
      await mkdir(this.dir, { recursive: true }).then(() => appendFile(this.file(language, prompt), kept.map((p) => `${JSON.stringify(p)}\n`).join(''))).catch(() => {})
    }
    // 刚启动时还不知道有哪些模型，等连上再选
    await this.codex.start()
    const { model, effort } = this.choose()
    const thread = await this.codex.thread(model, fill(prompt, language, wanted.join(' '), jobs.flatMap((j) => j.sentences).join(' ')))
    const reply = await this.codex.ask<{ sentences: unknown }>(thread, { text: translatePrompt(named(language), jobs), images: [] }, TRANSLATE_SCHEMA, effort, undefined, ({ text }) => void take(partial(text)?.sentences, false))
    await take(reply.sentences, true)
    if (first) give(wanted.flatMap((s, i): [string, string][] => (!done.has(i) && first.has(s) ? [[s, first.get(s)!]] : [])))
    if (done.size === wanted.length || first) return
    let at = 0
    const rest = jobs.map((j) => ({ ...j, ask: j.ask.filter(() => !done.has(at++)) })).filter((j) => j.ask.length)
    await this.batch(language, prompt, rest, known, wrong)
  }

  async text(language: string, text: string, around: string): Promise<string> {
    const prompt = this.prompt()
    const key = [prompt, language, text, around].join('\n')
    const hit = this.texts.get(key) ?? (await this.load(language, prompt)).get(text)
    if (hit) return hit
    // 刚启动时还不知道有哪些模型，等连上再选
    await this.codex.start()
    const { model, effort } = this.choose()
    const thread = await this.codex.thread(model, fill(prompt, language, text, around))
    const reply = await this.codex.ask<{ text: string }>(thread, { text: translateTextPrompt(named(language), text, around), images: [] }, TRANSLATE_TEXT_SCHEMA, effort)
    this.texts.set(key, reply.text.trim())
    return reply.text.trim()
  }
}
