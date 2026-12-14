import type { BoulderLog, ClimbPlanType } from '../domain/types'

/** In-progress guided bouldering session, kept in localStorage (screen lock, reload). */
export interface ActiveClimb {
  type: ClimbPlanType
  scale: string
  startedAt: string
  /** 'hangs': the pre-climb finger block runs in the workout player (/workout), climb paused. */
  phase: 'warmup' | 'hangs' | 'main' | 'cooldown' | 'summary'
  mainStartedAt?: string
  blocs: BoulderLog[]
  /** Index of the boulder being tried, if any. */
  current: number | null
  restEnd: number | null
  /** Started during a deload week (the saved session is flagged). */
  deload?: boolean
  /** Pre-climb finger block launched from this session (start time, then its length in minutes). */
  hangsStartedAt?: string
  hangsMin?: number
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

/**
 * Called when the workout player closes (saved, deleted or abandoned). If that workout was the
 * pre-climb finger block of a guided climb, the climb resumes in its main phase (limit timer starts
 * now, the hang time is not counted) and the caller should go back to /climb.
 */
export function resumeClimbAfterHangs(): boolean {
  const c = loadClimb()
  if (!c || c.phase !== 'hangs') return false
  const now = new Date()
  const hangsMin = c.hangsStartedAt ? Math.max(0, Math.round((now.getTime() - new Date(c.hangsStartedAt).getTime()) / 60000)) : 0
  saveClimb({ ...c, phase: 'main', mainStartedAt: now.toISOString(), hangsMin, restEnd: null })
  return true
}

/**
 * One attempt on the current boulder at time `at`. A flash in an easy session needs no rest
 * (pick the next boulder); otherwise the rest runs from the attempt time.
 */
export function applyAttempt(c: ActiveClimb, sent: boolean, at: number, restSec: number, hardPart: boolean): ActiveClimb {
  if (c.current == null || !c.blocs[c.current]) return c
  const blocs = [...c.blocs]
  const b = blocs[c.current]
  const flash = sent && b.attempts === 0
  blocs[c.current] = { ...b, attempts: b.attempts + 1, sent: b.sent || sent }
  return { ...c, blocs, current: sent ? null : c.current, restEnd: flash && !hardPart ? null : at + restSec * 1000 }
}

export function applyNewBloc(c: ActiveClimb, level: string, label?: string): ActiveClimb {
  return { ...c, blocs: [...c.blocs, { level, label: label?.trim() || undefined, attempts: 0, sent: false }], current: c.blocs.length }
}
