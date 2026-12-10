import { EXERCISE_BY_ID } from '../data/exercises'
import type { StructureId, WorkoutStep } from '../domain/types'

/** Involvement from which an exercise is considered to load a painful zone. */
export const PAIN_INVOLVEMENT = 0.1

export const loadsZone = (exerciseId: string, zones: StructureId[]) => {
  const ex = EXERCISE_BY_ID[exerciseId]
  return !!ex && zones.some((z) => (ex.structures[z] ?? 0) >= PAIN_INVOLVEMENT)
}

/**
 * Steps from `from` on without any work loading the painful zones. Rests left without a
 * following exercise are dropped, consecutive rests merged (longest kept).
 */
export function dropZoneSteps(steps: WorkoutStep[], from: number, zones: StructureId[]): WorkoutStep[] {
  const kept = steps.slice(from).filter((s) => s.kind !== 'work' || !loadsZone(s.exerciseId, zones))
  const out: WorkoutStep[] = []
  for (const s of kept) {
    const prev = out[out.length - 1]
    if (s.kind === 'rest' && prev?.kind === 'rest') {
      out[out.length - 1] = { ...prev, sec: Math.max(prev.sec, s.sec) }
      continue
    }
    out.push(s)
  }
  while (out.length && out[out.length - 1].kind === 'rest') out.pop()
  // The following exercise changed: refresh the rest labels.
  return out.map((s, i) => {
    if (s.kind !== 'rest') return s
    const n = out.slice(i + 1).find((x) => x.kind === 'work')
    return n?.kind === 'work' ? { ...s, nextLabel: EXERCISE_BY_ID[n.exerciseId]?.name ?? s.nextLabel } : s
  })
}
