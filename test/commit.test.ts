import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const check = (commits: string, ...args: string[]) => spawnSync(process.execPath, ['scripts/commit.mjs', ...args], { env: { ...process.env, COMMITS: commits }, encoding: 'utf8' })

test('符合 Conventional Commits 的提交说明', () => {
  for (const m of ['feat: add sticky notes', 'fix(tex): put accents back on their letters', 'feat(store)!: keep versions in one file\n\nBREAKING CHANGE: 0.6 cannot open them.', 'chore(release): 0.7.0', "Merge branch 'try'"]) assert.equal(check(JSON.stringify([m])).status, 0, m)
  for (const m of ['Add sticky notes', 'Galley 0.6.2', 'feature: add notes', 'Feat: add notes', 'feat:add notes', 'feat: ', 'feat(): add notes', 'feat: add notes.', 'feat: add notes\nand more', `feat: ${'a'.repeat(100)}`, '']) assert.equal(check(JSON.stringify([m])).status, 1, m)
})

test('一次推送里有一条不合格就报出那一条', () => {
  const r = check(JSON.stringify(['fix: one', 'Two', 'docs: three']))
  assert.equal(r.status, 1)
  assert.match(r.stderr, /^Two\n/)
  assert.doesNotMatch(r.stderr, /one|three/)
  for (const none of ['', '[]', 'null']) assert.equal(check(none).status, 0)
})

test('编辑器留下的提示行不算', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhupi-commit-'))
  const file = join(dir, 'COMMIT_EDITMSG')
  writeFileSync(file, '\nfix: one\n# Please enter the commit message\n#\n')
  assert.equal(check('', file).status, 0)
  writeFileSync(file, 'fix: one\n# ------------------------ >8 ------------------------\n# Do not modify\ndiff --git a/x b/x\n')
  assert.equal(check('', file).status, 0)
  writeFileSync(file, 'One\n')
  assert.equal(check('', file).status, 1)
  rmSync(dir, { recursive: true, force: true })
})
