import { BrowserWindow, Menu, Notification, app, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { locale, many, setLanguage, shown, tr } from '../shared/i18n'
import { type CommandName, commands } from '../shared/shortcuts'
import type { Change, Chat, FileKind, Folder, Settings } from '../shared/types'
import { Chats } from './chat'
import { Codex, message } from './codex'
import { Docs } from './docs'
import { firstPdf, listFolder, rootFor } from './files'
import { OLD_STORES, moveIn } from './home'
import { listSkills } from './skills'
import { fillStores } from './store'
import { projectFiles } from './tex'
import { Updater } from './update'

// 测试时在后台运行：不显示窗口，不进程序坞，不发通知
const background = !!process.env.ZHUPI_BACKGROUND
if (background) app.setActivationPolicy('prohibited')

app.setName('Galley')
app.setPath('userData', process.env.ZHUPI_DATA || moveIn())
if (!process.env.ZHUPI_DATA && !app.requestSingleInstanceLock()) app.quit()

const settingsFile = () => join(app.getPath('userData'), 'settings.json')
let settings: Settings = { model: null, effort: 'medium', recents: [], lastPdf: {} }
let win: BrowserWindow | null = null

const codex = new Codex((url) => void shell.openExternal(url))
let docs: Docs
const updater = new Updater()
const chats = new Chats(codex, () => settings, (patch) => saveSettings(patch))

const send = (channel: string, data: unknown) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data)
}

/** 界面、菜单与 PDF 都随它变化。 */
const paint = () => {
  nativeTheme.themeSource = settings.theme ?? 'system'
}

let saving = Promise.resolve()
async function saveSettings(patch: Partial<Settings>) {
  settings = { ...settings, ...patch }
  const write = async () => {
    await mkdir(app.getPath('userData'), { recursive: true })
    await writeFile(`${settingsFile()}.tmp`, JSON.stringify(settings))
    await rename(`${settingsFile()}.tmp`, settingsFile())
  }
  await (saving = saving.then(write, write))
  return settings
}

async function browse(path: string): Promise<Folder> {
  const folder = await listFolder(path)
  if (settings.dir !== path) await saveSettings({ dir: path })
  return { ...folder, root: project() ?? path }
}

/** 最近一次选中的项目文件夹。 */
const project = () => settings.recents.find((r) => existsSync(r)) ?? null

async function openFolder(path: string): Promise<Folder> {
  await listFolder(path)
  await saveSettings({ recents: [path, ...settings.recents.filter((r) => r !== path)].slice(0, 8) })
  const folder = await browse(path)
  const last = settings.lastPdf[path] && join(path, settings.lastPdf[path])
  return { ...folder, open: last && existsSync(last) ? last : firstPdf(folder) }
}

/** 启动时回到上次的目录和 PDF。 */
async function restore(): Promise<Folder | null> {
  const dir = [settings.dir, ...settings.recents].find((d) => d && existsSync(d))
  if (!dir) return null
  if (!settings.pdf || !existsSync(settings.pdf)) return openFolder(dir)
  return { ...(await browse(dir)), open: settings.pdf }
}

async function pickFolder(): Promise<Folder | null> {
  const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], buttonLabel: tr('Open', '打开') })
  return r.canceled ? null : openFolder(r.filePaths[0])
}

function popup<T>(build: (done: (v: T | null) => void) => Electron.MenuItemConstructorOptions[]): Promise<T | null> {
  return new Promise((resolve) => {
    let picked = false
    const done = (v: T | null) => ((picked = true), resolve(v))
    Menu.buildFromTemplate(build(done)).popup({ window: win!, callback: () => setTimeout(() => !picked && resolve(null), 50) })
  })
}

async function exportPdf(docId: string, versionId: string) {
  const doc = docs.get(docId)
  const v = doc.versions.find((x) => x.id === versionId)
  if (!v?.pdf) return
  const r = await dialog.showSaveDialog(win!, {
    defaultPath: join(doc.root, `${doc.name} ${shown(v.name)}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  })
  if (!r.canceled && r.filePath) await writeFile(r.filePath, await docs.object(docId, v.pdf))
}

async function writeBack(docId: string, versionId: string) {
  const doc = docs.get(docId)
  const v = doc.versions.find((x) => x.id === versionId)
  if (!doc.main || v?.status !== 'ready') return
  const files = await docs.pendingWrites(docId, versionId)
  if (!files.length) return
  const r = await dialog.showMessageBox(win!, {
    type: 'question',
    message: tr(`Update the source files with “${shown(v.name)}”?`, `用「${shown(v.name)}」更新源文件？`),
    detail: files.map((f) => f.file).join('\n'),
    buttons: [tr('Update', '更新'), tr('Cancel', '取消')],
    defaultId: 0,
    cancelId: 1
  })
  if (r.response === 0) await docs.writeBack(docId, versionId)
}

async function installUpdate() {
  if (updater.state.status === 'manual') return void (await shell.openExternal(updater.page))
  if (updater.state.status !== 'ready') return
  if (docs.busy || chats.busy) {
    const r = await dialog.showMessageBox(win!, {
      type: 'question',
      message: tr('Updating now stops the edits in progress', '现在更新会停止正在进行的修改'),
      buttons: [tr('Update', '更新'), tr('Cancel', '取消')],
      defaultId: 1,
      cancelId: 1
    })
    if (r.response !== 0) return
  }
  if (!updater.swap()) {
    await shell.openExternal(updater.page)
    throw new Error(tr('macOS didn’t let Galley replace itself. Install it from the download page.', 'macOS 没有允许 Galley 替换自己，请从下载页安装'))
  }
  updater.reopen(background)
  app.quit()
}

const handlers: Record<string, (...a: any[]) => unknown> = {
  openFolderDialog: pickFolder,
  restore,
  browse,
  openFile: async (path: string) => {
    const error = await shell.openPath(path)
    if (error) throw new Error(tr(`Couldn’t open “${basename(path)}”`, `无法打开“${basename(path)}”`))
  },
  showFile: (path: string) => shell.showItemInFolder(path),
  fileMenu: (path: string, kind: FileKind) =>
    popup<'open'>((done) => [
      ...(kind === 'folder' ? [] : [{ label: tr('Open in Default App', '用默认应用打开'), click: () => done('open') }]),
      { label: tr('Show in Finder', '在访达中显示'), click: () => shell.showItemInFolder(path) }
    ]),
  folderMenu: () =>
    popup<Folder>((done) => [
      { label: tr('Open Folder…', '打开文件夹…'), accelerator: 'Cmd+O', click: () => void pickFolder().then(done) },
      { type: 'separator' },
      ...settings.recents.filter((r) => existsSync(r)).map((r) => ({ label: basename(r), sublabel: r, click: () => void openFolder(r).then(done) }))
    ]),
  openDoc: async (pdf: string) => {
    const root = await rootFor(pdf, settings.recents, app.getPath('userData'))
    const doc = await docs.open(root, relative(root, pdf))
    await saveSettings({ pdf, lastPdf: { ...settings.lastPdf, [root]: doc.pdfPath } })
    return doc
  },
  readObject: (id: string, sha: string) => docs.object(id, sha),
  readSource: (id: string, v: string, f: string) => docs.source(id, v, f),
  setPlainText: (id: string, t: string) => docs.setPlainText(id, t),
  addAnnotation: (id, v, a) => docs.addAnnotation(id, v, a),
  updateAnnotation: (id, v, a, p) => docs.updateAnnotation(id, v, a, p),
  removeAnnotation: (id, v, a) => docs.removeAnnotation(id, v, a),
  saveGroup: (id, v, g) => docs.saveGroup(id, v, g),
  joinGroups: (id, v, a, g) => docs.joinGroups(id, v, a, g),
  removeGroup: (id, v, g) => docs.removeGroup(id, v, g),
  submit: (id, v, o) => docs.submit(id, v, o),
  retry: (id, v) => docs.retry(id, v),
  stop: (id, v) => docs.stop(id, v),
  selectVersion: (id, v) => docs.select(id, v),
  renameVersion: (id, v, n) => docs.rename(id, v, n),
  versionMenu: (id: string, versionId: string) => {
    const doc = docs.get(id)
    const v = doc.versions.find((x) => x.id === versionId)!
    return popup<'rename'>((done) => [
      { label: tr('Rename', '重命名'), click: () => done('rename') },
      { label: tr('Export PDF…', '导出 PDF…'), enabled: !!v.pdf, click: () => void exportPdf(id, versionId) },
      { label: tr('Update Source Files…', '更新源文件…'), enabled: !!doc.main && v.status === 'ready', click: () => void writeBack(id, versionId) },
      { type: 'separator' },
      {
        label: tr('Delete', '删除'),
        enabled: !!v.parentId,
        click: async () => {
          const below = docs.descendants(id, versionId).length
          if (below) {
            const r = await dialog.showMessageBox(win!, {
              type: 'question',
              message: tr(`Delete “${shown(v.name)}” and the ${many(below, 'version')} after it?`, `删除「${shown(v.name)}」及其后的 ${below} 个版本？`),
              buttons: [tr('Delete', '删除'), tr('Cancel', '取消')],
              defaultId: 1,
              cancelId: 1
            })
            if (r.response !== 0) return
          }
          docs.remove(id, versionId)
        }
      }
    ])
  },
  exportMenu: async (id: string, versionId: string) => {
    const doc = docs.get(id)
    const v = doc.versions.find((x) => x.id === versionId)!
    await popup<null>(() => [
      { label: tr('Export PDF…', '导出 PDF…'), enabled: !!v.pdf, click: () => void exportPdf(id, versionId) },
      { label: tr('Update Source Files…', '更新源文件…'), enabled: !!doc.main && v.status === 'ready', click: () => void writeBack(id, versionId) },
      { type: 'separator' },
      { label: tr('Show in Finder', '在访达中显示'), click: () => shell.showItemInFolder(join(doc.root, doc.pdfPath)) }
    ])
  },
  exportPdf,
  writeBack,
  compare: (id: string, ids: string[]) => docs.compare(id, ids),
  mergeVersions: (id: string, ids: string[], note: string) => docs.merge(id, ids, note),
  settleMerge: (id: string, v: string, picks: Record<string, number>, note: string) => docs.settle(id, v, picks, note),
  choose: (id, v, c, i) => docs.choose(id, v, c, i),
  preview: (id, v, c, i) => docs.preview(id, v, c, i),
  markSeen: (id, v, c) => docs.markSeen(id, v, c),
  reroll: (id, v, c, n, note) => docs.reroll(id, v, c, n, note),
  sourceRects: (id, v, f, s, e, size, pdf) => docs.sourceRects(id, v, f, s, e, size, pdf),
  setMain: (id, m) => docs.setMain(id, m),
  listTex: (id) => docs.listTex(id),
  setEngine: (id, e) => docs.setEngine(id, e),
  chatOpen: () => (project() ? chats.open(project()!) : null),
  chatSend: (text: string, context: string | null) => chats.send(project()!, text, context),
  chatStop: () => chats.stop(project()!),
  chatNew: () => chats.fresh(project()!),
  chatAnswer: (id, a) => chats.answer(project()!, id, a),
  chatMenu: async () => {
    const root = project()!
    const threads = await chats.threads(root)
    const id = await popup<string>((done) =>
      threads.length ? threads.map((t) => ({ label: t.title, sublabel: new Date(t.at).toLocaleDateString(locale()), click: () => done(t.id) })) : [{ label: tr('No past chats', '没有历史对话'), enabled: false }]
    )
    if (id) await chats.load(root, id)
  },
  openLink: async (href: string) => {
    if (/^https?:\/\//i.test(href)) return void (await shell.openExternal(href)), null
    const path = resolve(project()!, decodeURIComponent(href.replace(/^file:\/\//, '')).replace(/(#L?\d+.*|:\d+(:\d+)?(-\d+)?)$/, ''))
    if (!existsSync(path)) throw new Error(tr(`Couldn’t find “${basename(path)}”`, `找不到“${basename(path)}”`))
    if (/\.pdf$/i.test(path)) return path
    shell.showItemInFolder(path)
    return null
  },
  listSkills: (id?: string) => listSkills(codex, id ? docs.get(id).root : project()),
  listFiles: (id: string) => projectFiles(docs.get(id).root),
  setSkill: (path: string, enabled: boolean) => codex.rpc('skills/config/write', { path, enabled }),
  getProgress: () => docs.running,
  getCodex: () => codex.state,
  signIn: () => codex.signIn(),
  cancelSignIn: () => codex.cancelSignIn(),
  signOut: () => codex.signOut(),
  getUpdate: () => updater.state,
  checkUpdate: () => updater.check(),
  installUpdate,
  getSettings: () => settings,
  setSettings: async (patch: Partial<Settings>) => {
    const next = await saveSettings(patch)
    if ('theme' in patch) paint()
    if ('language' in patch) {
      setLanguage(next.language)
      buildMenu()
    }
    return next
  }
}

const backdrop = () => (nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#f2f2f7')

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1000,
    minHeight: 600,
    title: 'Galley',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 24, y: 25 },
    backgroundColor: backdrop(),
    show: false,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, spellcheck: false, backgroundThrottling: !background }
  })
  if (!background) win.once('ready-to-show', () => win?.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  void win.loadFile(join(__dirname, 'index.html'))
  win.on('closed', () => (win = null))
}

function buildMenu() {
  const all = commands()
  const command = (name: CommandName): Electron.MenuItemConstructorOptions => ({
    label: all[name].label,
    accelerator: all[name].keys,
    click: () => send('command', name)
  })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Galley',
        submenu: [
          { role: 'about', label: tr('About Galley', '关于 Galley') },
          command('update'),
          { type: 'separator' },
          command('settings'),
          command('skills'),
          { type: 'separator' },
          { role: 'hide', label: tr('Hide Galley', '隐藏 Galley') },
          { role: 'hideOthers', label: tr('Hide Others', '隐藏其他') },
          { role: 'unhide', label: tr('Show All', '全部显示') },
          { type: 'separator' },
          { role: 'quit', label: tr('Quit Galley', '退出 Galley') }
        ]
      },
      {
        label: tr('File', '文件'),
        submenu: [
          command('open'),
          command('chatNew'),
          { type: 'separator' },
          command('source'),
          command('export'),
          command('reveal'),
          { type: 'separator' },
          { role: 'close', label: tr('Close Window', '关闭窗口') }
        ]
      },
      {
        label: tr('Edit', '编辑'),
        submenu: [
          { role: 'undo', label: tr('Undo', '撤销') },
          { role: 'redo', label: tr('Redo', '重做') },
          { type: 'separator' },
          { role: 'cut', label: tr('Cut', '剪切') },
          { role: 'copy', label: tr('Copy', '拷贝') },
          { role: 'paste', label: tr('Paste', '粘贴') },
          { role: 'selectAll', label: tr('Select All', '全选') }
        ]
      },
      {
        label: tr('View', '显示'),
        submenu: [
          command('old'),
          command('new'),
          command('split'),
          command('preview'),
          { type: 'separator' },
          command('zoomIn'),
          command('zoomOut'),
          command('zoomFit'),
          { type: 'separator' },
          command('chat'),
          command('sidebar'),
          command('inspector'),
          command('theme'),
          { role: 'togglefullscreen', label: tr('Full Screen', '全屏') }
        ]
      },
      {
        label: tr('Comment', '批注'),
        submenu: [
          command('select'),
          command('highlight'),
          command('underline'),
          command('strike'),
          command('area'),
          { type: 'separator' },
          command('submit'),
          { type: 'separator' },
          command('reroll')
        ]
      },
      {
        label: tr('Go', '前往'),
        submenu: [command('changeBack'), command('changeNext'), { type: 'separator' }, command('versionBack'), command('versionNext')]
      },
      { role: 'windowMenu', label: tr('Window', '窗口') },
      { role: 'help', label: tr('Help', '帮助'), submenu: [command('shortcuts')] }
    ])
  )
}

app.on('second-instance', () => {
  win?.show()
  win?.focus()
})

void app.whenReady().then(async () => {
  try {
    settings = { ...settings, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) }
  } catch {}
  setLanguage(settings.language)
  if (OLD_STORES) await fillStores(OLD_STORES, join(app.getPath('userData'), 'stores'))
  paint()
  nativeTheme.on('updated', () => win?.setBackgroundColor(backdrop()))
  docs = new Docs(codex, app.getPath('userData'), () => settings)
  docs.on('doc', (d) => send('doc', d))
  docs.on('progress', (list) => send('progress', list))
  const notify = (title: string, body: string, click?: () => void) => {
    if (background || win?.isFocused() || !Notification.isSupported()) return
    const n = new Notification({ title, body })
    n.on('click', () => (win?.show(), win?.focus(), click?.()))
    n.show()
  }
  docs.on('finished', (doc, v) => notify(`${doc.name} · ${shown(v.name)}`, tr(many(v.changes.length, 'change'), `${v.changes.length} 处修改`)))
  docs.on('conflict', (doc, v) => {
    const n = v.changes.filter((c: Change) => c.conflict).length
    notify(`${doc.name} · ${shown(v.name)}`, tr(many(n, 'conflict'), `${n} 处冲突`), () => send('command', 'chat-open'))
  })
  chats.on('chat', (u) => send('chat', u))
  chats.on('request', (c) => notify(c.name, tr('Codex is waiting for you', 'Codex 等待确认'), () => send('command', 'chat-open')))
  chats.on('finished', (c: Chat, touched: boolean) => {
    if (touched) void docs.pull(c.items.flatMap((it) => (it.type === 'user' ? [it.text] : [])).at(-1))
    notify(c.name, tr('Codex replied', 'Codex 已回复'), () => send('command', 'chat-open'))
  })
  codex.on('state', (s) => send('codex', s))
  updater.on('state', (u) => send('update', u))
  for (const [name, fn] of Object.entries(handlers))
    ipcMain.handle(name, async (_e, ...args) => {
      try {
        return { ok: await fn(...args) }
      } catch (err) {
        return { error: message(err) }
      }
    })
  buildMenu()
  createWindow()
  codex.start().catch(() => {})
  if (process.env.ZHUPI_FEED || (app.isPackaged && !background)) updater.start()
  app.on('activate', () => BrowserWindow.getAllWindows().length || createWindow())
})

app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit())
let quitting = false
app.on('before-quit', (e) => {
  codex.dispose()
  if (quitting) return
  e.preventDefault()
  quitting = true
  // 等这一次退出处理完再退出，否则窗口关了进程还在；下载好的新版在这时换上
  void (docs?.flush() ?? Promise.resolve()).finally(() => setTimeout(() => (updater.swap(), app.quit())))
})
