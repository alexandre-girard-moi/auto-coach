import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { db, deleteSession } from '../db/db'
import { STRUCTURES } from '../domain/structures'
import type { ActivitySession, IntensityTier, PainReport, StructureId } from '../domain/types'
import { ChipPicker, PainPicker, range } from '../components/Form'
import { toLocalInput } from '../lib/format'

const TIERS: { id: IntensityTier; label: string }[] = [
  { id: 'light', label: 'Légère' },
  { id: 'moderate', label: 'Modérée' },
  { id: 'max', label: 'Intense' },
]

export default function LogFree() {
  const nav = useNavigate()
  const { id } = useParams()
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(toLocalInput(new Date(Date.now() - 3600_000)))
  const [duration, setDuration] = useState(30)
  const [rpe, setRpe] = useState(5)
  const [tier, setTier] = useState<IntensityTier>('moderate')
  const [zones, setZones] = useState<StructureId[]>([])
  const [pain, setPain] = useState<PainReport[]>([])
  const [notes, setNotes] = useState('')

  useEffect(() => {
    if (!id) return
    void db.sessions.get(Number(id)).then((s) => {
      if (!s) return
      setTitle(s.title ?? '')
      setDate(toLocalInput(s.date))
      setDuration(s.durationMin)
      setRpe(s.rpe)
      setTier(s.freeIntensity ?? 'moderate')
      setZones(Object.keys(s.freeStructures ?? {}) as StructureId[])
      setPain(s.pain)
      setNotes(s.notes ?? '')
    })
  }, [id])

  const save = async () => {
    const s: ActivitySession = {
      ...(id ? { id: Number(id) } : {}),
      date: new Date(date).toISOString(),
      type: 'free',
      title: title || 'Activité libre',
      durationMin: duration,
      rpe,
      freeIntensity: tier,
      freeStructures: Object.fromEntries(zones.map((z) => [z, 0.8])),
      pain,
      notes: notes || undefined,
    }
    await db.sessions.put(s)
    nav(-1)
  }

  return (
    <div className="stack">
      <h1>{id ? 'Modifier' : 'Activité libre'}</h1>
      <label className="field">
        <span>Quoi ?</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ex. Course, vélo, muscu, voie…" />
      </label>
      <label className="field">
        <span>Début</span>
        <input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <ChipPicker label="Durée (min)" options={[15, 30, 45, 60, 90, 120]} value={duration} onChange={setDuration} />
      <ChipPicker label="Effort (RPE)" options={range(1, 10)} value={rpe} onChange={setRpe} />
      <ChipPicker label="Intensité" options={TIERS.map((t) => t.id)} value={tier} onChange={setTier} render={(t) => TIERS.find((x) => x.id === t)!.label} />
      <div className="field" style={{ marginTop: 10 }}>
        <div className="muted small" style={{ marginBottom: 4 }}>Zones sollicitées</div>
        <div className="chips">
          {STRUCTURES.filter((s) => s.id !== 'systemic').map((s) => (
            <button key={s.id} className={`chip ${zones.includes(s.id) ? 'on' : ''}`} onClick={() => setZones((z) => (z.includes(s.id) ? z.filter((x) => x !== s.id) : [...z, s.id]))}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <PainPicker value={pain} onChange={setPain} />
      <label className="field">
        <span>Commentaire</span>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <button className="btn-primary btn-big" onClick={save}>Enregistrer</button>
      {id && (
        <button className="btn-danger" onClick={async () => { if (confirm('Supprimer définitivement cette séance ?')) { await deleteSession(Number(id)); nav(-1) } }}>
          Supprimer la séance
        </button>
      )}
    </div>
  )
}
