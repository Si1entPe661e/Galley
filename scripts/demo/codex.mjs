#!/usr/bin/env node
// 录主页演示图时代替 Codex：按批注文字重放 edits.json 里真实 Codex 给过的修改，译文重放 tongues.json 里的
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const known = read('edits.json')
const tongues = read('tongues.json')
let n = 0
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n')
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params } = JSON.parse(line)
  const ok = (result) => send({ id, result })
  if (method === 'account/read') ok({ account: { type: 'chatgpt', email: 'reader@example.com', planType: 'plus' }, requiresOpenaiAuth: true })
  else if (method === 'account/rateLimits/read') ok({ rateLimits: { primary: { usedPercent: 22, windowDurationMins: 300 }, secondary: { usedPercent: 41, windowDurationMins: 10080 } } })
  else if (method === 'model/list') ok({ data: [{ id: 'gpt-x', displayName: 'GPT-X', isDefault: true, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }] })
  else if (method === 'config/read') ok({ config: {} })
  else if (method === 'thread/start') ok({ thread: { id: `t${++n}`, turns: [] } })
  else if (method === 'turn/start') {
    const { threadId, input } = params
    ok({ turn: { id: `u${++n}` } })
    const said = (text) => {
      send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', text: JSON.stringify(text) } } })
      send({ method: 'turn/completed', params: { threadId, turn: { status: 'completed', error: null } } })
    }
    const tongue = tongues[/^Translate into (.*)\.$/m.exec(input[0].text)?.[1]]
    if (tongue) return said({ sentences: [...input[0].text.matchAll(/^(\d+): (.*?)(?: \(⟦.*)?$/gm)].map(([, i, s]) => ({ number: Number(i), text: tongue[s] ?? s })) })
    await new Promise((r) => setTimeout(r, process.env.DEMO_WAIT ?? 1600))
    const edits = [], replies = []
    for (const [, no, body] of input[0].text.matchAll(/<annotation id="(\d+)">([\s\S]*?)<\/annotation>/g)) {
      const { reply, ...edit } = known[/comment: ([\s\S]*)/.exec(body)[1].trim()] ?? {}
      if (reply) replies.push({ annotation: Number(no), text: reply })
      else if (edit.file) edits.push({ annotations: [Number(no)], ...edit })
    }
    said({ edits, replies })
  } else if (id !== undefined) ok({})
})
