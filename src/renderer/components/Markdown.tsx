import katex from 'katex'
import { Marked, type Token, type Tokens } from 'marked'
import { Fragment, type ReactNode, memo, useMemo } from 'react'
import { tr } from '../../shared/i18n'
import { attempt, openPdfEntry, useApp } from '../state'
import { IconButton } from './controls'

const math = (name: string, level: 'block' | 'inline', rules: RegExp[], start: RegExp, display: boolean) => ({
  name,
  level,
  start: (src: string) => {
    const i = src.search(start)
    return i < 0 ? undefined : i
  },
  tokenizer: (src: string) => {
    for (const re of rules) {
      const m = re.exec(src)
      if (m) return { type: 'math', raw: m[0], text: m[1].trim(), display }
    }
  }
})

const marked = new Marked({ gfm: true })
marked.use({
  extensions: [
    math('mathBlock', 'block', [/^\$\$([\s\S]+?)\$\$[^\S\n]*(?:\n|$)/, /^\\\[([\s\S]+?)\\\][^\S\n]*(?:\n|$)/], /\$\$|\\\[/, true),
    math('mathInline', 'inline', [/^\$\$([^$]+?)\$\$/, /^\\\(([\s\S]+?)\\\)/, /^\$(?![\s\d.,]*\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/], /\$|\\\(/, false)
  ] as any
})

const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e as string]!)

async function follow(href: string) {
  const pdf = await attempt(window.api.openLink(href))
  if (pdf) await openPdfEntry(pdf)
}

/** 直接生成元素，不经过 HTML，回复中的标签只会作为文字显示。 */
function render(tokens: Token[] | undefined): ReactNode {
  return tokens?.map((t, i) => <Fragment key={i}>{one(t)}</Fragment>)
}

function one(t: Token): ReactNode {
  switch (t.type) {
    case 'space':
    case 'def':
      return null
    case 'heading': {
      const H = `h${Math.min(4, t.depth)}` as 'h1'
      return <H>{render(t.tokens)}</H>
    }
    case 'paragraph':
      return <p>{render(t.tokens)}</p>
    case 'text':
      return t.tokens ? render(t.tokens) : unescape(t.text)
    case 'strong':
      return <strong>{render(t.tokens)}</strong>
    case 'em':
      return <em>{render(t.tokens)}</em>
    case 'del':
      return <del>{render(t.tokens)}</del>
    case 'br':
      return <br />
    case 'hr':
      return <hr />
    case 'escape':
      return t.text
    case 'codespan':
      return <code>{unescape(t.text)}</code>
    case 'code':
      return (
        <div className="code">
          <IconButton icon="doc.on.doc" label={tr('Copy', '拷贝', '拷貝')} size={0.7} onClick={() => void navigator.clipboard.writeText(t.text)} />
          <pre>{t.text}</pre>
        </div>
      )
    case 'math':
      return <span className={t.display ? 'math' : ''} dangerouslySetInnerHTML={{ __html: katex.renderToString(t.text, { throwOnError: false, output: 'html', displayMode: t.display }) }} />
    case 'link':
      return (
        <a
          href={t.href}
          title={t.href}
          onClick={(e) => {
            e.preventDefault()
            void follow(t.href)
          }}
        >
          {render(t.tokens)}
        </a>
      )
    case 'image':
      return t.text
    case 'blockquote':
      return <blockquote>{render(t.tokens)}</blockquote>
    case 'list': {
      const L = t.ordered ? 'ol' : 'ul'
      return (
        <L start={t.ordered ? Number(t.start) || 1 : undefined}>
          {(t as Tokens.List).items.map((it, i) => (
            <li key={i}>{it.task ? `${it.checked ? '☑' : '☐'} ` : null}{render(it.tokens)}</li>
          ))}
        </L>
      )
    }
    case 'table': {
      const { header, rows, align } = t as Tokens.Table
      const cell = (c: Tokens.TableCell, i: number, T: 'td' | 'th') => (
        <T key={i} style={{ textAlign: align[i] ?? undefined }}>{render(c.tokens)}</T>
      )
      return (
        <div className="table">
          <table>
            <thead><tr>{header.map((c, i) => cell(c, i, 'th'))}</tr></thead>
            <tbody>{rows.map((r, k) => <tr key={k}>{r.map((c, i) => cell(c, i, 'td'))}</tr>)}</tbody>
          </table>
        </div>
      )
    }
    default:
      return 'raw' in t ? t.raw : null
  }
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  useApp((s) => s.settings?.language)
  const tokens = useMemo(() => marked.lexer(text), [text])
  return <div className="markdown">{render(tokens)}</div>
})
