import { BrowserWindow, Menu, Notification, app, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { existsSync } from 'node:fs'
import { access, constants, cp, mkdir, readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { NATIVES, locale, many, setLanguage, shown, tr } from '../shared/i18n'
import { backdropOf } from '../shared/palettes'
import { translatorOf } from '../shared/models'
import { type CommandName, commands, glyphs } from '../shared/shortcuts'
import { entire, stepsOf } from '../shared/steps'
import { called, joinable, keyOf, rounds } from '../shared/tree'
import type { Change, Chat, Doc, FileKind, Folder, MenuItem, Passaged, Reading, Removal, Settings, Setup, Version } from '../shared/types'
import { Chats } from './chat'
import { Codex, message } from './codex'
import { absent, readSafely, replace, rewrite } from './disk'
import { Docs, extracted } from './docs'
import { firstPdf, listFolder, rootFor } from './files'
import { LOGS, OLD_STORES, TRASH, moveIn } from './home'
import { clearLog, flushLog, log, logFolder, readLog, startLog } from './log'
import { Broken } from './record'
import { checkFolder, checkTex, fullName } from './setup'
import { listSkills } from './skills'
import { Away, Store, fillStores, uid, housed } from './store'
import { clearCache, projectFiles } from './tex'
import { Translator } from './translate'
import { into } from './trash'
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
let translator: Translator
const updater = new Updater()
const chats = new Chats(codex, () => settings, (patch) => saveSettings(patch))

const send = (channel: string, data: unknown) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data)
}

/** 窗口关掉前，等界面把正在写的存下；它没有反应就不等了，答应了还在存的多等一会儿。 */
let finished = (_saved: boolean) => {}
const wrapUp = () =>
  new Promise<void>((done) => {
    if (!win || win.webContents.isLoading() || win.webContents.isCrashed()) return done()
    let late = setTimeout(done, 3000)
    finished = (saved) => {
      clearTimeout(late)
      if (saved) done()
      else late = setTimeout(done, 15000)
    }
    send('finish', null)
  })

/** 界面、菜单与 PDF 都随它变化。 */
const paint = () => {
  nativeTheme.themeSource = settings.theme === 'dark' || settings.theme === 'light' ? settings.theme : 'system'
}

let saving = Promise.resolve()
async function saveSettings(patch: Partial<Settings>) {
  settings = { ...settings, ...patch }
  const write = async () => {
    await mkdir(app.getPath('userData'), { recursive: true })
    await replace(settingsFile(), JSON.stringify(settings))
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

async function openFolder(at: string): Promise<Folder> {
  const path = await docs.rooted(at)
  await listFolder(path)
  await saveSettings({ recents: [path, ...settings.recents.filter((r) => r !== path && r !== sample())].slice(0, 8), archived: settings.archived?.filter((r) => r !== path && r !== at) })
  const folder = await browse(path)
  const last = settings.lastPdf[path] && join(path, settings.lastPdf[path])
  return { ...folder, open: last && existsSync(last) ? last : firstPdf(folder) }
}

/** 归档了的，现在还找得到的几个。 */
const archived = () => (settings.archived ?? []).filter((r) => existsSync(r))

/** 项目移出列表，打开下一个；没有打得开的为空。 */
async function takeOut(root: string, archived: string[]): Promise<Folder | null> {
  const clear = { dir: undefined, pdf: undefined }
  await saveSettings({ recents: settings.recents.filter((r) => r !== root), archived, ...clear })
  for (const r of settings.recents.filter((r) => existsSync(r))) {
    const next = await openFolder(r).catch(() => null)
    if (next) return next
  }
  await saveSettings(clear)
  return null
}

const others = (root: string) => (settings.archived ?? []).filter((r) => r !== root)

async function deleteProject(root: string, edits: boolean): Promise<Folder | null> {
  if (edits) {
    // 对话里正在改的也会记成版本
    if (docs.busyIn(root) || chats.running(root)) throw busy()
    await docs.erase(root)
    const { [root]: _, ...homes } = settings.homes ?? {}
    const { [root]: __, ...left } = settings.left ?? {}
    await saveSettings({ homes, left })
  }
  return takeOut(root, others(root))
}

/** 启动时回到上次的目录和 PDF。 */
async function restore(): Promise<Folder | null> {
  const dir = [settings.dir, ...settings.recents].find((d) => d && existsSync(d))
  if (!dir) return null
  if (!settings.pdf || !existsSync(settings.pdf)) return openFolder(dir)
  return { ...(await browse(dir)), open: settings.pdf }
}

const translations = () => join(app.getPath('userData'), 'translations')

const trash = TRASH ? into(TRASH) : (path: string) => shell.trashItem(path)

/** 示例论文放在应用数据里，不占用户的文件夹。 */
const sample = () => join(app.getPath('userData'), 'Sample Paper')

/** 打开示例论文；上次走完了的，换一份新的从头开始。 */
async function startTour(): Promise<Folder> {
  const root = sample()
  if (settings.tour !== root || !existsSync(root)) {
    whenIdle()
    await docs.forget(root)
    if (existsSync(root)) await trash(root)
    await cp(join(__dirname, 'sample'), root, { recursive: true, preserveTimestamps: true })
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

/** 菜单里点的，出了错在窗口里说。 */
const told = (work: Promise<unknown>) =>
  work.catch((err) => {
    log('app', 'menu', undefined, { error: message(err) })
    send('notice', message(err))
  })

/** 弹出菜单里的一项，写法和系统菜单的一样。click 给出还没做完的事时，等它做完。 */
interface Item extends Pick<Electron.MenuItemConstructorOptions, 'label' | 'sublabel' | 'accelerator' | 'enabled' | 'checked'> {
  type?: 'separator' | 'checkbox'
  submenu?: Item[]
  click?: () => unknown
}
const plain = (it: Item): MenuItem => ({
  label: it.label ?? '',
  sub: it.sublabel,
  keys: it.accelerator && glyphs(String(it.accelerator)).join(''),
  on: it.type === 'checkbox' ? !!it.checked : undefined,
  off: it.enabled === false || undefined,
  items: it.submenu?.map(plain)
})
/** 正开着的菜单点了哪一项。 */
let picked = async (_path: number[] | null) => {}

/** 菜单画在窗口里，见 components/Menu.tsx。 */
function popup<T>(build: (done: (v: T | null) => void) => Item[]): Promise<T | null> {
  void picked(null)
  return new Promise((resolve) => {
    const items = build(resolve)
    picked = async (path) => {
      picked = async () => {}
      try {
        await path?.reduce<Item | undefined>((it, i) => (it ? it.submenu : items)?.[i], undefined)?.click?.()
      } finally {
        resolve(null)
      }
    }
    send('menu', items.map(plain))
  })
}

/** 菜单里的一个项目，点了就打开。 */
const entry = (root: string, done: (folder: Folder) => void): Item => ({ label: basename(root), sublabel: dirname(root).replace(homedir(), '~'), click: () => told(openFolder(root).then(done)) })

/** 导出和更新源文件用的：这个版本里最近改好的一次，不管正在看哪一次。 */
const latest = (doc: Doc, versionId: string) => stepsOf(doc.versions).get(versionId)?.findLast((v) => v.status === 'ready')

async function exportPdf(docId: string, versionId: string) {
  const doc = docs.get(docId)
  const v = latest(doc, versionId)
  if (!v?.pdf) return
  const r = await dialog.showSaveDialog(win!, {
    defaultPath: join(doc.root, `${doc.name} ${shown(v.name)}.pdf`.replace(/[/:]/g, '-')),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  })
  if (r.canceled || !r.filePath) return
  const data = await docs.object(docId, v.pdf)
  await rewrite([{ file: r.filePath, data, was: await readFile(r.filePath).catch(absent) }])
}

/** 从 PDF 里取出来的正文，不能当源文件写出去。 */
const writable = (doc: Doc, v?: Version): v is Version => !!doc.main && !!v && !extracted(v)

/** 收进刚在别处改过的。Codex 正在直接改文件时先不收，那是它改到一半的。 */
const refresh = async (docId: string, writing = false) => !chats.busy && docs.refresh(docId, writing)

/** 几个版本怎样称呼；接连收进来的几次同名，只说一遍。 */
const named = (list: Version[]) => {
  const names = [...new Set(list.map((v) => shown(v.name)))]
  return names.length > 1 ? called(names) : tr(`“${names[0]}”`, `「${names[0]}」`, `「${names[0]}」`)
}

async function writeBack(docId: string, versionId: string): Promise<void> {
  await refresh(docId, true)
  const doc = docs.get(docId)
  const v = latest(doc, versionId)
  if (!writable(doc, v)) return
  const { synced } = doc
  const files = (await docs.pendingWrites(docId, v.id)).map((f) => f.file)
  if (!files.length) return
  // 在别处写的要盖掉、在别处撤掉的要写回去，先说一声
  const { left, back } = docs.outside(docId, v.id, files)
  const notes = [
    left.length && tr(`The changes in ${named(left)} aren’t included`, `不含${named(left)}里的改动`, `不含${named(left)}裡的變更`),
    back.length && tr(`Brings back the changes in ${named(back)}`, `会带回${named(back)}里的改动`, `會帶回${named(back)}裡的變更`)
  ].filter((x) => !!x)
  const r = await dialog.showMessageBox(win!, {
    type: 'question',
    message: tr(`Update the source files with “${shown(v.name)}”?`, `用「${shown(v.name)}」更新源文件？`, `用「${shown(v.name)}」更新原始檔？`),
    detail: [files.join('\n'), ...(notes.length ? [notes.join('\n')] : [])].join('\n\n'),
    buttons: [tr('Update', '更新', '更新'), commands().sourceAs.label, tr('Cancel', '取消', '取消')],
    defaultId: 0,
    cancelId: 2
  })
  if (r.response === 1) return saveAs(docId, versionId)
  // 问的时候又在别处改过，再问一次
  if (r.response === 0 && !(await docs.writeBack(docId, v.id, synced))) return writeBack(docId, versionId)
}

async function saveAs(docId: string, versionId: string) {
  const doc = docs.get(docId)
  const v = latest(doc, versionId)
  if (!doc.main || !writable(doc, v)) return
  const beside = dirname(join(doc.root, doc.main))
  const name = shown(v.name).replace(new RegExp(`^${tr('Version', '版本', '版本')} (?=\\d+$)`), 'v').replace(/[\s/\\:*?"<>|{}#%~$&^]+/g, '-')
  const r = await dialog.showSaveDialog(win!, {
    defaultPath: join(beside, `${basename(doc.main, extname(doc.main))}-${name}.tex`),
    filters: [{ name: 'TeX', extensions: ['tex'] }]
  })
  if (r.canceled || !r.filePath) return
  // 图和没有改过的几章都照主文件的位置找，换个文件夹就找不到了
  const [here, there] = await Promise.all([beside, dirname(r.filePath)].map((p) => realpath(p)))
  if (here !== there) throw new Error(tr(`Save it in the same folder as “${basename(doc.main)}”`, `请存在“${basename(doc.main)}”所在的文件夹里`, `請存在「${basename(doc.main)}」所在的檔案夾裡`))
  const files = await docs.saveAs(docId, v.id, join(dirname(doc.main), basename(r.filePath)))
  if (!files) return writeBack(docId, v.id)
  const [to, ...more] = files
  if (more.length) send('notice', tr(`Saved “${basename(to)}” and ${many(more.length, 'other file')}`, `已保存“${basename(to)}”和另外 ${more.length} 个文件`, `已儲存「${basename(to)}」和另外 ${more.length} 個檔案`))
}

async function confirm(text: string, yes: string): Promise<boolean> {
  const r = await dialog.showMessageBox(win!, { type: 'question', message: text, buttons: [yes, tr('Cancel', '取消', '取消')], defaultId: 1, cancelId: 1 })
  return r.response === 0
}

async function deleteVersion(docId: string, versionId: string) {
  const v = stepsOf(docs.get(docId).versions).get(versionId)?.[0]
  if (!v?.parentId) return
  const below = entire([v, ...docs.descendants(docId, v.id)]).length - 1
  const name = shown(v.name)
  const text = below ? tr(`Delete “${name}” and the ${many(below, 'version')} after it?`, `删除「${name}」及其后的 ${below} 个版本？`, `刪除「${name}」及其後的 ${below} 個版本？`) : tr(`Delete “${name}”?`, `删除「${name}」？`, `刪除「${name}」？`)
  if (!(await confirm(text, tr('Delete', '删除', '刪除')))) return
  docs.remove(docId, v.id)
  send('deleted', { docId, versionId: v.id, name: v.name, count: below + 1 })
}

async function openDoc(pdf: string) {
  const at = await rootFor(pdf, settings.recents, docs.places)
  const root = await docs.rooted(at)
  const open = (fresh = false) => docs.open(root, relative(at, pdf), fresh)
  const doc = await open().catch(async (err) => {
    // 版本坏了，或以前存版本的移动硬盘不在时，可以先不要那些版本
    if (!(err instanceof Broken || (err instanceof Away && !settings.store)) || !(await confirm(err.message, tr('Open Without Them', '不带版本打开', '不帶版本打開')))) throw err
    if (err instanceof Broken) return open(true)
    const { [root]: _, ...homes } = settings.homes ?? {}
    const { [root]: __, ...left } = settings.left ?? {}
    await saveSettings({ homes, left })
    return open()
  })
  await saveSettings({ pdf: join(doc.root, doc.pdfPath), lastPdf: { ...settings.lastPdf, [doc.root]: doc.pdfPath }, ...housed(settings, doc.root, docs.home(doc.id), docs.behind(doc.id)) })
  return doc
}

const busy = () => new Error(tr('Wait until the current edits are done', '请等正在进行的修改完成', '請等正在進行的修改完成'))
const whenIdle = () => {
  if (docs.busy) throw busy()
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
  const was = settings.store
  const moved: [root: string, dir: string, behind: string[]][] = []
  // 搬的时候又打开过别的项目，也要记着
  const places = () => moved.reduce(({ homes, left }, m) => housed({ store, homes, left }, ...m), { homes: settings.homes, left: settings.left })
  // 先记下新的地方：搬到一半断了电，下次打开时接着搬
  await saveSettings({ store })
  try {
    await docs.relocate(docs.places, (...m) => moved.push(m))
  } catch (err) {
    // 已经搬过去的要记住在哪里
    await saveSettings({ store: was, ...places() })
    throw err
  }
  return saveSettings(places())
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
const QUIET = /^(pickMenu$|lookUp$|get|read|list|translate|captions$|macros$|checkSetup$|numbers$|sourceRects$|markSeen$|browse$|look$)/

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
  folderMenu: () => {
    const root = project()
    const name = root && basename(root)
    const away = archived()
    return popup<Folder | 'archive' | Removal>((done) => [
      { label: tr('Open Folder…', '打开文件夹…', '打開檔案夾…'), accelerator: 'Cmd+O', click: () => told(pickFolder().then(done)) },
      { type: 'separator' },
      ...settings.recents.filter((r) => existsSync(r)).map((r) => entry(r, done)),
      ...(away.length ? [{ label: tr('Archived', '已归档', '已封存'), submenu: away.map((r) => entry(r, done)) }] : []),
      ...(root
        ? [
            { type: 'separator' as const },
            { label: tr(`Archive “${name}”`, `归档“${name}”`, `封存「${name}」`), click: () => done('archive') },
            { label: tr(`Delete “${name}”…`, `删除“${name}”…`, `刪除「${name}」…`), click: () => done({ root, store: Store.all(root, docs.places)[0] ?? null }) }
          ]
        : [])
    ])
  },
  archivedMenu: () =>
    popup<Folder>((done) => {
      const away = archived()
      return away.length ? away.map((r) => entry(r, done)) : [{ label: tr('No archived projects', '没有归档的项目', '沒有封存的專案'), enabled: false }]
    }),
  openProject: openFolder,
  archiveProject: (root: string) => takeOut(root, [root, ...others(root)]),
  deleteProject,
  openDoc,
  pickPdfs: async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF', extensions: ['pdf'] }], defaultPath: project() ?? undefined, buttonLabel: tr('Open', '打开', '打開') })
    return r.canceled ? [] : r.filePaths
  },
  tabMenu: (path: string, several: boolean) =>
    popup<'close' | 'others'>((done) => [
      { label: commands().tabClose.label, click: () => done('close') },
      { label: tr('Close Other Tabs', '关闭其他标签页', '關閉其他標籤頁'), enabled: several, click: () => done('others') },
      { type: 'separator' },
      { label: commands().reveal.label, click: () => shell.showItemInFolder(path) }
    ]),
  closeWindow: () => win?.close(),
  lookUp: async (pdf: string) => {
    const root = await docs.rooted(await rootFor(pdf, settings.recents, docs.places))
    return Store.has(root, relative(root, pdf), docs.places) ? docs.open(root, relative(root, pdf)) : null
  },
  cite: (id, name, cite) => docs.cite(id, name, cite),
  readObject: (id: string, sha: string) => docs.object(id, sha),
  readSource: (id: string, v: string, f: string) => docs.source(id, v, f),
  captions: (id, v, spans) => docs.captions(id, v, spans),
  macros: (id, versionId) => docs.macros(id, versionId),
  setPlainText: (id: string, pdf: string, t: string) => docs.setPlainText(id, pdf, t),
  addAnnotation: (id, v, a, g) => docs.addAnnotation(id, v, a, g),
  updateAnnotation: (id, v, a, p, was, g) => docs.updateAnnotation(id, v, a, p, was, g),
  removeAnnotation: (id, v, a) => docs.removeAnnotation(id, v, a),
  saveGroup: (id, v, g, was) => docs.saveGroup(id, v, g, was),
  removeGroup: (id, v, g) => docs.removeGroup(id, v, g),
  stepNotes: (id, v, back) => docs.stepNotes(id, v, back),
  look: (id: string) => refresh(id),
  catchUp: (id: string) => docs.catchUp(id),
  submit: async (id, v, o, stay) => {
    await refresh(id)
    return docs.submit(id, v, o, stay)
  },
  retry: (id, v) => docs.retry(id, v),
  stop: (id, v) => docs.stop(id, v),
  revert: (id, v) => docs.revert(id, v),
  selectVersion: (id, v) => docs.select(id, v),
  renameVersion: (id, v, n) => docs.rename(id, v, n),
  versionMenu: (id: string, versionId: string) => {
    const doc = docs.get(id)
    const all = entire(doc.versions)
    const own = stepsOf(doc.versions).get(versionId)!
    const first = own[0].id
    const v = latest(doc, versionId)
    const merged = !!own[0].merged?.length
    const inside = !merged && rounds(all).some((r) => !r.at(-1)!.merged?.length && r.slice(1).some((x) => x.id === first))
    return popup<'rename'>((done) => [
      { ...item('rename'), label: tr('Rename', '重命名', '重新命名'), click: () => done('rename') },
      { ...item('export'), enabled: !!v?.pdf, click: () => told(exportPdf(id, versionId)) },
      { ...item('source'), enabled: writable(doc, v), click: () => told(writeBack(id, versionId)) },
      { ...item('sourceAs'), enabled: writable(doc, v), click: () => told(saveAs(id, versionId)) },
      ...(inside
        ? [{ label: tr('Start a New Group Here', '从这里另起一组', '從這裡另起群組'), click: () => docs.split(id, versionId, true) }]
        : joinable(all, first)
          ? [{ label: merged ? tr('Fold Merged Versions', '收起合并前的版本', '收起合併前的版本') : tr('Join the Group Above', '并入上一组', '併入上一個群組'), click: () => docs.split(id, versionId, false) }]
          : []),
      { type: 'separator' },
      { ...item('delete'), label: tr('Delete', '删除', '刪除'), enabled: !!own[0].parentId, click: () => told(deleteVersion(id, versionId)) }
    ])
  },
  deleteVersion,
  foldVersions: (id: string, ids: string[]) => docs.fold(id, ids),
  nameRound: (id: string, first: string, name: string) => docs.nameRound(id, first, name),
  roundMenu: (id: string, key: string) => {
    const doc = docs.get(id)
    const round = rounds(entire(doc.versions)).find((r) => keyOf(r) === key) ?? []
    const v = round.flatMap((x) => stepsOf(doc.versions).get(x.id)!).findLast((x) => x.status === 'ready')
    // 合并的一组只删合并的结果，合并前的各版放回列表
    const merged = round.at(-1)?.merged?.length ? shown(round.at(-1)!.name) : null
    return popup<'rename'>((done) => [
      { ...item('rename'), label: tr('Rename', '重命名', '重新命名'), click: () => done('rename') },
      { ...item('export'), enabled: !!v?.pdf, click: () => told(exportPdf(id, v!.id)) },
      { ...item('source'), enabled: writable(doc, v), click: () => told(writeBack(id, v!.id)) },
      { ...item('sourceAs'), enabled: writable(doc, v), click: () => told(saveAs(id, v!.id)) },
      { label: tr('Ungroup', '拆开', '取消群組'), click: () => docs.ungroup(id, key) },
      { type: 'separator' },
      { ...item('delete'), label: merged ? tr(`Delete ${merged}`, `删除${merged}`, `刪除${merged}`) : tr('Delete', '删除', '刪除'), click: () => told(deleteVersion(id, key)) }
    ])
  },
  restoreVersion: (id: string, versionId: string) => docs.restore(id, versionId),
  emptyTrash: async (id: string) => {
    if (await confirm(tr('Move these versions to the Trash?', '将这些版本移到废纸篓？', '將這些版本丟到垃圾桶？'), tr('Move to Trash', '移到废纸篓', '丟到垃圾桶'))) await docs.emptyTrash(id)
  },
  exportMenu: async (id: string, versionId: string) => {
    const doc = docs.get(id)
    const v = latest(doc, versionId)
    await popup<null>(() => [
      { ...item('export'), enabled: !!v?.pdf, click: () => told(exportPdf(id, versionId)) },
      { ...item('source'), enabled: writable(doc, v), click: () => told(writeBack(id, versionId)) },
      { ...item('sourceAs'), enabled: writable(doc, v), click: () => told(saveAs(id, versionId)) },
      { type: 'separator' },
      { ...item('reveal'), click: () => shell.showItemInFolder(join(doc.root, doc.pdfPath)) }
    ])
  },
  exportPdf,
  writeBack,
  saveAs,
  compare: (id: string, ids: string[]) => docs.compare(id, ids),
  mergeVersions: (id: string, ids: string[], note: string) => docs.merge(id, ids, note),
  settleMerge: (id: string, v: string, picks: Record<string, number>, note: string) => docs.settle(id, v, picks, note),
  choose: (id, v, c, i) => docs.choose(id, v, c, i),
  preview: (id, v, c, i) => docs.preview(id, v, c, i),
  markSeen: (id, v, c) => docs.markSeen(id, v, c),
  reroll: (id, v, c, n, note) => docs.reroll(id, v, c, n, note),
  numbers: (id, pdf) => docs.numbers(id, pdf),
  sourceRects: (id, v, f, s, e, size, pdf) => docs.sourceRects(id, v, f, s, e, size, pdf),
  setMain: (id, m) => docs.setMain(id, m),
  listTex: (id) => docs.listTex(id),
  setEngine: (id, e) => docs.setEngine(id, e),
  chatOpen: () => (project() ? chats.open(project()!) : null),
  chatSend: async (text: string, context: string | null) => {
    const root = project()!
    // Codex 会直接改文件，先把用户自己写的收成一个版本；中途补一句时，文件里是它改到一半的
    if (!chats.running(root)) await docs.pull()
    return chats.send(root, text, context)
  },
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
  finished: (saved: boolean) => finished(saved),
  setStore,
  pickMenu: (path: number[] | null) => picked(path),
  readingMenu: (now: Reading | null, into: string | null, from: string) =>
    popup<Reading | 'off' | { into: string }>((done) => {
      const tongues = Object.entries(NATIVES)
        .filter(([l]) => l.split('-')[0] !== from)
        .map(([l, [label]]): Item => ({ label, type: 'checkbox', checked: l === into, click: () => done({ into: l }) }))
      if (!into) return tongues
      // 快捷键在原文和上次用的那种之间来回
      const next = now ? 'off' : settings.reading ?? 'below'
      const row = (id: Reading | 'off', label: string): Item => ({ label, type: 'checkbox', checked: id === (now ?? 'off'), ...(id === next && { accelerator: item('translate').accelerator }), click: () => done(id) })
      return [
        row('off', tr('Original', '原文', '原文')),
        { type: 'separator' },
        row('below', tr('Translation Below', '译文在每段下方', '譯文在每段下方')),
        row('only', tr('Translation Only', '只看译文', '只看譯文')),
        row('beside', tr('Original and Translation', '原文与译文左右对照', '原文與譯文左右對照')),
        { type: 'separator' },
        { label: `${tr('Translate Into', '译成', '翻譯成')} ${NATIVES[into]?.[0] ?? into}`, submenu: tongues }
      ]
    }),
  translate: (language: string, passages: Passaged[]) => translator.translate(language, passages),
  translateText: (language: string, text: string, around: string) => translator.text(language, text, around),
  getUsage: () => usage(settings, docs.places, translations()),
  clearCache: () => (whenIdle(), clearCache()),
  clearTranslations: () => translator.clear(),
  readLogs: () => readLog(),
  showLogs: async () => void (await shell.openPath(await logFolder())),
  clearLogs: () => clearLog(),
  getSettings: () => settings,
  setSettings: async (patch: Partial<Settings>) => {
    const next = await saveSettings(patch)
    if ('name' in patch) docs.renamed()
    if ('theme' in patch) paint()
    if ('palette' in patch) win?.setBackgroundColor(backdrop())
    if ('language' in patch) setLanguage(next.language)
    if ('language' in patch) buildMenu()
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
  win.on('focus', () => void docs.check().then(() => send('command', 'look')))
  const own = win
  let saving: Promise<void> | null = null
  let saved = false
  // 正在关的时候又点了程序坞图标，还要用
  let wanted = false
  const back = () => (wanted = !!saving)
  app.on('activate', back)
  own.on('close', (e) => {
    if (saved || leaving()) return
    e.preventDefault()
    // 还在存的时候又点了一次，等的是同一次
    if (!quitting) saving ??= wrapUp().then(() => {
      saved = true
      if (!own.isDestroyed()) own.close()
    })
  })
  own.on('closed', () => {
    app.off('activate', back)
    win = null
    if (wanted && !quitting) createWindow()
  })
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
          command('tabNew'),
          command('chatNew'),
          { type: 'separator' },
          command('source'),
          command('sourceAs'),
          command('export'),
          command('reveal'),
          { type: 'separator' },
          command('rename'),
          command('delete'),
          { type: 'separator' },
          command('tabClose'),
          { role: 'close', label: tr('Close Window', '关闭窗口', '關閉視窗'), accelerator: 'Shift+Cmd+W' }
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
          command('translate'),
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
          command('slide'),
          { type: 'separator' },
          command('submit'),
          { type: 'separator' },
          command('reroll')
        ]
      },
      {
        label: tr('Go', '前往', '前往'),
        submenu: [command('tabBack'), command('tabNext'), { type: 'separator' }, command('changeBack'), command('changeNext'), { type: 'separator' }, command('versionBack'), command('versionNext')]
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
  settings = { ...settings, ...(await readSafely(settingsFile())) }
  settings.tabs = settings.tabs?.filter((t) => existsSync(t.path) && existsSync(t.root))
  setLanguage(settings.language)
  await startLog(LOGS).catch(() => {})
  log('app', 'start', { version: app.getVersion(), macOS: process.getSystemVersion(), arch: process.arch })
  if (!settings.me || !settings.name) await saveSettings({ me: settings.me ?? uid() + uid(), name: settings.name || (await fullName()) }).catch(() => {})
  if (OLD_STORES) await fillStores(OLD_STORES, join(app.getPath('userData'), 'stores'))
  paint()
  nativeTheme.on('updated', () => win?.setBackgroundColor(backdrop()))
  docs = new Docs(codex, app.getPath('userData'), () => settings, trash)
  translator = new Translator(codex, translations(), () => {
    const model = translatorOf(codex.state.models, settings)
    return { model, effort: docs.effort(model, 'low'), prompt: settings.translatePrompt }
  }, (t) => send('translated', t))
  docs.on('doc', (d) => send('doc', d))
  docs.on('progress', (list) => send('progress', list))
  docs.on('notice', (text) => send('notice', text))
  docs.on('look', () => send('command', 'look'))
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
      const note = (error?: string) => log('app', name, /^(chatAnswer|translate)/.test(name) ? args.slice(0, 1) : args, { ms: Date.now() - since, error })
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
  // 磁盘满过、断开过的，恢复以后就存下
  setInterval(() => void docs.flush(), 60000)
  if (process.env.ZHUPI_FEED || (app.isPackaged && !background)) updater.start()
  app.on('activate', () => BrowserWindow.getAllWindows().length || createWindow())
})

process.on('uncaughtExceptionMonitor', (err) => {
  log('app', 'crash', { stack: err.stack }, { error: message(err) })
  flushLog()
})
process.on('exit', flushLog)

app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit())

/** 退出前都写下来；写不成时问一声，腾出空间或接回硬盘就能再试。 */
async function finish() {
  const [left] = (await docs?.flush()) ?? []
  await saving.catch(() => {})
  if (!left || background) return
  // 问的时候不算没有反应
  quitting = Infinity
  const r = await dialog.showMessageBox({
    type: 'warning',
    message: tr(`Couldn’t save “${left}”`, `无法保存“${left}”`, `無法儲存「${left}」`),
    buttons: [tr('Try Again', '重试', '再試一次'), tr('Quit Anyway', '仍要退出', '仍要結束')],
    defaultId: 0,
    cancelId: 0
  })
  quitting = Date.now()
  if (r.response === 0) await finish()
}

/** 从什么时候开始退出的。 */
let quitting = 0
let ready = false
/** 可以走了：都存好了；或者等了很久，多半是硬盘没有反应，又按了一次。 */
const leaving = () => ready || (!!quitting && Date.now() - quitting > 8000)
app.on('before-quit', (e) => {
  codex.dispose()
  if (leaving()) return
  e.preventDefault()
  // 还在存的时候又按了一次，等的是同一次
  if (quitting) return
  quitting = Date.now()
  // 等这一次退出处理完再退出，否则窗口关了进程还在；下载好的新版在这时换上
  void wrapUp()
    .then(finish)
    .catch(() => {})
    .finally(() => setTimeout(() => ((ready = true), updater.swap(), app.quit())))
})
