import { hoursBetween, type EngineInput } from './context'
import { estimateAdded1RM, exerciseHistory } from './progression'

/**
 * Deload logic (docs/research.md): every 5th week, or after a performance drop,
 * cut volume by about 40% and keep intensity. Expressed as a volume factor for the generator.
 */
export interface Deload {
  active: boolean
  volumeFactor: number
  reason?: string
}

const CYCLE_WEEKS = 5

export function deloadStatus(input: EngineInput): Deload {
  const realised = input.sessions.filter((s) => !s.planned && new Date(s.date) <= input.now)
  const training = realised.filter((s) => s.type === 'training' && !s.preClimb && (s.focus === 'maxStrength' || s.focus === 'power'))
  if (training.length < 3) return { active: false, volumeFactor: 1 }

  // 1. Performance drop on weighted pull-ups: last 2 sessions both >5% below best of the previous ones.
  const bw = input.profile.bodyweightKg
  const hist = exerciseHistory(input, 'weighted-pullup') // most recent first
  if (hist.length >= 4) {
    const score = (h: (typeof hist)[number]) =>
      Math.max(...h.sets.map((s) => bw + estimateAdded1RM(bw, s.loadKg ?? 0, s.reps ?? 0, s.rir ?? 1)))
    const best = Math.max(...hist.slice(2).map(score))
    if (score(hist[0]) < best * 0.95 && score(hist[1]) < best * 0.95 && hoursBetween(hist[1].date, input.now) < 21 * 24) {
      return {
        active: true,
        volumeFactor: 0.6,
        reason: 'Tes deux dernières séances de tractions sont en baisse : signe de fatigue accumulée. Semaine allégée (−40 % de volume, même intensité).',
      }
    }
  }

  // 2. Planned deload: every 5th week since the first strength session.
  const first = training.map((s) => s.date).sort()[0]
  const week = Math.floor(hoursBetween(first, input.now) / (24 * 7))
  if (week > 0 && week % CYCLE_WEEKS === CYCLE_WEEKS - 1) {
    return {
      active: true,
      volumeFactor: 0.6,
      reason: `Semaine ${week + 1} : semaine de décharge prévue (1 sur ${CYCLE_WEEKS}). Volume réduit de 40 %, intensité conservée : c’est là que la force s’installe.`,
    }
  }
  return { active: false, volumeFactor: 1 }
}
