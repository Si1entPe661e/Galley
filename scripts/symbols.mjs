// 界面图标是 Apple 的 SF Symbols，只能用在应用里，不放进仓库。缺了或 symbols.swift 改过，就从系统重新导出。
import { execFileSync } from 'node:child_process'
import { existsSync, statSync, writeFileSync } from 'node:fs'

const from = 'scripts/symbols.swift'
const to = 'src/renderer/symbols.json'
if (!existsSync(to) || statSync(to).mtimeMs < statSync(from).mtimeMs) writeFileSync(to, execFileSync('swift', [from], { stdio: ['ignore', 'pipe', 'inherit'] }))
