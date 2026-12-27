import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { db, deleteSession, getProfile, saveSessionWithSets } from '../db/db'
import { EXERCISE_BY_ID } from '../data/exercises'
import type { ActivitySession, ExerciseSet, Feel } from '../domain/types'
import { ChipPicker, PainPicker, range } from '../components/Form'
import { toLocalInput } from '../lib/format'

const num = (v: string) => (v === '' ? undefined : Number(v.replace(',', '.')))

export default function SessionEdit() {
  const { id } = useParams()
  const nav = useNavigate()
  const [s, setS] = useState<ActivitySession | null>(null)
  const [sets, setSets] = useState<ExerciseSet[]>([])
  const [profileBw, setProfileBw] = useState(70)

  useEffect(() => {
    void (async () => {
      const sess = await db.sessions.get(Number(id))
      setS(sess ?? null)
      setProfileBw((await getProfile()).bodyweightKg)
      setSets(await db.sets.where('sessionId').equals(Number(id)).sortBy('id'))
    })()
  }, [id])

  if (!s) return <p className="muted">Séance introuvable.</p>

  const bw = s.bodyweightKg ?? profileBw
  // Finger hangs on the scale: the reading is what was entered; the load is derived from it.
  const onScale = (x: ExerciseSet) => !!EXERCISE_BY_ID[x.exerciseId]?.loadable && EXERCISE_BY_ID[x.exerciseId]?.mode === 'time' && x.exerciseId !== 'weighted-pullup'
  const setReading = (i: number, v: number | undefined) =>
    upd(i, { assistKg: v, loadKg: v == null || Number.isNaN(v) ? undefined : Math.round((bw + (sets[i].packKg ?? 0) - v) * 10) / 10 })
  const upd = (i: number, patch: Partial<ExerciseSet>) => setSets((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  const save = async () => {
    await saveSessionWithSets(s, sets.map(({ id: _id, ...rest }) => rest))
    nav(-1)
  }
  const remove = async () => {
    if (!confirm('Supprimer définitivement cette séance ?')) return
    await deleteSession(s.id!)
    nav(-1)
  }

  return (
    <div className="stack">
      <h1>Modifier la séance</h1>
      <label className="field">
        <span>Début</span>
        <input type="datetime-local" value={toLocalInput(s.date)} onChange={(e) => setS({ ...s, date: new Date(e.target.value).toISOString() })} />
      </label>
      <label className="field">
        <span>Durée (min)</span>
        <input type="number" value={s.durationMin} onChange={(e) => setS({ ...s, durationMin: Number(e.target.value) })} />
      </label>
      <ChipPicker label="RPE" options={range(1, 10)} value={s.rpe} onChange={(rpe) => setS({ ...s, rpe })} />
      <PainPicker value={s.pain} onChange={(pain) => setS({ ...s, pain })} />

      {sets.length > 0 && (
        <div className="card">
          <div className="muted small">Ressenti par exercice (adapte la prochaine séance)</div>
          {[...new Set(sets.filter((x) => !x.skipped).map((x) => x.exerciseId))].map((exId) => {
            const cur = sets.find((x) => x.exerciseId === exId)?.feel ?? 'ok'
            return (
              <div key={exId} style={{ marginTop: 8 }}>
                <div className="small"><b>{EXERCISE_BY_ID[exId]?.name ?? exId}</b></div>
                <div className="chips">
                  {([['easy', 'Trop facile'], ['ok', 'Bien'], ['hard', 'Trop dur']] as [Feel, string][]).map(([f, label]) => (
                    <button key={f} className={`chip ${cur === f ? 'on' : ''}`} onClick={() => setSets((xs) => xs.map((x) => (x.exerciseId === exId ? { ...x, feel: f } : x)))}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {sets.length > 0 && (
        <p className="muted small">
          Seules les séries de travail sont enregistrées : les paliers d’échauffement (no-hang à 40, 60, 75, 85 %) n’y figurent pas, ils ne comptent pas pour la progression.
          {sets.some(onScale) && ' Doigts : saisis la lecture de la balance (poids du jour ' + String(bw).replace('.', ',') + ' kg). Lecture devinée ? Vide la case : la série compte sans charge mesurée et la progression ne se base pas dessus.'}
        </p>
      )}
      {sets.length > 0 && (
        <div className="card" style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr><th>Exercice</th><th>Reps</th><th>Durée</th><th>Charge / balance</th><th>RIR</th><th /></tr>
            </thead>
            <tbody>
              {sets.map((x, i) => (
                <tr key={i} style={{ opacity: x.skipped ? 0.4 : 1 }}>
                  <td className="small">{EXERCISE_BY_ID[x.exerciseId]?.name ?? x.exerciseId}{x.variant ? ` (${x.variant})` : ''}</td>
                  <td><input inputMode="numeric" value={x.reps ?? ''} onChange={(e) => upd(i, { reps: num(e.target.value) })} /></td>
                  <td><input inputMode="numeric" value={x.durationSec ?? ''} onChange={(e) => upd(i, { durationSec: num(e.target.value) })} /></td>
                  <td>
                    {onScale(x) ? (
                      <>
                        <input inputMode="decimal" placeholder="balance" value={x.assistKg ?? ''} onChange={(e) => setReading(i, num(e.target.value))} />
                        <div className="muted small">{x.loadKg != null ? `charge ${String(x.loadKg).replace('.', ',')} kg` : 'non mesurée'}</div>
                      </>
                    ) : (
                      <input inputMode="decimal" value={x.loadKg ?? ''} onChange={(e) => upd(i, { loadKg: num(e.target.value) })} />
                    )}
                  </td>
                  <td><input inputMode="numeric" value={x.rir ?? ''} onChange={(e) => upd(i, { rir: num(e.target.value) })} /></td>
                  <td><button className="btn-ghost" onClick={() => setSets((xs) => xs.filter((_, j) => j !== i))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <label className="field">
        <span>Commentaire</span>
        <textarea value={s.notes ?? ''} onChange={(e) => setS({ ...s, notes: e.target.value })} />
      </label>
      <button className="btn-primary btn-big" onClick={save}>Enregistrer</button>
      <button className="btn-danger" onClick={remove}>Supprimer la séance</button>
    </div>
  )
}
