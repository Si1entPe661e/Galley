// 发布新版：检查仓库、跑完全部测试，再改版本号与更新记录、提交并推送。打包与发布由 GitHub Actions 完成，见 docs/releasing.md。
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const stop = (why) => {
  console.error(why)
  process.exit(1)
}
const git = (...args) => execFileSync('git', args, { stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim()
const ok = (cmd, ...args) => spawnSync(cmd, args, { stdio: 'inherit' }).status === 0

const level = ['major', 'minor', 'patch'].indexOf(process.argv[2])
if (level < 0) stop('Usage: pnpm run release patch | minor | major')
if (git('branch', '--show-current') !== 'main') stop('Switch to main first.')
if (git('status', '--porcelain')) stop('Commit or stash your changes first.')
git('fetch', '--quiet', '--tags', 'origin')
if (!ok('git', 'merge-base', '--is-ancestor', 'origin/main', 'HEAD')) stop('main is behind GitHub. Pull first.')

const pkg = readFileSync('package.json', 'utf8')
const { version } = JSON.parse(pkg)
if (!git('tag', '--list', `v${version}`)) stop(`${version} isn't published yet. Push a fix to main and it goes out under that number.`)
const log = readFileSync('CHANGELOG.md', 'utf8')
const notes = /^## Unreleased\n([\s\S]*?)(?=^## )/m.exec(log)?.[1] ?? ''
if (!/^- /m.test(notes)) stop('Nothing under Unreleased in CHANGELOG.md.')
const breaking = git('log', '--format=%h %B', `v${version}..HEAD`).match(/^[0-9a-f]+ [a-z]+(\([a-z0-9-]+\))?!: .*|^BREAKING[ -]CHANGE: .*/gm)
if (level === 2 && breaking) stop(`Breaking changes need at least a minor release:\n${breaking.join('\n')}`)

if (!ok('pnpm', 'run', 'check') || !ok(process.execPath, 'scripts/test.mjs')) stop('Not released: the checks failed.')
// 用真实论文走一遍的大测试只在本机有，小版本不跑
const papers = 'test/papers/run.mjs'
if (level < 2 && existsSync(papers) && !ok(process.execPath, papers)) stop('Not released: the paper tests failed.')

const next = version.split('.').map((n, i) => (i < level ? +n : i === level ? +n + 1 : 0)).join('.')
const date = new Date().toLocaleDateString('sv-SE')
writeFileSync('package.json', pkg.replace(`"version": "${version}"`, `"version": "${next}"`))
writeFileSync('CHANGELOG.md', log.replace('## Unreleased\n', `## Unreleased\n\n## ${next} - ${date}\n`))
git('commit', '--quiet', '-m', `chore(release): ${next}`, 'package.json', 'CHANGELOG.md')
git('push', '--quiet', 'origin', 'main')
console.log(`Galley ${next} is on its way: https://github.com/Si1entPe661e/Galley/actions`)
