import assert from 'node:assert/strict'
import { test } from 'node:test'

// 只用到切条的部分；查看器载入时要问浏览器，给它一个什么都答应的空壳
const shell: any = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : shell), apply: () => shell })
const page: any = { fonts: Object.assign([], { load: async () => [] }) }
Object.assign(globalThis, { Worker: class {}, document: new Proxy(page, { get: (t, k) => t[k] ?? shell }), window: new Proxy({} as any, { get: (t, k) => t[k] ?? shell }) })
const { INK, TextIndex } = await import('../src/renderer/pdf')
const { bandOf, footOf, severed } = await import('../src/renderer/bands')
const { outerOf } = await import('../src/renderer/laid')
const { flanked, wrappedEnd } = await import('../src/renderer/marks')

const [W, H] = [600, 800]
type Row = [text: string, x: number, base: number]
type Box = [x: number, y: number, w: number, h: number]
interface Page { rows: Row[]; boxes?: Box[]; columns?: boolean }

/** 印好的几页：几行字，字宽一律 5 pt，每个字占着自己那一格的中间；几块图，整块涂黑。 */
const printed = (...pages: Page[]) => {
  page.createElement = () => { const own = { width: 0, height: 0, ink: new Uint8ClampedArray(), getContext: () => ({ getImageData: () => ({ data: own.ink }) }) }; return own }
  const index = new TextIndex(pages.map(({ rows }) => {
    const out = { text: '', item: [] as number[], at: [] as number[], items: [] as any[] }
    rows.forEach(([str, x, y], id) => {
      out.items.push({ str, x: x / W, y: (y - 7.6) / H, w: (str.length * 5) / W, h: 10 / H, em: str.length / 2, font: 'body' })
      for (let k = 0; k < str.length; k++) out.item.push(id), out.at.push(k)
      out.text += str + '\n'
      out.item.push(-1)
      out.at.push(0)
    })
    return out
  }))
  const getPage = async (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: W * scale, height: H * scale }),
    render: ({ canvas }: { canvas: { width: number; height: number; ink: Uint8ClampedArray } }) => {
      const ink = (canvas.ink = new Uint8ClampedArray(4 * canvas.width * canvas.height).fill(255))
      const fill = (x0: number, x1: number, y0: number, y1: number) => { for (let y = y0 * INK; y < y1 * INK; y++) ink.fill(0, 4 * (y * canvas.width + x0 * INK + 2), 4 * (y * canvas.width + x1 * INK - 2)) }
      for (const [str, x, y] of pages[n - 1].rows) [...str].forEach((c, k) => c !== ' ' && fill(x + 5 * k, x + 5 * k + 5, y - 6, y))
      for (const [x, y, w, h] of pages[n - 1].boxes ?? []) fill(x, x + w, y, y + h)
      return { promise: Promise.resolve() }
    }
  })
  return { doc: { getPage }, sizes: pages.map((): [number, number] => [W, H]), index: Promise.resolve(index), edges: pages.map(({ columns = false }) => ({ left: 0.1, right: 0.9, columns })) } as any
}
type File = ReturnType<typeof printed>

const spot = async (id: string, old: File, was: string, fresh: File, now: string) => ({
  x: { id, file: 'main.tex', offset: 0, original: was, candidates: [now], chosen: 0, annotationIds: [], seen: true, rolling: 0 } as any,
  before: (await old.index).findTex(was)!,
  after: (await fresh.index).findTex(now)!
})
const read = async (file: File, rs: any[]) => { const it = await file.index; return rs.map((r) => it.inside(r).map((k: number) => it.words[k]).join(' ')) }
/** 各条从第几 pt 到第几 pt。 */
const span = (rs: any[]) => rs.map(({ page, lines: [l] }) => [page, Math.round(l.y0 * H), Math.round(l.y1 * H)])

const HEAD: Row = ['The first paragraph stays as it was printed before.', 60, 100]
const NOTE: Row = ['Prices are in thousands of dollars per year.', 60, 740]
const WAS = 'We find that prices fall near the airport.'
const NOW = 'We find that prices fall by three percent near the airport after the runway opened.'

test('换上去的只有这一段自己的几行：图注、脚注、上下的段落都不带进来，同一段里的两处合成一条', async () => {
  const more = 'Homes far away keep their value.'
  const old = printed({ rows: [HEAD, [`${WAS} This holds in`, 60, 130], ['every year of the sample and in every town. Homes far', 60, 142], ['away keep their value.', 60, 154], ['Figure 1. Prices before and after the opening.', 60, 260], NOTE], boxes: [[60, 190, 300, 50]] })
  const next = 'Homes far away still keep their value.'
  const fresh = printed({ rows: [HEAD, ['We find that prices fall by three percent near the airport', 60, 130], ['after the runway opened. This holds in every year of the', 60, 142], ['sample and in every town. Homes far away still keep', 60, 154], ['their value.', 60, 166], ['Figure 1. Prices before and after the opening.', 60, 272], NOTE], boxes: [[60, 202, 300, 50]] })
  const [a, b] = [await spot('a', old, WAS, fresh, NOW), await spot('b', old, more, fresh, next)]
  const one = (await bandOf(a, [b], old, fresh))!
  assert.deepEqual([one.ids, one.before.length, one.after.length], [['a', 'b'], 1, 1])
  assert.deepEqual(await read(old, one.before), ['we find that prices fall near the airport this holds in every year of the sample and in every town homes far away keep their value'])
  assert.deepEqual(await read(fresh, one.after), ['we find that prices fall by three percent near the airport after the runway opened this holds in every year of the sample and in every town homes far away still keep their value'])
  // 从哪一处问起都是同一条
  const two = (await bandOf(b, [a], old, fresh))!
  assert.deepEqual([two.before, two.after], [one.before, one.after])
  for (const [file, rs] of [[old, one.before], [fresh, one.after]] as const) assert.equal(await severed(file, rs[0]), false)
})

test('旁边绕着排的图表和图注，跟着这几行一起换，不从中间切开', async () => {
  const beside = (rows: string[]): Row[] => rows.map((s, k): Row => [s, 320, 130 + 12 * k])
  const box: Box[] = [[60, 124, 230, 50]]
  const caption: Row = ['Table 1. Prices in each town.', 60, 186]
  const old = printed({ rows: [HEAD, ...beside([WAS, 'This holds in every year of the sample', 'and in every town we could reach with', 'the survey. The table lists them all', 'from the north down to the south.', 'It ends with the towns on the coast.']), caption, NOTE], boxes: box })
  const fresh = printed({ rows: [HEAD, ...beside(['We find that prices fall by three percent', 'near the airport after the runway opened.', 'This holds in every year of the sample', 'and in every town we could reach with', 'the survey. The table lists them all', 'from the north down to the south.', 'It ends with the towns on the coast.']), caption, NOTE], boxes: box })
  const band = (await bandOf(await spot('a', old, WAS, fresh, NOW), [], old, fresh))!
  assert.match((await read(old, band.before)).join(), /table 1 prices in each town/)
  assert.deepEqual(span(band.before), [[1, 123, 192]])
  assert.deepEqual(span(band.after), [[1, 123, 204]])
})

test('跨页的一段：两页各切一条，页眉页脚留在原处；新的几行依次排进去', async () => {
  const top: Row = ['Airports and prices', 60, 50]
  const tail: Row = ['Another paragraph follows and it never changes.', 60, 160]
  const old = printed({ rows: [HEAD, [`${WAS} This holds in`, 60, 700], ['every year of the sample and in every', 60, 712]] }, { rows: [top, ['town we could reach.', 60, 100], tail] })
  const fresh = printed({ rows: [HEAD, ['We find that prices fall by three percent near the airport', 60, 700], ['after the runway opened. This holds in every', 60, 712]] }, { rows: [top, ['year of the sample and in every town', 60, 100], ['we could reach.', 60, 112], [tail[0], 60, 172]] })
  const band = (await bandOf(await spot('a', old, WAS, fresh, NOW), [], old, fresh))!
  assert.deepEqual([band.before.map((r) => r.page), band.after.map((r) => r.page)], [[1, 2], [1, 2]])
  assert.deepEqual(await read(old, band.before), ['we find that prices fall near the airport this holds in every year of the sample and in every', 'town we could reach'])
  assert.deepEqual(await Promise.all(band.share.map(async (rs) => (await read(fresh, rs)).join(' '))), ['we find that prices fall by three percent near the airport after the runway opened this holds in every', 'year of the sample and in every town we could reach'])
})

test('标题前一次加了好几页，整段换上去，不带进同名页眉和提到的表格', async () => {
  const heading = 'Data on prices'
  const title: Row = [`1 ${heading}`, 250, 160]
  const table: Row = ['Table 1. Hours of operation by region', 60, 220]
  const rows = ['Hours of operation varied.', 'We checked 20 records.', 'All branches replied.', 'The totals agree.']
  const old = printed({ rows: [HEAD, title, table] })
  const fresh = printed(...rows.map((text, i): Page => ({
    rows: [i ? [title[0], 60, 50] : HEAD, [text, 60, 130], ...(i === rows.length - 1 ? [title, table] : [])]
  })))
  const own = await spot('a', old, heading, fresh, [...rows, heading].join(' '))
  own.after = rows.map((_, i) => ({ page: i + 1, lines: [{ x0: 0.1, x1: 0.9, y0: 122 / H, y1: (i === rows.length - 1 ? 163 : 133) / H }] }))
  const band = await bandOf(own, [], old, fresh)
  assert.ok(band)
  assert.deepEqual(await read(old, band.before), ['1 data on prices'])
  assert.deepEqual(await read(fresh, band.share[0]), ['hours of operation varied', 'we checked 20 records', 'all branches replied', 'the totals agree 1 data on prices'])
  // 数字没对上，或多框进了页眉，都不能换
  const now = own.x.candidates[0]
  own.x.candidates[0] = now.replace('20', '30')
  assert.equal(await bandOf(own, [], old, fresh), null)
  own.x.candidates[0] = now
  own.after[1].lines[0].y0 = 40 / H
  assert.equal(await bandOf(own, [], old, fresh), null)
})

test('中间的图注在新版上去了别处：两边对不上，不硬换', async () => {
  const caption: Row = ['Figure 1. Prices before and after the opening.', 60, 154]
  const old = printed({ rows: [HEAD, [`${WAS} This holds in every year`, 60, 130], caption, ['of the sample and in every town we could reach.', 60, 178], NOTE] })
  const fresh = printed({ rows: [HEAD, ['We find that prices fall by three percent near the airport after', 60, 130], ['the runway opened. This holds in every year of the sample and', 60, 142], ['in every town we could reach.', 60, 154], NOTE] })
  assert.equal(await bandOf(await spot('a', old, WAS, fresh, NOW), [], old, fresh), null)
})

test('两栏的页上只切自己那一栏，在两行之间的空处让地方；旁边立着图时没有这样的地方', async () => {
  const left = (y: number, s: string): Row => [s, 60, y]
  const right = Array.from({ length: 6 }, (_, k): Row => ['the other column goes on and on here', 320, 125 + 11 * k])
  const old = printed({ rows: [left(100, 'The first paragraph stays.'), left(130, WAS), left(142, 'This holds in every year of the sample.'), left(170, 'Another paragraph never changes.'), ...right], columns: true })
  const fresh = printed({ rows: [left(100, 'The first paragraph stays.'), left(130, 'We find that prices fall by three percent'), left(142, 'near the airport after the runway opened.'), left(154, 'This holds in every year of the sample.'), left(182, 'Another paragraph never changes.'), ...right], columns: true })
  const band = (await bandOf(await spot('a', old, WAS, fresh, NOW), [], old, fresh))!
  assert.deepEqual(await read(old, band.before), ['we find that prices fall near the airport'])
  assert.ok(band.before[0].lines[0].x1 < 0.5)
  assert.equal(band.foot[0].column, 1)
  const row = { page: 1, lines: [{ x0: 0.1, x1: 0.45, y0: 122 / H, y1: 144.5 / H }] }
  assert.deepEqual(await footOf(old, row), { column: 1, foot: 144.5 / H })
  const tall = printed({ rows: [left(130, WAS), left(142, 'This holds in every year.')], boxes: [[400, 120, 100, 80]] })
  assert.equal(await footOf(tall, row), null)
})

test('几处落在同一块换上的图里，只由最大的一块画', () => {
  const box = (y0: number, y1: number, x1 = 0.9) => [{ page: 1, lines: [{ x0: 0.1, x1, y0, y1 }] }]
  const change = (id: string) => ({ id }) as any
  const regions = new Map([['a', box(0.2, 0.22)], ['b', box(0.24, 0.26, 0.4)], ['c', box(0.5, 0.52)]])
  const pressed = new Map([['a', box(0.19, 0.3)], ['b', box(0.19, 0.3)]])
  assert.deepEqual([...outerOf(['a', 'b', 'c'].map(change), regions, () => false, pressed)], [['b', 'a']])
  // 图里的一处小改动跟着整张图
  assert.deepEqual([...outerOf(['a', 'b'].map(change), new Map([['a', box(0.2, 0.4)], ['b', box(0.24, 0.26, 0.4)]]), () => true, new Map())], [['b', 'a']])
})

test('一行的旁边立着表和图注，往下还没有完：不从这一行下面分开', async () => {
  const text = (n: number): Row[] => Array.from({ length: n }, (_, k): Row => ['the text beside the table goes on here', 320, 130 + 12 * k])
  const line = (k: number) => ({ x0: 320 / W, x1: 510 / W, y0: (122 + 12 * k) / H, y1: (133 + 12 * k) / H })
  const beside = printed({ rows: [...text(4), ['Table 1. Prices in each town,', 60, 154], ['in thousands of dollars.', 60, 166]], boxes: [[60, 90, 200, 50]] })
  const at = async (k: number) => flanked(beside, 1, line(k), [310 / W, 0.87], 0)
  assert.deepEqual([await at(1), await at(2), await at(3)], [true, true, false])
})

test('图注和左边窄排的两行一起结束：下面能让地方，仍照原宽排；图没完就不切', async () => {
  const rows: Row[] = [['These are the final', 170, 130], ['two lines beside the figure.', 60, 142]]
  const region = { page: 1, lines: rows.map(([, x, y]) => ({ x0: x / W, x1: 270 / W, y0: (y - 8) / H, y1: (y + 2) / H })) }
  const beside = (h: number) => wrappedEnd(printed({ rows, boxes: [[290, 100, 240, h]] }), region, 0.9)
  assert.deepEqual(await beside(42), { edge: 270 / W, cut: { column: 0, foot: 144 / H } })
  assert.equal(await beside(90), null)
  assert.equal(await wrappedEnd(printed({ rows }), region, 0.9), null)
})

test('紧挨着的横线没有字可对，也跟着换：不漏掉，不印两遍；不相干的脚注线不带进来', async () => {
  const below: Row = ['The next section starts here and says more.', 60, 200]
  const old = printed({ rows: [HEAD, [WAS, 60, 130], below, NOTE], boxes: [[60, 132, 300, 1], [60, 725, 100, 1]] })
  const lower = (line: number, rule: number, ...rest: Row[]) => printed({ rows: [HEAD, ['We find that prices fall by three percent near the', 60, 130], ['airport after the runway opened.', 60, 142], ...rest, NOTE], boxes: [[60, line, 300, 1], [60, rule, 100, 1]] })
  const fresh = lower(146, 725, [below[0], 60, 212])
  const band = (await bandOf(await spot('a', old, WAS, fresh, NOW), [], old, fresh))!
  const [[, , a], [, , b]] = [span(band.before)[0], span(band.after)[0]]
  assert.ok(a >= 133 && b >= 147, `${a} ${b}`)
  assert.deepEqual(await read(fresh, band.after), [NOW.toLowerCase().replace(/\./g, '')])
  // 新版上下一行挪到了下一页，紧接着的是脚注线：旧稿的那一条还在，不能再带一条来
  const gone = lower(144, 700)
  const kept = (await bandOf(await spot('a', old, WAS, gone, NOW), [], old, gone))!
  assert.ok(!kept || span(kept.after)[0][2] < 700)
})

test('公式里新写的 2 和公式的编号一样：标出来的是新写的那个，不是编号', async () => {
  const [was, now] = ['the sum of all prices', 'the sum of all prices over 2']
  const old = printed({ rows: [HEAD, [was, 60, 130], ['(2)', 480, 130], NOTE] })
  const fresh = printed({ rows: [HEAD, [now, 60, 130], ['(2)', 480, 130], NOTE] })
  const band = (await bandOf(await spot('a', old, was, fresh, now), [], old, fresh))!
  const [a, b] = [(await old.index).words, (await fresh.index).words]
  const last = band.x.findLastIndex((i) => a[i] === '2')
  assert.equal(band.pair[last], band.y.findLastIndex((j) => b[j] === '2'))
})

test('正文和页脚分两块换，增注让开页码，删注留在原处划掉', async () => {
  const { apart } = await import('../src/renderer/apart')
  const { separateText } = await import('../src/renderer/locate')
  const { lacking, fitting } = await import('../src/renderer/figure')
  const note = 'The airport opened last year.'
  const next = note.replace('last', 'this')
  const rest: Row[] = [['A paragraph in between must remain visible.', 60, 320], ['Another note is already here.', 60, 708], ['42', 290, 770]]
  const print = (text: string, n: string, rule = true) => printed({ rows: [HEAD, [text + (n ? '2' : ''), 60, 130], ...rest, ...(n ? [['2' + n, 60, 720] as Row] : [])], boxes: rule ? [[60, 690, 180, 1]] : [] })
  const set = async (file: File, text: string, n: string) => {
    const index = await file.index
    const list = [{ original: WAS, text: NOW, regions: index.findTex(text)! }, ...(n ? [{ original: note, text: next, note: 0, regions: index.findTex(n)! }] : [])]
    const rs = list.flatMap((x) => x.regions)
    separateText.set(rs, list)
    return rs
  }
  for (const [a, b] of [['', next], [note, ''], [note, next]]) {
    const old = print(WAS, a), fresh = print(NOW, b)
    const tex = (n: string) => n ? '\\footnote{' + n + '}' : ''
    const x = { id: 'sentence', file: 'a.tex', original: WAS + tex(a), candidates: [NOW + tex(b)], chosen: 0 } as any
    const band = await apart({} as any, {} as any, { x, before: await set(old, WAS, a), after: await set(fresh, NOW, b) }, [], old, fresh)
    assert.ok(band)
    assert.equal(band.before.length, b ? 2 : 1)
    assert.ok(band.before[0].lines[0].y1 * H < 150)
    assert.ok(!(await read(old, band.before)).join().includes('between'))
    if (!b) assert.match((await read(old, band.kept!.mark.cuts)).join(), /airport opened last/)
    else assert.match((await read(fresh, band.share[1])).join(), /airport opened this/)
    if (!a) {
      assert.equal(band.foot[1].rule, false)
      assert.ok(band.foot[1].foot * H > 708 && band.foot[1].foot * H < 755)
      const f = { ...band, old, fresh, text: band, room: [[0, 0], [0, 0]] } as any
      assert.ok(lacking(f, 1) > 5)
      assert.equal(fitting(f, 1, lacking(f, 1)).fit, 1)
    }
  }
})

test('第一页只有正文：给第一条脚注和横线腾地方，框跟着落在横线下方', async () => {
  const { appendNote } = await import('../src/renderer/bands')
  const { fitting, headroom, lacking, landed } = await import('../src/renderer/figure')
  const old = printed({ rows: [HEAD, [WAS, 60, 130], ['1', 290, 770]] })
  const fresh = printed({ rows: [HEAD, [WAS + '1', 60, 130], NOTE, ['1', 290, 770]], boxes: [[60, 724, 175, 1]] })
  const note = (await fresh.index).findTex(NOTE[0])!
  const b = (await appendNote(old, (await old.index).findTex(WAS)![0], fresh, note, 'a'))!
  assert.ok(b && b.foot[0].rule)
  assert.ok(b.foot[0].foot > 0.8 && b.foot[0].foot < 770 / H)
  assert.deepEqual(await read(old, b.before), [''])
  const f = { ...b, old, fresh, text: b, room: [[0, 0]] } as any
  const more = lacking(f, 0)
  assert.equal(headroom({ ...f, foot: undefined }, 0), 0)
  assert.ok(more > 14 && fitting(f, 0, more).fit === 1)
  const at = landed(f, 0, more, b.before[0], [W, H], note)
  assert.ok(at[0].lines[0].y0 > b.before[0].lines[0].y0 + 7 / H)
})

test('只改一名作者也换整栏，单位和换行一起挪，新名字标出来', async () => {
  const { bylines, newcomers } = await import('../src/renderer/authors')
  const { apart } = await import('../src/renderer/apart')
  const common: Row[] = [HEAD, ['Ann Bell', 240, 130], ['Bob Hope', 240, 145]]
  const old = printed({ rows: [...common, ['Hill College', 200, 165], ['Abstract goes here.', 150, 210]] })
  const fresh = printed({ rows: [...common, ['and', 210, 160], ['Carol Fox', 240, 160], ['Hill College', 200, 180], ['Bay College', 200, 195], ['Abstract goes here.', 150, 240]] })
  const before = String.raw`\author{Bob Hope}\affiliation{Hill College}`
  const after = before + String.raw`\author{Carol Fox}\affiliation{Bay College}`
  const source = (s: string) => String.raw`% \author{Abstract goes here.}
\author{Ann Bell}` + s
  const doc = { versions: [{ id: 'a', pdf: 'a', changes: [], status: 'ready' }] }
  const x = { file: 'main.tex', id: 'edit', original: before, candidates: [after], chosen: 0 } as any
  const a = await old.index, b = await fresh.index
  const saved = window.api
  Object.assign(window, { api: { readSource: async (_: string, id: string) => source(id === 'a' ? before : after) } })
  try {
    const names = bylines(b, source(after))
    const pair = await apart(doc as any, { id: 'b', parentId: 'a' } as any, { x, before: bylines(a, source(before)), after: names }, [], old, fresh)
    assert.ok(pair && pair.before.length === 1 && pair.after.length === 1)
    assert.deepEqual(await read(old, pair.before), ['ann bell bob hope hill college'])
    assert.deepEqual(await read(fresh, pair.after), ['ann bell bob hope and carol fox hill college bay college'])
    assert.deepEqual(await read(fresh, newcomers(a, b, names)), ['carol fox', 'bay college'])
  } finally {
    Object.assign(window, { api: saved })
  }
})

test('上一条注的链接边框跨进了新注，只有上一行不变才连着换', async () => {
  const { appendNote } = await import('../src/renderer/bands')
  const line: Row = ['The link is here.', 190, 718]
  const old = printed({ rows: [HEAD, line] })
  const body = (await old.index).findTex(HEAD[0])![0]
  const last: Row = ['Another note on this page with a long explanation.', 60, 730]
  for (const text of [line[0], 'The link moved.']) {
    const fresh = printed({ rows: [HEAD, [text, 190, 718], last], boxes: [[200, 716, 27, 8]] })
    const at = (await fresh.index).findTex(last[0])!
    const b = await appendNote(old, body, fresh, at, 'a')
    if (text !== line[0]) assert.equal(b, null)
    else {
      assert.ok(b && !await severed(fresh, b.after[0]))
      assert.deepEqual(await read(old, b.before), ['the link is here'])
      assert.deepEqual(await read(fresh, b.after), ['the link is here another note on this page with a long explanation'])
    }
  }
})

test('增注后不能把后面的 3 换成 4，也不能把正文的引用当作脚注再印一遍', async () => {
  const { apart } = await import('../src/renderer/apart')
  const { separateText } = await import('../src/renderer/locate')
  const old = printed({ rows: [HEAD, [WAS + '3', 60, 130], NOTE] })
  const fresh = printed({ rows: [HEAD, [WAS + '34', 60, 130], ['3', 60, 720], ['Another note.', 65, 720], NOTE] })
  const before = (await old.index).findTex(WAS)!
  const after = (await fresh.index).findTex(WAS)!
  const index = await fresh.index
  const start = index.pages[0].text.indexOf('Another note.')
  const note = index.strip({ page: 0, c: start }, { page: 0, c: start + 'Another note.'.length })
  const x = { file: 'a.tex', id: 'c', original: WAS + '\\footnote{Prices.}', candidates: [WAS + '\\footnote{Another note.}\\footnote{Prices.}'], chosen: 0 } as any
  const body = { original: WAS, text: WAS, regions: before }
  separateText.set(before, [body])
  const other = await spot('elsewhere', old, HEAD[0], fresh, HEAD[0])
  for (const regions of [note, after]) {
    const rs = [...regions, ...after]
    separateText.set(rs, [{ note: 0, original: '', text: 'Another note.', regions }, { ...body, regions: after }])
    const own = { x, before, after: rs }
    const b = await apart({} as any, {} as any, own, [other], old, fresh)
    assert.ok(b?.kept && b.kept.frame.includes(before[0]))
    assert.deepEqual(b.kept.mark.dots, before)
    assert.equal(b.before.length, regions === note ? 1 : 0)
    assert.ok(!(await read(fresh, b.after)).join().includes('34'))
    assert.equal(await apart({} as any, {} as any, own, [], old, fresh), null)
  }
})
