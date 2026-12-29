// 主页插图的笔触：一笔有粗有细、略微抖动的墨线，可以画到一半；底下垫一块错开一点的色块。视频和静图共用。

const NS = 'http://www.w3.org/2000/svg'
const el = (tag, attrs = {}) => {
  const e = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
  return e
}
/** 平滑的伪随机，-1 到 1；同一个 seed 每次都一样。 */
const noise = (x, seed) => {
  const at = (i) => { const s = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1 }
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f)
  return at(i) * (1 - u) + at(i + 1) * u
}

const ruler = el('path')
const sampled = new Map()
/** 沿着 d 每隔 3 个单位取一点。 */
function sample(d) {
  if (sampled.has(d)) return sampled.get(d)
  ruler.setAttribute('d', d)
  const long = ruler.getTotalLength()
  const n = Math.max(2, Math.ceil(long / 3))
  const all = Array.from({ length: n + 1 }, (_, i) => { const p = ruler.getPointAtLength((long * i) / n); return [p.x, p.y] })
  const got = { long, all }
  sampled.set(d, got)
  return got
}

/** 一笔的外形：画到 k（0 到 1），宽 w。 */
export function stroke(d, { w = 5, k = 1, seed = 1, shake = 0.9 } = {}) {
  if (k <= 0) return ''
  const { long, all } = sample(d)
  const n = Math.max(1, Math.round((all.length - 1) * Math.min(1, k)))
  const left = [], right = []
  for (let i = 0; i <= n; i++) {
    const s = (i / (all.length - 1)) * long
    const [x, y] = all[i]
    const [ax, ay] = all[Math.max(0, i - 1)], [bx, by] = all[Math.min(all.length - 1, i + 1)]
    const far = Math.hypot(bx - ax, by - ay) || 1
    const [nx, ny] = [-(by - ay) / far, (bx - ax) / far]
    const off = noise(s / 26, seed) * shake
    // 起笔略细，收笔更细，中间随力道变
    const ends = Math.min(1, 0.55 + s / 16, 0.4 + (long - s) / 22)
    const half = (w / 2) * ends * (1 + 0.22 * noise(s / 41, seed + 7))
    left.push([x + nx * (off + half), y + ny * (off + half)])
    right.push([x + nx * (off - half), y + ny * (off - half)])
  }
  const f = (n) => n.toFixed(1)
  const tip = right.at(-1), round = f(w / 2)
  return `M${left.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}A${round} ${round} 0 0 1 ${f(tip[0])} ${f(tip[1])}L${right.reverse().map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}A${round} ${round} 0 0 1 ${f(left[0][0])} ${f(left[0][1])}Z`
}
/** 一笔画到 k 时笔尖在哪里。 */
export function tip(d, k) {
  const { all } = sample(d)
  return all[Math.round((all.length - 1) * Math.max(0, Math.min(1, k)))]
}

// 各张插图：fill 是色块，其余每条是一笔。都画在 400 见方里。
const star = (x, y, r, turn = 0) => {
  const p = Array.from({ length: 5 }, (_, i) => { const a = -Math.PI / 2 + turn + (i * 4 * Math.PI) / 5; return [x + r * Math.cos(a), y + r * Math.sin(a)] })
  return `M${p.map((q) => q.map((n) => n.toFixed(1)).join(' ')).join('L')}L${p[0].map((n) => n.toFixed(1)).join(' ')}`
}
export const ART = {
  cup: {
    fill: ['M72 176 C76 250 88 322 128 340 C166 354 226 354 262 339 C298 320 306 250 310 176 C240 190 142 190 72 176 Z'],
    lines: [
      'M64 170 C66 246 78 318 118 338 C156 354 218 354 252 337 C290 316 298 246 300 170',
      'M64 170 C66 148 122 138 182 138 C246 138 300 150 300 170 C298 190 240 200 180 200 C122 200 66 190 64 170 Z',
      'M298 196 C346 178 378 206 364 246 C352 282 312 292 282 288',
      'M30 366 C110 384 250 384 336 364'
    ],
    steam: ['M136 116 C116 92 156 76 136 44', 'M182 108 C160 80 204 62 182 24', 'M228 116 C208 92 248 76 228 44']
  },
  // 一根绳把三张便签圈在一起
  lasso: {
    fill: ['M86 92 L178 78 L190 158 L98 172 Z', 'M214 108 L306 120 L296 200 L204 188 Z', 'M138 206 L230 200 L236 282 L144 288 Z'],
    lines: [
      'M78 84 L170 70 L182 150 L90 164 Z', 'M96 106 C116 102 138 99 156 97', 'M100 128 C114 126 128 124 140 122',
      'M206 100 L298 112 L288 192 L196 180 Z', 'M220 126 C240 128 262 131 280 134', 'M217 148 C232 150 246 152 258 153',
      'M130 198 L222 192 L228 274 L136 280 Z', 'M148 220 C168 219 188 217 206 216', 'M150 242 C164 241 178 240 190 239'
    ],
    accent: ['M330 372 C322 346 296 330 262 324 C176 336 60 300 40 200 C26 104 120 28 220 40 C330 52 372 142 340 228 C318 288 268 318 214 326 C190 330 196 306 220 310 C262 318 300 340 306 380']
  },
  puzzle: {
    fill: ['M96 130 L166 130 C150 96 172 72 198 74 C226 76 242 100 226 130 L300 130 L300 200 C334 184 358 206 356 232 C354 260 330 274 300 260 L300 334 L96 334 L96 262 C128 276 150 258 150 232 C150 206 128 188 96 202 Z'],
    lines: ['M86 122 L156 122 C140 88 162 64 188 66 C216 68 232 92 216 122 L290 122 L290 192 C324 176 348 198 346 224 C344 252 320 266 290 252 L290 326 L86 326 L86 254 C118 268 140 250 140 224 C140 198 118 180 86 194 Z'],
    accent: ['M330 96 C344 84 356 72 366 58', 'M350 134 C366 130 380 126 394 120', 'M296 70 C300 54 304 40 306 24']
  },
  stars: {
    fill: [star(118, 214, 84, -0.12), star(262, 150, 62, 0.16), star(292, 292, 48, -0.05)].map((d) => d + 'Z'),
    lines: [star(108, 204, 84, -0.12), star(252, 140, 62, 0.16), star(282, 282, 48, -0.05)]
  },
  // 一根枝条分出几枝，每枝一片叶
  branch: {
    fill: ['M204 60 C246 34 292 46 312 78 C276 104 230 98 204 60 Z', 'M150 158 C112 122 62 124 38 150 C62 192 116 196 150 158 Z', 'M222 236 C262 200 322 208 346 238 C314 280 256 278 222 236 Z'],
    lines: [
      'M176 384 C182 320 176 262 184 206 C190 150 186 104 200 54',
      'M196 50 C238 24 284 36 304 68 C268 94 222 88 196 50 Z', 'M196 50 C234 52 268 58 300 67',
      'M180 214 C168 186 156 166 142 150', 'M142 150 C104 114 54 116 30 142 C54 184 108 188 142 150 Z', 'M142 150 C104 142 70 140 34 142',
      'M178 296 C188 262 200 242 214 228', 'M214 228 C254 192 314 200 338 230 C306 272 248 270 214 228 Z', 'M214 228 C256 224 296 226 334 230'
    ]
  },
  bubbles: {
    fill: ['M60 66 C120 48 210 50 236 74 C256 104 252 160 232 180 C200 196 160 196 130 194 L88 232 L92 190 C60 184 44 164 42 126 C42 96 46 76 60 66 Z', 'M190 212 C240 198 330 200 354 222 C372 250 368 304 350 322 C338 330 326 332 316 334 L322 372 L282 338 C240 342 200 338 184 322 C166 300 168 230 190 212 Z'],
    lines: [
      'M52 58 C112 40 202 42 228 66 C248 96 244 152 224 172 C192 188 152 188 122 186 L80 224 L84 182 C52 176 36 156 34 118 C34 88 38 68 52 58 Z',
      'M112 154 C122 126 132 100 142 78 C152 102 162 128 172 154', 'M122 130 C134 128 148 128 162 129',
      'M182 204 C232 190 322 192 346 214 C364 242 360 296 342 314 C330 322 318 324 308 326 L314 364 L274 330 C232 334 192 330 176 314 C158 292 160 222 182 204 Z',
      'M262 216 C264 222 266 228 267 234', 'M224 240 C250 238 280 237 308 238', 'M292 242 C282 270 256 292 228 304', 'M240 244 C252 272 280 294 308 302'
    ]
  },
  moon: {
    fill: ['M232 62 C156 72 104 134 112 208 C120 286 190 336 262 322 C302 314 330 290 344 260 C290 276 236 256 212 206 C190 158 198 104 232 62 Z'],
    lines: ['M222 54 C146 64 94 126 102 200 C110 278 180 328 252 314 C292 306 320 282 334 252 C280 268 226 248 202 198 C180 150 188 96 222 54 Z', 'M302 96 L302 136', 'M282 116 L322 116', 'M348 170 L348 194', 'M336 182 L360 182', 'M64 82 L64 106', 'M52 94 L76 94']
  },
  // 夹在书页里的丝带
  ribbon: {
    fill: ['M150 50 L252 50 L254 330 L202 278 L152 332 Z'],
    lines: ['M142 42 L244 42 L246 322 L194 270 L144 324 Z', 'M62 42 C120 38 300 38 350 42', 'M168 74 C170 130 169 190 170 240']
  },
  mugs: {
    fill: ['M54 150 L62 300 C100 312 146 312 176 300 L186 150 Z', 'M232 182 L238 316 C270 326 312 326 340 316 L350 182 Z'],
    lines: [
      'M46 142 C50 200 50 250 54 292 C92 306 140 306 168 292 C174 240 176 196 178 142', 'M46 142 C84 132 140 132 178 142 C140 154 84 154 46 142 Z', 'M50 176 C10 172 8 244 52 246',
      'M224 174 C228 222 228 266 230 308 C262 320 306 320 332 308 C338 262 340 222 342 174', 'M224 174 C256 164 308 164 342 174 C308 186 256 186 224 174 Z', 'M340 204 C384 200 384 266 336 268',
      'M20 338 C120 350 280 350 380 336'
    ],
    steam: ['M94 112 C78 92 110 76 94 50', 'M130 112 C114 92 146 76 130 50', 'M266 146 C250 126 282 110 266 84', 'M302 146 C286 126 318 110 302 84']
  },
  // 便签贴在一行字旁边，图钉按着
  pin: {
    fill: ['M88 104 L286 90 L300 268 L250 318 L104 322 Z'],
    lines: ['M78 96 L276 82 L290 260 L240 310 L94 314 Z', 'M240 310 C240 292 238 276 236 262 C254 264 272 262 290 260', 'M112 160 C150 156 200 153 242 151', 'M116 198 C154 194 196 192 240 189', 'M120 236 C142 234 166 232 190 231'],
    accent: ['M176 88 C160 74 164 48 184 44 C206 42 216 64 204 82 C198 90 184 94 176 88 Z', 'M188 92 C190 104 191 114 192 126']
  },
  pencil: {
    fill: ['M12 6 L74 26 L330 282 L282 330 L26 74 Z'],
    lines: ['M4 2 L20 70 L276 326 L324 278 L68 22 Z', 'M20 70 C34 66 38 56 44 46 C54 44 62 38 68 22', 'M44 46 L300 302', 'M252 302 L300 254', 'M264 314 L312 266', 'M276 326 C292 350 326 346 338 332 C352 318 350 292 324 278', 'M4 2 L22 8 L10 20']
  }
}

/** 建一张插图，返回画到 k 的函数。light 是墨色，fill 是色块，accent 是点睛的一笔。 */
export function draw(host, name, { ink = '#141413', fill = '#d97757', accent = fill, w = 7 } = {}) {
  const art = ART[name]
  const svg = el('svg', { viewBox: '0 0 400 400', overflow: 'visible' })
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible'
  const blobs = (art.fill ?? []).map((d) => svg.appendChild(el('path', { d, fill })))
  const strokes = [
    ...(art.lines ?? []).map((d) => ({ d, color: ink })),
    ...(art.accent ?? []).map((d) => ({ d, color: accent })),
    ...(art.steam ?? []).map((d) => ({ d, color: ink, steam: true }))
  ]
  const paths = strokes.map((s) => svg.appendChild(el('path', { fill: s.color })))
  host.append(svg)
  // 各笔依次画，前一笔没画完后一笔就开始
  const n = strokes.length, span = 1 / (1 + (n - 1) * 0.42)
  const soft = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - (1 - t) ** 3)
  return (k, boil = 0, t = 0) => {
    blobs.forEach((b, i) => {
      const e = soft((k - 0.12 - i * 0.08) / 0.5)
      b.style.opacity = e
      b.style.transform = `translate(${(1 - e) * -10}px, ${(1 - e) * 8}px)`
    })
    strokes.forEach((s, i) => {
      paths[i].setAttribute('d', stroke(s.d, { w: s.steam ? w * 0.85 : w, k: soft((k - i * span * 0.42) / span), seed: i * 3 + 1 + boil * 17 }))
      if (s.steam) paths[i].style.transform = `translate(${Math.sin(t / 420 + i) * 4}px, ${Math.sin(t / 610 + i * 2) * 5}px)`
    })
  }
}
