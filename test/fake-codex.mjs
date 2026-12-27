#!/usr/bin/env node
// 界面测试用的 app-server 替身：按批注找到最相近的句子，返回可预期的改写。
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const HAN = /[\u4e00-\u9fff]/
const LEADS = ['In short, ', 'Put differently, ', 'Taken together, ', 'More precisely, ', 'By contrast, ', 'In practice, ', 'At this stage, ', 'On balance, ']
let n = 0
const stopped = new Set()

function sentences(text) {
  const out = []
  const body = text.replace(/^[ \t]*[\\%].*$/gm, '\n')
  for (const para of body.split(/\n\s*\n/)) for (const m of para.matchAll(/[^\s][\s\S]*?(?:[.](?=\s|$)|。)/g)) out.push(m[0])
  return out
}
// 对话：按消息里的字眼决定运行命令、改文件或直接回答
const chats = new Map()
const asks = new Map()
const ask = (method, params) => new Promise((r) => { const id = `q${++n}`; asks.set(id, r); send({ id, method, params }) })
const REPLY = `可以，先看 **两处**：

1. 摘要里的 $\\hat\\beta = 0.61$ 与表 1 不一致
2. \`sections/intro.tex\` 的首句偏空，见 [intro.tex](sections/intro.tex:3)

| 列 | 系数 |
| --- | ---: |
| (1) | −0.042 |
| (2) | −0.040 |

$$\\log p_{it} = \\beta\\, \\text{Exposed}_i \\times \\text{Post}_t + \\varepsilon_{it}$$

\`\`\`tex
\\input{sections/intro}
\`\`\`

<img src=x onerror="window.hacked=1">`

async function chat(threadId, turnId, input, clientId) {
  const t = chats.get(threadId)
  const text = input[0].text
  const items = []
  const emit = (item) => (items.push(item), send({ method: 'item/completed', params: { threadId, turnId, item } }))
  const say = async (body) => {
    const id = `m${++n}`
    send({ method: 'item/started', params: { threadId, turnId, item: { type: 'agentMessage', id, text: '' } } })
    for (let i = 0; i < body.length; i += 24) {
      if (stopped.has(turnId)) break
      send({ method: 'item/agentMessage/delta', params: { threadId, turnId, itemId: id, delta: body.slice(i, i + 24) } })
      await wait(text.includes('慢慢') ? 800 : Number(process.env.FAKE_TICK ?? 4))
    }
    emit({ type: 'agentMessage', id, text: body })
  }
  send({ method: 'turn/started', params: { threadId, turn: { id: turnId } } })
  emit({ type: 'userMessage', id: `m${++n}`, clientId, content: input })
  if (text.includes('等我收起')) while (!existsSync(join(process.env.ZHUPI_DATA, 'go'))) await wait(20)
  if (text.includes('命令')) {
    const run = { type: 'commandExecution', id: `m${++n}`, command: "/bin/zsh -lc 'pdflatex main.tex'", aggregatedOutput: null, status: 'inProgress' }
    send({ method: 'item/started', params: { threadId, turnId, item: run } })
    const { decision } = await ask('item/commandExecution/requestApproval', { threadId, turnId, itemId: run.id, command: run.command, reason: '需要写入项目外的缓存' })
    emit({ ...run, status: decision === 'accept' ? 'completed' : 'declined', aggregatedOutput: decision === 'accept' ? 'Output written on main.pdf' : null })
    await say(decision === 'accept' ? '已编译。' : '没有编译。')
  } else if (text.includes('改文件')) {
    const file = join(t.cwd, 'sections/intro.tex')
    writeFileSync(file, readFileSync(file, 'utf8').replace('Airports are important for cities.', 'Airports shape cities.'))
    emit({ type: 'fileChange', id: `m${++n}`, status: 'completed', changes: [{ path: file, kind: { type: 'update', move_path: null }, diff: '@@ -1,3 +1,3 @@\n \\section{Introduction}\n-Airports are important for cities.\n+Airports shape cities.\n' }] })
    await say('已改首句。')
  } else if (text.includes('表格换成英文')) {
    const paths = ['sections/data.tex', 'tables/loans.tex']
    for (const { file, original, candidates } of broad(text, paths.map((p) => ['', p, readFileSync(join(t.cwd, p), 'utf8')])))
      writeFileSync(join(t.cwd, file), readFileSync(join(t.cwd, file), 'utf8').replace(original, () => candidates[0]))
    emit({ type: 'fileChange', id: `m${++n}`, status: 'completed', changes: paths.map((p) => ({ path: join(t.cwd, p), kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-变量\n+Variable\n' })) })
    await say('表格已换成英文。')
  } else await say(HAN.test(text) ? REPLY : 'The estimate in the abstract is **4.2 percent**. Table 1, column (1) says the same.')
  const status = stopped.has(turnId) ? 'interrupted' : 'completed'
  t.turns.push({ id: turnId, items, error: null })
  if (t.save) writeFileSync(t.save, JSON.stringify([...chats]))
  send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status, error: null } } })
}

// Skill：列出测试目录里的，停用的只记在内存
const off = new Set()
const skills = () => {
  const home = process.env.ZHUPI_SKILLS
  if (!home || !existsSync(home)) return []
  return readdirSync(home).filter((n) => existsSync(join(home, n, 'SKILL.md'))).map((n) => {
    const path = join(realpathSync(join(home, n)), 'SKILL.md')
    const text = readFileSync(path, 'utf8')
    return { name: /^name: (.+)$/m.exec(text)[1], description: /^description: (.+)$/m.exec(text)[1].replace(/^"|"$/g, ''), path, scope: 'user', enabled: !off.has(path), pluginId: null }
  })
}

const bag = (s) => new Set(s.toLowerCase().match(/[a-z]{3,}|[\u4e00-\u9fff]/g) ?? [])

const ENGLISH = { 变量: 'Variable', 观测值: 'Observations', 均值: 'Mean', 标准差: 'SD', 中位数: 'Median', 借阅量: 'Loans', 晚间到馆人数: 'Evening visitors', 到馆人数: 'Visitors', 续借比例: 'Share of renewals', '周开放时间（小时）': 'Opening hours per week', '馆藏年龄（年）': 'Age of the collection (years)', 册: 'items', 人: 'people' }

/** 针对整篇的要求：“全文改写”改七十句，“表格换成英文”把表格整个换掉，“逐格换成英文”一行一处，另改一个宏；“改成双栏”只改整篇的版式。 */
function broad(text, files) {
  const annotations = text.includes('<annotation id="1">') ? [1] : []
  const edits = []
  if (text.includes('全文改写'))
    for (const [, file, body] of files.filter((f) => f[1].endsWith('body.tex')))
      for (const s of sentences(body).slice(0, 70)) edits.push({ annotations, file, original: s, candidates: [s.replace('在第', '就第').replace(/个观察窗口内/, '个窗口期而言').replace('，而', '；')] })
  if (text.includes('改成双栏'))
    for (const [, file, body] of files.filter((f) => f[2].includes('\\documentclass')))
      edits.push(
        { annotations, file, original: '\\documentclass[11pt]{article}', candidates: ['\\documentclass[11pt,twocolumn]{article}'] },
        { annotations, file, original: '\\begin{document}', candidates: ['\\usepackage{fancyhdr}\n\\pagestyle{fancy}\n\\fancyhf{}\n\\fancyhead[L]{Airport Noise}\n\\fancyfoot[C]{\\thepage}\n\\begin{document}'] }
      )
  if (text.includes('逐格换成英文'))
    for (const [, file, body] of files) {
      const own = /\\newcommand\{\\papertable\}/.exec(body)
      if (own) edits.push({ annotations, file, original: '\\newcommand{\\papertable}[5][\\small]{%', candidates: ['\\newcommand{\\papertable}[5][\\footnotesize]{%'] })
      const table = /\\begin\{tabular\}[\s\S]*?\\end\{tabular\}/.exec(body)?.[0]
      for (const row of table?.split('\n').filter((l) => Object.keys(ENGLISH).some((w) => l.includes(w))) ?? [])
        edits.push({ annotations, file, original: row, candidates: [Object.entries(ENGLISH).reduce((t, [zh, en]) => t.replaceAll(zh, en), row)] })
    }
  if (text.includes('表格换成英文')) {
    for (const [, file, body] of files) {
      const table = /\\begin\{tabular\}[\s\S]*?\\end\{tabular\}/.exec(body)?.[0]
      if (table?.includes('变量')) edits.push({ annotations, file, original: table, candidates: [1, 2].map((n) => Object.entries(ENGLISH).reduce((t, [zh, en]) => t.replaceAll(zh, n > 1 ? en.toLowerCase() : en), table)) })
      const lead = /表\\ref\{tab:loans\}[\s\S]*?\n\\papertable.*/.exec(body)?.[0]
      if (lead) edits.push({ annotations, file, original: lead, candidates: [lead.replaceAll('分馆—周度', '分馆每周')] })
      const next = /表\\ref\{tab:branches\}[^。]*。/.exec(body)?.[0]
      if (next) edits.push({ annotations, file, original: next, candidates: [next.replace('说明了两组分馆的界定', '列示两组分馆的划分标准')] })
    }
  }
  return edits
}

/** 看上去像译文的一串字，长短与原文相称；同一个词总是译成同一个。 */
const TERMS = '研究 机场 噪声 住宅 价格 附近 我们 发现 影响 之后 新的 跑道 估计 结果 数据 样本 城市 居民 距离 下降 显著 交易 分析 方法 变化 其中 相比 时间 地区 因此 文献 证据'.split(' ')
const translated = (text, language) =>
  language.includes('Chinese')
    ? text.replace(/⟦\d+⟧|[A-Za-z][A-Za-z'’-]*|(?<!^\d[\d.]*)\s+|\d+\.\d+|[,.;:?]/g, (m) => {
        if (m.startsWith('⟦')) return m
        if (/^\s/.test(m)) return ''
        if (/^[A-Za-z]/.test(m)) return m.length < 3 ? '' : TERMS[[...m.toLowerCase()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9973, 7) % TERMS.length]
        if (/^\d/.test(m)) return m
        return { ',': '，', '.': '。', ';': '；', ':': '：', '?': '？' }[m]
      })
    : `${language}: ${text}`

/** 会话 → 用户改过的翻译提示词的第一行；译文前面带上它，看得出照着哪一份译的。 */
const wishes = new Map()

function answer(text, plan, wish) {
  const into = /^Translate (?:the selected text )?into (.+)\./.exec(text)
  if (into && wish) {
    const { text: one, sentences } = answer(text)
    return one ? { text: `【${wish}】${one}` } : { sentences: sentences.map((s) => ({ ...s, text: `【${wish}】${s.text}` })) }
  }
  if (into && text.includes('<selected>')) return { text: translated(/<selected>\n([\s\S]*)\n<\/selected>/.exec(text)[1], into[1]) }
  if (into) return { sentences: [...text.matchAll(/^(\d+): (.*?)(?: \((?:⟦\d+⟧ = .*)\))?$/gm)].map(([, n, s]) => ({ number: Number(n), text: translated(s, into[1]) })) }
  if (text.includes('<original>')) {
    const original = /<original>\n([\s\S]*?)\n<\/original>/.exec(text)[1]
    const count = Number(/Write (\d+) new/.exec(text)[1])
    return { candidates: Array.from({ length: count }, (_, i) => `Rolled ${++n}: ${original.trim()}`) }
  }
  if (text.includes('Versions: A = ')) {
    // 合并：只有一种改法就用它；改法不同时，要求里写“都用 X”或“改写”就照办，否则留给用户决定
    const request = /<request>\n([\s\S]*?)\n<\/request>/.exec(text)?.[1] ?? ''
    const names = Object.fromEntries([.../Versions: (.*)\. The files/.exec(text)[1].matchAll(/(\w) = ([^;]+)/g)].map((m) => [m[2].trim(), m[1]]))
    const want = names[/都用(版本 \d+)/.exec(request)?.[1]]
    const out = { passages: [], open: [], edits: [] }
    for (const m of text.matchAll(/<difference id="(\d+)" file="[^"]*" state="undecided">([\s\S]*?)<\/difference>/g)) {
      const difference = Number(m[1])
      const own = [...m[2].matchAll(/<version id="(\w)">([\s\S]*?)<\/version>/g)].filter((v) => !v[2].startsWith('same as'))
      if (want) out.passages.push({ difference, use: want, text: '' })
      else if (own.length === 1) out.passages.push({ difference, use: own[0][1], text: '' })
      else if (request.includes('改写')) out.passages.push({ difference, use: 'new', text: 'Both versions agree on this point.' })
      else out.open.push({ difference, question: names['Original'] || Object.keys(names).some((k) => k.startsWith('Version')) ? `Which version should the paper follow here?` : `第 ${difference} 处以哪一版为准？` })
    }
    if (request.includes('加一句')) out.edits.push({ file: 'sections/method.tex', original: 'Standard errors are clustered by neighborhood.', candidates: ['Standard errors are clustered by neighborhood. Results are robust.'] })
    return out
  }
  const files = [...text.matchAll(/<file path="([^"]+)">\n([\s\S]*?)\n<\/file>/g)]
  // 怎么改已经写好了：长论文先分工，再各写自己那几个文件
  const next = process.env.ZHUPI_DATA && join(process.env.ZHUPI_DATA, 'next.json')
  if (next && existsSync(next)) {
    const all = JSON.parse(readFileSync(next, 'utf8'))
    if (plan) return { decisions: '', files: [...new Set(all.edits.map((x) => x.file))] }
    return { ...all, edits: all.edits.filter((x) => files.some((f) => f[1] === x.file)) }
  }
  const edits = []
  const replies = []
  const wide = broad(text, files)
  if (wide.length) return { edits: wide, replies }
  for (const m of text.matchAll(/<annotation id="(\d+)">([\s\S]*?)<\/annotation>/g)) {
    // 所选内容已经改过时，以现在的文字为准
    const now = /passage now: ([\s\S]*?)\n(?:passage before|versions)/.exec(m[2])?.[1]
    const quote = bag((now !== '(deleted)' && now) || (/selected text: ([\s\S]*?)\n(?:passage before|versions)/.exec(m[2])?.[1] ?? ''))
    const count = Number(/versions: (\d+)/.exec(m[2])[1])
    const comment = /comment: ([\s\S]*)/.exec(m[2])[1].trim()
    // 便签：“加一句 X”接在便签之前的那句后面，其余当成改旁边那一行
    const around = /nearby text: ([\s\S]*?)\n(?:passage before|versions)/.exec(m[2])?.[1].split('⟦note⟧')
    const more = around && /^(?:加一句|Add) ([\s\S]+)$/.exec(comment)?.[1]
    if (around) for (const w of bag(more ? around[0].slice(-120) : around[1].trim().split('\n')[0])) quote.add(w)
    if (/[?？]$/.test(comment)) {
      replies.push({ annotation: Number(m[1]), text: HAN.test(comment) ? '是的。' : 'Yes.' })
      continue
    }
    if (comment === '公式') {
      const [path, eq] = files.map((f) => [f[1], /\\begin\{equation\}[\s\S]*?\\end\{equation\}/.exec(f[2])?.[0]]).find((x) => x[1])
      edits.push({ annotations: [Number(m[1])], file: path, original: eq, candidates: [eq.replace('\n\\end{equation}', ' + \\lambda_{c}\n\\end{equation}')] })
      continue
    }
    let best = { score: 0 }
    for (const [, path, body] of files)
      for (const s of sentences(body)) {
        const b = bag(s)
        let hit = 0
        for (const w of quote) if (b.has(w)) hit++
        const score = hit / (quote.size + b.size - hit)
        if (score > best.score) best = { score, path, s }
      }
    if (!best.s) continue
    if (more) {
      edits.push({ annotations: [Number(m[1])], file: best.path, original: best.s, candidates: [`${best.s} ${more}`] })
      continue
    }
    const whole = /^(?:换成|Change to) ([\s\S]+)$/.exec(comment)
    if (whole) {
      edits.push({ annotations: [Number(m[1])], file: best.path, original: best.s, candidates: [whole[1]] })
      continue
    }
    const same = edits.find((x) => x.file === best.path && x.original === best.s)
    if (same) {
      same.annotations.push(Number(m[1]))
      continue
    }
    // “去掉 x”“强调 x”只动一个词
    const one = /^(去掉|强调) (.+)$/.exec(comment)
    if (one) {
      edits.push({ annotations: [Number(m[1])], file: best.path, original: best.s, candidates: [best.s.replace(one[2], one[1] === '去掉' ? '' : `\\emph{${one[2].trim()}} `)] })
      continue
    }
    const body = best.s.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())
    edits.push({ annotations: [Number(m[1])], file: best.path, original: best.s, candidates: (['删除', 'Delete'].includes(comment) || comment.startsWith('delete “')) ? [''] : LEADS.slice(0, count).map((l) => l + body) })
  }
  return { edits, replies }
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params, result } = JSON.parse(line)
  if (!method) return asks.get(id)?.(result)
  const save = process.env.ZHUPI_DATA && join(process.env.ZHUPI_DATA, 'threads.json')
  if (!chats.size && save && existsSync(save)) for (const [k, v] of JSON.parse(readFileSync(save, 'utf8'))) chats.set(k, v)
  const ok = (result) => send({ id, result })
  if (method === 'initialize') ok({})
  else if (method === 'config/read') ok({ config: {} })
  else if (method === 'account/read') ok({ account: { type: 'chatgpt', email: 'reader@example.com', planType: 'plus' }, requiresOpenaiAuth: true })
  else if (method === 'account/rateLimits/read') ok({ rateLimits: { primary: { usedPercent: 27, windowDurationMins: 300 }, secondary: { usedPercent: 61, windowDurationMins: 10080 } } })
  else if (method === 'model/list')
    ok({ data: [{ id: 'gpt-x', displayName: 'GPT-X', isDefault: true, defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['low', 'medium', 'high'].map((reasoningEffort) => ({ reasoningEffort })) }, ...(process.env.FAKE_THRIFTY ? [{ id: 'gpt-x-luna', displayName: 'GPT-X-Luna', description: 'Fast and affordable model.', isDefault: false, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] }] : [])] })
  else if (method === 'skills/list') ok({ data: [{ cwd: params.cwds[0], skills: skills(), errors: [] }] })
  else if (method === 'skills/config/write') (params.enabled ? off.delete(params.path) : off.add(params.path), ok({ effectiveEnabled: params.enabled }))
  else if (method === 'thread/start' && params.sandbox !== 'read-only') {
    const key = `chat${Date.now()}`
    chats.set(key, { cwd: params.cwd, config: params.config, told: [params.developerInstructions ?? null], turns: [], save })
    ok({ thread: { id: key, turns: [] } })
  } else if (method === 'thread/resume') ok({ thread: { id: params.threadId, turns: [] } })
  else if (method === 'thread/read') ok({ thread: { id: params.threadId, turns: chats.get(params.threadId).turns } })
  else if (method === 'thread/list')
    ok({ data: [...chats].filter(([, t]) => t.cwd === params.cwd).reverse().map(([id, t]) => ({ id, name: null, preview: t.turns[0]?.items[0].content[0].text ?? '', updatedAt: Date.now() / 1000 })) })
  else if (method === 'thread/inject_items') (chats.get(params.threadId).told.push(params.items[0].content[0].text), ok({}))
  else if (method === 'turn/interrupt' && chats.has(params.threadId)) (stopped.add(params.turnId), ok({}))
  else if (method === 'turn/start' && chats.has(params.threadId)) {
    const turn = `u${++n}`
    ok({ turn: { id: turn } })
    void chat(params.threadId, turn, params.input, params.clientUserMessageId)
  } else if (method === 'thread/start') {
    if (process.env.ZHUPI_DATA) appendFileSync(join(process.env.ZHUPI_DATA, 'models.txt'), `${params.model}\n`)
    const id = `t${++n}`
    const [first] = params.developerInstructions.split('\n')
    if (!first.startsWith('You translate')) wishes.set(id, first)
    if (process.env.ZHUPI_DATA) appendFileSync(join(process.env.ZHUPI_DATA, 'rules.jsonl'), JSON.stringify(params.developerInstructions) + '\n')
    ok({ thread: { id } })
  }
  else if (method === 'turn/interrupt') (stopped.add(params.threadId), ok({}))
  else if (method === 'turn/start') {
    const { threadId, input } = params
    ok({ turn: { id: `u${++n}` } })
    if (process.env.ZHUPI_DATA) appendFileSync(join(process.env.ZHUPI_DATA, 'asked.jsonl'), JSON.stringify(input) + '\n')
    const half = Number(process.env.FAKE_DELAY ?? 700) / 2
    const note = (method, p) => send({ method, params: { threadId, ...p } })
    note('turn/started', { turn: { id: 'turn' } })
    if (process.env.FAKE_DROP) {
      note('error', { willRetry: true, error: { message: 'Reconnecting... 1/5' } })
      await wait(half)
    }
    note('item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 0, delta: '**Weighing the opening' })
    note('item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 0, delta: ' sentence**' })
    await wait(half)
    const reply = process.env.FAKE_FAIL ? '' : JSON.stringify(answer(input[0].text, params.outputSchema?.required.includes('decisions'), wishes.get(threadId)))
    if (reply) note('item/started', { item: { type: 'agentMessage', id: 'm', text: '' } })
    // 各处都写完了，但整个答复还没有结束
    const hold = process.env.FAKE_HOLD ? reply.indexOf('"replies":[') + 11 : 0
    if (hold > 11) {
      note('item/agentMessage/delta', { itemId: 'm', delta: reply.slice(0, hold - 1) })
      await wait(1500)
      note('item/agentMessage/delta', { itemId: 'm', delta: reply.slice(hold - 1, hold) })
      while (!stopped.has(threadId) && !existsSync(join(process.env.ZHUPI_DATA, 'go'))) await wait(20)
    }
    const size = Math.ceil(reply.length / 20) || 1
    for (let i = hold ? 20 : 0; i < 20; i++) {
      if (stopped.has(threadId)) return
      if (reply) note('item/agentMessage/delta', { itemId: 'm', delta: reply.slice(i * size, (i + 1) * size) })
      await wait(half / 20)
    }
    if (stopped.has(threadId)) return
    if (process.env.FAKE_FAIL) return send({ method: 'turn/completed', params: { threadId, turn: { status: 'failed', error: { message: '额度已用完' } } } })
    send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', text: reply } } })
    send({ method: 'turn/completed', params: { threadId, turn: { status: 'completed', error: null } } })
  } else if (id !== undefined) ok({})
})
