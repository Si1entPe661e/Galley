import { basename, dirname, extname, join, normalize, relative } from 'node:path'

// 另存为：主文件换个名字，和文件夹里不同的几个也换，都放在原来的旁边，引用它们的地方跟着改。
// 目录不变，图和没有改过的文件照旧找得到。

const posix = (p: string) => p.split('\\').join('/')
/** 注释换成一样长的空白，位置不变。 */
const masked = (s: string) => s.replace(/(^|[^\\])(%[^\n]*)/g, (_, a: string, c: string) => a + ' '.repeat(c.length))
const stem = (p: string) => basename(p, extname(p))

const TEX = ['.tex', '.ltx', '.tikz', '.bbl', '']
/** 哪些命令读文件，没有写扩展名时是哪一种。 */
const READS: [RegExp, string[]][] = [
  [/\\(?:input|include|subfile|subfileinclude|includestandalone|includeonly|excludeonly|InputIfFileExists|IfFileExists)\*?\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/dg, TEX],
  [/\\input\s+([^\s{}\\]+)/dg, TEX],
  [/\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/dg, ['.bib', '']],
  [/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/dg, ['.sty']],
  [/\\(?:documentclass|LoadClass)\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/dg, ['.cls']],
  [/\\bibliographystyle\s*\{([^{}]+)\}/dg, ['.bst']]
]
/** 目录和文件分开写的。 */
const IMPORTS = /\\(?:sub)?(?:import|inputfrom|includefrom)\*?\s*\{([^{}]*)\}\s*\{([^{}]+)\}/dg

interface Place {
  start: number
  end: number
  /** 指着哪个文件。 */
  file: string
  /** 写了扩展名没有。 */
  whole: boolean
}

/** 一个文件里引用了 texts 中哪几个，各写在哪里。 */
function places(texts: Record<string, string>, main: string, file: string): Place[] {
  const code = masked(texts[file])
  const dirs = [...new Set([dirname(main), dirname(file)])]
  const out: Place[] = []
  const add = (name: string, at: number, exts: string[], under = '') => {
    const clean = name.trim().replace(/^"|"$/g, '')
    if (!clean || /[\\#]/.test(clean)) return
    for (const dir of dirs)
      for (const ext of exts) {
        const hit = posix(normalize(join(dir, under, clean + ext)))
        if (!Object.hasOwn(texts, hit)) continue
        const start = at + name.indexOf(clean)
        out.push({ start, end: start + clean.length, file: hit, whole: !ext })
        return
      }
  }
  for (const [re, exts] of READS)
    for (const m of code.matchAll(re)) {
      let at = m.indices![1]![0]
      for (const part of m[1].split(',')) {
        add(part, at, exts)
        at += part.length + 1
      }
    }
  for (const m of code.matchAll(IMPORTS)) if (!/[\\#]/.test(m[1])) add(m[2], m.indices![2]![0], TEX, m[1].trim())
  return out
}

/**
 * texts 是这一版的全部源文件，changed 是和文件夹里不同的，to 是新的主文件，和 main 在同一个目录。
 * used 说一个文件排版时用到没有。给出要写的几个文件；free 说一个名字能不能用来写这些内容，不能的换一个，from 是原来的那个。
 */
export async function copied(texts: Record<string, string>, main: string, changed: string[], to: string, used: (file: string) => boolean, free: (file: string, text: string, from: string) => Promise<boolean>): Promise<Record<string, string>> {
  const from = Object.fromEntries(Object.keys(texts).map((f) => [f, places(texts, main, f)]))
  const met = new Set(Object.values(from).flatMap((list) => list.map((p) => p.file)))
  // 引用了要换名字的，自己也得换
  const moving = new Set([main, ...changed.filter((f) => met.has(f) || used(f))])
  for (let n = 0; n !== moving.size; ) {
    n = moving.size
    for (const [f, list] of Object.entries(from)) if (list.some((p) => p.file !== main && moving.has(p.file))) moving.add(f)
  }
  const [was, now] = [stem(main), stem(to)]
  // 别的几个的名字要写进 TeX 里，只用哪种编码都一样的字
  const plain = (now.startsWith(was) ? now.slice(was.length) : `-${now}`).replace(/[^\w.-]+/g, '-').replace(/-+$/, '')
  const tail = plain || '-copy'
  const tries = new Map<string, number>()
  const named = (f: string) => {
    if (f === main) return to
    const n = tries.get(f) ?? 1
    return posix(join(dirname(f), `${stem(f)}${tail}${n > 1 ? `-${n}` : ''}${extname(f)}`))
  }
  /** 换好引用的内容。 */
  const written = (f: string) => {
    let text = texts[f]
    for (const p of from[f].filter((p) => p.file !== main && moving.has(p.file)).sort((a, b) => b.start - a.start)) {
      const name = text.slice(p.start, p.end)
      const next = basename(named(p.file))
      text = text.slice(0, p.start + name.lastIndexOf('/') + 1) + (p.whole ? next : next.slice(0, -extname(next).length)) + text.slice(p.end)
    }
    if (f !== main) return text
    // 名字由命令拼成的找不到写在哪里，让 LaTeX 读的时候换
    const base = (p: string) => posix(relative(dirname(main), p))
    const lost = [...moving].filter((p) => p !== main && !met.has(p))
    if (!lost.length) return text
    const at = Math.max(0, masked(text).search(/\\documentclass/))
    return `${text.slice(0, at)}\\makeatletter\n${lost.map((p) => `\\declare@file@substitution{${base(p)}}{${base(named(p))}}\n`).join('')}\\makeatother\n${text.slice(at)}`
  }
  for (;;) {
    const out = Object.fromEntries([...moving].map((f) => [named(f), written(f)]))
    const taken: string[] = []
    for (const f of moving) if (f !== main && !(await free(named(f), out[named(f)], f))) taken.push(f)
    if (!taken.length) return out
    for (const f of taken) tries.set(f, (tries.get(f) ?? 1) + 1)
  }
}
