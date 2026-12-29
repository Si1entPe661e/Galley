import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = readFileSync('src/renderer/styles.css', 'utf8').replace(/\/\*[^]*?\*\//g, '')

test('字号只用那几级', () => {
  const sizes = [...css.matchAll(/(?:font|font-size):[^;{}]*?\b[\d.]+px[^;{}]*/g)].map((m) => m[0]).filter((v) => !/^font: (\w+ )?var\(--\w+\)/.test(v))
  assert.deepEqual(sizes, [])
})

test('不写 Chromium 不认的字体名', () => {
  assert.deepEqual(css.match(/-apple-system|ui-(?:serif|monospace|rounded|sans-serif)/g), null)
})

test('论文页面和上面的改写文字不跟着界面的字体设置变', () => {
  const rule = css.match(/\.page, \.patch \{([^}]*)\}/)?.[1] ?? ''
  for (const v of ['-webkit-font-smoothing: antialiased', 'text-autospace: no-autospace', 'text-spacing-trim: normal']) assert.ok(rule.includes(v), v)
})

test('修改列表里两行的原文和新文字，长网址也能断行', () => {
  for (const selector of ['.row .brief', '.row q']) {
    const rule = css.split(selector + ' {')[1]?.split('}')[0] ?? ''
    assert.match(rule, /overflow-wrap: anywhere/, selector)
    assert.match(rule, /-webkit-line-clamp: 2/, selector)
  }
})
