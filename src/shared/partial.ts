/** 解析还没有写完的 JSON：补上缺的引号与括号，写到一半的键、数字和转义先略去。 */
export function partial(text: string): any {
  const from = text.indexOf('{')
  if (from < 0) return null
  const s = text.slice(from)
  const open: string[] = []
  // 退回到最近一处完整的位置时用
  let safe = { end: 0, close: '' }
  const closing = () => [...open].reverse().join('')
  let quoted = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '\\') i++
      else if (c === '"') quoted = false
    } else if (c === '"') quoted = true
    else if (c === '{' || c === '[') {
      open.push(c === '{' ? '}' : ']')
      safe = { end: i + 1, close: closing() }
    } else if (c === '}' || c === ']') {
      open.pop()
      safe = { end: i + 1, close: closing() }
      if (!open.length) break
    } else if (c === ',') safe = { end: i, close: closing() }
  }
  const tries = [s.slice(0, safe.end) + safe.close]
  if (quoted) tries.unshift(s.replace(/(^|[^\\])((?:\\\\)*)\\(?:u[\da-fA-F]{0,3})?$/, '$1$2') + '"' + closing())
  else if (!/[\w.+-]$/.test(s)) tries.unshift(s + closing())
  for (const t of tries)
    try {
      return JSON.parse(t)
    } catch {}
  return null
}
