import katex from 'katex'
import { memo } from 'react'
import { tr } from '../../shared/i18n'
import { type DiffPart, pieces } from '../../shared/text'

const HIDDEN = /^\\(textbf|textit|emph|textsc|textrm|textsf|text|mbox|small|noindent|centering|par|left|right|,|;|!|\/)\*?$/
const SPECIAL: Record<string, string> = {
  '``': '“', "''": '”', '---': '—', '--': '–', '\\%': '%', '\\&': '&', '\\$': '$', '\\#': '#', '\\_': '_', '\\ ': ' ', '\\\\': ' ',
  '\\ldots': '…', '\\dots': '…', '\\textemdash': '—', '\\textendash': '–'
}

/** labels 是交叉引用与引文印出来的样子。 */
export function render(text: string, labels?: Map<string, string>) {
  const src = text.replace(/``|''|---|--/g, (m) => SPECIAL[m]).replace(/\{,\}/g, ',')
  return pieces(src).map((p, i) => {
    if (p.length > 2 && p.startsWith('$') && p.endsWith('$')) {
      const html = katex.renderToString(p.slice(1, -1), { throwOnError: false, errorColor: 'inherit', output: 'html' })
      return <span key={i} dangerouslySetInnerHTML={{ __html: html }} />
    }
    const ref = /^\\[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^{}]*)\}$/.exec(p)
    if (ref && labels?.has(p)) return labels.get(p)!
    if (ref) return <span key={i} className="cite">{ref[1].replace(/\s*,\s*/g, ', ')}</span>
    if (p in SPECIAL) return SPECIAL[p]
    if (p === '~') return ' '
    if (p === '{' || p === '}' || HIDDEN.test(p)) return null
    if (/^\\[a-zA-Z]/.test(p)) return <span key={i} className="command">{p}</span>
    return p
  })
}

/** 表或图的编号和标题。 */
export const TitleText = memo(({ number, tex }: { number: string; tex: string }) => <>{number && number + tr(' · ', '　', '　')}{render(tex)}</>)

const isBlock = (s: string) => /\\begin\{|\\\[|\\(?:includegraphics|caption|toprule)/.test(s)

/** 以可读形式呈现一段 TeX 源码及其差异。 */
export const TexText = memo(function TexText({ parts, raw, block, labels }: { parts: DiffPart[]; raw: boolean; block?: boolean; labels?: Map<string, string> }) {
  const code = !raw && (block || isBlock(parts.map((p) => p.text).join('')))
  return (
    <div className={`tex ${code ? 'code' : ''}`}>
      {parts.map((p, i) => {
        const body = raw || code ? p.text : render(p.text, labels)
        return p.kind === 'same' ? <span key={i}>{body}</span> : <mark key={i} className={p.kind}>{body}</mark>
      })}
    </div>
  )
})
