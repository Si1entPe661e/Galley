import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { many, setLanguage, shown, tr } from '../src/shared/i18n'

const HAN = /[\u4e00-\u9fff]/

test('默认英文；存下的名称与错误随界面语言显示', () => {
  assert.equal(tr('Compare', '比较'), 'Compare')
  assert.deepEqual(['原稿', '版本 12', '缺少文件 a.tex', '已中断', '终稿', 'Draft'].map(shown), ['Original', 'Version 12', 'Missing file a.tex', 'Interrupted', '终稿', 'Draft'])
  setLanguage('zh')
  assert.deepEqual(['Original', 'Version 12', '版本 3', 'Couldn’t compile'].map(shown), ['原稿', '版本 12', '版本 3', '编译失败'])
  setLanguage(undefined)
  assert.deepEqual([many(1, 'change'), many(3, 'change')], ['1 change', '3 changes'])
})

test('源代码里的中文都有对应的英文', () => {
  const files = readdirSync('src', { recursive: true }).map(String).filter((f) => /^(?!.*\/\._).*\.tsx?$/.test(f) && !f.endsWith('i18n.ts'))
  assert.ok(files.length > 30)
  const left = files.flatMap((f) => {
    const code = readFileSync(join('src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
    return code.split('\n').filter((l) => HAN.test(l) && !l.includes('tr(')).map((l) => `${f}: ${l.trim()}`)
  })
  // 语言自己的名称、推理强度表（成对写在表里）、两种语言的版本名
  assert.deepEqual(left.filter((l) => !/>中文<|none: \['None', '无'\]|=== `版本 \$\{n\}`/.test(l)), [])
})
