import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Codex } from '../src/main/codex'
import { Docs } from '../src/main/docs'
import { stick } from '../src/shared/sticky'
import type { NewAnnotation, Version } from '../src/shared/types'

// 需要已登录的 Codex：ZHUPI_LIVE=1
const live = !!process.env.ZHUPI_LIVE
const dir = mkdtempSync(join(tmpdir(), 'zhupi-live-'))
const codex = new Codex(() => {})
after(() => {
  codex.dispose()
  rmSync(dir, { recursive: true, force: true })
})

const mark = (quote: string, comment: string, draws: number, pdf: string): NewAnnotation => ({
  kind: 'text', quote, comment, draws, pdf, pageSize: [595.276, 841.89], rects: [{ page: 1, x: 0.15, y: 0.4, w: 0.6, h: 0.02 }]
})

test('批注 → 多方案 → 选择 → 再抽 → 写回', { skip: !live, timeout: 180000 }, async () => {
  cpSync(join(process.cwd(), 'test/fixtures/paper'), dir, { recursive: true, filter: (s) => !/\/\._/.test(s) })
  const settings = { model: null, effort: 'low', recents: [], lastPdf: {} }
  const docs = new Docs(codex, join(dir, '.data'), () => settings)
  const t0 = Date.now()
  const log = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`)
  const doc = await docs.open(dir, 'main.pdf')
  const root = doc.versions[0]
  await docs.addAnnotation(doc.id, root.id, mark('Airports are important for cities. A lot of people live near airports', '改得简洁有力，写三个版本', 1, root.pdf!))
  await docs.addAnnotation(doc.id, root.id, mark('This paper look at what happens to the housing prices', '改语法', 1, root.pdf!))
  await docs.addAnnotation(doc.id, root.id, mark('This is larger than the consensus range', '这里引用的文献是哪一年的？', 1, root.pdf!))
  const finished = new Promise<Version>((res, rej) => {
    docs.on('finished', (_d, v) => res(v))
    docs.on('doc', (d) => d.versions.some((v: Version) => v.status === 'failed') && rej(new Error(d.versions.at(-1).error)))
  })
  await docs.submit(doc.id, root.id, '')
  const v = await finished
  log(`status ${v.status}`)
  for (const c of v.changes) console.log(c.file, c.offset, JSON.stringify(c.original), '\n  →', c.candidates.map((x) => JSON.stringify(x)).join('\n  → '))
  console.log('replies', v.replies, 'build', v.buildError)
  assert.equal(v.status, 'ready')
  assert.ok(v.pdf && v.pdf !== root.pdf)
  assert.ok(v.changes.some((c) => c.candidates.length >= 3), '批注里写明的方案数要生效')
  assert.equal(v.replies.length, 1)
  const c = v.changes.find((x) => x.candidates.length >= 3)!
  const n = c.candidates.length
  const pdf = v.pdf
  await Promise.all([docs.choose(doc.id, v.id, c.id, 1), docs.reroll(doc.id, v.id, c.id, 2, '更口语一点')])
  log(`choose + reroll → ${c.candidates.length}`)
  assert.equal(c.chosen, 1)
  assert.notEqual(v.pdf, pdf)
  assert.equal(c.candidates.length, n + 2)
  assert.ok(!readFileSync(join(dir, c.file), 'utf8').includes(c.candidates[1]))
  await docs.writeBack(doc.id, v.id)
  assert.ok(readFileSync(join(dir, c.file), 'utf8').includes(c.candidates[1]))
  await docs.flush()
})

test('对已改写与已删除的句子继续批注，同一句的几条意见合成一处', { skip: !live, timeout: 180000 }, async () => {
  const at = mkdtempSync(join(tmpdir(), 'zhupi-live-'))
  after(() => rmSync(at, { recursive: true, force: true }))
  cpSync(join(process.cwd(), 'test/fixtures/paper'), at, { recursive: true, filter: (s) => !/\/\._/.test(s) })
  const docs = new Docs(codex, join(at, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const doc = await docs.open(at, 'main.pdf')
  const run = async (from: Version) => {
    const done = new Promise<Version>((res, rej) => {
      docs.once('finished', (_d, v) => res(v))
      docs.on('doc', (d) => d.versions.some((v: Version) => v.status === 'failed') && rej(new Error(d.versions.at(-1).error)))
    })
    await docs.submit(doc.id, from.id, '')
    return done
  }
  const root = doc.versions[0]
  await docs.addAnnotation(doc.id, root.id, mark('Airports are important for cities.', '删掉这句', 1, root.pdf!))
  await docs.addAnnotation(doc.id, root.id, mark('The main challenge is that noise is not randomly assigned.', '改成：Noise exposure is endogenous.', 1, root.pdf!))
  const v = await run(root)
  const [gone, now] = [v.changes.find((c) => !c.candidates[0].trim())!, v.changes.find((c) => /endogenous/.test(c.candidates[0]))!]
  assert.ok(gone && now)
  const on = (c: { id: string }, quote: string, comment: string): NewAnnotation => ({ ...mark(quote, comment, 1, v.pdf!), changeIds: [c.id] })
  await docs.addAnnotation(doc.id, v.id, on(now, 'The main challenge is that noise', '前面加上 However,', ))
  await docs.addAnnotation(doc.id, v.id, on(now, 'endogenous', '把 endogenous 换成 non-random'))
  await docs.addAnnotation(doc.id, v.id, on(gone, 'Airports are important for cities.', '这句还是恢复吧'))
  const w = await run(v)
  for (const c of w.changes) console.log(JSON.stringify(c.original), '→', JSON.stringify(c.candidates[0]))
  assert.equal(w.replies.length, 0)
  const text = await docs.source(doc.id, w.id, now.file)
  assert.match(text, /However, noise exposure is non-?random\./i)
  assert.match(text, /Airports are important for cities\./)
  await docs.flush()
})

test('便签：没有选中文字，由 Codex 判断是补一句、改旁边那句还是回答', { skip: !live, timeout: 180000 }, async () => {
  const at = mkdtempSync(join(tmpdir(), 'zhupi-live-'))
  after(() => rmSync(at, { recursive: true, force: true }))
  cpSync(join(process.cwd(), 'test/fixtures/paper'), at, { recursive: true, filter: (s) => !/\/\._/.test(s) })
  const docs = new Docs(codex, join(at, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const doc = await docs.open(at, 'main.pdf')
  const root = doc.versions[0]
  // 样例第一页引言的各行，位置与 PDF 里一致
  const lines = [
    'Airports are important for cities. A lot of people live near airports, and these people are exposed',
    'to noise, and the noise is something that many researchers have been looking at for a long time',
    'in the literature [Nelson, 2004, Boes and Nuesch, 2011]. This paper look at what happens to',
    'the housing prices when a new runway is opened.',
    'The main challenge is that noise is not randomly assigned. Households who dislike noise',
    'move away, and airports are built where land is cheap. We address this by comparing homes',
    'just inside and just outside the new noise contour before and after the opening. The approach',
    'removes any fixed difference between the two groups.',
    'Our estimate implies that a one-decibel increase in average exposure lowers prices by',
    '0.61 percent. This is larger than the consensus range in Nelson [2004], which we attribute to',
    'the salience of a sudden change.',
    'The rest of the paper is organized as follows. Section 2 describes the design. Section 3'
  ].map((text, i) => ({ text, x0: 0.121, x1: 0.879, y0: 0.3584 + i * 0.0161, y1: 0.3714 + i * 0.0161 }))
  const size: [number, number] = [595.276, 841.89]
  const note = (row: number, comment: string): NewAnnotation => ({ kind: 'note', comment, draws: 1, pdf: root.pdf!, pageSize: size, ...stick(lines, 1, size, 0.93, lines[row].y0 + 0.006) })
  await docs.addAnnotation(doc.id, root.id, note(3, '这里补一句，说明样本是 2012 到 2019 年的房屋交易'))
  await docs.addAnnotation(doc.id, root.id, note(9, '说得太满了，语气弱一点'))
  await docs.addAnnotation(doc.id, root.id, note(11, '这一段在期刊文章里一般需要吗？'))
  const done = new Promise<Version>((res, rej) => {
    docs.once('finished', (_d, v) => res(v))
    docs.on('doc', (d) => d.versions.some((v: Version) => v.status === 'failed') && rej(new Error(d.versions.at(-1).error)))
  })
  await docs.submit(doc.id, root.id, '')
  const v = await done
  for (const c of v.changes) console.log(JSON.stringify(c.original), '→', JSON.stringify(c.candidates[0]))
  console.log('replies', v.replies)
  const text = await docs.source(doc.id, v.id, 'sections/intro.tex')
  const [before, after_] = [text.indexOf('runway is opened'), text.indexOf('The main challenge')]
  assert.ok(before > 0 && after_ > before, '两边原来的句子都还在')
  assert.match(text.slice(before, after_), /2012[\s\S]*2019/, '补在便签所在的地方')
  assert.ok(v.changes.some((c) => /consensus range/.test(c.original) && c.candidates[0] !== c.original), '改旁边那句')
  assert.equal(v.replies.length, 1)
  assert.match(text, /The rest of the paper is organized as follows/)
  assert.doesNotMatch(text, /[\u4e00-\u9fff]|⟦/, '便签本身没有写进论文')
  await docs.flush()
})

test('合并：措辞自行取舍，数字矛盾来问，答复后继续', { skip: !live, timeout: 240000 }, async () => {
  const at = mkdtempSync(join(tmpdir(), 'zhupi-live-'))
  after(() => rmSync(at, { recursive: true, force: true }))
  cpSync(join(process.cwd(), 'test/fixtures/paper'), at, { recursive: true, filter: (s) => !/\/\._/.test(s) })
  const docs = new Docs(codex, join(at, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const doc = await docs.open(at, 'main.pdf')
  const settled = () => new Promise<Version>((res, rej) => {
    const end = (f: () => void) => { docs.off('finished', ok); docs.off('conflict', ok); docs.off('doc', bad); f() }
    const ok = (_d: unknown, v: Version) => end(() => res(v))
    const bad = (d: { versions: Version[] }) => { const v = d.versions.find((x) => x.status === 'failed'); if (v) end(() => rej(new Error(v.error))) }
    docs.on('finished', ok); docs.on('conflict', ok); docs.on('doc', bad)
  })
  const root = doc.versions[0]
  const edit = async (list: [string, string][]) => {
    for (const [quote, comment] of list) await docs.addAnnotation(doc.id, root.id, mark(quote, comment, 1, root.pdf!))
    const done = settled()
    await docs.submit(doc.id, root.id, '')
    return done
  }
  const lead = 'lowers prices by $\\hat{\\beta}=0.61$ percent'
  const a = await edit([[lead, '只把 0.61 改成 0.74'], ['Airports are important for cities.', '改成：Airports are vital to cities.'], ['The approach removes any fixed difference between the two groups.', '删掉这句']])
  const b = await edit([[lead, '只把 0.61 改成 0.48'], ['Airports are important for cities.', '改成：Airports matter greatly for cities.'], ['The rest of the paper is organized as follows.', '改成：The paper proceeds as follows.']])
  let next = settled()
  await docs.merge(doc.id, [a.id, b.id], '')
  let v = await next
  for (const c of v.changes) console.log(c.conflict ? `? ${c.conflict.question}` : '=', JSON.stringify(c.original), '→', JSON.stringify(c.candidates), c.chosen)
  assert.equal(v.status, 'conflict')
  const open = v.changes.filter((c) => c.conflict)
  assert.ok(open.some((c) => /0\.74|0\.48/.test(c.original + c.candidates.join())), '数字矛盾要问')
  assert.ok(open.every((c) => c.conflict!.question))
  assert.ok(!open.some((c) => /organized|proceeds|fixed difference/.test(c.original + c.candidates.join())), '只有一边改过的不问')
  next = settled()
  docs.settle(doc.id, v.id, {}, '估计值以 0.48 为准，其余你来定')
  v = await next
  assert.equal(v.status, 'ready')
  assert.ok(v.pdf && !v.buildError, v.buildError)
  const tex = readFileSync(join(at, '.galley/objects', v.sources!['sections/intro.tex']), 'utf8')
  console.log(tex)
  assert.match(tex, /0\.48/)
  assert.doesNotMatch(tex, /0\.74|0\.61|removes any fixed difference/)
  assert.match(tex, /The paper proceeds as follows\./)
  await docs.flush()
})

test('没有批注，只有针对全文的要求：每张表格整个换掉', { skip: !live, timeout: 240000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhupi-live-'))
  after(() => rmSync(root, { recursive: true, force: true }))
  cpSync(join(process.cwd(), 'test/fixtures/report'), root, { recursive: true, filter: (s) => !/\/\._/.test(s) })
  const docs = new Docs(codex, join(root, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const doc = await docs.open(root, 'main.pdf')
  const finished = new Promise<Version>((res, rej) => {
    docs.on('finished', (_d, v) => res(v))
    docs.on('doc', (d) => d.versions.some((v: Version) => v.status === 'failed') && rej(new Error(d.versions.at(-1).error)))
  })
  await docs.submit(doc.id, doc.versions[0].id, '所有表格里的中文换成英文，包括标题和表注，正文不动')
  const v = await finished
  for (const c of v.changes) console.log(c.file, JSON.stringify(c.original.slice(0, 80)), '→', JSON.stringify(c.candidates[0].slice(0, 80)))
  assert.equal(v.status, 'ready')
  assert.ok(v.pdf && !v.buildError)
  for (const name of ['loans', 'branches']) {
    const own = v.changes.filter((c) => c.file === `tables/${name}.tex`)
    assert.equal(own.length, 1, `${name} 是一处修改`)
    assert.match(own[0].original, /\\begin\{tabular\}[\s\S]*\\end\{tabular\}/)
    assert.doesNotMatch(own[0].candidates[0], /\p{Script=Han}/u)
  }
  // 标题和表注可以一起改，也可以分几处改；正文一字不动
  const calls = /^\\papertable.*$/gm
  const [was, now] = await Promise.all([doc.versions[0].id, v.id].map((x) => docs.source(doc.id, x, 'sections/data.tex')))
  assert.equal(now.match(calls)?.length, 2)
  for (const call of now.match(calls)!) assert.doesNotMatch(call, /\p{Script=Han}/u)
  assert.equal(now.replace(calls, ''), was.replace(calls, ''))
  assert.ok(!v.changes.some((c) => c.file === 'sections/body.tex'))
  await docs.flush()
})
