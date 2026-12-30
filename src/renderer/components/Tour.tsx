import { type ReactNode, useCallback, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { tr } from '../../shared/i18n'
import { glyphs } from '../../shared/shortcuts'
import { Icon } from '../icon'
import { Before, grow, leaving } from '../motion'
import { DEALT, type TourStep, attempt, endTour, tourStep, useApp, useFolder, versionOf } from '../state'
import { Connect } from './Start'
import { IconButton, Spinner } from './controls'

const Keys = ({ of }: { of: string }) => <kbd>{glyphs(of).join('')}</kbd>

/** 进度点：标出、写下、再标一句、多要几种、提交、挑选、写回。 */
const AT: Record<TourStep, number> = { mark: 0, say: 1, more: 2, draw: 3, ask: 3, submit: 4, work: 4, failed: 4, review: 5, pick: 5, done: 6 }

/** 练习时底部的提示，跟着做到的地方变。 */
export function Tour() {
  const { step, begun, codex } = useApp(useShallow((s) => ({ step: tourStep(s), begun: !!versionOf(s.doc)?.changes.some((c) => c.seen), codex: s.codex })))
  const el = useRef<HTMLDivElement | null>(null)
  const box = useCallback((e: HTMLDivElement | null) => ((el.current = e), leaving(e)), [])
  if (!step) return null
  const ready = !codex || codex.status === 'ready' || codex.status === 'starting'
  const open = async () => {
    const folder = await attempt(window.api.openFolderDialog())
    if (!folder) return
    await endTour()
    await useFolder(Promise.resolve(folder))
  }
  const say = <>{tr('Say what to fix, then press', '写下要改什么，然后按', '寫下要改什麼，然後按')} <Keys of="Return" /></>
  const text: Record<TourStep, ReactNode> = {
    mark: tr('This sentence has a mistake. Drag across it.', '这句话有语法错误，划选它', '這句話有文法錯誤，拖移選取它'),
    say,
    more: tr('This one rambles. Drag across it too.', '这句太啰嗦，也划选它', '這句太囉嗦，也拖移選取它'),
    draw: <>{tr('Want a few options? Set', '想要几种写法来挑，把', '想要幾種寫法來挑，把')} <Icon name="dice" size={0.78} /> {tr(`to ${DEALT}`, `加到 ${DEALT}`, `加到 ${DEALT}`)}</>,
    ask: say,
    submit: ready ? <>{tr('Mark more if you like, then submit', '可以再标几处，然后提交', '可以再標幾處，然後提交')} <Keys of="Cmd+Return" /></> : tr('Submitting needs Codex', '提交需要 Codex', '提交需要 Codex'),
    work: tr('Codex is editing the TeX', 'Codex 正在改 TeX', 'Codex 正在改 TeX'),
    failed: tr('That didn’t go through. Try again on the right.', '没有改成，在右侧重试', '沒有改成，請在右側重試'),
    review: begun ? tr('Now click the other one and pick an option', '再点另一处，挑一种写法', '再按另一處，挑一種寫法') : tr('Click the outlined text to see the edit', '点一下框出来的地方，看怎么改的', '按一下框出來的地方，看看怎麼改的'),
    pick: tr('Click the option you want, or reroll for more', '点你想要的那种，都不满意就再抽', '按你想要的那種，都不滿意就再抽'),
    done: <><Keys of="Cmd+2" /> {tr('shows the result.', '看结果，', '看結果，')} <Keys of="Cmd+S" /> {tr('updates the .tex.', '写回 .tex', '寫回 .tex')}</>
  }
  return (
    <div ref={box} className="tour glass" role="status">
      <Before on={step} measure={() => el.current!.offsetWidth} play={(w) => grow(el.current!, w, 'width')} />
      <span className="dots" aria-hidden>{Array.from({ length: AT.done + 1 }, (_, i) => <i key={i} className={i <= AT[step] ? 'on' : ''} />)}</span>
      <p key={step}>{text[step]}</p>
      {step === 'work' && <Spinner />}
      {step === 'submit' && !ready && <Connect codex={codex} />}
      {step === 'done' && <button className="pill main" onClick={() => void open()}>{tr('Open My Paper', '打开我的论文', '打開我的論文')}</button>}
      <IconButton icon="xmark" label={tr('End Practice', '结束练习', '結束練習')} size={0.68} onClick={() => void endTour()} />
    </div>
  )
}
