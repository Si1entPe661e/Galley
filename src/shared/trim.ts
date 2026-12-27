import { tablesIn } from './tables'
import { plainTex, uncommented, unset, words } from './text'

// 有些改动只是删掉了几句话，源码却整段换过：比如表注写在自定义的命令里，删注时整条命令要换成它的定义。

/** 一个参数完了，后面是另一个参数或另一条命令；加粗、斜体一类的不算。 */
const BORDER = /\}\s*\{|\n\s*\n|\\par(?![a-z])|\}[^]*\\(?!text|emph|em(?![a-z])|bf|it|sc|sf|tt|underline|uline)[a-zA-Z]+\*?\s*(?:\[[^\]]*\]\s*)?\{/

export interface Passage {
  /** 从原文第几个字符起。 */
  at: number
  text: string
}

const blank = (s: string) => s.replace(/[^\n]/g, ' ')
const commented = (tex: string) => tex.replace(/(^|[^\\])(%[^\n]*)/g, (_, a: string, b: string) => a + blank(b))

/** 印出来的只少了几句话，别的一字不差：少的是哪几句；还有别的不同就没有。 */
export function trimmed(original: string, candidate: string): Passage[] | null {
  if (!candidate.trim() || original.length > 60000) return null
  const [a, b] = [unset(commented(original)), unset(uncommented(candidate))]
  // 表里的格子变了，要看整张表
  const cells = (s: string) => tablesIn(s).map((t) => t.words.join(' ')).join('\n')
  if (cells(a) !== cells(b)) return null
  // 标签、文件名一类只当名字用的参数：改成别的写法以后还在源码里
  const named = (s: string, t: { s: number; e: number }) => /\{\s*$/.test(s.slice(0, t.s)) && /^\s*\}/.test(s.slice(t.e)) && /^[\w-]+$/.test(s.slice(t.s, t.e)) && candidate.includes(s.slice(t.s, t.e))
  const own = words(plainTex(a)).filter((t) => !named(a, t))
  const now = words(plainTex(b)).map((t) => t.t)
  if (now.length >= own.length || !now.length) return null
  // 一句一句地看还在不在
  const parts: { from: number; to: number }[] = []
  for (let i = 0; i < own.length; i++) {
    const last = parts.at(-1)
    const gap = i ? a.slice(own[i - 1].e, own[i].s) : ''
    // 参数和参数之间一定断开；句子太短的，连着下一句
    if (!last || BORDER.test(gap) || (/[。！？；!?;]|\.\s/.test(gap) && i - last.from > 3)) parts.push({ from: i, to: i + 1 })
    else last.to = i + 1
  }
  const flat = (list: string[]) => ` ${list.join(' ')} `
  const whole = flat(now)
  const said = (p: { from: number; to: number }) => own.slice(p.from, p.to).map((t) => t.t)
  const gone = parts.filter((p) => !whole.includes(flat(said(p))))
  const left = parts.filter((p) => !gone.includes(p)).flatMap(said)
  if (!gone.length || flat(left) !== whole || gone.reduce((n, p) => n + p.to - p.from, 0) < 4) return null
  const out: Passage[] = []
  for (const p of gone) {
    const from = own[p.from].s
    const to = own[p.to - 1].e
    const tail = /^(?:\\?[%)\]”’"'）】」』])*[。．.！？!?；;：:，,]?[)\]”’）】」』]*/.exec(original.slice(to))![0].length
    const last = out.at(-1)
    // 挨着的几句并成一段
    if (last && !original.slice(last.at + last.text.length, from).trim()) last.text = original.slice(last.at, to + tail)
    else out.push({ at: from, text: original.slice(from, to + tail) })
  }
  // 删的是表里的几行、公式，要看排好的样子
  return out.some((p) => /(^|[^\\])&|\\\\|\\begin|\\\[|\$\$/.test(p.text)) ? null : out
}
