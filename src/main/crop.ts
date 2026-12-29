import { inflateSync } from 'node:zlib'

// SyncTeX 从整张纸的左上角量起，pdf.js 只给裁剩下看得见的那一块。裁掉了多少，从 PDF 里读。

type Box = [x0: number, y0: number, x1: number, y1: number]

const STREAM = /stream\r?\n/

/** 压在一起的几个对象，一份是开头的编号和位置，一份是内容。 */
function* packed(pdf: Buffer): Generator<[first: number, text: string]> {
  for (let i = pdf.indexOf('/ObjStm'); i >= 0; i = pdf.indexOf('/ObjStm', i + 1)) {
    const from = pdf.lastIndexOf(' obj', i)
    const head = pdf.toString('latin1', from, i + 400)
    const body = STREAM.exec(head)
    const first = Number(/\/First\s+(\d+)/.exec(head.slice(0, body?.index))?.[1])
    if (!body || !first) continue
    try {
      yield [first, inflateSync(pdf.subarray(from + body.index + body[0].length)).toString('latin1')]
    } catch {}
  }
}

/** 各页左边和上边裁掉多少，单位 bp；整份都没有裁过时是空的。 */
export function cropped(pdf: Buffer): [left: number, top: number][] {
  const packs = [...packed(pdf)]
  if (!pdf.includes('/CropBox') && !packs.some(([, s]) => s.includes('/CropBox'))) return []
  const objects = new Map([...pdf.toString('latin1').matchAll(/(\d+) \d+ obj\b([^]*?)(?:endobj|stream)/g)].map((m): [string, string] => [m[1], m[2]]))
  for (const [first, text] of packs) {
    const at = text.slice(0, first).trim().split(/\s+/)
    for (let i = 0; i < at.length; i += 2) objects.set(at[i], text.slice(first + Number(at[i + 1]), at[i + 3] ? first + Number(at[i + 3]) : undefined))
  }
  const out: [number, number][] = []
  /** 纸的大小和裁的范围，页上没有写的照上一级的。 */
  const walk = (id: string, up: { MediaBox?: Box; CropBox?: Box }) => {
    const own = objects.get(id)
    objects.delete(id)
    const box = (name: 'MediaBox' | 'CropBox') => {
      const field = new RegExp(`/${name}\\b\\s*(?:\\[([^\\]]*)\\]|(\\d+)\\s+\\d+\\s+R\\b)`).exec(own ?? '')
      const array = field?.[2] ? /^\s*\[([^\]]*)\]/.exec(objects.get(field[2]) ?? '')?.[1] : field?.[1]
      const n = array?.trim().split(/\s+/).map(Number)
      return n?.length === 4 && n.every(Number.isFinite) ? (n as Box) : up[name]
    }
    const [paper, crop] = [box('MediaBox'), box('CropBox')]
    const kids = /\/Kids\s*\[([^\]]*)\]/.exec(own ?? '')
    if (kids) for (const [, kid] of kids[1].matchAll(/(\d+) \d+ R/g)) walk(kid, { MediaBox: paper, CropBox: crop })
    else out.push(paper && crop ? [Math.max(0, crop[0] - paper[0]), Math.max(0, paper[3] - crop[3])] : [0, 0])
  }
  const root = [...objects].find(([, s]) => /\/Type\s*\/Pages\b/.test(s) && !/\/Parent\b/.test(s))
  if (root) walk(root[0], {})
  return out
}
