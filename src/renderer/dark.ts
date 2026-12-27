import { useSyncExternalStore } from 'react'
import { paletteOf, paperOf } from '../shared/palettes'
import { useApp } from './state'

// PDF 页面的颜色。浅色时像印在有色的纸上。深色时：明暗按对比度反转、色相不变，白纸变深灰，最亮只到浅灰。

/** 白纸反转后的灰度，与样式表中的 --paper 一致。 */
const PAPER = 0x26
/** 黑字与彩色内容相对纸面的最高对比度。 */
const INK = 10.5
const VIVID = 6
/** 鲜艳颜色的最低对比度：黄、亮绿、橙在深底上仍看得清，压在上面的文字也仍可读。 */
const FLOOR = 3.2
/** 彩度上限（OKLCH）。 */
const CHROMA = 0.15
/** 照片不反转，只压暗。 */
const PHOTO = 0.83

const linear = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))
const encode = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * Math.max(0, v) : 1.055 * v ** (1 / 2.4) - 0.055))
const paper = linear[PAPER] + 0.05
const power = Math.log(INK) / Math.log(21)

/** 一个像素（0xAABBGGRR）反转后的颜色。 */
export function invert(p: number): number {
  const r = linear[p & 255]
  const g = linear[(p >> 8) & 255]
  const b = linear[(p >> 16) & 255]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const chroma = Math.hypot(A, B)
  const t = Math.min(1, chroma / CHROMA)
  const vivid = t * t * (3 - 2 * t)

  // 原来与白纸有多少对比，反转后就与深色纸面有相应的对比
  const contrast = 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)
  const inverted = Math.min(contrast ** (power + (1.12 - power) * vivid), INK + (VIVID - INK) * vivid)
  // 平滑地取较大者，渐变里不留分界
  const target = (inverted ** 4 + (1 + (FLOOR - 1) * vivid * vivid) ** 4 - 1) ** 0.25
  const L = Math.cbrt(paper * target - 0.05)

  const rgb = (k: number) => {
    const x = (L + (0.3963377774 * A + 0.2158037573 * B) * k) ** 3
    const y = (L - (0.1055613458 * A + 0.0638541728 * B) * k) ** 3
    const z = (L - (0.0894841775 * A + 1.291485548 * B) * k) ** 3
    return [
      4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
      -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
      -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z
    ]
  }
  const fits = (c: number[]) => c.every((v) => v > -0.0005 && v < 1.0005)
  let k = Math.min(1, CHROMA / (chroma || 1))
  let out = rgb(k)
  if (!fits(out)) {
    let lo = 0
    for (let i = 0; i < 7; i++) {
      const mid = (lo + k) / 2
      if (fits(rgb(mid))) lo = mid
      else k = mid
    }
    out = rgb(lo)
  }
  return ((255 << 24) | (encode(out[2]) << 16) | (encode(out[1]) << 8) | encode(out[0])) >>> 0
}

const keys = new Uint32Array(1 << 16)
const values = new Uint32Array(1 << 16)

/** 纸与字的颜色；深色时没有给出就是深灰和浅灰。 */
export interface Tone {
  key: string
  dark: boolean
  paper?: string
  ink?: string
}

const GRAY_INK = 0xd7
let toned = ''
/** 各通道的灰度对应到这种纸和字的颜色上。 */
let scales: Uint8ClampedArray[] | null = null

function use({ key, paper, ink }: Tone) {
  if (key === toned) return
  toned = key
  keys.fill(0)
  values.fill(0)
  scales = !paper || !ink ? null : [1, 3, 5].map((at) => {
    const [a, b] = [paper, ink].map((c) => parseInt(c.slice(at, at + 2), 16))
    return Uint8ClampedArray.from({ length: 256 }, (_, v) => a + ((v - PAPER) * (b - a)) / (GRAY_INK - PAPER))
  })
}

const tint = (p: number) => (scales ? ((255 << 24) | (scales[2][(p >> 16) & 255] << 16) | (scales[1][(p >> 8) & 255] << 8) | scales[0][p & 255]) >>> 0 : p)

/** 图片以白底为主（曲线图、表格截图、扫描页）时随页面反转，否则当作照片。 */
function isPhoto(px: Uint32Array, width: number, [x0, y0, x1, y1]: number[]): boolean {
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 6000)))
  let all = 0
  let white = 0
  let light = 0
  for (let y = y0; y < y1; y += step)
    for (let x = x0; x < x1; x += step) {
      const p = px[y * width + x]
      const c = [p & 255, (p >> 8) & 255, (p >> 16) & 255]
      const low = Math.min(...c)
      all++
      if (low >= 250) white++
      if (low > 205 && Math.max(...c) - low < 28) light++
    }
  return white < all * 0.1 && light < all * 0.45
}

/** 给画好的一页上色，纸和字用 tone 的颜色。images 为 pdf.js 记录的图片位置：每张三个角，按画布宽高归一。 */
export function colour(canvas: HTMLCanvasElement, images: ArrayLike<number> | null, tone: Tone): void {
  const { width, height } = canvas
  const ctx = canvas.getContext('2d')!
  if (!tone.dark) {
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'multiply'
    ctx.fillStyle = tone.paper!
    ctx.fillRect(0, 0, width, height)
    return ctx.restore()
  }
  use(tone)
  const data = ctx.getImageData(0, 0, width, height)
  const px = new Uint32Array(data.data.buffer)

  const photos: { x: number; y: number; w: number; rows: Uint32Array[] }[] = []
  for (let i = 0; images && i + 5 < images.length; i += 6) {
    const [ax, ay, bx, by, cx, cy] = Array.from({ length: 6 }, (_, j) => images[i + j])
    const xs = [ax, bx, cx, bx + cx - ax].map((v) => Math.round(Math.min(1, Math.max(0, v)) * width))
    const ys = [ay, by, cy, by + cy - ay].map((v) => Math.round(Math.min(1, Math.max(0, v)) * height))
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
    const w = box[2] - box[0]
    if (w < 48 || box[3] - box[1] < 48 || !isPhoto(px, width, box)) continue
    const rows: Uint32Array[] = []
    for (let y = box[1]; y < box[3]; y++) rows.push(px.slice(y * width + box[0], y * width + box[2]))
    photos.push({ x: box[0], y: box[1], w, rows })
  }

  let last = 0
  let out = 0
  for (let i = 0; i < px.length; i++) {
    const p = px[i]
    if (p !== last) {
      last = p
      const h = Math.imul(p, 0x9e3779b1) >>> 16
      if (keys[h] !== p) {
        keys[h] = p
        values[h] = tint(invert(p))
      }
      out = values[h]
    }
    px[i] = out
  }

  for (const { x, y, w, rows } of photos)
    rows.forEach((row, j) => {
      const at = ((y + j) * width + x) * 4
      const from = new Uint8Array(row.buffer)
      for (let i = 0; i < w * 4; i++) data.data[at + i] = (i & 3) === 3 ? 255 : from[i] * PHOTO
    })
  ctx.putImageData(data, 0, 0)
}

const scheme = matchMedia('(prefers-color-scheme: dark)')
/** 换的时候才记下来：系统刚换、浏览器还没通知时去读 matches，就再也收不到这一次的通知。 */
let night = scheme.matches
const heard = new Set<() => void>()
scheme.addEventListener('change', (e) => {
  night = e.matches
  heard.forEach((f) => f())
})
const subscribe = (f: () => void) => {
  heard.add(f)
  return () => void heard.delete(f)
}
const useDark = () => useSyncExternalStore(subscribe, () => night)

const tones = new Map<string, Tone>()
/** PDF 现在用的颜色；白纸黑字、按原样显示时为空。 */
export function useTone(): Tone | null {
  const dark = useDark()
  const palette = paletteOf(useApp((s) => s.settings?.palette))
  const paper = paperOf(useApp((s) => s.settings?.paper))
  if (!dark && !paper) return null
  const key = `${(paper ?? palette).id} ${dark}`
  if (!tones.has(key)) tones.set(key, { key, dark, ...(!dark ? { paper: paper!.light } : paper ? { paper: paper.dark, ink: paper.ink } : { paper: palette.dark.paper, ink: palette.dark.ink }) })
  return tones.get(key)!
}
