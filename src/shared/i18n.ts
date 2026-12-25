/** zh 是简体，沿用只有一种中文时的写法。 */
export type Language = 'en' | 'zh' | 'zh-Hant'
export const LANGUAGES: Record<Language, string> = { en: 'English', zh: '简体中文', 'zh-Hant': '繁體中文' }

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

/** 会存进版本里的文字，存的时候可能是另一种语言。每行依次是英文、简体、繁体，$1 处是变的。 */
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
  ['Not changed', '未修改', '未修改']
]
const KNOWN = STORED.map((say) => ({ say, res: say.map((s) => new RegExp(`^${s.replace('$1', /^(Version|版本)/.test(s) ? '(\\d+)' : '(.+)')}$`)) }))

/** 没有改过名的版本，名字里的序号。 */
export const numbered = (name: string) => Number(/^(?:Version|版本) (\d+)$/.exec(name)?.[1] ?? 0)

/** 版本名称、错误与答复按当前界面语言显示；用户和 Codex 写的文字原样返回。 */
export function shown(text: string): string {
  for (const { say, res } of KNOWN)
    for (const re of res) {
      const hit = re.exec(text)
      if (hit) return tr(...say).replace('$1', () => hit[1])
    }
  return text
}
