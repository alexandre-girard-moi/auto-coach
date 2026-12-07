import type { ExerciseSet, WorkoutPlan } from '../domain/types'

/** In-progress workout, kept in localStorage so a reload or screen lock never loses it. */
export interface ActiveWorkout {
  plan: WorkoutPlan
  startedAt: string
  idx: number
  logs: Omit<ExerciseSet, 'sessionId'>[]
  /** Load overrides per exercise (user changed the load mid-session). */
  loadOverride: Record<string, number>
}

const KEY = 'auto-coach.active-workout'

export function loadActive(): ActiveWorkout | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as ActiveWorkout) : null
  } catch {
    return null
  }
}

export function saveActive(w: ActiveWorkout | null) {
  try {
    if (w) localStorage.setItem(KEY, JSON.stringify(w))
    else localStorage.removeItem(KEY)
  } catch {
    /* storage unavailable: workout still runs in memory */
  }
}

export function startWorkout(plan: WorkoutPlan) {
  saveActive({ plan, startedAt: new Date().toISOString(), idx: 0, logs: [], loadOverride: {} })
}
