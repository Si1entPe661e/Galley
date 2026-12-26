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

/** 选中的几个字要不要译；太短、看不出语言的也算要。 */
export function unfamiliar(text: string, native: string): boolean {
  const letters = count(text, /\p{L}/gu)
  if (letters < 2) return false
  const own = SCRIPT[native.split('-')[0]]
  return own ? count(text, own) / letters < 0.4 : !familiar(text, native)
}

/** 写的是不是母语用的那种文字；用拉丁字母的几种分不出来。 */
export const sameScript = (text: string, native: string) => {
  const own = SCRIPT[native.split('-')[0]] ?? /\p{Script=Latin}/gu
  return count(text, own) / Math.max(1, count(text, /\p{L}/gu)) >= 0.4
}

/** 这篇是用母语写的，不用翻译。 */
export const familiar = (text: string, native: string) => languageOf(text) === native.split('-')[0]
