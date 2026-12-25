import type { ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { tr } from '../../shared/i18n'
import { INKS, PENS } from '../../shared/notes'
import { commands, glyphs } from '../../shared/shortcuts'
import type { Ink, Pen } from '../../shared/types'
import { Icon, type SymbolName } from '../icon'
import { type Tool, changed, setInk, setTool, useApp, versionOf } from '../state'
import { stepNotes } from './Composer'

export const ICON: Record<Tool, SymbolName> = { select: 'character.cursor.ibeam', highlight: 'highlighter', underline: 'underline', strike: 'strikethrough', area: 'rectangle.dashed', note: 'note.text' }
export const inkName = (ink: Ink) => ({ yellow: tr('Yellow', '黄色', '黃色'), red: tr('Red', '红色', '紅色'), green: tr('Green', '绿色', '綠色'), blue: tr('Blue', '蓝色', '藍色'), purple: tr('Purple', '紫色', '紫色'), pink: tr('Pink', '粉色', '粉紅色'), orange: tr('Orange', '橙色', '橙色'), gray: tr('Gray', '灰色', '灰色') })[ink]

const Pick = ({ on, label, ink, onClick, children }: { on: boolean; label: string; ink?: Ink; onClick: () => void; children: ReactNode }) => (
  <button role="radio" data-ink={ink} aria-checked={on} aria-label={label} title={label} onClick={onClick}>{children}</button>
)
const Pens = <T extends Tool>({ all, value, size, onPick }: { all: readonly T[]; value: Tool; size: number; onPick: (t: T) => void }) => (
  <div role="radiogroup" aria-label={tr('Tool', '工具', '工具')}>
    {all.map((t) => <Pick key={t} on={t === value} label={commands()[t].label} onClick={() => onPick(t)}><Icon name={ICON[t]} size={size} /></Pick>)}
  </div>
)
const Inks = ({ value, onPick }: { value: Ink; onPick: (c: Ink) => void }) => (
  <div role="radiogroup" aria-label={tr('Color', '颜色', '顏色')} className="inks">
    {INKS.map((c) => <Pick key={c} ink={c} on={c === value} label={inkName(c)} onClick={() => onPick(c)}><i /></Pick>)}
  </div>
)

/** 批注框里的一行：只改这一条的标法与颜色，不影响下一条。框选和便签没有标法。 */
export const Look = ({ pen, ink, onChange }: { pen?: Pen; ink: Ink; onChange: (look: { pen?: Pen; ink?: Ink }) => void }) => (
  <div className="kinds" onMouseDown={(e) => e.preventDefault()}>
    {pen && <Pens all={PENS} value={pen} size={0.72} onPick={(pen) => onChange({ pen })} />}
    <Inks value={ink} onPick={(ink) => onChange({ ink })} />
  </div>
)

/** 页面右侧的标注工具、颜色，以及撤销和重做。批注框打开时，标法与颜色改的也是正在写的这一条。 */
export function Tools() {
  const { tool, ink } = useApp(
    useShallow((s) => ({ tool: s.draft?.kind === 'text' ? s.draft.pen : s.draft ? s.draft.kind : s.tool, ink: s.draft?.ink ?? s.settings?.ink ?? 'yellow' }))
  )
  // 正在写的也算一步
  const can = useApp(
    useShallow((s) => {
      const v = versionOf(s.doc)
      const writing = !!s.draft && changed(s.draft)
      return { undo: !!v?.undo || writing || (!!s.draft && !s.draft.id), redo: !!v?.redo && !writing }
    })
  )
  return (
    // 焦点留在批注框
    <div className="tools glass" onMouseDown={(e) => e.preventDefault()}>
      <Pens all={['select', ...PENS, 'area', 'note'] as Tool[]} value={tool} size={0.8} onPick={setTool} />
      <Inks value={ink} onPick={setInk} />
      <div className="undo">
        {(['undo', 'redo'] as const).map((k) => {
          const { label, keys } = commands()[k]
          return (
            <button key={k} aria-label={label} title={`${label} ${glyphs(keys!).join('')}`} disabled={!can[k]} onClick={() => void stepNotes(k === 'undo')}>
              <Icon name={k === 'undo' ? 'arrow.uturn.backward' : 'arrow.uturn.forward'} size={0.8} />
            </button>
          )
        })}
      </div>
    </div>
  )
}
