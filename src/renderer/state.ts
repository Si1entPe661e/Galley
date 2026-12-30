import { contextual, inContext } from './context'
import { create } from 'zustand'
import { use } from './formula'
import { beside, numbered, series, shown, tr } from '../shared/i18n'
import { lineage } from '../shared/merge'
import { entire, stepsOf } from '../shared/steps'
import { type Row, called, keyOf, rounds, rowsOf } from '../shared/tree'
import type { Box } from './aim'
import { ownTongue, targetOf } from '../shared/language'
import { relaid } from '../shared/looks'
import { cutOf, dropped, fell } from './sound'
import { groupName, inOrder, openGroups } from '../shared/notes'
import { type Annotation, type Answer, type Api, type Change, type Chat, type ChatUpdate, type Cite, type CodexState, type Compared, type Deletion, type Doc, type Folder, type Group, type Ink, KEPT_DAYS, type Layout, type Pen, type Progress, type Reading, type Rect, type Removal, type Settings, type Tab, type Update, type Version } from '../shared/types'

declare global {
  interface Window {
    api: Api
  }
}

export type Mode = 'old' | 'new' | 'split'
export type Side = 'old' | 'new'

export type Tool = 'select' | Pen | 'area' | 'note'

/** 设置里的各页。 */
export type SettingsPage = 'general' | 'appearance' | 'codex' | 'prompts' | 'paper' | 'deleted' | 'storage' | 'logs'

/** 底部弹出的提示，可以带一个按钮。 */
export interface Toast {
  text: string
  action?: { label: string; run: () => void }
}

/** 划出来要译的一段，和它在窗口里的位置。 */
export interface Swept {
  text: string
  /** 连同前后的文字。 */
  around: string
  /** 是哪种语言，看不出来时为空字。 */
  tongue: string
  whole: Box
  /** 按钮和译文靠着哪里：左右是最后一行的。 */
  at: Box
  /** 滑动翻译划的，直接译。 */
  slid?: boolean
  /** 用框选框的。 */
  framed?: boolean
}

export interface Draft {
  id: string | null
  /** 打开时的样子；在别处又改过的，据此看出来。 */
  from?: Annotation
  side: Side
  kind: Annotation['kind']
  pen: Pen
  ink: Ink
  quote: string
  spot?: Annotation['spot']
  rects: Rect[]
  comment: string
  /** 所在的组，与打开时所在的组。 */
  groups: string[]
  was: string[]
}

export interface GroupDraft {
  id: string | null
  /** 打开时的样子。 */
  from?: Group
  name: string
  /** 组所在的版本。 */
  version: string
  notes: string[]
  comment: string
}

/** 正在比较的版本：各版本都与 ids[0] 相比，focus 是当前对着看的那个。 */
export interface Compare {
  ids: string[]
  focus: string
  changes: Compared[]
  /** 各版本的线型，增减版本时保持不变。 */
  lines: Record<string, number>
  /** 不是比较，而是把一组，或一个版本里的几次合起来看：是哪一组，或 onlyKey 写的哪个版本。 */
  whole?: string
}

export interface State {
  folder: Folder | null
  /** 点了还没到的那一处：文件、文件夹的路径，或版本列表里的一行。界面先动起来，内容在后台读。 */
  going: { kind: 'pdf' | 'folder' | 'version'; to: string } | null
  /** 页面已经显示出来的是哪一篇。 */
  shown: string | null
  tabs: Tab[]
  /** 看别的标签页时改好了、还没有回去看过的几篇。 */
  done: string[]
  /** 界面显示的文档；比较时，其中 focus 版本的修改换成了与 ids[0] 的差异。 */
  doc: Doc | null
  /** 实际的文档。 */
  saved: Doc | null
  compare: Compare | null
  /** 正在进行的修改与合并。 */
  progress: Progress[]
  /** 版本树里选中的版本，第一个是合并的基础。 */
  picked: string[]
  /** 版本列表里展开了的组。 */
  unfolded: string[]
  /** 正在看的版本改过几次，打开着历史。 */
  history: boolean
  codex: CodexState | null
  settings: Settings | null
  booted: boolean
  mode: Mode
  /** “修改后”显示重新排版、没有标记的结果。 */
  preview: boolean
  /** 译文放在哪里；没有打开翻译时为空。 */
  reading: Reading | null
  /** 打开翻译时看的是用自己的语言写的论文。 */
  outward: boolean
  /** doc 这一篇是用哪种语言写的，看不出来时 language 为空字；还没有看时为 null。 */
  tongue: { doc: string; language: string } | null
  tool: Tool
  /** 滑动翻译：用哪个工具划过去都是译出来看，不标。 */
  sliding: boolean
  /** 刚框出来要译的文字。 */
  swept: Swept | null
  /** 按住 ⌘，正在显示各个按钮的快捷键。 */
  hinting: boolean
  zoom: number | 'fit'
  /** 对照时两侧一起滚动。 */
  linked: boolean
  sidebar: boolean
  inspector: boolean
  tab: 'changes' | 'notes'
  sheet: 'settings' | 'skills' | 'shortcuts' | 'start' | 'remove' | null
  /** 问要不要删除的项目。 */
  removal: Removal | null
  /** 设置上次看的是哪一页。 */
  page: SettingsPage
  /** 正在改名的版本；组的写法见 roundKey。 */
  renaming: string | null
  draft: Draft | null
  open: { change: string; side: Side } | null
  hover: string | null
  /** 选中的批注，按删除键删掉。 */
  note: string | null
  /** 请求视图滚动到某处；n 递增以便重复触发。 */
  reveal: { kind: 'change' | 'note'; id: string; n: number } | null
  draws: number
  overall: string
  /** 正在挑选批注、写共同批注的一组。 */
  group: GroupDraft | null
  /** 新批注加入的组，沿用上一次选的。 */
  into: string[]
  toast: Toast | null
  update: Update | null
  chat: Chat | null
  chatOpen: boolean
  /** 收起期间有新的回复。 */
  chatNews: boolean
  /** 核对出了几次不一样、换了几次命令，据此重画。 */
  checked: number
}

export const useApp = create<State>(() => ({
  folder: null,
  going: null,
  shown: null,
  tabs: [],
  done: [],
  doc: null,
  saved: null,
  compare: null,
  progress: [],
  picked: [],
  unfolded: [],
  history: false,
  codex: null,
  settings: null,
  booted: false,
  mode: 'old',
  preview: false,
  reading: null,
  outward: false,
  tongue: null,
  tool: 'highlight',
  sliding: false,
  swept: null,
  hinting: false,
  zoom: 'fit',
  linked: true,
  sidebar: true,
  inspector: true,
  tab: 'changes',
  sheet: null,
  removal: null,
  page: 'general',
  renaming: null,
  draft: null,
  open: null,
  hover: null,
  note: null,
  reveal: null,
  draws: 1,
  overall: '',
  group: null,
  into: [],
  toast: null,
  update: null,
  chat: null,
  chatOpen: false,
  chatNews: false,
  checked: 0
}))

export const set = useApp.setState
export const get = useApp.getState

let toastTimer = 0
export function toast(text: string, action?: Toast['action']) {
  clearTimeout(toastTimer)
  set({ toast: { text, action } })
  toastTimer = window.setTimeout(() => set({ toast: null }), action ? 8000 : 4000)
}

/** 删除版本以后：说明去了哪里，可以马上撤销。 */
export function deleted({ docId, versionId, name, count }: Deletion) {
  const one = tr(`“${shown(name)}”`, `「${shown(name)}」`, `「${shown(name)}」`)
  const what = count > 1 ? tr(`${one} and ${count - 1} more`, `${one}等 ${count} 个版本`, `${one}等 ${count} 個版本`) : one
  toast(tr(`${what} moved to Recently Deleted for ${KEPT_DAYS} days`, `${what}已移到最近删除，保留 ${KEPT_DAYS} 天`, `${what}已移到「最近刪除」，保留 ${KEPT_DAYS} 天`), {
    label: tr('Undo', '撤销', '還原'),
    run: () => void attempt(window.api.restoreVersion(docId, versionId))
  })
}

/** 把正在写的批注存下，由批注框给出；没有存下时答 false。saving 是正在存的几条；hurry 是窗口要关了，还没有画好的图不再等。 */
export const drafting = { commit: async () => true, saving: new Set<Promise<unknown>>(), hurry: () => {} }

/** 换论文时写到一半的组，回来还在。 */
const unsent = new Map<string, GroupDraft | null>()

/** 换论文时各篇看的是什么，回来还那样；of 是那时的版本，之后有了新的就从新的看起。 */
const views = new Map<string, Pick<State, 'mode' | 'preview' | 'tab'> & { of: string }>()
const gist = (doc: Doc) => `${doc.current} ${versionOf(doc)?.status}`

/** 各篇论文还没有提交的整体要求、各个合并里还没有交的答复，边写边存在这台电脑上，退出以后还在。 */
const words: { overall?: Record<string, string>; answers?: Record<string, Answer> } = {}
let late: ReturnType<typeof setTimeout> | undefined
const wordsOf = (id: string) => (words.overall ??= get().settings?.overall ?? {})[id] ?? ''
export const answerOf = (id: string): Answer | undefined => (words.answers ??= get().settings?.answers ?? {})[id]
/** 换掉其中一项；没有写什么的不留。 */
const kept = <T>(id: string, { [id]: _, ...rest }: Record<string, T>, now?: T | ''): Record<string, T> => (now ? { ...rest, [id]: now } : rest)
const soon = () => (clearTimeout(late), (late = setTimeout(saveWords, 500)))
function keepWords(id: string, text: string) {
  if (wordsOf(id) === text) return
  words.overall = kept(id, words.overall!, text.trim() && text)
  soon()
}
export function keepAnswer(id: string, now?: Answer) {
  if (!answerOf(id) && !now) return
  words.answers = kept(id, words.answers!, now && (now.note.trim() || Object.keys(now.picks).length) ? now : undefined)
  soon()
}
export async function saveWords() {
  if (!late) return
  clearTimeout(late)
  late = undefined
  await attempt(window.api.setSettings(words))
}

export const attempt = async <T>(p: Promise<T>): Promise<T | undefined> => {
  try {
    return await p
  } catch (e) {
    toast(e instanceof Error ? e.message.replace(/^Error invoking.*?: /, '') : String(e))
  }
}

/** 正在滑动翻译。比较时没有工具条，也就没有它。 */
export const slidingOf = (s: State) => s.sliding && !comparisonOf(s)

const isPen = (t: Tool): t is Pen => t !== 'select' && t !== 'area' && t !== 'note'
const remember = (patch: Partial<Settings>) => void attempt(window.api.setSettings(patch)).then((settings) => settings && set({ settings }))

/** 换工具；正在写批注时，同时改这一条的标法。改已有的批注时不影响下一条。 */
export function setTool(tool: Tool) {
  const { draft } = get()
  if (draft?.kind === 'text' && isPen(tool)) set({ draft: { ...draft, pen: tool } })
  if (draft?.id) return
  set({ tool })
  if (isPen(tool)) remember({ pen: tool })
}

export function setInk(ink: Ink) {
  const { draft, settings } = get()
  if (draft) set({ draft: { ...draft, ink } })
  if (draft?.id || !settings) return
  set({ settings: { ...settings, ink } })
  remember({ ink })
}

/** 点开一条批注来改时，框里的内容。 */
export function editing(v: Version, a: Annotation): Pick<Draft, 'id' | 'from' | 'pen' | 'ink' | 'comment' | 'groups' | 'was'> {
  const groups = openGroups(v).filter((g) => g.notes.includes(a.id)).map((g) => g.id)
  return { id: a.id, from: a, pen: a.pen ?? 'highlight', ink: a.ink ?? 'yellow', comment: a.comment, groups, was: groups }
}

/** 只是删掉，没有别的要求；提交过的，存下以后仍在原来的组里。 */
export const cutting = (d: Draft, v = versionOf(get().doc)): boolean =>
  d.pen === 'strike' && !d.comment.trim() && !v?.groups?.some((g) => g.comment && (d.groups.includes(g.id) || (d.from && g.notes.includes(d.from.id) && !d.was.includes(g.id))))

/** 这一条要几个方案：删掉只有一种删法，不用也不改上次选的数。 */
export const drawsOf = (d: Draft) => (cutting(d) ? 1 : get().draws)

/** 打开已有的一条，接着上次选的数。 */
export const reopened = (v: Version, draft: Draft, { draws }: Annotation): Partial<State> => ({ draft, ...(!cutting(draft, v) && { draws }) })

/** 正在写的这条和打开时不一样；新的要写了字、是删除线，或特意选了组。 */
export function changed(d: Draft): boolean {
  const old = d.from
  const same = old ? old.comment === d.comment.trim() && (cutting(d) || old.draws === get().draws) && (old.pen ?? 'highlight') === d.pen && (old.ink ?? 'yellow') === d.ink : !d.comment.trim() && d.pen !== 'strike'
  return !same || d.groups.join() !== d.was.join()
}

/** 新批注的标法、颜色与所在的组。 */
export const penNow = (): Pick<Draft, 'pen' | 'ink' | 'groups' | 'was'> => {
  const { tool, settings, doc, into } = get()
  const v = versionOf(doc)
  const groups = v ? openGroups(v).map((g) => g.id).filter((id) => into.includes(id)) : []
  return { pen: isPen(tool) ? tool : 'highlight', ink: settings?.ink ?? 'yellow', groups, was: groups }
}

/** 右侧列出的批注，先后也一样。 */
export const notesOf = (doc: Doc, v: Version): Annotation[] => (comparable(doc, v) && v.status !== 'ready' ? v.request : inOrder(v.annotations))

/** 批注的序号，与右侧列表一致。 */
export const numbersOf = (doc: Doc, v: Version): Map<string, number> => new Map(notesOf(doc, v).map((a, i) => [a.id, i + 1]))

const NEXT_THEME = { auto: 'dark', dark: 'light', light: undefined } as const

/** 改设置，界面随即更新。 */
export async function save(patch: Partial<Settings>) {
  const settings = await attempt(window.api.setSettings(patch))
  if (settings) set({ settings })
}

/** 依次切换自动、深色、浅色。 */
export const cycleTheme = () => save({ theme: NEXT_THEME[get().settings?.theme ?? 'auto'] })

/** 切换预览；只看修改前时转到修改后。 */
export function view(mode: Mode) {
  const { doc, mode: now, preview } = get()
  const v = versionOf(doc)
  if (!comparable(doc, v) || !viewable(v)) return
  void drafting.commit()
  set({ mode, preview: mode !== 'old' && mode !== now && preview, open: null, draft: null })
}

export function togglePreview() {
  const { doc, mode, preview } = get()
  const v = versionOf(doc)
  if (!comparable(doc, v) || !viewable(v)) return
  const on = mode === 'old' || !preview
  void drafting.commit()
  set({ preview: on, mode: mode === 'old' ? 'new' : mode, open: null, draft: null })
}

/** 现在看的是修改前、修改后，还是两边对照。 */
export function modeOf({ doc, mode }: Pick<State, 'doc' | 'mode'>): Mode {
  const v = versionOf(doc)
  return !comparable(doc, v) ? 'new' : viewable(v) ? mode : 'old'
}

/** 这篇是用哪种语言写的，看不出来时为空字；还没有看时为 null。 */
export const writtenIn = (s: Pick<State, 'doc' | 'tongue'>): string | null => (s.doc && s.tongue?.doc === s.doc.id ? s.tongue.language : null)

/** 这篇译成哪种语言；得先问的、还没有看是用什么写的，为 null。 */
export function intoOf(s: Pick<State, 'doc' | 'tongue' | 'settings'>): string | null {
  const from = writtenIn(s)
  return from === null || !s.settings ? null : targetOf(from, s.settings)
}

/** 记下 from 写的译成哪种，以后的论文也照这样。 */
export function aim(from: string, into: string) {
  const settings = get().settings!
  const targets = { ...settings.targets, [from]: into }
  set({ settings: { ...settings, targets } })
  remember({ targets })
}

/** 问 from 写的译成哪种；没有选时为空。 */
export async function askInto(from: string): Promise<string | null> {
  const picked = await window.api.readingMenu(null, null, from)
  if (!picked || typeof picked === 'string') return null
  aim(from, picked.into)
  return picked.into
}

const outward = (s: Pick<State, 'doc' | 'tongue' | 'settings'>) => writtenIn(s) === ownTongue(s.settings!)

/** 译文现在放在哪里。两边已经是两个版本时没有地方放在旁边，放到每段下面。读外文时打开的翻译，换到用自己的语言写的论文不跟着译，反过来也是。 */
export function readingOf(s: Pick<State, 'doc' | 'mode' | 'reading' | 'outward' | 'tongue' | 'settings'>): Reading | null {
  if (!s.reading || !intoOf(s) || outward(s) !== s.outward) return null
  return s.reading === 'beside' && modeOf(s) === 'split' ? 'below' : s.reading
}

/** 这一侧是修改前还是修改后；原文与译文并排时两侧是同一版。 */
export const contentOf = (side: Side): Side => {
  const mode = modeOf(get())
  return mode === 'split' ? side : mode
}

/** 换一种译文，或只看原文。 */
export function read(form: Reading | null) {
  const s = get()
  // 对照两版时退成了别的一种，再选原来那种也算换
  if (!s.settings || (form === s.reading && form === readingOf(s))) return
  void drafting.commit()
  set({ reading: form, outward: outward(s), open: null, draft: null, ...(form === 'beside' && modeOf(s) === 'split' && { mode: 'new' as Mode }) })
  if (form && form !== s.settings.reading) remember({ reading: form })
}

/** 换成译成 into；没有在看译文的，打开上次用的那种。 */
export function readInto(into: string) {
  aim(get().tongue!.language, into)
  if (!readingOf(get())) read(get().settings!.reading ?? 'below')
}

/** 在原文和上次用的译文之间来回。 */
export const toggleReading = () => read(readingOf(get()) ? null : (get().settings?.reading ?? 'below'))

/** 正在比较的几个版本；合起来看一组不算。 */
export const comparisonOf = (s: State): Compare | null => (s.compare?.whole ? null : s.compare)

export const versionOf = (doc: Doc | null, id?: string | null): Version | undefined =>
  doc?.versions.find((v) => v.id === (id === undefined ? doc.current : id))

export const comparable = (doc: Doc | null, v?: Version): boolean => !!doc && !!v?.parentId && (v.origin === 'edit' || v.changes.length > 0)

/** 还在修改，但已经有改好的几处可以看。 */
export const partway = (v?: Version): boolean => !!v && (v.status === 'writing' || v.status === 'compiling') && !v.merged && v.changes.length > 0

/** 可以看修改前后。 */
export const viewable = (v?: Version): boolean => v?.status === 'ready' || partway(v)

const proofs = new WeakMap<Version, Version>()

/** 还在修改时，后台最近排好的全文，只含排它时已有的几处。 */
export function proofed(v: Version): Version {
  if (!partway(v)) return v
  let hit = proofs.get(v)
  if (!hit) {
    const p = v.proofs?.findLast((x) => !x.only)
    proofs.set(v, (hit = p ? { ...v, pdf: p.pdf, synctex: p.synctex, changes: v.changes.filter((c) => p.ids.includes(c.id)) } : { ...v, changes: [] }))
  }
  return hit
}

const laid = new WeakMap<Change[], boolean>()

/** “修改后”直接看重新排好的 PDF，不沿用旧稿的版面。 */
export function laidOut(doc: Doc, v: Version): boolean {
  if (comparisonOf(get()) || !comparable(doc, v) || !viewable(v)) return false
  const { pdf, changes } = proofed(v)
  if (!pdf || !doc.main) return false
  // 恢复来的就是当时那份，不照刚才的版面拼
  if (v.back) return true
  if (fell(pdf)) return true
  if (!laid.has(changes)) laid.set(changes, relaid(changes))
  return laid.get(changes)!
}

/** 没有自己 PDF 的版本沿用最近上级的 PDF，之后的几次（over，从早到晚）以覆盖文字呈现。 */
export function basis(doc: Doc, v: Version): { version: Version; pdf: string | null; over: Version[] } {
  const over: Version[] = []
  let cur: Version | undefined = v
  while (cur && !cur.pdf) {
    over.unshift(cur)
    cur = versionOf(doc, cur.parentId)
  }
  return { version: cur ?? v, pdf: cur?.pdf ?? null, over }
}

// 用示例论文上手

export type TourStep = 'mark' | 'say' | 'more' | 'draw' | 'ask' | 'submit' | 'work' | 'failed' | 'review' | 'pick' | 'done'

/** 示例论文里等着人来改的两句：一句有语法错误，一句太啰嗦，正好多要几种写法。 */
export const FLAWED = 'This paper look at what happens to the housing prices when a new runway is opened.'
export const WORDY = 'A lot of people live near airports, and these people are exposed to noise, and the noise is something that many researchers have been looking at for a long time in the literature'
/** 练习里要几种写法。 */
export const DEALT = 3

/** 走到了哪一步，由论文现在的样子决定，所以中途退出也能接上。 */
export function tourStep({ doc, settings, draft, draws, compare, open }: State): TourStep | null {
  const v = versionOf(doc)
  if (!doc || !v || compare || !settings?.tour || doc.root !== settings.tour) return null
  if (!v.parentId) {
    const notes = pendingOf(v)
    if (draft && !draft.id) return !notes.length ? 'say' : notes.length > 1 || draws >= DEALT || cutting(draft) ? 'ask' : 'draw'
    return !notes.length ? 'mark' : notes.length > 1 || notes.some((a) => a.quote?.includes('A lot of people')) ? 'submit' : 'more'
  }
  if (draft && !draft.id) return 'ask'
  if (v.status !== 'ready') return v.status === 'failed' ? 'failed' : 'work'
  // 有几种写法的那处要去挑：换了一种，或者看过以后关上，就算挑好了
  const dealt = v.changes.find((c) => c.candidates.length > 1)
  if (dealt && open?.change === dealt.id && !dealt.chosen) return 'pick'
  return (dealt ? dealt.seen : v.changes.some((c) => c.seen)) ? 'done' : 'review'
}

export async function startTour() {
  set({ sheet: null, inspector: true })
  await useFolder(window.api.startTour())
  set({ settings: await window.api.getSettings(), ...(!isPen(get().tool) ? { tool: 'highlight' as Tool } : {}) })
}

export const endTour = () => save({ tour: undefined })

let browsing = 0
let opening = 0
let trips = 0

/** 去一处要等的地方：先记下要去哪里，做完再清掉。 */
async function travel(kind: NonNullable<State['going']>['kind'], to: string, work: () => Promise<unknown>) {
  const n = ++trips
  set({ going: { kind, to } })
  try {
    await work()
  } finally {
    if (n === trips) set({ going: null })
  }
}

/** 作用在当前版本上的事：正在换论文或换版本时，等换好了再做，不然会做在原来那一版上。 */
export function settled(run: () => void) {
  const there = ({ going }: State) => !going || going.kind === 'folder'
  if (there(get())) return run()
  const off = useApp.subscribe((s) => {
    if (!there(s)) return
    off()
    // 让界面先换过去
    setTimeout(run)
  })
}

let moving: { id: string; done: Promise<unknown> } | null = null

/** 把当前版本换成这一个。上一次还没换完时，按它要去的版本算，来回点最后停在后点的那个。 */
async function moveTo(docId: string, id: string) {
  if ((moving?.id ?? get().saved?.current) !== id) {
    const now = { id, done: attempt(window.api.selectVersion(docId, id)) }
    moving = now
    await now.done
    if (moving === now) moving = null
  } else await moving?.done
  await receiving
}

export async function useFolder(p: Promise<Folder | null>) {
  const n = ++browsing
  const folder = await attempt(p)
  if (!folder || n !== browsing) return
  const moved = get().folder?.root !== folder.root
  set({ folder, ...(moved ? { chat: null, chatNews: false } : {}) })
  if (moved && get().chatOpen) void openChat()
  const before = get().doc
  if (folder.open) await openPdfEntry(folder.open)
  // 新的文件夹里没有打开成的，不留着原来那个文件夹里的论文
  const { doc, going } = get()
  if (moved && n === browsing && doc && doc.id === before?.id && going?.kind !== 'pdf' && !`${doc.root}/${doc.pdfPath}`.startsWith(`${folder.root}/`)) show(null)
}

const titled = (root: string) => root.split('/').at(-1)!

/** 项目移出了列表：它的标签页都关上，换到下一个；一个也没有了，回到开始的样子。 */
async function moveOn(root: string, next: Folder | null) {
  set({ settings: await window.api.getSettings() })
  keepTabs(next ? get().tabs.filter((t) => t.root !== root) : [])
  if (next) return useFolder(Promise.resolve(next))
  browsing++
  opening++
  show(null)
  set({ folder: null, chat: null, chatNews: false, chatOpen: false })
}

/** 项目菜单：打开另一个，或者归档、删除现在的这个。 */
export async function projects() {
  const picked = await attempt(window.api.folderMenu())
  if (!picked) return
  if (picked === 'archive') return archive(get().folder!.root)
  if ('store' in picked) return set({ sheet: 'remove', removal: picked })
  await useFolder(Promise.resolve(picked))
}

async function archive(root: string) {
  const next = await attempt(window.api.archiveProject(root))
  if (next === undefined) return
  const { tabs } = get()
  await moveOn(root, next)
  toast(tr(`“${titled(root)}” archived`, `“${titled(root)}”已归档`, `「${titled(root)}」已封存`), {
    label: tr('Undo', '撤销', '還原'),
    run: () => {
      keepTabs([...tabs, ...get().tabs.filter((t) => !tabs.some((x) => x.path === t.path))])
      void useFolder(window.api.openProject(root))
    }
  })
}

/** 删除项目；edits 时版本和批注也不留。没删成时还问着。 */
export async function removeProject(root: string, edits: boolean) {
  // 没删成时，正在写的还在
  if (!(await drafting.commit())) return
  await saveGroup()
  const next = await attempt(window.api.deleteProject(root, edits))
  if (next === undefined) return
  set({ sheet: null })
  if (edits && get().doc?.root === root) show(null)
  await moveOn(root, next)
  if (edits) toast(tr(`Versions and comments of “${titled(root)}” moved to the Trash`, `“${titled(root)}”的版本和批注已移到废纸篓`, `「${titled(root)}」的版本和註解已丟到垃圾桶`))
}

/** 进入一层目录，不影响正在看的 PDF。 */
export const browse = (path: string) => travel('folder', path, () => useFolder(window.api.browse(path)))

/** 回到窗口时重新读取当前目录。 */
export async function refresh() {
  const { folder } = get()
  if (!folder) return
  const next = await window.api.browse(folder.path).catch(() => null)
  if (next && get().folder === folder) set({ folder: next })
}

/** 光标在哪个输入框里。 */
export const field = () => document.activeElement?.closest<HTMLElement>('input, textarea, select') ?? null

/** 正写着、按着、比较着什么，这时换掉页面会打断。 */
const engaged = () => {
  const { draft, group } = get()
  return !!(draft || group || comparisonOf(get()) || field() || document.querySelector(':active'))
}

/** 回到窗口：正看着的论文在别处改过的收进来，换过去看。收的时候开始写什么了就先不换，下次回来或者提交时再换。 */
export async function look() {
  const { doc } = get()
  if (doc && (await window.api.look(doc.id).catch(() => false)) && get().doc?.id === doc.id && !engaged()) await window.api.catchUp(doc.id).catch(() => {})
}

export const openPdfEntry = (path: string) =>
  travel('pdf', path, async () => {
    const n = ++opening
    const [doc, kept] = await Promise.all([attempt(window.api.openDoc(path)), drafting.commit()])
    if (!doc || !kept || n !== opening) return
    const [view] = await Promise.all([contextual(doc), commands(doc)])
    if (n === opening) show(view)
  })

// 标签页

export const pathOf = (doc: Doc) => `${doc.root}/${doc.pdfPath}`

function keepTabs(tabs: Tab[]) {
  set({ tabs })
  void attempt(window.api.setSettings({ tabs }))
}

/** 现在在哪一页；点了还没换过去的，算已经在那里。 */
export const tabNow = ({ going, doc }: Pick<State, 'going' | 'doc'>) => (going?.kind === 'pdf' ? going.to : doc && pathOf(doc))

/** 哪一页是哪一篇，打开过的才知道。 */
export const docAt = new Map<string, string>()

/** 正在换去别的项目；一个换完再换下一个，后台和窗口里才不会停在两个项目上。 */
let crossing: Promise<unknown> | null = null

/** 换到一页；是在别的项目里打开的，边栏也回到那个项目。 */
export function goTab({ path, root }: Tab) {
  if (!crossing && root === get().folder?.root) return openPdfEntry(path)
  const opened = (crossing ?? Promise.resolve()).then(() => window.api.openProject(root))
  const mine = (crossing = opened.catch(() => {}))
  return travel('pdf', path, () => useFolder(opened.then((folder) => ({ ...folder, open: path })))).finally(() => crossing === mine && (crossing = null))
}

/** 开着不止一页，或者那一页现在没有在看，才列出来。 */
export const tabbed = ({ folder, tabs, doc, booted }: State) => !!folder && tabs.length > (doc || !booted ? 1 : 0)

/** 往后或往前换一页，到头了从另一头接着。 */
export function stepTab(by: 1 | -1) {
  const { tabs } = get()
  const i = tabs.findIndex((t) => t.path === tabNow(get()))
  const next = tabs[(Math.max(i, by > 0 ? -1 : 0) + by + tabs.length) % tabs.length]
  if (next && tabs.length > (i < 0 ? 0 : 1)) void goTab(next)
}

/** 关上一页；正看着的换到旁边那页，写到一半的没能存下时不关。 */
export async function closeTab(path: string) {
  const { tabs } = get()
  const i = tabs.findIndex((t) => t.path === path)
  if (i < 0 || tabs.length < 2) return
  if (path === tabNow(get())) {
    await goTab(tabs[i + 1] ?? tabs[i - 1])
    const { doc } = get()
    if (doc && pathOf(doc) === path) return
  }
  keepTabs(get().tabs.filter((t) => t.path !== path))
}

/** 只留下这一页。 */
export async function closeOthers(path: string) {
  const tab = get().tabs.find((t) => t.path === path)
  if (!tab) return
  if (path !== tabNow(get())) await goTab(tab)
  const { doc } = get()
  if (doc && pathOf(doc) === path) keepTabs([tab])
}

/** 选几个 PDF 打开，各在一页。 */
export async function openPdfs() {
  const paths = await attempt(window.api.pickPdfs())
  if (!paths?.length) return
  // 还没有项目时，第一个所在的文件夹就是
  if (!get().folder) await useFolder(window.api.openProject(paths[0].slice(0, paths[0].lastIndexOf('/'))).then((folder) => ({ ...folder, open: paths[0] })))
  if (!get().folder) return
  for (const path of paths) await openPdfEntry(path)
}

/** 去看引用的那一篇，引用的是批注时翻到那里。 */
export async function goCite({ pdf, note }: Cite) {
  const { saved } = get()
  if (!saved) return
  await openPdfEntry(pdf.startsWith('/') ? pdf : `${saved.root}/${pdf}`)
  const { doc } = get()
  if (!doc || !note || !versionOf(doc)?.annotations.some((a) => a.id === note.id)) return
  set({ tab: 'notes' })
  // 页面画出来了才翻得过去
  if (get().shown === doc.id) return revealNote(note.id)
  const off = useApp.subscribe((s) => {
    if (s.saved?.id === doc.id && s.shown !== doc.id) return
    off()
    if (s.saved?.id === doc.id) setTimeout(() => revealNote(note.id))
  })
}

export function receiveProgress(progress: Progress[]) {
  const { progress: was, done, saved } = get()
  const over = was.filter((p) => !progress.some((q) => q.version === p.version)).map((p) => p.doc)
  set({ progress, ...(over.length && { done: [...new Set([...done, ...over])].filter((id) => id !== saved?.id) }) })
}

let commanded = ''
/** 读出论文自己定义的命令，显示公式时要用。 */
async function commands(doc: Doc) {
  const v = versionOf(doc)
  if (!v) return
  const key = [doc.id, v, versionOf(doc, v.parentId)].map((x) => (typeof x === 'object' ? Object.values(x.sources).join() : x)).join('\n')
  if (key === commanded) return
  commanded = key
  const own = await window.api.macros(doc.id, v.id).catch(() => ({}))
  if (commanded !== key) return
  use(own)
  // 已经写出来的字也换过来
  set((s) => ({ checked: s.checked + 1 }))
}

/** 换成另一篇论文；为空时关掉正在看的。 */
export function show(doc: Doc | null) {
  receiving = undefined
  void drafting.commit()
  if (doc) void commands(doc)
  const { saved, group, folder, tabs, done } = get()
  if (saved) {
    unsent.set(saved.id, group)
    const { mode, preview, tab } = get()
    views.set(saved.id, { of: gist(saved), mode, preview, tab })
  }
  comparing++
  const was = doc && doc.id !== saved?.id && views.get(doc.id)
  set({ doc, saved: doc, compare: null, picked: [], unfolded: [], history: false, draft: null, open: null, note: null, reveal: null, overall: doc ? wordsOf(doc.id) : '', group: (doc && unsent.get(doc.id)) ?? null, into: [], renaming: null, ...(doc && fresh(doc)), ...(was && was.of === gist(doc!) && { mode: was.mode, preview: was.preview, tab: was.tab }) })
  if (!doc) return
  unsent.delete(doc.id)
  docAt.set(pathOf(doc), doc.id)
  if (done.includes(doc.id)) set({ done: done.filter((id) => id !== doc.id) })
  if (folder && !tabs.some((t) => t.path === pathOf(doc))) keepTabs([...tabs, { path: pathOf(doc), root: folder.root }])
}

export async function newChat() {
  await openChat()
  const { chat, chatOpen } = get()
  // 正在回复时只展开，不打断
  if (chatOpen && chat?.items.length && !chat.running) await attempt(window.api.chatNew())
}

export async function openChat() {
  const { folder, chat } = get()
  if (!folder) return
  set({ chatOpen: true, chatNews: false })
  if (chat?.root === folder.root) return
  const next = await attempt(window.api.chatOpen())
  if (next && get().folder?.root === next.root) set({ chat: next })
}

export const closeChat = () => set({ chatOpen: false })

export function receiveChat(u: ChatUpdate) {
  const { chat, folder, chatOpen } = get()
  if ('chat' in u) {
    if (u.chat.root !== folder?.root) return
    const done = !!chat?.running && !u.chat.running
    set({ chat: u.chat, ...(done && !chatOpen ? { chatNews: true } : {}) })
    if (done) void refresh()
  } else if (chat && chat.root === u.root) {
    const items = [...chat.items]
    for (const it of u.items) {
      const i = items.findIndex((x) => x.id === it.id)
      if (i < 0) items.push(it)
      else items[i] = it
    }
    set({ chat: { ...chat, items } })
  }
}

/** 正在看的 PDF 及其 TeX，随消息告诉 Codex。 */
export function chatContext(): string | null {
  const { doc, folder } = get()
  if (!doc || !folder) return null
  const at = (p: string) => {
    const full = `${doc.root}/${p}`
    return full.startsWith(`${folder.root}/`) ? full.slice(folder.root.length + 1) : full
  }
  return at(doc.pdfPath) + (doc.main ? ` (source: ${at(doc.main)})` : '')
}

const fresh = (doc: Doc, keepView = false) => {
  const v = versionOf(doc)
  const tab: State['tab'] = comparable(doc, v) ? 'changes' : 'notes'
  return keepView ? { tab } : { mode: (v?.origin === 'import' || v?.back ? 'new' : 'old') as Mode, preview: false, tab }
}

// 读源码时又收到更新的记录，只显示最后一份。
let receiving: Promise<void> | undefined
export function receiveDoc(doc: Doc) {
  if (get().saved?.id !== doc.id) return
  const pending = contextual(doc).catch(() => doc).then((next) => {
    if (receiving === pending) receive(next)
  })
  receiving = pending
}

function receive(next: Doc) {
  const { saved, compare, picked, mode } = get()
  if (!saved || saved.id !== next.id) return
  void commands(next)
  const moved = saved.current !== next.current
  const along = headOf(next, saved.current) === headOf(next, next.current)
  // 在一个版本的历史里来回看：看的是改完的样子，并排的仍旧并排
  const back = moved && along && versionOf(saved, next.current) ? { mode: mode === 'old' ? ('new' as Mode) : mode } : null
  const open = keepOpen(saved, next)
  const stays = moved && (!!open || copied(saved, next))
  const usable = (id: string) => versionOf(next, id)?.status === 'ready'
  const same = !compare?.whole || spanOf(next, compare.whole)?.join() === compare.ids.join()
  const c = !moved && same && compare?.ids.every(usable) ? compare : null
  if (compare && !c) comparing++
  // 新版本自己来了，正在写的留在原来那一版
  if (moved || (compare && !c)) void drafting.commit()
  set({
    saved: next,
    doc: overlay(next, c),
    compare: c,
    // 选中的版本又在原地改过时，换成最近的一次
    picked: moved ? [] : [...new Set(picked.map((id) => doneOf(next, id)))].filter(usable),
    // 刚有第二次修改，历史窗口不自己冒出来
    ...(along && stepsIn(saved, saved.current).length < 2 && stepsIn(next, next.current).length > 1 && { history: false }),
    ...(moved && { note: null }),
    ...(moved || (compare && !c) ? { ...(!stays && { ...fresh(next), ...back }), draft: null, open } : renewed(next))
  })
  // 正在比较的版本在别处又改过：按新的内容再比
  if (c && !c.whole && picked.join() !== get().picked.join()) void startCompare()
  // 合并遇到冲突，拉下对话框询问
  const v = versionOf(next)
  if (v?.status === 'conflict' && versionOf(saved, v.id)?.status !== 'conflict') void openChat()
}

/** 打开着、还没有动过的批注或组，在别处改过了：跟着换；删掉了的收起来。 */
function renewed(next: Doc): Partial<State> {
  const { draft, group } = get()
  const out: Partial<State> = {}
  if (draft?.from && !changed(draft)) {
    const v = versionOf(next)
    const a = v?.annotations.find((x) => x.id === draft.id)
    Object.assign(out, a ? reopened(v!, { ...draft, ...editing(v!, a) }, a) : { draft: null })
  }
  if (group?.from && !regrouped(group)) {
    const v = versionOf(next, group.version)
    const g = v && openGroups(v).find((x) => x.id === group.id)
    out.group = g ? { ...g, version: group.version, from: g } : null
  }
  return out
}

// 选择与比较版本

const asked = (doc: Doc, whole: string) => {
  const all = membersOf(doc, whole)
  return { request: all.flatMap((v) => v.request), replies: all.flatMap((v) => v.replies) }
}

function overlay(doc: Doc, c: Compare | null): Doc {
  if (!c) return doc
  const view = (v: Version): Version => ({
    ...v,
    parentId: c.ids[0],
    merged: undefined,
    origin: 'edit',
    overall: '',
    // 合起来看时还能接着批注，各次的答复也都在
    ...(c.whole ? asked(doc, c.whole) : { annotations: [], request: [], replies: [] }),
    changes: c.changes.map((x) => ({ ...x, chosen: x.from!.findIndex((f) => f.includes(c.focus)), ...(c.whole && { from: undefined, by: undefined }) }))
  })
  return { ...doc, current: c.focus, versions: doc.versions.map((v) => (v.id === c.focus ? view(v) : v)) }
}

let comparing = 0

/** 换一个版本对着第一个版本看，或更新比较的内容。 */
export function showCompare(compare: Compare, patch: Partial<State> = {}) {
  const { saved } = get()
  if (saved) set({ compare, doc: overlay(saved, compare), ...patch })
}

export async function startCompare() {
  const { saved, picked } = get()
  const compare = comparisonOf(get())
  if (!saved || picked.length < 2) return
  const n = ++comparing
  const ids = versionsOf(saved).flatMap((v) => stepsIn(saved, v.id).map((x) => x.id)).filter((id) => picked.includes(id))
  const changes = await attempt(window.api.compare(saved.id, ids).then((cs) => inContext(saved, ids[0], cs)))
  if (!changes || n !== comparing) return
  if (!changes.length) {
    if (compare) own()
    return toast(tr('The selected versions are identical', '所选版本内容相同', '所選版本內容相同'))
  }
  const focus = compare && ids.indexOf(compare.focus) > 0 ? compare.focus : ids.at(-1)!
  const lines = Object.fromEntries(ids.flatMap((id) => (compare && id in compare.lines ? [[id, compare.lines[id]]] : [])))
  for (const id of ids) lines[id] ??= ids.findIndex((_, i) => !Object.values(lines).includes(i))
  void drafting.commit()
  showCompare({ ids, focus, changes, lines }, { mode: compare ? get().mode : 'split', preview: false, tab: 'changes', inspector: true, open: null, draft: null, reveal: null })
}

/** 回到当前版本自己的修改。 */
function own() {
  const { saved, compare } = get()
  comparing++
  if (saved && compare) set({ compare: null, doc: saved, open: null, reveal: null, ...fresh(saved, !!compare.whole) })
}

export function endCompare() {
  if (comparisonOf(get())) own()
  set({ picked: [] })
}

// 在原地改过几次的版本

const lists = new WeakMap<Version[], { of: Map<string, Version[]>; all: Version[] }>()
function listOf({ versions }: Doc) {
  let hit = lists.get(versions)
  if (!hit) lists.set(versions, (hit = { of: stepsOf(versions), all: entire(versions) }))
  return hit
}

/** 列表里的各个版本，几次合成一个；编号是第一次的，状态是最近一次的。 */
export const versionsOf = (doc: Doc): Version[] => listOf(doc).all

/** 它所在的版本改过的每一次，从头到尾。 */
export const stepsIn = (doc: Doc, id: string): Version[] => listOf(doc).of.get(id) ?? []

/** 它所在的版本在列表里的编号，和最近的一次。 */
export const headOf = (doc: Doc, id: string) => stepsIn(doc, id)[0]?.id ?? id
export const tipOf = (doc: Doc, id: string) => stepsIn(doc, id).at(-1)?.id ?? id
/** 其中最近改成的一次；比较、合并用的是它。 */
export const doneOf = (doc: Doc, id: string) => stepsIn(doc, id).findLast((v) => v.status === 'ready')?.id ?? tipOf(doc, id)

/** 把一个版本里的几次合起来看时，whole 里的写法。 */
const onlyKey = (id: string) => `.${id}`

/** 提交后能不能留在本版：原稿不能，正在看以前的一次时也不能。 */
export function stayable(s: State): boolean {
  const v = versionOf(s.saved)
  return !!v?.parentId && !comparisonOf(s) && tipOf(s.saved!, v.id) === v.id
}

/** 页面上打开了别的，历史窗口先让开，收起以后还在原处。 */
export const covered = (s: State): boolean => !!(s.open || s.draft || s.chatOpen)

/** 收回来的整体要求放回这一篇的输入框；里面已经写着别的，就排在它前面。已经整行都在里面的，不再放一次。 */
export function giveBack(id: string, text: string) {
  const now = wordsOf(id)
  if (!text || `\n${now}\n`.includes(`\n${text}\n`)) return
  const overall = now ? `${text}\n${now}` : text
  keepWords(id, overall)
  if (get().saved?.id === id) set({ overall })
}

/** 恢复到这一次。没有改成的那次不留，它的整体要求放回输入框。 */
export async function revertTo(id: string) {
  const { saved } = get()
  const last = saved && versionOf(saved, tipOf(saved, id))
  if (!saved || !(await drafting.commit())) return
  // 写到一半的组也存下，和批注一起跟过去
  const { group } = get()
  if (group && headOf(saved, group.version) === headOf(saved, id)) {
    set({ group: null })
    await keepGroup(saved.id, group)
  }
  own()
  if (last?.status === 'failed') giveBack(saved.id, last.overall)
  await attempt(window.api.revert(saved.id, id))
}

// 归成一组的几版

const roundOf = (doc: Doc, key: string): Version[] => rounds(versionsOf(doc)).find((r) => keyOf(r) === key) ?? []

/** 合起来看的是哪几次修改。 */
const membersOf = (doc: Doc, key: string): Version[] => (key.startsWith('.') ? stepsIn(doc, key.slice(1)) : roundOf(doc, key).flatMap((v) => stepsIn(doc, v.id)))

/** 合起来看时的起止：开始之前的那一版，和其中最后完成的一次。 */
export function spanOf(doc: Doc, key: string): [string, string] | null {
  const all = membersOf(doc, key)
  const last = all.findLast((v) => v.status === 'ready')
  return all.length > 1 && last ? [all[0].parentId!, last.id] : null
}

/** 可以在这一次自己的修改和合起来的修改之间切换：改过几次的版本随时可以，一组的要正在看其中最后完成的。 */
export function scopesOf(doc: Doc): string[] {
  const head = headOf(doc, doc.current)
  const round = rounds(versionsOf(doc)).find((r) => r.length > 1 && r.some((v) => v.id === head))
  const own = stepsIn(doc, head).filter((v) => v.status === 'ready').length > 1
  return [...(own ? [onlyKey(head)] : []), ...(round && spanOf(doc, keyOf(round))?.[1] === doc.current ? [keyOf(round)] : [])]
}

/** 合起来看的叫什么：一个版本的名字，或一组的名字。 */
export const wholeName = (doc: Doc, key: string) => (key.startsWith('.') ? nameOf(doc, key.slice(1)) : roundName(doc, key))

const spelled = (all: Version[]) => called(all.map((v) => shown(v.name)))

/** 组的名字；没有起过时，用最后一版自己起的名字，或写明是哪几版。 */
export function roundName(doc: Doc, key: string): string {
  const all = roundOf(doc, key)
  const last = all.at(-1)
  if (!last) return ''
  return versionOf(doc, key)?.round ?? (numbered(last.name) ? spelled(all) : shown(last.name))
}

/** 一个版本做了什么。恢复过的，从恢复到的那次接着算。 */
export function gistOf(doc: Doc, v: Version): string {
  const upTo = new Map<string, string[]>()
  let now: string[] = []
  for (const x of stepsIn(doc, v.id)) upTo.set(x.id, (now = (x.back && upTo.get(x.back)) || [...now, stepGist(doc, x)]))
  return beside(now)
}

/** 这一次做了什么：合并了哪几版，或者当时的批注、要求。 */
export function stepGist(doc: Doc, v: Version): string {
  if (v.merged?.length) {
    const names = [v.parentId!, ...v.merged].flatMap((id) => versionOf(doc, id)?.name ?? [])
    const all = names.map((n) => String(numbered(n) || shown(n)))
    return tr(`Merged ${all.slice(0, -1).join(', ')} and ${all.at(-1)}`, `合并 ${all.slice(0, -1).join('、')} 和 ${all.at(-1)}`, `合併 ${all.slice(0, -1).join('、')} 和 ${all.at(-1)}`)
  }
  return beside(v.request.map((a) => a.comment.trim() || a.quote.trim())) || v.overall
}

/** 一组做了什么；名字里看不出是哪几版时，写哪几版。 */
export function roundGist(doc: Doc, key: string): string {
  const all = roundOf(doc, key)
  if (roundName(doc, key) !== spelled(all)) return spelled(versionOf(doc, key)?.round ? all : all.slice(0, -1))
  return all.at(-1)!.merged?.length ? gistOf(doc, all.at(-1)!) : beside(all.map((v) => gistOf(doc, v)))
}

/** 合起来看一组的全部改动，像看一个版本。 */
export async function goRound(key: string) {
  const { saved } = get()
  const ids = saved && spanOf(saved, key)
  if (!ids) return
  const n = ++comparing
  const changes = await attempt(window.api.compare(saved.id, ids).then((cs) => inContext(saved, ids[0], cs)))
  if (!changes || n !== comparing) return
  if (!changes.length) return toast(tr('These edits cancel out', '这几次改动互相抵消了', '這幾次改動互相抵消了'))
  const trip = get().going
  await moveTo(saved.id, ids[1])
  // 等的时候又点了别的一行
  if (get().going?.kind === 'version' && get().going !== trip) return
  const now = get().saved
  if (now?.id !== saved.id || now.current !== ids[1]) return
  void drafting.commit()
  // 只换修改范围时保留原来的视图，让同一侧的页面跟住正在读的那一行。
  const same = saved.current === ids[1] && !comparisonOf(get())
  showCompare({ ids, focus: ids[1], changes, lines: {}, whole: key }, { ...fresh(now, same), tab: 'changes', picked: [], open: null, draft: null, reveal: null })
}

/** 版本列表里的各行。 */
export const rowsIn = (doc: Doc, unfolded: string[], whole: string | null = null) => rowsOf(versionsOf(doc), headOf(doc, doc.current), new Set(unfolded), whole)
const rowsNow = (s: State) => (s.saved ? rowsIn(s.saved, s.unfolded, s.compare?.whole) : [])

/** 展开或收起一组；收起时正在看里面前几版的，改为合起来看，选中的也只留看得见的。 */
export function toggleRound(key: string, ids: string[], open: boolean) {
  const { saved, compare, unfolded, picked } = get()
  set({ unfolded: open ? unfolded.filter((k) => k !== key) : [...unfolded, key] })
  if (!open || !saved) return
  const last = spanOf(saved, key)?.[1]
  const head = headOf(saved, saved.current)
  const left = picked.filter((id) => id === last || !ids.includes(headOf(saved, id)))
  if (left.length < picked.length) left.length > 1 ? set({ picked: left }) : endCompare()
  if (compare?.whole !== key && head !== ids.at(-1) && ids.includes(head)) void goRound(key)
}

/** 给一组改名时，renaming 里的写法。 */
export const roundKey = (key: string) => `+${key}`

/** 列表里看得见的版本；收起来的一组算它最后完成的一版。 */
const listed = () => {
  const { saved } = get()
  return rowsNow(get()).flatMap((r) => (r.kind === 'version' ? [doneOf(saved!, r.v.id)] : r.open ? [] : [spanOf(saved!, r.key)?.[1] ?? tipOf(saved!, r.ids.at(-1)!)]))
}

/** 选中或取消一个版本，用的是它最近改成的一次；第一次选时，当前版本也在内。 */
export function pick(id: string, range = false) {
  const { saved, picked } = get()
  const usable = (x: string) => versionOf(saved, x)?.status === 'ready'
  if (!saved || !usable(id)) return
  const now = doneOf(saved, saved.current)
  if (!picked.length && id === now) return set({ picked: [id] })
  const from = picked.length ? picked : usable(now) ? [now] : []
  // 正在看的还没改好，不能一起选，就从点的这个选起
  if (!from.length) return set({ picked: [id] })
  let next = [...from]
  if (range && from.length) {
    const all = listed()
    const [a, b] = [all.indexOf(from.at(-1)!), all.indexOf(id)].sort((x, y) => x - y)
    next.push(...all.slice(a, b + 1).filter((x) => usable(x) && !from.includes(x)))
  } else if (!from.includes(id)) next.push(id)
  else if (picked.length) next = from.filter((x) => x !== id)
  if (next.length < 2) return endCompare()
  set({ picked: next })
  if (comparisonOf(get())) void startCompare()
}

export async function goVersion(id: string) {
  // 在展开着的一组里换来换去时，一直展开着
  const { saved } = get()
  const open = rowsNow(get()).find((r) => r.kind === 'round' && r.open && r.ids.includes(headOf(saved!, id)))
  if (open?.kind === 'round') set({ unfolded: [...new Set([...get().unfolded, open.key])] })
  own()
  set({ picked: [] })
  if (!saved) return
  await moveTo(saved.id, id)
  if (versionOf(saved, id)?.status === 'conflict') void openChat()
}

/** 把选中的几个版本归成一组。 */
export async function foldPicked() {
  const { saved, picked } = get()
  if (!saved) return
  endCompare()
  const heads = picked.map((id) => headOf(saved, id))
  set({ unfolded: get().unfolded.filter((k) => !heads.includes(k)) })
  await attempt(window.api.foldVersions(saved.id, picked))
}

/** 列表里选中的是不是这一行；current 是正在看的版本在列表里的编号。 */
export const isHere = (r: Row, current: string, whole?: string | null) => (r.kind === 'version' ? r.v.id === current && (!whole || whole === onlyKey(current)) : whole === r.key || (!r.open && r.ids.includes(current)))

/** going 里怎么称呼这一行。 */
const rowKey = (r: Row) => (r.kind === 'version' ? r.v.id : roundKey(r.key))

/** 列表里高亮的是哪一行：点了就算，不等内容到。 */
export function rowNow(rows: Row[], going: State['going'], current: string, whole?: string | null): number {
  const next = going?.kind === 'version' ? rows.findIndex((r) => rowKey(r) === going.to) : -1
  return next < 0 ? rows.findIndex((r) => isHere(r, current, whole)) : next
}

/** 看这一行：一个版本，或合起来看一组；收起来的一组，最后一版还在改或失败了的，去看那一版。 */
export function goRow(r: Row) {
  return travel('version', rowKey(r), () => {
    const { saved } = get()
    const last = tipOf(saved!, r.kind === 'version' ? r.v.id : r.ids.at(-1)!)
    if (r.kind === 'version') return goVersion(last)
    return !r.open && versionOf(saved, last)?.status !== 'ready' ? goVersion(last) : goRound(r.key)
  })
}

/** 看一个版本里的某一次。 */
export const goStep = (id: string) => travel('version', headOf(get().saved!, id), () => goVersion(id))

/** 按列表的顺序看上一行或下一行。 */
export function stepVersion(d: 1 | -1) {
  const { saved, compare, going } = get()
  if (!saved) return
  const rows = rowsNow(get())
  const next = rows[rowNow(rows, going, headOf(saved, saved.current), compare?.whole) + d]
  if (next) void goRow(next)
}

/** 给列表里选中的那一行改名。 */
export function renameNow() {
  const { saved, compare } = get()
  const row = saved && rowsNow(get()).find((r) => isHere(r, headOf(saved, saved.current), compare?.whole))
  if (row) set({ renaming: row.kind === 'round' ? roundKey(row.key) : row.v.id, sidebar: true })
}

export async function mergePicked(note: string) {
  const { saved, picked } = get()
  if (saved && picked.length > 1) await attempt(window.api.mergeVersions(saved.id, picked, note))
}

/** 版本的显示名称。 */
export const nameOf = (doc: Doc | null, id: string) => shown(versionOf(doc, id)?.name ?? '')

/** 比较与合并时，原文与各个方案分别是哪些版本的文字。 */
export function sourcesOf(v: Version, c: Change): { original: string[]; candidates: string[][] } | null {
  if (!c.from) return null
  const all = comparisonOf(get())?.ids ?? [v.parentId!, ...(v.merged ?? [])]
  return {
    original: all.filter((id) => id === all[0] || !c.from!.some((f) => f.includes(id))),
    candidates: c.candidates.map((_, i) => c.from![i] ?? [])
  }
}

/** 用版本名称称呼原文与各个方案。 */
export function namesOf(doc: Doc, v: Version, c: Change): { original: string; candidates: (string | null)[] } | null {
  const from = sourcesOf(v, c)
  const join = (ids: string[]) => series(ids.map((id) => nameOf(doc, id)).filter(Boolean))
  return from && { original: join(from.original), candidates: from.candidates.map((ids) => join(ids) || null) }
}

/** 列表里的编号：正在看的这个版本和它的来路。 */
export const trailOf = (doc: Doc) => lineage(versionsOf(doc), headOf(doc, doc.current))

// 面板尺寸

export const LAYOUT = { sidebar: 248, inspector: 308 }
/** 两边的栏最多占窗口的几成，和样式里的 40vw 一致。 */
export const SIDE = 0.4
/** 一边的栏现在实际多宽：窗口窄时，比拉到过的宽度小。 */
export const sideOf = (side: 'sidebar' | 'inspector', s: State = get()) => Math.min(s.settings?.layout?.[side] ?? LAYOUT[side], innerWidth * SIDE)

/** 拖动时即时生效，松手后保存。 */
export function resize(patch: Layout, save = false) {
  const { settings } = get()
  if (!settings) return
  const layout = { ...settings.layout, ...patch }
  set({ settings: { ...settings, layout } })
  if (save) void attempt(window.api.setSettings({ layout }))
}

/** 选择方案触发另起分支时，弹层停留在同一处修改。 */
function keepOpen(a: Doc, b: Doc): State['open'] {
  const { open } = get()
  if (!open) return null
  const v = versionOf(b)
  return versionOf(a)?.parentId === v?.parentId && v?.changes.some((c) => c.id === open.change) ? open : null
}

/** b 刚为换方案另存出来，改的还是那几处。 */
function copied(a: Doc, b: Doc): boolean {
  const ids = (v?: Version) => v && [v.parentId, ...v.changes.map((c) => c.id)].join()
  return !versionOf(a, b.current) && !!versionOf(b)!.changes.length && ids(versionOf(a)) === ids(versionOf(b))
}

export const pendingOf = (v?: Version): Annotation[] => v?.annotations.filter((a) => !a.submitted) ?? []

/** 正在分组时的那一组；列表没有显示时不算。 */
export function groupingOf(s: State): GroupDraft | null {
  const v = versionOf(s.doc)
  const listed = s.inspector && !comparisonOf(s) && (!comparable(s.doc, v) || (v!.status === 'ready' && s.tab === 'notes'))
  return listed && s.group?.version === v?.id ? s.group : null
}

/** 新建一组。 */
export const startGroup = (notes: string[] = []) => {
  const { doc } = get()
  if (doc) openGroup({ id: null, version: doc.current, name: '', notes, comment: '' })
}

export function openGroup(group: GroupDraft) {
  void drafting.commit()
  set({ group, draft: null, note: null, inspector: true, tab: 'notes' })
}

/** 每条批注所在各组的名称。 */
export function groupsOf(doc: Doc, v: Version): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const g of (comparable(doc, v) && v.status !== 'ready' ? v.asked : v.groups) ?? [])
    for (const id of g.notes) out.set(id, [...(out.get(id) ?? []), groupName(g)])
  return out
}

/** 加入或移出几条；全都在组里时移出。 */
export function toggleGrouped(ids: string[]) {
  const { group } = get()
  if (!group) return
  const all = ids.every((id) => group.notes.includes(id))
  set({ group: { ...group, notes: all ? group.notes.filter((id) => !ids.includes(id)) : [...new Set([...group.notes, ...ids])] } })
}

const named = (g: GroupDraft) => !!(g.name.trim() || g.comment.trim())
/** 正在写的这一组和打开时不一样。 */
const regrouped = ({ from, name, comment, notes }: GroupDraft) => !from || name.trim() !== from.name || comment.trim() !== from.comment || notes.join() !== from.notes.join()

async function keepGroup(docId: string, g: GroupDraft | null) {
  if (g && named(g) && regrouped(g)) await attempt(window.api.saveGroup(docId, g.version, { id: g.id, name: g.name, notes: g.notes, comment: g.comment }, g.from))
}

export async function saveGroup() {
  const { doc, group } = get()
  if (!doc || !group || !named(group)) return
  set({ group: null })
  await keepGroup(doc.id, group)
}

/** 写到一半的组都存下，换走了的论文里的也在内。 */
export const saveGroups = () => Promise.all([saveGroup(), ...[...unsent].map(([id, group]) => keepGroup(id, group))])

/** 正在提交的论文；存得慢时又点一次，不再交一份。 */
const sending = new Set<string>()

/** stay 是改在本版里，不推进版本；不说时照设置来。 */
export async function submit(stay = !!get().settings?.stay) {
  const { doc, draft, overall } = get()
  const v = versionOf(doc)
  // 没有批注时，整体要求针对全文；没有提交按钮的时候，快捷键也不提交
  if (!doc || v?.status !== 'ready' || comparisonOf(get()) || sending.has(doc.id) || !(pendingOf(v).length || overall.trim() || (draft && changed(draft)) || drafting.saving.size)) return
  sending.add(doc.id)
  await send(doc, v, overall, stay && stayable(get())).finally(() => sending.delete(doc.id))
}

async function send(doc: Doc, v: Version, overall: string, stay: boolean) {
  // 正在写的也一起提交
  if (!(await drafting.commit())) return
  // 存的时候又点了别的论文，提交的还是这一篇
  const here = get().doc?.id === doc.id
  // 写到一半的组一起提交；别的版本里的还留着
  const group = here ? get().group : (unsent.get(doc.id) ?? null)
  const own = group?.version === v.id
  if (own) await keepGroup(doc.id, group)
  const rest = own ? null : group
  if (here) set({ overall: '', group: rest, draft: null, open: null })
  else {
    keepWords(doc.id, '')
    unsent.set(doc.id, rest)
  }
  const sent = await attempt(window.api.submit(doc.id, v.id, overall, stay).then(() => true))
  if (!sent) giveBack(doc.id, overall)
}

/** 删掉一条批注；next 时接着选中列表里的下一条。 */
export function removeNote(id: string, next = false) {
  const { doc, draft, note } = get()
  const v = versionOf(doc)
  const list = inOrder(v?.annotations ?? [])
  const at = list.findIndex((a) => a.id === id)
  if (!doc || !v || at < 0) return
  if (draft?.id === id) set({ draft: null })
  if (note === id) set({ note: next ? ((list[at + 1] ?? list[at - 1])?.id ?? null) : null })
  void attempt(window.api.removeAnnotation(doc.id, v.id, id))
}

let revealSeq = 0
export function revealChange(id: string, side?: Side) {
  const { mode, open, compare } = get()
  void drafting.commit()
  if (versionOf(get().doc)?.status === 'conflict') {
    set({ open: null, draft: null, reveal: { kind: 'change', id, n: ++revealSeq } })
    return void openChat()
  }
  // 只有一侧时就在那一侧打开
  const one = mode !== 'split' && readingOf(get()) !== 'beside'
  const s: Side = one ? (mode as Side) : (side ?? open?.side ?? (mode === 'new' ? 'new' : 'old'))
  set({ open: { change: id, side: s }, draft: null, note: null, reveal: { kind: 'change', id, n: ++revealSeq } })
  const { doc } = get()
  if (compare) showCompare({ ...compare, changes: compare.changes.map((c) => (c.id === id ? { ...c, seen: true } : c)) })
  else if (doc) void window.api.markSeen(doc.id, doc.current, id)
}

/** 上一处或下一处修改；都没打开时，接着刚看过的那处。 */
export function stepChange(d: 1 | -1) {
  const { doc, open, reveal } = get()
  const v = versionOf(doc)
  if (!comparable(doc, v) || (!viewable(v) && v!.status !== 'conflict') || !v!.changes.length) return
  const { changes } = v!
  const last = open?.change ?? (reveal?.kind === 'change' ? reveal.id : null)
  const at = changes.findIndex((c) => c.id === last)
  revealChange(changes[at < 0 ? (d > 0 ? 0 : changes.length - 1) : (at + d + changes.length) % changes.length].id)
}

/** 选中一条批注，并滚动到它。 */
export function revealNote(id: string) {
  set({ note: id, reveal: { kind: 'note', id, n: ++revealSeq } })
}

/** 颜色表示改了什么：蓝为改写与新增，红为删除，灰为保留原文，橙为等待决定。 */
export const tintOf = (c: Change) => (c.conflict ? 'var(--orange)' : c.chosen < 0 ? 'var(--gray)' : !dropped(c) && !cutOf(c) ? 'var(--blue)' : 'var(--red)')

useApp.subscribe((s, was) => {
  if (s.saved && s.saved.id === was.saved?.id && s.overall !== was.overall) keepWords(s.saved.id, s.overall)
})
