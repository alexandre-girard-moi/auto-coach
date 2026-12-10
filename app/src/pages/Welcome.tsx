import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { saveProfile } from '../db/db'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import type { Equipment, UserProfile } from '../domain/types'
import { ChipPicker, LevelPicker, range } from '../components/Form'
import { TRAINING_AUTO } from '../engine/recommend'

const EQUIPMENT: { id: Equipment; label: string }[] = [
  { id: 'pullupBar', label: 'Barre de traction' },
  { id: 'penta', label: 'YY Vertical Penta' },
  { id: 'pentaHang', label: 'Penta suspendu (tractions aux poignées)' },
  { id: 'weights', label: 'Lest (sac + poids)' },
  { id: 'band', label: 'Élastique' },
  { id: 'gripRing', label: 'Anneau de préhension' },
  { id: 'scale', label: 'Balance' },
]

/** First launch: the few numbers the coach needs to propose sensible loads. */
export default function Welcome({ onDone }: { onDone: () => void }) {
  const nav = useNavigate()
  const [p, setP] = useState<UserProfile>(DEFAULT_PROFILE)
  const set = <K extends keyof UserProfile>(k: K, v: UserProfile[K]) => setP({ ...p, [k]: v })
  const save = async () => {
    await saveProfile(p)
    onDone()
    nav('/', { replace: true })
  }
  return (
    <div className="stack">
      <h1>Salut 👋</h1>
      <p>Je suis ton coach de préparation physique pour le bloc. Quelques infos pour calibrer les charges, ensuite je m’occupe de tout.</p>
      <label className="field">
        <span>Ton poids (kg)</span>
        <input type="number" inputMode="decimal" value={p.bodyweightKg} onChange={(e) => set('bodyweightKg', Number(e.target.value))} />
      </label>
      <LevelPicker profile={p} onChange={(patch) => setP({ ...p, ...patch })} />
      <label className="field">
        <span>Tractions strictes max (sans lest)</span>
        <input type="number" inputMode="numeric" value={p.maxPullups} onChange={(e) => set('maxPullups', Number(e.target.value))} />
      </label>
      <label className="field">
        <span>Lest avec lequel tu fais ~5 tractions propres (kg, 0 si jamais fait)</span>
        <input type="number" inputMode="decimal" value={p.weightedPullupExperienceKg} onChange={(e) => set('weightedPullupExperienceKg', Number(e.target.value))} />
      </label>
      <ChipPicker label="Séances de grimpe par semaine" options={range(0, 5)} value={p.weeklyClimbing} onChange={(v) => set('weeklyClimbing', v)} />
      <ChipPicker label="Séances de prépa par semaine" options={[TRAINING_AUTO, ...range(1, 4)]} value={p.weeklyTraining} onChange={(v) => set('weeklyTraining', v)} render={(v) => (v === TRAINING_AUTO ? 'Libre (le coach adapte)' : String(v))} />
      <ChipPicker label="Durée max d’une séance (min)" options={[15, 20, 25, 30, 40]} value={p.sessionMaxMin} onChange={(v) => set('sessionMaxMin', v)} />
      <div className="field" style={{ marginTop: 10 }}>
        <div className="muted small" style={{ marginBottom: 4 }}>Ton matériel</div>
        <div className="chips">
          {EQUIPMENT.map((e) => {
            const on = p.equipment.includes(e.id)
            return (
              <button key={e.id} className={`chip ${on ? 'on' : ''}`} onClick={() => set('equipment', on ? p.equipment.filter((x) => x !== e.id) : [...p.equipment, e.id])}>
                {e.label}
              </button>
            )
          })}
        </div>
      </div>
      <label className="field">
        <span>Blessures passées (optionnel)</span>
        <textarea value={p.injuryHistory} onChange={(e) => set('injuryHistory', e.target.value)} />
      </label>
      <button className="btn-primary btn-big" onClick={save}>C’est parti</button>
      <p className="muted small">Tout reste modifiable dans Réglages. Tes données restent sur ce téléphone.</p>
    </div>
  )
}
