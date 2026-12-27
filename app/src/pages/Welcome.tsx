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
  { id: 'weights', label: 'Lest (ceinture ou sac + disques)' },
  { id: 'band', label: 'Élastique' },
  { id: 'gripRing', label: 'Anneau de préhension' },
]

const DAYS = [1, 2, 3, 4, 5, 6, 0]
const DAY_LABEL = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam']

/** Neutral starting point: nothing assumed about the user (no bodyweight, no equipment but the floor). */
const NEUTRAL: UserProfile = {
  ...DEFAULT_PROFILE,
  bodyweightKg: 0,
  maxPullups: -1,
  weightedPullupExperienceKg: 0,
  equipment: ['floor'],
  climbDays: [],
  // Goals and light finger volume are the owner's choices: neutral values, editable in Settings.
  mainGoal: 'general',
  secondaryGoal: 'general',
  lightFingersPerWeek: 2,
}

/** First launch: the few numbers the coach needs to propose sensible loads. */
export default function Welcome({ onDone }: { onDone: () => void }) {
  const nav = useNavigate()
  const [p, setP] = useState<UserProfile>(NEUTRAL)
  const [accepted, setAccepted] = useState(false)
  const [tried, setTried] = useState(false)
  const set = <K extends keyof UserProfile>(k: K, v: UserProfile[K]) => setP({ ...p, [k]: v })
  const toggleEq = (id: Equipment, on: boolean) => set('equipment', on ? p.equipment.filter((x) => x !== id) : [...p.equipment, id])
  const weightOk = p.bodyweightKg >= 30 && p.bodyweightKg <= 200
  const pullOk = p.maxPullups >= 0 && p.maxPullups <= 60
  const ok = weightOk && pullOk && accepted
  const save = async () => {
    setTried(true)
    if (!ok) return
    await saveProfile({
      ...p,
      weightedPullupExperienceKg: p.equipment.includes('weights') ? p.weightedPullupExperienceKg : 0,
      disclaimerAcceptedAt: new Date().toISOString(),
    })
    onDone()
    nav('/', { replace: true })
  }
  return (
    <div className="stack">
      <h1>Salut 👋</h1>
      <p>Je suis ton coach de préparation physique pour le bloc. Quelques infos pour calibrer les charges, ensuite je m’occupe de tout.</p>
      <label className="field">
        <span>Ton poids (kg)</span>
        <input type="number" inputMode="decimal" value={p.bodyweightKg || ''} placeholder="ex. 70" onChange={(e) => set('bodyweightKg', Number(e.target.value))} />
        {tried && !weightOk && <span className="warn small">Entre ton poids (entre 30 et 200 kg) : les charges en dépendent.</span>}
      </label>
      <LevelPicker profile={p} onChange={(patch) => setP({ ...p, ...patch })} />
      <label className="field">
        <span>Tractions strictes max (sans lest, 0 si aucune)</span>
        <input type="number" inputMode="numeric" value={p.maxPullups >= 0 ? p.maxPullups : ''} placeholder="ex. 8" onChange={(e) => set('maxPullups', e.target.value === '' ? -1 : Number(e.target.value))} />
        {tried && !pullOk && <span className="warn small">Indique ton nombre de tractions : en dessous de 10, on construit d’abord la base.</span>}
      </label>
      <div className="field" style={{ marginTop: 10 }}>
        <div className="muted small" style={{ marginBottom: 4 }}>Ton matériel (le sol suffit pour commencer)</div>
        <div className="chips">
          {EQUIPMENT.map((e) => {
            const on = p.equipment.includes(e.id)
            return (
              <button key={e.id} className={`chip ${on ? 'on' : ''}`} onClick={() => toggleEq(e.id, on)}>
                {e.label}
              </button>
            )
          })}
        </div>
      </div>
      {p.equipment.includes('weights') && (
        <label className="field">
          <span>Lest avec lequel tu fais ~5 tractions propres (kg, 0 si jamais fait)</span>
          <input type="number" inputMode="decimal" value={p.weightedPullupExperienceKg} onChange={(e) => set('weightedPullupExperienceKg', Number(e.target.value))} />
        </label>
      )}
      <div className="field">
        <span>As-tu une balance ? Indispensable pour mesurer ta force doigts.</span>
        <div className="chips">
          <button className={`chip ${p.equipment.includes('scale') ? 'on' : ''}`} onClick={() => !p.equipment.includes('scale') && toggleEq('scale', false)}>Oui</button>
          <button className={`chip ${!p.equipment.includes('scale') ? 'on' : ''}`} onClick={() => p.equipment.includes('scale') && toggleEq('scale', true)}>Non</button>
        </div>
      </div>
      <ChipPicker label="Séances de grimpe par semaine" options={range(0, 5)} value={p.weeklyClimbing} onChange={(v) => set('weeklyClimbing', v)} />
      <div className="field">
        <span>Tes jours de grimpe (laisse vide : le coach te les propose)</span>
        <div className="chips">
          {DAYS.map((d) => {
            const on = (p.climbDays ?? []).includes(d)
            return (
              <button key={d} className={`chip ${on ? 'on' : ''}`} onClick={() => set('climbDays', on ? (p.climbDays ?? []).filter((x) => x !== d) : [...(p.climbDays ?? []), d])}>
                {DAY_LABEL[d]}
              </button>
            )
          })}
        </div>
      </div>
      <ChipPicker label="Séances de prépa par semaine" options={[TRAINING_AUTO, ...range(1, 4)]} value={p.weeklyTraining} onChange={(v) => set('weeklyTraining', v)} render={(v) => (v === TRAINING_AUTO ? 'Libre (le coach adapte)' : String(v))} />
      <ChipPicker label="Durée max d’une séance (min)" options={[15, 20, 25, 30, 40]} value={p.sessionMaxMin} onChange={(v) => set('sessionMaxMin', v)} />
      <label className="row" style={{ gap: 8 }}>
        <input type="checkbox" checked={!!p.under18} onChange={(e) => set('under18', e.target.checked)} />
        <span>J’ai moins de 18 ans (pas de travail max des doigts ni de lest)</span>
      </label>
      <label className="field">
        <span>Blessures passées (optionnel)</span>
        <textarea value={p.injuryHistory} onChange={(e) => set('injuryHistory', e.target.value)} />
      </label>
      <div className="card">
        <b>Ceci n’est pas un avis médical.</b>
        <p className="small">
          Les séances sont proposées à partir de règles d’entraînement et d’études publiées. En cas de douleur, de blessure ou de doute sur ta santé, demande l’avis d’un médecin ou d’un kiné.
        </p>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
          <span>J’ai compris</span>
        </label>
        {tried && !accepted && <span className="warn small">Coche « J’ai compris » pour continuer.</span>}
      </div>
      <button className="btn-primary btn-big" onClick={save}>C’est parti</button>
      <button className="btn-ghost small" onClick={() => setP({ ...DEFAULT_PROFILE, climbDays: [] })}>Charger le profil démo</button>
      <p className="muted small">Tout reste modifiable dans Réglages. Tes données restent sur ce téléphone.</p>
    </div>
  )
}
