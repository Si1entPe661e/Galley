import { useShallow } from 'zustand/react/shallow'
import { tr } from '../../shared/i18n'
import { INKS, PENS } from '../../shared/notes'
import { commands } from '../../shared/shortcuts'
import type { Ink } from '../../shared/types'
import { Icon, type SymbolName } from '../icon'
import { type Tool, setInk, setTool, useApp } from '../state'

export const ICON: Record<Tool, SymbolName> = { select: 'character.cursor.ibeam', highlight: 'highlighter', underline: 'underline', strike: 'strikethrough', area: 'rectangle.dashed' }
export const inkName = (ink: Ink) => ({ yellow: tr('Yellow', '黄色'), red: tr('Red', '红色'), green: tr('Green', '绿色'), blue: tr('Blue', '蓝色'), purple: tr('Purple', '紫色'), pink: tr('Pink', '粉色'), orange: tr('Orange', '橙色'), gray: tr('Gray', '灰色') })[ink]

/** 页面右侧的标注工具与颜色。批注框打开时，改的是正在写的这一条。 */
export function Tools() {
  const { tool, ink } = useApp(
    useShallow((s) => ({ tool: s.draft?.kind === 'text' ? s.draft.pen : s.draft ? 'area' : s.tool, ink: s.draft?.ink ?? s.settings?.ink ?? 'yellow' }))
  )
  const all = commands()
  return (
    // 焦点留在批注框
    <div className="tools glass" onMouseDown={(e) => e.preventDefault()}>
      <div role="radiogroup" aria-label={tr('Tool', '工具')}>
        {(['select', ...PENS, 'area'] as Tool[]).map((t) => (
          <button key={t} role="radio" aria-checked={t === tool} aria-label={all[t].label} title={all[t].label} onClick={() => setTool(t)}>
            <Icon name={ICON[t]} size={0.8} />
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label={tr('Color', '颜色')} className="inks">
        {INKS.map((c) => (
          <button key={c} role="radio" data-ink={c} aria-checked={c === ink} aria-label={inkName(c)} title={inkName(c)} onClick={() => setInk(c)}>
            <i />
          </button>
        ))}
      </div>
    </div>
  )
}
