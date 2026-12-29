import { byline, code, group } from '../shared/tex'
import { noteless } from '../shared/looks'
import { MATH, plainTex, words } from '../shared/text'
import type { Region, TextIndex } from './pdf'
import { glyphs } from './printed'
import { tidied } from './spelling'

const argument = (s: string, at: number) => group(s, group(s, at, '[]')?.end ?? at)

/** 整条署名删掉后，接续处在相邻姓名旁，不在最后一个单位下方。 */
export function authorSeam(index: TextIndex, full: string, start: number): Region[] {
  const s = code(full)
  const names = [...s.matchAll(/\\(?:icml)?author\b\*?/g)]
  const m = names.findLast((m) => m.index < start) ?? names[0]
  const arg = m && argument(s, m.index + m[0].length)
  if (!arg) return []
  const before = m.index < start
  const l = author(index, s, m.index, s.slice(m.index, arg.end))?.at(before ? -1 : 0)?.lines[0]
  if (!l) return []
  const x0 = before ? l.x1 + 0.003 : l.x0 - 0.007
  return [{ page: 1, lines: [{ ...l, x0, x1: x0 + 0.003 }] }]
}

/** 署名里新添的几行。编号常连在词上，单位也可能早就印着，都照旧稿首页上连着的词认。 */
export function newcomers(old: TextIndex, index: TextIndex, regions: Region[]): Region[] {
  const bare = (ws: string[]) => ` ${ws.map((w) => w.replace(/^\d+|\d+$/g, '')).filter(Boolean).join(' ')} `
  const was = bare(old.wordsOn(1))
  return regions.filter((r) => !was.includes(bare(index.inside(r).map((i) => index.words[i]))))
}

/** 姓名、单位、邮箱在首页各找各的。编号常连在姓后或单位前，不拿前后文补齐。apart 是作者注另找。 */
export function author(index: TextIndex, full: string, start: number, text: string, apart = false): Region[] | null {
  const fields = byline(text)
  if (!fields.length) {
    const at = full.lastIndexOf('\\author', start)
    if (at < 0 || !full.startsWith(text, start)) return null
    const arg = argument(full, at + (full.startsWith('\\author*', at) ? 8 : 7))
    if (!arg || start <= arg.start || start + text.length >= arg.end) return null
  }
  const bare = (w: string) => w.replace(/^\d+|\d+$/g, '')
  const { text: raw, item, items } = index.pages[0]
  // 重音单独印在字母前，仍算一个词。紧跟着的上标或下一行的字不算。
  const said = raw.replace(/[^\s\p{L}\p{N}]/gu, (c) => glyphs(c) ? c : '\u0301')
  const page = words(said).map(({ s, e }) => {
    const a = items[item[s]]
    const [whole, all] = [bare(glyphs(said.slice(s, e))), e]
    for (let i = s + 1; i < e; i++) {
      const b = items[item[i]]
      if (a && b && (b.h < a.h * 0.85 || Math.abs(a.y - b.y) > a.h * 0.5)) e = i
    }
    const t = said.slice(s, e).replace(/\d+$/, '')
    return { t: bare(glyphs(t)), s, e: s + t.length, whole, all }
  }).filter((w) => w.t)
  const out = new Map<number, Region[]>()
  let next = 0
  for (const s of fields.length ? fields : [text]) {
    const own = words(plainTex(tidied((apart ? noteless(s) : s).replace(/\\\\/g, ' ').replace(MATH, ' ')))).map((w) => bare(w.t)).filter(Boolean)
    // 多栏和页脚会打断词序。只取确实连着印出来的词，相同的单位优先取紧接姓名的那处。
    for (let i = 0; i < own.length;) {
      let best = -1, size = 0
      // 行末断词的后半截在下一行，也算这个词
      const same = (w: (typeof page)[number] | undefined, t: string) => !!w && (w.t === t || w.whole === t)
      for (let j = 0; j < page.length; j++) {
        if (!same(page[j], own[i])) continue
        let k = 1
        while (i + k < own.length && same(page[j + k], own[i + k])) k++
        if (k > size || (k === size && j === next)) [best, size] = [j, k]
      }
      if (size >= 2 || (size && own.length === 1 && fields.length)) {
        const first = page[best].s
        const w = page[best + size - 1]
        const last = w.t === own[i + size - 1] ? w.e : w.all
        out.set(first, index.strip({ page: 0, c: first }, { page: 0, c: last }))
        next = best + size
      }
      i += size || 1
    }
  }
  const lines = [...out.values()].flat().flatMap((r) => r.lines).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
  return lines.length || fields.length > 1 ? lines.map((l) => ({ page: 1, lines: [l] })) : null
}

/** 共用单位的作者在源码里不一定相邻。换行和编号都要看整个署名栏。 */
export function bylines(index: TextIndex, full: string): Region[] {
  const s = code(full)
  const names: string[] = []
  for (const m of s.matchAll(/\\(?:icml)?(?:author|affil(?:iation)?)\b\*?/g)) {
    const value = argument(s, m.index + m[0].length)
    if (!value) continue
    const key = m[0].startsWith('\\icml') && group(s, value.end)
    names.push(s.slice(m.index, key ? key.end : value.end))
  }
  const all = names.join('\n')
  return all ? author(index, all, 0, all, true) ?? [] : []
}
