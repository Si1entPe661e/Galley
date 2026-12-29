#!/usr/bin/env node
// 录主页演示图时代替 Codex：按批注文字重放 edits.json 里真实 Codex 给过的修改，译文重放 tongues.json 里的
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const known = read('edits.json')
const tongues = read('tongues.json')
/** 应用里推荐的几个写作 Skill。 */
const SKILLS = {
  'academic-humanizer': 'Takes the AI tone out of papers and grant proposals',
  'anti-defensive-writing': 'Cuts hedging and self-doubt',
  humanizer: 'Takes the AI tone out of English prose',
  'writing-guide': 'How to write a paper, from Zhuang Liu’s lab at Princeton'
}
const skills = () => Object.entries(SKILLS).map(([name, description]) => {
  const dir = join(process.env.ZHUPI_SKILLS ?? join(tmpdir(), 'galley-demo-skills'), name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n`)
  return { name, description, path: join(dir, 'SKILL.md'), scope: 'user', enabled: true, pluginId: null }
})
let n = 0
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n')
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params } = JSON.parse(line)
  const ok = (result) => send({ id, result })
  if (method === 'account/read') ok({ account: { type: 'chatgpt', email: 'reader@example.com', planType: 'plus' }, requiresOpenaiAuth: true })
  else if (method === 'account/rateLimits/read') ok({ rateLimits: { primary: { usedPercent: 22, windowDurationMins: 300 }, secondary: { usedPercent: 41, windowDurationMins: 10080 } } })
  else if (method === 'model/list') ok({ data: [{ id: 'gpt-x', displayName: 'GPT-X', isDefault: true, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }] })
  else if (method === 'config/read') ok({ config: {} })
  else if (method === 'skills/list') ok({ data: [{ cwd: params.cwds[0], skills: skills(), errors: [] }] })
  else if (method === 'thread/start') ok({ thread: { id: `t${++n}`, turns: [] } })
  else if (method === 'turn/start') {
    const { threadId, input } = params
    const { text } = input[0]
    ok({ turn: { id: `u${++n}` } })
    const said = (text) => {
      send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', text: JSON.stringify(text) } } })
      send({ method: 'turn/completed', params: { threadId, turn: { status: 'completed', error: null } } })
    }
    const tongue = tongues[/^Translate into (.*)\.$/m.exec(text)?.[1]]
    if (tongue) return said({ sentences: [...text.matchAll(/^(\d+): (.*?)(?: \(⟦.*)?$/gm)].map(([, i, s]) => ({ number: Number(i), text: tongue[s] ?? s })) })
    await new Promise((r) => setTimeout(r, process.env.DEMO_WAIT ?? 1600))
    // 组里各条自己没有话，照这一组的要求找，再按选中的文字分出是哪一处
    const groups = [...text.matchAll(/<group name="[^"]*" annotations="([^"]*)">\n([\s\S]*?)\n<\/group>/g)].map(([, ids, ask]) => [ids.split(', '), ask])
    const edits = [], replies = []
    for (const [, no, body] of text.matchAll(/<annotation id="(\d+)">([\s\S]*?)<\/annotation>/g)) {
      const quote = /selected text: (.*)/.exec(body)?.[1] ?? ''
      const ask = groups.find(([ids]) => ids.includes(no))?.[1]
      const found = known[/comment: ([\s\S]*)/.exec(body)[1].trim()] ?? known[ask]?.find((e) => e.original.startsWith(quote.slice(0, 20)))
      const { reply, ...edit } = found ?? {}
      if (reply) replies.push({ annotation: Number(no), text: reply })
      else if (edit.file) edits.push({ annotations: [Number(no)], ...edit })
    }
    said({ edits, replies })
  } else if (id !== undefined) ok({})
})
