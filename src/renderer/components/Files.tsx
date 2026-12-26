import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { tr } from '../../shared/i18n'
import type { FileItem, FileKind, Folder } from '../../shared/types'
import { Icon, type SymbolName } from '../icon'
import { leaving } from '../motion'
import { attempt, browse, openPdfEntry, useApp } from '../state'
import { Spinner, whole } from './controls'

const ICONS: Record<FileKind, SymbolName> = {
  folder: 'folder',
  pdf: 'doc.text',
  image: 'photo',
  table: 'tablecells',
  code: 'curlybraces',
  text: 'doc.plaintext',
  archive: 'doc.zipper',
  file: 'doc'
}
const ROW = 34
/** 各目录离开时的滚动位置，返回时还原。 */
const places = new Map<string, number>()

export function Files({ folder, current }: { folder: Folder; current: string | null }) {
  const home = folder.path === folder.root ? undefined : () => void browse(folder.root)
  // 进到里层从右边来，回到外层从左边来
  const was = useRef(folder.path)
  const way = useRef('')
  if (was.current !== folder.path) {
    way.current = folder.path.startsWith(`${was.current}/`) ? 'in' : was.current.startsWith(`${folder.path}/`) ? 'out' : ''
    was.current = folder.path
  }
  return (
    <>
      <button
        className="up"
        title={folder.root}
        disabled={!home}
        onDoubleClick={home}
        onKeyDown={(e) => e.key === 'Enter' && home?.()}
      >
        <span className="kind">
          <Icon name="house" size={0.76} />
        </span>
        <span>{tr('Project root', '项目根目录', '專案根目錄')}</span>
      </button>
      {folder.parent && (
        <button ref={leaving} className="up unroll" title={folder.parent} onClick={() => void browse(folder.parent!)}>
          <span className="kind">
            <Icon name="arrow.turn.left.up" size={0.76} />
          </span>
          <span>{tr('Enclosing folder', '返回上一级', '回到上一層')}</span>
        </button>
      )}
      <div className="shelf" data-way={way.current}>
        <List key={folder.path} folder={folder} current={current} />
      </div>
    </>
  )
}

/** 只渲染看得见的行，数据目录里有上万个文件时也保持流畅。 */
function List({ folder, current }: { folder: Folder; current: string | null }) {
  const ref = useRef<HTMLDivElement>(null)
  const box = useCallback((e: HTMLDivElement | null) => ((ref.current = e), leaving(e)), [])
  const going = useApp((s) => (s.going?.kind === 'version' ? null : s.going))
  const [view, setView] = useState({ top: places.get(folder.path) ?? 0, height: 900 })
  const { items } = folder

  useLayoutEffect(() => {
    const el = ref.current!
    el.scrollTop = view.top
    const ro = new ResizeObserver(() => setView({ top: el.scrollTop, height: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 正在看的 PDF 不在视野内时滚动到它
  useEffect(() => {
    const el = ref.current!
    const y = items.findIndex((f) => f.path === current) * ROW
    if (y < 0 || places.has(folder.path) || (y >= el.scrollTop && y + ROW <= el.scrollTop + el.clientHeight)) return
    el.scrollTop = y - el.clientHeight / 2
  }, [current])

  const from = Math.max(0, Math.floor(view.top / ROW) - 6)
  const to = Math.ceil((view.top + view.height) / ROW) + 6
  return (
    <div
      ref={box}
      className="files scroll"
      onScroll={(e) => {
        const top = e.currentTarget.scrollTop
        places.set(folder.path, top)
        setView((v) => ({ ...v, top }))
      }}
    >
      <ul style={{ height: items.length * ROW }}>
        {items.slice(from, to).map((f, i) => (
          <li key={f.path} style={{ top: (from + i) * ROW }}>
            <Row file={f} current={f.path === (going?.kind === 'pdf' ? going.to : current)} going={f.path === going?.to} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function Row({ file, current, going }: { file: FileItem; current: boolean; going: boolean }) {
  const { kind, name, path } = file
  const open = kind === 'folder' ? () => void browse(path) : kind === 'pdf' ? () => void openPdfEntry(path) : undefined
  const launch = () => void attempt(window.api.openFile(path))
  return (
    <button
      data-kind={kind}
      className={going ? 'going' : ''}
      aria-label={name}
      {...whole(name)}
      aria-current={current}
      onClick={open}
      onDoubleClick={open ? undefined : launch}
      onContextMenu={(e) => {
        e.preventDefault()
        void attempt(window.api.fileMenu(path, kind)).then((r) => r === 'open' && launch())
      }}
    >
      <span className="kind">
        <Icon name={ICONS[kind]} size={0.8} />
      </span>
      <span>{shorten(name, kind === 'folder' ? 160 : 176)}</span>
      {going ? <Spinner size={12} /> : kind === 'folder' && <Icon name="chevron.right" size={0.56} />}
    </button>
  )
}

const pen = document.createElement('canvas').getContext('2d')!
const cut = new Map<string, string>()

/** 名称过长时省略中间，保留结尾的日期和扩展名。 */
function shorten(name: string, width: number): string {
  const key = `${width} ${name}`
  const known = cut.get(key)
  if (known) return known
  pen.font = `13px ${getComputedStyle(document.body).fontFamily}`
  const fits = (s: string) => pen.measureText(s).width <= width
  const chars = Array.from(name)
  let out = name
  if (!fits(name)) {
    let tail = Math.min(13, chars.length - 1)
    while (tail > 4 && pen.measureText(chars.slice(-tail).join('')).width > width * 0.56) tail--
    const end = `…${chars.slice(-tail).join('')}`
    let head = chars.length - tail
    while (head > 1 && !fits(chars.slice(0, head).join('') + end)) head--
    out = chars.slice(0, head).join('') + end
  }
  cut.set(key, out)
  return out
}
