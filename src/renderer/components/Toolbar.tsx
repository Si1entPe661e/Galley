import { identify, pdfOf, retry } from '../translation'
import { useShallow } from 'zustand/react/shallow'
import { tr } from '../../shared/i18n'
import { VersionName } from './LineKey'
import { attempt, closeChat, comparable, comparisonOf, endCompare, get, intoOf, nameOf, openChat, partway, proofed, read, readInto, readingOf, set, settled, showCompare, tabbed, togglePreview, toggleReading, useApp, versionOf, view, viewable } from '../state'
import { anchor } from './Menu'
import { IconButton, Segmented, Spinner } from './controls'
import { Icon } from '../icon'
import { leaving } from '../motion'
import { leave, zoomTo } from './panes'

export function zoomBy(f: number) {
  const { zoom } = get()
  const now = zoom === 'fit' ? Number(document.querySelector<HTMLElement>('.pane')?.dataset.scale ?? 1) : zoom
  zoomTo(now * f)
}

export function Toolbar() {
  const { folder, doc, comparing, mode, preview, zoom, sidebar, inspector, below } = useApp(
    useShallow((s) => ({ folder: s.folder, doc: s.doc, comparing: comparisonOf(s), mode: s.mode, preview: s.preview, zoom: s.zoom, sidebar: s.sidebar, inspector: s.inspector, below: tabbed(s) }))
  )
  const v = versionOf(doc)
  const compare = comparable(doc, v)
  return (
    <div className="toolbar">
      <div className="cluster">
        {!sidebar && (
          <div ref={leaving} className="group glass" style={{ marginLeft: below ? 0 : 76 }}>
            <IconButton command="sidebar" icon="sidebar.left" label={tr('Show Sidebar', '显示边栏', '顯示側邊欄')} onClick={() => set({ sidebar: true })} />
          </div>
        )}
        {folder && <ChatButton />}
      </div>
      <div className="cluster center">
        {doc && v && compare && (
          <div ref={leaving} className="group glass">
            {comparing ? (
              <Segmented
                label={tr('View', '视图', '顯示方式')}
                value={mode === 'split' ? 'split' : mode === 'old' ? comparing.ids[0] : comparing.focus}
                options={[...comparing.ids.map((id) => ({ value: id, name: nameOf(doc, id), label: <VersionName id={id} brief={comparing.ids.length > 3} /> })), { value: 'split', label: tr('Side by Side', '对照', '對照') }]}
                onChange={(id) => {
                  const next = id === 'split' ? 'split' : id === comparing.ids[0] ? 'old' : 'new'
                  showCompare({ ...comparing, focus: next === 'new' ? id : comparing.focus }, { mode: next, preview: next !== 'old' && next !== mode && preview, open: null })
                }}
              />
            ) : <Segmented
              label={tr('View', '视图', '顯示方式')}
              value={mode}
              options={[
                { value: 'old', command: 'old', label: tr('Before', '修改前', '修改前'), hint: tr('The paper before these edits', '改动之前的论文', '改動之前的論文') },
                { value: 'new', command: 'new', label: tr('After', '修改后', '修改後'), hint: tr('The paper with the edits marked', '改动之后的论文，标出改了哪里', '改動之後的論文，標出改了哪裡'), disabled: !viewable(v) },
                { value: 'split', command: 'split', label: tr('Side by Side', '对照', '對照'), hint: tr('Before and after, one next to the other', '修改前后左右对着看', '修改前後左右對著看'), disabled: !viewable(v) }
              ]}
              onChange={(m) => settled(() => view(m))}
            />}
            <button
              className="icon-button"
              data-command="preview"
              aria-label={tr('Preview', '预览', '預覽')}
              title={tr('Preview the page without marks', '预览不带标记的页面', '預覽不帶標記的頁面')}
              aria-pressed={preview}
              disabled={!viewable(v) || (partway(v) && !!doc.main && !proofed(v).pdf)}
              onClick={() => settled(togglePreview)}
            >
              {v.building ? <Spinner size={13} /> : <Icon name="eye" size={0.84} />}
            </button>
            <Reader />
            {comparing && <IconButton icon="xmark" label={tr('End Comparison', '结束比较', '結束比較')} size={0.7} onClick={endCompare} />}
          </div>
        )}
        {doc && v && !compare && <div ref={leaving} className="group glass"><Reader /></div>}
      </div>
      <div className="cluster end">
        {doc && v && (
          <>
            <div className="group glass zoom">
              <IconButton command="zoomOut" icon="minus" label={tr('Zoom Out', '缩小', '縮小')} size={0.78} onClick={() => zoomBy(1 / 1.15)} />
              <IconButton command="zoomIn" icon="plus" label={tr('Zoom In', '放大', '放大')} size={0.78} onClick={() => zoomBy(1.15)} disabled={zoom !== 'fit' && zoom >= 4} />
            </div>
            <div className="group glass">
              <IconButton command="export" icon="square.and.arrow.up" label={tr('Export', '导出', '輸出')} onClick={() => settled(() => void attempt(window.api.exportMenu(doc.id, get().doc!.current)))} />
              {!inspector && <IconButton command="inspector" icon="sidebar.right" label={tr('Show Inspector', '显示检查器', '顯示檢閱器')} onClick={() => set({ inspector: true })} />}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** 选译文放在哪里、译成什么；没有可以默认译成的，只问译成什么。 */
async function chooseReading(byKey = false) {
  if (!(await identify())) return
  const s = get()
  if (byKey) anchor(document.querySelector('.toolbar .translate'), true)
  const picked = await window.api.readingMenu(readingOf(s), intoOf(s), s.tongue!.language)
  if (!picked) return
  retry()
  leave(() => (typeof picked === 'object' ? readInto(picked.into) : read(picked === 'off' ? null : picked)))
}

/** 在原文和译文之间来回；还不知道译成什么时先问。 */
export const switchReading = async () => {
  if (!(await identify())) return
  if (intoOf(get())) leave(toggleReading)
  else void chooseReading(true)
}

function Reader() {
  const reading = useApp(readingOf)
  const pdf = useApp(pdfOf)
  return (
    <button
      className="icon-button translate"
      data-command="translate"
      aria-label={tr('Translate', '翻译', '翻譯')}
      title={tr('Translate', '翻译', '翻譯')}
      aria-haspopup="menu"
      aria-pressed={!!reading}
      disabled={!pdf}
      onClick={() => void chooseReading()}
    >
      <Icon name="translate" size={0.84} />
    </button>
  )
}

function ChatButton() {
  const { open, running, asking, news } = useApp(
    useShallow((s) => ({ open: s.chatOpen, running: !!s.chat?.running, asking: !!s.chat?.requests.length || versionOf(s.doc)?.status === 'conflict', news: s.chatNews }))
  )
  return (
    <button className="group glass chat-button" data-command="chat" aria-expanded={open} title={tr('Talk with Codex about the paper', '和 Codex 聊这篇论文', '和 Codex 聊這篇論文')} onClick={() => (open ? closeChat() : void openChat())}>
      <Icon name="bubble.left" size={0.84} />
      <span>Chat</span>
      {asking ? <i className="mark ask" /> : running ? <Spinner size={11} /> : news ? <i className="mark" /> : null}
    </button>
  )
}
