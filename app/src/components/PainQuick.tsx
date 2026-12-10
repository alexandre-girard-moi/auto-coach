import { useState } from 'react'
import { db } from '../db/db'
import type { PainReport } from '../domain/types'
import { PainPicker } from './Form'

/**
 * "J'ai mal" during a session: zone, level and red flags in a few taps. Records a wellness entry
 * (the engine then blocks the zone), then hands the report back to the player.
 */
export function PainQuick({ onDone, onCancel, initial = [] }: { onDone: (pain: PainReport[]) => void; onCancel: () => void; initial?: PainReport[] }) {
  const [pain, setPain] = useState<PainReport[]>(initial)
  const save = async () => {
    await db.wellness.add({ date: new Date().toISOString(), pain })
    onDone(pain)
  }
  return (
    <div className="card" role="dialog" aria-label="Douleur">
      <b>Où as-tu mal ?</b>
      <PainPicker value={pain} onChange={setPain} title="Touche la zone, puis l’intensité." />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="grow" onClick={onCancel}>Annuler</button>
        <button className="grow btn-primary" disabled={!pain.length} onClick={save}>Enregistrer</button>
      </div>
    </div>
  )
}
