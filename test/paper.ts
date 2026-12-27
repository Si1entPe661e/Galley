// 建一篇论文，用一台或几台“电脑”打开它，供存储方面的测试使用。不启动应用，也不真的编译。
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after } from 'node:test'
import type { Codex } from '../src/main/codex'
import { Docs } from '../src/main/docs'
import type { Doc, NewAnnotation, Settings } from '../src/shared/types'

export const top = mkdtempSync(join(tmpdir(), 'galley-record-'))
after(() => rmSync(top, { recursive: true, force: true }))

export const TEX = '\\documentclass{article}\n\\begin{document}\nWe study trade.\n\nIt grows slowly.\n\\end{document}\n'

let n = 0
/** 一篇论文；mac 是一台电脑：各有自己的设置，打开的是同一个文件夹。 */
export function paper(files: Record<string, string | Uint8Array> = { 'main.tex': TEX }) {
  const base = join(top, String(n++))
  const root = join(base, 'paper')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'main.pdf'), '%PDF-1.5 placeholder %%EOF')
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), data)
  }
  const mac = (me: string, name: string) => {
    const settings: Settings = { model: null, effort: 'low', recents: [root], lastPdf: {}, me, name }
    const docs = new Docs({ state: { models: [] }, on() {} } as unknown as Codex, join(base, 'data'), () => settings)
    // 不真的编译，刚写好的也不等
    Object.assign(docs, { baseline: async () => {}, recompile() {}, rebuild: async () => {}, quiet: 0 })
    const notices: string[] = []
    docs.on('notice', (text) => notices.push(text))
    return { docs, settings, notices, open: (fresh = false) => docs.open(root, 'main.pdf', fresh) }
  }
  const dir = join(root, '.galley')
  // 旁边有冲突副本时，名字最短的是它自己
  const file = () => join(dir, readdirSync(dir).filter((f) => f.endsWith('.json')).sort((a, b) => a.length - b.length)[0])
  const saved = (): Doc => JSON.parse(readFileSync(file(), 'utf8'))
  const backups = () => {
    const at = join(dir, 'backup', readdirSync(join(dir, 'backup')).find((f) => !f.startsWith('.'))!)
    return readdirSync(at).sort().map((f) => join(at, f))
  }
  return { base, root, dir, mac, file, saved, backups }
}

/** Codex 与编译都是假的：Codex 每次给出 ask 的结果，编译得到 typeset 的结果。 */
export const fake = (docs: Docs, ask: (prompt: string) => unknown, typeset: () => Promise<unknown> = async () => ({ pdf: Buffer.from('%PDF made %%EOF'), synctex: null, errors: [], inputs: [], took: 1 })) =>
  Object.assign(docs, { codex: { state: { models: [] }, on() {}, thread: async () => 'thread', ask: async (_: string, { text }: { text: string }) => ask(text) }, press: () => undefined, typeset })

export const until = async (ok: () => unknown) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10))
  assert.ok(ok())
}

export const note = (comment: string): NewAnnotation => ({ kind: 'text', quote: 'trade', rects: [{ page: 1, x: 0.1, y: 0.1, w: 0.1, h: 0.02 }], pdf: '0'.repeat(64), pageSize: [612, 792], comment, draws: 1 })
