import { useEffect, useState } from 'react'
import { bytes, tr } from '../../shared/i18n'
import type { Settings, Usage } from '../../shared/types'
import { attempt, set } from '../state'
import { forget } from '../translation'
import { IconButton, Row, Select, Spinner } from './controls'

const nameOf = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path

/** 版本存在哪里、各占多少，以及可以清掉的译文和编译缓存。 */
export function Storage({ settings }: { settings: Settings }) {
  const [usage, setUsage] = useState<Usage | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => attempt(window.api.getUsage()).then((u) => u && setUsage(u))
  useEffect(() => void load(), [])
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true)
    await work()
    await load()
    setBusy(false)
  }
  const move = (where: string) => void act(() => attempt(window.api.setStore(where === 'project' ? 'project' : 'choose')).then((s) => s && set({ settings: s })))
  return (
    <>
      <div className="card">
        <Row label={tr('Keep versions in', '版本存放在', '版本存放位置')}>
          {busy ? (
            <Spinner />
          ) : (
            <Select value={settings.store ? 'custom' : 'project'} onChange={(w) => w !== 'custom' && move(w)}>
              <option value="project">{tr('Each project’s .galley', '各项目的 .galley', '各專案的 .galley')}</option>
              {settings.store && <option value="custom">{nameOf(settings.store)}</option>}
              <option value="choose">{tr('Another folder…', '其他文件夹…', '其他檔案夾…')}</option>
            </Select>
          )}
        </Row>
      </div>
      {!!usage?.projects.length && (
        <div className="card" role="group" aria-label={tr('Projects', '项目', '專案')}>
          {usage.projects.map((p) => (
            <Row key={p.root} label={nameOf(p.root)} title={p.dir}>
              <span className="value">{bytes(p.size)}</span>
              <IconButton icon="folder" label={tr('Show in Finder', '在访达中显示', '在 Finder 中顯示')} size={0.8} onClick={() => void attempt(window.api.showFile(p.dir))} />
            </Row>
          ))}
        </div>
      )}
      {usage && (
        <div className="card">
          {usage.translations > 0 && (
            <Row label={tr('Translations', '译文', '譯文')}>
              <span className="value">{bytes(usage.translations)}</span>
              <button className="pill" disabled={busy} onClick={() => void act(() => attempt(window.api.clearTranslations()).then(forget))}>{tr('Clear', '清除', '清除')}</button>
            </Row>
          )}
          <Row label={tr('Build cache', '编译缓存', '編譯快取')}>
            <span className="value">{bytes(usage.cache)}</span>
            <button className="pill" disabled={busy || !usage.cache} onClick={() => void act(() => attempt(window.api.clearCache()))}>{tr('Clear', '清除', '清除')}</button>
          </Row>
        </div>
      )}
    </>
  )
}
