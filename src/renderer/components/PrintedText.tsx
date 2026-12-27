import type { DiffPart } from '../../shared/text'
import { usePrinted } from '../references'
import { TexText } from './TexText'

/** 以可读形式呈现一段源码，其中的引用依次照这几份 PDF 印的样子。 */
export function PrintedText({ docId, pdfs, one, parts, raw, block }: { docId: string; pdfs: (string | null | undefined)[]; one?: boolean; parts: DiffPart[]; raw: boolean; block?: boolean }) {
  const labels = usePrinted(docId, pdfs, raw ? '' : parts.map((p) => p.text).join(''), one)
  return <TexText parts={parts} raw={raw} block={block} labels={labels} />
}
