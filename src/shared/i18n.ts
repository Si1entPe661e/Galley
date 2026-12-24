export type Language = 'en' | 'zh'

let zh = false
export const setLanguage = (l: Language | undefined) => void (zh = l === 'zh')

/** 同一句话的英文与中文，按当前界面语言取一种。 */
export const tr = <T>(en: T, cn: T): T => (zh ? cn : en)
export const locale = () => tr('en-US', 'zh-CN')
export const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
/** 文件大小。 */
export const bytes = (n: number) => (n < 1e6 ? `${Math.ceil(n / 1e3)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`)
/** 并列几个名称。 */
export const series = (names: string[]) => names.join(tr(', ', '、'))

/** 几条批注写在同一行里。 */
export const beside = (texts: (string | null | undefined)[]) => texts.filter(Boolean).join(tr(' · ', '　'))

/** 会存进版本里的文字，存的时候可能是另一种语言。 */
const STORED: [RegExp, string, string][] = [
  [/^(?:Original|原稿)$/, 'Original', '原稿'],
  [/^(?:Version|版本) (\d+)$/, 'Version $1', '版本 $1'],
  [/^(?:Interrupted|已中断)$/, 'Interrupted', '已中断'],
  [/^(?:Stopped|已停止)$/, 'Stopped', '已停止'],
  [/^(?:Couldn’t compile|编译失败)$/, 'Couldn’t compile', '编译失败'],
  [/^(?:TeX not found|未找到 TeX)$/, 'TeX not found', '未找到 TeX'],
  [/^(?:Missing file|缺少文件) (.+)$/, 'Missing file $1', '缺少文件 $1'],
  [/^(?:Compiling took more than|编译超过) (\d+) (?:minutes? and was stopped|分钟，已停止)$/, 'Compiling took more than $1 minutes and was stopped', '编译超过 $1 分钟，已停止'],
  [/^(?:Not changed|未修改)$/, 'Not changed', '未修改']
]

/** 没有改过名的版本，名字里的序号。 */
export const numbered = (name: string) => Number(/^(?:Version|版本) (\d+)$/.exec(name)?.[1] ?? 0)

/** 版本名称、错误与答复按当前界面语言显示；用户和 Codex 写的文字原样返回。 */
export function shown(text: string): string {
  const hit = STORED.find(([re]) => re.test(text))
  return hit ? text.replace(hit[0], tr(hit[1], hit[2])) : text
}
