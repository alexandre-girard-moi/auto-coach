import { useState } from 'react'
import { db, saveProfile } from '../db/db'
import type { UserProfile, WellnessEntry } from '../domain/types'
import { average7, weighedToday, weighIns } from '../lib/weight'

const fmt = (kg: number) => `${kg.toFixed(1).replace('.', ',')} kg`

/**
 * Morning weigh-in in two taps: the stepper starts at the last weight.
 * Saving also updates the profile weight with the 7-day mean, used for all loads.
 */
export function WeightCard({ profile, wellness }: { profile: UserProfile; wellness: WellnessEntry[] }) {
  const list = weighIns(wellness)
  const last = list[list.length - 1]?.kg ?? profile.bodyweightKg
  const [kg, setKg] = useState<number>(last)
  if (profile.weightTracking === false || weighedToday(wellness)) return null

  const step = (d: number) => setKg((x) => Math.round((x + d) * 10) / 10)
  const save = async () => {
    const now = new Date()
    await db.wellness.add({ date: now.toISOString(), pain: [], weightKg: kg })
    const avg = average7([...list, { date: now.toISOString(), kg }], now) ?? kg
    if (Math.abs(avg - profile.bodyweightKg) >= 0.2) await saveProfile({ ...profile, bodyweightKg: avg })
  }

  return (
    <div className="card">
      <div className="row spread">
        <b>⚖ Poids ce matin</b>
        <button className="btn-ghost small" onClick={() => void saveProfile({ ...profile, weightTracking: false })}>Masquer</button>
      </div>
      <div className="row" style={{ alignItems: 'center', marginTop: 6 }}>
        <button onClick={() => step(-1)}>−1</button>
        <button onClick={() => step(-0.1)}>−</button>
        <div className="val grow" style={{ textAlign: 'center', fontWeight: 700, fontSize: '1.3rem' }}>{fmt(kg)}</div>
        <button onClick={() => step(0.1)}>+</button>
        <button onClick={() => step(1)}>+1</button>
      </div>
      <button className="btn-primary" style={{ width: '100%', marginTop: 8 }} onClick={() => void save()}>Enregistrer</button>
      <p className="muted small" style={{ marginTop: 6 }}>Au réveil, après être passé aux toilettes, avant de manger. Le coach utilise ta moyenne sur 7 jours.</p>
    </div>
  )
}
