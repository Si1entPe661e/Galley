import { Component } from 'react'
import { flushSync } from 'react-dom'

// 动画只用两种办法：样式里的过渡，和提交后从原来的位置移到新位置（FLIP）。
// 动的都是 translate、scale、opacity，由合成线程完成，主线程在画 PDF 时也不停顿。

const calm = matchMedia('(prefers-reduced-motion: reduce)')
/** 系统设了减弱动态效果。 */
export const still = () => calm.matches

/** 与样式表里的 --spring、--slow 一致。 */
export const SLOW = 550
const OMEGA = 9.23 / SLOW

/** 临界阻尼弹簧：离终点 d、速度 v（每毫秒），过了 t 毫秒后的位移与速度。 */
export function spring(d: number, v: number, t: number): [number, number] {
  const k = v + OMEGA * d
  const e = Math.exp(-OMEGA * t)
  return [(d + k * t) * e, (v - OMEGA * k * t) * e]
}

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** 从 from 的样子回到它现在的样子。 */
export function settle(el: Element, from: Keyframe, ms = SLOW): Animation {
  const to = Object.fromEntries(Object.keys(from).map((k) => [k, { opacity: 1, scale: 1, translate: '0px 0px' }[k]!]))
  return el.animate([from, to], { duration: ms, easing: token('--spring'), id: 'settle' })
}

/** 竖着滑回原位：从 d 处、以速度 v 出发。静止出发时与 settle 是同一条曲线，所以上面的浮层能稳稳跟着；用 transform，可以与 settle 叠加。 */
export function glide(el: Element, d: number, v: number): Animation {
  const at = (y: number) => ({ transform: `translateY(${y}px)` })
  if (!v) return el.animate([at(d), at(0)], { duration: SLOW, easing: token('--spring') })
  return el.animate(Array.from({ length: 56 }, (_, i) => at(i < 55 ? spring(d, v, i * 10)[0] : 0)), SLOW)
}

/** 停掉还没走完的 settle，之后量到的就是它真正的位置。 */
export const unsettle = (el: Element) => el.getAnimations().forEach((a) => a.id === 'settle' && a.cancel())

/** 用作 ref：React 移走这个元素以后，把它放回原处淡出，再真正拿掉。怎么淡出由样式表里的 .leaving 决定。 */
export const leaving = (el: HTMLElement | null) => (el ? () => linger(el) : undefined)

function linger(el: HTMLElement) {
  const { parentNode: home, nextSibling: next } = el
  if (still() || !home) return
  const seen = getComputedStyle(el.matches('.popover, .scrim') ? (el.lastElementChild ?? el) : el).opacity
  const scrolled = [el, ...el.querySelectorAll('*:not(.textLayer *)')].flatMap((e) => (e.scrollTop ? [[e, e.scrollTop] as const] : []))
  queueMicrotask(() => {
    // 只是重新渲染，或者外面整块都不在了
    if (el.isConnected || !home.isConnected) return
    home.insertBefore(el, next?.parentNode === home ? next : null)
    el.classList.add('leaving')
    el.style.setProperty('--seen', seen)
    el.inert = true
    el.ariaHidden = 'true'
    for (const [e, top] of scrolled) e.scrollTop = top
    const all = el.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation && a.animationName.startsWith('leave'))
    const gone = () => el.remove()
    Promise.all(all.map((a) => a.finished)).then(gone, gone)
  })
}

/** 内容换了一批以后，外框从原来的大小 was 变过去。 */
export function grow(el: HTMLElement, was: number, side: 'width' | 'height' = 'height') {
  el.getAnimations().forEach((a) => a.id === 'grow' && a.cancel())
  const now = side === 'height' ? el.offsetHeight : el.offsetWidth
  if (Math.abs(now - was) < 2) return
  const at = (px: number) => ({ [side]: `${px}px`, overflow: 'hidden' })
  el.animate([at(was), at(now)], { duration: 420, easing: token('--spring'), id: 'grow' })
}

/** 用作 ref：出现时就有的不淡入，之后才加进来的淡入。 */
export const awake = (el: HTMLElement | SVGElement | null) => {
  if (!el) return
  const timer = setTimeout(() => (el.dataset.live = ''), 80)
  return () => clearTimeout(timer)
}

/** 两样都要：自己离开时淡出，里面后来的淡入。 */
export const lively = (el: HTMLElement | null) => {
  const [a, b] = [awake(el), leaving(el)]
  return () => (a?.(), b?.())
}

/** on 变化的那次提交：改动页面之前量一次，全部改完、画出来之前再接着动。 */
export class Before<T> extends Component<{ on: string; measure: () => T | null; play: (was: T) => void; ready?: () => void }> {
  getSnapshotBeforeUpdate(prev: Before<T>['props']): T | null {
    return prev.on === this.props.on || still() ? null : prev.measure()
  }
  componentDidUpdate(prev: Before<T>['props'], _: unknown, was: T | null) {
    if (prev.on !== this.props.on) this.props.ready?.()
    // 等 ready 引起的更新也提交完
    if (was) queueMicrotask(() => this.props.play(was))
  }
  render() {
    return null
  }
}

/** 尺寸变了的那一帧就按新尺寸画，不留到下一帧。 */
export function onResize(els: Element | Element[], run: () => void): () => void {
  const ro = new ResizeObserver(() => flushSync(run))
  for (const el of [els].flat()) ro.observe(el)
  return () => ro.disconnect()
}
