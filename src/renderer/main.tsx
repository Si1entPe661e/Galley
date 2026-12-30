import 'katex/dist/katex.min.css'
import './styles.css'
import { Component, type ReactNode, useEffect, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { useShallow } from 'zustand/react/shallow'
import { locale, setLanguage, tr } from '../shared/i18n'
import { variablesOf } from '../shared/palettes'
import type { CommandName } from '../shared/shortcuts'
import { ChatWindow } from './components/Chat'
import { Hints } from './components/Hints'
import { HistoryWindow } from './components/History'
import { stepNotes } from './components/Composer'
import { Inspector } from './components/Inspector'
import { Menus, listenMenu } from './components/Menu'
import { Pane } from './components/Pane'
import { Remove } from './components/Remove'
import { Settings } from './components/Settings'
import { Shortcuts } from './components/Shortcuts'
import { Skills } from './components/Skills'
import { Sheet } from './components/Sheet'
import { Sidebar } from './components/Sidebar'
import { Stage } from './components/Stage'
import { Start } from './components/Start'
import { Tabs } from './components/Tabs'
import { Tools } from './components/Tools'
import { Tour } from './components/Tour'
import { Toolbar, switchReading, zoomBy } from './components/Toolbar'
import { IconButton, Segmented } from './components/controls'
import { VersionName } from './components/LineKey'
import { drive, leave, link, panes, zoomTo } from './components/panes'
import { leaving } from './motion'
import { openPdf } from './pdf'
import { identify, listen, pdfOf, retry } from './translation'
import { Selected } from './components/Selected'
import { LAYOUT, attempt, basis, closeChat, closeTab, comparable, comparisonOf, cycleTheme, deleted, drafting, field, get, intoOf, look, modeOf, nameOf, newChat, openChat, openPdfs, readingOf, receiveChat, receiveDoc, receiveProgress, refresh, removeNote, renameNow, saveGroups, saveWords, set, setTool, settled, show, showCompare, stepChange, stepTab, stepVersion, submit, tabNow, tabbed, toast, togglePreview, tourStep, useApp, useFolder, versionOf, view, viewable } from './state'

/** 在打字时撤销的是文字；批注框刚打开、还没动过字时，撤销的是批注。 */
function step(name: 'undo' | 'redo') {
  if (field() && !field()!.closest('.composer.whole')) document.execCommand(name)
  else if (!get().sheet) void stepNotes(name === 'undo')
}

/** 选中了批注：删除键删掉它，Esc 取消选中。 */
function onKey(e: KeyboardEvent) {
  const { note, draft, sheet, open } = get()
  if (!note || draft || sheet || open || field() || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
  if (e.key === 'Escape') set({ note: null })
  else if (e.key === 'Backspace' || e.key === 'Delete') removeNote(note, true)
}

/** 这些命令作用在列表里高亮的那一版上。 */
const ON_VERSION: (CommandName | 'chat-open' | 'look')[] = ['source', 'sourceAs', 'export', 'reveal', 'rename', 'delete', 'old', 'new', 'split', 'preview', 'translate', 'undo', 'redo', 'submit', 'changeBack', 'changeNext', 'reroll']
const commands = (name: CommandName | 'chat-open' | 'look') => (ON_VERSION.includes(name) ? settled(() => run(name)) : run(name))

function run(name: CommandName | 'chat-open' | 'look') {
  const { doc, folder, sheet } = get()
  const whole = get().compare?.whole
  const v = versionOf(doc)
  switch (name) {
    case 'open':
      return void useFolder(window.api.openFolderDialog())
    case 'tabNew':
      return void openPdfs()
    case 'tabClose':
      return void (get().tabs.length < 2 ? window.api.closeWindow() : sheet || closeTab(tabNow(get()) ?? ''))
    case 'tabBack':
    case 'tabNext':
      return sheet ? undefined : stepTab(name === 'tabNext' ? 1 : -1)
    case 'update':
      set({ sheet: 'settings', page: 'general' })
      return void window.api.checkUpdate()
    case 'settings':
    case 'skills':
    case 'shortcuts':
    case 'start':
      return set({ sheet: sheet === name ? null : name })
    case 'source':
      return void (doc && v && attempt(window.api.writeBack(doc.id, v.id)))
    case 'sourceAs':
      return void (doc && v && attempt(window.api.saveAs(doc.id, v.id)))
    case 'export':
      return void (doc && v && attempt(window.api.exportPdf(doc.id, v.id)))
    case 'reveal':
      return void (doc && attempt(window.api.showFile(`${doc.root}/${doc.pdfPath}`)))
    case 'rename':
      return doc && v ? renameNow() : undefined
    case 'delete':
      return doc && v ? leave(() => void attempt(window.api.deleteVersion(doc.id, whole && !whole.startsWith('.') ? whole : doc.current))) : undefined
    case 'old':
    case 'new':
    case 'split':
      return leave(() => view(name))
    case 'preview':
      return leave(togglePreview)
    case 'translate':
      return void switchReading()
    case 'theme':
      return void cycleTheme()
    case 'zoomIn':
      return zoomBy(1.15)
    case 'zoomOut':
      return zoomBy(1 / 1.15)
    case 'zoomFit':
      return zoomTo('fit')
    case 'sidebar':
      return folder ? set({ sidebar: !get().sidebar }) : undefined
    case 'chat':
      return get().chatOpen ? closeChat() : void openChat()
    case 'chatNew':
      return void newChat()
    case 'chat-open':
      return void openChat()
    case 'look':
      return look()
    case 'inspector':
      return set({ inspector: !get().inspector })
    case 'select':
    case 'highlight':
    case 'underline':
    case 'strike':
    case 'area':
    case 'note':
      return setTool(name)
    case 'slide':
      return doc && v && !comparisonOf(get()) ? set({ sliding: !get().sliding }) : undefined
    case 'undo':
    case 'redo':
      return step(name)
    case 'submit':
      return void submit()
    case 'changeBack':
    case 'changeNext':
      return leave(() => stepChange(name === 'changeNext' ? 1 : -1))
    case 'reroll':
      return panes.reroll?.()
    case 'versionBack':
    case 'versionNext':
      return leave(() => stepVersion(name === 'versionNext' ? 1 : -1))
  }
}

/** 窗口要关了：正在写的都存下。 */
async function finish() {
  void window.api.finished(false)
  ;(document.activeElement as HTMLElement | null)?.blur()
  drafting.hurry()
  await Promise.allSettled([drafting.commit(), saveGroups(), saveWords()])
  await window.api.finished(true)
}

/** 对照时两侧是否一起滚动。 */
function Link() {
  const linked = useApp((s) => s.linked)
  return (
    <div ref={leaving} className="link glass" onWheel={(e) => e.ctrlKey || drive(panes.leader, e.deltaX, e.deltaY)}>
      <IconButton icon={linked ? 'lock' : 'lock.open'} label={linked ? tr('Scroll Separately', '取消同步', '取消同步') : tr('Scroll Together', '同步滚动', '同步捲動')} size={0.78} onClick={() => link(!linked)} />
    </div>
  )
}

/** 比较三个以上版本时，右侧看哪一个。 */
function Focus() {
  const { compare, doc } = useApp(useShallow((s) => ({ compare: s.compare, doc: s.doc! })))
  if (!compare || compare.ids.length < 3) return null
  return (
    <div ref={leaving} className="focus group glass">
      <Segmented
        label={tr('Right side', '右侧', '右側')}
        value={compare.focus}
        options={compare.ids.slice(1).map((id) => ({ value: id, name: nameOf(doc, id), label: <VersionName id={id} brief={compare.ids.length > 3} /> }))}
        onChange={(focus) => showCompare({ ...compare, focus })}
      />
    </div>
  )
}

/** 换上主题和纸张的颜色；默认的就是样式表里的。 */
function dress(palette?: string, paper?: string) {
  const { style } = document.documentElement
  for (const name of [...style]) if (name.startsWith('--')) style.removeProperty(name)
  for (const [name, value] of Object.entries(variablesOf(palette, paper))) style.setProperty(name, value)
}
// 设置还没读到时，先用窗口打开时带来的
const at = new URLSearchParams(location.search)
dress(at.get('palette') ?? undefined, at.get('paper') ?? undefined)

/** 论文画不出来时关掉它，边栏和菜单还在。 */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  componentDidCatch() {
    const { doc } = get()
    // 不是论文的缘故，再画也一样
    if (!doc) return
    show(null)
    toast(tr(`Couldn’t show “${doc.name}”`, `无法显示“${doc.name}”`, `無法顯示「${doc.name}」`))
    this.setState({ failed: false })
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

function App() {
  const s = useApp(
    useShallow((x) => ({ folder: x.folder, doc: x.doc, mode: x.mode, sidebar: x.sidebar, inspector: x.inspector, sheet: x.sheet, removal: x.removal, toast: x.toast, going: x.going?.kind === 'pdf' ? x.going.to : null, shown: x.shown, zoom: x.zoom, comparing: !!comparisonOf(x), tabbed: tabbed(x), step: tourStep(x), booted: x.booted, layout: x.settings?.layout, language: x.settings?.language, into: intoOf(x), reading: readingOf(x), settled: !!x.settings, palette: x.settings?.palette, paper: x.settings?.paper }))
  )
  setLanguage(s.language)
  useLayoutEffect(() => void (s.settled && dress(s.palette, s.paper)), [s.settled, s.palette, s.paper])
  useEffect(() => void (document.documentElement.lang = locale()), [s.language])
  // 窗口菜单和调度中心里显示正在看的文件
  useEffect(() => void (document.title = s.doc?.pdfPath.split('/').at(-1) ?? s.folder?.name ?? 'Galley'), [s.doc?.pdfPath, s.folder?.name])
  useEffect(() => {
    const off = [window.api.onDoc(receiveDoc), window.api.onProgress(receiveProgress), window.api.onCodex((codex) => set({ codex })), window.api.onChat(receiveChat), window.api.onCommand(commands), window.api.onUpdate((update) => set({ update })), window.api.onDeleted(deleted), window.api.onNotice((text) => toast(text)), listen(), listenMenu(), window.api.onFinish(() => void finish())]
    void (async () => {
      const [codex, settings, update, progress] = await Promise.all([window.api.getCodex(), window.api.getSettings(), window.api.getUpdate(), window.api.getProgress()])
      set({ codex, settings, update, progress, tabs: settings.tabs ?? [] })
      set({ tool: get().settings?.pen ?? 'highlight' })
      await useFolder(window.api.restore())
      set({ booted: true })
    })()
    const front = () => document.documentElement.classList.toggle('idle', !document.hasFocus())
    addEventListener('focus', refresh)
    addEventListener('focus', front)
    addEventListener('blur', front)
    addEventListener('keydown', onKey)
    return () => {
      off.forEach((f) => f())
      removeEventListener('focus', refresh)
      removeEventListener('focus', front)
      removeEventListener('blur', front)
      removeEventListener('keydown', onKey)
    }
  }, [])

  // 只有 PDF、没有 TeX 时，以 PDF 正文作为可修改的文本
  const bared = s.doc?.main ? undefined : s.doc?.versions.findLast((v) => v.origin === 'import' && v.pdf && !Object.keys(v.sources).length)?.pdf
  useEffect(() => {
    const { doc } = get()
    if (doc && bared) void openPdf(doc.id, bared).then(async (f) => (await f.index).plain).catch(() => '').then((text) => window.api.setPlainText(doc.id, bared, text)).catch(() => {})
  }, [s.doc?.id, bared])

  const v = versionOf(s.doc)
  const compare = comparable(s.doc, v)
  const mode = modeOf(s)
  // 原文与译文并排时，两侧是同一版
  const twin = s.reading === 'beside'
  const split = mode === 'split' || twin
  const telling = s.reading === 'beside' ? 'only' : s.reading
  const signedIn = useApp((x) => x.codex?.status === 'ready')
  useEffect(retry, [s.reading, signedIn])
  useEffect(() => void identify(), [s.doc?.id, pdfOf(s)])
  // 要换成另一篇：原来的页面当时就淡出，新的在后台读；读得久时先放一张空白的纸
  const away = !!s.going && s.going !== (s.doc && `${s.doc.root}/${s.doc.pdfPath}`)
  const bare = away || (!!s.doc && !!v && s.shown !== s.doc.id && !!basis(s.doc, v).pdf)
  return (
    <Guard>
      <div className={`app ${s.folder && s.sidebar ? 'with-sidebar' : ''} ${s.doc && s.inspector ? 'with-inspector' : ''} ${s.tabbed ? 'tabbed' : ''} ${s.step ? `tour-${s.step}` : ''}`} style={{ '--sidebar': `${s.layout?.sidebar ?? LAYOUT.sidebar}px`, '--inspector': `${s.layout?.inspector ?? LAYOUT.inspector}px` } as any}>
        {s.tabbed && <Tabs />}
        <main>
          {bare && <i ref={leaving} className="blank" style={s.zoom === 'fit' ? undefined : { width: 612 * s.zoom }} />}
          {s.doc && v ? (
            <div ref={leaving} className={`panes ${split ? 'split' : mode} ${away ? 'away' : ''}`} key={s.doc.id}>
              {split && <i className="seam" />}
              {(split || mode === 'old') && <Pane key="old" side="old" split={split} view={twin && mode === 'new' ? 'new' : 'old'} form={twin ? null : telling} into={s.into} />}
              {(split || mode === 'new') && <Pane key="new" side="new" split={split} view={twin && mode === 'old' ? 'old' : 'new'} form={telling} into={s.into} />}
              {split && <Link />}
              {mode === 'split' && <Focus />}
            </div>
          ) : (
            s.booted && !s.folder && (
              <div className="welcome"><Start /></div>
            )
          )}
          {s.folder && <ChatWindow />}
          <Toolbar />
          {s.doc && v && !s.comparing && <Tools />}
          {!away && <HistoryWindow />}
          <Tour />
          {s.doc && <Selected />}
        </main>
        <Sidebar />
        {s.doc && <Inspector />}
        <Stage />
        <Menus />
        <Hints />
        {s.sheet === 'settings' && <Settings />}
        {s.sheet === 'skills' && <Skills />}
        {s.sheet === 'shortcuts' && <Shortcuts />}
        {s.sheet === 'remove' && s.removal && <Remove {...s.removal} />}
        {s.sheet === 'start' && <Sheet title={tr('Get Started', '快速上手', '快速入門')} className="starting"><Start /></Sheet>}
        {s.toast && (
          <div key={s.toast.text} ref={leaving} className="toast glass" role="status" onClick={() => set({ toast: null })}>
            {s.toast.text}
            {s.toast.action && <button onClick={s.toast.action.run}>{s.toast.action.label}</button>}
          </div>
        )}
      </div>
    </Guard>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
