import type { Numbers } from '../shared/types'

/** 从第 i 个字起，依次取出连着的几组括号里的内容。 */
function groups(s: string, i: number): string[] {
  const out: string[] = []
  for (; s[i] === '{'; i++) {
    const from = i + 1
    for (let depth = 0; i < s.length; i++) {
      if (s[i] === '\\') i++
      else if (s[i] === '{') depth++
      else if (s[i] === '}' && !--depth) break
    }
    out.push(s.slice(from, i))
  }
  return out
}

/** 从编译留下的几个 .aux（照原来的字节读的）读出各个标签与文献的编号；一个也没有时为空。 */
export function numbersIn(files: Record<string, string>): Numbers | null {
  const aux = Object.entries(files).filter(([p]) => p.endsWith('.aux')).map(([, s]) => Buffer.from(s, 'latin1').toString('utf8')).join('\n')
  const out: Numbers = { refs: {}, cites: {} }
  const kinds = new Map<string, string>()
  for (const m of aux.matchAll(/^\\(newlabel|bibcite|zref@newlabel)(?=\{)/gm)) {
    const [key, value] = groups(aux, m.index + m[0].length)
    if (!key || value === undefined) continue
    // natbib 记着编号、年份和作者，别的只有编号
    const parts = groups(value, 0)
    if (m[1] === 'bibcite') out.cites[key] = parts.length > 3 ? { n: parts[0], year: parts[1], by: groups(parts[2], 0)[0] } : { n: value }
    else if (m[1] === 'zref@newlabel') {
      const [n, page, kind] = ['default', 'page', 'zc@type'].map((name) => groups(value, value.indexOf(`\\${name}{`) + name.length + 1)[0])
      if (n) out.refs[key] ??= { n, page }
      if (kind) kinds.set(key, kind)
    }
    // cleveref 另记一条，写着是图、表还是定理
    else if (key.endsWith('@cref')) kinds.set(key.slice(0, -5), kinds.get(key.slice(0, -5)) ?? /^\[([^\]]*)\]/.exec(parts[0])?.[1] ?? '')
    // hyperref 的锚点里也有，如 figure.caption.7
    else if (parts[0] && !/@xref|\\def|^\?\?/.test(parts[0])) out.refs[key] = { n: parts[0], page: parts[1], kind: /^(?:sub)*([a-zA-Z]+)\*?\./.exec(parts[3] ?? '')?.[1] }
  }
  for (const [key, kind] of kinds) if (out.refs[key]) out.refs[key].kind = kind.replace(/^(?:sub)+/, '')
  return Object.keys(out.refs).length + Object.keys(out.cites).length ? out : null
}
