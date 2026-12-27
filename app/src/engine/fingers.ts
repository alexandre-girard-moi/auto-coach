import { STATUS_LABEL } from '../domain/structures'
import type { ActivitySession, RecoveryState, StructureId } from '../domain/types'
import { calendarDays, dayKey, hoursBetween, type EngineInput } from './context'
import { computeRecovery } from './recovery'

/**
 * Readiness rules for maximal finger work (max hangs, repeaters, finger test).
 *
 * The generic recovery model asks for residual < 0.2 ("available") before any max work.
 * After a 2 h limit session (finger stress ~1.2, H = 60 h) that takes ~50 h, which with a
 * Tue + Sat climbing schedule leaves no slot at all for finger strength. Max hangs are short
 * and controlled, so they use their own rule: residual <= 0.33, at least 44 h after hard
 * climbing and after the previous max finger session, and at most 4 intense finger exposures
 * (limit climbing, pre-climb block, max hangs, repeaters, test) in 7 rolling days.
 * The test uses the same readiness rule: with a Tue + Sat climbing schedule, asking for fully
 * fresh fingers and 72 h after climbing left no day at all for it (Thursday is ~48 h after
 * Tuesday, Friday is the day before a climb). A test on slightly tired fingers only reads a bit
 * low, which keeps the derived loads on the safe side.
 */

export const FINGER_MAX_IDS = ['max-nohang', 'repeater-nohang', 'finger-test', 'gym-hang']
export const FINGER_MAX_RESIDUAL = 0.33
export const FINGER_MIN_HOURS_BETWEEN_MAX = 44
/** Same delay as max hangs (see above). */
export const FINGER_TEST_MIN_HOURS_AFTER_CLIMB = 44
export const FINGER_MAX_EXPOSURES_PER_WEEK = 4
/** No finger test in the 4 weeks after a finger pain episode (prudent choice). */
export const FINGER_TEST_DAYS_AFTER_PAIN = 28

const realised = (input: EngineInput) => input.sessions.filter((s) => !s.planned && new Date(s.date) <= input.now)

/** A climbing session at the limit (guided 'limit' or 'mixed', or a logged hard session). */
export const isLimitClimb = (s: ActivitySession) =>
  s.type === 'climbing' &&
  (s.climbing?.plan === 'limit' || s.climbing?.plan === 'mixed' || (!s.climbing?.plan && ['force', 'puissance', 'mixte'].includes(s.climbing?.sessionType ?? 'force')))

/** Hours since the last hard climbing session (Infinity if none). */
export function lastHardClimbHours(input: EngineInput): number {
  const hard = realised(input)
    .filter((s) => s.type === 'climbing')
    // Fingers rated 4-5/5 after the session also make it hard, whatever its type.
    .filter((s) => s.rpe >= 7 || ['force', 'puissance', 'mixte'].includes(s.climbing?.sessionType ?? 'force') || (s.climbing?.fingerFeel ?? 0) >= 4)
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  return hard ? hoursBetween(hard.date, input.now) : Infinity
}

function fingerMaxSessionIds(input: EngineInput) {
  const ids = new Set<number>()
  for (const st of input.sets) if (!st.skipped && FINGER_MAX_IDS.includes(st.exerciseId)) ids.add(st.sessionId)
  return ids
}

/** Training sessions with maximal finger work (including pre-climb blocks). */
export function fingerMaxSessions(input: EngineInput): ActivitySession[] {
  const ids = fingerMaxSessionIds(input)
  return realised(input).filter((s) => s.type !== 'climbing' && (s.preClimb || (s.id != null && ids.has(s.id))))
}

/** Sessions of the current calendar week (Monday to now). */
export const inCalendarWeek = (input: EngineInput) => {
  const d = new Date(input.now)
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
  return (s: ActivitySession) => !s.planned && new Date(s.date) >= start && new Date(s.date) <= input.now
}

/**
 * Weekly finger strength target: 2 sessions (Devise 2022, Hermans 2022), 1 in a deload week,
 * none without a Penta or under 18.
 */
export function fingerWeekTarget(input: EngineInput, deload: boolean): number {
  if (input.profile.under18 || !input.profile.equipment.includes('penta')) return 0
  return deload ? 1 : 2
}

/** Max finger sessions done this calendar week (pre-climb blocks included). */
export const fingerWeekDone = (input: EngineInput) => fingerMaxSessions(input).filter(inCalendarWeek(input)).length

export function hoursSinceFingerMax(input: EngineInput): number {
  const last = fingerMaxSessions(input).sort((a, b) => b.date.localeCompare(a.date))[0]
  return last ? hoursBetween(last.date, input.now) : Infinity
}

/** Intense finger exposures in the last 7 calendar days (today included): limit climbs + max finger sessions. */
export function fingerExposures(input: EngineInput): number {
  const recent = (s: ActivitySession) => calendarDays(s.date, input.now) < 7
  // A pre-climb block and the limit session it opens are one exposure (same day, same warm-up).
  const limits = realised(input).filter((s) => recent(s) && isLimitClimb(s))
  const limitDays = new Set(limits.map((s) => dayKey(s.date)))
  return limits.length + fingerMaxSessions(input).filter((s) => recent(s) && !(s.preClimb && limitDays.has(dayKey(s.date)))).length
}

/** Why maximal finger work is not possible now (null if it is). */
export function fingerMaxBlocker(input: EngineInput, rec: Record<StructureId, RecoveryState>, exerciseId = 'max-nohang'): string | null {
  const f = rec.fingers
  if (f.status === 'pain') return f.pain?.redFlag ? 'drapeau rouge (doigts) : avis médical d’abord' : 'douleur signalée (doigts)'
  // Graded return after finger pain: light work first, then max hangs only (no repeaters, no test).
  if (f.reprise && (f.reprise.stage === 1 || exerciseId !== 'max-nohang')) {
    return `reprise doigts (jour ${f.reprise.day}/${f.reprise.totalDays}) : ${f.reprise.stage === 1 ? 'travail léger seulement' : 'pas de répétitions ni de test'}`
  }
  if (exerciseId === 'finger-test' && f.resolvedAt && hoursBetween(f.resolvedAt, input.now) < FINGER_TEST_DAYS_AFTER_PAIN * 24) {
    return `pas de test dans les ${FINGER_TEST_DAYS_AFTER_PAIN} jours qui suivent une douleur aux doigts`
  }
  if (fingerExposures(input) >= FINGER_MAX_EXPOSURES_PER_WEEK) {
    return `déjà ${FINGER_MAX_EXPOSURES_PER_WEEK} séances doigts intenses en 7 jours`
  }
  const hardClimb = lastHardClimbHours(input)
  {
    // A pre-climb block and its climbing session count as one exposure: its own load is
    // already covered by the delay between max finger sessions below.
    const residual = realised(input).some((s) => s.preClimb && hoursBetween(s.date, input.now) < 72)
      ? computeRecovery({ ...input, sessions: input.sessions.filter((s) => !s.preClimb) }).find((x) => x.structure === 'fingers')!.residual
      : f.residual
    if (residual > FINGER_MAX_RESIDUAL) return `doigts : ${STATUS_LABEL[f.status].toLowerCase()}`
    if (hardClimb < input.rules.minHoursFingersAfterHardClimb) {
      return `séance de bloc intense il y a moins de ${input.rules.minHoursFingersAfterHardClimb} h`
    }
  }
  if (hoursSinceFingerMax(input) < FINGER_MIN_HOURS_BETWEEN_MAX) return `séance doigts intense il y a moins de ${FINGER_MIN_HOURS_BETWEEN_MAX} h`
  return null
}
