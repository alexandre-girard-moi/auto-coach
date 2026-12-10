import type { Rules } from '../data/rules'
import type {
  ActivitySession,
  Exercise,
  ExerciseSet,
  PlannedClimb,
  UserProfile,
  WellnessEntry,
} from '../domain/types'

/** Everything the engine needs. The engine never touches storage or UI. */
export interface EngineInput {
  now: Date
  sessions: ActivitySession[] // realised sessions (planned ones are ignored)
  sets: ExerciseSet[]
  wellness: WellnessEntry[]
  planned: PlannedClimb[]
  profile: UserProfile
  rules: Rules
  exercises: Exercise[]
}

export const HOUR = 3600_000
export const DAY = 24 * HOUR

export const hoursBetween = (a: Date | string, b: Date | string) =>
  (new Date(b).getTime() - new Date(a).getTime()) / HOUR

export const dayKey = (d: Date | string) => {
  const x = new Date(d)
  const m = `${x.getMonth() + 1}`.padStart(2, '0')
  const day = `${x.getDate()}`.padStart(2, '0')
  return `${x.getFullYear()}-${m}-${day}`
}

/** Calendar days between a date and now (0 = same day), whatever the time of day. */
export const calendarDays = (date: Date | string, now: Date | string) => {
  const a = new Date(dayKey(date) + 'T12:00:00').getTime()
  const b = new Date(dayKey(now) + 'T12:00:00').getTime()
  return Math.round((b - a) / DAY)
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export const roundTo = (v: number, step: number) => Math.round(v / step) * step
