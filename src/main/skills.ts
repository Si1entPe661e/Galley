import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { mentioned } from '../shared/mention'
import type { Skill } from '../shared/types'
import type { Codex } from './codex'
import { projectFiles } from './tex'

type Json = any

const IMAGE = /\.(png|jpe?g|gif|webp)$/i
/** 不超过这个长度的文字直接附上，更长的由 Codex 自己去读。 */
const INLINE = 60_000

const ORDER: Skill['scope'][] = ['project', 'user', 'plugin', 'system']

/** 在这个文件夹里可用的 Skill，由 Codex 列出。 */
export async function listSkills(codex: Codex, root: string | null): Promise<Skill[]> {
  const cwd = root ?? homedir()
  const { data } = await codex.rpc('skills/list', { cwds: [cwd], forceReload: true })
  const all: Skill[] = (data[0]?.skills ?? []).map((s: Json) => ({
    name: s.name,
    description: s.description.trim(),
    path: s.path,
    scope: s.pluginId ? 'plugin' : s.scope === 'repo' ? 'project' : s.scope === 'user' ? 'user' : 'system',
    enabled: s.enabled
  }))
  return all.sort((a, b) => ORDER.indexOf(a.scope) - ORDER.indexOf(b.scope) || a.name.localeCompare(b.name))
}

export interface References {
  /** 附在消息里的说明与内容，没有引用时为空。 */
  text: string
  images: string[]
}

/** 引用的别的论文和其中的批注：names 是 @ 后面写的，read 取出一条，图给出文件。 */
export interface Cites {
  names: string[]
  read(name: string, image: (path: string) => number): Promise<string>
}

/** 批注与要求里用 @ 引用的 Skill、文件和别处的批注。before 为消息中已有的图片数。 */
export async function references(codex: Codex, root: string, asks: string[], sources: Record<string, string>, before = 0, cites?: Cites): Promise<References> {
  const text = asks.join('\n')
  if (!text.includes('@')) return { text: '', images: [] }
  const [skills, files] = await Promise.all([listSkills(codex, root).catch(() => []), projectFiles(root)])
  const usable = skills.filter((s) => s.enabled)
  const names = mentioned(text, [...usable.map((s) => s.name), ...files, ...(cites?.names ?? [])])
  const images: string[] = []
  const parts: string[] = []
  for (const name of names) {
    if (cites?.names.includes(name)) {
      parts.push(await cites.read(name, (path) => before + images.push(path)))
      continue
    }
    const skill = usable.find((s) => s.name === name)
    if (skill) {
      parts.push(`<skill name="${name}" path="${skill.path}">\n${await readFile(skill.path, 'utf8')}\n</skill>`)
      continue
    }
    const path = join(root, name)
    if (name in sources) parts.push(`<reference name="${name}">included above</reference>`)
    else if (IMAGE.test(name)) parts.push(`<reference name="${name}">attached image ${before + images.push(path)}</reference>`)
    else {
      const body = (await stat(path)).size <= INLINE && !BINARY.has(extname(name).toLowerCase()) ? await readFile(path, 'utf8') : '\0'
      parts.push(body.includes('\0') ? `<reference name="${name}">read it from ${path}</reference>` : `<reference name="${name}">\n${body}\n</reference>`)
    }
  }
  return { text: parts.length ? `<references>\n${parts.join('\n\n')}\n</references>` : '', images }
}

const BINARY = new Set(['.pdf', '.docx', '.xlsx', '.pptx'])
