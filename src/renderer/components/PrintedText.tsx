import { useMemo } from 'react'
import type { DiffPart } from '../../shared/text'
import { usePrinted } from '../references'
import { TexText, optionLabels } from './TexText'

/** 以可读形式呈现一段源码，其中的引用依次照这几份 PDF 印的样子；都没有的，只差引用的几个方案写出名字来分清。 */
export function PrintedText({ docId, pdfs, one, options, parts, raw }: { docId: string; pdfs: (string | null | undefined)[]; one?: boolean; options: string[]; parts: DiffPart[]; raw: boolean }) {
  const known = usePrinted(docId, pdfs, raw ? '' : parts.map((p) => p.text).join(''), one)
  const labels = useMemo(() => (raw ? known : optionLabels(options, known)), [known, raw, options.join('\0')])
  return <TexText parts={parts} raw={raw} labels={labels} />
}
