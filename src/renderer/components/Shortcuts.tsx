import { tr } from '../../shared/i18n'
import { shortcuts } from '../../shared/shortcuts'
import { Sheet } from './Sheet'

export function Shortcuts() {
  return (
    <Sheet title={tr('Keyboard Shortcuts', '快捷键', '鍵盤快速鍵')} className="shortcuts">
      <div className="columns">
        {shortcuts().map((groups, i) => (
          <div key={i}>
            {groups.map((g) => (
              <section key={g.title} aria-label={g.title}>
                <h3>{g.title}</h3>
                <dl className="card">
                  {g.rows.map((r) => (
                    <div key={r.label}>
                      <dt>{r.label}</dt>
                      <dd>
                        {r.keys.map((keys, k) => (
                          <kbd key={k}>{keys.map((s) => <span key={s}>{s}</span>)}</kbd>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        ))}
      </div>
    </Sheet>
  )
}
