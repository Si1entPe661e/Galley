import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newer, parseRelease } from '../src/shared/release'

test('版本号按数字比较', () => {
  for (const [a, b, r] of [['0.5.10', '0.5.9', true], ['v0.6.0', '0.5.99', true], ['1.0.0', '0.9.9', true], ['0.5.5', '0.5.5', false], ['0.5.4', '0.5.5', false]] as const) assert.equal(newer(a, b), r, `${a} > ${b}`)
})

test('只认带校验值的正式安装包', () => {
  const asset = { name: 'Galley-0.5.6.dmg', size: 10, digest: `sha256:${'a'.repeat(64)}`, browser_download_url: 'https://x/Galley-0.5.6.dmg' }
  const json = { tag_name: 'v0.5.6', html_url: 'https://x', assets: [{ name: 'notes.txt' }, asset] }
  assert.deepEqual(parseRelease(json), { version: '0.5.6', page: 'https://x', url: asset.browser_download_url, size: 10, sha256: 'a'.repeat(64) })
  assert.equal(parseRelease({ ...json, assets: [] }), null)
  assert.equal(parseRelease({ ...json, assets: [{ ...asset, digest: null }] }), null)
  assert.equal(parseRelease({ ...json, tag_name: 'nightly' }), null)
  assert.equal(parseRelease({ message: 'Not Found' }), null)
})
