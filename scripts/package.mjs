// 组装 macOS 应用并生成 release/Galley-<版本>.dmg。暂存在系统临时目录，避免移动硬盘的附加文件影响签名。
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const sh = (cmd, ...args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] }).toString()
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const NAME = pkg.productName
const stage = realpathSync(mkdtempSync(join(tmpdir(), 'zhupi-pack-')))
const dist = join(realpathSync('node_modules/electron'), 'dist/Electron.app')
if (!existsSync(dist)) sh('node_modules/.bin/electron', '--version')

sh(process.execPath, 'scripts/build.mjs', '--release')
const volume = join(stage, 'volume')
mkdirSync(volume)
const app = join(volume, `${NAME}.app`)
sh('ditto', '--noextattr', '--norsrc', dist, app)

const res = join(app, 'Contents/Resources')
for (const f of readdirSync(res)) if (f.endsWith('.lproj') && !/^(zh_CN|zh_TW|en)\.lproj$/.test(f)) rmSync(join(res, f), { recursive: true })
rmSync(join(res, 'default_app.asar'), { force: true })
for (const f of ['LICENSE', 'LICENSES.chromium.html']) cpSync(join(dist, '..', f), join(res, f))
mkdirSync(join(res, 'app'))
cpSync('LICENSE', join(res, 'app/LICENSE'))
// 一起打包的几个库，各带各的许可
for (const p of ['react', 'react-dom', 'pdfjs-dist', 'katex', 'marked', 'zustand']) cpSync(join('node_modules', p, 'LICENSE'), join(res, 'app/licenses', `${p}.txt`))
cpSync('build', join(res, 'app/build'), { recursive: true, filter: (s) => !/\/\._/.test(s) })
writeFileSync(join(res, 'app/package.json'), JSON.stringify({ name: pkg.name, productName: NAME, version: pkg.version, main: pkg.main.replace('./', '') }))

const icons = join(stage, 'icon.iconset')
sh('swift', 'scripts/icon.swift', icons)
sh('iconutil', '-c', 'icns', icons, '-o', join(res, 'electron.icns'))

renameSync(join(app, 'Contents/MacOS/Electron'), join(app, 'Contents/MacOS/Galley'))
const plist = join(app, 'Contents/Info.plist')
const set = (key, value) => sh('plutil', '-replace', key, '-string', value, plist)
set('CFBundleExecutable', 'Galley')
set('CFBundleName', NAME)
set('CFBundleDisplayName', NAME)
// 标识与数据目录沿用改名前的名字
set('CFBundleIdentifier', 'local.zhupi.app')
set('CFBundleShortVersionString', pkg.version)
set('CFBundleVersion', pkg.version)
set('CFBundleDevelopmentRegion', 'zh_CN')
set('LSApplicationCategoryType', 'public.app-category.productivity')
try {
  sh('plutil', '-remove', 'ElectronAsarIntegrity', plist)
} catch {}

sh('xattr', '-cr', app)
sh('codesign', '--force', '--deep', '--sign', '-', app)
sh('codesign', '--verify', '--deep', '--strict', app)
symlinkSync('/Applications', join(volume, 'Applications'))
mkdirSync('release', { recursive: true })
const dmg = resolve('release', `${NAME}-${pkg.version}.dmg`)
sh('hdiutil', 'create', '-quiet', '-ov', '-volname', NAME, '-srcfolder', volume, '-format', 'ULFO', join(stage, 'out.dmg'))
cpSync(join(stage, 'out.dmg'), dmg)
console.log(dmg)
if (process.argv.includes('--keep')) console.log(app)
else rmSync(stage, { recursive: true, force: true })
