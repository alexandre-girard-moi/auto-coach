import { fmtPlates, plateCombo, dumbbellSide } from '../engine/plates'
import type { ActivitySession, Focus, WorkoutStep } from '../domain/types'
import { EXERCISE_BY_ID } from '../data/exercises'

export const fmtClock = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec))
  const m = Math.floor(s / 60)
  return `${m}:${`${s % 60}`.padStart(2, '0')}`
}

export const fmtDate = (d: string | Date, opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) =>
  new Date(d).toLocaleDateString('fr-FR', opts)

export const fmtTime = (d: string | Date) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

/** Plain weight (bodyweight, scale reading). */
export const fmtWeight = (kg: number) => `${String(Math.round(kg * 10) / 10).replace('.', ',')} kg`

export const fmtKg = (kg?: number) => (kg == null ? '' : `${kg > 0 ? '+' : ''}${String(kg).replace('.', ',')} kg`)

/** Local ISO string for <input type="datetime-local">. */
export const toLocalInput = (d: Date | string) => {
  const x = new Date(d)
  const off = x.getTimezoneOffset()
  return new Date(x.getTime() - off * 60000).toISOString().slice(0, 16)
}

export type Kind = Focus | 'free'
export const KIND_COLOR: Record<Kind, string> = {
  climbing: 'var(--c-climb)',
  maxStrength: 'var(--c-max)',
  power: 'var(--c-power)',
  complementary: 'var(--c-comp)',
  lightFingers: 'var(--c-light)',
  activeRecovery: 'var(--c-recov)',
  rest: 'var(--c-free)',
  free: 'var(--c-free)',
}
export const KIND_LABEL: Record<Kind, string> = {
  climbing: 'Escalade',
  maxStrength: 'Force max',
  power: 'Puissance',
  complementary: 'Renforcement',
  lightFingers: 'Doigts léger',
  activeRecovery: 'Récup. active',
  rest: 'Repos',
  free: 'Activité libre',
}

export function sessionKind(s: ActivitySession): Kind {
  if (s.type === 'climbing') return 'climbing'
  if (s.type === 'free') return 'free'
  if (s.type === 'fingersLight') return 'lightFingers'
  if (s.type === 'rest') return 'rest'
  return s.focus ?? 'complementary'
}

export function sessionTitle(s: ActivitySession) {
  return s.title || KIND_LABEL[sessionKind(s)]
}

/** Dumbbell load with what goes on the bar, e.g. "6 kg (barre + 2 kg de chaque côté)". */
export function fmtDumbbell(load: number, bar: number | undefined, plates: number[] | undefined): string {
  const kg = (x: number) => String(x).replace('.', ',')
  if (bar == null) return `${kg(load)} kg`
  const side = dumbbellSide(load, bar, plates)
  if (!side) return `${kg(load)} kg`
  return side.length ? `${kg(load)} kg (barre + ${side.map(kg).join(' + ')} kg de chaque côté)` : `${kg(load)} kg (barre seule)`
}

/** Spoken / displayed description of a work step. */
export function describeStep(step: WorkoutStep, bodyweight: number, plates?: number[], dumbbellBar?: number): { title: string; target: string; speech: string } {
  if (step.kind === 'rest') return { title: 'Repos', target: fmtClock(step.sec), speech: `Repos. Ensuite : ${step.nextLabel}` }
  const ex = EXERCISE_BY_ID[step.exerciseId]
  const name = ex?.name ?? step.exerciseId
  const side = ex?.perSide ? ' par côté' : ''
  let target =
    step.mode === 'time'
      ? step.repeats && step.repeats > 1
        ? `${step.repeats} × ${step.target} s (repos ${step.repeatRest ?? 10} s)`
        : `${step.target} s${side}`
      : `${step.target} reps${side}`
  let speech = `${name}. ${step.mode === 'time' ? (step.repeats && step.repeats > 1 ? `${step.repeats} fois ${step.target} secondes` : `${step.target} secondes`) : `${step.target} répétitions`}`
  if (step.loadKg != null && step.exerciseId === 'weighted-pullup') {
    target += ` · ${fmtKg(step.loadKg)}`
    speech += `, plus ${String(step.loadKg).replace('.', ',')} kilos`
    const combo = plateCombo(step.loadKg, plates)
    if (combo && combo.length) {
      target += ` (${fmtPlates(combo)})`
      speech += combo.length > 1 ? ` : ${combo.map((p) => String(p).replace('.', ',')).join(' plus ')}` : ''
    }
  } else if (step.loadKg != null && ex?.dumbbell) {
    const d = fmtDumbbell(step.loadKg, dumbbellBar, plates)
    target += ` · ${d}`
    speech += `, haltère ${d.replace(/[()]/g, '').replace(/\./g, ',')}`
  } else if (step.loadKg != null) {
    const scale = Math.round((bodyweight - step.loadKg) * 10) / 10
    if (scale < 2) {
      // More than the bodyweight: the scale cannot show it without a weighted backpack.
      target += ` · charge ${step.loadKg} kg (plus que ton poids : lest à la ceinture)`
      speech += ', plus que ton poids : lest à la ceinture'
    } else {
      target += ` · charge ${step.loadKg} kg (balance ≈ ${scale} kg)`
      speech += `, balance à ${String(scale).replace('.', ',')} kilos`
    }
  }
  if (step.levelLabel) speech += `. Version : ${step.levelLabel}`
  if (step.variant) {
    target = `${step.variant} · ${target}`
    speech = `${name}, ${step.variant}. ${speech.slice(name.length + 2)}`
  }
  return { title: name, target, speech }
}
