import { type ReactNode, useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { tr } from '../../shared/i18n'
import { translatorOf } from '../../shared/models'
import { PALETTES, PAPERS, paletteOf, paperOf } from '../../shared/palettes'
import type { CodexState, Doc, Engine, Settings as Prefs, Update } from '../../shared/types'
import { Icon, type SymbolName } from '../icon'
import { type SettingsPage, attempt, save, set, useApp } from '../state'
import { Deleted } from './Deleted'
import { Logs } from './Logs'
import { Prompts } from './Prompts'
import { Sheet } from './Sheet'
import { Connect, Languages, Name, Native } from './Start'
import { Storage } from './Storage'
import { Row, Segmented, Select, Spinner, Switch } from './controls'

const EFFORT: Record<string, [en: string, cn: string, hant: string]> = {
  none: ['None', '无', '無'], minimal: ['Minimal', '最低', '最低'], low: ['Low', '低', '低'], medium: ['Medium', '中', '中'], high: ['High', '高', '高'], xhigh: ['Extra high', '很高', '很高'], max: ['Max', '最高', '最高'], ultra: ['Ultra', '超高', '超高'], persistent: ['Persistent', '持续', '持續']
}

export function Settings() {
  const { codex, settings, doc, update, page } = useApp(useShallow((s) => ({ codex: s.codex, settings: s.settings, doc: s.saved, update: s.update, page: s.page })))
  const [mains, setMains] = useState<string[]>([])
  useEffect(() => {
    setMains([])
    if (doc) void attempt(window.api.listTex(doc.id)).then((l) => l && setMains(l))
  }, [doc?.id])
  if (!settings || !codex) return null
  const pages: [SettingsPage, SymbolName, string, ReactNode][] = [
    ['general', 'gearshape', tr('General', '通用', '一般'), <General settings={settings} update={update} />],
    ['appearance', 'paintpalette', tr('Appearance', '外观', '外觀'), <Appearance settings={settings} />],
    ['codex', 'terminal', 'Codex', <Account settings={settings} codex={codex} />],
    ['prompts', 'text.bubble', tr('Prompts', '提示词', '提示詞'), <Prompts settings={settings} />],
    ...(doc && mains.length ? [['paper', 'doc.text', tr('Paper', '论文', '論文'), <Paper doc={doc} mains={mains} />] as [SettingsPage, SymbolName, string, ReactNode]] : []),
    ['deleted', 'trash', tr('Recently Deleted', '最近删除', '最近刪除'), <Deleted doc={doc} />],
    ['storage', 'internaldrive', tr('Storage', '存储', '儲存空間'), <Storage settings={settings} />],
    ['logs', 'list.bullet.rectangle', tr('Logs', '日志', '記錄'), <Logs />]
  ]
  const now = pages.find(([id]) => id === page) ?? pages[0]
  return (
    <Sheet title={tr('Settings', '设置', '設定')} heading={now[2]} className="settings">
      <div role="tablist" aria-orientation="vertical" aria-label={tr('Settings', '设置', '設定')}>
        {pages.map(([id, icon, name]) => (
          <button key={id} role="tab" aria-selected={id === now[0]} onClick={() => set({ page: id })}>
            <span className="slot"><Icon name={icon} size={0.84} /></span>
            {name}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={now[2]} className={now[0]} key={now[0]}>{now[3]}</div>
    </Sheet>
  )
}

function General({ settings, update }: { settings: Prefs; update: Update | null }) {
  return (
    <div className="card">
      <Row label={tr('Language', '语言', '語言')}>
        <Languages settings={settings} />
      </Row>
      <Native settings={settings} />
      <Name settings={settings} />
      <Row label={tr('Advance to a new version on submit', '提交时推进版本', '提交時推進版本')}>
        <Switch label={tr('Advance to a new version on submit', '提交时推进版本', '提交時推進版本')} on={!settings.stay} onChange={(on) => save({ stay: on ? undefined : true })} />
      </Row>
      {update && (
        <Row label={`Galley ${update.current}`}>
          {update.status === 'ready' || update.status === 'manual' ? (
            <button className="pill main" onClick={() => void attempt(window.api.installUpdate())}>{tr('Update to', '更新到', '更新到')} {update.version}</button>
          ) : update.status === 'checking' ? (
            <Spinner />
          ) : update.status === 'downloading' ? (
            <>
              <span className="meter"><i style={{ width: `${update.percent ?? 100}%` }} /></span>
              <span className="value fixed">{update.percent ?? 100}%</span>
            </>
          ) : (
            <>
              {update.status !== 'idle' && <span className="value">{update.status === 'latest' ? tr('Up to date', '已是最新', '已是最新版本') : update.error}</span>}
              <button className="pill" onClick={() => void attempt(window.api.checkUpdate())}>{tr('Check for Updates', '检查更新', '檢查更新')}</button>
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
        label={tr('Appearance', '外观', '外觀')}
        value={settings.theme ?? 'auto'}
        options={[
          { value: 'auto', label: tr('Auto', '自动', '自動') },
          { value: 'light', label: tr('Light', '浅色', '淺色') },
          { value: 'dark', label: tr('Dark', '深色', '深色') }
        ]}
        onChange={(t) => save({ theme: t === 'auto' ? undefined : t })}
      />
      <div className="card">
        <Row label={tr('Hide tools automatically', '自动隐藏工具', '自動隱藏工具')}>
          <Switch label={tr('Hide tools automatically', '自动隐藏工具', '自動隱藏工具')} on={!!settings.hideTools} onChange={(on) => save({ hideTools: on || undefined })} />
        </Row>
        <Row label={tr('Show colors only when needed', '颜色用到时才显示', '顏色用到時才顯示')}>
          <Switch label={tr('Show colors only when needed', '颜色用到时才显示', '顏色用到時才顯示')} on={!!settings.inksAside} onChange={(on) => save({ inksAside: on || undefined })} />
        </Row>
      </div>
      <h3 id="themes">{tr('Theme', '主题', '主題')}</h3>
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
      <h3 id="papers">{tr('PDF Pages', 'PDF 页面', 'PDF 頁面')}</h3>
      <div className="palettes papers" role="radiogroup" aria-labelledby="papers">
        {[undefined, ...PAPERS].map((p) => (
          <button key={p?.id ?? ''} role="radio" aria-checked={p === paper} onClick={() => save({ paper: p?.id })}>
            <span className="sample" style={{ color: `light-dark(#000, ${p?.ink ?? now.dark.ink ?? '#d7d7d7'})`, background: `light-dark(${p?.light ?? '#fff'}, ${p?.dark ?? now.dark.paper ?? '#262626'})` }}>
              {[60, 100, 100, 75].map((w, i) => <i key={i} style={{ width: `${w}%` }} />)}
            </span>
            {p?.name() ?? tr('Default', '默认', '預設')}
          </button>
        ))}
      </div>
    </>
  )
}

function Account({ settings, codex }: { settings: Prefs; codex: CodexState }) {
  const model = codex.models.find((m) => (settings.model ? m.id === settings.model : m.isDefault))
  const translator = translatorOf(codex.models, settings)
  const signedIn = codex.status === 'ready'
  return (
    <>
      <div className="card">
        <Row label={codex.email ?? 'Codex'}>
          <Connect codex={codex}>
            <button className="pill" onClick={() => void attempt(window.api.signOut())}>{tr('Sign Out', '退出登录', '登出')}</button>
          </Connect>
        </Row>
        {signedIn && codex.plan && <Row label={tr('Plan', '订阅', '訂閱')}><span className="value">{PLAN[codex.plan] ?? codex.plan}</span></Row>}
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
          <Row label={tr('Model', '模型', '模型')}>
            <Select value={settings.model ?? ''} onChange={(m) => save({ model: m || null })}>
              <option value="">{tr('Default', '默认', '預設')}</option>
              {codex.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Row>
          {!!model?.efforts.length && (
            <Row label={tr('Reasoning', '推理', '推理')}>
              <Select value={model.efforts.includes(settings.effort) ? settings.effort : model.defaultEffort} onChange={(effort) => save({ effort })}>
                {model.efforts.map((e) => <option key={e} value={e}>{EFFORT[e] ? tr(...EFFORT[e]) : e}</option>)}
              </Select>
            </Row>
          )}
          <Row label={tr('Translation model', '翻译模型', '翻譯模型')}>
            <Select label={tr('Translation model', '翻译模型', '翻譯模型')} value={translator ?? ''} onChange={(m) => save({ translator: m === translatorOf(codex.models, { model: settings.model }) ? undefined : m })}>
              {!translator && <option value="">{tr('Default', '默认', '預設')}</option>}
              {codex.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Row>
        </div>
      )}
    </>
  )
}

function Paper({ doc, mains }: { doc: Doc; mains: string[] }) {
  return (
    <div className="card">
      <Row label={tr('Main file', '主文件', '主檔案')}>
        <Select value={doc.main ?? ''} onChange={(m) => m && void attempt(window.api.setMain(doc.id, m))}>
          {!doc.main && <option value="">{tr('None', '无', '無')}</option>}
          {mains.map((m) => <option key={m}>{m}</option>)}
        </Select>
      </Row>
      <Row label={tr('Engine', '引擎', '引擎')}>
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

const span = (m: number | null) => (!m ? tr('Usage', '额度', '額度') : m >= 1440 ? tr(`${Math.round(m / 1440)}-day limit`, `${Math.round(m / 1440)} 天额度`, `${Math.round(m / 1440)} 天額度`) : tr(`${Math.round(m / 60)}-hour limit`, `${Math.round(m / 60)} 小时额度`, `${Math.round(m / 60)} 小時額度`))
