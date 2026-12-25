import { BrowserWindow, Menu, Notification, app, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { access, constants, cp, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { locale, many, setLanguage, shown, tr } from '../shared/i18n'
import { backdropOf } from '../shared/palettes'
import { type CommandName, commands } from '../shared/shortcuts'
import { joinable, keyOf, rounds } from '../shared/tree'
import type { Change, Chat, FileKind, Folder, Settings, Setup } from '../shared/types'
import { Chats } from './chat'
import { Codex, message } from './codex'
import { Docs } from './docs'
import { firstPdf, listFolder, rootFor } from './files'
import { LOGS, OLD_STORES, moveIn } from './home'
import { clearLog, flushLog, log, logFolder, readLog, startLog } from './log'
import { checkFolder, checkTex } from './setup'
import { listSkills } from './skills'
import { Away, fillStores } from './store'
import { clearCache, projectFiles } from './tex'
import { Updater } from './update'
import { usage } from './usage'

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
  await saveSettings({ recents: [path, ...settings.recents.filter((r) => r !== path && r !== sample())].slice(0, 8) })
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

/** 示例论文放在应用数据里，不占用户的文件夹。 */
const sample = () => join(app.getPath('userData'), 'Sample Paper')

/** 打开示例论文；上次走完了的，换一份新的从头开始。 */
async function startTour(): Promise<Folder> {
  const root = sample()
  if (settings.tour !== root || !existsSync(root)) {
    whenIdle()
    await docs.forget(root)
    await rm(root, { recursive: true, force: true })
    await cp(join(__dirname, 'sample'), root, { recursive: true })
    await saveSettings({ tour: root })
  }
  return openFolder(root)
}

/** 回到窗口时会再查一次，刚装好的 Codex 这时接上。 */
async function checkSetup(): Promise<Setup> {
  if (codex.state.status === 'missing' || codex.state.status === 'error') void codex.start().catch(() => {})
  const [tex, folder] = await Promise.all([checkTex(), checkFolder(settings.recents[0])])
  return { tex, folder }
}

async function pickFolder(): Promise<Folder | null> {
  const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], buttonLabel: tr('Open', '打开', '打開') })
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
    message: tr(`Update the source files with “${shown(v.name)}”?`, `用「${shown(v.name)}」更新源文件？`, `用「${shown(v.name)}」更新原始檔？`),
    detail: files.map((f) => f.file).join('\n'),
    buttons: [tr('Update', '更新', '更新'), tr('Cancel', '取消', '取消')],
    defaultId: 0,
    cancelId: 1
  })
  if (r.response === 0) await docs.writeBack(docId, versionId)
}

async function confirm(text: string, yes: string): Promise<boolean> {
  const r = await dialog.showMessageBox(win!, { type: 'question', message: text, buttons: [yes, tr('Cancel', '取消', '取消')], defaultId: 1, cancelId: 1 })
  return r.response === 0
}

async function deleteVersion(docId: string, versionId: string) {
  const v = docs.get(docId).versions.find((x) => x.id === versionId)
  if (!v?.parentId) return
  const below = docs.descendants(docId, versionId).length
  const name = shown(v.name)
  const text = below ? tr(`Delete “${name}” and the ${many(below, 'version')} after it?`, `删除「${name}」及其后的 ${below} 个版本？`, `刪除「${name}」及其後的 ${below} 個版本？`) : tr(`Delete “${name}”?`, `删除「${name}」？`, `刪除「${name}」？`)
  if (!(await confirm(text, tr('Delete', '删除', '刪除')))) return
  docs.remove(docId, versionId)
  send('deleted', { docId, versionId, name: v.name, count: below + 1 })
}

async function openDoc(pdf: string) {
  const root = await rootFor(pdf, settings.recents, docs.places)
  const open = () => docs.open(root, relative(root, pdf))
  const doc = await open().catch(async (err) => {
    // 以前存版本的移动硬盘不在时，可以先不要那些版本
    if (!(err instanceof Away) || settings.store || !(await confirm(err.message, tr('Open Without Them', '不带版本打开', '不帶版本打開')))) throw err
    const { [root]: _, ...homes } = settings.homes ?? {}
    await saveSettings({ homes })
    return open()
  })
  await saveSettings({ pdf, lastPdf: { ...settings.lastPdf, [root]: doc.pdfPath }, homes: { ...settings.homes, [root]: docs.home(doc.id) } })
  return doc
}

const whenIdle = () => {
  if (docs.busy) throw new Error(tr('Wait until the current edits are done', '请等正在进行的修改完成', '請等正在進行的修改完成'))
}

/** 换一个地方存版本：打开着的马上搬，其余的下次打开时搬。 */
async function setStore(where: 'project' | 'choose'): Promise<Settings> {
  let store: string | undefined
  if (where === 'choose') {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], defaultPath: settings.store, buttonLabel: tr('Choose', '选择', '選擇') })
    if (r.canceled) return settings
    store = r.filePaths[0]
    await access(store, constants.W_OK).catch(() => {
      throw new Error(tr(`Galley can’t write to “${basename(store!)}”`, `无法写入“${basename(store!)}”`, `無法寫入「${basename(store!)}」`))
    })
  }
  if (store === settings.store) return settings
  whenIdle()
  const homes = { ...settings.homes }
  try {
    await docs.relocate({ ...docs.places, store }, (root, dir) => (homes[root] = dir))
  } catch (err) {
    // 已经搬过去的要记住在哪里
    await saveSettings({ homes })
    throw err
  }
  return saveSettings({ store, homes })
}

async function installUpdate() {
  if (updater.state.status === 'manual') return void (await shell.openExternal(updater.page))
  if (updater.state.status !== 'ready') return
  if (docs.busy || chats.busy) {
    const r = await dialog.showMessageBox(win!, {
      type: 'question',
      message: tr('Updating now stops the edits in progress', '现在更新会停止正在进行的修改', '現在更新會停止正在進行的修改'),
      buttons: [tr('Update', '更新', '更新'), tr('Cancel', '取消', '取消')],
      defaultId: 1,
      cancelId: 1
    })
    if (r.response !== 0) return
  }
  if (!updater.swap()) {
    await shell.openExternal(updater.page)
    throw new Error(tr('macOS didn’t let Galley replace itself. Install it from the download page.', 'macOS 没有允许 Galley 替换自己，请从下载页安装', 'macOS 不允許 Galley 取代自己，請從下載頁面安裝'))
  }
  updater.reopen(background)
  app.quit()
}

/** 只是读取，次数又多，出错才记。 */
const QUIET = /^(get|read|list|captions$|checkSetup$|sourceRects$|markSeen$|browse$)/

const handlers: Record<string, (...a: any[]) => unknown> = {
  openFolderDialog: pickFolder,
  restore,
  checkSetup,
  openPrivacy: () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders'),
  startTour,
  browse,
  openFile: async (path: string) => {
    const error = await shell.openPath(path)
    if (error) throw new Error(tr(`Couldn’t open “${basename(path)}”`, `无法打开“${basename(path)}”`, `無法打開「${basename(path)}」`))
  },
  showFile: (path: string) => shell.showItemInFolder(path),
  fileMenu: (path: string, kind: FileKind) =>
    popup<'open'>((done) => [
      ...(kind === 'folder' ? [] : [{ label: tr('Open in Default App', '用默认应用打开', '用預設的 App 打開'), click: () => done('open') }]),
      { label: tr('Show in Finder', '在访达中显示', '在 Finder 中顯示'), click: () => shell.showItemInFolder(path) }
    ]),
  folderMenu: () =>
    popup<Folder>((done) => [
      { label: tr('Open Folder…', '打开文件夹…', '打開檔案夾…'), accelerator: 'Cmd+O', click: () => void pickFolder().then(done) },
      { type: 'separator' },
      ...settings.recents.filter((r) => existsSync(r)).map((r) => ({ label: basename(r), sublabel: r, click: () => void openFolder(r).then(done) }))
    ]),
  openDoc,
  readObject: (id: string, sha: string) => docs.object(id, sha),
  readSource: (id: string, v: string, f: string) => docs.source(id, v, f),
  captions: (id, v, spans) => docs.captions(id, v, spans),
  setPlainText: (id: string, t: string) => docs.setPlainText(id, t),
  addAnnotation: (id, v, a, g) => docs.addAnnotation(id, v, a, g),
  updateAnnotation: (id, v, a, p, g) => docs.updateAnnotation(id, v, a, p, g),
  removeAnnotation: (id, v, a) => docs.removeAnnotation(id, v, a),
  saveGroup: (id, v, g) => docs.saveGroup(id, v, g),
  removeGroup: (id, v, g) => docs.removeGroup(id, v, g),
  stepNotes: (id, v, back) => docs.stepNotes(id, v, back),
  submit: (id, v, o) => docs.submit(id, v, o),
  retry: (id, v) => docs.retry(id, v),
  stop: (id, v) => docs.stop(id, v),
  selectVersion: (id, v) => docs.select(id, v),
  renameVersion: (id, v, n) => docs.rename(id, v, n),
  versionMenu: (id: string, versionId: string) => {
    const doc = docs.get(id)
    const v = doc.versions.find((x) => x.id === versionId)!
    const inside = !v.merged?.length && rounds(doc.versions).some((r) => !r.at(-1)!.merged?.length && r.slice(1).includes(v))
    return popup<'rename'>((done) => [
      { ...item('rename'), label: tr('Rename', '重命名', '重新命名'), click: () => done('rename') },
      { ...item('export'), enabled: !!v.pdf, click: () => void exportPdf(id, versionId) },
      { ...item('source'), enabled: !!doc.main && v.status === 'ready', click: () => void writeBack(id, versionId) },
      ...(inside
        ? [{ label: tr('Start a New Group Here', '从这里另起一组', '從這裡另起群組'), click: () => docs.split(id, versionId, true) }]
        : joinable(doc.versions, versionId)
          ? [{ label: v.merged?.length ? tr('Fold Merged Versions', '收起合并前的版本', '收起合併前的版本') : tr('Join the Group Above', '并入上一组', '併入上一個群組'), click: () => docs.split(id, versionId, false) }]
          : []),
      { type: 'separator' },
      { ...item('delete'), label: tr('Delete', '删除', '刪除'), enabled: !!v.parentId, click: () => void deleteVersion(id, versionId) }
    ])
  },
  deleteVersion,
  foldVersions: (id: string, ids: string[]) => docs.fold(id, ids),
  nameRound: (id: string, first: string, name: string) => docs.nameRound(id, first, name),
  roundMenu: (id: string, key: string) => {
    const doc = docs.get(id)
    const round = rounds(doc.versions).find((r) => keyOf(r) === key) ?? []
    const v = round.findLast((x) => x.status === 'ready')
    // 合并的一组只删合并的结果，合并前的各版放回列表
    const merged = round.at(-1)?.merged?.length ? shown(round.at(-1)!.name) : null
    return popup<'rename'>((done) => [
      { ...item('rename'), label: tr('Rename', '重命名', '重新命名'), click: () => done('rename') },
      { ...item('export'), enabled: !!v?.pdf, click: () => void exportPdf(id, v!.id) },
      { ...item('source'), enabled: !!doc.main && !!v, click: () => void writeBack(id, v!.id) },
      { label: tr('Ungroup', '拆开', '取消群組'), click: () => docs.ungroup(id, key) },
      { type: 'separator' },
      { ...item('delete'), label: merged ? tr(`Delete ${merged}`, `删除${merged}`, `刪除${merged}`) : tr('Delete', '删除', '刪除'), click: () => void deleteVersion(id, key) }
    ])
  },
  restoreVersion: (id: string, versionId: string) => docs.restore(id, versionId),
  emptyTrash: async (id: string) => {
    if (await confirm(tr('Permanently delete these versions?', '永久删除这些版本？', '永久刪除這些版本？'), tr('Delete', '删除', '刪除'))) await docs.emptyTrash(id)
  },
  exportMenu: async (id: string, versionId: string) => {
    const doc = docs.get(id)
    const v = doc.versions.find((x) => x.id === versionId)!
    await popup<null>(() => [
      { ...item('export'), enabled: !!v.pdf, click: () => void exportPdf(id, versionId) },
      { ...item('source'), enabled: !!doc.main && v.status === 'ready', click: () => void writeBack(id, versionId) },
      { type: 'separator' },
      { ...item('reveal'), click: () => shell.showItemInFolder(join(doc.root, doc.pdfPath)) }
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
      threads.length ? threads.map((t) => ({ label: t.title, sublabel: new Date(t.at).toLocaleDateString(locale()), click: () => done(t.id) })) : [{ label: tr('No past chats', '没有历史对话', '沒有過去的對話'), enabled: false }]
    )
    if (id) await chats.load(root, id)
  },
  openLink: async (href: string) => {
    if (/^https?:\/\//i.test(href)) return void (await shell.openExternal(href)), null
    const path = resolve(project()!, decodeURIComponent(href.replace(/^file:\/\//, '')).replace(/(#L?\d+.*|:\d+(:\d+)?(-\d+)?)$/, ''))
    if (!existsSync(path)) throw new Error(tr(`Couldn’t find “${basename(path)}”`, `找不到“${basename(path)}”`, `找不到「${basename(path)}」`))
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
  setStore,
  getUsage: () => usage(settings, docs.places),
  clearCache: () => (whenIdle(), clearCache()),
  readLogs: () => readLog(),
  showLogs: async () => void (await shell.openPath(await logFolder())),
  clearLogs: () => clearLog(),
  getSettings: () => settings,
  setSettings: async (patch: Partial<Settings>) => {
    const next = await saveSettings(patch)
    if ('theme' in patch) paint()
    if ('palette' in patch) win?.setBackgroundColor(backdrop())
    if ('language' in patch) {
      setLanguage(next.language)
      buildMenu()
    }
    return next
  }
}

const backdrop = () => backdropOf(settings.palette, nativeTheme.shouldUseDarkColors)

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
  win.webContents.on('console-message', (e) => e.level === 'error' && log('app', 'window', { source: e.sourceId, line: e.lineNumber }, { error: e.message }))
  win.webContents.on('render-process-gone', (_e, d) => log('app', 'window', d, { error: `gone: ${d.reason}` }))
  const { palette, paper } = settings
  void win.loadFile(join(__dirname, 'index.html'), { query: { ...(palette && { palette }), ...(paper && { paper }) } })
  win.on('closed', () => (win = null))
}

/** 菜单项的名称与快捷键。 */
const item = (name: CommandName) => ({ label: commands()[name].label, accelerator: commands()[name].keys })

function buildMenu() {
  const command = (name: CommandName): Electron.MenuItemConstructorOptions => ({
    ...item(name),
    click: () => send('command', name)
  })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Galley',
        submenu: [
          { role: 'about', label: tr('About Galley', '关于 Galley', '關於 Galley') },
          command('update'),
          { type: 'separator' },
          command('settings'),
          command('skills'),
          { type: 'separator' },
          { role: 'hide', label: tr('Hide Galley', '隐藏 Galley', '隱藏 Galley') },
          { role: 'hideOthers', label: tr('Hide Others', '隐藏其他', '隱藏其他') },
          { role: 'unhide', label: tr('Show All', '全部显示', '顯示全部') },
          { type: 'separator' },
          { role: 'quit', label: tr('Quit Galley', '退出 Galley', '結束 Galley') }
        ]
      },
      {
        label: tr('File', '文件', '檔案'),
        submenu: [
          command('open'),
          command('chatNew'),
          { type: 'separator' },
          command('source'),
          command('export'),
          command('reveal'),
          { type: 'separator' },
          command('rename'),
          command('delete'),
          { type: 'separator' },
          { role: 'close', label: tr('Close Window', '关闭窗口', '關閉視窗') }
        ]
      },
      {
        label: tr('Edit', '编辑', '編輯'),
        submenu: [
          command('undo'),
          command('redo'),
          { type: 'separator' },
          { role: 'cut', label: tr('Cut', '剪切', '剪下') },
          { role: 'copy', label: tr('Copy', '拷贝', '拷貝') },
          { role: 'paste', label: tr('Paste', '粘贴', '貼上') },
          { role: 'selectAll', label: tr('Select All', '全选', '全選') }
        ]
      },
      {
        label: tr('View', '显示', '顯示方式'),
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
          { role: 'togglefullscreen', label: tr('Full Screen', '全屏', '全螢幕') }
        ]
      },
      {
        label: tr('Comment', '批注', '註解'),
        submenu: [
          command('select'),
          command('highlight'),
          command('underline'),
          command('strike'),
          command('area'),
          command('note'),
          { type: 'separator' },
          command('submit'),
          { type: 'separator' },
          command('reroll')
        ]
      },
      {
        label: tr('Go', '前往', '前往'),
        submenu: [command('changeBack'), command('changeNext'), { type: 'separator' }, command('versionBack'), command('versionNext')]
      },
      { role: 'windowMenu', label: tr('Window', '窗口', '視窗') },
      { role: 'help', label: tr('Help', '帮助', '輔助說明'), submenu: [command('start'), command('shortcuts')] }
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
  await startLog(LOGS).catch(() => {})
  log('app', 'start', { version: app.getVersion(), macOS: process.getSystemVersion(), arch: process.arch })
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
  docs.on('finished', (doc, v) => notify(`${doc.name} · ${shown(v.name)}`, tr(many(v.changes.length, 'change'), `${v.changes.length} 处修改`, `${v.changes.length} 處修改`)))
  docs.on('conflict', (doc, v) => {
    const n = v.changes.filter((c: Change) => c.conflict).length
    notify(`${doc.name} · ${shown(v.name)}`, tr(many(n, 'conflict'), `${n} 处冲突`, `${n} 處衝突`), () => send('command', 'chat-open'))
  })
  chats.on('chat', (u) => send('chat', u))
  chats.on('request', (c) => notify(c.name, tr('Codex is waiting for you', 'Codex 等待确认', 'Codex 等待確認'), () => send('command', 'chat-open')))
  chats.on('finished', (c: Chat, touched: boolean) => {
    if (touched) void docs.pull(c.items.flatMap((it) => (it.type === 'user' ? [it.text] : [])).at(-1))
    notify(c.name, tr('Codex replied', 'Codex 已回复', 'Codex 已回覆'), () => send('command', 'chat-open'))
  })
  codex.on('state', (s) => send('codex', s))
  let told = ''
  updater.on('state', (u) => {
    send('update', u)
    if (told !== (told = u.status)) log('app', 'update', { status: u.status, version: u.version }, { error: u.error })
  })
  for (const [name, fn] of Object.entries(handlers))
    ipcMain.handle(name, async (_e, ...args) => {
      const since = Date.now()
      const note = (error?: string) => log('app', name, name === 'chatAnswer' ? args.slice(0, 1) : args, { ms: Date.now() - since, error })
      try {
        const ok = await fn(...args)
        if (!QUIET.test(name)) note()
        return { ok }
      } catch (err) {
        note(message(err))
        return { error: message(err) }
      }
    })
  buildMenu()
  createWindow()
  codex.start().catch(() => {})
  setInterval(() => void docs.expireAll(), 6 * 3600000)
  if (process.env.ZHUPI_FEED || (app.isPackaged && !background)) updater.start()
  app.on('activate', () => BrowserWindow.getAllWindows().length || createWindow())
})

process.on('uncaughtExceptionMonitor', (err) => {
  log('app', 'crash', { stack: err.stack }, { error: message(err) })
  flushLog()
})
process.on('exit', flushLog)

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
