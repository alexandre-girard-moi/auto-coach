import { achievableLoads, dumbbellLoads, parsePlates } from '../engine/plates'
import { useLiveQuery } from 'dexie-react-hooks'
import { useRef } from 'react'
import { exportAll, getProfile, getRules, importAll, saveProfile, saveRules } from '../db/db'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES, type Rules } from '../data/rules'
import { STRUCTURES } from '../domain/structures'
import type { Equipment, IntensityTier, UserProfile } from '../domain/types'
import { ChipPicker, LevelPicker, range } from '../components/Form'
import { TRAINING_AUTO } from '../engine/recommend'

const EQUIPMENT: { id: Equipment; label: string }[] = [
  { id: 'pullupBar', label: 'Barre de traction' },
  { id: 'penta', label: 'YY Vertical Penta' },
  { id: 'pentaHang', label: 'Penta suspendu (tractions aux poignées)' },
  { id: 'weights', label: 'Lest (ceinture ou sac + disques)' },
  { id: 'band', label: 'Élastique' },
  { id: 'gripRing', label: 'Anneau de préhension' },
  { id: 'scale', label: 'Balance' },
]
/** Monday first; values are Date.getDay() (0 = Sunday). */
const DAYS: [number, string][] = [[1, 'L'], [2, 'M'], [3, 'M'], [4, 'J'], [5, 'V'], [6, 'S'], [0, 'D']]
const TIER_LABEL: Record<IntensityTier, string> = { max: 'Max', power: 'Puissance', moderate: 'Modéré', light: 'Léger' }

export default function Settings() {
  const profile = useLiveQuery(getProfile)
  const rules = useLiveQuery(getRules)
  const fileRef = useRef<HTMLInputElement>(null)
  if (!profile || !rules) return null

  const set = <K extends keyof UserProfile>(k: K, v: UserProfile[K]) => void saveProfile({ ...profile, [k]: v })
  const setRules = (r: Rules) => void saveRules(r)
  const numField = (label: string, k: keyof UserProfile, step = 1) => (
    <label className="field">
      <span>{label}</span>
      <input type="number" step={step} inputMode="decimal" value={profile[k] as number} onChange={(e) => set(k, Number(e.target.value) as never)} />
    </label>
  )

  const doExport = async () => {
    const data = await exportAll()
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `auto-coach-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const doImport = async (f: File) => {
    try {
      const data = JSON.parse(await f.text())
      if (!data.sessions || !confirm('Remplacer toutes les données actuelles par ce fichier ? Une sauvegarde de tes données actuelles va d’abord être téléchargée.')) return
      // Safety copy of the current data before replacing it.
      await doExport()
      await importAll(data)
      alert('Import terminé.')
    } catch {
      alert('Fichier invalide.')
    }
  }

  return (
    <div className="stack">
      <h1>Réglages</h1>

      <div className="card">
        <h2>Profil</h2>
        <LevelPicker profile={profile} onChange={(patch) => void saveProfile({ ...profile, ...patch })} />
        {numField('Poids de corps (kg) — sert au calcul des charges', 'bodyweightKg', 0.5)}
        <div className="chips">
          <button className={`chip ${profile.weightTracking !== false ? 'on' : ''}`} onClick={() => set('weightTracking', profile.weightTracking === false)}>
            Pesée du matin sur l’accueil (met à jour ce poids)
          </button>
        </div>
        {numField('Tractions strictes max', 'maxPullups')}
        {numField('Lest déjà utilisé en tractions (kg)', 'weightedPullupExperienceKg', 0.5)}
        <ChipPicker label="Objectif principal" options={['maxStrength', 'power', 'general'] as const} value={profile.mainGoal} onChange={(v) => set('mainGoal', v)} render={(v) => ({ maxStrength: 'Force max', power: 'Puissance', general: 'Général' })[v]} />
        <ChipPicker label="Objectif secondaire" options={['power', 'maxStrength', 'general'] as const} value={profile.secondaryGoal} onChange={(v) => set('secondaryGoal', v)} render={(v) => ({ maxStrength: 'Force max', power: 'Puissance', general: 'Renforcement' })[v]} />
        <ChipPicker label="Jours de grimpe" options={['auto', 'manual'] as const} value={profile.climbScheduling ?? 'auto'} onChange={(v) => set('climbScheduling', v)} render={(v) => (v === 'auto' ? 'Le coach propose' : 'Je décide')} />
        <div className="field">
          <span>Jours de grimpe habituels (optionnel)</span>
          <div className="chips">
            {DAYS.map(([d, l]) => {
              const on = (profile.climbDays ?? []).includes(d)
              return (
                <button key={d} className={`chip ${on ? 'on' : ''}`} onClick={() => set('climbDays', on ? (profile.climbDays ?? []).filter((x) => x !== d) : [...(profile.climbDays ?? []), d])}>
                  {l}
                </button>
              )
            })}
          </div>
          <span className="muted small">Si tu grimpes à jours fixes, coche-les : le coach organise la prépa autour. Sinon laisse vide, il propose les jours.</span>
        </div>
        <ChipPicker label="Séances d’escalade / semaine" options={range(0, 5)} value={profile.weeklyClimbing} onChange={(v) => set('weeklyClimbing', v)} />
        <ChipPicker label="Séances de prépa / semaine" options={[TRAINING_AUTO, ...range(0, 5)]} value={profile.weeklyTraining} onChange={(v) => set('weeklyTraining', v)} render={(v) => (v === TRAINING_AUTO ? 'Libre (le coach adapte)' : String(v))} />
        <ChipPicker label="Durée max d’une séance (min)" options={[10, 15, 20, 25, 30, 40, 45]} value={profile.sessionMaxMin} onChange={(v) => set('sessionMaxMin', v)} />
        <ChipPicker label="No-hang léger : max par semaine" options={range(0, 7)} value={profile.lightFingersPerWeek} onChange={(v) => set('lightFingersPerWeek', v)} />
        <label className="field">
          <span>Blessures passées / remarques</span>
          <textarea value={profile.injuryHistory} onChange={(e) => set('injuryHistory', e.target.value)} />
        </label>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={!!profile.under18} onChange={(e) => set('under18', e.target.checked)} />
          <span>Moins de 18 ans (pas de travail max des doigts, pas de test, pas de lest)</span>
        </label>
        <label className="field">
          <span>Prise sur le Penta (rappelée à chaque séance doigts)</span>
          <input value={profile.pentaGrip ?? ''} placeholder="ex. réglette 20 mm, trou du milieu" onChange={(e) => set('pentaGrip', e.target.value || undefined)} />
        </label>
      </div>

      <div className="card">
        <h2>Matériel</h2>
        <div className="chips">
          {EQUIPMENT.map((e) => {
            const on = profile.equipment.includes(e.id)
            return (
              <button key={e.id} className={`chip ${on ? 'on' : ''}`} onClick={() => set('equipment', on ? profile.equipment.filter((x) => x !== e.id) : [...profile.equipment, e.id])}>
                {e.label}
              </button>
            )
          })}
        </div>
        {profile.equipment.includes('weights') && (
          <label className="field" style={{ marginTop: 8 }}>
            <span>Mes disques (kg) — les charges de tractions lestées s’adaptent à ce que tu peux monter</span>
            <input
              key={(profile.plates ?? []).join(',')}
              defaultValue={(profile.plates ?? []).map((p) => String(p).replace('.', ',')).join(' ')}
              placeholder="ex. 10 5 2 2 2  ou  10, 5, 3x2"
              onBlur={(e) => set('plates', parsePlates(e.target.value))}
            />
            {profile.plates?.length ? (
              <span className="muted small">Charges possibles : {achievableLoads(profile.plates).filter((x) => x > 0).map((x) => String(x).replace('.', ',')).join(', ')} kg</span>
            ) : null}
          </label>
        )}
        {profile.equipment.includes('weights') && (
          <label className="field" style={{ marginTop: 8 }}>
            <span>Barre courte d’haltère, à vide (kg) — pour les extensions de poignets (disques par paires)</span>
            <input
              key={String(profile.dumbbellBarKg ?? '')}
              inputMode="decimal"
              defaultValue={profile.dumbbellBarKg != null ? String(profile.dumbbellBarKg).replace('.', ',') : ''}
              placeholder="ex. 2 (vide si pas de barre)"
              onBlur={(e) => {
                const v = Number(e.target.value.replace(',', '.'))
                set('dumbbellBarKg', e.target.value.trim() && v > 0 ? v : undefined)
              }}
            />
            {profile.dumbbellBarKg ? (
              <span className="muted small">Charges haltère : {dumbbellLoads(profile.dumbbellBarKg, profile.plates).map((x) => String(x).replace('.', ',')).join(', ')} kg</span>
            ) : null}
          </label>
        )}
      </div>

      <div className="card">
        <h2>Séance guidée</h2>
        <div className="chips">
          <button className={`chip ${profile.voice ? 'on' : ''}`} onClick={() => set('voice', !profile.voice)}>Annonces vocales</button>
          <button className={`chip ${profile.sounds ? 'on' : ''}`} onClick={() => set('sounds', !profile.sounds)}>Bips</button>
        </div>
      </div>

      <div className="card">
        <h2>Exercices autorisés</h2>
        <p className="muted small">Décoche un exercice pour que le coach ne le propose plus.</p>
        <div className="chips">
          {EXERCISES.filter((e) => !e.warmup).map((e) => {
            const off = profile.disabledExercises.includes(e.id)
            return (
              <button key={e.id} className={`chip ${off ? '' : 'on'}`} onClick={() => set('disabledExercises', off ? profile.disabledExercises.filter((x) => x !== e.id) : [...profile.disabledExercises, e.id])}>
                {e.name}
              </button>
            )
          })}
        </div>
      </div>

      <div className="card" style={{ overflowX: 'auto' }}>
        <h2>Délais de récupération (h)</h2>
        <p className="muted small">
          Heures pour qu’un stimulus maximal soit totalement résorbé. Une structure redevient « disponible » à ~80 % de ce délai. Hypothèses de départ, pas des garanties.
        </p>
        <table>
          <thead>
            <tr><th>Structure</th>{(Object.keys(TIER_LABEL) as IntensityTier[]).map((t) => <th key={t}>{TIER_LABEL[t]}</th>)}</tr>
          </thead>
          <tbody>
            {STRUCTURES.map((s) => (
              <tr key={s.id}>
                <td className="small">{s.short}</td>
                {(Object.keys(TIER_LABEL) as IntensityTier[]).map((t) => (
                  <td key={t}>
                    <input
                      type="number"
                      inputMode="numeric"
                      value={rules.recoveryHours[t][s.id]}
                      onChange={(e) =>
                        setRules({ ...rules, recoveryHours: { ...rules.recoveryHours, [t]: { ...rules.recoveryHours[t], [s.id]: Number(e.target.value) } } })
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="field grow">
            <span>Écart min. entre no-hang légers (h)</span>
            <input type="number" value={rules.minHoursBetweenLightFingers} onChange={(e) => setRules({ ...rules, minHoursBetweenLightFingers: Number(e.target.value) })} />
          </label>
          <label className="field grow">
            <span>Incrément tractions (kg)</span>
            <input type="number" step={0.25} value={rules.pullupIncrementKg} onChange={(e) => setRules({ ...rules, pullupIncrementKg: Number(e.target.value) })} />
          </label>
        </div>
        <button style={{ marginTop: 10 }} onClick={() => confirm('Revenir aux règles par défaut ?') && setRules(DEFAULT_RULES)}>Règles par défaut</button>
      </div>

      <div className="card">
        <h2>Données</h2>
        <p className="muted small">Tes données restent sur ce téléphone. Exporte-les régulièrement pour les sauvegarder.</p>
        <div className="row">
          <button className="grow" onClick={doExport}>Exporter</button>
          <button className="grow" onClick={() => fileRef.current?.click()}>Importer</button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
        </div>
      </div>
    </div>
  )
}
