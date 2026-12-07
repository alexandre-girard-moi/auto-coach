import type { Exercise, ExerciseSet, StructureId } from '../domain/types'
import { clamp, roundTo, type EngineInput } from './context'
import { activePain } from './recovery'

export interface Suggestion {
  target: number // reps or seconds per set (per repeat for timed repeats)
  loadKg?: number // added load (pull-ups) or finger load
  loadByVariant?: Record<string, number>
  level?: number
  note?: string
}

export interface SessionPerf {
  sessionId: number
  date: string
  sets: ExerciseSet[]
}

/** History of realised sessions for one exercise, most recent first. */
export function exerciseHistory(input: EngineInput, exerciseId: string): SessionPerf[] {
  const realised = new Map(
    input.sessions.filter((s) => !s.planned && s.id != null).map((s) => [s.id as number, s]),
  )
  const groups = new Map<number, ExerciseSet[]>()
  for (const st of input.sets) {
    if (st.exerciseId !== exerciseId || st.skipped || !realised.has(st.sessionId)) continue
    const arr = groups.get(st.sessionId) ?? []
    arr.push(st)
    groups.set(st.sessionId, arr)
  }
  return [...groups.entries()]
    .map(([sessionId, sets]) => ({ sessionId, date: realised.get(sessionId)!.date, sets }))
    .sort((a, b) => b.date.localeCompare(a.date))
}

/** Estimated 1RM of added load (Epley with reps in reserve). */
export function estimateAdded1RM(bodyweight: number, load: number, reps: number, rir = 1) {
  return (bodyweight + load) * (1 + (reps + rir) / 30) - bodyweight
}

const RISKY: Partial<Record<string, StructureId[]>> = {
  'weighted-pullup': ['pulling', 'elbowFlexors', 'shoulders', 'fingers'],
  'max-nohang': ['fingers', 'forearms'],
  'light-nohang': ['fingers', 'forearms'],
}

function hasPain(input: EngineInput, ex: Exercise) {
  const pain = activePain(input)
  const zones = RISKY[ex.id] ?? (Object.keys(ex.structures) as StructureId[])
  return zones.some((z) => pain.has(z))
}

const mode = (vals: number[]) => {
  const counts = new Map<number, number>()
  for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0]
}

export function suggest(ex: Exercise, input: EngineInput): Suggestion {
  const hist = exerciseHistory(input, ex.id)
  const pain = hasPain(input, ex)
  if (ex.id === 'weighted-pullup') return suggestWeightedPullup(ex, input, hist, pain)
  if (ex.id === 'max-nohang') return suggestMaxNohang(ex, input, hist, pain)
  if (ex.id === 'light-nohang') {
    const lastLoads = lastLoadByVariant(hist)
    return {
      target: ex.targetMin,
      loadByVariant: lastLoads,
      note: 'Protocole de référence. Pas d’augmentation automatique : effort ≤ 4/10.',
    }
  }
  return suggestBodyweight(ex, hist, pain)
}

/** Session feel: any "hard" wins, then "easy" if all easy, else ok. */
export function sessionFeel(p: SessionPerf) {
  const feels = p.sets.map((s) => s.feel).filter(Boolean)
  if (feels.includes('hard')) return 'hard'
  if (feels.length && feels.every((f) => f === 'easy')) return 'easy'
  return 'ok'
}

/**
 * Bodyweight progression on reps / seconds and difficulty levels, driven by the
 * declared feel: too hard -> step back, too easy -> faster increase, top of range -> next level.
 */
function suggestBodyweight(ex: Exercise, hist: SessionPerf[], pain: boolean): Suggestion {
  const step = ex.mode === 'time' ? 5 : 1
  const maxLevel = (ex.levels?.length ?? 1) - 1
  const last = hist[0]
  const startLevel = ex.levels ? ex.startLevel ?? 0 : undefined
  if (!last) return { target: ex.targetMin, level: startLevel }
  const level = last.sets.find((s) => s.level != null)?.level ?? startLevel
  const vals = last.sets.map((s) => (ex.mode === 'time' ? s.durationSec ?? 0 : s.reps ?? 0)).filter((v) => v > 0)
  const minV = vals.length ? Math.min(...vals) : ex.targetMin
  const feel = sessionFeel(last)
  const name = (l?: number) => (l != null && ex.levels ? ex.levels[l] : '')

  if (pain) return { target: clamp(minV, ex.targetMin, ex.targetMax), level, note: 'Douleur signalée : pas de progression.' }

  if (feel === 'hard') {
    if (minV <= ex.targetMin && level != null && level > 0) {
      return { target: clamp(ex.targetMin + step, ex.targetMin, ex.targetMax), level: level - 1, note: `Trop dur la dernière fois : version plus facile (${name(level - 1)}).` }
    }
    return { target: clamp(minV - step, ex.targetMin, ex.targetMax), level, note: 'Trop dur la dernière fois : objectif réduit.' }
  }

  const inc = feel === 'easy' ? step * 3 : step
  if (minV >= ex.targetMax || (feel === 'easy' && minV + inc >= ex.targetMax)) {
    if (level != null && level < maxLevel) {
      return { target: ex.targetMin, level: level + 1, note: `Niveau suivant : ${name(level + 1)}.` }
    }
    return { target: ex.targetMax, level, note: ex.levels ? 'Niveau max atteint : bravo.' : undefined }
  }
  return { target: clamp(minV + inc, ex.targetMin, ex.targetMax), level, note: feel === 'easy' ? 'Trop facile la dernière fois : on monte plus vite.' : undefined }
}

function suggestWeightedPullup(ex: Exercise, input: EngineInput, hist: SessionPerf[], pain: boolean): Suggestion {
  const inc = input.rules.pullupIncrementKg
  const last = hist[0]
  if (!last) {
    const start = Math.max(0, roundTo(input.profile.weightedPullupExperienceKg * 0.75, 2.5))
    return {
      target: 4,
      loadKg: start,
      note: `Première séance : ${start} kg pour calibrer. Indique les reps en réserve, j’ajusterai la charge.`,
    }
  }
  const loads = last.sets.map((s) => s.loadKg ?? 0)
  const L = mode(loads) ?? 0
  const atL = last.sets.filter((s) => (s.loadKg ?? 0) === L)
  const reps = atL.map((s) => s.reps ?? 0)
  const allTop = reps.length >= Math.min(3, ex.defaultSets) && reps.every((r) => r >= ex.targetMax)
  const rirs = atL.map((s) => s.rir).filter((r): r is number => r != null)
  const minRir = rirs.length ? Math.min(...rirs) : 1
  const failed = reps.some((r) => r < ex.targetMin) || minRir <= 0

  if (pain) return { target: ex.targetMin, loadKg: L, note: 'Douleur signalée : charge maintenue, aucune augmentation.' }
  if (sessionFeel(last) === 'hard') return { target: ex.targetMin, loadKg: L, note: `Jugé trop dur la dernière fois : on reste à ${L} kg.` }

  if (allTop && minRir >= 1) {
    const jump = minRir >= 4 ? inc * 2 : inc
    return {
      target: ex.targetMin,
      loadKg: L + jump,
      note: `Toutes les séries à ${ex.targetMax} reps la dernière fois : +${jump} kg, on repart à ${ex.targetMin} reps.`,
    }
  }
  if (failed) {
    // Stalled twice in a row at this load -> back off 10%.
    const prev = hist[1]
    const prevFailed =
      prev &&
      (mode(prev.sets.map((s) => s.loadKg ?? 0)) ?? 0) === L &&
      prev.sets.some((s) => (s.reps ?? 0) < ex.targetMin || (s.rir ?? 1) <= 0)
    if (prevFailed) {
      const nl = Math.max(0, roundTo(L * 0.9, 1.25))
      return { target: ex.targetMax, loadKg: nl, note: `Deux séances difficiles à ${L} kg : on redescend à ${nl} kg pour reconstruire.` }
    }
    return { target: ex.targetMin, loadKg: L, note: `Charge maintenue à ${L} kg : vise ${ex.targetMin} reps propres.` }
  }
  const best = Math.min(...reps)
  return {
    target: clamp(best + 1, ex.targetMin, ex.targetMax),
    loadKg: L,
    note: `Même charge (${L} kg), vise une rep de plus par série.`,
  }
}

function lastLoadByVariant(hist: SessionPerf[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const h of [...hist].reverse()) {
    for (const s of h.sets) if (s.variant && s.loadKg != null) out[s.variant] = s.loadKg
  }
  return out
}

function suggestMaxNohang(ex: Exercise, input: EngineInput, hist: SessionPerf[], pain: boolean): Suggestion {
  const measured = hist.filter((h) => h.sets.every((s) => s.loadKg != null))
  if (!measured.length) {
    return {
      target: ex.targetMin,
      note: 'Charge non mesurée : intensité à la sensation (8/10). Place une balance sous tes pieds pour activer la progression automatique.',
    }
  }
  const loads = lastLoadByVariant(measured)
  if (pain) return { target: ex.targetMin, loadByVariant: loads, note: 'Douleur signalée : charge maintenue.' }
  // Increase only if the last 2 measured sessions were complete and comfortable.
  const ok = (h: SessionPerf) =>
    h.sets.length >= ex.defaultSets && h.sets.every((s) => (s.durationSec ?? 0) >= ex.targetMin && (s.rpe ?? 8) <= 8)
  if (measured.length >= 2 && ok(measured[0]) && ok(measured[1])) {
    const f = 1 + input.rules.fingerIncrementPct / 100
    const up = Object.fromEntries(Object.entries(loads).map(([k, v]) => [k, roundTo(v * f, 0.5)]))
    return { target: ex.targetMin, loadByVariant: up, note: `Deux séances propres : +${input.rules.fingerIncrementPct} % de charge.` }
  }
  return { target: ex.targetMin, loadByVariant: loads, note: 'Charge maintenue : consolide avant d’augmenter.' }
}
