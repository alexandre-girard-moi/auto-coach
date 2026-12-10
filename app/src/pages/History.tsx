import { levelLabel } from '../data/grades'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { db } from '../db/db'
import { EXERCISE_BY_ID } from '../data/exercises'
import { dayKey } from '../engine/context'
import { fmtDate, fmtKg, fmtTime, KIND_COLOR, KIND_LABEL, sessionKind, sessionTitle, type Kind } from '../lib/format'

const DOW = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

export default function History() {
  const sessions = useLiveQuery(() => db.sessions.toArray(), []) ?? []
  const sets = useLiveQuery(() => db.sets.toArray(), []) ?? []
  const [month, setMonth] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [sel, setSel] = useState(dayKey(new Date()))

  const byDay = useMemo(() => {
    const m = new Map<string, typeof sessions>()
    for (const s of sessions.filter((x) => !x.planned)) {
      const k = dayKey(s.date)
      m.set(k, [...(m.get(k) ?? []), s])
    }
    return m
  }, [sessions])

  const start = new Date(month)
  start.setDate(1 - ((month.getDay() + 6) % 7))
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
  const today = dayKey(new Date())
  const daySessions = (byDay.get(sel) ?? []).sort((a, b) => a.date.localeCompare(b.date))

  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))

  return (
    <div className="stack">
      <h1>Historique</h1>
      <div className="row spread">
        <button onClick={() => shift(-1)}>‹</button>
        <b style={{ textTransform: 'capitalize' }}>{month.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</b>
        <button onClick={() => shift(1)}>›</button>
      </div>
      <div className="cal">
        {DOW.map((d, i) => <div key={i} className="dow">{d}</div>)}
        {days.map((d) => {
          const k = dayKey(d)
          const ss = byDay.get(k) ?? []
          return (
            <button
              key={k}
              className={`day ${d.getMonth() !== month.getMonth() ? 'other' : ''} ${k === today ? 'today' : ''} ${k === sel ? 'sel' : ''}`}
              onClick={() => setSel(k)}
            >
              {d.getDate()}
              <span className="dots">
                {ss.map((s) => <span key={s.id} className="dot" style={{ background: KIND_COLOR[sessionKind(s)] }} />)}
              </span>
            </button>
          )
        })}
      </div>
      <div className="chips small">
        {(['climbing', 'maxStrength', 'power', 'complementary', 'lightFingers', 'activeRecovery', 'free'] as Kind[]).map((k) => (
          <span key={k} className="row" style={{ gap: 4 }}>
            <span className="dot" style={{ background: KIND_COLOR[k] }} /> {KIND_LABEL[k]}
          </span>
        ))}
      </div>

      <h3 style={{ textTransform: 'capitalize' }}>{fmtDate(sel)}</h3>
      {daySessions.length === 0 && <p className="muted">Aucune activité.</p>}
      {daySessions.map((s) => {
        const ss = sets.filter((x) => x.sessionId === s.id && !x.skipped)
        const groups = new Map<string, typeof ss>()
        for (const x of ss) groups.set(x.exerciseId, [...(groups.get(x.exerciseId) ?? []), x])
        const editPath = s.type === 'climbing' ? `/log/climb/${s.id}` : s.type === 'free' ? `/log/free/${s.id}` : `/session/${s.id}`
        return (
          <div key={s.id} className="card">
            <div className="row spread">
              <div className="row">
                <span className="dot" style={{ background: KIND_COLOR[sessionKind(s)] }} />
                <b>{sessionTitle(s)}</b>
              </div>
              <Link to={editPath} className="btn btn-ghost small">Modifier</Link>
            </div>
            <div className="muted small">
              {fmtTime(s.date)} · {s.durationMin} min · RPE {s.rpe}
              {s.climbing && ` · ${s.climbing.sessionType}${s.climbing.gradeMax ? ` · max ${levelLabel(s.climbing.scale ?? 'font', s.climbing.gradeMax)}` : ''}${s.climbing.sends != null ? ` · ${s.climbing.sends} réussis` : ''}`}
            </div>
            {s.pain.length > 0 && <div className="warn small" style={{ marginTop: 6 }}>Douleur : {s.pain.map((p) => `${p.structure} ${p.level}/10`).join(', ')}</div>}
            {groups.size > 0 && (
              <ul className="plain small" style={{ marginTop: 6 }}>
                {[...groups.entries()].map(([exId, xs]) => (
                  <li key={exId}>
                    {EXERCISE_BY_ID[exId]?.name ?? exId} :{' '}
                    {xs.map((x) => `${x.reps ?? ''}${x.durationSec ? `×${x.durationSec}s` : ''}${x.loadKg != null ? ` ${fmtKg(x.loadKg)}` : ''}`).join(' / ')}
                  </li>
                ))}
              </ul>
            )}
            {s.notes && <p className="small">{s.notes}</p>}
          </div>
        )
      })}
    </div>
  )
}
