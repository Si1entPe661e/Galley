// 检查提交说明是否符合 Conventional Commits，见 docs/releasing.md。提交时由 .githooks/commit-msg 传入文件；在 GitHub Actions 上从 COMMITS 读取这次推送的全部说明。
import { readFileSync } from 'node:fs'

const types = ['feat', 'fix', 'perf', 'refactor', 'style', 'docs', 'test', 'build', 'ci', 'chore', 'revert']
const header = new RegExp(`^(${types.join('|')})(\\([a-z0-9-]+\\))?!?: \\S.*$`)

function problem(message) {
  const [first, second] = message.split('\n')
  if (first.startsWith('Merge ')) return ''
  if (!header.test(first)) return `Write it as "type: what it does" or "type(scope): what it does". Types: ${types.join(', ')}.`
  if (first.length > 100) return `Keep the first line within 100 characters. It has ${first.length}.`
  if (first.endsWith('.')) return 'Leave out the period at the end of the first line.'
  if (second?.trim()) return 'Leave the second line blank.'
  return ''
}

const file = process.argv[2]
// 编辑器里以 # 开头的提示行和 commit -v 附上的改动，git 稍后才会去掉
const messages = file ? [readFileSync(file, 'utf8').replace(/^# -+ >8 -+\n[\s\S]*/m, '').replace(/^#.*\n?/gm, '').trimStart()] : JSON.parse(process.env.COMMITS || '[]') ?? []
for (const message of messages) {
  const why = problem(message)
  if (!why) continue
  console.error(`${message.split('\n')[0]}\n  ${why}\n  See docs/releasing.md.`)
  process.exitCode = 1
}
