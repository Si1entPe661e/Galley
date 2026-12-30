import type { Language } from './i18n'
import type { Macros } from './macros'
import type { CommandName } from './shortcuts'
/** 页面坐标统一用 0–1 的比例，原点在左上角。 */
export interface Rect {
  page: number
  x: number
  y: number
  w: number
  h: number
}

/** 文字上的标法与颜色。 */
export type Pen = 'highlight' | 'underline' | 'strike'
export type Ink = 'yellow' | 'red' | 'green' | 'blue' | 'purple' | 'pink' | 'orange' | 'gray'

/** 用 Galley 的人，按编号记在 Doc.people 里。改了名，以前做的也跟着换。 */
export interface Person {
  name: string
}

export interface Annotation {
  id: string
  /** 谁写的，是 people 里的编号；0.6.4 及以前的没有。Change、Group 和 Version 里的也是。 */
  author?: string
  /** 选中的文字、框出的一块，或贴在一点上的便签。 */
  kind: 'text' | 'area' | 'note'
  /** 未设置时为黄色高亮。 */
  pen?: Pen
  ink?: Ink
  /** 所选的文字；便签是附近的几行。 */
  quote: string
  /** 便签的第一个是它自己，第二个是旁边那一行。 */
  rects: Rect[]
  /** 便签在 quote 里的位置，以及是不是和那一行并排。 */
  spot?: { at: number; beside: boolean }
  /** 在上级 PDF 上勾画时的位置。 */
  parentRects?: Rect[]
  /** 所选内容所在的修改。 */
  changeIds?: string[]
  /** rects 对应的 PDF，重新编译后据此判断是否需要重新定位。 */
  pdf: string | null
  pageSize: [number, number]
  /** 批注在转过的页面或文字上时，反查 SyncTeX 用的一点：把页面转回去，从左上角往右、往下多少 bp。 */
  sourcePoint?: [number, number]
  image?: string
  comment: string
  draws: number
  createdAt: number
  submitted: boolean
}

/** 批注里用 @ 引用的别的论文，或者其中的一条批注。 */
export interface Cite {
  /** 那篇 PDF：在这篇的项目里的写相对路径，别处的写全。 */
  pdf: string
  /** 那篇的 Doc.id。 */
  doc: string
  /** 引用的那条批注，内容是引用时的；引用整篇的没有。 */
  note?: CitedNote
}

export interface CitedNote {
  id: string
  kind: Annotation['kind']
  pen?: Pen
  ink?: Ink
  page: number
  quote: string
  comment: string
  /** 所在的那一段。 */
  near?: string
  image?: string
  groups?: { name: string; comment: string }[]
}

export interface Change {
  id: string
  /** 谁让改的；在别处改好收进来的，是当时开着 Galley 的人。 */
  author?: string
  annotationIds: string[]
  file: string
  /** 在上级源码中的起始位置。 */
  offset: number
  original: string
  candidates: string[]
  /** -1 表示保留原文。 */
  chosen: number
  seen: boolean
  rolling: number
  /** 比较或合并时，各方案分别是哪些版本的文字；空表示合并时新写的。 */
  from?: string[][]
  /** 比较时，相对共同来源改动过这处的版本。 */
  by?: string[]
  /** 比较或合并时，沿用原来那处修改的批注。 */
  note?: string
  /** 合并时还没有决定用哪一种。 */
  conflict?: Conflict
}

/** 比较的结果，不存。 */
export interface Compared extends Change {
  /** 改过这处的人；不知道是谁的是 undefined。 */
  authors: (string | undefined)[]
}

/** 源码里的一段。 */
export interface Span {
  file: string
  start: number
  end: number
}

/** 一张表或图的标题；kind 是 table、figure、algorithm 一类，认不出时为空。 */
export interface Titled {
  tex: string
  kind: string
}

export interface Conflict {
  /** 共同来源的文字。 */
  base: string
  /** 只差正文空白的共用一个方案。指定版本时按它的原样写回。 */
  spacing?: Record<string, string>
  question?: string
  /** 已选好但还没有合并的方案。 */
  pick?: number
}

/** 对合并里各处冲突的答复：每一处选了第几个，另外写了什么。 */
export interface Answer {
  picks: Record<string, number>
  note: string
}

export interface Reply {
  /** 针对全文的为空。 */
  annotationId: string
  text: string
}

export type VersionStatus = 'ready' | 'writing' | 'compiling' | 'conflict' | 'failed'

/** 几条批注合在一起，可以有一条共同的批注。先建好、还没有批注的也算。 */
export interface Group {
  id: string
  author?: string
  /** 没有起名时用字母称呼。 */
  name: string
  letter: string
  /** 批注的 id。 */
  notes: string[]
  comment: string
}

export interface Version {
  id: string
  author?: string
  parentId: string | null
  /** 合并进来的其他版本；changes 相对 parentId 而言。 */
  merged?: string[]
  /** 接着上级在原地改的：和上级算同一个版本，见 steps.ts。 */
  stays?: boolean
  /** 恢复到了同一个版本里的哪一次。 */
  back?: string
  /** true 是从它另起一组，false 是并入上一组；没有选过时，连续的修改自动归成一组，合并的结果收起合并前的各版。 */
  starts?: boolean
  /** 以它称呼的那一组的名字，见 keyOf。 */
  round?: string
  name: string
  createdAt: number
  origin: 'import' | 'edit'
  status: VersionStatus
  error?: string
  /** 相对路径 → 内容哈希。 */
  sources: Record<string, string>
  pdf: string | null
  synctex: string | null
  /** 论文只排其中几章时，它的 PDF 里有哪些 TeX 文件；整篇都排的，或者还不知道时没有。 */
  inputs?: string[]
  /** PDF 上的编号，见 Numbers；0.7.4 及以前排的没有。 */
  numbers?: string
  building: boolean
  buildError?: string
  /** 上次编译太久被停掉，不自动再试。 */
  late?: boolean
  /** 还在修改时已经排好的。 */
  proofs?: Proof[]
  /** 上级源码本来就有的编译错误。 */
  knownErrors: string[]
  /** 已编译过的选择组合，切换时直接复用。 */
  builds: Record<string, Built>
  annotations: Annotation[]
  /** annotations 的分组。 */
  groups?: Group[]
  /** 批注与分组可以撤销、可以重做；只在应用打开期间有。 */
  undo?: boolean
  redo?: boolean
  /** 本版本由哪些批注产生。 */
  request: Annotation[]
  /** request 的分组。 */
  asked?: Group[]
  overall: string
  changes: Change[]
  replies: Reply[]
}

/** 编译一次的结果。 */
export interface Built {
  pdf: string | null
  synctex: string | null
  inputs?: string[]
  numbers?: string
  /** 编译时新出现的错误；有 PDF 也可能有。 */
  buildError?: string
}

/** 一份 PDF 上各个标签与文献的编号，内容是 TeX 写在 .aux 里的样子。 */
export interface Numbers {
  /** kind 是图、表还是定理，page 是在哪一页。 */
  refs: Record<string, { n: string; kind?: string; page?: string }>
  /** by 是作者的简称。 */
  cites: Record<string, { n: string; by?: string; year?: string }>
  /** PDF 是本来就有的，编号却是照源码另排一遍得来的，不一定对得上。 */
  rebuilt?: true
}

/** 还没有全部改完时，先排出来的一份。 */
export interface Proof {
  pdf: string
  synctex: string | null
  /** 用到了哪几处修改。 */
  ids: string[]
  /** 看得到哪几处；全文的都看得到，没有这一项。 */
  only?: string[]
}

/** 一个版本正在进行的修改或合并。 */
export interface Progress {
  doc: string
  version: string
  /** 开始的时间。 */
  since: number
  step: 'reading' | 'sending' | 'thinking' | 'writing' | 'retrying' | 'compiling'
  /** Codex 对当前思考的概括，不一定有。 */
  thought: string
  /** 批注的 id（合并时为差异的序号）→ 已经写出的文字。 */
  drafts: Record<string, string>
  done: number
  total: number
}

/** 一篇论文的记录，整个存成一个文件。改动这里和其中用到的类型之前，先看 docs/format.md。 */
export interface Doc {
  /** 写下它的格式，和至少认得哪一版格式才能打开；0.6.4 及以前的没有。 */
  format?: number
  needs?: number
  id: string
  root: string
  /** 相对 root 的 PDF 路径。 */
  pdfPath: string
  name: string
  main: string | null
  engine: Engine
  /** 各个版本编译时读到过的 TeX 文件，连同 \includeonly 没有排的几章；还没编译成功过时没有。 */
  inputs?: string[]
  /** 编译一次全文大约多少毫秒。 */
  pace?: number
  versions: Version[]
  /** 编号 → 做过标注或修改的人。 */
  people?: Record<string, Person>
  /** 每次运行的 Galley 存过几次，最近存的在最后；据此看出一份记录有没有见过另一份。 */
  saves?: { run: string; n: number; left?: true }[]
  current: string
  /** 与文件夹内容一致的版本。 */
  synced: string
  /** 上次用来更新源文件的版本；由它接着改的另起一组。 */
  wrote?: string
  /** 最近删除，新的在前。 */
  trash?: Trashed[]
  /** 批注里 @ 后面写的 → 引用的是什么。 */
  cites?: Record<string, Cite>
}

/** 最近删除保留的天数。 */
export const KEPT_DAYS = 30

/** 一次删掉的版本。 */
export interface Trashed {
  /** 第一个是选中删除的，其余是它后面的。 */
  versions: Version[]
  at: number
  /** 合并过它们的版本 → 删除前的 merged。 */
  links: Record<string, string[]>
  /** 其中与文件夹内容一致的。 */
  synced?: string
}

/** 刚移到最近删除的版本，和一起移过去的个数。 */
export interface Deletion {
  docId: string
  versionId: string
  name: string
  count: number
}

export const ENGINES = ['pdflatex', 'xelatex', 'lualatex'] as const
export type Engine = (typeof ENGINES)[number]

export type FileKind = 'folder' | 'pdf' | 'image' | 'table' | 'code' | 'text' | 'archive' | 'file'

export interface FileItem {
  name: string
  path: string
  kind: FileKind
}

/** 正在浏览的一层目录。 */
export interface Folder {
  path: string
  name: string
  parent: string | null
  items: FileItem[]
  /** 随文件夹一起打开的 PDF。 */
  open: string | null
  /** 所选的项目文件夹，也是 Codex 对话的工作目录。 */
  root: string
}

export type ChatItem =
  | { id: string; type: 'user' | 'text' | 'error'; text: string }
  | { id: string; type: 'step'; kind: 'command' | 'tool' | 'search'; title: string; detail: string; state: 'running' | 'done' | 'failed' }
  | { id: string; type: 'files'; files: { path: string; diff: string; added: number; removed: number }[]; state: 'running' | 'done' | 'failed' }

/** 需要用户决定的事。 */
export interface ChatRequest {
  id: string
  kind: 'command' | 'files' | 'permission' | 'tool' | 'trust' | 'question'
  text: string
  reason: string | null
  /** 可选择在本次对话中一直允许。 */
  session: boolean
  questions?: { id: string; text: string; options: string[]; secret: boolean }[]
}

export type ChatAnswer = 'allow' | 'session' | 'deny' | Record<string, string>
export type Trust = 'trusted' | 'untrusted'

export interface Chat {
  root: string
  name: string
  threadId: string | null
  items: ChatItem[]
  running: boolean
  requests: ChatRequest[]
}

export interface ChatThread {
  id: string
  title: string
  at: number
}

/** 整段对话，或其中更新的几条。 */
export type ChatUpdate = { chat: Chat } | { root: string; items: ChatItem[] }

export interface ModelInfo {
  id: string
  name: string
  /** 又快又便宜的，翻译用它。 */
  thrifty: boolean
  efforts: string[]
  defaultEffort: string
  isDefault: boolean
}

/** 弹出菜单里的一项，没有 label 的是分隔线。on 是有没有打勾，不分选没选的没有。 */
export interface MenuItem {
  label: string
  sub?: string
  keys?: string
  on?: boolean
  off?: boolean
  items?: MenuItem[]
}

export interface CodexState {
  status: 'starting' | 'missing' | 'signedOut' | 'ready' | 'error'
  email: string | null
  plan: string | null
  usage: { percent: number; minutes: number | null; resetsAt: number | null }[]
  models: ModelInfo[]
  error?: string
  signingIn: boolean
}

/** 上手时检查的几样。 */
export interface Setup {
  tex: { name: string | null; missing: string[] }
  /** 最近的项目文件夹能不能读写。 */
  folder: { name: string; access: 'write' | 'read' | 'none' } | null
}

export interface Settings {
  /** 这台电脑上的人：me 是编号，第一次打开时定下，以后不变；name 是随时可以改的用户名。 */
  me?: string
  name?: string
  /** 界面语言，未设置时为英文。 */
  language?: Language
  /** 母语，见 NATIVES；未设置时译成界面语言。 */
  native?: string
  /** 论文的语言 → 特意选过要译成哪种。改了母语就重新来。 */
  targets?: Record<string, string>
  /** 上次用的是哪一种译文。 */
  reading?: Reading
  /** 翻译用的模型，未设置时用便宜的那个。 */
  translator?: string
  /** 改过的提示词，整份换掉自带的，见 shared/prompts.ts。 */
  revisePrompt?: string
  rerollPrompt?: string
  planPrompt?: string
  mergePrompt?: string
  translatePrompt?: string
  /** 右侧的工具平时收着，鼠标到旁边才出现。 */
  hideTools?: boolean
  /** 颜色不在工具下面，用到时另外出现在旁边。 */
  inksAside?: boolean
  /** 外观，未设置时跟随系统。 */
  theme?: 'light' | 'dark'
  /** 配色。 */
  palette?: string
  /** PDF 纸张的颜色。 */
  paper?: string
  /** 版本存放在哪个文件夹，未设置时存在各个项目里。 */
  store?: string
  /** 项目文件夹 → 它的版本上次存在哪里。 */
  homes?: Record<string, string>
  /** 项目文件夹 → 还有哪几处没能搬过来。 */
  left?: Record<string, string[]>
  model: string | null
  effort: string
  /** 提交后留在本版；未设置时推进到新版本。 */
  stay?: boolean
  recents: string[]
  /** 归档了的项目文件夹，刚归档的在前。 */
  archived?: string[]
  /** 项目文件夹 → 上次打开的 PDF。 */
  lastPdf: Record<string, string>
  /** 上次浏览的目录与打开的 PDF。 */
  dir?: string
  pdf?: string
  /** 打开着的标签页。 */
  tabs?: Tab[]
  /** 项目文件夹 → 当前对话、是否信任其中的 Codex 设置。 */
  chats?: Record<string, string>
  trust?: Record<string, Trust>
  /** 拖动过的面板尺寸。 */
  layout?: Layout
  /** Galley 提示词，附在 Chat 的每段对话中；以及每段对话当前生效的是哪一份。 */
  prompt?: string
  prompted?: Record<string, string>
  /** 正在用示例论文练习时，那个文件夹。 */
  tour?: string
  /** 上次用的标法与颜色。 */
  pen?: Pen
  ink?: Ink
  /** 各篇论文写了还没有提交的整体要求。 */
  overall?: Record<string, string>
  /** 各个有冲突的合并里还没有交的答复。 */
  answers?: Record<string, Answer>
  /** 收起了推荐的 Skill。 */
  picksClosed?: boolean
}

/** 一个标签页。 */
export interface Tab {
  /** PDF 的路径。 */
  path: string
  /** 在哪个项目里打开的，切换过来时边栏也回到那里。 */
  root: string
}

/** 译文放在哪里：每段下面、换掉原文、原文旁边。 */
export type Reading = 'below' | 'only' | 'beside'

/** 要翻译的一段：各句连着给出，ask 是其中要译的几句。公式写成 ⟦1⟧，terms 是它们在页面上的文字。 */
export interface Passaged {
  sentences: string[]
  ask: number[]
  terms: string[][]
}

/** 译好的句子：原句与译文。 */
export interface Translated {
  language: string
  /** 照着哪份提示词译的。 */
  prompt: string
  pairs: [source: string, text: string][]
}

/** Codex 能用的 Skill。path 指向它的 SKILL.md。 */
export interface Skill {
  name: string
  description: string
  path: string
  scope: 'project' | 'user' | 'plugin' | 'system'
  enabled: boolean
}

/** 要删除的项目；store 是它的版本存在哪里，还没有时为空。 */
export interface Removal {
  root: string
  store: string | null
}

/** 应用自身的更新；manual 表示有新版，但这份应用不能替换自己。 */
export interface Update {
  current: string
  status: 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'manual' | 'failed'
  version?: string
  percent?: number
  error?: string
}

/** 各个项目的版本与缓存占用的空间，单位是字节。 */
export interface Usage {
  projects: { root: string; dir: string; size: number }[]
  cache: number
  /** 存下的译文。 */
  translations: number
  logs: number
}

export type LogArea = 'app' | 'codex' | 'tex'

export interface LogEntry {
  at: string
  area: LogArea
  what: string
  ms?: number
  error?: string
  data?: string
}

export interface Layout {
  sidebar?: number
  inspector?: number
  versions?: number
  chat?: [number, number]
}

export interface NewAnnotation extends Omit<Annotation, 'id' | 'author' | 'createdAt' | 'submitted' | 'image'> {
  imageData?: Uint8Array
}

/** 一条批注所在的组：打开时的，和现在的。 */
export interface Moved {
  was: string[]
  now: string[]
}

export interface Api {
  openFolderDialog(): Promise<Folder | null>
  /** 打开了一个项目；或者要归档、删除现在的这个。 */
  folderMenu(): Promise<Folder | 'archive' | Removal | null>
  archivedMenu(): Promise<Folder | null>
  openProject(root: string): Promise<Folder>
  /** 移出列表，返回接着打开的下一个；没有了为空。edits 时它的版本和批注也移到废纸篓。 */
  archiveProject(root: string): Promise<Folder | null>
  deleteProject(root: string, edits: boolean): Promise<Folder | null>
  restore(): Promise<Folder | null>
  checkSetup(): Promise<Setup>
  /** 打开系统设置里的文件夹权限。 */
  openPrivacy(): Promise<void>
  /** 打开示例论文；练到一半的接着练。 */
  startTour(): Promise<Folder>
  browse(path: string): Promise<Folder>
  openFile(path: string): Promise<void>
  showFile(path: string): Promise<void>
  fileMenu(path: string, kind: FileKind): Promise<'open' | null>
  openDoc(pdf: string): Promise<Doc>
  /** 选几个 PDF，在标签页里打开。 */
  pickPdfs(): Promise<string[]>
  tabMenu(path: string, several: boolean): Promise<'close' | 'others' | null>
  closeWindow(): Promise<void>
  /** 打开过的一篇，挑里面的批注来引用；没有打开过的为空，不留下记录。 */
  lookUp(pdf: string): Promise<Doc | null>
  /** 记下 @ 后面的 name 引用的是什么。 */
  cite(docId: string, name: string, cite: Cite): Promise<void>
  readObject(docId: string, sha: string): Promise<Uint8Array>
  readSource(docId: string, versionId: string, file: string): Promise<string>
  /** 这个版本的源码里，各处所在的表或图的标题，和全文的各个标题。 */
  captions(docId: string, versionId: string, spans: Span[]): Promise<{ of: (Titled | null)[]; all: Titled[] }>
  /** 论文自己定义的命令。 */
  macros(docId: string, versionId: string): Promise<Macros>
  setPlainText(docId: string, pdf: string, text: string): Promise<void>
  /** groups 是它正好属于的几组，不给时不变。 */
  addAnnotation(docId: string, versionId: string, a: NewAnnotation, groups?: string[]): Promise<string>
  /** was 是打开时的样子：之后在别处删掉了，或者两边都改了字的，另存一条。返回存在哪一条里。 */
  updateAnnotation(docId: string, versionId: string, id: string, patch: Partial<Annotation> & Pick<NewAnnotation, 'imageData'>, was?: Annotation, groups?: Moved): Promise<string>
  removeAnnotation(docId: string, versionId: string, id: string): Promise<void>
  /** id 为空时新建一组；was 是打开时的样子，只动改过的。 */
  saveGroup(docId: string, versionId: string, group: Omit<Group, 'id' | 'letter'> & { id: string | null }, was?: Group): Promise<void>
  removeGroup(docId: string, versionId: string, id: string): Promise<void>
  /** 撤销或重做一步批注与分组，note 是因此出现或改变的那条；没有可退的时为空。 */
  stepNotes(docId: string, versionId: string, back: boolean): Promise<{ note?: string } | null>
  /** 看看源文件有没有在别处改过，改过就收成一个版本。正看着的原来就是文件夹里的、现在不是了，返回 true。 */
  look(docId: string): Promise<boolean>
  /** 换到文件夹里现在的那一版，等着提交的批注跟过去。 */
  catchUp(docId: string): Promise<void>
  /** stay 时在原地改，不推进版本；versionId 不是它那个版本里最近一次的，仍然推进。 */
  submit(docId: string, versionId: string, overall: string, stay?: boolean): Promise<void>
  retry(docId: string, versionId: string): Promise<void>
  /** 停下正在改的，或撤回在原地没有改成的；批注回到待提交。刚好做完、没有收回的，答 false。 */
  stop(docId: string, versionId: string): Promise<boolean>
  /** 把一个版本恢复到其中的一次：在最后添上一样的一次，中间的都还在。 */
  revert(docId: string, versionId: string): Promise<void>
  selectVersion(docId: string, versionId: string): Promise<void>
  renameVersion(docId: string, versionId: string, name: string): Promise<void>
  versionMenu(docId: string, versionId: string): Promise<'rename' | null>
  /** 确认后移到最近删除。 */
  deleteVersion(docId: string, versionId: string): Promise<void>
  /** 把前后相接的几版折成一组。 */
  foldVersions(docId: string, versionIds: string[]): Promise<void>
  nameRound(docId: string, key: string, name: string): Promise<void>
  roundMenu(docId: string, key: string): Promise<'rename' | null>
  restoreVersion(docId: string, versionId: string): Promise<void>
  /** 确认后清空最近删除。 */
  emptyTrash(docId: string): Promise<void>
  exportMenu(docId: string, versionId: string): Promise<void>
  exportPdf(docId: string, versionId: string): Promise<void>
  /** 确认后用这个版本更新文件夹里的源文件。 */
  writeBack(docId: string, versionId: string): Promise<void>
  /** 问一个名字，把这个版本另存过去，原来的源文件不动。 */
  saveAs(docId: string, versionId: string): Promise<void>
  /** 其余版本与第一个版本逐处的差异。 */
  compare(docId: string, ids: string[]): Promise<Compared[]>
  /** 由 Codex 合并到第一个版本之上，note 为合并要求，可以为空。 */
  mergeVersions(docId: string, ids: string[], note: string): Promise<void>
  settleMerge(docId: string, versionId: string, picks: Record<string, number>, note: string): Promise<void>
  choose(docId: string, versionId: string, changeId: string, index: number): Promise<void>
  /** 在后台排出改选第 index 个方案的样子，不改变选择。 */
  preview(docId: string, versionId: string, changeId: string, index: number): Promise<void>
  markSeen(docId: string, versionId: string, changeId: string): Promise<void>
  reroll(docId: string, versionId: string, changeId: string, count: number, note: string): Promise<void>
  /** 一份 PDF 是由哪些 TeX 源码排的，和上面的编号。 */
  numbers(docId: string, pdf: string): Promise<{ texts: Record<string, string>; numbers: Numbers | null }>
  sourceRects(docId: string, versionId: string, file: string, start: number, end: number, size: [number, number], pdf: string): Promise<Rect[]>
  setMain(docId: string, main: string): Promise<void>
  listTex(docId: string): Promise<string[]>
  setEngine(docId: string, engine: Engine): Promise<void>
  chatOpen(): Promise<Chat | null>
  chatSend(text: string, context: string | null): Promise<void>
  chatStop(): Promise<void>
  chatNew(): Promise<void>
  chatMenu(): Promise<void>
  chatAnswer(id: string, answer: ChatAnswer): Promise<void>
  /** 打开回复里的链接；指向 PDF 时返回其路径。 */
  openLink(href: string): Promise<string | null>
  /** 当前项目里可用的；给出文档时，以论文所在的文件夹为准。 */
  listSkills(docId?: string): Promise<Skill[]>
  setSkill(path: string, enabled: boolean): Promise<void>
  /** 可以用 @ 引用的文件，相对于论文所在的文件夹。 */
  listFiles(docId: string): Promise<string[]>
  getCodex(): Promise<CodexState>
  signIn(): Promise<void>
  cancelSignIn(): Promise<void>
  signOut(): Promise<void>
  getSettings(): Promise<Settings>
  setSettings(patch: Partial<Settings>): Promise<Settings>
  /** 改变版本存放的地方：放在各个项目里，或选一个文件夹。 */
  setStore(where: 'project' | 'choose'): Promise<Settings>
  /** 主进程要弹出一个菜单；点了哪一项由 pickMenu 告诉它，没有选时为空。 */
  onMenu(fn: (items: MenuItem[]) => void): () => void
  pickMenu(path: number[] | null): Promise<void>
  /** 译文菜单：now 是现在的样子，选了原文时为 off。into 是现在译成哪种，为空时只问译成哪种；from 是原文的语言，不列在里面。 */
  readingMenu(now: Reading | null, into: string | null, from: string): Promise<Reading | 'off' | { into: string } | null>
  /** 翻译几段里的几句，译好的陆续由 onTranslated 送来，全部译完才返回。 */
  translate(language: string, passages: Passaged[]): Promise<void>
  /** 翻译选中的文字；around 是它所在的句子。 */
  translateText(language: string, text: string, around: string): Promise<string>
  onTranslated(fn: (t: Translated) => void): () => void
  getUsage(): Promise<Usage>
  clearCache(): Promise<void>
  clearTranslations(): Promise<void>
  readLogs(): Promise<LogEntry[]>
  showLogs(): Promise<void>
  clearLogs(): Promise<void>
  getUpdate(): Promise<Update>
  checkUpdate(): Promise<void>
  /** 换上新版并重新打开；不能替换自己时打开下载页。 */
  installUpdate(): Promise<void>
  onUpdate(fn: (u: Update) => void): () => void
  onDeleted(fn: (d: Deletion) => void): () => void
  /** 存不下来、换回了备份一类要告诉用户的事。 */
  onNotice(fn: (text: string) => void): () => void
  /** 窗口要关了，把正在写的存下；先答 finished(false)，存好了再答 finished(true)。 */
  onFinish(fn: () => void): () => void
  finished(saved: boolean): Promise<void>
  onDoc(fn: (doc: Doc) => void): () => void
  getProgress(): Promise<Progress[]>
  onProgress(fn: (list: Progress[]) => void): () => void
  onCodex(fn: (s: CodexState) => void): () => void
  onChat(fn: (u: ChatUpdate) => void): () => void
  onCommand(fn: (name: CommandName | 'chat-open' | 'look') => void): () => void
}
