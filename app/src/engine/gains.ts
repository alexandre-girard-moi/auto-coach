import type { ExerciseSet } from '../domain/types'
import type { EngineInput } from './context'
import { estimateAdded1RM, exerciseHistory, lastFingerTest } from './progression'

/** A set of the session being saved (no session id yet). */
export type LoggedSet = Omit<ExerciseSet, 'sessionId'>

const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const kg = (v: number) => `${String(Math.round(v * 10) / 10).replace('.', ',')} kg`
const vs = (date: string) => `vs ${DAYS[new Date(date).getDay()]}`

/** Best estimated 1RM (added load) over a list of pull-up sets. */
export const pullE1RM = (bw: number, sets: { loadKg?: number; reps?: number; rir?: number }[]) =>
  Math.max(-Infinity, ...sets.filter((s) => (s.reps ?? 0) > 0).map((s) => estimateAdded1RM(bw, s.loadKg ?? 0, s.reps ?? 0, s.rir ?? 1)))

/** Heaviest load ever measured on a finger exercise and grip (history before this session). */
export function bestFingerLoad(input: EngineInput, exerciseId: string, variant?: string): number {
  return Math.max(0, ...exerciseHistory(input, exerciseId).flatMap((h) => h.sets.filter((s) => (s.variant ?? '') === (variant ?? '')).map((s) => s.loadKg ?? 0)))
}

/**
 * "Today's gains": 2-3 short lines computed only from data entered during the session,
 * compared with the previous sessions (input holds the history, without this session).
 */
export function sessionGains(input: EngineInput, logs: LoggedSet[], bw: number): string[] {
  const out: string[] = []
  const done = logs.filter((l) => !l.skipped && l.setNumber > 0)
  const of = (id: string) => done.filter((l) => l.exerciseId === id)

  // Weighted pull-ups: load and reps vs last session, estimated 1RM record.
  const pull = of('weighted-pullup')
  if (pull.length) {
    const L = Math.max(...pull.map((s) => s.loadKg ?? 0))
    const atL = pull.filter((s) => (s.loadKg ?? 0) === L)
    const reps = Math.min(...atL.map((s) => s.reps ?? 0))
    const prev = exerciseHistory(input, 'weighted-pullup')[0]
    let line = `Tractions ${atL.length}×${reps} à +${kg(L)}`
    if (prev) {
      const pL = Math.max(...prev.sets.map((s) => s.loadKg ?? 0))
      const pReps = Math.min(...prev.sets.filter((s) => (s.loadKg ?? 0) === pL).map((s) => s.reps ?? 0))
      if (L > pL) line += `, +${kg(L - pL)} ${vs(prev.date)}`
      else if (L === pL && reps > pReps) line += `, +${reps - pReps} rep ${vs(prev.date)}`
    }
    out.push(line)
    const best = Math.max(-Infinity, ...exerciseHistory(input, 'weighted-pullup').map((h) => pullE1RM(bw, h.sets)))
    const today = pullE1RM(bw, pull)
    if (best > -Infinity && today > best) out.push(`Record : 1RM estimé +${kg(today)} (+${kg(today - best)})`)
  }

  // Finger test: new reference vs the last test.
  const test = of('finger-test')
  if (test.some((s) => s.loadKg != null)) {
    const grip = '4 doigts semi-arqué'
    const byGrip = test.filter((s) => (s.variant ?? grip) === grip && s.loadKg != null)
    const v = byGrip.length ? Math.max(...byGrip.map((s) => s.loadKg!)) : Math.max(...test.filter((s) => s.loadKg != null).map((s) => s.loadKg!))
    const prev = lastFingerTest(input)?.byVariant[grip]
    out.push(`Test doigts : ${kg(v)}${prev ? ` (${v >= prev ? '+' : ''}${Math.round(((v - prev) / prev) * 100)} % vs dernier test)` : ' : ta référence est posée'}`)
  }

  // Max hangs and repeaters: sets held to the end, load records per grip.
  for (const [id, target, label] of [['max-nohang', 10, 'Suspensions'], ['repeater-nohang', 12, 'Répétitions']] as const) {
    const sets = of(id)
    if (!sets.length) continue
    const full = sets.filter((s) => (id === 'max-nohang' ? (s.durationSec ?? target) >= target - 0.5 : (s.reps ?? target) >= target)).length
    out.push(`${label} doigts : ${full}/${sets.length} série${sets.length > 1 ? 's' : ''} tenue${full > 1 ? 's' : ''} en entier`)
    for (const v of new Set(sets.map((s) => s.variant))) {
      const loads = sets.filter((s) => s.variant === v && s.loadKg != null).map((s) => s.loadKg!)
      if (!loads.length) continue
      const prevBest = bestFingerLoad(input, id, v)
      if (prevBest > 0 && Math.max(...loads) > prevBest) out.push(`Record doigts (${v ?? 'prise'}) : ${kg(Math.max(...loads))}`)
    }
  }

  // Base pull-ups (bodyweight / assisted): reps vs last time at the same version.
  const base = of('pullup-base')
  if (base.length) {
    const reps = Math.min(...base.map((s) => s.reps ?? 0))
    const prev = exerciseHistory(input, 'pullup-base')[0]
    const pReps = prev && prev.sets[0]?.level === base[0].level ? Math.min(...prev.sets.map((s) => s.reps ?? 0)) : undefined
    out.push(`Tractions ${base.length}×${reps}${pReps != null && reps > pReps ? `, +${reps - pReps} rep ${vs(prev!.date)}` : ''}`)
  }
  return out.slice(0, 3)
}
