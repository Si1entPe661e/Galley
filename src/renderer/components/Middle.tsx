import { type HTMLAttributes, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

const pen = document.createElement('canvas').getContext('2d')!
const known = new Map<string, string>()

/** 太长时省略中间，保留结尾的日期和扩展名。 */
function shorten(text: string, width: number, font: string): string {
  const key = `${width} ${font} ${text}`
  const was = known.get(key)
  if (was !== undefined) return was
  pen.font = font
  const wide = (s: string) => pen.measureText(s).width
  let out = text
  // 量出来的宽度是取整过的，差一点不算
  if (wide(text) > width + 0.5) {
    const chars = Array.from(text)
    let tail = Math.min(13, chars.length - 1)
    while (tail > 4 && wide(chars.slice(-tail).join('')) > width * 0.56) tail--
    const end = `…${chars.slice(-tail).join('')}`
    // 开头能留多少留多少
    let [head, over] = [1, chars.length - tail]
    while (over - head > 1) {
      const mid = (head + over) >> 1
      if (wide(chars.slice(0, mid).join('') + end) <= width) head = mid
      else over = mid
    }
    out = chars.slice(0, head).join('') + end
  }
  // 拉动时每个宽度都算一遍，攒多了就清掉
  if (known.size > 4000) known.clear()
  known.set(key, out)
  return out
}

const widths = new WeakMap<Element, (width: number) => void>()
/** 宽度变了，在同一帧里一起换。 */
let watch: ResizeObserver | undefined
const watching = () => (watch ??= new ResizeObserver((all) => flushSync(() => all.forEach((e) => widths.get(e.target)?.(e.contentRect.width)))))

/** 一行放不下时省略中间的名字；有多宽由排版决定，跟着变长变短。 */
export function Middle({ children: text, className = '', ...rest }: { children: string } & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>) {
  const box = useRef<HTMLSpanElement>(null)
  const [out, setOut] = useState(text)
  const fit = (width: number) => {
    const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(box.current!)
    setOut(shorten(text, width, `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`))
  }
  // 选中时字会变粗，每次都量一下
  useLayoutEffect(() => {
    widths.set(box.current!, fit)
    fit(box.current!.getBoundingClientRect().width)
  })
  useLayoutEffect(() => {
    const el = box.current!
    watching().observe(el)
    return () => watching().unobserve(el)
  }, [])
  return <span ref={box} className={`middle ${className}`} data-text={text} {...rest}>{out}</span>
}

/** 名字旁边次要的字：地方不够时先缩它，缩到剩三成为止。 */
export const Beside = ({ children: text, className = '', ...rest }: { children: string } & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>) => (
  <span {...rest} className={`beside ${className}`} style={{ '--n': Array.from(text).reduce((n, c) => n + (c > '\u2e7f' ? 2 : 1), 0) } as any}><Middle>{text}</Middle></span>
)
