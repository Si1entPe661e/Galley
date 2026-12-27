/** zh 是简体，沿用只有一种中文时的写法。 */
export type Language = 'en' | 'zh' | 'zh-Hant'
export const LANGUAGES: Record<Language, string> = { en: 'English', zh: '简体中文', 'zh-Hant': '繁體中文' }

/** 可以选的母语：自己的写法，和告诉 Codex 时的英文名。 */
export const NATIVES: Record<string, [own: string, english: string]> = {
  en: ['English', 'English'],
  zh: ['简体中文', 'Simplified Chinese'],
  'zh-Hant': ['繁體中文', 'Traditional Chinese (Taiwan)'],
  ja: ['日本語', 'Japanese'],
  ko: ['한국어', 'Korean'],
  de: ['Deutsch', 'German'],
  es: ['Español', 'Spanish'],
  fr: ['Français', 'French'],
  id: ['Indonesia', 'Indonesian'],
  it: ['Italiano', 'Italian'],
  nl: ['Nederlands', 'Dutch'],
  pl: ['Polski', 'Polish'],
  pt: ['Português', 'Portuguese'],
  tr: ['Türkçe', 'Turkish'],
  vi: ['Tiếng Việt', 'Vietnamese'],
  ru: ['Русский', 'Russian'],
  uk: ['Українська', 'Ukrainian'],
  ar: ['العربية', 'Arabic'],
  fa: ['فارسی', 'Persian'],
  hi: ['हिन्दी', 'Hindi'],
  th: ['ไทย', 'Thai']
}

const ORDER = Object.keys(LANGUAGES) as Language[]
let at = 0
export const setLanguage = (l: Language | undefined) => void (at = Math.max(0, ORDER.indexOf(l ?? 'en')))

/** 同一句话的英文、简体与繁体，按当前界面语言取一种。繁体用台湾 macOS 的说法，不是逐字转换。 */
export const tr = <T>(...say: [en: T, cn: T, hant: T]): T => say[at]
export const locale = () => tr('en-US', 'zh-CN', 'zh-TW')
export const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
/** 文件大小。 */
export const bytes = (n: number) => (n < 1e6 ? `${Math.ceil(n / 1e3)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`)
/** 并列几个名称。 */
export const series = (names: string[]) => names.join(tr(', ', '、', '、'))

/** 几条批注写在同一行里。 */
export const beside = (texts: (string | null | undefined)[]) => texts.filter(Boolean).join(tr(' · ', '　', '　'))

/** 会存进版本里的文字，存的时候可能是另一种语言。每行依次是英文、简体、繁体，$1、$2 处是变的。 */
const STORED: [string, string, string][] = [
  ['Original', '原稿', '原稿'],
  ['Version $1', '版本 $1', '版本 $1'],
  ['Interrupted', '已中断', '已中斷'],
  ['Stopped', '已停止', '已停止'],
  ['Couldn’t compile', '编译失败', '編譯失敗'],
  ['TeX not found', '未找到 TeX', '找不到 TeX'],
  ['Missing file $1', '缺少文件 $1', '缺少檔案 $1'],
  ['Compiling took more than $1 minutes and was stopped', '编译超过 $1 分钟，已停止', '編譯超過 $1 分鐘，已停止'],
  ['Compiling took more than $1 minute and was stopped', '编译超过 $1 分钟，已停止', '編譯超過 $1 分鐘，已停止'],
  ['Not changed', '未修改', '未修改'],
  ['1 edit not applied: $1', '1 处修改未能应用：$1', '1 處修改未能套用：$1'],
  ['$1 edits not applied: $2', '$1 处修改未能应用：$2', '$1 處修改未能套用：$2'],
  ['There’s no text to edit', '没有可修改的正文', '沒有可修改的內文'],
  ['Codex returned no usable edits', '没有得到可用的修改', '沒有得到可用的修改'],
  ['Couldn’t read the reply from Codex', '返回内容无法解析', '無法解析傳回的內容'],
  ['Codex not found', '未找到 Codex', '找不到 Codex'],
  ['Codex couldn’t start', 'Codex 无法启动', 'Codex 無法啟動'],
  ['Codex quit', 'Codex 已退出', 'Codex 已結束'],
  ['Codex isn’t connected', 'Codex 未连接', 'Codex 未連線'],
  ['Codex took too long to respond', 'Codex 响应超时', 'Codex 回應逾時'],
  ['Sign in to Codex first', '尚未登录 Codex', '尚未登入 Codex'],
  ['Request failed', '请求失败', '請求失敗'],
  ['Couldn’t create the build folder', '无法建立编译目录', '無法建立編譯目錄'],
  ['Part of this version is missing', '这个版本的内容不全', '這個版本的內容不完整'],
  ['Part of this version is damaged', '这个版本的内容已损坏', '這個版本的內容已損毀'],
  ['Couldn’t read “$1”', '无法读取“$1”', '無法讀取「$1」'],
  ['Can’t typeset with $1', '无法用 $1 排版', '無法用 $1 排版']
]
const KNOWN = STORED.map((say) => ({ say, res: say.map((s) => new RegExp(`^${s.replace(/\$\d/g, /^(Version|版本)/.test(s) ? '(\\d+)' : '(.+)')}$`)) }))

/** 没有改过名的版本，名字里的序号。 */
export const numbered = (name: string) => Number(/^(?:Version|版本) (\d+)$/.exec(name)?.[1] ?? 0)

/** 还没有另外起过名字：原稿，或者只有序号。 */
export const unnamed = (name: string) => !!numbered(name) || STORED[0].includes(name)

/** 没有做完就退出留下的说明。 */
export const interrupted = (error = '') => STORED[2].includes(error)

/** 版本名称、错误与答复按当前界面语言显示；用户和 Codex 写的文字原样返回。 */
export function shown(text: string): string {
  for (const { say, res } of KNOWN)
    for (const re of res) {
      const hit = re.exec(text)
      if (hit) return tr(...say).replace(/\$(\d)/g, (_, i) => hit[i])
    }
  return text
}
