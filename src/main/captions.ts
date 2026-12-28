import { floatMacros, placesIn } from '../shared/floats'
import { INPUT, inputFile } from '../shared/tex'
import type { Span, Titled } from '../shared/types'
import { type Call, callersOf, callsIn, codesOf, nameOf, plain } from './excerpt'

// 一处修改属于哪张表、哪张图：看它在哪个浮动体里，或者它所在的文件被哪里读入。

const tidy = (tex: string) => tex.replace(/\\(?:label|footnote(?:mark|text)?|protect|ignorespaces)(?![a-zA-Z])\s*(?:\[[^\]]*\]|\{(?:[^{}]|\{[^{}]*\})*\})*/g, '').replace(/\\\\(?:\[[^\]]*\])?/g, ' ').replace(/\s+/g, ' ').trim()

const titled = ({ title, kind = '' }: ReturnType<typeof placesIn>[number]): Titled => ({ tex: tidy(title), kind })

/** 各处分别属于哪张表、哪张图。 */
export class Captions {
  private codes: Map<string, string>
  private calls: Call[]
  private places = new Map<string, ReturnType<typeof placesIn>>()

  constructor(private main: string, sources: Record<string, string>) {
    this.codes = codesOf(sources)
    this.calls = callsIn(this.codes)
    const own = new Map([...this.codes].map(([file, s]) => [file, floatMacros(s)]))
    const all = new Map([...own.values()].flatMap((m) => [...m]))
    // 几篇论文可以各有一个同名的命令，先用自己文件里的
    for (const [file, s] of this.codes) this.places.set(file, placesIn(s, new Map([...all, ...own.get(file)!])).filter((p) => p.title))
  }

  /** 全文的各个标题。 */
  get all(): Titled[] {
    return [...new Map([...this.places.values()].flat().map(titled).map((t) => [`${t.kind} ${t.tex}`, t])).values()]
  }

  of({ file, start, end }: Span, trail: string[] = []): Titled | null {
    const s = this.codes.get(file)
    if (s === undefined || trail.includes(file)) return null
    while (start < end && /\s/.test(s[start])) start++
    while (end > start && /\s/.test(s[end - 1])) end--
    // 连着正文一起改的，大半是这张表才算
    const hit = this.places.get(file)!.findLast((p) => Math.min(p.end, end) - Math.max(p.start, start) >= Math.max(1, 0.6 * (end - start)))
    if (hit) return titled(hit)
    const read = s.slice(start, end)
    const [m] = read.matchAll(INPUT)
    if (m?.[0] === read) {
      const f = inputFile(this.main, file, m, this.codes)
      if (f) return this.of({ file: f, start: 0, end: this.codes.get(f)!.length }, [...trail, file])
    }
    if (file === this.main) return null
    const name = nameOf(plain(file))
    for (const places of this.places.values()) for (const p of places)
      if (p.body && [...p.body.matchAll(/\\(?:input|include|includegraphics)\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/g)].some((m) => nameOf(plain(m[1])) === name)) return titled(p)
    for (const call of callersOf(file, this.main, this.calls)) {
      // 只对上文件名里的一小截，可能是巧合
      const found = call.score > 0.4 * name.length && this.of(call, [...trail, file])
      if (found) return found
    }
    return null
  }
}
