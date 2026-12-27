import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Codex } from '../src/main/codex'
import { Docs, resolve } from '../src/main/docs'
import { type EditReply, PLAN_SCHEMA, shares, weigh } from '../src/main/prompt'
import type { Doc, Version } from '../src/shared/types'

const top = mkdtempSync(join(tmpdir(), 'zhupi-whole-'))
after(() => rmSync(top, { recursive: true, force: true }))

const table = (n: number, rows: number) =>
  `\\begin{tabular}{lrr}\n类别 & 处理组 & 对照组 \\\\\n${Array.from({ length: rows }, (_, i) => `第${i + 1}行 & ${n}${i}.25 & ${i}.5 \\\\`).join('\n')}\n观测值 & ${n} & ${n} \\\\\n\\end{tabular}\n`

/** 主文件在 Reports，表格在它外面的 tables 里，路径由命令拼成；另有一个论文没有用到的文件。 */
function project(name: string, count: number, rows: number) {
  const root = join(top, name, 'Reports')
  mkdirSync(root, { recursive: true })
  mkdirSync(join(top, name, 'tables'))
  for (let n = 1; n <= count; n++) writeFileSync(join(top, name, `tables/t${n}.tex`), table(n, rows))
  writeFileSync(join(root, 'notes.tex'), '论文没有用到。')
  writeFileSync(
    join(root, 'main.tex'),
    `% !TEX program = xelatex\n\\documentclass{ctexart}\n\\newcommand{\\showtable}[1]{\\begin{table}[!htbp]\\input{../tables/t#1.tex}\\end{table}\\clearpage}\n\\begin{document}\n正文写到了处理组。\n${Array.from({ length: count }, (_, i) => `\\showtable{${i + 1}}`).join('\n')}\n\\end{document}\n`
  )
  writeFileSync(join(root, 'main.pdf'), '%PDF-1.5 placeholder')
  return root
}

const WORDS: Record<string, string> = { 类别: 'Category', 处理组: 'Treatment', 对照组: 'Control', 观测值: 'Observations' }

/** 假的 Codex：记下收到的内容，逐格翻译表格。 */
function fake(answer: (files: [string, string][], text: string) => EditReply) {
  const seen: { plan: boolean; text: string }[] = []
  let now = 0
  const most = { hands: 0 }
  const codex = Object.assign(new EventEmitter(), {
    state: { models: [] },
    thread: async () => String(seen.length),
    ask: async (_t: string, { text }: { text: string }, schema: unknown) => {
      const plan = schema === PLAN_SCHEMA
      seen.push({ plan, text })
      const files = [...text.matchAll(/<file path="([^"]+)">\n([\s\S]*?)\n<\/file>/g)].map((m): [string, string] => [m[1], m[2]])
      if (plan) return { decisions: '处理组 → Treatment', files: files.map((f) => f[0]).filter((f) => f.startsWith('../tables')) }
      most.hands = Math.max(most.hands, ++now)
      await new Promise((r) => setTimeout(r, 20))
      now--
      return answer(files, text)
    }
  })
  return { codex: codex as unknown as Codex, seen, most }
}

const translate = (files: [string, string][]): EditReply => ({
  edits: files
    .filter(([p]) => p.includes('tables/'))
    .flatMap(([file, text]) => text.split('\n').filter((l) => Object.keys(WORDS).some((w) => l.includes(w))).map((l) => ({ annotations: [], file, original: l, candidates: [Object.entries(WORDS).reduce((s, [a, b]) => s.replace(a, b), l)] }))),
  replies: []
})

async function submit(root: string, codex: Codex, parent?: (d: Doc) => string) {
  const docs = new Docs(codex, join(root, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const doc = await docs.open(root, 'main.pdf')
  const finished = new Promise<Version>((res, rej) => {
    docs.on('finished', (_d, v) => res(v))
    docs.on('doc', (d: Doc) => d.versions.some((v) => v.status === 'failed') && rej(new Error(d.versions.at(-1)!.error)))
  })
  await docs.submit(doc.id, parent?.(doc) ?? doc.versions[0].id, '表格里的中文换成英文')
  const v = await finished
  await docs.flush()
  return { docs, doc: docs.get(doc.id), v }
}

test('表格在文件夹之外、路径由命令拼成：照样交给 Codex，改完能排版、能写回', { timeout: 90000 }, async () => {
  const root = project('small', 2, 3)
  const { codex, seen } = fake((files) => translate(files))
  const { docs, doc, v } = await submit(root, codex)
  assert.equal(seen.length, 1)
  assert.match(seen[0].text, /<file path="\.\.\/tables\/t2\.tex">/)
  assert.doesNotMatch(seen[0].text, /论文没有用到/)
  assert.ok(v.pdf && !v.buildError, v.buildError)
  // 一张表改了两行，仍是一处
  assert.deepEqual(v.changes.map((c) => c.file), ['../tables/t1.tex', '../tables/t2.tex'])
  assert.match(v.changes[0].candidates[0], /^\\begin\{tabular\}[\s\S]*Treatment[\s\S]*Observations[\s\S]*\\end\{tabular\}$/)
  assert.deepEqual(readFileSync(join(root, '../tables/t1.tex'), 'utf8'), table(1, 3), '原文件没有动')
  const rects = await docs.sourceRects(doc.id, v.id, '../tables/t1.tex', 0, 60, [595.276, 841.89])
  assert.ok(rects.length && rects.every((r) => r.page === 1), '找得到位置')
  // 没有改动时不会多出版本
  await docs.pull()
  assert.equal(docs.get(doc.id).versions.length, 2)
  await docs.writeBack(doc.id, v.id)
  assert.match(readFileSync(join(root, '../tables/t1.tex'), 'utf8'), /Treatment/)
  await docs.pull()
  assert.equal(docs.get(doc.id).versions.length, 2)
  await docs.flush()
})

/** 三章的论文；only 是 \\includeonly 里写的，空着就都排。 */
const book = (only: string) => `\\documentclass{book}\n${only && `\\includeonly{${only}}\n`}\\begin{document}\n\\include{ch1}\n\\include{ch2}\n\\include{ch3}\n\\end{document}\n`
const chapter = (n: number) => `\\chapter{Title ${n}}\nThis is a very important chapter ${n}.\n`

function thesis(name: string, only: string) {
  const root = join(top, name)
  mkdirSync(root)
  writeFileSync(join(root, 'main.tex'), book(only))
  for (const n of [1, 2, 3]) writeFileSync(join(root, `ch${n}.tex`), chapter(n))
  writeFileSync(join(root, 'main.pdf'), '%PDF-1.5 placeholder')
  return root
}

/** 假的 Codex：每一章都改，没有给它的也改。 */
const shorten = (files: [string, string][]): EditReply => ({
  edits: [...files, ...[1, 2, 3].map((n): [string, string] => [`ch${n}.tex`, chapter(n)])]
    .filter(([p], i, all) => p !== 'main.tex' && all.findIndex((x) => x[0] === p) === i)
    .map(([file, text]) => ({ annotations: [], file, original: text.split('\n')[1], candidates: [text.split('\n')[1].replace(/very important|key/, (w) => (w === 'key' ? 'main' : 'key'))] })),
  replies: []
})
const sent = (text: string) => [...text.matchAll(/<file path="([^"]+)">/g)].map((m) => m[1])
const read = (root: string, n: number) => readFileSync(join(root, `ch${n}.tex`), 'utf8')

const finish = async (docs: Docs, start: () => Promise<void>) => {
  const finished = new Promise<Version>((res, rej) => {
    docs.once('finished', (_d, v) => res(v))
    docs.on('doc', (d: Doc) => d.versions.at(-1)!.status === 'failed' && rej(new Error(d.versions.at(-1)!.error)))
  })
  await start()
  return finished
}
const again = (docs: Docs, id: string, from: string) => finish(docs, () => docs.submit(id, from, '再精简'))

test('\\includeonly 只排一章：别的章不交给 Codex，不改，也不写回；换成排别的章就跟着换', { timeout: 90000 }, async () => {
  const root = thesis('only', 'ch2')
  const { codex, seen } = fake((files) => shorten(files))
  const { docs, doc, v } = await submit(root, codex)
  assert.deepEqual(sent(seen[0].text), ['main.tex', 'ch2.tex'])
  assert.deepEqual(v.changes.map((c) => c.file), ['ch2.tex'])
  assert.ok(v.pdf && !v.buildError, v.buildError)
  // 0.6.4 及以前靠这一项知道哪些文件里有用户写的字，没有排的几章也要在里面
  assert.deepEqual(doc.inputs, ['ch1.tex', 'ch2.tex', 'ch3.tex', 'main.tex'])

  // 没有排的一章在别处改了：不多出版本，写回时不碰它
  const mine = chapter(1) + 'My own words.\n'
  writeFileSync(join(root, 'ch1.tex'), mine)
  await docs.pull()
  assert.equal(docs.get(doc.id).versions.length, 2)
  assert.deepEqual((await docs.pendingWrites(doc.id, v.id)).map((f) => f.file), ['ch2.tex'])
  await docs.writeBack(doc.id, v.id)
  assert.equal(read(root, 1), mine)
  assert.equal(read(root, 3), chapter(3))
  assert.match(read(root, 2), /key/)
  await docs.pull()
  assert.equal(docs.get(doc.id).versions.length, 2)

  // 改成只排第一章
  writeFileSync(join(root, 'main.tex'), book('ch1'))
  await docs.pull()
  const now = docs.get(doc.id)
  assert.equal(now.versions.length, 3)
  seen.length = 0
  const next = await again(docs, doc.id, now.current)
  assert.deepEqual(sent(seen[0].text), ['main.tex', 'ch1.tex'])
  assert.match(seen[0].text, /My own words/)
  assert.deepEqual(next.changes.map((c) => c.file), ['ch1.tex'])
  assert.deepEqual((await docs.pendingWrites(doc.id, next.id)).map((f) => f.file), ['ch1.tex'])
  // 以前那一版仍只管第二章
  assert.ok(!(await docs.pendingWrites(doc.id, v.id)).some((f) => f.file === 'ch1.tex'))
  await docs.flush()
})

test('改过的一章后来不排了，再排出来时改动还在', { timeout: 90000 }, async () => {
  const root = thesis('back', '')
  let step = 0
  const { codex, seen } = fake((files) => {
    const main = files.find((f) => f[0] === 'main.tex')![1]
    if (!step++) return shorten(files)
    return { edits: [{ annotations: [], file: 'main.tex', original: main.split('\n')[1], candidates: [step === 2 ? '\\includeonly{ch2}\n\\begin{document}' : '\\includeonly{ch1,ch2,ch3}'] }], replies: [] }
  })
  const { docs, doc, v } = await submit(root, codex)
  assert.equal(v.changes.length, 3)
  const less = await again(docs, doc.id, v.id)
  assert.deepEqual(less.inputs, ['ch2.tex', 'main.tex'])
  const more = await again(docs, doc.id, less.id)
  assert.deepEqual(sent(seen[2].text), ['main.tex', 'ch2.tex'])
  assert.deepEqual((await docs.pendingWrites(doc.id, more.id)).map((f) => f.file).sort(), ['ch1.tex', 'ch2.tex', 'ch3.tex', 'main.tex'])
  for (const n of [1, 2, 3]) assert.match(await docs.source(doc.id, more.id, `ch${n}.tex`), /key/)
  const rects = await docs.sourceRects(doc.id, more.id, 'ch1.tex', 20, 40, [612, 792])
  assert.ok(rects.length)
  await docs.flush()
})

test('以前的记录里把没有排的几章也算在内：打开后改正，已经改到的也不写回', { timeout: 90000 }, async () => {
  const root = thesis('legacy', 'ch2')
  const { codex, seen } = fake((files) => shorten(files))
  const { docs, doc, v } = await submit(root, codex)
  await docs.flush()
  // 改成以前存下的样子
  const file = join(root, '.galley', readdirSync(join(root, '.galley')).find((f) => f.endsWith('.json') && !f.startsWith('.'))!)
  const old = JSON.parse(readFileSync(file, 'utf8'))
  old.inputs = ['ch1.tex', 'ch2.tex', 'ch3.tex', 'main.tex']
  for (const x of old.versions) {
    delete x.inputs
    for (const b of Object.values<any>(x.builds)) delete b.inputs
    x.sources['ch1.tex'] = x.sources['ch3.tex'] = old.versions[0].sources['ch1.tex']
  }
  const edited = old.versions.find((x: Version) => x.id === v.id)
  edited.sources['ch1.tex'] = edited.sources['ch2.tex']
  writeFileSync(file, JSON.stringify(old))

  const next = new Docs(codex, join(root, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  await next.open(root, 'main.pdf')
  assert.deepEqual((await next.pendingWrites(doc.id, v.id)).map((f) => f.file), ['ch2.tex'])
  seen.length = 0
  await again(next, doc.id, v.id)
  assert.deepEqual(sent(seen[0].text), ['main.tex', 'ch2.tex'])
  await next.flush()
})

/** 等到知道了最后一个版本排的是哪几章。 */
const learnt = async (docs: Docs, id: string) => {
  for (let i = 0; i < 300 && !docs.get(id).versions.at(-1)!.inputs; i++) await new Promise((r) => setTimeout(r, 100))
  return docs.get(id).versions.at(-1)!
}
/** 假的 Codex：第一次每章都改，之后依次把 \includeonly 换成 only 里的。 */
const including = (...only: string[]) => {
  let step = 0
  return fake((files) => {
    const main = files.find((f) => f[0] === 'main.tex')?.[1]
    if (!main || !step++) return shorten(files)
    const [line] = main.match(/\\includeonly.*\n|(?=\\begin\{document\})/)!
    const original = line || '\\begin{document}'
    const next = `\\includeonly{${only[step - 2]}}${line ? '\n' : '\n\\begin{document}'}`
    return { edits: [{ annotations: [], file: 'main.tex', original: original.trim(), candidates: [next.trim(), `${next.trim()} % again`] }], replies: [] }
  })
}

test('没有排的一章，在别处写的跟着带进排它的新版本，换方案时也在', { timeout: 90000 }, async () => {
  const root = thesis('hand', 'ch2')
  const { codex } = including('ch1,ch2,ch3')
  const { docs, doc, v } = await submit(root, codex)
  await docs.writeBack(doc.id, v.id)
  const mine = chapter(1) + 'My own words.\n'
  writeFileSync(join(root, 'ch1.tex'), mine)
  await docs.pull()
  assert.equal(docs.get(doc.id).versions.length, 2)
  const next = await again(docs, doc.id, v.id)
  assert.equal(await docs.source(doc.id, next.id, 'ch1.tex'), mine)
  assert.deepEqual((await docs.pendingWrites(doc.id, next.id)).map((f) => f.file), ['main.tex'])
  await docs.choose(doc.id, next.id, next.changes[0].id, 1)
  assert.match(await docs.source(doc.id, next.id, 'main.tex'), /again/)
  assert.equal(await docs.source(doc.id, next.id, 'ch1.tex'), mine)
  await docs.writeBack(doc.id, next.id)
  assert.equal(read(root, 1), mine)
  await docs.flush()
})

test('没有排的一章，在别处写的被排它的版本换掉以前先收成一个版本，以后还放得回去', { timeout: 90000 }, async () => {
  const root = thesis('over', '')
  const { codex } = fake((files) => shorten(files))
  const { docs, doc, v } = await submit(root, codex)
  writeFileSync(join(root, 'main.tex'), book('ch2'))
  await docs.pull()
  const less = await learnt(docs, doc.id)
  assert.deepEqual(less.inputs, ['ch2.tex', 'main.tex'])
  const mine = chapter(1) + 'My own words.\n'
  writeFileSync(join(root, 'ch1.tex'), mine)
  await docs.pull()
  assert.equal(docs.get(doc.id).versions.length, 3)

  await docs.writeBack(doc.id, v.id)
  assert.match(read(root, 1), /key/)
  const { versions } = docs.get(doc.id)
  assert.equal(versions.length, 4)
  assert.deepEqual(versions[3].changes.map((c) => c.file), ['ch1.tex'])

  // 回到没有排它的版本，不动它；只在收下它的那个版本里，换回来
  await docs.writeBack(doc.id, less.id)
  assert.match(read(root, 1), /key/)
  await docs.pull()
  await docs.writeBack(doc.id, versions[3].id)
  assert.equal(read(root, 1), mine)

  // 之后又写过别的，就不再换回去
  writeFileSync(join(root, 'ch1.tex'), mine + 'More.\n')
  assert.deepEqual(await docs.pendingWrites(doc.id, versions[3].id), [])
  assert.equal(docs.get(doc.id).versions.length, 4)
  await docs.flush()
})

test('改好的几章后来不排了：还没有写进文件的照样写进去，在别处又写过的不动；再排出来时都还在', { timeout: 90000 }, async () => {
  const root = thesis('kept', '')
  const { codex } = including('ch2', 'ch1,ch2,ch3')
  const { docs, doc, v } = await submit(root, codex)
  const less = await again(docs, doc.id, v.id)
  const mine = chapter(3) + 'My own words.\n'
  writeFileSync(join(root, 'ch3.tex'), mine)
  assert.deepEqual((await docs.pendingWrites(doc.id, less.id)).map((f) => f.file).sort(), ['ch1.tex', 'ch2.tex', 'main.tex'])
  await docs.writeBack(doc.id, less.id)
  assert.match(read(root, 1), /key/)
  assert.equal(read(root, 3), mine)
  // 在别处接着写第二章：第一章不会被当成改了回去
  writeFileSync(join(root, 'ch2.tex'), read(root, 2) + 'More.\n')
  await docs.pull()
  const hand = docs.get(doc.id).versions.at(-1)!
  assert.ok(hand.origin === 'import' && !hand.changes.some((c) => c.file === 'ch1.tex'))
  const more = await again(docs, doc.id, hand.id)
  assert.deepEqual((await docs.pendingWrites(doc.id, more.id)).map((f) => f.file), ['main.tex'])
  assert.match(await docs.source(doc.id, more.id, 'ch1.tex'), /key/)
  assert.equal(await docs.source(doc.id, more.id, 'ch3.tex'), mine)
  await docs.flush()
})

test('改好的几章和在别处改成只排一章的合并：没有排的也写进文件；写进去以后又在别处改回去的，不再写', { timeout: 90000 }, async () => {
  const root = thesis('mixed', '')
  const { codex } = fake((files, text) => {
    if (!text.includes('Versions: A = ')) return shorten(files)
    // 每一章用 A 的，主文件用 B 的
    return { passages: [...text.matchAll(/<difference [^>]*file="([^"]+)"/g)].map((m, i) => ({ difference: i + 1, use: m[1] === 'main.tex' ? 'B' : 'A', text: '' })), open: [], edits: [] } as any
  })
  const { docs, doc, v } = await submit(root, codex)
  writeFileSync(join(root, 'main.tex'), book('ch2'))
  await docs.pull()
  const less = await learnt(docs, doc.id)
  const merged = await finish(docs, () => docs.merge(doc.id, [v.id, less.id], ''))
  assert.deepEqual((await docs.pendingWrites(doc.id, merged.id)).map((f) => f.file), ['ch1.tex', 'ch2.tex', 'ch3.tex'])
  await docs.writeBack(doc.id, merged.id)
  for (const n of [1, 2, 3]) assert.match(read(root, n), /key/)
  // 只改了没有排的一章，不另起版本；同时改了别的，就记在新版本里
  writeFileSync(join(root, 'ch1.tex'), chapter(1))
  await docs.pull()
  assert.deepEqual([docs.get(doc.id).versions.length, await docs.pendingWrites(doc.id, merged.id)], [4, []])
  writeFileSync(join(root, 'ch2.tex'), read(root, 2) + 'More.\n')
  await docs.pull()
  assert.equal(docs.get(doc.id).versions.length, 5)
  assert.deepEqual((await docs.pendingWrites(doc.id, merged.id)).map((f) => f.file), ['ch2.tex'])
  await docs.flush()
})

test('没有排的一章：哪个版本里列着它的改动都一样，不交给 Codex；换成以前的版本时，自己后来写的不动', { timeout: 90000 }, async () => {
  const root = thesis('older', 'ch2')
  const { codex, seen } = fake((files) => shorten(files))
  const { docs, doc } = await submit(root, codex)
  const write = async (more: string) => {
    for (const n of [1, 2]) writeFileSync(join(root, `ch${n}.tex`), chapter(n) + more)
    await docs.pull()
    return learnt(docs, doc.id)
  }
  const [first] = [await write('One.\n'), await write('One.\nTwo.\n')]
  assert.deepEqual(first.changes.map((c) => c.file), ['ch1.tex', 'ch2.tex'])
  assert.deepEqual((await docs.pendingWrites(doc.id, first.id)).map((f) => f.file), ['ch2.tex'])
  // 不要自己写的那一句：从这个版本另起一个，它也列着第一章的改动
  await docs.choose(doc.id, first.id, first.changes[1].id, -1)
  const copy = docs.get(doc.id).versions.at(-1)!
  assert.ok(copy.origin === 'edit' && copy.changes.some((c) => c.file === 'ch1.tex'))
  seen.length = 0
  await again(docs, doc.id, copy.id)
  assert.deepEqual(sent(seen[0].text), ['main.tex', 'ch2.tex'])
  await docs.flush()
})

test('0.6.4 及以前改到了没有排的一章：换回原稿时放回去', { timeout: 90000 }, async () => {
  const root = thesis('hidden', 'ch2')
  const { codex } = fake((files) => shorten(files))
  const { docs, doc, v } = await submit(root, codex)
  // 当时也改了第一章，还写进了文件
  const e = (docs as any).entry(doc.id)
  const { text } = { text: chapter(1).replace('very important', 'key') }
  v.sources['ch1.tex'] = await e.store.put(text)
  v.changes.unshift({ ...v.changes[0], id: 'hidden', file: 'ch1.tex', original: 'very important', candidates: ['key'] })
  writeFileSync(join(root, 'ch1.tex'), text)
  e.doc.synced = v.id
  assert.deepEqual((await docs.pendingWrites(doc.id, doc.versions[0].id)).map((f) => f.file), ['ch1.tex'])
  await docs.writeBack(doc.id, doc.versions[0].id)
  assert.equal(read(root, 1), chapter(1))
  await docs.flush()
})

test('去掉 \\includeonly 以后有一章编译不过：每一章都交给 Codex', { timeout: 90000 }, async () => {
  const root = thesis('stuck', 'ch2')
  writeFileSync(join(root, 'ch1.tex'), chapter(1) + '\\input{tables/reg1}\n')
  const { codex, seen } = fake((_, text) => {
    if (text.includes('再精简')) return { edits: [{ annotations: [], file: 'ch1.tex', original: '\\input{tables/reg1}', candidates: ['% later'] }], replies: [] }
    return { edits: text.includes('\\includeonly{ch2}') ? [{ annotations: [], file: 'main.tex', original: '\\includeonly{ch2}', candidates: ['% all'] }] : [], replies: [] }
  })
  const { docs, doc, v } = await submit(root, codex)
  assert.ok(!v.pdf && /reg1/.test(v.buildError!), v.buildError)
  seen.length = 0
  const next = await again(docs, doc.id, v.id)
  assert.deepEqual(sent(seen[0].text), ['main.tex', 'ch1.tex', 'ch2.tex', 'ch3.tex'])
  assert.ok(next.pdf && !next.buildError, next.buildError)
  await docs.flush()
})

test('只排一章的论文改得编译不过了：没有排的几章仍不交给 Codex', { timeout: 90000 }, async () => {
  const root = thesis('broken', 'ch2')
  const { codex, seen } = fake((files) => ({ edits: files.filter(([f]) => f === 'ch2.tex').map(([file, t]) => ({ annotations: [], file, original: t.split('\n')[1], candidates: [t.split('\n')[1] + ' \\input{tables/reg1}'] })), replies: [] }))
  const { docs, doc, v } = await submit(root, codex)
  assert.ok(!v.pdf && /reg1/.test(v.buildError!), v.buildError)
  seen.length = 0
  await again(docs, doc.id, v.id)
  assert.deepEqual(sent(seen[0].text), ['main.tex', 'ch2.tex'])
  await docs.flush()
})

test('只排一章的论文在别处写得编译不过了：没有排的几章也不交给 Codex，不写回', { timeout: 90000 }, async () => {
  const root = thesis('slip', 'ch2')
  const { codex, seen } = fake((files) => shorten(files))
  const { docs, doc } = await submit(root, codex)
  writeFileSync(join(root, 'ch2.tex'), chapter(2) + '\\input{tables/reg1}\n')
  await docs.pull()
  const hand = () => docs.get(doc.id).versions.at(-1)!
  for (let i = 0; i < 600 && !hand().buildError; i++) await new Promise((r) => setTimeout(r, 50))
  assert.ok(hand().origin === 'import' && !hand().pdf && /reg1/.test(hand().buildError!), hand().buildError)
  seen.length = 0
  const next = await again(docs, doc.id, hand().id)
  assert.deepEqual(sent(seen[0].text), ['main.tex', 'ch2.tex'])
  assert.deepEqual((await docs.pendingWrites(doc.id, next.id)).map((f) => f.file), ['ch2.tex'])
  await docs.flush()
})

test('XeLaTeX 停在半途也会留下 PDF：后面还没有排到的几章照样改、照样写进文件', { timeout: 90000 }, async () => {
  for (const [name, only] of [['half', ''], ['half-only', 'ch1,ch2,ch3']]) {
    const root = thesis(name, only)
    writeFileSync(join(root, 'main.tex'), `% !TEX program = xelatex\n${book(only)}`)
    writeFileSync(join(root, 'ch2.tex'), chapter(2) + '\\input{tables/reg1}\n')
    const { codex } = fake((files) => shorten(files))
    const { docs, doc, v } = await submit(root, codex)
    assert.ok(v.pdf, v.buildError)
    assert.equal(v.inputs, undefined, '排了哪几章还不知道')
    assert.deepEqual((await docs.pendingWrites(doc.id, v.id)).map((f) => f.file), ['ch1.tex', 'ch2.tex', 'ch3.tex'])
    await docs.flush()
  }
})

test('在 0.6.4 里换过主文件：照原来的主文件记下的几章不算', { timeout: 90000 }, async () => {
  const root = thesis('moved', 'ch2')
  writeFileSync(join(root, 'whole.tex'), book(''))
  const { codex, seen } = fake((files) => shorten(files))
  const { docs, doc } = await submit(root, codex)
  // 它只清掉整篇论文的那一项
  Object.assign((docs as any).entry(doc.id).doc, { main: 'whole.tex', inputs: undefined })
  await docs.pull()
  assert.deepEqual(doc.versions[0].inputs, ['ch2.tex', 'main.tex'])
  seen.length = 0
  await again(docs, doc.id, doc.versions[0].id)
  assert.deepEqual(sent(seen[0].text).sort(), ['ch1.tex', 'ch2.tex', 'ch3.tex'])
  await docs.flush()
})

test('合并时，几个版本都没有排的一章不算差异，也不交给 Codex', { timeout: 90000 }, async () => {
  const root = thesis('merge', 'ch2')
  const { codex, seen } = fake((files, text) => {
    if (!text.includes('Versions: A = ')) return shorten(files)
    return { passages: [...text.matchAll(/<difference /g)].map((_, i) => ({ difference: i + 1, use: 'B', text: '' })), open: [], edits: [] } as any
  })
  const { docs, doc, v } = await submit(root, codex)
  writeFileSync(join(root, 'ch1.tex'), chapter(1) + 'My own words.\n')
  writeFileSync(join(root, 'ch2.tex'), chapter(2) + 'More.\n')
  await docs.pull()
  const mine = docs.get(doc.id).versions.at(-1)!
  assert.equal(mine.origin, 'import')
  assert.ok((await docs.compare(doc.id, [mine.id, v.id])).some((c) => c.file === 'ch1.tex'))
  seen.length = 0
  const merged = await finish(docs, () => docs.merge(doc.id, [mine.id, v.id], ''))
  assert.deepEqual(sent(seen[0].text), ['main.tex', 'ch2.tex'])
  assert.doesNotMatch(seen[0].text, /My own words/)
  assert.deepEqual([...new Set(merged.changes.map((c) => c.file))], ['ch2.tex'])
  assert.ok(!(await docs.pendingWrites(doc.id, merged.id)).some((f) => f.file === 'ch1.tex'))
  await docs.flush()
})

test('论文很长：先定下统一的写法，再分成几份同时改；写错的只重写那几处', { timeout: 150000 }, async () => {
  const root = project('large', 40, 260)
  let slip = true
  const { codex, seen, most } = fake((files, text) => {
    if (text.startsWith('Some edits')) return { edits: [{ annotations: [], file: '../tables/t1.tex', original: '观测值 & 1 & 1 \\\\', candidates: ['Observations & 1 & 1 \\\\'] }], replies: [] }
    const r = translate(files)
    const e = r.edits.find((x) => x.file === '../tables/t1.tex' && x.original.startsWith('观测值'))
    if (e && slip) (slip = false), (e.original = '观测值 & 不对')
    return r
  })
  const { v } = await submit(root, codex)
  assert.ok(seen[0].plan)
  assert.doesNotMatch(seen[0].text, /\d\.25/, '通读时略去数字')
  const parts = seen.filter((x) => !x.plan && !x.text.startsWith('Some edits'))
  assert.ok(parts.length > 2 && parts.every((x) => x.text.includes('处理组 → Treatment') && !x.text.includes('<file path="main.tex">')))
  assert.ok(most.hands > 1 && most.hands <= 6)
  assert.equal(seen.filter((x) => x.text.startsWith('Some edits')).length, 1)
  assert.equal(v.changes.length, 40)
  assert.ok(v.pdf && !v.buildError, v.buildError)
  for (const c of v.changes) assert.match(c.candidates[0], /Observations/)
})

test('以前编译到一半停掉、只存下半份 PDF 的版本：打开时认出来，重新编译', { timeout: 90000 }, async () => {
  const root = project('half', 1, 3)
  const { codex } = fake((files) => translate(files))
  const { doc, v } = await submit(root, codex)
  const good = v.pdf!
  const { createHash } = await import('node:crypto')
  const half = readFileSync(join(root, '.galley/objects', good)).subarray(0, 4000)
  const sha = createHash('sha256').update(half).digest('hex')
  writeFileSync(join(root, '.galley/objects', sha), half)
  const file = join(root, '.galley', readdirSync(join(root, '.galley')).find((f) => f.endsWith('.json') && !f.startsWith('.'))!)
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll(good, sha))

  const docs = new Docs(codex, join(root, '.data'), () => ({ model: null, effort: 'low', recents: [], lastPdf: {} }))
  const again = await docs.open(root, 'main.pdf')
  assert.equal(again.id, doc.id)
  const now = () => docs.get(doc.id).versions[1]
  assert.notEqual(now().pdf, sha)
  for (let i = 0; i < 300 && !now().pdf; i++) await new Promise((r) => setTimeout(r, 200))
  assert.ok(readFileSync(join(root, '.galley/objects', now().pdf!)).subarray(-1024).includes('%%EOF'))
  await docs.flush()
})

test('同一张表格里各写几个方案：逐个合成；不同批注的仍分开', () => {
  const text = '前文 & 甲\n\\begin{tblr}{colspec={ll}}\n甲 & 1 \\\\\n乙 & 2 \\\\\n丙 & 3 \\\\\n\\end{tblr}\n甲乙丙'
  const edit = (annotations: number[], original: string, ...candidates: string[]) => ({ annotations, file: 'a.tex', original, candidates })
  const note = (id: string) => ({ id }) as any
  const r = resolve({ edits: [edit([1], '甲 & 1', 'A & 1', 'a & 1'), edit([1], '乙 & 2', 'B & 2', 'b & 2'), edit([2], '丙 & 3', 'C & 3')], replies: [] }, { 'a.tex': text }, [note('x'), note('y')], [null, null])
  // 别的批注也改了这张表：只合到自己改的那几格，不然两处叠在一起
  assert.deepEqual(r.changes.map((c) => c.candidates), [['A & 1 \\\\\nB & 2', 'a & 1 \\\\\nb & 2'], ['C & 3']])
  const alone = resolve({ edits: [edit([1], '甲 & 1', 'A & 1', 'a & 1'), edit([1], '乙 & 2', 'B & 2', 'b & 2')], replies: [] }, { 'a.tex': text }, [note('x')], [null])
  assert.deepEqual(alone.changes.map((c) => c.candidates.map((x) => x.replace(/\s+/g, ' '))), [['\\begin{tblr}{colspec={ll}} A & 1 \\\\ B & 2 \\\\ 丙 & 3 \\\\ \\end{tblr}', '\\begin{tblr}{colspec={ll}} a & 1 \\\\ b & 2 \\\\ 丙 & 3 \\\\ \\end{tblr}']])
})

test('分份：不拆文件，不漏文件，每份不太大', () => {
  const all = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${i}.tex`, '表格'.repeat(i === 7 ? 20000 : 1500)]))
  const list = shares(all)
  assert.deepEqual(list.flatMap((x) => Object.keys(x)), Object.keys(all))
  assert.ok(list.every((x) => Object.keys(x).length === 1 || weigh(Object.values(x).join('')) <= 8000))
})
