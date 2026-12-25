import { useEffect, useState } from 'react'
import { tr } from '../../shared/i18n'
import { picks } from '../../shared/picks'
import type { Skill } from '../../shared/types'
import { GitHub, Icon } from '../icon'
import { leaving } from '../motion'
import { attempt, set, useApp } from '../state'
import { Sheet } from './Sheet'
import { Spinner } from './controls'

const titleOf = (scope: Skill['scope']) => ({ project: tr('This project', '当前项目', '目前的專案'), user: tr('Personal', '个人', '個人'), plugin: tr('From plugins', '来自插件', '來自外掛模組'), system: tr('Built into Codex', 'Codex 自带', 'Codex 內建') })[scope]

/** 查看和启停 Skill，并推荐几个写作用的。 */
export function Skills() {
  const closed = useApp((s) => !!s.settings?.picksClosed)
  const [list, setList] = useState<Skill[] | null>(null)
  const [find, setFind] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const load = () => attempt(window.api.listSkills()).then((l) => setList((old) => l ?? old ?? []))
  useEffect(() => void load(), [])

  const fold = () => void attempt(window.api.setSettings({ picksClosed: !closed })).then((s) => s && set({ settings: s }))
  const toggle = async (s: Skill) => {
    setList((l) => l!.map((x) => (x.path === s.path ? { ...x, enabled: !s.enabled } : x)))
    await attempt(window.api.setSkill(s.path, !s.enabled))
    await load()
  }
  const q = find.trim().toLowerCase()
  const shown = (list ?? []).filter((s) => !q || `${s.name}\n${s.description}`.toLowerCase().includes(q))
  const groups = (['project', 'user', 'plugin', 'system'] as const).map((scope) => ({ scope, rows: shown.filter((s) => s.scope === scope) })).filter((g) => g.rows.length)
  return (
    <Sheet title={tr('Skills', 'Skill', 'Skill')} className="skills" stage={`${!!list}`}>
      <section>
        <button className="fold" aria-expanded={!closed} onClick={fold}>
          <Icon name="chevron.right" size={0.56} />
          {tr('Recommended for writing', '写作推荐', '寫作推薦')}
        </button>
        {!closed && (
          <ul ref={leaving} className="card unroll">
            {picks().map((p) => (
              <li key={p.repo} className="pick">
                <div className="about">
                  <b>{p.name}</b>
                  <span>{p.about}</span>
                </div>
                <button className="icon-button" title={`github.com/${p.repo}`} aria-label={tr(`${p.name} on GitHub`, `在 GitHub 上查看 ${p.name}`, `在 GitHub 上檢視 ${p.name}`)} onClick={() => void attempt(window.api.openLink(`https://github.com/${p.repo}`))}>
                  <GitHub />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {!list ? (
        <Spinner size={18} />
      ) : (
        <>
          {list.length > 8 && (
            <label className="find">
              <Icon name="magnifyingglass" size={0.78} />
              <input value={find} placeholder={tr('Search', '搜索', '搜尋')} aria-label={tr('Search', '搜索', '搜尋')} spellCheck={false} onChange={(e) => setFind(e.target.value)} />
            </label>
          )}
          {groups.map((g) => (
            <section key={g.scope} aria-label={titleOf(g.scope)}>
              <h3>{titleOf(g.scope)}</h3>
              <ul className="card">
                {g.rows.map((s) => (
                  <li key={s.path} className={`${s.enabled ? '' : 'off'} ${open === s.path ? 'open' : ''}`}>
                    <button className="about" aria-expanded={open === s.path} onClick={() => setOpen(open === s.path ? null : s.path)}>
                      <b>{s.name}</b>
                      <span>{s.description}</span>
                    </button>
                    <button className="switch" role="switch" aria-checked={s.enabled} aria-label={s.name} onClick={() => void toggle(s)}><i /></button>
                    {open === s.path && (
                      <div ref={leaving} className="actions unroll">
                        <button className="pill" onClick={() => void attempt(window.api.openFile(s.path))}>{tr('Open', '打开', '打開')}</button>
                        <button className="pill" onClick={() => void attempt(window.api.showFile(s.path))}>{tr('Show in Finder', '在访达中显示', '在 Finder 中顯示')}</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </Sheet>
  )
}
