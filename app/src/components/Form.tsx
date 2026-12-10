import { SCALES, scaleById } from '../data/grades'
import type { UserProfile } from '../domain/types'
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

/** Red-flag symptoms: any of them, or a level >= 6, means a medical opinion before loading the zone. */
export const RED_FLAGS: { id: string; label: string; fingersOnly?: boolean }[] = [
  { id: 'claquement', label: 'Claquement entendu ou senti' },
  { id: 'gonflement', label: 'Gonflement ou bleu' },
  { id: 'corde', label: 'Effet « corde d’arc » / doigt qui ne se ferme pas', fingersOnly: true },
  { id: 'fourmillements', label: 'Fourmillements, engourdissement' },
  { id: 'nuit', label: 'Douleur la nuit ou au repos' },
]

export const needsMedical = (p: PainReport) => (p.redFlags?.length ?? 0) > 0 || p.level >= 6

/**
 * Pain zones, one level per zone (taps only) and red flags.
 */
export function PainPicker({ value, onChange, title = 'Douleur ? (laisse vide si aucune)' }: { value: PainReport[]; onChange: (p: PainReport[]) => void; title?: string }) {
  const zones = value.map((p) => p.structure)
  const toggle = (id: StructureId) =>
    onChange(zones.includes(id) ? value.filter((p) => p.structure !== id) : [...value, { structure: id, level: 3 }])
  const patch = (id: StructureId, pt: Partial<PainReport>) => onChange(value.map((p) => (p.structure === id ? { ...p, ...pt } : p)))
  const label = (id: StructureId) => STRUCTURES.find((s) => s.id === id)?.label ?? id
  return (
    <div className="field" style={{ marginTop: 10 }}>
      <div className="muted small" style={{ marginBottom: 4 }}>{title}</div>
      <div className="chips">
        {STRUCTURES.filter((s) => s.id !== 'systemic').map((s) => (
          <button type="button" key={s.id} className={`chip ${zones.includes(s.id) ? 'on' : ''}`} onClick={() => toggle(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      {value.map((p) => (
        <div key={p.structure} style={{ marginTop: 6 }}>
          <ChipPicker label={`${label(p.structure)} : intensité /10 (même faible, ça compte)`} options={range(1, 10)} value={p.level} onChange={(level) => patch(p.structure, { level })} />
          <div className="muted small" style={{ margin: '6px 0 4px' }}>Un de ces signes ? (touche si oui)</div>
          <div className="chips">
            {RED_FLAGS.filter((f) => !f.fingersOnly || p.structure === 'fingers').map((f) => {
              const on = p.redFlags?.includes(f.id) ?? false
              return (
                <button
                  type="button"
                  key={f.id}
                  className={`chip ${on ? 'on' : ''}`}
                  onClick={() => patch(p.structure, { redFlags: on ? p.redFlags!.filter((x) => x !== f.id) : [...(p.redFlags ?? []), f.id] })}
                >
                  {f.label}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      {value.some(needsMedical) ? (
        <MedicalAlert zones={value.filter(needsMedical).map((p) => label(p.structure).toLowerCase())} />
      ) : (
        value.length > 0 && (
          <div className="warn" style={{ marginTop: 8 }}>
            Jusqu’à 2/10 : travail léger possible sur la zone (reste sous 3/10, pas pire le lendemain matin). À partir de 3/10, la zone n’est plus chargée jusqu’à ce que tu dises que c’est passé.
          </div>
        )
      )}
    </div>
  )
}

/** Blocking message for red flags or strong pain. */
export function MedicalAlert({ zones, children }: { zones: string[]; children?: ReactNode }) {
  return (
    <div className="warn" role="alert" style={{ marginTop: 8, borderWidth: 2 }}>
      <b>Arrête de charger : {zones.join(', ')}.</b>
      <div style={{ marginTop: 4 }}>
        Ces signes peuvent indiquer une blessure (poulie, tendon). Consulte un médecin du sport ou un kiné spécialisé sous 48–72 h. Pour une poulie, une échographie confirme le diagnostic.
      </div>
      <div style={{ marginTop: 4 }}>La zone reste bloquée dans le coach jusqu’à ce que tu indiques « Avis médical obtenu ».</div>
      {children}
    </div>
  )
}

/** Gym grade scale + current level. Keeps the free-text Font level in sync. */
export function LevelPicker({ profile, onChange }: { profile: UserProfile; onChange: (patch: Partial<UserProfile>) => void }) {
  const scale = scaleById(profile.gradeScale)
  const light = (c: string) => ['#f4f4f4', '#f2d200'].includes(c)
  return (
    <div className="field">
      <span>Ta salle (cotation)</span>
      <div className="chips">
        {SCALES.map((s) => (
          <button key={s.id} className={`chip ${s.id === scale.id ? 'on' : ''}`} onClick={() => onChange({ gradeScale: s.id, currentLevel: s.levels[Math.floor(s.levels.length / 2)].id, levelSetAt: new Date().toISOString() })}>
            {s.name}
          </button>
        ))}
      </div>
      <span style={{ marginTop: 8 }}>Ton niveau actuel (ce que tu réussis en quelques essais)</span>
      <div className="chips">
        {scale.levels.map((l) => (
          <button
            key={l.id}
            className="chip"
            onClick={() => onChange({ currentLevel: l.id, climbingLevel: l.font, levelSetAt: new Date().toISOString() })}
            style={{ background: l.color, color: light(l.color) ? '#222' : '#fff', border: profile.currentLevel === l.id ? '3px solid var(--accent, #e07a3f)' : '1px solid #ccc', fontWeight: 700 }}
          >
            {l.label}
          </button>
        ))}
      </div>
      {scale.id !== 'font' && <span className="muted small">≈ {scale.levels.find((l) => l.id === profile.currentLevel)?.font} en cotation Fontainebleau.</span>}
      <span className="muted small">Le coach te propose de monter d’un niveau quand tu réussis 5 blocs au-dessus sur 3 séances, ou de baisser les cibles après 3 séances dures sans réussite. Tu valides d’un geste.</span>
    </div>
  )
}
