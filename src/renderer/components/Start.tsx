import { type ReactNode, useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { LANGUAGES, type Language, NATIVES, tr } from '../../shared/i18n'
import type { CodexState, Settings, Setup } from '../../shared/types'
import { Icon } from '../icon'
import { still } from '../motion'
import { attempt, save, set, startTour, useApp, useFolder } from '../state'
import { Row, Select, Spinner, TextField } from './controls'

const CODEX = 'https://developers.openai.com/codex/cli'
const MACTEX = 'https://www.tug.org/mactex/'

/** 检查 TeX 和文件夹；去装好再回到窗口时重新检查。 */
function useSetup(): Setup | null {
  const [setup, setSetup] = useState<Setup | null>(null)
  useEffect(() => {
    let live = true
    const check = () => void window.api.checkSetup().then((s) => live && setSetup(s)).catch(() => {})
    check()
    addEventListener('focus', check)
    return () => {
      live = false
      removeEventListener('focus', check)
    }
  }, [])
  return setup
}

const Get = ({ href, children }: { href: string; children: ReactNode }) => (
  <button className="pill main" title={href} onClick={() => void attempt(window.api.openLink(href))}>{children}</button>
)

/** 接上 Codex 还差哪一步；都好了显示 children。 */
export function Connect({ codex, children }: { codex: CodexState; children?: ReactNode }) {
  const lost = codex.status === 'missing' || codex.status === 'error'
  useEffect(() => {
    if (!lost) return
    const again = () => void window.api.checkSetup().catch(() => {})
    addEventListener('focus', again)
    return () => removeEventListener('focus', again)
  }, [lost])
  if (codex.status === 'starting') return <Spinner />
  if (codex.signingIn) return <button className="pill" onClick={() => void attempt(window.api.cancelSignIn())}>{tr('Cancel', '取消', '取消')}</button>
  if (codex.status === 'ready') return children
  if (codex.status === 'missing')
    return (
      <>
        <span className="value">{tr('Not installed', '未安装', '未安裝')}</span>
        <Get href={CODEX}>{tr('Get Codex', '获取 Codex', '取得 Codex')}</Get>
      </>
    )
  if (codex.status === 'error')
    return (
      <>
        <span className="value" title={codex.error}>{codex.error}</span>
        <button className="pill" onClick={() => void attempt(window.api.checkSetup())}>{tr('Try Again', '重试', '重試')}</button>
      </>
    )
  return <button className="pill main" onClick={() => void attempt(window.api.signIn())}>{tr('Sign In', '登录', '登入')}</button>
}

export const Languages = ({ settings }: { settings: Settings }) => (
  <Select label={tr('Language', '语言', '語言')} value={settings.language ?? 'en'} onChange={(l) => void save({ language: l as Language })}>
    {Object.entries(LANGUAGES).map(([l, name]) => <option key={l} value={l}>{name}</option>)}
  </Select>
)

/** 母语：论文是别的语言写的，就译成它。 */
export const Native = ({ settings }: { settings: Settings }) => (
  <Row label={tr('Native language', '母语', '母語')}>
    <Select label={tr('Native language', '母语', '母語')} value={settings.native ?? ''} onChange={(l) => void save({ native: l || undefined, targets: undefined })}>
      <option value="">{tr('Not set', '未设置', '未設定')}</option>
      {Object.entries(NATIVES).map(([l, [name]]) => <option key={l} value={l} lang={l}>{name}</option>)}
    </Select>
  </Row>
)

/** 用户名，记在标注和修改里。 */
export const Name = ({ settings }: { settings: Settings }) => {
  const label = tr('Name', '用户名', '使用者名稱')
  return (
    <Row label={label}>
      <TextField label={label} value={settings.name ?? ''} onChange={(name) => void save({ name })} />
    </Row>
  )
}

const Good = ({ children }: { children: ReactNode }) => (
  <span className="good">
    {children}
    <Icon name="checkmark" size={0.72} />
  </span>
)

const Checks = () => {
  const { codex, settings } = useApp(useShallow((s) => ({ codex: s.codex, settings: s.settings })))
  const setup = useSetup()
  const { tex, folder } = setup ?? {}
  if (!settings || !codex) return null
  return (
    <div className="card">
      <Row label={tr('Language', '语言', '語言')}><Languages settings={settings} /></Row>
      <Native settings={settings} />
      <Name settings={settings} />
      <Row label="Codex">
        <Connect codex={codex}><Good>{tr('Signed in', '已登录', '已登入')}</Good></Connect>
      </Row>
      <Row label="LaTeX">
        {!tex ? (
          <Spinner />
        ) : tex.missing.length ? (
          <>
            <span className="value">{tex.name ? tr(`No ${tex.missing.join(', ')}`, `缺少 ${tex.missing.join('、')}`, `缺少 ${tex.missing.join('、')}`) : tr('Not installed', '未安装', '未安裝')}</span>
            <Get href={MACTEX}>{tr('Get MacTeX', '获取 MacTeX', '取得 MacTeX')}</Get>
          </>
        ) : (
          <Good>{tex.name ?? tr('Installed', '已安装', '已安裝')}</Good>
        )}
      </Row>
      {folder && (
        <Row label={folder.name}>
          {folder.access === 'write' ? (
            <Good>{tr('Can edit', '可读写', '可讀寫')}</Good>
          ) : folder.access === 'read' ? (
            <span className="value">{tr('Read only', '只读', '唯讀')}</span>
          ) : (
            <>
              <span className="value">{tr('No access', '没有权限', '沒有權限')}</span>
              <button className="pill main" onClick={() => void attempt(window.api.openPrivacy())}>{tr('System Settings', '系统设置', '系統設定')}</button>
            </>
          )}
        </Row>
      )}
    </div>
  )
}

/** 标出一处、写一句、改好的四种样子：改语法、几种写法里挑一种、框住表格、看译文。 */
const ACTS = [
  () => (
    <>
      <i style={{ width: '92%' }} />
      <p>
        <mark>This paper <span className="from">look</span><span className="to">looks</span> at housing prices.</mark>
      </p>
      <i style={{ width: '97%' }} />
      <i style={{ width: '64%' }} />
      <span className="say">{tr('Fix the grammar', '改语法', '改文法')}</span>
    </>
  ),
  () => (
    <>
      <p><mark>A lot of people have been studying this.</mark></p>
      <div className="picks">
        {['Many have studied this.', 'This is well studied.', 'Much is known about this.'].map((t) => <span key={t}>{t}<b><Icon name="checkmark" size={0.5} /></b></span>)}
      </div>
      <span className="say">{tr('Shorter', '短一点', '短一點')}<Icon name="dice" size={0.72} />3</span>
    </>
  ),
  () => (
    <>
      <table>
        <tbody>
          <tr><th /><th>(1)</th><th>(2)</th></tr>
          <tr><td>Exposed × Post</td>{['−0.042', '−0.040'].map((n) => <td key={n}>{n}<sup>***</sup></td>)}</tr>
          <tr><td>Controls</td><td>No</td><td>Yes</td></tr>
        </tbody>
      </table>
      <span className="box" />
      <span className="say">{tr('Add significance stars', '加上显著性星号', '加上顯著性星號')}</span>
    </>
  ),
  () => (
    <>
      <p>This paper looks at housing prices.</p>
      <p className="told">{tr('Este artículo estudia los precios de la vivienda.', '本文研究住房价格。', '本文研究住宅價格。')}</p>
      <i style={{ width: '97%' }} />
      <i style={{ width: '64%' }} />
      <span className="say"><Icon name="translate" size={0.8} /></span>
    </>
  )
]

/** 四幕轮流演两轮，停在第一幕改好的样子。 */
const Demo = () => {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (still() || n === ACTS.length * 2) return
    const next = setTimeout(() => setN(n + 1), 5600)
    return () => clearTimeout(next)
  }, [n])
  const at = n % ACTS.length
  return <div className="demo" aria-hidden><div key={n} className={`act act-${at + 1}`}>{ACTS[at]()}</div></div>
}

/** 第一次打开时看到的，也在帮助菜单里。 */
export function Start() {
  const archived = useApp((s) => !s.folder && !!s.settings?.archived?.length)
  const open = async () => {
    const folder = await attempt(window.api.openFolderDialog())
    if (!folder) return
    set({ sheet: null })
    await useFolder(Promise.resolve(folder))
  }
  return (
    <div className="start">
      <Demo />
      <h1>{tr('Mark up the PDF. Codex fixes the TeX.', '在 PDF 上批注，Codex 改 TeX', '在 PDF 上加註解，Codex 改 TeX')}</h1>
      <Checks />
      <div className="actions">
        <button className="primary large" onClick={() => void startTour()}>{tr('Try the Sample Paper', '用示例论文试试', '用範例論文試試看')}</button>
        <button className="pill" onClick={() => void open()}>{tr('Open Folder', '打开文件夹', '打開檔案夾')}</button>
        {archived && <button className="pill" aria-haspopup="menu" onClick={() => void useFolder(window.api.archivedMenu())}>{tr('Archived', '已归档', '已封存')}</button>}
      </div>
    </div>
  )
}
