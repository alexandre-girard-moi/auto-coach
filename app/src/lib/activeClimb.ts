import type { BoulderLog, ClimbPlanType } from '../domain/types'

/** In-progress guided bouldering session, kept in localStorage (screen lock, reload). */
export interface ActiveClimb {
  type: ClimbPlanType
  scale: string
  startedAt: string
  phase: 'warmup' | 'main' | 'cooldown' | 'summary'
  mainStartedAt?: string
  blocs: BoulderLog[]
  /** Index of the boulder being tried, if any. */
  current: number | null
  restEnd: number | null
  /** Started during a deload week (the saved session is flagged). */
  deload?: boolean
}

const KEY = 'auto-coach.active-climb'

export function loadClimb(): ActiveClimb | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as ActiveClimb) : null
  } catch {
    return null
  }
}

export function saveClimb(c: ActiveClimb | null) {
  try {
    if (c) localStorage.setItem(KEY, JSON.stringify(c))
    else localStorage.removeItem(KEY)
  } catch {
    /* storage unavailable */
  }
}

export function startClimb(type: ClimbPlanType, scale: string, deload = false): ActiveClimb {
  const c: ActiveClimb = { type, scale, startedAt: new Date().toISOString(), phase: 'warmup', blocs: [], current: null, restEnd: null, deload: deload || undefined }
  saveClimb(c)
  return c
}
