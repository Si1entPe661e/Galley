import { tr } from './i18n'

export interface Command {
  label: string
  keys?: string
}

const define = <K extends string>(all: Record<K, Command>) => all

/** 菜单命令的名称与快捷键，菜单和快捷键列表都由它生成。 */
export const commands = () =>
  define({
    update: { label: tr('Check for Updates…', '检查更新…') },
    settings: { label: tr('Settings…', '设置…'), keys: 'Cmd+,' },
    skills: { label: tr('Skills…', 'Skill…') },
    shortcuts: { label: tr('Keyboard Shortcuts', '快捷键'), keys: 'Cmd+/' },
    start: { label: tr('Get Started', '快速上手') },
    open: { label: tr('Open Folder…', '打开文件夹…'), keys: 'Cmd+O' },
    source: { label: tr('Update Source Files…', '更新源文件…'), keys: 'Cmd+S' },
    export: { label: tr('Export PDF…', '导出 PDF…'), keys: 'Shift+Cmd+E' },
    reveal: { label: tr('Show in Finder', '在访达中显示'), keys: 'Alt+Cmd+R' },
    rename: { label: tr('Rename Version', '重命名版本'), keys: 'Alt+Cmd+Return' },
    delete: { label: tr('Delete Version', '删除版本'), keys: 'Alt+Cmd+Backspace' },
    old: { label: tr('Before', '修改前'), keys: 'Cmd+1' },
    new: { label: tr('After', '修改后'), keys: 'Cmd+2' },
    split: { label: tr('Side by Side', '对照'), keys: 'Cmd+3' },
    preview: { label: tr('Preview', '预览'), keys: 'Cmd+4' },
    zoomIn: { label: tr('Zoom In', '放大'), keys: 'Cmd+=' },
    zoomOut: { label: tr('Zoom Out', '缩小'), keys: 'Cmd+-' },
    zoomFit: { label: tr('Fit Width', '适合宽度'), keys: 'Cmd+0' },
    sidebar: { label: tr('Sidebar', '边栏'), keys: 'Ctrl+Cmd+S' },
    inspector: { label: tr('Inspector', '检查器'), keys: 'Alt+Cmd+I' },
    theme: { label: tr('Switch Appearance', '切换外观') },
    chat: { label: 'Chat', keys: 'Cmd+J' },
    chatNew: { label: tr('New Chat', '新对话'), keys: 'Cmd+N' },
    select: { label: tr('Select Text', '选择文字'), keys: 'Shift+Cmd+T' },
    highlight: { label: tr('Highlight', '高亮'), keys: 'Shift+Cmd+H' },
    underline: { label: tr('Underline', '下划线'), keys: 'Shift+Cmd+U' },
    strike: { label: tr('Strikethrough', '删除线'), keys: 'Shift+Cmd+X' },
    area: { label: tr('Area', '框选'), keys: 'Shift+Cmd+R' },
    note: { label: tr('Sticky Note', '便签'), keys: 'Shift+Cmd+N' },
    undo: { label: tr('Undo', '撤销'), keys: 'Cmd+Z' },
    redo: { label: tr('Redo', '重做'), keys: 'Shift+Cmd+Z' },
    submit: { label: tr('Submit', '提交'), keys: 'Cmd+Return' },
    changeBack: { label: tr('Previous Change', '上一处修改'), keys: 'Cmd+[' },
    changeNext: { label: tr('Next Change', '下一处修改'), keys: 'Cmd+]' },
    reroll: { label: tr('Reroll', '再抽'), keys: 'Cmd+R' },
    versionBack: { label: tr('Previous Version', '上一个版本'), keys: 'Alt+Cmd+Up' },
    versionNext: { label: tr('Next Version', '下一个版本'), keys: 'Alt+Cmd+Down' }
  })

export type CommandName = keyof ReturnType<typeof commands>

const GLYPH: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Cmd: '⌘', Return: '↩', Backspace: '⌫', Up: '↑', Down: '↓', '-': '−' }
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
  const click = tr('Click', '点按')
  return [
    [
      { title: tr('View', '显示'), rows: [row('old'), row('new'), row('split'), row('preview'), row('zoomIn'), row('zoomOut'), row('zoomFit'), row('sidebar'), row('inspector')] },
      { title: tr('Versions', '版本'), rows: [row('versionBack'), row('versionNext'), row('rename'), row('delete'), key(tr('Select Several', '多选'), ['⌘', click], ['⇧', click])] }
    ],
    [
      {
        title: tr('Comments', '批注'),
        rows: [row('select'), row('highlight'), row('underline'), row('strike'), row('area'), row('note'), key(tr('Save', '保存'), ['↩']), key(tr('New Line', '换行'), ['⇧', '↩']), key(tr('Skill or File', '引用 Skill 或文件'), ['@']), key(tr('Delete', '删除'), ['⌫']), row('undo'), row('redo'), row('submit')]
      },
      { title: 'Galley', rows: [row('settings'), row('shortcuts')] }
    ],
    [
      {
        title: tr('Changes', '修改'),
        rows: [row('changeBack', ['←']), row('changeNext', ['→']), key(tr('Pick an Option', '选择方案'), ['1–9']), key(tr('Keep Original', '保留原文'), ['0']), row('reroll'), key(tr('Close', '关闭'), ['esc'])]
      },
      { title: tr('File', '文件'), rows: [row('open'), row('source'), row('export'), row('reveal')] },
      { title: 'Chat', rows: [{ ...row('chat'), label: tr('Show or Hide', '展开或收起') }, row('chatNew')] }
    ]
  ]
}
