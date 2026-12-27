import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, deleteSession, getProfile } from '../db/db'
import { scaleById } from '../data/grades'
import { LevelChip } from './ClimbSession'
import type { ActivitySession, BoulderLog, ClimbingSessionType, PainReport } from '../domain/types'
import { BlocEditor } from '../components/BlocEditor'
import { summarizeBlocs } from '../engine/climbing'
import { dayKey } from '../engine/context'
import { ChipPicker, PainPicker, range } from '../components/Form'
import { buildClimbSession } from '../lib/climbLog'
import { toLocalInput } from '../lib/format'

const TYPES: { id: ClimbingSessionType; label: string; hint: string }[] = [
  { id: 'force', label: 'Limite', hint: 'Blocs durs à ton max, plusieurs essais' },
  { id: 'volume', label: 'Volume', hint: 'Beaucoup de blocs plus faciles' },
  { id: 'technique', label: 'Technique', hint: 'Blocs faciles, travail du geste' },
  { id: 'mixte', label: 'Mixte', hint: 'Essais durs puis volume' },
  { id: 'puissance', label: 'Puissance', hint: 'Jetés, mouvements explosifs' },
]

export default function LogClimb() {
  const nav = useNavigate()
  const { id } = useParams()
  const [existing, setExisting] = useState<ActivitySession | undefined>()
  const [date, setDate] = useState(toLocalInput(new Date(Date.now() - 2 * 3600_000)))
  const [duration, setDuration] = useState(120)
  // No silent default: the type drives recovery, so the user picks it (one tap).
  const [type, setType] = useState<ClimbingSessionType | undefined>()
  const [rpe, setRpe] = useState(7)
  const profile = useLiveQuery(getProfile)
  const [grade, setGrade] = useState<string | undefined>()
  const [scaleId, setScaleId] = useState<string | undefined>()
  const [attempts, setAttempts] = useState<number | ''>('')
  const [sends, setSends] = useState<number | ''>('')
  const [fingerFeel, setFingerFeel] = useState(2)
  const [forearm, setForearm] = useState(3)
  const [fatigue, setFatigue] = useState(3)
  const [pain, setPain] = useState<PainReport[]>([])
  const [notes, setNotes] = useState('')
  const [blocs, setBlocs] = useState<BoulderLog[]>([])

  useEffect(() => {
    if (!id) return
    void db.sessions.get(Number(id)).then((s) => {
      if (!s) return
      setExisting(s)
      setDate(toLocalInput(s.date))
      setDuration(s.durationMin)
      setRpe(s.rpe)
      setPain(s.pain)
      setNotes(s.notes ?? '')
      setFatigue(s.fatigueAfter ?? 3)
      if (s.climbing) {
        setType(s.climbing.sessionType)
        setGrade(s.climbing.gradeMax)
        setScaleId(s.climbing.scale ?? 'font')
        setAttempts(s.climbing.attempts ?? '')
        setSends(s.climbing.sends ?? '')
        setFingerFeel(s.climbing.fingerFeel)
        setForearm(s.climbing.forearmFatigue)
        setBlocs(s.climbing.blocs ?? [])
      }
    })
  }, [id])

  const scale = scaleById(scaleId ?? profile?.gradeScale)
  const curGrade = grade ?? profile?.currentLevel
  const detail = blocs.length ? summarizeBlocs(blocs, scale.id) : undefined

  const save = async () => {
    if (!type) return
    const iso = new Date(date).toISOString()
    const s = buildClimbSession(
      {
        date: iso,
        durationMin: duration,
        type,
        rpe,
        fatigueAfter: fatigue,
        pain,
        notes,
        gradeMax: curGrade,
        scale: scale.id,
        attempts: attempts === '' ? undefined : attempts,
        sends: sends === '' ? undefined : sends,
        fingerFeel,
        forearmFatigue: forearm,
        blocs,
      },
      existing,
    )
    await db.sessions.put(s)
    await db.planned.where('date').equals(dayKey(iso)).delete()
    nav(-1)
  }

  return (
    <div className="stack">
      <h1>{id ? 'Modifier' : 'Séance de bloc'}</h1>
      <label className="field">
        <span>Début</span>
        <input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <div className="field">
        <span>Durée totale (min), échauffement compris</span>
        <div className="stepper">
          <button onClick={() => setDuration((d) => Math.max(5, d - 5))}>−</button>
          <div className="val">{duration} min</div>
          <button onClick={() => setDuration((d) => d + 5)}>+</button>
        </div>
      </div>
      <ChipPicker
        label="Type de séance"
        options={TYPES.map((t) => t.id)}
        value={type as ClimbingSessionType}
        onChange={setType}
        render={(t) => TYPES.find((x) => x.id === t)!.label}
      />
      {type ? (
        <p className="muted small">{TYPES.find((t) => t.id === type)?.hint}. L’échauffement sur blocs faciles ne rend pas la séance légère.</p>
      ) : (
        <p className="warn small">Choisis le type de séance : il compte pour la récupération de tes doigts.</p>
      )}
      <ChipPicker label="Intensité globale (RPE)" options={range(1, 10)} value={rpe} onChange={setRpe} />
      <BlocEditor scale={scale} blocs={blocs} onChange={setBlocs} />
      {detail ? (
        <p className="muted small">
          {blocs.length} bloc{blocs.length > 1 ? 's' : ''} · {detail.sends} réussi{detail.sends > 1 ? 's' : ''} ({detail.newSends} nouveau{detail.newSends > 1 ? 'x' : ''}, {detail.projectSends} projet{detail.projectSends > 1 ? 's' : ''}, {detail.repeats} déjà réussi{detail.repeats > 1 ? 's' : ''}) · {detail.attempts} essais
        </p>
      ) : (
        <>
          <div className="field">
            <span className="muted small">Bloc le plus dur travaillé</span>
            <div className="chips">
              {scale.levels.map((l) => <LevelChip key={l.id} level={l} on={curGrade === l.id} onClick={() => setGrade(l.id)} />)}
            </div>
          </div>
          <div className="row">
            <label className="field grow">
              <span>Essais (approx.)</span>
              <input type="number" inputMode="numeric" value={attempts} onChange={(e) => setAttempts(e.target.value === '' ? '' : Number(e.target.value))} />
            </label>
            <label className="field grow">
              <span>Blocs réussis</span>
              <input type="number" inputMode="numeric" value={sends} onChange={(e) => setSends(e.target.value === '' ? '' : Number(e.target.value))} />
            </label>
          </div>
        </>
      )}
      <ChipPicker label="Sensations doigts (1 = top, 5 = douloureux)" options={range(1, 5)} value={fingerFeel} onChange={setFingerFeel} />
      <ChipPicker label="Fatigue avant-bras (1–5)" options={range(1, 5)} value={forearm} onChange={setForearm} />
      <ChipPicker label="Fatigue générale après (1–5)" options={range(1, 5)} value={fatigue} onChange={setFatigue} />
      <PainPicker value={pain} onChange={setPain} />
      <label className="field">
        <span>Commentaire</span>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <button className="btn-primary btn-big" onClick={save} disabled={!type}>Enregistrer</button>
      {id && (
        <button className="btn-danger" onClick={async () => { if (confirm('Supprimer définitivement cette séance ?')) { await deleteSession(Number(id)); nav(-1) } }}>
          Supprimer la séance
        </button>
      )}
    </div>
  )
}
