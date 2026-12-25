import { useShallow } from 'zustand/react/shallow'
import { Before, SLOW, settle, unsettle } from '../motion'
import { type Side, comparable, useApp, versionOf, viewable } from '../state'
import { near, panes, riding } from './panes'

/** 页面眼前那一点在窗口里的位置，和它现在看上去的大小。 */
interface View {
  el: HTMLElement
  sha: string
  u: number
  x: number
  y: number
  scale: number
  left: number
  right: number
}
interface Shot {
  spots: Map<Element, number>
  views: View[]
}

const parts = () => document.querySelectorAll<HTMLElement>('.toolbar .group, .tools, .link, .focus, .seam, .tour, .chat.open')

/** 各处按自己靠着的那一边对齐。 */
function spot(el: Element) {
  const { left, right } = el.getBoundingClientRect()
  return el.closest('.end, .tools') ? right : el.closest('.cluster:not(.center), .chat') ? left : (left + right) / 2
}

/** 视图露出页面的范围；正在移动时，向外多露出来的不算。 */
function frame(el: HTMLElement) {
  const { left, right } = el.getBoundingClientRect()
  return { left: left + (parseFloat(el.style.paddingLeft) || 0), right: right - (parseFloat(el.style.paddingRight) || 0) }
}

const eye = (el: HTMLElement) => el.getBoundingClientRect().top + el.clientHeight * 0.42

function measure(): Shot {
  const views = (['old', 'new'] as Side[]).flatMap((side): View[] => {
    const h = panes.handles[side]
    const sheet = h?.el.querySelector<HTMLElement>('.pages')
    if (!h || !sheet?.offsetWidth) return []
    const r = sheet.getBoundingClientRect()
    const k = r.width / sheet.offsetWidth
    const y = eye(h.el)
    return [{ el: h.el, sha: h.file.sha, u: h.toU((y - r.top) / k), x: r.left + r.width / 2, y, scale: Number(h.el.dataset.scale) * k, ...frame(h.el) }]
  })
  return { spots: new Map([...parts()].map((el) => [el, spot(el)])), views }
}

let turn = 0

function play(was: Shot) {
  const n = ++turn
  const going: Animation[] = []
  for (const el of parts()) {
    const from = was.spots.get(el)
    if (from === undefined) continue
    unsettle(el)
    const d = from - spot(el)
    if (Math.abs(d) > 0.5) going.push(settle(el, { translate: `${d}px 0px` }))
  }
  const kept = Object.values(panes.handles).filter((h) => was.views.some((v) => v.el === h.el))
  for (const side of ['old', 'new'] as Side[]) {
    const h = panes.handles[side]
    if (!h) continue
    const { el } = h
    const sheet = el.querySelector<HTMLElement>('.pages')
    if (!sheet) continue
    const v = was.views.find((v) => v.el === el && v.sha === h.file.sha)
    // 对照时另一侧留在原处，新的一侧淡入
    if (!v) {
      if (kept.length) going.push(settle(sheet, { opacity: 0 }))
      continue
    }
    bleed(el, 0, 0)
    unsettle(sheet)
    const r = sheet.getBoundingClientRect()
    const at = h.toPx(v.u)
    const k = v.scale / Number(el.dataset.scale)
    const [dx, far] = [v.x - (r.left + r.width / 2), v.y - (r.top + at)]
    // 同时要去别处时只走最后一段；已经在滑过去的不再加一段
    const dy = near(el, far) === far ? far : riding(side) ? 0 : near(el, far)
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(k - 1) < 0.002) continue
    const now = frame(el)
    bleed(el, Math.max(0, now.left - v.left), Math.max(0, v.right - now.right))
    sheet.style.transformOrigin = `50% ${at}px`
    going.push(settle(sheet, { translate: `${dx}px ${dy}px`, scale: k }))
    h.look(el.scrollTop - dy)
  }
  if (!going.length) return
  const done = Promise.allSettled(going.map((a) => a.finished)).then(() => {
    if (n !== turn) return
    panes.moving = undefined
    for (const h of Object.values(panes.handles)) {
      bleed(h.el, 0, 0)
      h.look()
    }
  })
  panes.moving = Promise.race([done, new Promise((r) => setTimeout(r, SLOW + 200))])
}

/** 视图变窄时，移动途中先向外多露出一截，页面不会在新的边上被切断。 */
function bleed({ style }: HTMLElement, left: number, right: number) {
  const px = (n: number) => (n ? `${n}px` : '')
  style.marginLeft = px(-left)
  style.paddingLeft = px(left)
  style.marginRight = px(-right)
  style.paddingRight = px(right)
}

/** 边栏开合、换视图、缩放时，工具栏和页面从原来的位置移过去。 */
export function Stage() {
  const on = useApp(
    useShallow((s) => {
      const v = versionOf(s.doc)
      const mode = !comparable(s.doc, v) ? 'new' : viewable(v) ? s.mode : 'old'
      // zoom 只用来跟着缩放重新计算
      return [!!s.folder && s.sidebar, !!s.doc && s.inspector, mode, s.doc?.id, s.zoom && panes.zooms]
    })
  )
  return <Before on={on.join()} measure={measure} play={play} ready={() => panes.fit.forEach((f) => f())} />
}
