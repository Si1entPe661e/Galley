import { contextBridge, ipcRenderer } from 'electron'

const METHODS = [
  'openFolderDialog', 'folderMenu', 'archivedMenu', 'openProject', 'archiveProject', 'deleteProject', 'restore', 'checkSetup', 'openPrivacy', 'startTour', 'browse', 'openFile', 'showFile', 'fileMenu', 'openDoc', 'pickPdfs', 'tabMenu', 'closeWindow', 'lookUp', 'cite', 'readObject', 'readSource', 'captions', 'macros', 'setPlainText',
  'addAnnotation', 'updateAnnotation', 'removeAnnotation', 'saveGroup', 'removeGroup', 'stepNotes', 'look', 'catchUp', 'submit', 'retry', 'stop', 'revert', 'selectVersion',
  'renameVersion', 'versionMenu', 'deleteVersion', 'foldVersions', 'nameRound', 'roundMenu', 'restoreVersion', 'emptyTrash', 'exportMenu', 'exportPdf', 'writeBack', 'saveAs', 'compare', 'mergeVersions', 'settleMerge', 'choose', 'preview', 'markSeen', 'reroll', 'numbers', 'sourceRects', 'setMain',
  'listTex', 'setEngine', 'chatOpen', 'chatSend', 'chatStop', 'chatNew', 'chatMenu', 'chatAnswer', 'openLink', 'listSkills', 'setSkill', 'listFiles', 'getProgress', 'getCodex', 'signIn', 'cancelSignIn', 'signOut', 'getSettings', 'setSettings', 'setStore', 'pickMenu', 'readingMenu', 'translate', 'translateText', 'getUsage', 'clearCache', 'clearTranslations', 'readLogs', 'showLogs', 'clearLogs', 'getUpdate', 'checkUpdate', 'installUpdate', 'finished'
]

const api: Record<string, unknown> = {}
for (const name of METHODS)
  api[name] = async (...args: unknown[]) => {
    const r = await ipcRenderer.invoke(name, ...args)
    if (r.error) throw new Error(r.error)
    return r.ok
  }

const on = (channel: string) => (fn: (data: unknown) => void) => {
  const h = (_e: unknown, data: unknown) => fn(data)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.off(channel, h)
}
api.onDoc = on('doc')
api.onProgress = on('progress')
api.onCodex = on('codex')
api.onChat = on('chat')
api.onCommand = on('command')
api.onUpdate = on('update')
api.onDeleted = on('deleted')
api.onNotice = on('notice')
api.onFinish = on('finish')
api.onTranslated = on('translated')
api.onMenu = on('menu')

contextBridge.exposeInMainWorld('api', api)
