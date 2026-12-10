import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { db } from '../db/db'
import type { PainReport } from '../domain/types'
import { ChipPicker, PainPicker, range } from '../components/Form'

export default function Wellness() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const painMode = params.get('pain') === '1'
  const [fatigue, setFatigue] = useState<number | undefined>(painMode ? undefined : 2)
  const [pain, setPain] = useState<PainReport[]>([])
  const [note, setNote] = useState('')

  const save = async () => {
    await db.wellness.add({ date: new Date().toISOString(), fatigue, pain, note: note || undefined })
    nav('/')
  }

  return (
    <div className="stack">
      <h1>{painMode ? 'Signaler une douleur' : 'Mon état du jour'}</h1>
      {!painMode && (
        <>
          <ChipPicker
            label="Fatigue générale (1 = en forme, 5 = épuisé)"
            options={range(1, 5)}
            value={fatigue}
            onChange={setFatigue}
          />
          <p className="muted small">
            Une fatigue de 4 ou 5 (mauvaise nuit, stress, malade…) pousse le coach vers une séance plus légère ou du repos pendant 24 h.
          </p>
        </>
      )}
      <PainPicker value={pain} onChange={setPain} />
      <label className="field">
        <span>Note</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="ex. raideur au majeur le matin" />
      </label>
      <button className="btn-primary btn-big" onClick={save} disabled={painMode && pain.length === 0}>Enregistrer</button>
    </div>
  )
}
