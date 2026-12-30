import { tr } from './i18n'

export interface Command {
  label: string
  keys?: string
}

const define = <K extends string>(all: Record<K, Command>) => all

/** 菜单命令的名称与快捷键，菜单和快捷键列表都由它生成。 */
export const commands = () =>
  define({
    update: { label: tr('Check for Updates…', '检查更新…', '檢查更新…') },
    settings: { label: tr('Settings…', '设置…', '設定…'), keys: 'Cmd+,' },
    skills: { label: tr('Skills…', 'Skill…', 'Skill…') },
    shortcuts: { label: tr('Keyboard Shortcuts', '快捷键', '鍵盤快速鍵'), keys: 'Cmd+/' },
    start: { label: tr('Get Started', '快速上手', '快速入門') },
    open: { label: tr('Open Folder…', '打开文件夹…', '打開檔案夾…'), keys: 'Cmd+O' },
    tabNew: { label: tr('Open PDF…', '打开 PDF…', '打開 PDF…'), keys: 'Cmd+T' },
    tabClose: { label: tr('Close Tab', '关闭标签页', '關閉標籤頁'), keys: 'Cmd+W' },
    tabBack: { label: tr('Previous Tab', '上一个标签页', '上一個標籤頁'), keys: 'Ctrl+Shift+Tab' },
    tabNext: { label: tr('Next Tab', '下一个标签页', '下一個標籤頁'), keys: 'Ctrl+Tab' },
    source: { label: tr('Update Source Files…', '更新源文件…', '更新原始檔…'), keys: 'Cmd+S' },
    sourceAs: { label: tr('Save as New TeX…', '另存为新的 TeX…', '另存為新的 TeX…'), keys: 'Shift+Cmd+S' },
    export: { label: tr('Export PDF…', '导出 PDF…', '輸出 PDF…'), keys: 'Shift+Cmd+E' },
    reveal: { label: tr('Show in Finder', '在访达中显示', '在 Finder 中顯示'), keys: 'Alt+Cmd+R' },
    rename: { label: tr('Rename Version', '重命名版本', '重新命名版本'), keys: 'Alt+Cmd+Return' },
    delete: { label: tr('Delete Version', '删除版本', '刪除版本'), keys: 'Alt+Cmd+Backspace' },
    old: { label: tr('Before', '修改前', '修改前'), keys: 'Cmd+1' },
    new: { label: tr('After', '修改后', '修改後'), keys: 'Cmd+2' },
    split: { label: tr('Side by Side', '对照', '對照'), keys: 'Cmd+3' },
    preview: { label: tr('Preview', '预览', '預覽'), keys: 'Cmd+4' },
    translate: { label: tr('Translate', '翻译', '翻譯'), keys: 'Cmd+5' },
    zoomIn: { label: tr('Zoom In', '放大', '放大'), keys: 'Cmd+=' },
    zoomOut: { label: tr('Zoom Out', '缩小', '縮小'), keys: 'Cmd+-' },
    zoomFit: { label: tr('Fit Width', '适合宽度', '符合寬度'), keys: 'Cmd+0' },
    sidebar: { label: tr('Sidebar', '边栏', '側邊欄'), keys: 'Ctrl+Cmd+S' },
    inspector: { label: tr('Inspector', '检查器', '檢閱器'), keys: 'Alt+Cmd+I' },
    theme: { label: tr('Switch Appearance', '切换外观', '切換外觀') },
    chat: { label: 'Chat', keys: 'Cmd+J' },
    chatNew: { label: tr('New Chat', '新对话', '新增對話'), keys: 'Cmd+N' },
    select: { label: tr('Select Text', '选择文字', '選擇文字'), keys: 'Shift+Cmd+T' },
    highlight: { label: tr('Highlight', '高亮', '螢光筆'), keys: 'Shift+Cmd+H' },
    underline: { label: tr('Underline', '下划线', '底線'), keys: 'Shift+Cmd+U' },
    strike: { label: tr('Strikethrough', '删除线', '刪除線'), keys: 'Shift+Cmd+X' },
    area: { label: tr('Area', '框选', '框選'), keys: 'Shift+Cmd+R' },
    note: { label: tr('Sticky Note', '便签', '便條'), keys: 'Shift+Cmd+N' },
    slide: { label: tr('Drag to Translate', '滑动翻译', '滑動翻譯'), keys: 'Shift+Cmd+L' },
    undo: { label: tr('Undo', '撤销', '還原'), keys: 'Cmd+Z' },
    redo: { label: tr('Redo', '重做', '重做'), keys: 'Shift+Cmd+Z' },
    submit: { label: tr('Submit', '提交', '提交'), keys: 'Cmd+Return' },
    changeBack: { label: tr('Previous Change', '上一处修改', '上一處修改'), keys: 'Cmd+[' },
    changeNext: { label: tr('Next Change', '下一处修改', '下一處修改'), keys: 'Cmd+]' },
    reroll: { label: tr('Reroll', '再抽', '再抽'), keys: 'Cmd+R' },
    versionBack: { label: tr('Previous Version', '上一个版本', '上一個版本'), keys: 'Alt+Cmd+Up' },
    versionNext: { label: tr('Next Version', '下一个版本', '下一個版本'), keys: 'Alt+Cmd+Down' }
  })

export type CommandName = keyof ReturnType<typeof commands>

const GLYPH: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Cmd: '⌘', Return: '↩', Backspace: '⌫', Up: '↑', Down: '↓', Tab: '⇥', '-': '−' }
/** 按系统菜单的写法：⌃⌥⇧⌘ 在前，按键在后。 */
export const glyphs = (keys: string): string[] => {
  const parts = keys.split('+')
  return [...['Ctrl', 'Alt', 'Shift', 'Cmd'].filter((m) => parts.includes(m)), parts.at(-1)!].map((k) => GLYPH[k] ?? k)
}

export interface ShortcutGroup {
  title: string
  /** 每行一个操作；keys 是可以互换的几种按法。 */
  rows: { label: string; keys: string[][] }[]
}

/** 快捷键列表，分成三栏。不在菜单里的按键只在当时的场合有效。 */
export function shortcuts(): ShortcutGroup[][] {
  const all = commands()
  const row = (name: CommandName, ...more: string[][]) => ({ label: all[name].label.replace('…', ''), keys: [glyphs(all[name].keys!), ...more] })
  const key = (label: string, ...keys: string[][]) => ({ label, keys })
  /** 一来一回的两个写在一行。 */
  const both = (label: string, ...names: CommandName[]) => key(label, ...names.map((name) => glyphs(all[name].keys!)))
  const click = tr('Click', '点按', '按一下')
  return [
    [
      { title: tr('View', '显示', '顯示方式'), rows: [row('old'), row('new'), row('split'), row('preview'), row('translate'), both(tr('Zoom', '缩放', '縮放'), 'zoomIn', 'zoomOut'), row('zoomFit'), row('sidebar'), row('inspector'), both(tr('Switch Tabs', '切换标签页', '切換標籤頁'), 'tabNext', 'tabBack'), row('tabClose')] },
      { title: tr('Versions', '版本', '版本'), rows: [row('versionBack'), row('versionNext'), row('rename'), row('delete'), key(tr('Select Several', '多选', '多選'), ['⌘', click], ['⇧', click])] }
    ],
    [
      {
        title: tr('Comments', '批注', '註解'),
        rows: [row('select'), row('highlight'), row('underline'), row('strike'), row('area'), row('note'), row('slide'), key(tr('Save', '保存', '儲存'), ['↩']), key(tr('New Line', '换行', '換行'), ['⇧', '↩']), key(tr('Skill, File or Comment', '引用 Skill、文件或批注', '引用 Skill、檔案或註解'), ['@']), key(tr('Delete', '删除', '刪除'), ['⌫']), row('undo'), row('redo'), row('submit')]
      },
      { title: 'Chat', rows: [{ ...row('chat'), label: tr('Show or Hide', '展开或收起', '展開或收起') }, row('chatNew')] }
    ],
    [
      {
        title: tr('Changes', '修改', '修改'),
        rows: [row('changeBack', ['←']), row('changeNext', ['→']), key(tr('Pick an Option', '选择方案', '選擇方案'), ['1–9']), key(tr('Keep Original', '保留原文', '保留原文'), ['0']), row('reroll'), key(tr('Close', '关闭', '關閉'), ['esc'])]
      },
      { title: tr('File', '文件', '檔案'), rows: [row('open'), row('tabNew'), row('source'), row('sourceAs'), row('export'), row('reveal')] },
      { title: 'Galley', rows: [row('settings'), row('shortcuts'), key(tr('Show on Buttons', '显示在按钮旁', '顯示在按鈕旁'), [tr('Hold', '按住', '按住'), '⌘'])] }
    ]
  ]
}
