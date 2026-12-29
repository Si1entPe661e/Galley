import { authorBlock, footnotes, noteParts } from '../shared/looks'
import { plainTex } from '../shared/text'
import type { Doc, Version } from '../shared/types'
import { bylines } from './authors'
import { type Band, type Spot, appendNote, bandOf, severed } from './bands'
import { separateText } from './locate'
import { type Mark, marked, none, sayings } from './marks'
import type { PdfFile, Region, TextIndex } from './pdf'
import { glyphs } from './printed'
import { basis, versionOf } from './state'

/** 有些行照旧稿标（如删掉的脚注），其余的逐块换。 */
export interface Separate extends Band {
  kept?: { mark: Mark; frame: Region[] }
}

/** 正文与页脚之间不是这次改的，不能把中间的几段也切进来。 */
export function partsOf({ x, before, after }: Spot): Spot[] {
  const n = noteParts(x)
  if (!n?.whole) return [{ x, before, after }]
  const part = (note?: number) => {
    const on = (rs: Region[]) => separateText.get(rs)?.find((p) => p.note === note)?.regions ?? []
    return { x, before: on(before), after: on(after) }
  }
  return [part(), ...n.notes.map((_, i) => part(i))]
}

function joined(bands: Band[]): Separate {
  const by = new Map<number, string>()
  let offset = 0
  const pair = bands.flatMap((b) => {
    b.by.forEach((id, j) => by.set(offset + j, id))
    const out = b.pair.map((j) => j < 0 ? j : j + offset)
    offset += b.y.length
    return out
  })
  return {
    before: bands.flatMap((b) => b.before), after: bands.flatMap((b) => b.after),
    share: bands.flatMap((b) => b.share), foot: bands.flatMap((b) => b.foot),
    x: bands.flatMap((b) => b.x), y: bands.flatMap((b) => b.y),
    pair, by, ids: [...new Set(bands.flatMap((b) => b.ids))]
  }
}

/** 注号和首词常是两个字号。 */
const NUMBER = /^(?:\d+|\p{Ll}|[*∗†‡§¶]+)$/u
function label(index: TextIndex, [r]: Region[]) {
  if (!r) return
  const [l] = r.lines
  return index.pages[r.page - 1].level.find((it) => NUMBER.test(it.str.trim()) && Math.abs(it.x + it.w - l.x0) < 0.012 && it.x < l.x0 && it.y + it.h / 2 > l.y0 - 0.004 && it.y + it.h / 2 < l.y1)
}

/** 标记时不染到注号，但整行换或划掉时要算上它。 */
function including(index: TextIndex, rs: Region[]) {
  const it = label(index, rs)
  if (!it) return rs
  const [{ page, lines: [l, ...rest] }] = rs
  return [{ page, lines: [{ ...l, x0: it.x, y0: Math.min(l.y0, it.y) }, ...rest] }, ...rs.slice(1)]
}

/** 同行还有别处的修改或后续注号时，不能整行换。沿用旧编号，只从新注读新增的上标。 */
async function numbered(body: Spot, notes: Spot[], old: PdfFile, fresh: PdfFile): Promise<Mark | null> {
  const { x, before } = body
  const [a, b] = [await old.index, await fresh.index]
  const inline = (s: string) => footnotes(s).filter((p) => !p.head.startsWith('\\footnotetext'))
  const was = inline(x.original)
  const raised = !was.length ? [] : before.flatMap((r) => a.pages[r.page - 1].level.filter((it) => NUMBER.test(it.str.trim()) && r.lines.some((l) => it.h < 0.85 * (l.y1 - l.y0) && it.x >= l.x0 - 0.001 && it.x < l.x1 + 0.001 && it.y + it.h / 2 >= l.y0 - 0.003 && it.y + it.h / 2 < (l.y0 + l.y1) / 2)))
  if (raised.length !== was.length) return null
  const n = noteParts(x)!
  const show = (tex: string, added: boolean) => footnotes(tex).reduceRight((s, p) => {
    if (!s) return s
    if (p.head.startsWith('\\footnotetext')) return s.slice(0, p.start) + s.slice(p.end)
    const k = n.notes.findIndex((q) => q.new?.start === p.start)
    const j = was.findIndex((q) => added ? q.text === p.text || q.start === n.notes[k]?.old?.start : q.start === p.start)
    const num = j >= 0 ? raised[j]?.str.trim() : label(b, notes[k]?.after ?? [])?.str.trim()
    return !num ? '' : s.slice(0, p.start) + '\\textsuperscript{' + num + '}' + s.slice(p.end)
  }, tex)
  const original = show(x.original, false), text = show(x.candidates[x.chosen], true)
  if (!original || !text) return null
  return inPlace({ ...x, original, candidates: [text], chosen: 0 }, old, before)
}

async function inPlace(c: Spot['x'], old: PdfFile, before: Region[]) {
  const mark = await marked(c, old, before)
  if (sayings(c, old).includes(null) || !(mark.blocks.length || mark.cuts.length || mark.dots.length)) return null
  return mark.crop || mark.missing?.length || mark.blocks.some((b) => b.clipped) ? null : mark
}

export async function apart(doc: Doc, v: Version, own: Spot, others: Spot[], old: PdfFile, fresh: PdfFile): Promise<Separate | null> {
  const { x } = own
  const names = authorBlock(x)
  const n = noteParts(x)
  const [body, ...notes] = partsOf(own)
  const separateNote = !!n?.notes.length && n.notes.every((p) => (p.old ?? p.new)?.head.startsWith('\\footnotetext'))
  const bands: Band[] = []
  const cuts: Region[] = []
  const mixed = others.some((o) => !authorBlock(o.x) && !noteParts(o.x)?.whole)
  const clean = async (b: Band | null) => {
    if (!b || b.ids.some((id) => id !== x.id)) return null
    if (bands.some((a) => a.x.some((w) => b.x.includes(w)) || a.y.some((w) => b.y.includes(w)))) return null
    if (b.foot.some((f) => f.rule !== undefined) && bands.some((a) => a.foot.some((f) => f.rule !== undefined))) return null
    for (const [file, rs] of [[old, b.before], [fresh, b.after]] as const) for (const r of rs) if (await severed(file, r)) return null
    return b
  }
  let stay: Mark | null = null
  let kept: Region[] | undefined
  if (names) {
    const block = async (file: PdfFile, id: string) => bylines(await file.index, await window.api.readSource(doc.id, id, x.file))
    const before = await block(old, basis(doc, versionOf(doc, v.parentId)!).version.id)
    const after = await block(fresh, v.id)
    if (!before.length || !after.length || [...before, ...after].some((r) => r.lines[0].y0 > 0.65)) return null
    const band = await clean(await bandOf({ x, before, after }, others.filter((o) => !authorBlock(o.x)), old, fresh, true))
    if (!band) return null
    bands.push(band)
  } else if (n?.anchor && separateNote) {
    // 单独排的脚注没有随它增删的正文上标。
    stay = none
  } else if (n?.body) {
    if (!body.before.length) return null
    // 独立的注和正文隔着排版命令时，只取两边改过的那几行。
    if (separateNote) {
      const [a, b] = [n.body.original, n.body.text].map((s) => s.split('\n'))
      while (a.length && a[0] === b[0]) a.shift(), b.shift()
      while (a.length && a.at(-1) === b.at(-1)) a.pop(), b.pop()
      const locate = (index: TextIndex, rows: string[], rs: Region[]) => {
        const tex = rows.join('\n')
        const first = rs[0] && { page: rs[0].page, lines: [rs[0].lines[0]] }
        if (first && glyphs(index.read(first)) === glyphs(plainTex(tex))) return [first]
        const found = index.findTex(tex, first?.page)
        const here = new Set(index.most(rs))
        return found?.length && index.most(found).some((i) => here.has(i)) ? found : rs
      }
      body.before = locate(await old.index, a, body.before)
      body.after = locate(await fresh.index, b, body.after)
    }
    const band = await clean(await bandOf(body, others, old, fresh))
    // 上标以后还有注号的，不能把后面几条注的新版编号也换过来。
    const renumber = n.notes.some((p) => !p.old || !p.new)
    const later = async (b: Band) => {
      const digits = (index: TextIndex, ws: number[]) => ws.map((i) => index.words[i].replace(/\D/g, '')).join('')
      const [a, z] = [await old.index, await fresh.index]
      const p = n.notes[0]
      const num = (p.old ? label(a, notes[0].before) : label(z, notes[0].after))?.str.trim()
      const [before, after] = [digits(a, b.x), digits(z, b.y)]
      if (before === after) return false
      const [long, short] = p.old ? [before, after] : [after, before]
      return ![...long].some((_, i) => (!num || long.startsWith(num, i)) && long.slice(0, i) + long.slice(i + (num?.length ?? 1)) === short)
    }
    if (band && !(renumber && await later(band))) bands.push(band)
    else {
      stay = await numbered(body, notes, old, fresh)
      if (!stay && !mixed) return null
      stay ??= { ...none, dots: body.before }
    }
  }
  for (const [i, note] of notes.entries()) {
    const p = n!.notes[i]
    const before = including(await old.index, note.before)
    const after = including(await fresh.index, note.after)
    if (!p.new) {
      if (!note.before.length) return null
      cuts.push(...before)
      continue
    }
    const anchor = body.before.find((r) => r.page === after[0]?.page) ?? body.before.at(-1)
    // 有的文类把注放进参考文献，正文里的引用不是注本身。
    const index = await fresh.index
    const same = new Set(index.most(body.after))
    const separate = separateNote || !index.most(after).some((w) => same.has(w))
    const busy = !p.old && others.some((o) => o.before.some((r) => r.page === anchor?.page) && noteParts(o.x)?.notes.some((q) => !q.old))
    const band = separate && !busy && await clean(p.old ? await bandOf({ x, before, after }, others, old, fresh) : anchor ? await appendNote(old, anchor, fresh, after, x.id) : null)
    if (band) bands.push(band)
    else if (p.old && separate && !stay && !names && note.before.length) {
      // 跨页的注有时会连着正文切回来，改在旧注里直接排。
      const at = (await old.index).most(note.before)
      if (bands.some((b) => b.x.some((i) => at.includes(i)))) return null
      stay = await inPlace({ ...x, original: p.old.text, candidates: [p.new.text], chosen: 0 }, old, note.before)
      if (!stay) return null
      kept = note.before
    }
    else if (names || !mixed || !n?.body || p.old) return null
    else if (n.anchor) {
      bands.length = 0
      stay = { ...none, dots: body.before }
    }
  }
  const result = joined(bands)
  if (stay || cuts.length) result.kept = { mark: { ...(stay ?? none), cuts: [...(stay?.cuts ?? []), ...cuts] }, frame: [...(stay ? kept ?? body.before : []), ...cuts] }
  return result
}
