import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { EXERCISES, EXERCISE_BY_ID } from '../data/exercises'
import { HowToCard } from '../components/HowToCard'
import { STRUCTURE_LABEL } from '../domain/structures'
import type { ExerciseTag, StructureId } from '../domain/types'
import { exerciseHistory, estimateAdded1RM } from '../engine/progression'
import { useEngineInput } from '../hooks/useEngine'
import { fmtDate, fmtKg } from '../lib/format'

const FILTERS: { id: ExerciseTag; label: string }[] = [
  { id: 'force', label: 'Force' },
  { id: 'puissance', label: 'Puissance' },
  { id: 'doigts', label: 'Doigts' },
  { id: 'gainage', label: 'Gainage' },
  { id: 'antagonistes', label: 'Antagonistes' },
  { id: 'epaules', label: 'Épaules' },
  { id: 'recuperation', label: 'Récupération' },
]

const EQUIP_LABEL: Record<string, string> = { pullupBar: 'barre de traction', penta: 'Penta', pentaHang: 'Penta suspendu', weights: 'lest', band: 'élastique', gripRing: 'anneau', scale: 'balance', floor: 'sol / rien' }

const INTENSITY = { max: 'Maximale', power: 'Puissance', moderate: 'Modérée', light: 'Légère' }

export function ExerciseList() {
  const [f, setF] = useState<ExerciseTag | null>(null)
  const list = EXERCISES.filter((e) => !f || e.tags.includes(f))
  return (
    <div className="stack">
      <h1>Exercices</h1>
      <div className="chips">
        <button className={`chip ${!f ? 'on' : ''}`} onClick={() => setF(null)}>Tous</button>
        {FILTERS.map((x) => (
          <button key={x.id} className={`chip ${f === x.id ? 'on' : ''}`} onClick={() => setF(x.id)}>{x.label}</button>
        ))}
      </div>
      <ul className="plain">
        {list.map((e) => (
          <li key={e.id}>
            <Link to={`/exercises/${e.id}`} style={{ textDecoration: 'none' }}>
              <div className="row spread">
                <b>{e.name}</b>
                <span className="badge">{INTENSITY[e.intensity]}</span>
              </div>
              <div className="muted small">
                {e.defaultSets} × {e.targetMin === e.targetMax ? e.targetMin : `${e.targetMin}–${e.targetMax}`}
                {e.mode === 'time' ? ' s' : ' reps'} · repos {e.restSec} s{e.fillerOk ? ' · peut remplir un repos' : ''}
                {e.manualOnly ? ' · non proposé automatiquement' : ''}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ExerciseDetail() {
  const { id } = useParams()
  const e = EXERCISE_BY_ID[id ?? '']
  const input = useEngineInput()
  if (!e) return <p>Exercice inconnu.</p>
  const hist = input ? exerciseHistory(input, e.id) : []
  const bw = input?.profile.bodyweightKg ?? 70
  const chart = [...hist].reverse().map((h) => {
    const loads = h.sets.map((s) => s.loadKg ?? 0)
    const best = h.sets.reduce(
      (b, s) => Math.max(b, e.id === 'weighted-pullup' ? estimateAdded1RM(bw, s.loadKg ?? 0, s.reps ?? 0, s.rir ?? 1) : (s.loadKg ?? s.reps ?? s.durationSec ?? 0)),
      0,
    )
    return { date: new Date(h.date).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }), value: Math.round(best * 10) / 10, load: Math.max(...loads) }
  })

  return (
    <div className="stack">
      <h1>{e.name}</h1>
      <p>{e.description}</p>
      <div className="card small">
        <div><b>Intensité :</b> {INTENSITY[e.intensity]} · <b>Difficulté :</b> {e.difficulty}/5</div>
        <div><b>Séries :</b> {e.defaultSets} · <b>{e.mode === 'time' ? 'Durée' : 'Reps'} :</b> {e.targetMin}–{e.targetMax}{e.mode === 'time' ? ' s' : ''}{e.repeats ? ` × ${e.repeats}` : ''}</div>
        <div><b>Repos :</b> {e.restSec} s (minimum {e.minRestSec} s){e.rir != null ? ` · garder ${e.rir} rep(s) en réserve` : ''}</div>
        <div><b>Matériel :</b> {e.equipment.map((q) => EQUIP_LABEL[q]).join(', ')}{e.pentaHangOk ? ' (ou poignées du Penta suspendu)' : ''}</div>
        <div><b>Sollicite :</b> {(Object.entries(e.structures) as [StructureId, number][]).sort((a, b) => b[1] - a[1]).map(([k, w]) => `${STRUCTURE_LABEL[k]} ${Math.round(w * 100)} %`).join(', ') || '—'}</div>
        {e.prerequisites && <div><b>Prérequis :</b> {e.prerequisites}</div>}
      </div>
      <h3>Comment faire</h3>
      <div className="card"><HowToCard exerciseId={e.id} /></div>
      {e.cues.length > 0 && (<><h3>Points clés</h3><ul className="reasons">{e.cues.map((c, i) => <li key={i}>{c}</li>)}</ul></>)}
      {e.stopSignals.length > 0 && (<><h3>Signaux d’arrêt</h3><ul className="reasons">{e.stopSignals.map((c, i) => <li key={i}>{c}</li>)}</ul></>)}
      {e.variants && (<><h3>Protocole</h3><ul className="reasons">{e.variants.map((v, i) => <li key={i}>{v.label}{v.repeats ? ` × ${v.repeats}` : ''}</li>)}</ul></>)}

      <h3>Historique</h3>
      {hist.length === 0 && <p className="muted">Pas encore réalisé.</p>}
      {chart.length > 1 && (
        <div className="card">
          <div className="muted small">{e.id === 'weighted-pullup' ? 'Lest max estimé (1RM, kg)' : 'Meilleure performance'}</div>
          <div className="chart-wrap">
            <ResponsiveContainer>
              <LineChart data={chart} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)' }} />
                <Line type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
      <ul className="plain small">
        {hist.slice(0, 15).map((h) => (
          <li key={h.sessionId}>
            <b>{fmtDate(h.date, { day: 'numeric', month: 'short' })}</b> :{' '}
            {h.sets.map((s) => `${s.variant ? `${s.variant} ` : ''}${s.reps ?? ''}${s.durationSec ? `×${s.durationSec}s` : ''}${s.loadKg != null ? ` ${fmtKg(s.loadKg)}` : ''}${s.rir != null ? ` (RIR ${s.rir})` : ''}`).join(' / ')}
          </li>
        ))}
      </ul>
      {e.sources && (<><h3>Sources</h3><ul className="reasons small">{e.sources.map((s) => <li key={s}><a href={s} target="_blank" rel="noreferrer">{s}</a></li>)}</ul></>)}
    </div>
  )
}
