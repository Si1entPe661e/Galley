import { useState } from 'react'
import { tr } from '../../shared/i18n'
import type { Removal } from '../../shared/types'
import { Icon } from '../icon'
import { removeProject, set } from '../state'
import { Sheet } from './Sheet'

const nameOf = (path: string) => path.split('/').at(-1)!

/** 删除项目前问一声。项目只移出列表；勾上时，它的版本和批注也移到废纸篓。 */
export function Remove({ root, store }: Removal) {
  const [edits, setEdits] = useState(false)
  const [busy, setBusy] = useState(false)
  const name = nameOf(root)
  const remove = async () => {
    setBusy(true)
    await removeProject(root, edits)
    setBusy(false)
  }
  return (
    <Sheet title={tr(`Delete “${name}” from the list?`, `从列表中删除“${name}”？`, `從列表中刪除「${name}」？`)} className="erasing">
      {store && (
        <div className="card">
          <button className="field" role="checkbox" aria-checked={edits} title={store} disabled={busy} onClick={() => setEdits(!edits)}>
            <i className="tick"><Icon name="checkmark" size={0.6} /></i>
            <span>{tr('Also delete versions and comments', '同时删除版本和批注', '同時刪除版本和註解')}</span>
            <span className="value">{nameOf(store)}</span>
          </button>
        </div>
      )}
      <div className="actions">
        <button className="pill" onClick={() => set({ sheet: null })}>{tr('Cancel', '取消', '取消')}</button>
        <button className={`primary ${edits ? 'harsh' : ''}`} disabled={busy} onClick={() => void remove()}>{tr('Delete', '删除', '刪除')}</button>
      </div>
    </Sheet>
  )
}
