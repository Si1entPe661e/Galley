import { tr } from './i18n'

/** 一种配色在浅色或深色下的几个颜色，界面上其余的颜色都由它们调出来。 */
export interface Shade {
  bg: string
  /** 边栏、面板。 */
  panel: string
  text: string
  /** 强调色，也用来表示改写。 */
  blue: string
  green: string
  orange: string
  red: string
  /** 深色下 PDF 的纸和字；浅色下仍是白纸黑字。 */
  paper?: string
  ink?: string
}

export interface Palette {
  id: string
  name: string
  light: Shade
  dark: Shade
}

/** 第一种是默认的，它的颜色写在样式表里，这里只用来画预览和窗口底色。 */
export const PALETTES: Palette[] = [
  {
    id: 'galley',
    name: 'Galley',
    light: { bg: '#f2f2f7', panel: '#fbfbfd', text: '#000000', blue: '#0088ff', green: '#34c759', orange: '#ff8d28', red: '#ff383c' },
    dark: { bg: '#1c1c1e', panel: '#2c2c2e', text: '#ffffff', blue: '#0091ff', green: '#30d158', orange: '#ff9230', red: '#ff4245' }
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    light: { bg: '#e1e2e7', panel: '#eceef3', text: '#343b58', blue: '#2e7de9', green: '#587539', orange: '#b15c00', red: '#d1214f' },
    dark: { bg: '#1a1b26', panel: '#24283b', text: '#c0caf5', blue: '#7aa2f7', green: '#9ece6a', orange: '#ff9e64', red: '#f7768e', paper: '#222536', ink: '#c0caf5' }
  },
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    light: { bg: '#e6e9ef', panel: '#eff1f5', text: '#4c4f69', blue: '#1e66f5', green: '#3b9628', orange: '#df5508', red: '#d20f39' },
    dark: { bg: '#181825', panel: '#252537', text: '#cdd6f4', blue: '#89b4fa', green: '#a6e3a1', orange: '#fab387', red: '#f38ba8', paper: '#1e1e2e', ink: '#cdd6f4' }
  },
  {
    id: 'dracula',
    name: 'Dracula',
    light: { bg: '#f5f0dc', panel: '#fffbeb', text: '#1f1f1f', blue: '#644ac9', green: '#14710a', orange: '#a34d14', red: '#cb3a2a' },
    dark: { bg: '#21222c', panel: '#343746', text: '#f8f8f2', blue: '#bd93f9', green: '#50fa7b', orange: '#ffb86c', red: '#ff6e6e', paper: '#282a36', ink: '#e2e2dc' }
  },
  {
    id: 'nord',
    name: 'Nord',
    light: { bg: '#e5e9f0', panel: '#f1f4f8', text: '#2e3440', blue: '#4c719e', green: '#56803f', orange: '#b85c3e', red: '#b3434e' },
    dark: { bg: '#2e3440', panel: '#3b4252', text: '#eceff4', blue: '#88c0d0', green: '#a3be8c', orange: '#d9967f', red: '#d6808a', paper: '#353c4a', ink: '#e5e9f0' }
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox',
    light: { bg: '#f2e5bc', panel: '#fbf1c7', text: '#3c3836', blue: '#076678', green: '#79740e', orange: '#af3a03', red: '#9d0006' },
    dark: { bg: '#1d2021', panel: '#32302f', text: '#ebdbb2', blue: '#83a598', green: '#b8bb26', orange: '#fe8019', red: '#fb5a47', paper: '#282828', ink: '#ebdbb2' }
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    light: { bg: '#f4ede8', panel: '#fffaf3', text: '#575279', blue: '#7d64a0', green: '#286983', orange: '#b8701a', red: '#b4637a' },
    dark: { bg: '#191724', panel: '#26233a', text: '#e0def4', blue: '#c4a7e7', green: '#9ccfd8', orange: '#f6c177', red: '#eb6f92', paper: '#1f1d2e', ink: '#d9d7ee' }
  },
  {
    id: 'solarized',
    name: 'Solarized',
    light: { bg: '#eee8d5', panel: '#fdf6e3', text: '#073642', blue: '#1f78b8', green: '#6c7c00', orange: '#cb4b16', red: '#dc322f' },
    dark: { bg: '#002b36', panel: '#0b3d4a', text: '#eee8d5', blue: '#4aa5e3', green: '#a3b51c', orange: '#ec7a45', red: '#f0625f', paper: '#073642', ink: '#d9d6c6' }
  }
]

/** PDF 纸张的颜色，与主题分开选；没有选时，浅色是白纸，深色用主题的纸。 */
export interface Paper {
  id: string
  name: () => string
  light: string
  dark: string
  /** 深色时的字；浅色时仍是黑字。 */
  ink: string
}

export const PAPERS: Paper[] = [
  { id: 'cream', name: () => tr('Cream', '米白', '米白'), light: '#fcf8ef', dark: '#2b2721', ink: '#ddd4c4' },
  { id: 'yellow', name: () => tr('Yellow', '浅黄', '淺黃'), light: '#fdfae5', dark: '#2a2918', ink: '#dcd9b8' },
  { id: 'green', name: () => tr('Green', '浅绿', '淺綠'), light: '#eaf6eb', dark: '#1c2a20', ink: '#cadccd' },
  { id: 'blue', name: () => tr('Blue', '浅蓝', '淺藍'), light: '#edf4fb', dark: '#1c2633', ink: '#cad6e4' },
  { id: 'gray', name: () => tr('Gray', '浅灰', '淺灰'), light: '#eeeeef', dark: '#303033', ink: '#dadade' }
]

export const paperOf = (id?: string) => PAPERS.find((p) => p.id === id)

export const paletteOf = (id?: string): Palette => PALETTES.find((p) => p.id === id) ?? PALETTES[0]

/** 窗口还没画出内容时的底色。 */
export const backdropOf = (id: string | undefined, dark: boolean) => paletteOf(id)[dark ? 'dark' : 'light'].bg

type Rgb = number[]

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const mix = (a: Rgb, b: Rgb, percent: number): Rgb => a.map((v, i) => (v * percent + b[i] * (100 - percent)) / 100)
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

/** 次要的字用正文色的百分之几；从 least 起，淡到在底色上还看得清为止。 */
function share(text: string, under: Rgb, least: number): number {
  for (let p = least; p < 100; p++) if (contrast(mix(rgb(text), under, p), under) >= 4.7) return p
  return 100
}
/** 选中的行，底色叠了一层 --fill-2。 */
const picked = (c: Shade, fill: number) => mix(rgb(c.text), rgb(c.panel), fill)

const soft = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`

const both = (light: string, dark: string) => `light-dark(${light}, ${dark})`

/** 主题和纸张要换掉的样式变量；默认的不用换。 */
export function variablesOf(id?: string, paper?: string): Record<string, string> {
  const p = paperOf(paper)
  return { ...themed(id), ...(p && { '--paper': both(p.light, p.dark), '--ink': both('#000', p.ink) }) }
}

function themed(id?: string): Record<string, string> {
  const { light: l, dark: d } = paletteOf(id)
  if (paletteOf(id) === PALETTES[0]) return {}
  const text = (light: number, dark: number) => both(soft(l.text, light), soft(d.text, dark))
  const word = (k: 'red' | 'green' | 'blue') => both(`color-mix(in oklab, ${l[k]} 60%, ${l.text})`, `color-mix(in oklab, ${d[k]} 60%, ${d.text})`)
  const white = (a: number) => `rgb(255 255 255 / ${a})`
  return {
    '--blue': both(l.blue, d.blue),
    '--green': both(l.green, d.green),
    '--orange': both(l.orange, d.orange),
    '--red': both(l.red, d.red),
    '--gray': both(`color-mix(in srgb, ${l.text} 55%, ${l.bg})`, `color-mix(in srgb, ${d.text} 60%, ${d.bg})`),
    '--on': both('#fff', d.bg),
    '--bg': both(l.bg, d.bg),
    '--label': both(l.text, d.text),
    '--label-2': text(share(l.text, rgb(l.bg), 74), share(d.text, rgb(d.panel), 68)),
    '--label-picked': text(share(l.text, picked(l, 15), 78), share(d.text, picked(d, 18), 72)),
    '--red-text': word('red'),
    '--green-text': word('green'),
    '--blue-text': word('blue'),
    '--label-3': text(38, 34),
    '--fill': text(9, 10),
    '--fill-2': text(15, 18),
    '--fill-3': text(23, 27),
    '--hint': text(54, 48),
    '--card': both(white(0.5), soft(d.text, 6)),
    '--line': text(14, 13),
    '--glass': both(soft(l.panel, 82), soft(d.panel, 90)),
    '--rim': both(white(0.7), white(0.1)),
    '--paper': both('#fff', d.paper!),
    '--ink': both('#000', d.ink!),
    '--solid': both(l.panel, d.panel),
    '--float': both(soft(l.panel, 94), soft(d.panel, 95)),
    '--thumb': both('#fff', `color-mix(in srgb, ${d.text} 26%, ${d.panel})`),
    '--press': text(13, 20),
    '--lift': both(white(0.85), soft(d.text, 11)),
    '--chosen': both(white(0.75), soft(d.text, 7))
  }
}
