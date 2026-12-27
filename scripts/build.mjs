import { build } from 'esbuild'
import { cp, mkdir, rm } from 'node:fs/promises'
import './symbols.mjs'

const common = { bundle: true, logLevel: 'warning', minify: process.argv.includes('--release'), legalComments: process.argv.includes('--release') ? 'eof' : 'none' }
const skip = { recursive: true, filter: (s) => !/\/\._/.test(s) }

await rm('build', { recursive: true, force: true })
await mkdir('build', { recursive: true })
await Promise.all([
  build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'build/main.cjs', platform: 'node', format: 'cjs', external: ['electron'] }),
  build({ ...common, entryPoints: ['src/preload/index.ts'], outfile: 'build/preload.cjs', platform: 'node', format: 'cjs', external: ['electron'] }),
  build({
    ...common,
    entryPoints: { renderer: 'src/renderer/main.tsx' },
    outdir: 'build',
    platform: 'browser',
    format: 'iife',
    target: 'chrome140',
    jsx: 'automatic',
    // 样式里直接用系统的字体文件
    external: ['file:///System/Library/Fonts/*'],
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': '"file:///"' },
    loader: { '.woff2': 'dataurl', '.woff': 'empty', '.ttf': 'empty', '.svg': 'empty', '.gif': 'empty' }
  }),
  build({
    ...common,
    entryPoints: { 'pdf.worker': 'pdfjs-dist/build/pdf.worker.mjs' },
    outdir: 'build',
    platform: 'browser',
    format: 'iife',
    target: 'chrome140',
    define: { 'import.meta.url': '"file:///"' }
  }),
  cp('src/renderer/index.html', 'build/index.html'),
  // 上手时练习用的论文
  cp('test/fixtures/paper', 'build/sample', skip),
  cp('node_modules/pdfjs-dist/cmaps', 'build/cmaps', skip),
  cp('node_modules/pdfjs-dist/standard_fonts', 'build/standard_fonts', skip),
  cp('node_modules/pdfjs-dist/wasm', 'build/wasm', skip)
])
