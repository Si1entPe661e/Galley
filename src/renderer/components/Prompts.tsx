import { useEffect, useRef, useState } from 'react'
import { tr } from '../../shared/i18n'
import { PROMPTS, type PromptKey } from '../../shared/prompts'
import type { Settings } from '../../shared/types'
import { save } from '../state'
import { Segmented } from './controls'

/** 自带的几份，加上附在 Chat 里的那份，它自带的是空的。 */
type Key = PromptKey | 'prompt'

const names = (): [Key, string][] => [
  ['revisePrompt', tr('Revise', '修改', '修改')],
  ['rerollPrompt', tr('Reroll', '再抽', '再抽')],
  ['planPrompt', tr('Long Papers', '长论文', '長論文')],
  ['mergePrompt', tr('Merge', '合并', '合併')],
  ['translatePrompt', tr('Translate', '翻译', '翻譯')],
  ['prompt', 'Chat']
]

export function Prompts({ settings }: { settings: Settings }) {
  const [key, setKey] = useState<Key>('revisePrompt')
  const all = names()
  return (
    <>
      <Segmented label={tr('Prompts', '提示词', '提示詞')} value={key} options={all.map(([value, label]) => ({ value, label }))} onChange={setKey} />
      <Editor key={key} label={all.find(([k]) => k === key)![1]} value={settings[key]} {...(key !== 'prompt' && PROMPTS[key])} onSave={(text) => save({ [key]: text })} />
    </>
  )
}

/** text 是自带的那份，清空就回到它。离开或关上设置时才算写完：译文会照着重新译，不能写一个字译一遍。 */
function Editor({ label, value, text = '', blanks = [], onSave }: { label: string; value?: string; text?: string; blanks?: string[]; onSave: (text?: string) => void }) {
  const [now, setNow] = useState(value || text)
  const own = now.trim() && now.trim() !== text ? now : undefined
  const field = useRef<HTMLTextAreaElement>(null)
  const done = useRef(() => {})
  done.current = () => void (own !== (value || undefined) && onSave(own))
  useEffect(() => () => done.current(), [])
  /** 填在光标那里，能撤销。 */
  const insert = (name: string) => {
    field.current!.focus()
    document.execCommand('insertText', false, `{${name}}`)
  }
  return (
    <div className="card">
      <textarea ref={field} aria-label={label} value={now} spellCheck={false} onChange={(e) => setNow(e.target.value)} onBlur={() => (done.current(), own ?? setNow(text))} />
      {/* 点这里时还没有写完 */}
      <footer onMouseDown={(e) => e.preventDefault()}>
        {blanks.map((name) => <button key={name} className="pill" onClick={() => insert(name)}>{`{${name}}`}</button>)}
        <span className="space" />
        {text && own && <button className="pill" onClick={() => (setNow(text), onSave())}>{tr('Restore Default', '恢复默认', '還原預設值')}</button>}
      </footer>
    </div>
  )
}
