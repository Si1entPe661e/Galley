import { Fragment, type JSX, memo } from 'react'
import { focus, scopeOf } from '../../shared/context'
import { tr } from '../../shared/i18n'
import { PLAIN, defines } from '../../shared/looks'
import { type DiffPart, pieces } from '../../shared/text'
import type { Change } from '../../shared/types'
import { styled } from '../brief'
import { drawn, edition, written } from '../formula'
import { LOOKS, REFERENCE, SPECIAL, SWITCHES, printOf, silent, tidied } from '../spelling'

/** 读到哪里、字是什么样子；一段话分成几截显示时接着用。 */
export interface Hand {
  now: string[]
  outer: string[][]
  next: string
  /** 刚结束的那个括号里的样子。 */
  ended?: string
  /** 最后印出来的字。 */
  last?: string
}
export const hand = (): Hand => ({ now: [], outer: [], next: '' })

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。、；：？！（）《》「」“”]/u

/** 自己不印出来，只管后面的字。 */
const quiet = (p: string) => p === '{' || p === '}' || silent(p) || Object.hasOwn(LOOKS, p.slice(1)) || Object.hasOwn(SWITCHES, p.slice(1))
/** 印出来的第一个字。 */
export const ahead = (text = '') => pieces(text.slice(0, 200)).find((p) => p.trim() && !quiet(p))?.[0]

/** labels 是交叉引用与引文印出来的样子，next 是这一截后面的第一个字。 */
export function render(text: string, labels?: Map<string, string>, at = hand(), next?: string): (JSX.Element | string | null)[] {
  return pieces(tidied(written(text))).map((p, i, all) => {
    if (p === '{') {
      at.outer.push(at.now)
      if (at.next) at.now = [...at.now, at.next]
      at.next = ''
      return null
    }
    if (p === '}') {
      at.ended = at.now.at(-1)
      at.now = at.outer.pop() ?? []
      return null
    }
    if (!p.trim()) {
      // 源码里的换行只当空格，空一行才另起一段；命令后面的空白不印
      if (/\n\s*\n/.test(p)) return p
      if (/^\\[a-zA-Z]+$/.test(all[i - 1] ?? '') && (Object.hasOwn(SPECIAL, all[i - 1]) || Object.hasOwn(SWITCHES, all[i - 1].slice(1)))) return null
      if (!p.includes('\n')) return ' '
      if (/^\\item\*?$/.test(all[i + 1] ?? '') || at.ended === 'th') return '\n'
      const after = all.slice(i + 1).find((q) => q.trim() && !quiet(q))?.[0] ?? next
      return CJK.test(at.last ?? '') && CJK.test(after ?? '') ? null : ' '
    }
    at.ended = undefined
    if (!quiet(p)) at.last = p.at(-1)
    const say = (s: string) => (at.now.length && s.trim() ? <span key={i} className={at.now.join(' ')}>{s}</span> : s)
    const math = /^\$([^]+)\$$/.exec(p)?.[1] ?? /^\\\(([^]+)\\\)$/.exec(p)?.[1]
    if (math) return <span key={i} dangerouslySetInnerHTML={{ __html: drawn(math) }} />
    // 在原处排字的 sayings 靠这两个标记判断是否要换成新版的图。
    if (/^\\[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\}$/.test(p)) return labels?.has(p) ? say(labels.get(p)!) : <span key={i} className="cite">…</span>
    const address = /^\\(?:url|nolinkurl|path)\*?\s*\{([^]*)\}$/.exec(p)?.[1]
    if (address !== undefined) return <span key={i} className="tt">{address.replace(/\\([%#_&~{}])/g, '$1')}</span>
    if (p === '~') return ' '
    const name = /^\\([a-zA-Z]+)\*?$/.exec(p)?.[1] ?? ''
    if (Object.hasOwn(LOOKS, name)) {
      at.next = LOOKS[name]
      return name === 'footnote' ? <sup key={i}>*</sup> : null
    }
    if (Object.hasOwn(SWITCHES, name)) {
      at.now = [...at.now, SWITCHES[name]]
      return null
    }
    if (name === 'item') return p.endsWith('*') ? null : <span key={i} className="bullet">•</span>
    if (Object.hasOwn(SPECIAL, p)) return say(SPECIAL[p])
    if (silent(p)) return null
    // 不认识的命令不露出名字，新版还没有排好、或者排不成时也一样
    return name ? <span key={i} className="command" /> : say(p)
  })
}

const cache = new Map<string, string>()
/** 一段源码在方案里写成的字，写好了才比较。 */
export function inWords(tex: string): string {
  const id = `${edition} ${tex}`
  let hit = cache.get(id)
  if (hit === undefined) {
    if (cache.size > 200) cache.clear()
    cache.set(id, (hit = styled(tex, true)))
  }
  return hit
}

/** 有两个方案印出来的字一样，只有源码看得出哪里不同。 */
export const alike = (options: string[], labels?: ReadonlyMap<string, string>) => {
  const all = [...new Set(options)]
  return new Set(all.map((s) => printOf(inWords(s), labels))).size < all.length
}

/** 借标签插入正文时，看完整的命令。没有印出来的字，仍让读者看见原来的标签。 */
export function optionText(c: Change, labels?: ReadonlyMap<string, string>) {
  const label = scopeOf(c)?.kind === 'label'
  const options = label ? [focus(c).text, ...c.candidates.map((_, i) => focus(c, i).text)] : [c.original, ...c.candidates]
  const plain = c.file === PLAIN || (!label && defines(c))
  const raw = plain || alike(options, labels)
  const read = raw ? (s: string) => s : inWords
  return { options, plain, raw, read, fallback: !raw && !read(options[0]) ? options[0] : '' }
}

/** 只差引用的方案都写成省略号就分不清了。查不到印法时，只给不同的引用写出名字。 */
export function optionLabels(options: string[], known = new Map<string, string>()) {
  const labels = new Map(known)
  const groups = Map.groupBy(options.map(inWords), (text) => text.replace(REFERENCE, '…'))
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const refs = group.map((s) => [...s.matchAll(REFERENCE)])
    for (const i of refs[0].keys()) {
      const choices = new Map(refs.flatMap((row) => row[i] ? [[row[i][0], row[i][1]] as const] : []))
      if (choices.size < 2) continue
      // 同一个名字，改的是引文前后的注或引用方式，只有源码分得清。
      const distinct = new Set(choices.values()).size === choices.size
      for (const [ref, key] of choices) if (!known.has(ref)) labels.set(ref, distinct ? key : ref)
    }
  }
  return labels
}

/** 表或图的编号和标题。 */
export const TitleText = memo(({ number, tex }: { number: string; tex: string }) => <>{number && number + tr(' · ', '　', '　')}{render(styled(tex))}</>)

const QUOTED = /(`[^`\n]*`|(?<!\\)\$(?![\s\d.,]*\s)(?:\\.|[^$\\\n])+?(?<!\s)\$(?!\d)|\\\((?:[^\\]|\\[^)])+\\\)|~?\\[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*\})/
/** 一句答复：公式排出来，引用不露出名字，别的字照原样。 */
export const Said = memo(({ text }: { text: string }) => <>{text.split(QUOTED).map((p, i) => <Fragment key={i}>{p[0] === '`' ? p : i % 2 ? render(p) : p.replace(/\\([%&#_$])/g, '$1')}</Fragment>)}</>)

/** 以可读形式呈现一段 TeX 源码及其差异；raw 时照原样。 */
export const TexText = memo(function TexText({ parts, raw, labels }: { parts: DiffPart[]; raw: boolean; labels?: Map<string, string> }) {
  const at = hand()
  return (
    <div className="tex">
      {parts.map((p, i) => {
        const body = raw ? p.text : render(p.text, labels, at, ahead(parts[i + 1]?.text))
        return p.kind === 'same' ? <span key={i}>{body}</span> : <mark key={i} className={p.kind}>{body}</mark>
      })}
    </div>
  )
})
