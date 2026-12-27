import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { tr } from '../../shared/i18n'
import { languageOf, legible, targetOf, tongueOf } from '../../shared/language'
import { type Box, union } from '../aim'
import { Icon } from '../icon'
import { inMenu, watch } from '../intent'
import { leaving } from '../motion'
import { type Swept, askInto, attempt, get, set, slidingOf, useApp, writtenIn } from '../state'
import { RTL, tagOf, textIn, tidy } from '../told'
import { anchor } from './Menu'
import { Spinner } from './controls'

/** 可以选中来译的地方。 */
const PLACES = '.pages, .talk'
const languageHere = (around: string) => languageOf(around) ?? writtenIn(get()) ?? ''

function picked(): Swept | null {
  const s = getSelection()
  if (!s || s.isCollapsed || !s.rangeCount || get().draft) return null
  const range = s.getRangeAt(0)
  const el = range.startContainer.parentElement
  if (!el?.closest(PLACES) || el.closest('.told, textarea, input')) return null
  const text = tidy(textIn(range))
  if (!legible(text)) return null
  const boxes = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1)
  if (!boxes.length) return null
  // 前后各带一段，一个词才知道是哪个意思
  const block = el.closest('.textLayer, .patch, .print, p, li, pre') ?? el
  const [before, after] = [document.createRange(), document.createRange()]
  before.selectNodeContents(block)
  before.setEnd(range.startContainer, range.startOffset)
  after.selectNodeContents(block)
  if (block.contains(range.endContainer)) after.setStart(range.endContainer, range.endOffset)
  else after.collapse()
  const around = `${tidy(textIn(before)).slice(-400)} ${text} ${tidy(textIn(after)).slice(0, 400)}`.trim()
  const last = boxes.at(-1)!
  const whole = union(boxes)
  return {
    text,
    around,
    // 几个字看不出是哪种语言，看它前后的
    tongue: tongueOf(text, languageHere(around), get().settings!),
    whole,
    at: { ...union(boxes.filter((r) => Math.abs(r.bottom - last.bottom) < last.height / 2)), top: whole.top },
    slid: slidingOf(get()) && !!el.closest('.pages')
  }
}

/** 滑动翻译时框出来的一块。 */
export function sweep(words: string, at: Box) {
  const text = tidy(words)
  if (legible(text)) set({ swept: { text, around: text, tongue: tongueOf(text, languageHere(text), get().settings!), whole: at, at, slid: true, framed: true } })
}

/** 选中文字时，旁边有一个翻译按钮，点了在原处看译文；滑动翻译时直接译。写批注时，按钮在批注框里。 */
export function Selected() {
  const settings = useApp((s) => s.settings!)
  const [now, setNow] = useState<Swept | null>(null)
  const [answer, setAnswer] = useState<string | null | undefined>()
  const box = useRef<HTMLElement>(null)
  const asked = useRef<Swept | null>(null)
  const ask = async (it: Swept) => {
    // 没有点按钮的，菜单从划的地方弹出
    if (it.slid) anchor(it.at)
    const to = targetOf(it.tongue, get().settings!) ?? (await askInto(it.tongue))
    if (!to || asked.current !== it) return
    setAnswer(null)
    const text = await attempt(window.api.translateText(to, it.text, it.around))
    if (asked.current === it) setAnswer(text || undefined)
  }
  const show = useRef((next: Swept | null) => {
    asked.current = next
    setNow(next)
    setAnswer(undefined)
    if (next?.slid) void ask(next)
  }).current
  const swept = useApp((s) => s.swept)
  useEffect(() => void (swept && (show(swept), set({ swept: null }))), [swept])
  useEffect(() => {
    const inside = (e: Event) => !!box.current?.contains(e.target as Node) || inMenu(e)
    // 页面自己先处理松开的这一下；标成批注的，这时已经不再选着
    let here = false
    const up = (e: PointerEvent) =>
      void (inside(e) || !here || setTimeout(() => setTimeout(() => {
        const next = picked()
        if (next || !asked.current?.framed) show(next)
      })))
    const down = (e: PointerEvent) => {
      if (inside(e)) return
      here = !!(e.target as Element).closest?.(PLACES)
      if (asked.current) show(null)
    }
    // 先收起译文，打开着的修改还在
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !asked.current) return
      e.stopImmediatePropagation()
      show(null)
    }
    const close = () => void (asked.current && show(null))
    const scroll = (e: Event) => void (inside(e) || (asked.current && show(null)))
    document.addEventListener('pointerup', up)
    document.addEventListener('pointerdown', down, true)
    addEventListener('keydown', key, true)
    addEventListener('resize', close)
    document.addEventListener('scroll', scroll, true)
    return () => {
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointerdown', down, true)
      removeEventListener('keydown', key, true)
      removeEventListener('resize', close)
      document.removeEventListener('scroll', scroll, true)
    }
  }, [])
  // 页面换了样子，原来的位置就不对了
  const look = useApp((s) => [s.doc?.id, s.doc?.current, s.mode, s.reading, s.preview, s.zoom, s.sidebar, s.inspector, s.chatOpen, s.sheet].join())
  useEffect(() => void (asked.current && show(null)), [look])
  if (!now) return null
  const { at, whole, tongue, framed } = now
  return (
    <>
      {framed && <i ref={leaving} className="swept" style={{ left: whole.left, top: whole.top, width: whole.right - whole.left, height: whole.bottom - whole.top }} />}
      {typeof answer === 'string' ? (
        <Answer box={box} now={now} text={answer} language={targetOf(tongue, settings)!} onClose={() => asked.current === now && show(null)} />
      ) : (
        <button ref={(el) => ((box.current = el), leaving(el))} className="lookup glass" aria-label={tr('Translate', '翻译', '翻譯')} title={tr('Translate', '翻译', '翻譯')} disabled={answer === null} style={{ left: Math.min(at.right + 4, innerWidth - 44), top: Math.min(at.bottom + 4, innerHeight - 44) }} onPointerDown={(e) => e.preventDefault()} onClick={() => void ask(now)}>
          {answer === null ? <Spinner size={13} /> : <Icon name="translate" size={0.72} />}
        </button>
      )}
    </>
  )
}

const WIDE = 360

function Answer({ box, now, text, language, onClose }: { box: RefObject<HTMLElement | null>; now: Swept; text: string; language: string; onClose: () => void }) {
  const { at, whole } = now
  const [above, setAbove] = useState(false)
  const [wide, setWide] = useState(WIDE)
  // 下面放不下时放到上面
  useLayoutEffect(() => {
    const h = box.current!.offsetHeight
    setWide(box.current!.offsetWidth)
    if (at.bottom + 8 + h > innerHeight - 12 && at.top - 8 - h > 12) setAbove(true)
  }, [])
  // 原文和译文都在看，离得远一些才算走开
  useEffect(() => watch({ zones: () => [whole, box.current!.getBoundingClientRect()], away: onClose, near: 24, off: 360, halt: 700 }), [])
  const left = Math.max(12, Math.min((at.left + at.right) / 2 - wide / 2, innerWidth - wide - 12))
  return (
    <p ref={(el) => ((box.current = el), leaving(el))} className="looked glass" role="status" lang={tagOf(language)} dir={RTL.test(language) ? 'rtl' : undefined} style={{ left, maxWidth: WIDE, ...(above ? { bottom: innerHeight - at.top + 8 } : { top: at.bottom + 8 }) }}>
      {text}
    </p>
  )
}
