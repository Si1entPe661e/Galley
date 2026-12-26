import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { tr } from '../../shared/i18n'
import { familiar, sameScript, unfamiliar } from '../../shared/language'
import { Icon } from '../icon'
import { leaving } from '../motion'
import { attempt, get, useApp } from '../state'
import { RTL, tagOf, textIn, tidy } from '../told'
import { Spinner } from './controls'

/** 选中的一段文字，在窗口里的位置，和它前后的文字。 */
interface Pick {
  text: string
  around: string
  left: number
  right: number
  top: number
  bottom: number
}

/** 可以选中来译的地方。 */
const PLACES = '.pages, .talk'

function picked(): Pick | null {
  const s = getSelection()
  if (!s || s.isCollapsed || !s.rangeCount || get().draft) return null
  const range = s.getRangeAt(0)
  const el = range.startContainer.parentElement
  if (!el?.closest(PLACES) || el.closest('.told, textarea, input')) return null
  const text = tidy(textIn(range))
  const native = get().settings!.native!
  if (!text || !unfamiliar(text, native)) return null
  const boxes = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1)
  if (!boxes.length) return null
  // 前后各带一段，一个词才知道是哪个意思
  const block = el.closest('.textLayer, .patch, p, li, pre') ?? el
  const [before, after] = [document.createRange(), document.createRange()]
  before.selectNodeContents(block)
  before.setEnd(range.startContainer, range.startOffset)
  after.selectNodeContents(block)
  if (block.contains(range.endContainer)) after.setStart(range.endContainer, range.endOffset)
  else after.collapse()
  const around = `${tidy(textIn(before)).slice(-400)} ${text} ${tidy(textIn(after)).slice(0, 400)}`.trim()
  // 几个字看不出是哪种语言，看它前后的
  if (sameScript(text, native) && familiar(around, native)) return null
  const last = boxes.at(-1)!
  const row = boxes.filter((r) => Math.abs(r.bottom - last.bottom) < last.height / 2)
  return {
    text,
    around,
    left: Math.min(...row.map((r) => r.left)), right: Math.max(...row.map((r) => r.right)),
    top: Math.min(...boxes.map((r) => r.top)), bottom: last.bottom
  }
}

/** 选中外文时，旁边有一个翻译按钮，点了在原处看译文。写批注时，按钮在批注框里。 */
export function Selected() {
  const native = useApp((s) => s.settings!.native!)
  const [at, setAt] = useState<Pick | null>(null)
  const [answer, setAnswer] = useState<string | null | undefined>()
  const box = useRef<HTMLElement>(null)
  const asked = useRef<Pick | null>(null)
  asked.current = at
  useEffect(() => {
    const show = (next: Pick | null) => (setAt(next), setAnswer(undefined))
    const inside = (e: Event) => !!box.current?.contains(e.target as Node)
    // 页面自己先处理松开的这一下；标成批注的，这时已经不再选着
    let here = false
    const up = (e: PointerEvent) => void (inside(e) || !here || setTimeout(() => setTimeout(() => show(picked()))))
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
  useEffect(() => (setAt(null), setAnswer(undefined)), [look])
  if (!at) return null
  const ask = async () => {
    setAnswer(null)
    const text = await attempt(window.api.translateText(native, at.text, at.around))
    if (asked.current === at) setAnswer(text)
  }
  if (typeof answer !== 'string')
    return (
      <button ref={(el) => ((box.current = el), leaving(el))} className="lookup glass" aria-label={tr('Translate', '翻译', '翻譯')} title={tr('Translate', '翻译', '翻譯')} disabled={answer === null} style={{ left: Math.min(at.right + 4, innerWidth - 44), top: Math.min(at.bottom + 4, innerHeight - 44) }} onPointerDown={(e) => e.preventDefault()} onClick={() => void ask()}>
        {answer === null ? <Spinner size={13} /> : <Icon name="translate" size={0.72} />}
      </button>
    )
  return <Answer box={box} at={at} text={answer} language={native} />
}

const WIDE = 360

function Answer({ box, at, text, language }: { box: RefObject<HTMLElement | null>; at: Pick; text: string; language: string }) {
  const [above, setAbove] = useState(false)
  const [wide, setWide] = useState(WIDE)
  // 下面放不下时放到上面
  useLayoutEffect(() => {
    const h = box.current!.offsetHeight
    setWide(box.current!.offsetWidth)
    if (at.bottom + 8 + h > innerHeight - 12 && at.top - 8 - h > 12) setAbove(true)
  }, [])
  const left = Math.max(12, Math.min((at.left + at.right) / 2 - wide / 2, innerWidth - wide - 12))
  return (
    <p ref={(el) => ((box.current = el), leaving(el))} className="looked glass" role="status" lang={tagOf(language)} dir={RTL.test(language) ? 'rtl' : undefined} style={{ left, maxWidth: WIDE, ...(above ? { bottom: innerHeight - at.top + 8 } : { top: at.bottom + 8 }) }}>
      {text}
    </p>
  )
}
