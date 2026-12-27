import { many, shown, tr } from '../../shared/i18n'
import { entire } from '../../shared/steps'
import { type Doc, KEPT_DAYS } from '../../shared/types'
import { attempt, set } from '../state'
import { whole } from './controls'

/** 还有几天移到废纸篓。 */
const left = (at: number) => Math.max(1, Math.ceil(KEPT_DAYS - (Date.now() - at) / 86400000))

/** 当前论文删掉的版本，可以放回去。 */
export function Deleted({ doc }: { doc: Doc | null }) {
  if (!doc?.trash?.length) return <div className="card nothing">{tr('No deleted versions', '没有删除的版本', '沒有刪除的版本')}</div>
  const restore = async (id: string) => {
    await attempt(window.api.restoreVersion(doc.id, id))
    set({ sheet: null })
  }
  return (
    <>
      <div className="card">
        {doc.trash.map(({ versions, at }) => {
          const [v, ...rest] = entire(versions)
          return (
          <div key={v.id} className="field">
            <span {...whole(shown(v.name))}>{shown(v.name)}{rest.length > 0 && <span className="value"> +{rest.length}</span>}</span>
            <div>
              <span className="value">{tr(`${many(left(at), 'day')} left`, `剩 ${left(at)} 天`, `剩 ${left(at)} 天`)}</span>
              <button className="pill" onClick={() => void restore(v.id)}>{tr('Restore', '恢复', '復原')}</button>
            </div>
          </div>
          )
        })}
      </div>
      <button className="pill all" onClick={() => void attempt(window.api.emptyTrash(doc.id))}>{tr('Move All to Trash', '全部移到废纸篓', '全部丟到垃圾桶')}</button>
    </>
  )
}
