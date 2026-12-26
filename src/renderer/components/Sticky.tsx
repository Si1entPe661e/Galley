import { type PointerEvent, useEffect, useMemo, useRef, useState } from 'react'
import { tr } from '../../shared/i18n'
import type { Annotation, Rect } from '../../shared/types'
import { Icon } from '../icon'
import { type Bent } from '../../shared/warp'
import { type PdfFile, inkOf } from '../pdf'
import type { Face } from '../../shared/people'
import type { Draft } from '../state'
import { type Card, apart, card } from '../sticky'
import { Who } from './Who'

type Ink = Awaited<ReturnType<typeof inkOf>>

export interface Stuck {
  a: Annotation
  at: Rect
}

interface Props {
  /** 这一页上的便签。 */
  notes: Stuck[]
  /** 正在写的、还没存下的。 */
  draft: Draft | null
  file: PdfFile
  page: number
  /** 页面现在的大小，和给译文分开的地方。 */
  size: [number, number]
  bent?: Bent
  scale: number
  /** 页面右边被工具挡住的宽度（屏幕像素）。 */
  covered: number
  /** 页边已经占用的位置（屏幕像素）。 */
  taken: Omit<Card, 'rows'>[]
  names: Map<string, string[]>
  /** 批注的序号，写在便签上。 */
  numbers: Map<string, number>
  faces: Map<string, Face>
  tone: (a: Annotation) => string
  onOpen: (a: Annotation) => void
  /** 挪到别处；不能挪的不给。 */
  onMove: (a: Annotation, to: { clientX: number; clientY: number }) => Promise<unknown> | null
}

/** 贴在页面上的便签：旁边有空就写出文字，没有就缩成图标，指上去再展开。 */
export function Stickies({ notes, draft, file, page, size, bent, scale, covered, taken, names, numbers, faces, tone, onOpen, onMove }: Props) {
  const [ink, setInk] = useState<Ink>()
  const any = notes.length > 0
  useEffect(() => {
    if (!any) return
    let live = true
    void inkOf(file, page).then((x: Ink) => live && setInk(bent ? apart(x, bent, file.sizes[page - 1][1]) : x), () => {})
    return () => void (live = false)
  }, [file, page, any, bent])
  const spots = notes.map(({ a, at }) => `${a.id} ${at.x} ${at.y} ${numbers.get(a.id)} ${names.get(a.id)} ${faces.has(a.author ?? '')} ${a.comment}`).join() + taken.map((t) => `${t.x} ${t.y}`).join()
  const cards = useMemo(() => {
    const used = [...taken]
    for (const { at } of notes) used.push({ x: at.x * size[0] * scale, y: at.y * size[1] * scale, width: at.w * size[0] * scale, height: at.h * size[1] * scale })
    return new Map(
      notes.map(({ a, at }, i) => {
        // 头像差不多占两个字母宽
        const c = card(ink, at, [numbers.get(a.id), ...(faces.has(a.author ?? '') ? ['WW'] : []), ...(names.get(a.id) ?? []), a.comment].join(' '), scale, used.filter((_, k) => k !== taken.length + i))
        if (c.width) used.push(c)
        return [a.id, c]
      })
    )
  }, [ink, spots, scale, file])
  const [w, h] = size
  return (
    <>
      {notes.map(({ a, at }) => (
        <One key={a.id} a={a} at={at} card={draft?.id === a.id ? undefined : cards.get(a.id)} ink={(draft?.id === a.id ? draft.ink : a.ink) ?? 'yellow'} width={w * scale} height={h * scale} tone={tone(a)} names={names.get(a.id)} n={numbers.get(a.id)} covered={covered} onOpen={onOpen} onMove={onMove} />
      ))}
      {draft && !draft.id && draft.rects[0].page === page && <Mark at={draft.rects[0]} ink={draft.ink} width={w * scale} height={h * scale} />}
    </>
  )
}

/** 刚贴上、还在写的，只有图标。 */
function Mark({ at, ink, width, height }: { at: Rect; ink: string; width: number; height: number }) {
  return (
    <span className="sticky small on" data-ink={ink} style={{ left: (at.x + at.w / 2) * width, top: (at.y + at.h / 2) * height }}>
      <Icon name="note.text" size={0.6} />
    </span>
  )
}

function One({ a, at, card, ink, width, height, tone, names, n, covered, onOpen, onMove }: { a: Annotation; at: Rect; card?: Card; ink: string; width: number; height: number; tone: string; names?: string[]; n?: number; covered: number; onOpen: Props['onOpen']; onMove: Props['onMove'] }) {
  const from = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const centre = { x: (at.x + at.w / 2) * width, y: (at.y + at.h / 2) * height }
  const down = (e: PointerEvent) => {
    if (e.button) return
    from.current = { x: e.clientX, y: e.clientY, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: PointerEvent) => {
    const f = from.current
    if (!f) return
    const [x, y] = [e.clientX - f.x, e.clientY - f.y]
    if (!f.moved && Math.hypot(x, y) < 4) return
    f.moved = true
    setDrag({ x, y })
  }
  const up = (e: PointerEvent) => {
    const f = from.current
    if (!f?.moved) return
    const r = (e.currentTarget as HTMLElement).closest('.page')!.getBoundingClientRect()
    const done = onMove(a, { clientX: r.left + centre.x + e.clientX - f.x, clientY: r.top + centre.y + e.clientY - f.y })
    void Promise.resolve(done).finally(() => setDrag(null))
  }
  const open = !!card?.width && !drag
  // 靠右的往左展开，不伸出页面
  const right = centre.x > width * 0.62
  const place = open
    ? right ? { '--right': `${width - card.x - card.width}px`, top: card.y, width: card.width } : { left: card.x, top: card.y, width: card.width }
    : right ? { '--right': `${width - centre.x}px`, top: centre.y } : { left: centre.x, top: centre.y }
  return (
    <button
      className={`sticky ${open ? '' : 'small'} ${right ? 'right' : ''} ${drag ? 'drag' : ''} ${tone}`}
      data-ink={ink}
      data-note={a.id}
      style={{ ...place, '--rows': card?.rows, '--covered': `${covered}px`, ...(drag && { translate: `${drag.x}px ${drag.y}px` }) } as any}
      aria-label={`${tr('Sticky Note', '便签', '便條')}: ${a.comment}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (from.current = null, setDrag(null))}
      onClick={() => {
        const moved = from.current?.moved
        from.current = null
        if (!moved) onOpen(a)
      }}
    >
      {!open && (n ? <i>{n}</i> : <Icon name="note.text" size={0.6} />)}
      {!open && <Who ids={[a.author]} />}
      <span>
        {n && <i>{n}</i>}
        <Who ids={[a.author]} />
        {names?.map((name, i) => <b key={i}>{name}</b>)}
        {a.comment}
      </span>
    </button>
  )
}
