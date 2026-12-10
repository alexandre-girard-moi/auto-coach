import type { ActivePain, PainCheckAnswer, Reprise, StructureId } from '../domain/types'
import { hoursBetween, type EngineInput } from './context'

/**
 * Pain episodes and the graded return to training that follows them.
 *
 * An episode starts with the first pain report after the last resolution and ends when the user
 * marks it resolved (or reports level 0). "Still there" re-reports never move the onset, so the
 * real duration is kept. A red flag (snap, swelling, bowstringing, tingling, night pain, or a
 * level >= 6) keeps the zone blocked until the user confirms a medical opinion: the episode cannot
 * be resolved before that. After the opinion, repeating the same (or a lower) level does not
 * raise the flag again; an explicit sign or a higher level does.
 *
 * After resolution, a return period of 14 days (21 if the peak was >= 5/10 or the episode lasted
 * more than 7 days, 42 after an explicit red flag such as a snap) applies: first half light work
 * only, second half progressive loading.
 * A "slight discomfort" next-morning check restarts the return; pain reported while the return is
 * still running reopens the same episode (same onset and peak), it does not start a milder one.
 * These rules are prudent coaching choices (graded loading after pulley strain, Schöffl et al.),
 * not values from a trial.
 */

export interface PainEpisode {
  structure: StructureId
  onset: string
  last: string
  level: number
  peak: number
  note?: string
  redFlag: boolean
  /** An explicit red flag (snap, swelling...) was reported at some point; never cleared. */
  hadRedFlag: boolean
  /** Level at the time of the medical clearance: the same level does not re-flag. */
  clearedLevel?: number
  resolvedAt?: string
}

export const RETURN_DAYS = 14
export const RETURN_DAYS_LONG = 21
/** Return after an explicit red flag (suspected pulley rupture...), once medically cleared. */
export const RETURN_DAYS_RED_FLAG = 42
export const ONGOING_PAIN_DAYS = 14

type Ev =
  | { kind: 'report'; date: string; structure: StructureId; level: number; note?: string; flags: number }
  | { kind: 'resolve'; date: string; structure: StructureId }
  | { kind: 'clear'; date: string; structure: StructureId }

function events(input: EngineInput): Ev[] {
  const out: Ev[] = []
  const inPast = (d: string) => new Date(d) <= input.now
  for (const s of input.sessions) {
    if (s.planned || !inPast(s.date)) continue
    for (const p of s.pain) out.push({ kind: 'report', date: s.date, structure: p.structure, level: p.level, note: p.note, flags: p.redFlags?.length ?? 0 })
  }
  for (const w of input.wellness) {
    if (!inPast(w.date)) continue
    for (const p of w.pain) out.push({ kind: 'report', date: w.date, structure: p.structure, level: p.level, note: p.note, flags: p.redFlags?.length ?? 0 })
    for (const st of w.painResolved ?? []) out.push({ kind: 'resolve', date: w.date, structure: st })
    for (const st of w.medicalClearance ?? []) out.push({ kind: 'clear', date: w.date, structure: st })
  }
  // Same timestamp: reports before resolutions (a resolution written with a report wins).
  const order = { report: 0, clear: 1, resolve: 2 }
  return out.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind])
}

/** All pain episodes per structure, oldest first. */
export function painEpisodes(input: EngineInput): Map<StructureId, PainEpisode[]> {
  const map = new Map<StructureId, PainEpisode[]>()
  const open = (s: StructureId) => {
    const list = map.get(s)
    const e = list?.[list.length - 1]
    return e && !e.resolvedAt ? e : undefined
  }
  for (const ev of events(input)) {
    let cur = open(ev.structure)
    if (ev.kind === 'clear') {
      if (cur) {
        cur.redFlag = false
        cur.clearedLevel = cur.level
      }
      continue
    }
    if (ev.kind === 'resolve' || ev.level <= 0) {
      // A red flag needs a medical opinion first: "no more pain" does not close it.
      if (cur && !cur.redFlag) cur.resolvedAt = ev.date
      continue
    }
    if (!cur) {
      // Pain again while the return of the last episode is still running: same episode.
      const list = map.get(ev.structure)
      const prev = list?.[list.length - 1]
      if (prev?.resolvedAt && hoursBetween(prev.resolvedAt, ev.date) < returnDays(prev) * 24) {
        prev.resolvedAt = undefined
        cur = prev
      }
    }
    const flag = ev.flags > 0 || (ev.level >= 6 && (cur?.clearedLevel === undefined || ev.level > cur.clearedLevel))
    if (cur) {
      cur.last = ev.date
      cur.level = ev.level
      cur.peak = Math.max(cur.peak, ev.level)
      cur.note = ev.note ?? cur.note
      cur.redFlag = cur.redFlag || flag
      cur.hadRedFlag = cur.hadRedFlag || ev.flags > 0
    } else {
      const list = map.get(ev.structure) ?? []
      list.push({ structure: ev.structure, onset: ev.date, last: ev.date, level: ev.level, peak: ev.level, note: ev.note, redFlag: flag, hadRedFlag: ev.flags > 0 })
      map.set(ev.structure, list)
    }
  }
  return map
}

/** Currently open pain per structure. */
export function activePain(input: EngineInput, episodes = painEpisodes(input)): Map<StructureId, ActivePain> {
  const out = new Map<StructureId, ActivePain>()
  for (const [s, list] of episodes) {
    const e = list[list.length - 1]
    if (!e || e.resolvedAt) continue
    out.set(s, {
      structure: s,
      level: e.level,
      note: e.note,
      date: e.last,
      onset: e.onset,
      peak: e.peak,
      redFlag: e.redFlag,
      days: Math.floor(hoursBetween(e.onset, input.now) / 24),
    })
  }
  return out
}

/** Latest resolved episode of a structure (if no episode is open). */
export function lastResolved(input: EngineInput, structure: StructureId, episodes = painEpisodes(input)): PainEpisode | undefined {
  const list = episodes.get(structure) ?? []
  const e = list[list.length - 1]
  return e?.resolvedAt ? e : undefined
}

function checksAfter(input: EngineInput, structure: StructureId, after: string) {
  return input.wellness
    .filter((w) => w.painCheck?.structure === structure && w.date > after && new Date(w.date) <= input.now)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((w) => ({ date: w.date, answer: w.painCheck!.answer }))
}

/** Length of the return after a resolved episode (days). */
export function returnDays(e: PainEpisode): number {
  if (e.hadRedFlag) return RETURN_DAYS_RED_FLAG
  const durationDays = hoursBetween(e.onset, e.resolvedAt ?? e.last) / 24
  return e.peak >= 5 || durationDays > 7 ? RETURN_DAYS_LONG : RETURN_DAYS
}

/** Return-to-training state of a structure, undefined when no return is in progress. */
export function repriseFor(input: EngineInput, structure: StructureId, episodes = painEpisodes(input)): Reprise | undefined {
  const e = lastResolved(input, structure, episodes)
  if (!e) return undefined
  const totalDays = returnDays(e)
  const checks = checksAfter(input, structure, e.resolvedAt!)
  // A "slight discomfort" morning check sends the return back to its start.
  let start = e.resolvedAt!
  for (const c of checks) if (c.answer === 'mild' && c.date > start) start = c.date
  const day = Math.floor(hoursBetween(start, input.now) / 24) + 1
  if (day > totalDays) return undefined
  const lastCheck: PainCheckAnswer | undefined = checks[checks.length - 1]?.answer
  return { day, totalDays, stage: day <= Math.ceil(totalDays / 2) ? 1 : 2, resolvedAt: e.resolvedAt!, peak: e.peak, lastCheck }
}

/** True in the last 3 days of a return when the last morning check was fine (limit climbing allowed again). */
export const repriseNearlyDone = (r: Reprise) => r.day > r.totalDays - 3 && r.lastCheck === 'none'

/** Date of the latest morning check of a structure after a given date. */
export function lastCheckDate(input: EngineInput, structure: StructureId, after: string): string | undefined {
  const c = checksAfter(input, structure, after)
  return c[c.length - 1]?.date
}
