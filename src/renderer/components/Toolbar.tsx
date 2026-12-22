import { useShallow } from 'zustand/react/shallow'
import { tr } from '../../shared/i18n'
import { VersionName } from './LineKey'
import { attempt, closeChat, comparable, endCompare, get, nameOf, openChat, set, showCompare, togglePreview, useApp, versionOf } from '../state'
import { IconButton, Segmented, Spinner } from './controls'
import { Icon } from '../icon'
import { zoomTo } from './panes'

export function zoomBy(f: number) {
  const { zoom } = get()
  const now = zoom === 'fit' ? Number(document.querySelector<HTMLElement>('.pane')?.dataset.scale ?? 1) : zoom
  zoomTo(now * f)
}

export function Toolbar() {
  const { folder, doc, comparing, mode, preview, tool, zoom, sidebar, inspector } = useApp(
    useShallow((s) => ({ folder: s.folder, doc: s.doc, comparing: s.compare, mode: s.mode, preview: s.preview, tool: s.tool, zoom: s.zoom, sidebar: s.sidebar, inspector: s.inspector }))
  )
  const v = versionOf(doc)
  const compare = comparable(doc, v)
  return (
    <div className="toolbar">
      <div className="cluster">
        {!sidebar && (
          <div className="group glass" style={{ marginLeft: 76 }}>
            <IconButton icon="sidebar.left" label={tr('Show Sidebar', '显示边栏')} onClick={() => set({ sidebar: true })} />
          </div>
        )}
        {folder && <ChatButton />}
      </div>
      <div className="cluster center">
        {doc && v && compare && (
          <div className="group glass">
            {comparing ? (
              <Segmented
                label={tr('View', '视图')}
                value={mode === 'split' ? 'split' : mode === 'old' ? comparing.ids[0] : comparing.focus}
                options={[...comparing.ids.map((id) => ({ value: id, name: nameOf(doc, id), label: <VersionName id={id} brief={comparing.ids.length > 3} /> })), { value: 'split', label: tr('Side by Side', '对照') }]}
                onChange={(id) => {
                  const next = id === 'split' ? 'split' : id === comparing.ids[0] ? 'old' : 'new'
                  showCompare({ ...comparing, focus: next === 'new' ? id : comparing.focus }, { mode: next, preview: next !== 'old' && next !== mode && preview, open: null })
                }}
              />
            ) : <Segmented
              label={tr('View', '视图')}
              value={mode}
              options={[
                { value: 'old', label: tr('Before', '修改前') },
                { value: 'new', label: tr('After', '修改后'), disabled: v.status !== 'ready' },
                { value: 'split', label: tr('Side by Side', '对照'), disabled: v.status !== 'ready' }
              ]}
              onChange={(m) => set({ mode: m, preview: m !== 'old' && m !== mode && preview, open: null, draft: null })}
            />}
            <button
              className={`icon-button ${preview ? 'active' : ''}`}
              aria-label={tr('Preview', '预览')}
              title={tr('Preview', '预览')}
              aria-pressed={preview}
              disabled={v.status !== 'ready'}
              onClick={togglePreview}
            >
              {v.building ? <Spinner size={13} /> : <Icon name="eye" size={0.84} />}
            </button>
            {comparing && <IconButton icon="xmark" label={tr('End Comparison', '结束比较')} size={0.7} onClick={endCompare} />}
          </div>
        )}
      </div>
      <div className="cluster end">
        {doc && v && (
          <>
            {!comparing && <div className="group glass">
              <Segmented
                label={tr('Tool', '工具')}
                value={tool}
                options={[
                  { value: 'text', label: <Icon name="character.cursor.ibeam" size={0.8} />, name: tr('Text', '文字') },
                  { value: 'area', label: <Icon name="rectangle.dashed" size={0.8} />, name: tr('Area', '框选') }
                ]}
                onChange={(t) => set({ tool: t })}
              />
            </div>}
            <div className="group glass zoom">
              <IconButton icon="minus" label={tr('Zoom Out', '缩小')} size={0.78} onClick={() => zoomBy(1 / 1.15)} />
              <IconButton icon="plus" label={tr('Zoom In', '放大')} size={0.78} onClick={() => zoomBy(1.15)} disabled={zoom !== 'fit' && zoom >= 4} />
            </div>
            <div className="group glass">
              <IconButton icon="square.and.arrow.up" label={tr('Export', '导出')} onClick={() => void attempt(window.api.exportMenu(doc.id, v.id))} />
              {!inspector && <IconButton icon="sidebar.right" label={tr('Show Inspector', '显示检查器')} onClick={() => set({ inspector: true })} />}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function ChatButton() {
  const { open, running, asking, news } = useApp(
    useShallow((s) => ({ open: s.chatOpen, running: !!s.chat?.running, asking: !!s.chat?.requests.length || versionOf(s.doc)?.status === 'conflict', news: s.chatNews }))
  )
  return (
    <button className="group glass chat-button" aria-expanded={open} title="Chat" onClick={() => (open ? closeChat() : void openChat())}>
      <Icon name="bubble.left" size={0.84} />
      <span>Chat</span>
      {asking ? <i className="mark ask" /> : running ? <Spinner size={11} /> : news ? <i className="mark" /> : null}
    </button>
  )
}
