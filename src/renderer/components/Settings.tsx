import { type ReactNode, useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { type Language, tr } from '../../shared/i18n'
import type { Engine, Settings as Prefs } from '../../shared/types'
import { Icon } from '../icon'
import { attempt, set, useApp } from '../state'
import { IconButton, Spinner } from './controls'

const EFFORT: Record<string, [string, string]> = {
  none: ['None', '无'], minimal: ['Minimal', '最低'], low: ['Low', '低'], medium: ['Medium', '中'], high: ['High', '高'], xhigh: ['Extra high', '很高'], max: ['Max', '最高'], ultra: ['Ultra', '超高'], persistent: ['Persistent', '持续']
}

export function Settings() {
  const { codex, settings, doc, update } = useApp(useShallow((s) => ({ codex: s.codex, settings: s.settings, doc: s.doc, update: s.update })))
  const [mains, setMains] = useState<string[]>([])
  const [prompt, setPrompt] = useState(settings?.prompt ?? '')
  useEffect(() => {
    if (doc) void attempt(window.api.listTex(doc.id)).then((l) => l && setMains(l))
  }, [doc?.id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.isComposing && set({ sheet: false })
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  if (!settings || !codex) return null
  const save = (patch: Partial<Prefs>) => void attempt(window.api.setSettings(patch)).then((s) => s && set({ settings: s }))
  const model = codex.models.find((m) => (settings.model ? m.id === settings.model : m.isDefault))
  const signedIn = codex.status === 'ready'
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && set({ sheet: false })}>
      <section className="sheet glass" role="dialog" aria-label={tr('Settings', '设置')}>
        <header>
          <h2>{tr('Settings', '设置')}</h2>
          <IconButton icon="xmark" label={tr('Close', '关闭')} size={0.72} onClick={() => set({ sheet: false })} />
        </header>
        <div className="card">
          <Row label={codex.email ?? 'Codex'}>
            {codex.status === 'starting' ? (
              <Spinner />
            ) : codex.signingIn ? (
              <button className="pill" onClick={() => void attempt(window.api.cancelSignIn())}>{tr('Cancel', '取消')}</button>
            ) : signedIn ? (
              <button className="pill" onClick={() => void attempt(window.api.signOut())}>{tr('Sign Out', '退出登录')}</button>
            ) : codex.status === 'missing' ? (
              <span className="value">{tr('Not installed', '未安装')}</span>
            ) : (
              <button className="pill tinted" onClick={() => void attempt(window.api.signIn())}>{tr('Sign In', '登录')}</button>
            )}
          </Row>
          {signedIn && codex.plan && <Row label={tr('Plan', '订阅')}><span className="value">{PLAN[codex.plan] ?? codex.plan}</span></Row>}
          {signedIn &&
            codex.usage.map((u, i) => (
              <Row key={i} label={span(u.minutes)}>
                <span className="meter"><i style={{ width: `${100 - u.percent}%` }} className={u.percent > 85 ? 'low' : ''} /></span>
                <span className="value fixed">{100 - Math.round(u.percent)}%</span>
              </Row>
            ))}
        </div>
        {signedIn && codex.models.length > 0 && (
          <div className="card">
            <Row label={tr('Model', '模型')}>
              <Select value={settings.model ?? ''} onChange={(m) => save({ model: m || null })}>
                <option value="">{tr('Default', '默认')}</option>
                {codex.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Row>
            {!!model?.efforts.length && (
              <Row label={tr('Reasoning', '推理')}>
                <Select value={model.efforts.includes(settings.effort) ? settings.effort : model.defaultEffort} onChange={(effort) => save({ effort })}>
                  {model.efforts.map((e) => <option key={e} value={e}>{EFFORT[e] ? tr(...EFFORT[e]) : e}</option>)}
                </Select>
              </Row>
            )}
          </div>
        )}
        <label className="card prompt">
          <span>{tr('Galley prompt', 'Galley 提示词')}</span>
          <textarea
            value={prompt}
            spellCheck={false}
            onChange={(e) => {
              setPrompt(e.target.value)
              save({ prompt: e.target.value })
            }}
          />
        </label>
        {doc && mains.length > 0 && (
          <div className="card">
            <Row label={tr('Main file', '主文件')}>
              <Select value={doc.main ?? ''} onChange={(m) => m && void attempt(window.api.setMain(doc.id, m))}>
                {!doc.main && <option value="">{tr('None', '无')}</option>}
                {mains.map((m) => <option key={m}>{m}</option>)}
              </Select>
            </Row>
            <Row label={tr('Engine', '引擎')}>
              <Select value={doc.engine} onChange={(e) => void attempt(window.api.setEngine(doc.id, e as Engine))}>
                <option value="pdflatex">pdfLaTeX</option>
                <option value="xelatex">XeLaTeX</option>
                <option value="lualatex">LuaLaTeX</option>
              </Select>
            </Row>
          </div>
        )}
        <div className="card">
          <Row label={tr('Language', '语言')}>
            <Select value={settings.language ?? 'en'} onChange={(l) => save({ language: l as Language })}>
              <option value="en">English</option>
              <option value="zh">中文</option>
            </Select>
          </Row>
          {update && (
            <Row label={`Galley ${update.current}`}>
              {update.status === 'ready' || update.status === 'manual' ? (
                <button className="pill tinted" onClick={() => void attempt(window.api.installUpdate())}>{tr('Update to', '更新到')} {update.version}</button>
              ) : update.status === 'checking' ? (
                <Spinner />
              ) : update.status === 'downloading' ? (
                <>
                  <span className="meter"><i style={{ width: `${update.percent ?? 100}%` }} /></span>
                  <span className="value fixed">{update.percent ?? 100}%</span>
                </>
              ) : (
                <>
                  {update.status !== 'idle' && <span className="value">{update.status === 'latest' ? tr('Up to date', '已是最新') : update.error}</span>}
                  <button className="pill" onClick={() => void attempt(window.api.checkUpdate())}>{tr('Check for Updates', '检查更新')}</button>
                </>
              )}
            </Row>
          )}
        </div>
      </section>
    </div>
  )
}

const PLAN: Record<string, string> = {
  free: 'Free', go: 'Go', plus: 'Plus', pro: 'Pro', prolite: 'Pro Lite', promax: 'Pro Max', team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu', apiKey: 'API'
}

const span = (m: number | null) => (!m ? tr('Usage', '额度') : m >= 1440 ? tr(`${Math.round(m / 1440)}-day limit`, `${Math.round(m / 1440)} 天额度`) : tr(`${Math.round(m / 60)}-hour limit`, `${Math.round(m / 60)} 小时额度`))

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="field">
    <span>{label}</span>
    <div>{children}</div>
  </div>
)

const Select = (p: { value: string; onChange: (v: string) => void; children: ReactNode }) => (
  <label className="select">
    <select value={p.value} onChange={(e) => p.onChange(e.target.value)}>{p.children}</select>
    <Icon name="chevron.up.chevron.down" size={0.58} />
  </label>
)
