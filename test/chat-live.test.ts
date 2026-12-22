import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Chats } from '../src/main/chat'
import { Codex } from '../src/main/codex'
import type { Chat, Settings } from '../src/shared/types'

// 需要已登录的 Codex：ZHUPI_LIVE=1。结束时删除测试产生的对话。
const live = !!process.env.ZHUPI_LIVE
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'zhupi-live-')))
const codex = new Codex(() => {})
after(() => {
  codex.dispose()
  rmSync(dir, { recursive: true, force: true })
})

test('Chat：真实 Codex 改文件、越界审批、历史', { skip: !live, timeout: 170000 }, async () => {
  const config = () => createHash('sha256').update(readFileSync(join(homedir(), '.codex/config.toml'))).digest('hex')
  const before = config()
  cpSync(join(process.cwd(), 'test/fixtures/paper'), dir, { recursive: true, filter: (s) => !/\/\._/.test(s) })
  const settings: Settings = { model: null, effort: 'low', recents: [dir], lastPdf: {} }
  const chats = new Chats(codex, () => settings, async (p) => Object.assign(settings, p))
  // 用户可能设了自动审核；这里要验证的是由人确认
  const rpc = codex.rpc.bind(codex)
  codex.rpc = (method, params) => rpc(method, method === 'thread/start' ? { ...params, approvalsReviewer: 'user' } : params)
  let streamed = 0
  const asked: string[] = []
  chats.on('chat', (u) => 'items' in u && streamed++)
  chats.on('request', (c: Chat) => {
    const r = c.requests[0]
    asked.push(`${r.kind}: ${r.text}`)
    setTimeout(() => chats.answer(dir, r.id, 'deny'))
  })
  const t0 = Date.now()
  const say = async (text: string) => {
    const done = new Promise<Chat>((r) => chats.once('finished', r))
    await chats.send(dir, text, 'main.pdf (source: main.tex)')
    const c = await done
    console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, c.items.map((i) => (i.type === 'step' ? `${i.kind}:${i.state}` : i.type === 'files' ? `files:${i.files.map((f) => `${f.path}+${f.added}-${f.removed}`)}` : `${i.type}:${i.text.slice(0, 60)}`)))
    return c
  }
  await chats.open(dir)
  let c: Chat
  try {
    c = await say('用 apply_patch 把 sections/intro.tex 里的 “Airports are important for cities.” 改成 “Airports shape cities.”，不改别处，不编译。最后只回答我现在打开的 PDF 的文件名。')
    assert.match(readFileSync(join(dir, 'sections/intro.tex'), 'utf8'), /Airports shape cities\./)
    assert.equal(c.items.filter((i) => i.type === 'user').length, 1, '自己的消息不重复')
    assert.ok(c.items.some((i) => i.type === 'files' && i.files[0].path === 'sections/intro.tex' && i.files[0].added === 1))
    const last = c.items.at(-1)!
    assert.ok(last.type === 'text' && /main\.pdf/.test(last.text))
    assert.ok(streamed > 3)

    c = await say('运行 curl -sI https://example.com ，沙箱里没有网络，请直接申请在沙箱外运行。如果被拒绝就停下，只回复“已停下”。')
    assert.ok(asked.some((a) => a.includes('curl')), asked.join('\n'))

    // 历史：列表、重新载入
    const id = c.threadId!
    const said = c.items.filter((i) => i.type === 'user').map((i) => 'text' in i && i.text)
    assert.ok((await chats.threads(dir)).some((t) => t.id === id && t.title.startsWith('用 apply_patch')))
    await chats.fresh(dir)
    await chats.load(dir, id)
    c = await chats.open(dir)
    assert.deepEqual(c.items.filter((i) => i.type === 'user').map((i) => 'text' in i && i.text), said)
    console.log('history', c.items.map((i) => i.type))
    assert.equal(config(), before, '不改动用户的 Codex 配置')
  } finally {
    const id = settings.chats?.[dir]
    if (id) await codex.rpc('thread/delete', { threadId: id }).then(() => console.log('deleted'), (e) => console.log('delete failed', e.message))
  }
})

test('Chat：真实 Codex 进行中追加消息、停止', { skip: !live, timeout: 100000 }, async () => {
  process.env.ZHUPI_EPHEMERAL = '1'
  const root = join(dir, 'steer')
  mkdirSync(root)
  const settings: Settings = { model: null, effort: 'low', recents: [root], lastPdf: {} }
  const other = new Codex(() => {})
  const chats = new Chats(other, () => settings, async (p) => Object.assign(settings, p))
  const methods: string[] = []
  const rpc = other.rpc.bind(other)
  other.rpc = async (method, params) => {
    const r = await rpc(method, params)
    methods.push(method)
    return r
  }
  /** 等到命令开始运行。 */
  const busy = async () => {
    for (;;) {
      const c = await chats.open(root)
      if (c.items.some((i) => i.type === 'step' && i.state === 'running')) return
      assert.ok(c.running, JSON.stringify(c.items))
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  try {
    let done = new Promise<Chat>((r) => chats.once('finished', r))
    await chats.send(root, '运行 sleep 6，结束后回复“甲”。', null)
    await busy()
    await chats.send(root, '改一下：结束后回复“乙”，不要回复“甲”。', null)
    let c = await done
    console.log('steer', c.items.map((i) => (i.type === 'step' ? `${i.kind}:${i.state}` : 'text' in i ? `${i.type}:${i.text}` : i.type)))
    assert.ok(methods.includes('turn/steer'), '在同一轮里追加')
    assert.equal(methods.filter((m) => m === 'turn/start').length, 1)
    assert.equal(c.items.filter((i) => i.type === 'user').length, 2)
    const last = c.items.at(-1)!
    assert.ok(last.type === 'text' && last.text.includes('乙'))

    done = new Promise<Chat>((r) => chats.once('finished', r))
    await chats.send(root, '运行 sleep 45，结束后回复“丙”。', null)
    for (const i of c.items) if (i.type === 'step') assert.notEqual(i.state, 'running')
    await busy()
    const t = Date.now()
    await chats.stop(root)
    c = await done
    console.log(`stop ${Date.now() - t}ms`)
    assert.ok(Date.now() - t < 10000)
    assert.equal(c.running, false)
    assert.ok(!c.items.some((i) => i.type === 'text' && i.text.includes('丙')))
  } finally {
    other.dispose()
  }
})

test('Chat：真实 Codex 遵守 Galley 提示词，修改、重启、清空都生效', { skip: !live, timeout: 100000 }, async () => {
  delete process.env.ZHUPI_EPHEMERAL
  const root = join(dir, 'prompt')
  mkdirSync(root)
  const settings: Settings = { model: null, effort: 'low', recents: [root], lastPdf: {}, prompt: '每次回答的最后单独一行写“〔甲〕”。' }
  const start = () => {
    const c = new Codex(() => {})
    return { codex: c, chats: new Chats(c, () => settings, async (p) => Object.assign(settings, p)) }
  }
  let ui = start()
  const say = async (text: string) => {
    const done = new Promise<Chat>((r) => ui.chats.once('finished', r))
    await ui.chats.send(root, text, null)
    const last = (await done).items.at(-1)!
    const out = 'text' in last ? last.text : last.type
    console.log('prompt', JSON.stringify(out))
    return out
  }
  try {
    assert.match(await say('一加一等于几？'), /〔甲〕$/)
    settings.prompt = '每次回答的最后单独一行写“〔乙〕”。'
    let a = await say('二加二等于几？')
    assert.ok(/〔乙〕$/.test(a) && !a.includes('〔甲〕'))
    ui.codex.dispose()
    settings.prompt = '每次回答的最后单独一行写“〔丙〕”。'
    ui = start()
    await ui.chats.open(root)
    a = await say('三加三等于几？')
    assert.ok(/〔丙〕$/.test(a) && !/〔[甲乙]〕/.test(a))
    settings.prompt = ''
    assert.doesNotMatch(await say('四加四等于几？'), /〔/)
    assert.deepEqual(settings.prompted, {})
    assert.equal((await ui.chats.open(root)).items.length, 8, '提示词不出现在对话里')
  } finally {
    const id = settings.chats?.[root]
    if (id) await ui.codex.rpc('thread/delete', { threadId: id }).then(() => console.log('deleted'), (e) => console.log('delete failed', e.message))
    ui.codex.dispose()
  }
})
