import type { ActivitySession } from '../domain/types'
import { hoursBetween, type EngineInput } from './context'
import { DELOAD_FINGER_FACTOR, estimateAdded1RM, exerciseHistory, sessionFeel } from './progression'

export { DELOAD_FINGER_FACTOR }

/**
 * Deload logic (docs/research.md): every 4-6 weeks, or after a performance drop or signs of
 * finger overload, cut volume by about 40% and keep intensity for one week.
 *
 * - The cycle counts active weeks: 10 days or more without a strength session reset it
 *   (the break was the deload).
 * - Planned deload in the 5th week, postponed by one week (6 weeks at most) when pull-up and
 *   finger loads are still going up and nothing was declared too hard in the last 14 days.
 * - At least 21 days between two deloads, so a slow week after a deload never starts another.
 * - Performance drop: the best estimated 1RM is taken over the last 8 weeks only, with the
 *   bodyweight of each session when it was weighed.
 * - Finger triggers: "too hard" on the last 2 max finger sessions, or fingers rated 4/5 or more
 *   after 2 climbing sessions in 14 days.
 *
 * Sessions done during a deload are flagged (ActivitySession.deload): that is how the app knows
 * when the last deload started. Planned deloads are also recomputed from the calendar, so they
 * stay consistent without flags.
 */
export interface Deload {
  active: boolean
  volumeFactor: number
  reason?: string
}

export const CYCLE_WEEKS = 5
export const MAX_CYCLE_WEEKS = 6
export const DELOAD_MIN_GAP_DAYS = 21
export const BREAK_RESET_DAYS = 10
export const DELOAD_FINGER_SETS = 3

const WEEK = 7 * 24
const INACTIVE: Deload = { active: false, volumeFactor: 1 }
const ACTIVE = (reason: string): Deload => ({ active: true, volumeFactor: 0.6, reason })

const isStrength = (s: ActivitySession) => s.type === 'training' && !s.preClimb && (s.focus === 'maxStrength' || s.focus === 'power')
const addHours = (iso: string, h: number) => new Date(new Date(iso).getTime() + h * 3600_000).toISOString()

/**
 * Sessions were not flagged before this version. The old rule put a deload in every 5th week
 * counted from the first strength session: those weeks are rebuilt so that the minimum gap and
 * the cycle anchor also apply to deloads done with the old version.
 */
export const DELOAD_FLAGS_SINCE = '2026-12-10T12:44:00.000Z'

function legacyDeloadStarts(training: ActivitySession[], nowIso: string): string[] {
  // Only an app running this version (now after the change) has unflagged legacy history.
  if (nowIso < DELOAD_FLAGS_SINCE) return []
  const old = training.filter((s) => s.date < DELOAD_FLAGS_SINCE)
  if (!old.length) return []
  const first = old[0].date
  const out: string[] = []
  for (let k = 0; k < 200; k++) {
    const start = addHours(first, (CYCLE_WEEKS * k + CYCLE_WEEKS - 1) * WEEK)
    if (start >= DELOAD_FLAGS_SINCE || start > nowIso) break
    const end = addHours(start, WEEK)
    // Only weeks with strength sessions really were deload weeks.
    if (training.some((s) => s.date >= start && s.date < end)) out.push(start)
  }
  return out
}

/** Start dates of flagged deloads (a flagged session more than 10 days after the previous one). */
function flaggedDeloadStarts(realised: ActivitySession[], training: ActivitySession[], nowIso: string): string[] {
  const dates = [...realised.filter((s) => s.deload).map((s) => s.date), ...legacyDeloadStarts(training, nowIso)].sort()
  return dates.filter((d, i) => i === 0 || hoursBetween(dates[i - 1], d) > BREAK_RESET_DAYS * 24)
}

/** Best estimated total 1RM (bodyweight + added) of a weighted pull-up session. */
function pullScore(input: EngineInput, h: ReturnType<typeof exerciseHistory>[number]) {
  const s = input.sessions.find((x) => x.id === h.sessionId)
  const bw = s?.bodyweightKg ?? input.profile.bodyweightKg
  return Math.max(...h.sets.map((x) => bw + estimateAdded1RM(bw, x.loadKg ?? 0, x.reps ?? 0, x.rir ?? 1)))
}

/** Loads still going up and nothing declared too hard: the planned deload can wait one week. */
function stillProgressing(input: EngineInput): boolean {
  const recent = (h: { date: string }, days: number) => hoursBetween(h.date, input.now) <= days * 24
  const ids = ['weighted-pullup', 'max-nohang', 'repeater-nohang']
  const hists = ids.map((id) => exerciseHistory(input, id).filter((h) => recent(h, 42)))
  if (hists.some((h) => h.some((x) => recent(x, 14) && sessionFeel(x) === 'hard'))) return false
  const pull = hists[0]
  const pullUp = pull.length >= 2 && pullScore(input, pull[0]) > Math.max(...pull.slice(1).map((h) => pullScore(input, h)))
  const fingers = hists[1]
  const maxLoad = (h: (typeof fingers)[number]) => Math.max(0, ...h.sets.map((s) => s.loadKg ?? 0))
  const fingersUp = fingers.length >= 2 && maxLoad(fingers[0]) > maxLoad(fingers[fingers.length - 1])
  return pullUp && fingersUp
}

/**
 * Whether the planned deload week of the current cycle is running (and the cycle week).
 * Walks the calendar from the first strength session: breaks reset the cycle, deloads end it.
 */
function plannedDeload(input: EngineInput, training: ActivitySession[], flagged: string[]): { active: boolean; week: number; postponed: boolean } {
  const nowIso = input.now.toISOString()
  // Cycle anchors: first session, sessions after a break, end of flagged deloads.
  const breaks = training.filter((s, i) => i === 0 || hoursBetween(training[i - 1].date, s.date) >= BREAK_RESET_DAYS * 24).map((s) => s.date)
  const anchors = [...breaks, ...flagged.map((d) => addHours(d, WEEK))].filter((d) => d <= nowIso).sort()
  let anchor = anchors[anchors.length - 1]
  if (!anchor) return { active: false, week: 0, postponed: false }
  // Planned deloads without flags (calendar only).
  for (let guard = 0; guard < 52; guard++) {
    let start = addHours(anchor, (CYCLE_WEEKS - 1) * WEEK)
    if (start > nowIso) break
    let postponed = false
    const at = new Date(start)
    if (stillProgressing({ ...input, now: at, sessions: input.sessions.filter((s) => new Date(s.date) <= at) })) {
      start = addHours(anchor, (MAX_CYCLE_WEEKS - 1) * WEEK)
      postponed = true
      if (start > nowIso) return { active: false, week: CYCLE_WEEKS - 1, postponed }
    }
    const end = addHours(start, WEEK)
    if (end > nowIso) return { active: true, week: Math.floor(hoursBetween(anchor, input.now) / WEEK), postponed }
    anchor = end
  }
  return { active: false, week: Math.floor(hoursBetween(anchor, input.now) / WEEK), postponed: false }
}

export function deloadStatus(input: EngineInput): Deload {
  const realised = input.sessions.filter((s) => !s.planned && new Date(s.date) <= input.now)
  const training = realised.filter(isStrength).sort((a, b) => a.date.localeCompare(b.date))
  if (training.length < 3) return INACTIVE
  // Long break: the cycle starts again, no deload on the way back.
  if (hoursBetween(training[training.length - 1].date, input.now) >= BREAK_RESET_DAYS * 24) return INACTIVE

  // 1. A deload already in progress lasts one week.
  const flagged = flaggedDeloadStarts(realised, training, input.now.toISOString())
  const lastStart = flagged[flagged.length - 1]
  if (lastStart && hoursBetween(lastStart, input.now) < WEEK) {
    const day = Math.floor(hoursBetween(lastStart, input.now) / 24) + 1
    return ACTIVE(`Semaine de décharge en cours (jour ${day}/7) : volume réduit de 40 %, intensité conservée.`)
  }
  const recentDeload = !!lastStart && hoursBetween(lastStart, input.now) < DELOAD_MIN_GAP_DAYS * 24

  // 2. Planned deload (calendar).
  const planned = plannedDeload(input, training, flagged)
  if (planned.active && !recentDeload) {
    return ACTIVE(
      `Semaine ${planned.week + 1} : semaine de décharge prévue${planned.postponed ? ' (repoussée d’une semaine, tu progressais encore)' : ''}. Volume réduit de 40 %, intensité conservée : c’est là que la force s’installe.`,
    )
  }
  if (recentDeload) return INACTIVE

  // 3. Performance drop on weighted pull-ups: last 2 sessions both >5 % below the best of the 8 weeks before.
  const hist = exerciseHistory(input, 'weighted-pullup').filter((h) => hoursBetween(h.date, input.now) <= 56 * 24) // most recent first
  if (hist.length >= 4) {
    const best = Math.max(...hist.slice(2).map((h) => pullScore(input, h)))
    if (pullScore(input, hist[0]) < best * 0.95 && pullScore(input, hist[1]) < best * 0.95 && hoursBetween(hist[1].date, input.now) < 21 * 24) {
      return ACTIVE('Tes deux dernières séances de tractions sont en baisse : signe de fatigue accumulée. Semaine allégée (−40 % de volume, même intensité).')
    }
  }

  // 4. Finger overload signs.
  const fingerHist = [...exerciseHistory(input, 'max-nohang'), ...exerciseHistory(input, 'repeater-nohang')]
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((h, i, arr) => i === 0 || h.sessionId !== arr[i - 1].sessionId)
  if (fingerHist.length >= 2 && hoursBetween(fingerHist[0].date, input.now) < WEEK && fingerHist.slice(0, 2).every((h) => sessionFeel(h) === 'hard')) {
    return ACTIVE('Tes deux dernières séances doigts étaient trop dures : semaine allégée pour laisser les tendons récupérer.')
  }
  const sore = realised.filter((s) => s.type === 'climbing' && hoursBetween(s.date, input.now) <= 14 * 24 && (s.climbing?.fingerFeel ?? 0) >= 4)
  if (sore.length >= 2) {
    return ACTIVE('Doigts notés 4/5 ou plus après deux séances de grimpe en 2 semaines : semaine allégée pour les tendons.')
  }
  return INACTIVE
}
