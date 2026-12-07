import type { ReactNode } from 'react'
import { STRUCTURES } from '../domain/structures'
import type { PainReport, StructureId } from '../domain/types'

export function ChipPicker<T extends string | number>({
  label,
  options,
  value,
  onChange,
  render,
}: {
  label?: string
  options: readonly T[]
  value: T | undefined
  onChange: (v: T) => void
  render?: (v: T) => ReactNode
}) {
  return (
    <div className="field" style={{ marginTop: 10 }}>
      {label && <div className="muted small" style={{ marginBottom: 4 }}>{label}</div>}
      <div className="chips">
        {options.map((o) => (
          <button type="button" key={String(o)} className={`chip ${value === o ? 'on' : ''}`} onClick={() => onChange(o)}>
            {render ? render(o) : String(o)}
          </button>
        ))}
      </div>
    </div>
  )
}

export const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)

/** Pain zones + level picker. */
export function PainPicker({ value, onChange }: { value: PainReport[]; onChange: (p: PainReport[]) => void }) {
  const zones = value.map((p) => p.structure)
  const level = value[0]?.level ?? 3
  const toggle = (id: StructureId) =>
    onChange(zones.includes(id) ? value.filter((p) => p.structure !== id) : [...value, { structure: id, level }])
  return (
    <div className="field" style={{ marginTop: 10 }}>
      <div className="muted small" style={{ marginBottom: 4 }}>Douleur ? (laisse vide si aucune)</div>
      <div className="chips">
        {STRUCTURES.filter((s) => s.id !== 'systemic').map((s) => (
          <button type="button" key={s.id} className={`chip ${zones.includes(s.id) ? 'on' : ''}`} onClick={() => toggle(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      {value.length > 0 && (
        <>
          <ChipPicker
            label="Intensité (même une douleur faible compte)"
            options={range(1, 10)}
            value={level}
            onChange={(l) => onChange(value.map((p) => ({ ...p, level: l })))}
          />
          <div className="warn" style={{ marginTop: 8 }}>
            La zone ne sera plus chargée tant que la douleur n’est pas levée. Si elle persiste, consulte un professionnel de santé.
          </div>
        </>
      )}
    </div>
  )
}
