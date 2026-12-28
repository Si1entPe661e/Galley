import { fragment } from '../shared/context'
import { type Passage, trimmed } from '../shared/trim'
import { PLAIN, pictured } from '../shared/looks'
import { plainTex, words } from '../shared/text'
import type { Change } from '../shared/types'

// 换到旧稿版面上之前的核对。只看源码作的判断，新版排好后再对一遍；对不上的记在这里，不再那样显示。

const cuts = new Map<string, Passage[] | null>()
const keyOf = (c: Change) => `${c.id} ${c.chosen} ${c.original.length} ${c.candidates[c.chosen]?.length}`

/** 图表里只删了几句话的：删的是哪几句。只在原处划掉，不换整块。 */
export function cutOf(c: Change): Passage[] | null {
  if (fragment(c) || c.chosen < 0 || c.conflict || c.file === PLAIN) return null
  const id = keyOf(c)
  let hit = cuts.get(id)
  if (hit === undefined) {
    hit = pictured(c) ? trimmed(c.original, c.candidates[c.chosen]) : null
    if (cuts.size > 4000) cuts.clear()
    cuts.set(id, hit)
  }
  return hit
}
/** 新版上不只少了那几句，或者找不到它们：仍旧换整块。 */
export const refute = (c: Change) => void cuts.set(keyOf(c), null)

/** 第 at 个字符所在的括号里写着什么；外面没有括号的是全部。 */
function within(s: string, at: number): string {
  const edge = (from: number, step: 1 | -1, open: string, close: string) => {
    let depth = 0
    for (let i = from; s[i]; i += step)
      if (s[i - 1] === '\\') continue
      else if (s[i] === open) depth++
      else if (s[i] === close && !depth--) return i
    return step > 0 ? s.length : -1
  }
  return s.slice(edge(at - 1, -1, '}', '{') + 1, edge(at, 1, '{', '}'))
}

/** 只删不写：原文里拿掉一截，剩下的不印出一个字，比如括号和换行。 */
export function dropped(c: Change): boolean {
  if (c.chosen < 0) return false
  const [was, now] = [c.original, c.candidates[c.chosen]]
  if (!now.trim()) return true
  if (c.file === PLAIN || now.length >= was.length) return false
  let n = 0
  while (now[n] === was[n] && n < now.length) n++
  // 剩下的命令可能印出符号，写在这一处括号外面的不算
  return was.endsWith(now.slice(n)) && !words(plainTex(now)).length && /^(?:[\s{}&]|\\\\)*$/.test(within(now, n))
}

/** 整块都删掉了，新版上没有它；只删了设置一类的，外面那块还在。 */
export const gone = (c: Change) => dropped(c) && !fragment(c)

const fallen = new Set<string>()
/** 拼到旧稿上会错位，整页直接看新版。 */
export const fell = (pdf: string | null | undefined) => !!pdf && fallen.has(pdf)
export const fall = (pdf: string) => void fallen.add(pdf)

/** 看框外多少个词：一页上下都看得到。 */
const NEAR = 400
const HAN = /\p{Script=Han}/u
/** 字母和数字太碎的是公式，几条公式常有一样的一截。 */
const WORD = /\p{L}{3,}|\p{Script=Han}/gu
/** 离框里的头一个或末一个词这么近，才算在边上。 */
const EDGE = 6

interface Side {
  /** 整份 PDF 的词，和框里的是哪几个。 */
  words: string[]
  own: number[]
}
/** 框边上把旁边的字也收了进来，或者把自己的字漏在了外面：开头或末尾连着几个词，另一版的框里没有，框外附近却有。said 是改动里写了的，本来就该多出来或少掉。 */
export function leaking(a: Side, b: Side, kept: (j: number) => boolean, said: string): boolean {
  if (!a.own.length || !b.own.length) return false
  const [low, high] = [Math.min(...a.own), Math.max(...a.own)]
  const mine = new Set(a.own)
  const beside = ` ${a.words.slice(Math.max(0, low - NEAR), high + NEAR + 1).filter((_, i) => !mine.has(Math.max(0, low - NEAR) + i)).join(' ')} `
  for (let i = 0; i < b.own.length; i++) {
    if (kept(i)) continue
    let e = i
    while (e + 1 < b.own.length && !kept(e + 1) && b.own[e + 1] === b.own[e] + 1) e++
    const run = b.own.slice(i, e + 1).map((k) => b.words[k])
    for (let k = 0; k < run.length && (i <= EDGE || e >= b.own.length - 1 - EDGE); k++) {
      // 汉字一字算一个词，要多几个才不是碰巧
      const size = HAN.test(run[k]) ? 8 : 4
      const text = ` ${run.slice(k, k + size).join(' ')} `
      if (k + size <= run.length && (text.match(WORD)?.length ?? 0) > 1 && beside.includes(text) && !said.includes(text)) return true
    }
    i = e
  }
  return false
}
