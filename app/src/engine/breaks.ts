import { hoursBetween, type EngineInput } from './context'

/**
 * Return after a break: 10 days or more without any training or climbing. The first days back
 * stay below the limit (no limit climbing, no pre-climb finger block) and loads restart a little
 * lower (see progression.ts), then ramp up with the usual caps. Prudent coaching rule: tendons
 * lose their adaptation to load faster than muscle strength is lost.
 */
export const BREAK_DAYS = 10
/** The ramp lasts until 3 sessions are done or 7 days have passed since the restart. */
export const BREAK_RAMP_SESSIONS = 3
export const BREAK_RAMP_DAYS = 7

export interface BreakReturn {
  /** Length of the break (days). */
  days: number
  /** Sessions done since the restart. */
  sessionsSince: number
}

export function returnFromBreak(input: EngineInput): BreakReturn | undefined {
  const done = input.sessions
    .filter((s) => !s.planned && new Date(s.date) <= input.now)
    .map((s) => s.date)
    .sort()
  if (!done.length) return undefined
  // Today is the first day back.
  const gapNow = hoursBetween(done[done.length - 1], input.now) / 24
  if (gapNow >= BREAK_DAYS) return { days: Math.floor(gapNow), sessionsSince: 0 }
  // Most recent restart after a long gap.
  for (let i = done.length - 1; i >= 1; i--) {
    const gap = hoursBetween(done[i - 1], done[i]) / 24
    if (gap < BREAK_DAYS) continue
    const sessionsSince = done.length - i
    if (sessionsSince >= BREAK_RAMP_SESSIONS || hoursBetween(done[i], input.now) / 24 >= BREAK_RAMP_DAYS) return undefined
    return { days: Math.floor(gap), sessionsSince }
  }
  return undefined
}
