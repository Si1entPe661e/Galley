import type { Settings } from './types'

// 论文是用哪种语言写的：先看文字，拉丁字母的再看常用词。

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0

const COMMON: Record<string, string> = {
  en: 'the of and to in that is for we with are this',
  de: 'der die und das ist nicht mit wir von den ein für',
  fr: 'les des est que dans une nous pour par sur du qui',
  es: 'los las que del una por con para es se el como',
  pt: 'os que uma não para com por dos são em do da',
  it: 'che di della per una sono del con non gli nel il',
  nl: 'het een van dat niet zijn voor met wij deze op en',
  pl: 'się jest nie oraz dla przez które że na jako są od',
  tr: 'bir bu ve için ile olarak olan daha gibi çok ise ne',
  vi: 'của và các là được trong cho một những với này có',
  id: 'yang dan di dengan untuk ini pada dari adalah dalam tidak kami'
}

/** 看不出来时为 null。中文不分简体与繁体。 */
export function languageOf(text: string): string | null {
  const letters = count(text, /\p{L}/gu)
  if (letters < 40) return null
  const share = (re: RegExp) => count(text, re) / letters
  if (share(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > 0.1) return 'ja'
  if (share(/\p{Script=Hangul}/gu) > 0.2) return 'ko'
  // 一个汉字差不多抵两三个字母
  if (share(/\p{Script=Han}/gu) > 0.2) return 'zh'
  if (share(/\p{Script=Cyrillic}/gu) > 0.4) return /[іїєґ]/i.test(text) ? 'uk' : 'ru'
  if (share(/\p{Script=Arabic}/gu) > 0.4) return /[پچژگ]/.test(text) ? 'fa' : 'ar'
  if (share(/\p{Script=Devanagari}/gu) > 0.4) return 'hi'
  if (share(/\p{Script=Thai}/gu) > 0.4) return 'th'
  // 单个字母多半是公式里的
  const words = text.toLowerCase().match(/\p{L}{2,}/gu) ?? []
  const [best] = Object.entries(COMMON)
    .map(([code, list]) => {
      const set = new Set(list.split(' '))
      return { code, n: words.filter((w) => set.has(w)).length / words.length }
    })
    .sort((a, b) => b.n - a.n)
  return best.n > 0.05 ? best.code : null
}

const SCRIPT: Record<string, RegExp> = {
  zh: /\p{Script=Han}/gu, ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, ko: /\p{Script=Hangul}/gu, ru: /\p{Script=Cyrillic}/gu, uk: /\p{Script=Cyrillic}/gu,
  ar: /\p{Script=Arabic}/gu, fa: /\p{Script=Arabic}/gu, hi: /\p{Script=Devanagari}/gu, th: /\p{Script=Thai}/gu
}

const base = (language: string) => language.split('-')[0]

/** 是不是这种语言用的文字；用拉丁字母的几种分不出来。 */
const sameScript = (text: string, language: string) =>
  count(text, SCRIPT[base(language)] ?? /\p{Script=Latin}/gu) / Math.max(1, count(text, /\p{L}/gu)) >= 0.4

/** 已经是用这种语言写的，不用译成它。 */
export const familiar = (text: string, language: string) => languageOf(text) === base(language)

/** 有字可译；只有数字和单个字母的不算。 */
export const legible = (text: string) => count(text, /\p{L}/gu) > 1

type Tongues = Pick<Settings, 'language' | 'native' | 'targets'>
const usual = (s: Tongues) => [s.native, s.language, 'en'].filter((l) => l !== undefined)

/** 读的人自己的语言。 */
export const ownTongue = (s: Tongues) => base(usual(s)[0])

/** 选中的几个字是哪种语言。太短看不出来时，文字对得上就算 from，也就是它前后的那种。 */
export function tongueOf(text: string, from: string, s: Tongues): string {
  const own = languageOf(text)
  if (own || !from || sameScript(text, from)) return own ?? from
  return base(usual(s).find((l) => sameScript(text, l)) ?? '')
}

/** 这种语言的原文译成哪种：选过的、母语、界面语言、英文里，第一种和原文不同的。都一样时为空，得先问。 */
export const targetOf = (from: string, s: Tongues): string | null => [s.targets?.[from], ...usual(s)].find((l) => l && base(l) !== from) ?? null
