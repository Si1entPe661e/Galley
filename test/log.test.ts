import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { clearLog, flushLog, log, readLog, startLog } from '../src/main/log'

const dir = mkdtempSync(join(tmpdir(), 'galley-log-'))
after(() => rmSync(dir, { recursive: true, force: true }))

test('日志：开始前不记，密钥不写进去，长的截短，旧的清掉', async () => {
  log('app', 'too early')
  writeFileSync(join(dir, '2020-01-01-1.log'), '{"at":"old"}\n')
  writeFileSync(join(dir, 'notes.txt'), 'mine')
  await startLog(dir)
  assert.ok(!existsSync(join(dir, '2020-01-01-1.log')))

  log('codex', '→ turn/start', { text: 'hello', authToken: 'sk-123', deep: { apiKey: 'sk-456' }, bytes: Buffer.from('abc') })
  log('tex', 'pdflatex', 'line 1\nline 2', { ms: 1200, error: 'failed' })
  log('app', 'long', 'x'.repeat(500000))
  const all = await readLog()
  assert.deepEqual(all.map((e) => e.what), ['long', 'pdflatex', '→ turn/start'])
  assert.ok(all[0].data!.length < 21000)
  assert.deepEqual([all[1].ms, all[1].error, all[1].data], [1200, 'failed', 'line 1\nline 2'])
  assert.match(all[2].data!, /hello[^]*<3 bytes>/)
  const [file] = readdirSync(dir).filter((f) => f.endsWith('.log'))
  const text = readFileSync(join(dir, file), 'utf8')
  assert.ok(!/too early|sk-/.test(text))
  assert.ok(text.length < 420000)

  // 写满换一个文件
  for (let i = 0; i < 60; i++) {
    log('app', `big ${i}`, 'y'.repeat(390000))
    flushLog()
  }
  assert.ok(readdirSync(dir).filter((f) => f.endsWith('.log')).length > 2)
  assert.equal((await readLog())[0].what, 'big 59')

  await clearLog()
  assert.deepEqual(readdirSync(dir), ['notes.txt'])
  assert.deepEqual(await readLog(), [])
  log('app', 'after')
  assert.equal((await readLog()).length, 1)
})
