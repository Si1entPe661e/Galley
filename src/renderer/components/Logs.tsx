import { useEffect, useState } from 'react'
import { bytes, tr } from '../../shared/i18n'
import type { LogArea, LogEntry } from '../../shared/types'
import { leaving } from '../motion'
import { attempt } from '../state'
import { Row, Segmented } from './controls'

const took = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)

/** 最近的输入输出，点开看内容。 */
export function Logs() {
  const [list, setList] = useState<LogEntry[]>([])
  const [size, setSize] = useState(0)
  const [area, setArea] = useState<LogArea | 'all' | 'bad'>('all')
  const [open, setOpen] = useState<string | null>(null)
  const load = async () => {
    setList(await window.api.readLogs().catch(() => []))
    setSize((await window.api.getUsage().catch(() => null))?.logs ?? 0)
  }
  useEffect(() => {
    void load()
    const timer = setInterval(() => void window.api.readLogs().then(setList, () => {}), 2000)
    return () => clearInterval(timer)
  }, [])
  const rows = list.filter((e) => area === 'all' || (area === 'bad' ? e.error : e.area === area))
  const seen = new Map<string, number>()
  return (
    <>
      <div className="card">
        <Row label={tr('Size', '大小', '大小')}>
          <span className="value">{bytes(size)}</span>
          <button className="pill" onClick={() => void attempt(window.api.showLogs())}>{tr('Show in Finder', '在访达中显示', '在 Finder 中顯示')}</button>
          <button className="pill" onClick={() => void attempt(window.api.clearLogs()).then(load)}>{tr('Clear', '清除', '清除')}</button>
        </Row>
      </div>
      <Segmented
        label={tr('Show', '显示', '顯示')}
        value={area}
        options={[
          { value: 'all', label: tr('All', '全部', '全部') },
          { value: 'codex', label: 'Codex' },
          { value: 'tex', label: 'TeX' },
          { value: 'app', label: 'Galley' },
          { value: 'bad', label: tr('Errors', '错误', '錯誤') }
        ]}
        onChange={setArea}
      />
      <ul className="card log">
        {rows.map((e) => {
          // 同一毫秒里同名的几条，再按次序区分
          const name = `${e.at} ${e.what}`
          const n = (seen.get(name) ?? 0) + 1
          seen.set(name, n)
          const key = `${name} ${n}`
          return (
            <li key={key} className={e.error ? 'bad' : ''}>
              <button aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                <time title={e.at}>{e.at.slice(11, 19)}</time>
                <span className="what">{e.what}{e.error && ` · ${e.error}`}</span>
                <span className="ms">{e.ms !== undefined && took(e.ms)}</span>
              </button>
              {open === key && <pre ref={leaving} className="unroll">{[e.error, e.data].filter(Boolean).join('\n\n') || '—'}</pre>}
            </li>
          )
        })}
      </ul>
    </>
  )
}
