// 构建应用、打包 test/*.test.ts，然后用 node --test 并行运行全部测试；可传文件名片段筛选。
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { availableParallelism, getPriority, loadavg, setPriority, tmpdir } from 'node:os'
import { join } from 'node:path'

// 降低优先级，让前台应用保持流畅
if (getPriority() < 10) setPriority(10)
const only = process.argv.slice(2)
const files = readdirSync('test').filter((f) => /^[^.].*\.test\.(ts|mjs)$/.test(f) && (!only.length || only.some((o) => f.includes(o))))
const out = mkdtempSync(join(tmpdir(), 'zhupi-test-'))
const ts = files.filter((f) => f.endsWith('.ts'))
if (ts.length < files.length) spawnSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' })
if (ts.length) await build({
  entryPoints: ts.map((f) => `test/${f}`),
  outdir: out,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'error'
})
// 同时开太多应用时，界面测试会等到超时；机器已经在忙别的就再少开些，也多等一会儿
const busy = loadavg()[0] > availableParallelism()
const r = spawnSync(process.execPath, ['--test', `--test-concurrency=${busy ? 2 : 4}`, ...files.map((f) => (f.endsWith('.ts') ? join(out, f.replace('.ts', '.mjs')) : join('test', f)))], { stdio: 'inherit', env: { ZHUPI_SLOW: busy ? '3' : '1', ...process.env, ZHUPI_CACHE: join(out, 'cache') } })
rmSync(out, { recursive: true, force: true })
process.exit(r.status ?? 1)
