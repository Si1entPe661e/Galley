import { type JSX, memo } from 'react'
import { tr } from '../../shared/i18n'
import { complex } from '../../shared/looks'
import { type DiffPart, pieces } from '../../shared/text'
import { styled } from '../brief'
import { drawn, written } from '../formula'
import { LOOKS, SPECIAL, SWITCHES, silent, tidied } from '../spelling'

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
      if (/^\\[a-zA-Z]+$/.test(all[i - 1] ?? '') && Object.hasOwn(SPECIAL, all[i - 1])) return null
      if (!p.includes('\n')) return ' '
      if (all[i + 1] === '\\item' || at.ended === 'th') return '\n'
      const after = all.slice(i + 1).find((q) => q.trim() && !quiet(q))?.[0] ?? next
      return CJK.test(at.last ?? '') && CJK.test(after ?? '') ? null : ' '
    }
    at.ended = undefined
    if (!quiet(p)) at.last = p.at(-1)
    const say = (s: string) => (at.now.length && s.trim() ? <span key={i} className={at.now.join(' ')}>{s}</span> : s)
    const math = /^\$([^]+)\$$/.exec(p)?.[1] ?? /^\\\(([^]+)\\\)$/.exec(p)?.[1]
    if (math) return <span key={i} dangerouslySetInnerHTML={{ __html: drawn(math) }} />
    const ref = /^\\[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^{}]*)\}$/.exec(p)
    if (ref && labels?.has(p)) return say(labels.get(p)!)
    if (ref) return <span key={i} className="cite">{ref[1].replace(/\s*,\s*/g, ', ')}</span>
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
    if (name === 'item') return <span key={i} className="bullet">•</span>
    if (Object.hasOwn(SPECIAL, p)) return say(SPECIAL[p])
    if (silent(p)) return null
    return name ? <span key={i} className="command">{p}</span> : say(p)
  })
}

/** 表或图的编号和标题。 */
export const TitleText = memo(({ number, tex }: { number: string; tex: string }) => <>{number && number + tr(' · ', '　', '　')}{render(styled(tex))}</>)

const isBlock = (s: string) => /\\begin\{(?!itemize|enumerate|description|quote|quotation|abstract|center|flush)|\\\[|\$\$|\\(?:includegraphics|toprule)/.test(s.replace(/(?<![\\$])\$(?!\$)(?:\\.|[^$\\])+\$/g, ''))

/** 以可读形式呈现一段 TeX 源码及其差异。 */
export const TexText = memo(function TexText({ parts, raw, block, labels }: { parts: DiffPart[]; raw: boolean; block?: boolean; labels?: Map<string, string> }) {
  const text = parts.map((p) => p.text).join('')
  const code = !raw && ((block && complex(text)) || isBlock(text))
  const at = hand()
  return (
    <div className={`tex ${code ? 'code' : ''}`}>
      {parts.map((p, i) => {
        const body = raw || code ? p.text : render(p.text, labels, at, ahead(parts[i + 1]?.text))
        return p.kind === 'same' ? <span key={i}>{body}</span> : <mark key={i} className={p.kind}>{body}</mark>
      })}
    </div>
  )
})
