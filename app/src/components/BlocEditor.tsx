import type { GradeScale } from '../data/grades'
import type { BoulderLog, BoulderOrigin } from '../domain/types'
import { ORIGIN_LABEL } from '../engine/climbing'
import { LevelChip } from '../pages/ClimbSession'

const ORIGINS: BoulderOrigin[] = ['new', 'project', 'repeat']

/** Boulder by boulder log: colour, attempts, sent, new / already tried / already sent. */
export function BlocEditor({ scale, blocs, onChange }: { scale: GradeScale; blocs: BoulderLog[]; onChange: (b: BoulderLog[]) => void }) {
  const set = (i: number, patch: Partial<BoulderLog>) => onChange(blocs.map((b, j) => (j === i ? { ...b, ...patch } : b)))
  return (
    <div className="field">
      <span>Blocs essayés (optionnel)</span>
      {blocs.map((b, i) => {
        const lv = scale.levels.find((l) => l.id === b.level)
        return (
          <div key={i} className="card" style={{ padding: 8 }}>
            <div className="row" style={{ alignItems: 'center' }}>
              {lv && <LevelChip level={lv} />}
              {b.label && <b className="small">{b.label}</b>}
              <div className="stepper grow">
                <button onClick={() => set(i, { attempts: Math.max(1, b.attempts - 1) })}>−</button>
                <div className="val small">{b.attempts} essai{b.attempts > 1 ? 's' : ''}</div>
                <button onClick={() => set(i, { attempts: b.attempts + 1 })}>+</button>
              </div>
              <button className="btn-ghost small" aria-label="Retirer" onClick={() => onChange(blocs.filter((_, j) => j !== i))}>✕</button>
            </div>
            <div className="chips" style={{ marginTop: 4 }}>
              <button className={`chip ${!b.sent ? 'on' : ''}`} onClick={() => set(i, { sent: false })}>Raté</button>
              <button className={`chip ${b.sent ? 'on' : ''}`} onClick={() => set(i, { sent: true })}>Réussi</button>
            </div>
            <div className="chips" style={{ marginTop: 4 }}>
              {ORIGINS.map((o) => (
                <button key={o} className={`chip ${b.origin === o ? 'on' : ''}`} onClick={() => set(i, { origin: o })}>{ORIGIN_LABEL[o]}</button>
              ))}
            </div>
          </div>
        )
      })}
      <div className="small muted">Ajouter un bloc :</div>
      <div className="chips">
        {scale.levels.map((l) => (
          <LevelChip key={l.id} level={l} onClick={() => onChange([...blocs, { level: l.id, attempts: 1, sent: false, origin: 'new' }])} />
        ))}
      </div>
    </div>
  )
}
