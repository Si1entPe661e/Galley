import symbols from './symbols.json'

/** 自己画的。系统的翻译图标只许用来指 Apple 的翻译。 */
const drawn = {
  translate: { w: 22, h: 20, d: 'M1.6 4.6H11.8M6.7 1.8V4.6M9.8 4.6C8.9 8.2 6 11.4 2 13M3.6 4.6C4.5 7.4 6.5 9.9 9.2 11.5M10.7 18.2L15.4 7.4L20.1 18.2M12.3 14.6H18.5' },
  // 和它放在一起的，线条一样粗
  eye: { w: 24, h: 17, d: 'M1.4 8.5C3.7 4.2 7.5 1.6 12 1.6S20.3 4.2 22.6 8.5C20.3 12.8 16.5 15.4 12 15.4S3.7 12.8 1.4 8.5ZM8.8 8.5a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0Z' }
}
const svg = (s: { w: number; h: number; d: string }) =>
  `svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s.w} ${s.h}" fill="none" stroke="#000" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${s.d}"/></svg>`)}`

export type SymbolName = keyof typeof symbols | keyof typeof drawn

export function Icon({ name, size = 1 }: { name: SymbolName; size?: number }) {
  const s = name in drawn ? drawn[name as keyof typeof drawn] : symbols[name as keyof typeof symbols]
  const mask = `url("data:image/${name in drawn ? svg(s) : `png;base64,${s.d}`}") center / 100% 100% no-repeat`
  return <i className="icon" style={{ width: s.w * size, height: s.h * size, mask, WebkitMask: mask }} />
}

export const GitHub = () => (
  <svg viewBox="0 0 16 16" width="17" height="17" fill="currentColor" aria-hidden>
    <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
  </svg>
)
