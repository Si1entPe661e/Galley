import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { LANGUAGES, many, setLanguage, shown, tr } from '../src/shared/i18n'

const HAN = /[\u4e00-\u9fff]/

test('默认英文；存下的名称与错误随界面语言显示', () => {
  assert.equal(tr('Compare', '比较', '比較'), 'Compare')
  assert.deepEqual(['原稿', '版本 12', '缺少文件 a.tex', '已中断', '终稿', 'Draft'].map(shown), ['Original', 'Version 12', 'Missing file a.tex', 'Interrupted', '终稿', 'Draft'])
  setLanguage('zh')
  assert.deepEqual(['Original', 'Version 12', '版本 3', 'Couldn’t compile'].map(shown), ['原稿', '版本 12', '版本 3', '编译失败'])
  setLanguage('zh-Hant')
  assert.equal(tr('Compare', '比较', '比較'), '比較')
  assert.deepEqual(['Original', 'Version 12', '缺少文件 a.tex', '编译失败', 'Compiling took more than 10 minutes and was stopped', '已中断', '终稿'].map(shown), ['原稿', '版本 12', '缺少檔案 a.tex', '編譯失敗', '編譯超過 10 分鐘，已停止', '已中斷', '终稿'])
  // 存的时候是繁体，换了语言也认得
  setLanguage('zh')
  assert.deepEqual(['找不到 TeX', '編譯超過 10 分鐘，已停止'].map(shown), ['未找到 TeX', '编译超过 10 分钟，已停止'])
  setLanguage(undefined)
  assert.deepEqual([many(1, 'change'), many(3, 'change')], ['1 change', '3 changes'])
})

test('一轮没有做成时留下的说明，换了语言也跟着换', () => {
  const say = ['codex', 'tex', 'store'].flatMap((f) => [...readFileSync(`src/main/${f}.ts`, 'utf8').matchAll(/(?:Error|down|super|\?\?|: \[)\s*\(?tr\((['`])(.+?)\1, \1(.+?)\1, \1(.+?)\1\)/g)].map((m) => m.slice(2, 5).map((s) => s.replace(/\$\{.*?\}/g, 'x'))))
  // 不会存进版本里的几句
  const never = /^(Invalid object|The versions are|Couldn’t (find|move|save))/
  const kept = say.filter(([en]) => !never.test(en))
  assert.ok(kept.length > 12, String(kept.length))
  for (const [at, language] of (['en', 'zh', 'zh-Hant'] as const).entries()) {
    setLanguage(language)
    for (const all of kept) for (const s of all) assert.equal(shown(s), all[at])
  }
  setLanguage(undefined)
})

test('源代码里的中文都有对应的英文', () => {
  const files = readdirSync('src', { recursive: true }).map(String).filter((f) => /^(?!.*\/\._).*\.tsx?$/.test(f) && !f.endsWith('i18n.ts'))
  assert.ok(files.length > 30)
  assert.deepEqual(Object.values(LANGUAGES), ['English', '简体中文', '繁體中文'])
  const left = files.flatMap((f) => {
    const code = readFileSync(join('src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
    return code.split('\n').filter((l) => HAN.test(l) && !l.includes('tr(')).map((l) => `${f}: ${l.trim()}`)
  })
  // 推理强度表（几种语言写在表里）、中英文的版本名
  assert.deepEqual(left.filter((l) => !/none: \['None', '无', '無'\]|=== `版本 \$\{n\}`/.test(l)), [])
})
