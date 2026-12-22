import symbols from './symbols.json'

export type SymbolName = keyof typeof symbols

export function Icon({ name, size = 1 }: { name: SymbolName; size?: number }) {
  const s = symbols[name]
  const mask = `url(data:image/png;base64,${s.d}) center / 100% 100% no-repeat`
  return <i className="icon" style={{ width: s.w * size, height: s.h * size, mask, WebkitMask: mask }} />
}
