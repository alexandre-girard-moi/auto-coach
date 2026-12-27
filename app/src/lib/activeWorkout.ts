import type { ExerciseSet, WorkoutPlan } from '../domain/types'

/** In-progress workout, kept in localStorage so a reload or screen lock never loses it. */
export interface ActiveWorkout {
  plan: WorkoutPlan
  startedAt: string
  idx: number
  logs: Omit<ExerciseSet, 'sessionId'>[]
  /** Load overrides per exercise (user changed the load mid-session). */
  loadOverride: Record<string, number>
  /** Bodyweight weighed at the start (finger loads = bodyweight − scale reading). */
  bodyweightKg?: number
  /** Weighted backpack worn on the scale for the finger sets, when the bodyweight is not enough. */
  packKg?: number
  /**
   * Timer state of the current step (absolute timestamps), so a reload or the phone
   * killing the tab resumes the countdown where it was. Only valid while timer.idx === idx.
   */
  timer?: {
    idx: number
    restEnd?: number | null
    fillerEnd?: number | null
    timed?: { phase: 'ready' | 'hang' | 'between'; rep: number; endAt: number } | null
  }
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
