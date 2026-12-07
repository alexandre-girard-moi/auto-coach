import type {
  ActivitySession,
  Exercise,
  ExerciseSet,
  IntensityTier,
  StructureId,
} from '../domain/types'
import { clamp } from './context'

/** A stress applied to structures at a point in time. */
export interface Stimulus {
  date: string
  label: string
  tier: IntensityTier
  stress: Partial<Record<StructureId, number>>
  sessionId?: number
  hard: boolean // counts as hard for finger rules
}

const CLIMB_WEIGHTS: Record<StructureId, number> = {
  fingers: 1,
  forearms: 1,
  pulling: 0.6,
  elbowFlexors: 0.5,
  shoulders: 0.6,
  core: 0.4,
  push: 0.1,
  systemic: 0.7,
}

export const CLIMB_TYPE_LABEL = {
  technique: 'Technique',
  volume: 'Volume',
  force: 'Force',
  puissance: 'Puissance',
  mixte: 'Mixte',
} as const

/** Session-RPE load (Foster): RPE x minutes. */
export const sessionLoad = (s: ActivitySession) => s.rpe * s.durationMin

/** Convert one realised session into stimuli per structure. */
export function stimuliFromSession(
  session: ActivitySession,
  sets: ExerciseSet[],
  exercises: Record<string, Exercise>,
): Stimulus[] {
  if (session.planned || session.type === 'rest') return []
  const rpeF = clamp(session.rpe / 8, 0.3, 1.25)

  if (session.type === 'climbing') {
    const c = session.climbing
    const type = c?.sessionType ?? 'force'
    const tier: IntensityTier =
      type === 'technique' ? 'light' : type === 'volume' ? 'moderate' : type === 'puissance' ? 'power' : 'max'
    // The warm-up on easy boulders does not make the session light: we rely on type + RPE, not on average grade.
    const volF = clamp(0.6 + session.durationMin / 150, 0.7, 1.2)
    const stress: Partial<Record<StructureId, number>> = {}
    for (const [k, w] of Object.entries(CLIMB_WEIGHTS) as [StructureId, number][]) {
      stress[k] = w * rpeF * volF
    }
    if (c && c.fingerFeel >= 4) stress.fingers = (stress.fingers ?? 0) + 0.2
    if (c && c.forearmFatigue >= 4) stress.forearms = (stress.forearms ?? 0) + 0.2
    return [
      {
        date: session.date,
        label: `Bloc ${CLIMB_TYPE_LABEL[type].toLowerCase()}`,
        tier,
        stress,
        sessionId: session.id,
        hard: tier === 'max' || tier === 'power' || session.rpe >= 7,
      },
    ]
  }

  if (session.type === 'free') {
    const tier = session.freeIntensity ?? 'moderate'
    const stress: Partial<Record<StructureId, number>> = {}
    for (const [k, w] of Object.entries(session.freeStructures ?? {}) as [StructureId, number][]) {
      stress[k] = w * rpeF
    }
    stress.systemic = Math.max(stress.systemic ?? 0, clamp((session.rpe / 10) * (session.durationMin / 60), 0, 1))
    return [{ date: session.date, label: session.title || 'Activité libre', tier, stress, sessionId: session.id, hard: tier === 'max' }]
  }

  // training / fingersLight: one stimulus per intensity tier, built from the exercise sets
  const byTier = new Map<IntensityTier, Partial<Record<StructureId, number>>>()
  const byExercise = new Map<string, number>()
  for (const st of sets) {
    if (st.skipped) continue
    byExercise.set(st.exerciseId, (byExercise.get(st.exerciseId) ?? 0) + 1)
  }
  let maxFingers = false
  for (const [exId, n] of byExercise) {
    const ex = exercises[exId]
    if (!ex) continue
    const volF = clamp(n / ex.defaultSets, 0.4, 1.3)
    const tierStress = byTier.get(ex.intensity) ?? {}
    for (const [k, w] of Object.entries(ex.structures) as [StructureId, number][]) {
      const s = w * volF * (ex.intensity === 'light' ? 0.4 : rpeF)
      const prev = tierStress[k] ?? 0
      // Combine exercises on same structure: biggest + 30% of the others.
      tierStress[k] = prev === 0 ? s : Math.max(prev, s) + 0.3 * Math.min(prev, s)
    }
    byTier.set(ex.intensity, tierStress)
    if (ex.intensity === 'max' && (ex.structures.fingers ?? 0) >= 0.5) maxFingers = true
  }
  const label = session.title || (session.type === 'fingersLight' ? 'No-hang léger' : 'Préparation physique')
  const out: Stimulus[] = []
  for (const [tier, stress] of byTier) {
    out.push({ date: session.date, label, tier, stress, sessionId: session.id, hard: tier === 'max' && maxFingers })
  }
  // Global fatigue from the whole session.
  out.push({
    date: session.date,
    label,
    tier: 'moderate',
    stress: { systemic: clamp((session.rpe / 10) * (session.durationMin / 45), 0, 0.8) },
    sessionId: session.id,
    hard: false,
  })
  return out
}
