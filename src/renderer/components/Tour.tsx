import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { tr } from '../../shared/i18n'
import { glyphs } from '../../shared/shortcuts'
import { Before, grow, leaving } from '../motion'
import { type TourStep, attempt, endTour, tourStep, useApp, useFolder } from '../state'
import { Connect } from './Start'
import { IconButton, Spinner } from './controls'

const Keys = ({ of }: { of: string }) => <kbd>{glyphs(of).join('')}</kbd>

/** 进度点：标出、写下、提交、查看、写回。 */
const AT: Record<TourStep | 'done', number> = { mark: 0, say: 1, submit: 2, work: 2, failed: 2, review: 3, done: 4 }

/** 练习时底部的提示，跟着做到的地方变。 */
export function Tour() {
  const { step, looking, codex } = useApp(useShallow((s) => ({ step: tourStep(s), looking: !!s.open, codex: s.codex })))
  const [seen, setSeen] = useState(false)
  const el = useRef<HTMLDivElement | null>(null)
  const box = useCallback((e: HTMLDivElement | null) => ((el.current = e), leaving(e)), [])
  useEffect(() => {
    if (step !== 'review') setSeen(false)
    else if (looking) setSeen(true)
  }, [step, looking])
  if (!step) return null
  const ready = !codex || codex.status === 'ready' || codex.status === 'starting'
  const now = step === 'review' && (seen || looking) ? 'done' : step
  const open = async () => {
    const folder = await attempt(window.api.openFolderDialog())
    if (!folder) return
    await endTour()
    await useFolder(Promise.resolve(folder))
  }
  const text: Record<typeof now, ReactNode> = {
    mark: tr('This sentence has a mistake. Drag across it.', '这句话有语法错误，划选它', '這句話有文法錯誤，拖移選取它'),
    say: <>{tr('Say what to fix, then press', '写下要改什么，然后按', '寫下要改什麼，然後按')} <Keys of="Return" /></>,
    submit: ready ? <>{tr('Mark more if you like, then submit', '可以再标几处，然后提交', '可以再標幾處，然後提交')} <Keys of="Cmd+Return" /></> : tr('Submitting needs Codex', '提交需要 Codex', '提交需要 Codex'),
    work: tr('Codex is editing the TeX', 'Codex 正在改 TeX', 'Codex 正在改 TeX'),
    failed: tr('That didn’t go through. Try again on the right.', '没有改成，在右侧重试', '沒有改成，請在右側重試'),
    review: tr('Click the outlined text to see the edit', '点一下框出来的地方，看怎么改的', '按一下框出來的地方，看看怎麼改的'),
    done: <><Keys of="Cmd+2" /> {tr('shows the result.', '看结果，', '看結果，')} <Keys of="Cmd+S" /> {tr('updates the .tex.', '写回 .tex', '寫回 .tex')}</>
  }
  return (
    <div ref={box} className="tour glass" role="status">
      <Before on={now} measure={() => el.current!.offsetWidth} play={(w) => grow(el.current!, w, 'width')} />
      <span className="dots" aria-hidden>{[0, 1, 2, 3, 4].map((i) => <i key={i} className={i <= AT[now] ? 'on' : ''} />)}</span>
      <p key={now}>{text[now]}</p>
      {now === 'work' && <Spinner />}
      {now === 'submit' && !ready && <Connect codex={codex} />}
      {now === 'done' && <button className="pill main" onClick={() => void open()}>{tr('Open My Paper', '打开我的论文', '打開我的論文')}</button>}
      <IconButton icon="xmark" label={tr('End Practice', '结束练习', '結束練習')} size={0.68} onClick={() => void endTour()} />
    </div>
  )
}
