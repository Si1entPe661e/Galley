import { type ReactNode, useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { type Language, tr } from '../../shared/i18n'
import { PALETTES, PAPERS, paletteOf, paperOf } from '../../shared/palettes'
import type { CodexState, Doc, Engine, Settings as Prefs, Update } from '../../shared/types'
import { Icon, type SymbolName } from '../icon'
import { type SettingsPage, attempt, set, useApp } from '../state'
import { Deleted } from './Deleted'
import { Logs } from './Logs'
import { Sheet } from './Sheet'
import { Storage } from './Storage'
import { Row, Segmented, Select, Spinner } from './controls'

const EFFORT: Record<string, [string, string]> = {
  none: ['None', '无'], minimal: ['Minimal', '最低'], low: ['Low', '低'], medium: ['Medium', '中'], high: ['High', '高'], xhigh: ['Extra high', '很高'], max: ['Max', '最高'], ultra: ['Ultra', '超高'], persistent: ['Persistent', '持续']
}

const save = (patch: Partial<Prefs>) => void attempt(window.api.setSettings(patch)).then((s) => s && set({ settings: s }))

export function Settings() {
  const { codex, settings, doc, update, page } = useApp(useShallow((s) => ({ codex: s.codex, settings: s.settings, doc: s.saved, update: s.update, page: s.page })))
  const [mains, setMains] = useState<string[]>([])
  useEffect(() => {
    setMains([])
    if (doc) void attempt(window.api.listTex(doc.id)).then((l) => l && setMains(l))
  }, [doc?.id])
  if (!settings || !codex) return null
  const pages: [SettingsPage, SymbolName, string, ReactNode][] = [
    ['general', 'gearshape', tr('General', '通用'), <General settings={settings} update={update} />],
    ['appearance', 'paintpalette', tr('Appearance', '外观'), <Appearance settings={settings} />],
    ['codex', 'terminal', 'Codex', <Account settings={settings} codex={codex} />],
    ...(doc && mains.length ? [['paper', 'doc.text', tr('Paper', '论文'), <Paper doc={doc} mains={mains} />] as [SettingsPage, SymbolName, string, ReactNode]] : []),
    ['deleted', 'trash', tr('Recently Deleted', '最近删除'), <Deleted doc={doc} />],
    ['storage', 'internaldrive', tr('Storage', '存储'), <Storage settings={settings} />],
    ['logs', 'list.bullet.rectangle', tr('Logs', '日志'), <Logs />]
  ]
  const now = pages.find(([id]) => id === page) ?? pages[0]
  return (
    <Sheet title={tr('Settings', '设置')} className="settings">
      <div className="panes-of">
        <div role="tablist" aria-orientation="vertical" aria-label={tr('Settings', '设置')}>
          {pages.map(([id, icon, name]) => (
            <button key={id} role="tab" aria-selected={id === now[0]} onClick={() => set({ page: id })}>
              <span className="slot"><Icon name={icon} size={0.84} /></span>
              {name}
            </button>
          ))}
        </div>
        <div role="tabpanel" aria-label={now[2]} className={now[0]} key={now[0]}>{now[3]}</div>
      </div>
    </Sheet>
  )
}

function General({ settings, update }: { settings: Prefs; update: Update | null }) {
  return (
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
  )
}

function Appearance({ settings }: { settings: Prefs }) {
  const now = paletteOf(settings.palette)
  const paper = paperOf(settings.paper)
  return (
    <>
      <Segmented
        label={tr('Appearance', '外观')}
        value={settings.theme ?? 'auto'}
        options={[
          { value: 'auto', label: tr('Auto', '自动') },
          { value: 'light', label: tr('Light', '浅色') },
          { value: 'dark', label: tr('Dark', '深色') }
        ]}
        onChange={(t) => save({ theme: t === 'auto' ? undefined : t })}
      />
      <h3 id="themes">{tr('Theme', '主题')}</h3>
      <div className="palettes themes" role="radiogroup" aria-labelledby="themes">
        {PALETTES.map((p) => {
          const c = (k: 'bg' | 'panel' | 'text' | 'blue' | 'green' | 'orange' | 'red') => `light-dark(${p.light[k]}, ${p.dark[k]})`
          return (
            <button key={p.id} role="radio" aria-checked={p === now} onClick={() => save({ palette: p === PALETTES[0] ? undefined : p.id })}>
              <span className="sample" style={{ background: c('bg') }}>
                <span style={{ background: c('panel') }}>
                  {[80, 55, 70].map((w) => <i key={w} style={{ width: `${w}%`, background: c('text'), opacity: 0.45 }} />)}
                </span>
                <span>
                  <i style={{ width: '85%', background: c('text') }} />
                  <i style={{ width: '60%', background: c('blue') }} />
                  <span className="dots">{(['blue', 'green', 'orange', 'red'] as const).map((k) => <i key={k} style={{ background: c(k) }} />)}</span>
                </span>
              </span>
              {p.name}
            </button>
          )
        })}
      </div>
      <h3 id="papers">{tr('PDF Pages', 'PDF 页面')}</h3>
      <div className="palettes papers" role="radiogroup" aria-labelledby="papers">
        {[undefined, ...PAPERS].map((p) => (
          <button key={p?.id ?? ''} role="radio" aria-checked={p === paper} onClick={() => save({ paper: p?.id })}>
            <span className="sample" style={{ color: `light-dark(#000, ${p?.ink ?? now.dark.ink ?? '#d7d7d7'})`, background: `light-dark(${p?.light ?? '#fff'}, ${p?.dark ?? now.dark.paper ?? '#262626'})` }}>
              {[60, 100, 100, 75].map((w, i) => <i key={i} style={{ width: `${w}%` }} />)}
            </span>
            {p?.name() ?? tr('Default', '默认')}
          </button>
        ))}
      </div>
    </>
  )
}

function Account({ settings, codex }: { settings: Prefs; codex: CodexState }) {
  const [prompt, setPrompt] = useState(settings.prompt ?? '')
  const model = codex.models.find((m) => (settings.model ? m.id === settings.model : m.isDefault))
  const signedIn = codex.status === 'ready'
  return (
    <>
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
    </>
  )
}

function Paper({ doc, mains }: { doc: Doc; mains: string[] }) {
  return (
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
  )
}

const PLAN: Record<string, string> = {
  free: 'Free', go: 'Go', plus: 'Plus', pro: 'Pro', prolite: 'Pro Lite', promax: 'Pro Max', team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu', apiKey: 'API'
}

const span = (m: number | null) => (!m ? tr('Usage', '额度') : m >= 1440 ? tr(`${Math.round(m / 1440)}-day limit`, `${Math.round(m / 1440)} 天额度`) : tr(`${Math.round(m / 60)}-hour limit`, `${Math.round(m / 60)} 小时额度`))
