import { mergeKey } from '../shared/merge'
import { drawsIn, groupAsks, groupName } from '../shared/notes'
import { HERE, around } from '../shared/sticky'
import type { Annotation, Change, CitedNote, Group, Passaged } from '../shared/types'

export const EDIT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['edits', 'replies'],
  properties: {
    edits: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['annotations', 'file', 'original', 'candidates'],
        properties: {
          annotations: { type: 'array', items: { type: 'integer' } },
          file: { type: 'string' },
          original: { type: 'string' },
          candidates: { type: 'array', items: { type: 'string' } }
        }
      }
    },
    replies: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['annotation', 'text'],
        properties: { annotation: { type: 'integer' }, text: { type: 'string' } }
      }
    }
  }
}

/** 大致的 token 数：汉字一字一个，其余约两三个字符一个。 */
export const weigh = (text: string) => {
  const han = text.match(/[\u3000-\u9fff\uff00-\uffef]/g)?.length ?? 0
  return Math.round(han + (text.length - han) / 2.6)
}

/** 全文超过这么多时，针对全文的要求分给几路同时改。 */
export const WHOLE = 60_000
/** 每一路分到的上限。小一些，几路才能同时写完。 */
const SHARE = 8_000

export const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['decisions', 'files'],
  properties: { decisions: { type: 'string' }, files: { type: 'array', items: { type: 'string' } } }
}

/** 表格里只有数字的格子对统一用词没有用处，通读时略去。 */
const lean = (text: string) => text.replace(/^.*(?<!\\)&.*$/gm, (row) => row.split(/(?<!\\)&/).map((x) => (/\p{L}{2}|\p{Script=Han}/u.test(x) ? x : '…')).join('&').replace(/…(?:&…)+/g, '…'))

/** 先前改过的地方最多附这么多。 */
const EARLIER = 12_000

/** 这个版本改过哪些地方，原来是怎么写的：要求里可能说改回去。放不下的不附。to 是一处之前的文字。 */
export function earlierPrompt(changes: Change[], to: (c: Change) => string): string {
  let room = EARLIER
  const list = changes.flatMap((c) => {
    const now = c.candidates[c.chosen]
    const text = `<change file="${c.file}">\npassage before: ${c.original.trim()}\npassage now: ${now.trim() || `(deleted, after “${to(c).trimEnd().slice(-120).trimStart()}”)`}\n</change>`
    const size = weigh(text)
    if (size > room) return []
    room -= size
    return [text]
  })
  return list.length ? `<earlier>\n${list.join('\n')}\n</earlier>` : ''
}

export function planPrompt(sources: Record<string, string>, overall: string, references = ''): string {
  return [Object.entries(sources).map(([p, t]) => fence(p, lean(t))).join('\n\n'), references, `<request scope="whole document">\n${overall}\n</request>`].filter(Boolean).join('\n\n')
}

export function partPrompt(sources: Record<string, string>, overall: string, decisions: string, references = ''): string {
  return [
    editPrompt(sources, [], [], overall, [], [], references),
    `<decisions>\n${decisions}\n</decisions>`,
    'These files are one part of the manuscript; the rest is being edited at the same time. Edit only the files given here, and follow the decisions to the letter so that the parts agree. Write no replies.'
  ].join('\n\n')
}

/** 按原来的先后分成几份，每份不太大；单个文件不拆开。 */
export function shares(sources: Record<string, string>): Record<string, string>[] {
  const out: Record<string, string>[] = []
  let size = Infinity
  for (const [p, t] of Object.entries(sources)) {
    const n = weigh(t)
    if (size + n > SHARE) {
      out.push({})
      size = 0
    }
    out.at(-1)![p] = t
    size += n
  }
  return out
}

export const ROLL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['candidates'],
  properties: { candidates: { type: 'array', items: { type: 'string' } } }
}

export interface EditReply {
  edits: { annotations: number[]; file: string; original: string; candidates: string[] }[]
  replies: { annotation: number; text: string }[]
}

/** 每条批注已经写出的文字；reply 可以是还没写完的。 */
export function drafted(reply: Partial<EditReply> | null, request: Annotation[]): Record<string, string> {
  const out: Record<string, string> = {}
  const put = (n: number, text?: string) => request[n - 1] && (out[request[n - 1].id] = text ?? '')
  // 针对全文时没有批注，按先后列出
  if (!request.length) return Object.fromEntries((reply?.edits ?? []).flatMap((e, i) => (e.candidates?.[0] ? [[`#${i + 1}`, e.candidates[0]]] : [])))
  // 正在写的一处显示写到的那个方案，写完的显示第一个
  reply?.edits?.forEach((e, i, all) => e.annotations?.forEach((n) => put(n, i === all.length - 1 && !reply.replies ? e.candidates?.at(-1) : e.candidates?.[0])))
  reply?.replies?.forEach((r) => put(r.annotation, r.text))
  return out
}

/** 合并时每处差异已经写出的文字或问题。 */
export function settled(reply: Partial<MergeReply> | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of reply?.passages ?? []) if (p.difference) out[p.difference] = p.text ?? ''
  for (const o of reply?.open ?? []) if (o.difference) out[o.difference] = o.question ?? ''
  return out
}

export interface Hint {
  file: string
  line: number
}

/** 批注要求的事；只划了删除线的，要求就是删掉。 */
export const wish = (a: Annotation) => a.comment || (a.pen === 'strike' ? `delete “${a.quote}”` : '')

const MARK = { highlight: 'highlight', underline: 'underline', strike: 'strikethrough' }

const fence = (name: string, text: string) => `<file path="${name}">\n${text}\n</file>`

/** 全文较短时整体附上；较长时只附批注涉及的文件与主文件。 */
export function pickSources(sources: Record<string, string>, main: string | null, hints: (Hint | null)[]): Record<string, string> {
  const texts = Object.entries(sources).filter(([p]) => !/\.(sty|cls|bst|bbl|bib|def|clo)$/i.test(p))
  const size = texts.reduce((n, [, t]) => n + t.length, 0)
  if (size < 400_000 || !hints.length || hints.some((h) => !h)) return Object.fromEntries(texts)
  const keep = new Set([main, ...hints.map((h) => h!.file)])
  return Object.fromEntries(texts.filter(([p]) => keep.has(p)))
}

/** 批注是怎么标的。 */
const markOf = (a: Pick<Annotation, 'kind' | 'pen' | 'ink'>) => `${a.ink ?? 'yellow'} ${a.kind === 'area' ? 'box' : a.kind === 'note' ? 'sticky note' : (MARK[a.pen ?? 'highlight'] ?? 'highlight')}`

/** 引用的别处的一条批注；image 是附图的序号。 */
export function citePrompt(name: string, note: CitedNote, image?: number): string {
  const lines = [`<reference name="${name}">`, `annotation in another paper, page ${note.page}`, `mark: ${markOf(note)}`]
  if (image) lines.push(`region: attached image ${image}`)
  if (note.quote) lines.push(`${note.kind === 'note' ? 'nearby' : 'selected'} text: ${note.quote}`)
  if (note.near && note.near.trim() !== note.quote.trim()) lines.push(`paragraph: ${note.near}`)
  if (note.comment) lines.push(`comment: ${note.comment}`)
  for (const g of note.groups ?? []) lines.push(`group: ${[g.name, g.comment].filter(Boolean).join(', ')}`)
  return [...lines, '</reference>'].join('\n')
}

export function editPrompt(
  sources: Record<string, string>,
  annotations: Annotation[],
  hints: (Hint | null)[],
  overall: string,
  bibKeys: string[],
  earlier: Change[] = [],
  references = '',
  groups: Group[] = []
): string {
  const parts = [Object.entries(sources).map(([p, t]) => fence(p, t)).join('\n\n')]
  if (bibKeys.length) parts.push(`Available citation keys: ${bibKeys.join(', ')}`)
  if (references) parts.push(references)
  let image = 0
  const added = [...annotations].sort((a, b) => a.createdAt - b.createdAt)
  if (annotations.length) parts.push(
    annotations
      .map((a, i) => {
        const lines = [`<annotation id="${i + 1}">`, `added: ${added.indexOf(a) + 1}`, `page: ${(a.rects[0] ?? a.parentRects?.[0])?.page ?? '?'}`, `mark: ${markOf(a)}`]
        const h = hints[i]
        if (h) lines.push(`source position: ${h.file}, around line ${h.line}`)
        if (a.image) lines.push(`region: attached image ${++image}${a.kind === 'note' ? ', with the place of the note circled in red' : ''}`)
        if (a.quote && a.kind === 'note') lines.push(`position: ${a.spot?.beside ? `next to the line after ${HERE}` : `between the lines, at ${HERE}`}`, `nearby text: ${around(a)}`)
        else if (a.quote) lines.push(`selected text: ${a.quote}`)
        for (const c of earlier)
          if (a.changeIds?.includes(c.id) && c.chosen >= 0)
            lines.push(`passage before: ${c.original}`, `passage now: ${c.candidates[c.chosen].trim() ? c.candidates[c.chosen] : '(deleted)'}`)
        lines.push(`versions: ${drawsIn(groups, a)}`, `comment: ${a.comment || (groupAsks(groups, [a.id]).length ? 'follow the group request' : wish(a)) || (overall ? 'follow the overall request' : 'improve this passage')}`, '</annotation>')
        return lines.join('\n')
      })
      .join('\n\n')
  )
  for (const g of groups) parts.push(`<group name="${groupName(g)}" annotations="${annotations.flatMap((a, i) => (g.notes.includes(a.id) ? [i + 1] : [])).join(', ')}">\n${g.comment || '(no request)'}\n</group>`)
  if (overall) parts.push(annotations.length ? `Overall request for every annotation: ${overall}` : `<request scope="whole document">\n${overall}\n</request>`)
  return parts.join('\n\n')
}

export function rollPrompt(source: string, change: Change, comments: string[], ask: string, note: string, references = ''): string {
  const at = change.offset
  const before = source.slice(Math.max(0, at - 3000), at)
  const after = source.slice(at + change.original.length, at + change.original.length + 3000)
  return [
    references,
    `<before>\n${before}\n</before>`,
    `<original>\n${change.original}\n</original>`,
    `<after>\n${after}\n</after>`,
    comments.length ? `Annotation on the original: ${comments.join(' / ')}` : '',
    `Versions already written:\n${change.candidates.map((c, i) => `<version n="${i + 1}">\n${c}\n</version>`).join('\n')}`,
    ask,
    note ? `Additional request: ${note}` : ''
  ]
    .filter(Boolean)
    .join('\n\n')
}

export const MERGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['passages', 'open', 'edits'],
  properties: {
    passages: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['difference', 'use', 'text'],
        properties: { difference: { type: 'integer' }, use: { type: 'string' }, text: { type: 'string' } }
      }
    },
    open: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['difference', 'question'],
        properties: { difference: { type: 'integer' }, question: { type: 'string' } }
      }
    },
    edits: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['file', 'original', 'candidates'],
        properties: { file: { type: 'string' }, original: { type: 'string' }, candidates: { type: 'array', items: { type: 'string' } } }
      }
    }
  }
}

export interface MergeReply {
  passages: { difference: number; use: string; text: string }[]
  open: { difference: number; question: string }[]
  edits: { file: string; original: string; candidates: string[] }[]
}

export const letter = (i: number) => String.fromCharCode(65 + i)

/** versions 的第一个是 A，即合并的基础；picked 为用户亲自选定的。 */
export function mergePrompt(sources: Record<string, string>, versions: { id: string; name: string }[], list: Change[], picked: Set<string>, request: string): string {
  const show = (c: Change, id: string) => {
    const i = c.from!.findIndex((f) => f.includes(id))
    return i < 0 ? c.original : c.candidates[i]
  }
  const state = (c: Change) => {
    if (c.conflict) return 'undecided'
    const by = c.chosen < 0 ? 0 : versions.findIndex((v) => c.from![c.chosen].includes(v.id))
    return `decided${picked.has(c.id) ? ' by the author' : ''}: ${by < 0 ? 'new text' : letter(by)}`
  }
  const tag = (name: string, text: string) => `<${name}>\n${text}\n</${name.split(' ')[0]}>`
  return [
    Object.entries(sources).map(([p, t]) => fence(p, t)).join('\n\n'),
    `Versions: ${versions.map((v, i) => `${letter(i)} = ${v.name}`).join('; ')}. The files above are version A.`,
    ...list.map((c, i) => {
      const seen: [string, string][] = c.conflict?.base ? [['common source', c.conflict.base]] : []
      const texts = versions.map((v, k) => {
        const text = show(c, v.id)
        const same = seen.find(([, t]) => mergeKey(t) === mergeKey(text))
        if (same) return `<version id="${letter(k)}">same as ${same[0]}</version>`
        seen.push([letter(k), text])
        return tag(`version id="${letter(k)}"`, text)
      })
      const extra = !c.conflict && c.chosen >= 0 && !c.from![c.chosen].length ? tag('decided', c.candidates[c.chosen]) : ''
      return [
        `<difference id="${i + 1}" file="${c.file}" state="${state(c)}">`,
        c.conflict?.base ? tag('common-source', c.conflict.base) : '',
        ...texts,
        extra,
        c.note ? `annotation behind it: ${c.note}` : '',
        c.conflict?.question ? `you asked the author: ${c.conflict.question}` : '',
        '</difference>'
      ]
        .filter(Boolean)
        .join('\n')
    }),
    request ? tag('request', request) : 'The author gave no request.'
  ]
    .filter(Boolean)
    .join('\n\n')
}

export const TRANSLATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['sentences'],
  properties: {
    sentences: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['number', 'text'], properties: { number: { type: 'integer' }, text: { type: 'string' } } }
    }
  }
}

export function translatePrompt(language: string, passages: Passaged[]): string {
  let n = 0
  const said = (terms: string[]) => (terms.length ? ` (${terms.map((t, i) => `⟦${i + 1}⟧ = ${t}`).join('; ')})` : '')
  return [
    `Translate into ${language}.`,
    ...passages.map((p) => `<passage>\n${p.sentences.map((s, i) => (p.ask.includes(i) ? `${++n}: ${s}${said(p.terms[i])}` : `-: ${s}`)).join('\n')}\n</passage>`)
  ].join('\n\n')
}

export const TRANSLATE_TEXT_SCHEMA = { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } }

export const translateTextPrompt = (language: string, text: string, around: string) =>
  [`Translate the selected text into ${language}.`, around && around !== text ? `<around>\n${around}\n</around>` : '', `<selected>\n${text}\n</selected>`].filter(Boolean).join('\n\n')
